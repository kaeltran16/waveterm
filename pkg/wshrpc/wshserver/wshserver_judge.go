// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentsessions"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/minijudge"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/usagestats"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// /judge's server side: the start, the watcher that drives the judge's two phases, the list and the send. The
// lifecycle is the brainstorm judge's (LaunchJudgingSession, JudgingSessionLost, stopStageSession); the records
// are pkg/minijudge's files, keyed by the agent's claude or pi session. The judge itself is always a claude session.

const (
	judgeRuntime   = "claude"
	judgeLabelHead = "Quick judge · "

	judgeBusyLine                   = "a judge is still reading this session: its verdict lands in the Judge tab"
	judgeUnsupportedLine            = "/judge works in Claude and pi sessions only"
	judgeNoTranscriptLine           = "the agent has no transcript yet, so there is nothing to judge"
	judgeNoVerdictLine              = "there is no verdict on this session to judge again: run /judge first"
	judgeNoCwdLine                  = "Arc does not know the agent's working directory, so the judge has nowhere to read"
	judgeStartFailedHead            = "Arc could not start the judge: "
	judgeUnreachableHead            = "Arc could not reach the judge's session: "
	judgeRestartedBeforeStartReason = "Arc restarted before the judge started."
)

// an agent /judge cannot run on: the list shows it no judges
var (
	errJudgeUnsupported  = errors.New(judgeUnsupportedLine)
	errJudgeNoTranscript = errors.New(judgeNoTranscriptLine)
)

// judgedHarnesses are the agents whose transcript agentsessions.CutForJudge can cut
var judgedHarnesses = map[string]bool{"claude": true, "pi": true}

var judgeRoute = waveobj.RoutePin{Runtime: judgeRuntime, Model: minijudge.Model}

// cutForJudge cuts the agent's transcript. A var so tests need no transcript.
var cutForJudge = agentsessions.CutForJudge

// judgeAgentWorking reports the agent mid-turn, so its unfinished turn is left out of the cut. An agent waiting on
// its own question has finished its turn, and one with no status since wavesrv started is judged on its transcript
// alone. A var so tests need no live session.
var judgeAgentWorking = func(_ context.Context, tabId, blockId string) bool {
	st := orchestrate.LatestAgentStatus(blockId, tabId)
	if st.State == "" {
		return false
	}
	_, openAsk := agentask.GlobalRegistry.Get(waveobj.MakeORef(waveobj.OType_Block, blockId).String())
	return agentsState(st.State, openAsk) == wshrpc.AgentsState_Working
}

// armJudge starts a judge's watcher on a detached context, off the handler's RPC budget. A var so tests drive the
// watcher's steps themselves.
var armJudge = func(s judgeSession) { go watchJudge(context.Background(), s) }

// judgeSession is one judge in flight; its record holds the rest. TabId, Cwd and Harness (the judged agent's) are
// set only before the launch.
type judgeSession struct {
	Session, Id         string
	TabId, Cwd, Harness string
}

// judgeTarget is the agent a /judge names.
type judgeTarget struct {
	tabId, harness, session, transcript string
}

// resolveJudgeTarget finds the block's tab and its agent's claude or pi session, refusing any other agent.
func resolveJudgeTarget(ctx context.Context, blockId string) (judgeTarget, error) {
	if blockId == "" {
		return judgeTarget{}, fmt.Errorf("a block id is required")
	}
	tabId, err := wstore.DBFindTabForBlockId(ctx, blockId)
	if err != nil {
		return judgeTarget{}, fmt.Errorf("finding the tab of block %s: %w", blockId, err)
	}
	tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		return judgeTarget{}, fmt.Errorf("loading tab %s: %w", tabId, err)
	}
	harness := tab.Meta.GetString(waveobj.MetaKey_SessionAgent, "")
	if !judgedHarnesses[harness] {
		return judgeTarget{}, errJudgeUnsupported
	}
	// pi reports its transcript in its status, not on the block as claude's hook does
	row := &agentRow{blockId: blockId, status: orchestrate.LatestAgentStatus(blockId, tabId)}
	row.Harness = harness
	transcript, err := agentTranscriptPath(ctx, row)
	if err != nil {
		return judgeTarget{}, err
	}
	if transcript == "" {
		return judgeTarget{}, errJudgeNoTranscript
	}
	return judgeTarget{tabId: tabId, harness: harness, session: usagestats.SessionIdOf(harness, transcript), transcript: transcript}, nil
}

