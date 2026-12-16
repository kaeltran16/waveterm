// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"os"
	"regexp"
	"slices"
	"strings"

	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/agentsessions"
	"github.com/wavetermdev/waveterm/pkg/brainstormcheck"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

// metaToldTs is block meta: the transcript time of the last message the worker's notices have covered, so none quotes
// it again. Missing until its first notice, which covers everything after the brief.
const metaToldTs = "agent:toldts"

// unsaidWords is what the user told a worker that no notice has quoted yet; coveredTs is the metaToldTs that quoting it
// sets, 0 when the transcript holds nothing new.
type unsaidWords struct {
	texts     []string
	coveredTs int64
}

// readUnsaid reads the worker's transcript for what the user told it since its last notice.
func readUnsaid(ctx context.Context, tab *waveobj.Tab, block *waveobj.Block) unsaidWords {
	var out unsaidWords
	transcript := block.Meta.GetString(waveobj.MetaKey_AgentTranscriptPath, "")
	if transcript == "" {
		return out
	}
	received := agentsessions.PromptsAndAnswers(transcript, tab.Meta.GetString(metaTabHarness, ""))
	noticed := block.Meta.HasKey(metaToldTs)
	toldTs := int64(block.Meta.GetFloat(metaToldTs, 0))
	var jobLines []string
	for i, p := range received {
		if noticed && p.Ts <= toldTs {
			continue
		}
		out.coveredTs = max(out.coveredTs, p.Ts)
		// the brief
		if i == 0 && !noticed {
			continue
		}
		if jobLines == nil {
			jobLines = jobLinesFor(ctx, tab.OID)
		}
		if text := usersText(p.Text, jobLines); text != "" {
			out.texts = append(out.texts, text)
		}
	}
	return out
}

// promptFileRe is the pointer jarvis.LaunchPrompt puts on the command line for a prompt too long for one.
var promptFileRe = regexp.MustCompile(`^Your instructions are in the file (.+) \(too long for a command line\)\.`)

// brainstormLines open the lines a builder check or a judge hands its result over in.
var brainstormLines = []string{brainstormcheck.Line(""), brainstormcheck.JudgedLine(""), brainstormcheck.JudgeFailedLine("")}

// usersText is the user's words in a text a worker's session received, "" for another agent's message or a line Arc
// sends by itself. A stopped worker resumes with its message, so a long one is in a file.
func usersText(text string, jobLines []string) string {
	if m := promptFileRe.FindStringSubmatch(text); m != nil {
		raw, err := os.ReadFile(m[1])
		if err != nil {
			// who wrote it is unknown, and an agent's words must not read as the user's
			logErr("reading a worker's long prompt to tell who sent it: %v", err)
			return ""
		}
		text = string(raw)
	}
	sentByArc := text == jarvis.ResumeNudge || slices.Contains(jobLines, firstLine(text)) ||
		slices.ContainsFunc(brainstormLines, func(head string) bool { return strings.HasPrefix(text, head) })
	if sentByArc || agentmsg.IsAgentMessage(text) {
		return ""
	}
	return text
}

// jobLinesFor is the first line of each job's end line that the agent in tabId was or will be sent. The output tail
// below it can change on its way through a terminal.
func jobLinesFor(ctx context.Context, tabId string) []string {
	all, err := jobs.All(ctx)
	if err != nil {
		logErr("listing the jobs whose lines tab %s was sent: %v", tabId, err)
	}
	lines := []string{}
	for _, job := range all {
		if job.Line != "" && (job.TabId == tabId || job.ParentTabId == tabId) {
			lines = append(lines, firstLine(job.Line))
		}
	}
	return lines
}

func firstLine(text string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(text), "\n")
	return strings.TrimSpace(line)
}

// sendNoticeLocked hands a worker's notice to its parent with what the user told the worker since the last one: a
// conductor's through ConductorNotice, any other parent's typed when canType. False when neither took it: the words
// then stay for the notice that does go out.
func sendNoticeLocked(ctx context.Context, tab *waveobj.Tab, block *waveobj.Block, parentTabId, parentBlock string,
	notice noticeText, canType bool) bool {
	return quoteUnsaidLocked(ctx, tab, block, notice, func(text string) bool {
		if ConductorNotice != nil && ConductorNotice(ctx, parentTabId, text) {
			return true
		}
		if canType {
			deliverNotice(parentBlock, text)
		}
		return canType
	})
}

// oweInitiativeLocked hands the notice of a conductor's worker whose conductor's tab is gone to its initiative, with the
// user's words as sendNoticeLocked does. False when no initiative takes it.
func oweInitiativeLocked(ctx context.Context, tab *waveobj.Tab, block *waveobj.Block, notice noticeText) bool {
	return initiativeTakes(ctx, tab) && quoteUnsaidLocked(ctx, tab, block, notice, func(text string) bool {
		return InitiativeNotice(ctx, tab, text)
	})
}

func initiativeTakes(ctx context.Context, tab *waveobj.Tab) bool {
	return InitiativeTakes != nil && tab.Meta.HasKey(MetaWorkerInitiative) && InitiativeTakes(ctx, tab)
}

// quoteUnsaidLocked words the notice with what the user told the worker since the last one and hands it to take. Once
// taken, no later notice quotes those words.
func quoteUnsaidLocked(ctx context.Context, tab *waveobj.Tab, block *waveobj.Block, notice noticeText, take func(text string) bool) bool {
	unsaid := readUnsaid(ctx, tab, block)
	if !take(notice(tab.Name, tab.OID, unsaid.texts)) {
		return false
	}
	if unsaid.coveredTs != 0 {
		if err := setBlockMeta(ctx, block.OID, metaToldTs, unsaid.coveredTs); err != nil {
			logErr("recording what the notice of worker %s quoted (its next one may repeat it): %v", tab.OID, err)
		}
	}
	return true
}

// owesForUser reports whether a conductor's worker has something from the user to tell its parent. A worker that asks in
// plain text ends its turn on the question, so its notice is gone before the user answers, and a conductor answers its
// workers itself: unheard, it would answer again or undo the answer. Other agents' workers owe nothing for a user's turn.
func owesForUser(ctx context.Context, tab *waveobj.Tab, block *waveobj.Block) bool {
	if !tab.Meta.HasKey(MetaWorkerInitiative) {
		return false
	}
	parentId := ParentOf(tab)
	if parentTab, _ := loadTab(ctx, parentId); parentGone(parentTab, parentId) && !initiativeTakes(ctx, tab) {
		return false
	}
	return len(readUnsaid(ctx, tab, block).texts) > 0
}

// noticeOwedLocked reports whether the worker owes its parent a notice, recording one it owes only for the user. A
// notice already held for the parent quotes the user's words when it goes out, so it owes no second one.
func noticeOwedLocked(ctx context.Context, tab *waveobj.Tab, block *waveobj.Block) bool {
	if block.Meta.GetBool(MetaNoticeOwed, false) {
		return true
	}
	if block.Meta.GetBool(MetaNoticeHeld, false) || !owesForUser(ctx, tab, block) {
		return false
	}
	if err := SetNoticeOwed(ctx, block.OID, true); err != nil {
		logErr("recording the notice worker %s owes for the user's turn: %v", tab.OID, err)
		return false
	}
	return true
}
