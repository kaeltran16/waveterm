// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentsessions

import (
	"encoding/json"
	"slices"

	"github.com/wavetermdev/waveterm/pkg/pisession"
)

const (
	piBranchSummaryHeading = "## The agent's summary of a branch it left"
	piEntryMessage         = "message"
	piEntryCompaction      = "compaction"
	piEntryBranchSummary   = "branch_summary"
)

// piJudgeMessage is the part of a pi message entry the cut reads.
type piJudgeMessage struct {
	Role       string          `json:"role"`
	Content    json.RawMessage `json:"content"`
	IsError    bool            `json:"isError"`
	StopReason string          `json:"stopReason"`
}

// piStopToolUse is the stop reason of an assistant message whose turn goes on with its tool calls.
const piStopToolUse = "toolUse"

type piJudgeBlock struct {
	Type      string          `json:"type"`
	Name      string          `json:"name"`
	Arguments json.RawMessage `json:"arguments"`
}

// piCutForJudge is CutForJudge over a pi session's active branch. pi writes a message as one entry, so the judged
// message is one entry, and a session keeps one working directory, its header's.
func piCutForJudge(path string, working bool, budgetTokens int) (JudgeCut, error) {
	file, err := pisession.Read(path)
	if err != nil {
		return JudgeCut{}, err
	}
	branch, err := file.ActiveBranch()
	if err != nil {
		return JudgeCut{}, err
	}
	if working {
		branch = branch[:max(piTurnStartIndex(branch), 0)]
	}
	end, judged, ok := piJudgedMessage(branch)
	if !ok {
		return JudgeCut{}, ErrNoFinishedTurn
	}
	text := fitBudget(piCutItems(piSeenEntries(branch[:end])), budgetTokens)
	return JudgeCut{Text: text, Tokens: len(text) / charsPerToken, Cwd: file.Header.Cwd, Judged: judged}, nil
}

// piTurnStartIndex is the index of the prompt that opened the latest turn, -1 when none did. A user message after
// an assistant message that stopped for tool use joined that running turn: pi persists a steer that way.
func piTurnStartIndex(branch []pisession.Entry) int {
	start, midTurn := -1, false
	for i, e := range branch {
		var m piJudgeMessage
		if e.Type != piEntryMessage || json.Unmarshal(e.Message, &m) != nil {
			continue
		}
		switch {
		case m.Role == "assistant":
			midTurn = m.StopReason == piStopToolUse
		case !midTurn && pisession.UserText(e.Message) != "":
			start = i
		}
	}
	return start
}

// piJudgedMessage finds the last assistant message with text; end is its index, where the cut stops.
func piJudgedMessage(branch []pisession.Entry) (end int, msg JudgedMessage, ok bool) {
	for i := len(branch) - 1; i >= 0; i-- {
		if text := piReplyText(branch[i]); text != "" {
			e := branch[i]
			return i, JudgedMessage{Uuid: e.ID, Text: text, Subject: judgedSubject(text), Ts: parseTs(e.Timestamp)}, true
		}
	}
	return 0, JudgedMessage{}, false
}

// piSeenEntries is what the agent's context held, as pi rebuilds it after its last compaction: the compaction
// (its summary) first, then the entries it kept from before it, then those after it.
func piSeenEntries(branch []pisession.Entry) []pisession.Entry {
	at := -1
	for i := len(branch) - 1; i >= 0; i-- {
		if branch[i].Type == piEntryCompaction {
			at = i
			break
		}
	}
	if at < 0 {
		return branch
	}
	var c struct {
		FirstKeptEntryId string `json:"firstKeptEntryId"`
	}
	// a compaction that kept nothing names itself, which is not before it: nothing kept
	_ = json.Unmarshal(branch[at].Raw, &c)
	kept := slices.IndexFunc(branch[:at], func(e pisession.Entry) bool { return e.ID == c.FirstKeptEntryId })
	if kept < 0 {
		kept = at
	}
	return slices.Concat(branch[at:at+1], branch[kept:at], branch[at+1:])
}

// piCutItems keeps the user's turns, the agent's tool calls and their results, and the summaries standing in for
// earlier context; the agent's prose and thinking go.
func piCutItems(entries []pisession.Entry) []cutItem {
	var items []cutItem
	turn := 0
	for _, e := range entries {
		switch e.Type {
		case piEntryCompaction:
			items = append(items, cutItem{text: compactSummaryHeading + "\n" + e.Summary, turn: turn})
		case piEntryBranchSummary:
			items = append(items, cutItem{text: piBranchSummaryHeading + "\n" + e.Summary, turn: turn})
		case piEntryMessage:
			var m piJudgeMessage
			if json.Unmarshal(e.Message, &m) != nil {
				continue
			}
			switch m.Role {
			case "user":
				if text := textBlocks(m.Content); text != "" {
					turn++
					items = append(items, cutItem{text: userHeading + "\n" + text, turn: turn})
				}
			case "assistant":
				items = append(items, piCallItems(m.Content, turn)...)
			case "toolResult":
				heading := resultHeading
				if m.IsError {
					heading = errorResultHeading
				}
				items = append(items, cutItem{text: heading + "\n" + textBlocks(m.Content), result: true, turn: turn})
			}
		}
	}
	return items
}

func piCallItems(content json.RawMessage, turn int) []cutItem {
	var blocks []piJudgeBlock
	if json.Unmarshal(content, &blocks) != nil {
		return nil
	}
	var items []cutItem
	for _, b := range blocks {
		if b.Type != "toolCall" {
			continue
		}
		text := callHeading + " " + b.Name
		if in := callInput(b.Name, b.Arguments); in != "" {
			text += " " + in
		}
		items = append(items, cutItem{text: text, turn: turn})
	}
	return items
}