func (ws *WshServer) JudgeStartCommand(ctx context.Context, data wshrpc.CommandJudgeStartData) (*wshrpc.JudgeRecord, error) {
	tgt, err := resolveJudgeTarget(ctx, data.BlockId)
	if err != nil {
		return nil, err
	}
	unlock := minijudge.Lock(tgt.session)
	defer unlock()
	recs, err := minijudge.List(tgt.session)
	if err != nil {
		return nil, err
	}
	for _, r := range recs {
		if minijudge.Active(r.State) {
			return nil, errors.New(judgeBusyLine)
		}
	}
	now := time.Now().UnixMilli()
	rec := &wshrpc.JudgeRecord{
		Id: uuid.NewString(), Session: tgt.session, BlockId: data.BlockId,
		AskedTs: now, StartedTs: now, State: wshrpc.JudgeState_Picking, Model: minijudge.Model,
	}
	var cut, cwd string
	if data.Again {
		cut, err = judgeAgainFrom(recs, data, rec)
		cwd = blockCwd(ctx, data.BlockId)
	} else {
		cut, cwd, err = judgeFreshCut(ctx, tgt, data, rec)
	}
	if err != nil {
		return nil, err
	}
	if cwd == "" {
		return nil, errors.New(judgeNoCwdLine)
	}
	if err := minijudge.WriteCut(tgt.session, rec.Id, cut); err != nil {
		return nil, err
	}
	if err := minijudge.Save(rec); err != nil {
		return nil, err
	}
	armJudge(judgeSession{Session: tgt.session, Id: rec.Id, TabId: tgt.tabId, Cwd: cwd, Harness: tgt.harness})
	return rec, nil
}

// judgeFreshCut cuts the transcript for a new judge and fills rec's judged message. It returns the cut and the
// agent's working directory at that message.
func judgeFreshCut(ctx context.Context, tgt judgeTarget, data wshrpc.CommandJudgeStartData, rec *wshrpc.JudgeRecord) (string, string, error) {
	jc, err := cutForJudge(tgt.transcript, tgt.harness, judgeAgentWorking(ctx, tgt.tabId, data.BlockId), minijudge.BudgetTokens)
	if err != nil {
		if errors.Is(err, agentsessions.ErrNoFinishedTurn) {
			return "", "", err
		}
		return "", "", fmt.Errorf("cutting the agent's transcript: %w", err)
	}
	rec.Line = data.Line
	rec.JudgedUuid, rec.JudgedText, rec.JudgedTs, rec.Subject = jc.Judged.Uuid, jc.Judged.Text, jc.Judged.Ts, jc.Judged.Subject
	rec.CutTokens = jc.Tokens
	cwd := jc.Cwd
	if cwd == "" {
		cwd = blockCwd(ctx, data.BlockId)
	}
	return jc.Text, cwd, nil
}

// judgeAgainFrom fills rec from the judge it re-judges: the same cut, judged message and /judge line, with the
// verdict pushed back on and the user's line. It returns the cut.
func judgeAgainFrom(recs []*wshrpc.JudgeRecord, data wshrpc.CommandJudgeStartData, rec *wshrpc.JudgeRecord) (string, error) {
	base, verdictRec, err := judgeAgainOf(recs, data.Earlier)
	if err != nil {
		return "", err
	}
	cut, err := minijudge.ReadCut(base.Session, base.Id)
	if err != nil {
		return "", err
	}
	rec.Line = base.Line
	rec.JudgedUuid, rec.JudgedText, rec.JudgedTs, rec.Subject = base.JudgedUuid, base.JudgedText, base.JudgedTs, base.Subject
	rec.CutTokens = base.CutTokens
	rec.AgainLine = data.Line
	if verdictRec != nil {
		rec.Earlier = verdictRec.Id
	}
	if verdictRec != base && rec.AgainLine == "" {
		rec.AgainLine = base.AgainLine // retrying a failed judge keeps its pushback
	}
	return cut, nil
}

// judgeAgainOf finds the judge to re-judge (base) and the verdict pushed back on. With no id it is the newest
// verdict. A named judge that failed is retried: its verdict is the one it was itself pushing back on, if any.
func judgeAgainOf(recs []*wshrpc.JudgeRecord, earlier string) (base, verdictRec *wshrpc.JudgeRecord, err error) {
	byId := map[string]*wshrpc.JudgeRecord{}
	var newest *wshrpc.JudgeRecord
	for _, r := range recs {
		byId[r.Id] = r
		if r.Verdict != nil {
			newest = r
		}
	}
	if earlier == "" {
		if newest == nil {
			return nil, nil, errors.New(judgeNoVerdictLine)
		}
		return newest, newest, nil
	}
	base = byId[earlier]
	if base == nil {
		return nil, nil, fmt.Errorf("judge %s is not on this session", earlier)
	}
	if base.Verdict != nil {
		return base, base, nil
	}
	if prev := byId[base.Earlier]; prev != nil && prev.Verdict != nil {
		return base, prev, nil
	}
	return base, nil, nil
}

// blockCwd is the agent block's working directory, as its terminal last reported it.
func blockCwd(ctx context.Context, blockId string) string {
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil {
		log.Printf("judge: loading block %s for its cwd: %v", blockId, err)
		return ""
	}
	return block.Meta.GetString(waveobj.MetaKey_CmdCwd, "")
}

func (ws *WshServer) JudgeListCommand(ctx context.Context, data wshrpc.CommandJudgeListData) ([]*wshrpc.JudgeRecord, error) {
	tgt, err := resolveJudgeTarget(ctx, data.BlockId)
	if err != nil {
		if errors.Is(err, errJudgeUnsupported) || errors.Is(err, errJudgeNoTranscript) {
			return []*wshrpc.JudgeRecord{}, nil
		}
		return nil, err
	}
	return minijudge.List(tgt.session)
}

// attachmentsTail is the attachments block a composed message ends with, the twin of ATTACHMENTS_BLOCK
// (frontend/app/view/agents/attachmentsblock.ts): the transcript draws its files only while it ends the text.
var attachmentsTail = regexp.MustCompile(`(?:^|\n\n)Attachments \(read these files\):\n(?:- [^\n]+\n?)+\s*$`)

// judgeSendMessage is the person's text, then the verdict, then the text's attachments block.
func judgeSendMessage(text, verdict string) string {
	text = strings.TrimSpace(text)
	tail := ""
	if loc := attachmentsTail.FindStringIndex(text); loc != nil {
		text, tail = strings.TrimSpace(text[:loc[0]]), "\n\n"+strings.TrimSpace(text[loc[0]:])
	}
	if text != "" {
		verdict = text + "\n\n" + verdict
	}
	return verdict + tail
}

// JudgeSendCommand hands the verdict to the agent's session as the person's box line, and stamps it sent once taken.
// With text, the person's composed message goes first in the same message, so the verdict's wording stays here.
func (ws *WshServer) JudgeSendCommand(ctx context.Context, data wshrpc.CommandJudgeSendData) error {
	tgt, err := resolveJudgeTarget(ctx, data.BlockId)
	if err != nil {
		return err
	}
	rec, err := minijudge.Get(tgt.session, data.Id)
	if err != nil {
		return err
	}
	if rec.Verdict == nil {
		return fmt.Errorf("judge %s has no verdict to send", data.Id)
	}
	msg := judgeSendMessage(data.Text, minijudge.AgentMessage(rec))
	if err := ws.AgentPromptCommand(ctx, wshrpc.CommandAgentPromptData{BlockId: data.BlockId, Text: msg, Person: true}); err != nil {
		return err
	}
	unlock := minijudge.Lock(tgt.session)
	defer unlock()
	rec, err = minijudge.Get(tgt.session, data.Id)
	if err != nil {
		return fmt.Errorf("the verdict was sent, but not recorded as sent: %w", err)
	}
	rec.SentTs = time.Now().UnixMilli()
	if err := minijudge.Save(rec); err != nil {
		return fmt.Errorf("the verdict was sent, but not recorded as sent: %w", err)
	}
	return nil
}

// watchJudge launches the judge's session when it has none yet, then ticks it until it lands or fails.
func watchJudge(ctx context.Context, s judgeSession) {
	rec, err := minijudge.Get(s.Session, s.Id)
	if err != nil {
		log.Printf("judge %s: %v", s.Id, err)
		return
	}
	if rec.RunId == "" {
		if err := launchJudgeRun(ctx, s); err != nil {
			failJudge(s, judgeStartFailedHead+err.Error())
			return
		}
	}
	for !tickJudge(ctx, s, time.Now().UnixMilli()) {
		time.Sleep(brainstormPollEvery)
	}
}

// launchJudgeRun launches phase one in the agent's cwd, in the project's channel and the workspace that holds the
// agent's tab, and records the run.
func launchJudgeRun(ctx context.Context, s judgeSession) error {
	rec, err := minijudge.Get(s.Session, s.Id)
	if err != nil {
		return err
	}
	tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, s.TabId)
	if err != nil {
		return fmt.Errorf("loading tab %s: %w", s.TabId, err)
	}
	project := jarvis.MainCheckout(s.Cwd)
	name := tab.Meta.GetString(waveobj.MetaKey_SessionProject, "")
	if name == "" {
		name = filepath.Base(project)
	}
	ch, err := wstore.EnsureChannelAtPath(ctx, name, project)
	if err != nil {
		return fmt.Errorf("the project's channel: %w", err)
	}
	workspaceId, err := wstore.DBFindWorkspaceForTabId(ctx, s.TabId)
	if err != nil {
		return fmt.Errorf("finding the workspace of tab %s: %w", s.TabId, err)
	}
	if workspaceId == "" {
		return fmt.Errorf("tab %s is in no workspace", s.TabId)
	}
	cutPath, err := minijudge.CutPath(s.Session, s.Id)
	if err != nil {
		return err
	}
	pickPath, err := minijudge.PickPath(s.Session, s.Id)
	if err != nil {
		return err
	}
	runId, err := launchBrainstormSession(ctx, orchestrate.JudgingSession{
		ChannelId: ch.OID, WorkspaceId: workspaceId,
		Role: jarvis.UsageRole_MiniJudge, Label: judgeLabelHead + rec.Subject, Tree: s.Cwd,
		Prompt: minijudge.PickPrompt(cutPath, rec.Line, pickPath),
		Route:  judgeRoute,
		Lead:   s.Harness + ":" + s.Session,
	})
	if err != nil {
		return err
	}
	unlock := minijudge.Lock(s.Session)
	defer unlock()
	rec, err = minijudge.Get(s.Session, s.Id)
	if err != nil {
		return err
	}
	rec.RunId, rec.ChannelId = runId, ch.OID
	return minijudge.Save(rec)
}

// failJudge records s failed with reason: a judge with no run to stop.
func failJudge(s judgeSession, reason string) {
	unlock := minijudge.Lock(s.Session)
	defer unlock()
	rec, err := minijudge.Get(s.Session, s.Id)
	if err != nil {
		log.Printf("judge %s: failing it (%s): %v", s.Id, reason, err)
		return
	}
	failJudgeRecord(rec, reason, nil)
}

// failJudgeRecord records rec failed, stopping its run unless it is done; run is nil when there is none to stop.
// The caller holds the session's lock.
func failJudgeRecord(rec *wshrpc.JudgeRecord, reason string, run *waveobj.Run) {
	if run != nil && run.Status != jarvis.RunStatus_Done {
		stopStageSession(*run)
	}
	rec.State, rec.Reason, rec.EndTs = wshrpc.JudgeState_Failed, asSentence(reason), time.Now().UnixMilli()
	if err := minijudge.Save(rec); err != nil {
		log.Printf("judge %s: %v", rec.Id, err)
	}
}

// tickJudge judges s once and acts on it, under the session's lock. It reports whether the judge is settled.
func tickJudge(ctx context.Context, s judgeSession, now int64) bool {
	unlock := minijudge.Lock(s.Session)
	defer unlock()
	rec, err := minijudge.Get(s.Session, s.Id)
	if errors.Is(err, fs.ErrNotExist) {
		return true
	}
	if err != nil {
		log.Printf("judge %s: %v", s.Id, err) // a write in flight; the next tick reads it
		return false
	}
	if !minijudge.Active(rec.State) {
		return true
	}
	pick, err := minijudge.ReadPick(s.Session, s.Id)
	if err != nil {
		log.Printf("judge %s: %v", s.Id, err)
	}
	run, err := readBrainstormRun(ctx, rec.ChannelId, rec.RunId)
	if err != nil {
		run = nil
	}
	action := minijudge.Step(rec, pick, run, func() string {
		reason, _ := orchestrate.JudgingSessionLost(ctx, rec.ChannelId, rec.RunId, rec.StartedTs, now)
		return reason
	})
	switch action.Kind {
	case minijudge.SendCheck:
		sendJudgeCheck(ctx, rec, run, now)
		return !minijudge.Active(rec.State)
	case minijudge.Land:
		rec.State, rec.Verdict, rec.EndTs = wshrpc.JudgeState_Done, action.Verdict, now
		if err := minijudge.Save(rec); err != nil {
			log.Printf("judge %s: recording its verdict: %v", rec.Id, err)
			return false
		}
		return true
	case minijudge.Fail:
		failJudgeRecord(rec, action.Reason, run)
		return true
	}
	return false
}

// sendJudgeCheck records rec checking, then types phase two into the judge's own session: the record goes first, so
// a judge is sent its proposal once. A run not readable this tick waits for the next.
func sendJudgeCheck(ctx context.Context, rec *wshrpc.JudgeRecord, run *waveobj.Run, now int64) {
	if run == nil {
		return
	}
	judgeBlock, err := tabBlockId(ctx, orchestrate.LeadWorkerORef(run))
	if err != nil {
		failJudgeRecord(rec, judgeUnreachableHead+err.Error(), run)
		return
	}
	prompt, err := judgeCheckPrompt(rec)
	if err != nil {
		failJudgeRecord(rec, judgeStartFailedHead+err.Error(), run)
		return
	}
	rec.State, rec.PickTs = wshrpc.JudgeState_Checking, now
	if err := minijudge.Save(rec); err != nil {
		log.Printf("judge %s: recording its pick: %v", rec.Id, err)
		rec.State = wshrpc.JudgeState_Picking
		return
	}
	deliverAgentMessage(judgeBlock, prompt)
}

// judgeCheckPrompt is rec's phase two, with the verdict it pushes back on when it is a Judge again.
func judgeCheckPrompt(rec *wshrpc.JudgeRecord) (string, error) {
	pickPath, err := minijudge.PickPath(rec.Session, rec.Id)
	if err != nil {
		return "", err
	}
	reportPath, err := minijudge.ReportPath(rec.Session, rec.Id)
	if err != nil {
		return "", err
	}
	in := minijudge.CheckInput{Proposal: rec.JudgedText, PickPath: pickPath, ReportPath: reportPath, AgainLine: rec.AgainLine}
	if rec.Earlier != "" {
		earlier, err := minijudge.Get(rec.Session, rec.Earlier)
		if err != nil {
			return "", fmt.Errorf("reading the verdict it judges again: %w", err)
		}
		in.Earlier = earlier.Verdict
	}
	return minijudge.CheckPrompt(in), nil
}

// ResumeJudges re-arms the watcher of every judge that was reading when wavesrv stopped, and fails one whose
// session never launched. Called once at startup, after the store is up.
func ResumeJudges(_ context.Context) {
	recs, err := minijudge.ListAll()
	if err != nil {
		log.Printf("judges: %v", err)
		return
	}
	for _, rec := range recs {
		if !minijudge.Active(rec.State) {
			continue
		}
		s := judgeSession{Session: rec.Session, Id: rec.Id}
		if rec.RunId == "" {
			failJudge(s, judgeRestartedBeforeStartReason)
			continue
		}
		armJudge(s)
	}
}
