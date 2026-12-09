// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentsessions"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/minijudge"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	judgeTestPick   = "Index the lookup table on tenant id."
	judgeTestReport = `{"stance":"disagrees","headline":"Disagrees","why":"The scan is not the hot path.",
"pick":{"text":"a pick reworded after the proposal","direction":"different"},
"edits":[{"kind":"drop","text":"Index the lookup table","note":"the scan is not hot","claims":[{"status":"wrong","claim":"the scan is hot","evidence":"profile: 3%"}]}],
"claims":[{"status":"held","claim":"ingest is slow","evidence":"bench: 4s"}],
"alternative":{"name":"Batch the writes","argument":"the profile puts 70% in single-row inserts"}}`
)

// seedJudgeAgent inserts a workspace holding a tab whose agent block runs harness in cwd with a transcript of its
// own session: on the block as claude's hook records it, in its status alone as pi's extension reports it. It returns
// the tab, the block and the session id.
func seedJudgeAgent(t *testing.T, ctx context.Context, harness, cwd string) (string, string, string) {
	t.Helper()
	tabId, blockId, session := uuid.NewString(), uuid.NewString(), uuid.NewString()
	transcript := cwd + "/" + session + ".jsonl"
	blockMeta := waveobj.MetaMapType{waveobj.MetaKey_CmdCwd: cwd}
	if harness != "pi" {
		blockMeta[waveobj.MetaKey_AgentTranscriptPath] = transcript
	}
	for _, obj := range []waveobj.WaveObj{
		&waveobj.Workspace{OID: uuid.NewString(), TabIds: []string{tabId}},
		&waveobj.Tab{OID: tabId, BlockIds: []string{blockId}, Meta: waveobj.MetaMapType{waveobj.MetaKey_SessionAgent: harness}},
		&waveobj.Block{OID: blockId, ParentORef: "tab:" + tabId, Meta: blockMeta},
	} {
		if err := wstore.DBInsert(ctx, obj); err != nil {
			t.Fatalf("DBInsert: %v", err)
		}
	}
	if harness == "pi" {
		oref := blockORef(blockId)
		publishEvent(ctx, wps.WaveEvent{Event: wps.Event_AgentStatus, Scopes: []string{oref}, Persist: 1, Data: baseds.AgentStatusData{
			ORef: oref, State: baseds.AgentState_Idle, Agent: harness, TranscriptPath: transcript, Ts: time.Now().UnixMilli()}})
	}
	return tabId, blockId, session
}

func stubArmJudge(t *testing.T) *[]judgeSession {
	t.Helper()
	var armed []judgeSession
	old := armJudge
	armJudge = func(s judgeSession) { armed = append(armed, s) }
	t.Cleanup(func() { armJudge = old })
	return &armed
}

type cutCall struct {
	path, runtime string
	working       bool
	budget        int
}

// stubCut makes the transcript cut return cut and err, and records each call.
func stubCut(t *testing.T, cut agentsessions.JudgeCut, err error) *[]cutCall {
	t.Helper()
	var calls []cutCall
	oldCut, oldWorking := cutForJudge, judgeAgentWorking
	cutForJudge = func(path, runtime string, working bool, budget int) (agentsessions.JudgeCut, error) {
		calls = append(calls, cutCall{path, runtime, working, budget})
		return cut, err
	}
	judgeAgentWorking = func(context.Context, string, string) bool { return true }
	t.Cleanup(func() { cutForJudge, judgeAgentWorking = oldCut, oldWorking })
	return &calls
}

func listJudges(t *testing.T, session string) []*wshrpc.JudgeRecord {
	t.Helper()
	recs, err := minijudge.List(session)
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	return recs
}

func saveJudge(t *testing.T, rec *wshrpc.JudgeRecord) {
	t.Helper()
	if err := minijudge.Save(rec); err != nil {
		t.Fatalf("Save: %v", err)
	}
}

func doneJudge(t *testing.T, session, blockId string, askedTs int64) *wshrpc.JudgeRecord {
	t.Helper()
	v, err := minijudge.ParseVerdict(judgeTestReport, judgeTestPick)
	if err != nil {
		t.Fatal(err)
	}
	rec := &wshrpc.JudgeRecord{Id: uuid.NewString(), Session: session, BlockId: blockId, AskedTs: askedTs,
		State: wshrpc.JudgeState_Done, JudgedUuid: "msg-1", JudgedText: "three targeted fixes", JudgedTs: 7,
		Subject: "three targeted fixes", CutTokens: 12, Line: "look at the bench", Verdict: v}
	saveJudge(t, rec)
	if err := minijudge.WriteCut(session, rec.Id, "THE EARLIER CUT"); err != nil {
		t.Fatal(err)
	}
	return rec
}

func TestJudgeStartRefusals(t *testing.T) {
	ctx := context.Background()
	armed := stubArmJudge(t)
	stubCut(t, agentsessions.JudgeCut{}, agentsessions.ErrNoFinishedTurn)
	cwd := t.TempDir()
	_, codexBlock, codexSession := seedJudgeAgent(t, ctx, "codex", cwd)
	_, busyBlock, busySession := seedJudgeAgent(t, ctx, "claude", cwd)
	saveJudge(t, &wshrpc.JudgeRecord{Id: uuid.NewString(), Session: busySession, State: wshrpc.JudgeState_Checking})
	_, freshBlock, freshSession := seedJudgeAgent(t, ctx, "claude", cwd)
	_, failedBlock, failedSession := seedJudgeAgent(t, ctx, "claude", cwd)
	saveJudge(t, &wshrpc.JudgeRecord{Id: uuid.NewString(), Session: failedSession, State: wshrpc.JudgeState_Failed})

	for _, tc := range []struct {
		name, block, session string
		data                 wshrpc.CommandJudgeStartData
		want                 string
	}{
		{"a judge still reading", busyBlock, busySession, wshrpc.CommandJudgeStartData{}, judgeBusyLine},
		{"a judge still reading, again", busyBlock, busySession, wshrpc.CommandJudgeStartData{Again: true}, judgeBusyLine},
		{"an agent with no transcript cut", codexBlock, codexSession, wshrpc.CommandJudgeStartData{}, judgeUnsupportedLine},
		{"no finished turn", freshBlock, freshSession, wshrpc.CommandJudgeStartData{}, agentsessions.ErrNoFinishedTurn.Error()},
		{"again with no judge", freshBlock, freshSession, wshrpc.CommandJudgeStartData{Again: true}, judgeNoVerdictLine},
		{"again with only a failed judge", failedBlock, failedSession, wshrpc.CommandJudgeStartData{Again: true}, judgeNoVerdictLine},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := len(listJudges(t, tc.session))
			tc.data.BlockId = tc.block
			rec, err := (&WshServer{}).JudgeStartCommand(ctx, tc.data)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("JudgeStartCommand = %+v, %v; want an error containing %q", rec, err, tc.want)
			}
			if after := len(listJudges(t, tc.session)); after != before {
				t.Fatalf("a refused judge wrote a record: %d records, had %d", after, before)
			}
		})
	}
	if len(*armed) != 0 {
		t.Fatalf("a refused judge armed a watcher: %+v", *armed)
	}
}

func TestJudgeStartWritesTheRecordAndCut(t *testing.T) {
	for _, harness := range []string{"claude", "pi"} {
		t.Run(harness, func(t *testing.T) {
			ctx := context.Background()
			armed := stubArmJudge(t)
			cwd := t.TempDir()
			tabId, blockId, session := seedJudgeAgent(t, ctx, harness, cwd)
			cut := agentsessions.JudgeCut{Text: "user: why is ingest slow?", Tokens: 6, Cwd: cwd + "/sub",
				Judged: agentsessions.JudgedMessage{Uuid: "msg-9", Text: "## Three targeted fixes\n...", Subject: "Three targeted fixes", Ts: 1234}}
			calls := stubCut(t, cut, nil)

			rec, err := (&WshServer{}).JudgeStartCommand(ctx, wshrpc.CommandJudgeStartData{BlockId: blockId, Line: "look at the bench"})
			if err != nil {
				t.Fatalf("JudgeStartCommand: %v", err)
			}
			if len(*calls) != 1 || (*calls)[0] != (cutCall{cwd + "/" + session + ".jsonl", harness, true, minijudge.BudgetTokens}) {
				t.Fatalf("cut calls = %+v, want one on the block's transcript, its runtime, mid-turn, with the budget", *calls)
			}
			stored := listJudges(t, session)
			if len(stored) != 1 || stored[0].Id != rec.Id {
				t.Fatalf("stored %+v, want the returned record", stored)
			}
			got := stored[0]
			if got.State != wshrpc.JudgeState_Picking || got.BlockId != blockId || got.Line != "look at the bench" ||
				got.JudgedUuid != "msg-9" || got.JudgedText != cut.Judged.Text || got.JudgedTs != 1234 ||
				got.Subject != "Three targeted fixes" || got.CutTokens != 6 || got.Model != minijudge.Model || got.AskedTs == 0 {
				t.Fatalf("record = %+v", got)
			}
			if text, err := minijudge.ReadCut(session, rec.Id); err != nil || text != cut.Text {
				t.Fatalf("stored cut = %q, %v", text, err)
			}
			want := judgeSession{Session: session, Id: rec.Id, TabId: tabId, Cwd: cut.Cwd, Harness: harness}
			if len(*armed) != 1 || (*armed)[0] != want {
				t.Fatalf("armed %+v, want %+v", *armed, want)
			}
		})
	}
}

func TestJudgeAgainReusesTheCutAndJudgedMessage(t *testing.T) {
	ctx := context.Background()
	armed := stubArmJudge(t)
	calls := stubCut(t, agentsessions.JudgeCut{}, errors.New("judge again must not cut the transcript"))
	cwd := t.TempDir()
	_, blockId, session := seedJudgeAgent(t, ctx, "claude", cwd)
	older := doneJudge(t, session, blockId, 100)
	newest := doneJudge(t, session, blockId, 200)

	for _, tc := range []struct {
		name    string
		earlier string
		want    *wshrpc.JudgeRecord
	}{
		{"the newest verdict by default", "", newest},
		{"a named verdict", older.Id, older},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec, err := (&WshServer{}).JudgeStartCommand(ctx, wshrpc.CommandJudgeStartData{BlockId: blockId, Again: true, Earlier: tc.earlier, Line: "it was 5 of 15"})
			if err != nil {
				t.Fatalf("JudgeStartCommand: %v", err)
			}
			if rec.Earlier != tc.want.Id || rec.AgainLine != "it was 5 of 15" || rec.Line != tc.want.Line ||
				rec.JudgedUuid != tc.want.JudgedUuid || rec.JudgedText != tc.want.JudgedText || rec.JudgedTs != tc.want.JudgedTs ||
				rec.Subject != tc.want.Subject || rec.CutTokens != tc.want.CutTokens {
				t.Fatalf("record = %+v, want the judged message of %s", rec, tc.want.Id)
			}
			if text, err := minijudge.ReadCut(session, rec.Id); err != nil || text != "THE EARLIER CUT" {
				t.Fatalf("cut = %q, %v; want the earlier record's", text, err)
			}
			// one judge at a time: this one settles before the next case starts another
			rec.State = wshrpc.JudgeState_Failed
			saveJudge(t, rec)
		})
	}
	if len(*calls) != 0 {
		t.Fatalf("judge again cut the transcript: %+v", *calls)
	}
	if len(*armed) != 2 || (*armed)[0].Cwd != cwd {
		t.Fatalf("armed %+v, want two judges in the agent's cwd", *armed)
	}
}

func TestJudgeLaunchRecordsTheRun(t *testing.T) {
	ctx := context.Background()
	launched := stubLaunchBrainstormSession(t, "run-7", nil)
	cwd := t.TempDir()
	tabId, blockId, session := seedJudgeAgent(t, ctx, "pi", cwd)
	rec := &wshrpc.JudgeRecord{Id: uuid.NewString(), Session: session, BlockId: blockId, State: wshrpc.JudgeState_Picking,
		Subject: "three targeted fixes", Line: "look at the bench"}
	saveJudge(t, rec)

	if err := launchJudgeRun(ctx, judgeSession{Session: session, Id: rec.Id, TabId: tabId, Cwd: cwd, Harness: "pi"}); err != nil {
		t.Fatalf("launchJudgeRun: %v", err)
	}
	if len(*launched) != 1 {
		t.Fatalf("launched %d sessions, want 1", len(*launched))
	}
	s := (*launched)[0]
	cutPath, _ := minijudge.CutPath(session, rec.Id)
	pickPath, _ := minijudge.PickPath(session, rec.Id)
	if s.Role != jarvis.UsageRole_MiniJudge || s.Route != (waveobj.RoutePin{Runtime: "claude", Model: "opus"}) ||
		s.Lead != "pi:"+session || s.Tree != cwd || s.ChannelId == "" || s.WorkspaceId == "" {
		t.Fatalf("launched %+v", s)
	}
	for _, want := range []string{cutPath, pickPath, rec.Line} {
		if !strings.Contains(s.Prompt, want) {
			t.Errorf("the phase one prompt lacks %q", want)
		}
	}
	got, err := minijudge.Get(session, rec.Id)
	if err != nil || got.RunId != "run-7" || got.ChannelId != s.ChannelId || got.State != wshrpc.JudgeState_Picking {
		t.Fatalf("record = %+v, %v; want picking on run-7", got, err)
	}
}

func TestJudgeLaunchErrorFails(t *testing.T) {
	ctx := context.Background()
	stubLaunchBrainstormSession(t, "", errors.New("claude is not installed"))
	cwd := t.TempDir()
	tabId, blockId, session := seedJudgeAgent(t, ctx, "claude", cwd)
	rec := &wshrpc.JudgeRecord{Id: uuid.NewString(), Session: session, BlockId: blockId, State: wshrpc.JudgeState_Picking}
	saveJudge(t, rec)

	watchJudge(ctx, judgeSession{Session: session, Id: rec.Id, TabId: tabId, Cwd: cwd}) // returns at once: the launch failed

	got, _ := minijudge.Get(session, rec.Id)
	if got.State != wshrpc.JudgeState_Failed || !strings.Contains(got.Reason, "claude is not installed") || got.EndTs == 0 {
		t.Fatalf("record = %+v, want failed with the launch error", got)
	}
}

// seedLaunchedJudge saves a judge in state on run-1, whose worker is a tab of its own, and stubs reading that run.
// It returns the record, the judge's own block and the run.
func seedLaunchedJudge(t *testing.T, ctx context.Context, state string) (*wshrpc.JudgeRecord, string, *waveobj.Run) {
	t.Helper()
	_, agentBlock, session := seedJudgeAgent(t, ctx, "claude", t.TempDir())
	judgeTab, judgeBlock := seedAgentTab(t, ctx, nil)
	run := &waveobj.Run{ID: "run-1", Status: jarvis.RunStatus_Executing,
		Phases: []waveobj.RunPhase{{State: jarvis.PhaseState_Running, WorkerOrefs: []string{"tab:" + judgeTab}}}}
	stubReadBrainstormRun(t, run)
	rec := &wshrpc.JudgeRecord{Id: uuid.NewString(), Session: session, BlockId: agentBlock, State: state,
		StartedTs: time.Now().UnixMilli(), RunId: run.ID, ChannelId: "ch-1", JudgedText: "PROPOSAL: three targeted fixes"}
	saveJudge(t, rec)
	return rec, judgeBlock, run
}

func writePick(t *testing.T, rec *wshrpc.JudgeRecord, text string) {
	t.Helper()
	path, _ := minijudge.PickPath(rec.Session, rec.Id)
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestJudgeSendsTheCheckOnceAfterThePick(t *testing.T) {
	ctx := context.Background()
	delivered := stubDeliver(t)
	rec, judgeBlock, _ := seedLaunchedJudge(t, ctx, wshrpc.JudgeState_Picking)
	s := judgeSession{Session: rec.Session, Id: rec.Id}

	if tickJudge(ctx, s, time.Now().UnixMilli()) {
		t.Fatal("a judge with no pick settled")
	}
	if len(*delivered) != 0 {
		t.Fatalf("phase two went before the pick: %+v", *delivered)
	}
	writePick(t, rec, judgeTestPick)
	for range 2 {
		if tickJudge(ctx, s, time.Now().UnixMilli()) {
			t.Fatal("a judge checking the proposal settled")
		}
	}
	if len(*delivered) != 1 || (*delivered)[0].block != judgeBlock || !strings.Contains((*delivered)[0].text, rec.JudgedText) {
		t.Fatalf("delivered %+v, want phase two once, to the judge's block %s", *delivered, judgeBlock)
	}
	got, _ := minijudge.Get(rec.Session, rec.Id)
	if got.State != wshrpc.JudgeState_Checking || got.PickTs == 0 {
		t.Fatalf("record = %+v, want checking with its pick time", got)
	}
}

func TestJudgeCheckingTicks(t *testing.T) {
	ctx := context.Background()
	stopped := stubStopStageSession(t)
	for _, tc := range []struct {
		name, status, report, wantState, wantReason string
		wantStopped                                 bool
	}{
		{"a usable verdict lands", jarvis.RunStatus_Done, judgeTestReport, wshrpc.JudgeState_Done, "", false},
		{"an unusable report fails", jarvis.RunStatus_Done, "Disagrees.", wshrpc.JudgeState_Failed, minijudge.UnusableHead, false},
		{"no report fails", jarvis.RunStatus_Done, "", wshrpc.JudgeState_Failed, minijudge.EndedWithoutVerdictReason, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec, _, run := seedLaunchedJudge(t, ctx, wshrpc.JudgeState_Checking)
			run.Status, run.Report = tc.status, tc.report
			writePick(t, rec, judgeTestPick)
			if !tickJudge(ctx, judgeSession{Session: rec.Session, Id: rec.Id}, time.Now().UnixMilli()) {
				t.Fatal("the tick did not settle the judge")
			}
			got, _ := minijudge.Get(rec.Session, rec.Id)
			if got.State != tc.wantState || !strings.Contains(got.Reason, tc.wantReason) || got.EndTs == 0 {
				t.Fatalf("record = %+v, want %s with %q", got, tc.wantState, tc.wantReason)
			}
			if tc.wantState == wshrpc.JudgeState_Done {
				if got.Verdict == nil || got.Verdict.Pick.Text != judgeTestPick || len(got.Verdict.Edits) != 1 ||
					got.Verdict.Edits[0].Claims[0].Status != wshrpc.JudgeClaim_Wrong {
					t.Fatalf("verdict = %+v, want the pick file's text and the edit with its wrong claim", got.Verdict)
				}
			}
		})
	}
	if len(*stopped) != 0 {
		t.Fatalf("stopped %v: a finished run needs no stop", *stopped)
	}
}

func TestJudgeLostFailsAndStops(t *testing.T) {
	ctx := context.Background()
	stopped := stubStopStageSession(t)
	ch, err := wstore.CreateChannel(ctx, "judge-lost", t.TempDir())
	if err != nil {
		t.Fatalf("CreateChannel: %v", err)
	}
	run := jarvis.NewRun("judge", "ws-1", ch.ProjectPath, nil, jarvis.RunMode_Quick, jarvis.QuickPlaybook(), 1)
	run.StageRole = jarvis.UsageRole_MiniJudge
	if err := wstore.AppendRun(ctx, ch.OID, run); err != nil {
		t.Fatalf("AppendRun: %v", err)
	}
	_, blockId, session := seedJudgeAgent(t, ctx, "claude", t.TempDir())
	now := time.Now().UnixMilli()
	rec := &wshrpc.JudgeRecord{Id: uuid.NewString(), Session: session, BlockId: blockId, State: wshrpc.JudgeState_Picking,
		RunId: run.ID, ChannelId: ch.OID, StartedTs: now - orchestrate.ReviewTimeout.Milliseconds() - 1}
	saveJudge(t, rec)

	if !tickJudge(ctx, judgeSession{Session: session, Id: rec.Id}, now) {
		t.Fatal("a judge past its timeout did not settle")
	}
	got, _ := minijudge.Get(session, rec.Id)
	if got.State != wshrpc.JudgeState_Failed || !strings.HasPrefix(got.Reason, minijudge.LostHead) || !strings.Contains(got.Reason, "no verdict") {
		t.Fatalf("record = %+v, want failed as lost", got)
	}
	if !slices.Equal(*stopped, []string{run.ID}) {
		t.Fatalf("stopped %v, want the judge's run %s", *stopped, run.ID)
	}
}

func TestResumeJudgesRearmsOrFails(t *testing.T) {
	ctx := context.Background()
	armed := stubArmJudge(t)
	_, blockId, session := seedJudgeAgent(t, ctx, "claude", t.TempDir())
	launched := &wshrpc.JudgeRecord{Id: uuid.NewString(), Session: session, BlockId: blockId, AskedTs: 1, State: wshrpc.JudgeState_Checking, RunId: "run-1", ChannelId: "ch-1"}
	unlaunched := &wshrpc.JudgeRecord{Id: uuid.NewString(), Session: session, BlockId: blockId, AskedTs: 2, State: wshrpc.JudgeState_Picking}
	done := doneJudge(t, session, blockId, 3)
	saveJudge(t, launched)
	saveJudge(t, unlaunched)

	ResumeJudges(ctx)

	var mine []judgeSession
	for _, s := range *armed {
		if s.Session == session {
			mine = append(mine, s)
		}
	}
	if !slices.Equal(mine, []judgeSession{{Session: session, Id: launched.Id}}) {
		t.Fatalf("re-armed %+v, want only the launched judge", mine)
	}
	recs := listJudges(t, session)
	if recs[0].State != wshrpc.JudgeState_Checking {
		t.Fatalf("launched judge = %+v, want still checking", recs[0])
	}
	if recs[1].State != wshrpc.JudgeState_Failed || recs[1].Reason != judgeRestartedBeforeStartReason {
		t.Fatalf("unlaunched judge = %+v, want failed: %s", recs[1], judgeRestartedBeforeStartReason)
	}
	if recs[2].Id != done.Id || recs[2].State != wshrpc.JudgeState_Done {
		t.Fatalf("done judge = %+v, want left alone", recs[2])
	}
}

func TestJudgeListReturnsTheSessionsJudgesOldestFirst(t *testing.T) {
	ctx := context.Background()
	_, blockId, session := seedJudgeAgent(t, ctx, "claude", t.TempDir())
	newer := doneJudge(t, session, blockId, 200)
	older := doneJudge(t, session, blockId, 100)
	_, otherBlock, otherSession := seedJudgeAgent(t, ctx, "claude", t.TempDir())
	doneJudge(t, otherSession, otherBlock, 50)

	recs, err := (&WshServer{}).JudgeListCommand(ctx, wshrpc.CommandJudgeListData{BlockId: blockId})
	if err != nil {
		t.Fatalf("JudgeListCommand: %v", err)
	}
	if len(recs) != 2 || recs[0].Id != older.Id || recs[1].Id != newer.Id {
		t.Fatalf("listed %+v, want %s then %s", recs, older.Id, newer.Id)
	}
	_, piBlock, _ := seedJudgeAgent(t, ctx, "pi", t.TempDir())
	if recs, err := (&WshServer{}).JudgeListCommand(ctx, wshrpc.CommandJudgeListData{BlockId: piBlock}); err != nil || len(recs) != 0 {
		t.Fatalf("a pi agent's judges = %+v, %v; want none and no error", recs, err)
	}
}

// stubPromptBlock makes every block read as pb and records what is typed into one.
func stubPromptBlock(t *testing.T, pb promptBlock) *[]agentsDelivery {
	t.Helper()
	var typed []agentsDelivery
	oldType, oldPrompt := typeAgentMessage, readPromptBlock
	typeAgentMessage = func(blockId, text string) { typed = append(typed, agentsDelivery{blockId, text}) }
	readPromptBlock = func(context.Context, string) (promptBlock, error) { return pb, nil }
	t.Cleanup(func() { typeAgentMessage, readPromptBlock = oldType, oldPrompt })
	return &typed
}

func stubLivePromptBlock(t *testing.T) *[]agentsDelivery {
	t.Helper()
	return stubPromptBlock(t, promptBlock{Stored: true, ShellRunning: true})
}

// the person's text goes first in one message, and an attachments block it ends with stays last so the transcript
// still finds it
func TestJudgeSendWithTextTypesOneMessageTextFirst(t *testing.T) {
	const attachments = "Attachments (read these files):\n- C:\\shots\\a.png\n- C:\\shots\\b.png"
	for _, tc := range []struct {
		name, text, head, tail string
	}{
		{"text", "go with the judge's pick", "go with the judge's pick\n\n", ""},
		{"text and attachments", "go with the judge's pick\n\n" + attachments, "go with the judge's pick\n\n", "\n\n" + attachments},
		{"attachments alone", attachments + "\n", "", "\n\n" + attachments},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			typed := stubLivePromptBlock(t)
			_, blockId, session := seedJudgeAgent(t, ctx, "claude", t.TempDir())
			rec := doneJudge(t, session, blockId, 100)

			data := wshrpc.CommandJudgeSendData{BlockId: blockId, Id: rec.Id, Text: tc.text}
			if err := (&WshServer{}).JudgeSendCommand(ctx, data); err != nil {
				t.Fatalf("JudgeSendCommand: %v", err)
			}
			want := agentsDelivery{blockId, tc.head + minijudge.AgentMessage(rec) + tc.tail}
			if len(*typed) != 1 || (*typed)[0] != want {
				t.Fatalf("typed %+v, want one message %+v", *typed, want)
			}
			if got, _ := minijudge.Get(session, rec.Id); got.SentTs == 0 {
				t.Fatalf("record = %+v, want sentts stamped", got)
			}
		})
	}
}

// a verdict takes the route the person's box line takes: a stopped worker resumes with it, a conductor is offered it
// as the person's, and one nothing reaches is refused and left unsent
func TestJudgeSendRoutesLikeABoxLine(t *testing.T) {
	type offer struct {
		tabId, text string
		person      bool
	}
	for _, tc := range []struct {
		name    string
		pb      func(tabId string) promptBlock
		resumed bool
		offered bool
		sent    bool
	}{
		{name: "stopped worker", pb: func(tabId string) promptBlock { return promptBlock{Stored: true, WorkerTab: tabId} },
			resumed: true, sent: true},
		{name: "booting conductor", pb: func(tabId string) promptBlock {
			return promptBlock{Stored: true, ShellRunning: true, ConductorTab: tabId}
		}, offered: true, sent: true},
		{name: "no live terminal", pb: func(string) promptBlock { return promptBlock{Stored: true} }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			tabId, blockId, session := seedJudgeAgent(t, ctx, "claude", t.TempDir())
			typed := stubPromptBlock(t, tc.pb(tabId))
			calls := scriptWorkers(t, nil)
			old := messageConductor
			t.Cleanup(func() { messageConductor = old })
			var offers []offer
			messageConductor = func(_ context.Context, tabId, text string, person bool) (bool, error) {
				offers = append(offers, offer{tabId, text, person})
				return true, nil
			}
			rec := doneJudge(t, session, blockId, 100)
			msg := minijudge.AgentMessage(rec)

			err := (&WshServer{}).JudgeSendCommand(ctx, wshrpc.CommandJudgeSendData{BlockId: blockId, Id: rec.Id})
			if (err == nil) != tc.sent {
				t.Fatalf("err = %v, want sent %v", err, tc.sent)
			}
			if len(*typed) != 0 {
				t.Errorf("typed %+v, want nothing typed", *typed)
			}
			var wantResumed []agentsDelivery
			if tc.resumed {
				wantResumed = []agentsDelivery{{tabId, msg}}
			}
			if !slices.Equal(calls.resumed, wantResumed) {
				t.Errorf("resumed %+v, want %+v", calls.resumed, wantResumed)
			}
			var wantOffers []offer
			if tc.offered {
				wantOffers = []offer{{tabId, msg, true}}
			}
			if !slices.Equal(offers, wantOffers) {
				t.Errorf("offered the conductor %+v, want %+v", offers, wantOffers)
			}
			if got, _ := minijudge.Get(session, rec.Id); (got.SentTs != 0) != tc.sent {
				t.Errorf("sentts = %d, want stamped %v", got.SentTs, tc.sent)
			}
		})
	}
}

func TestJudgeSendTypesTheVerdictAndStampsIt(t *testing.T) {
	ctx := context.Background()
	typed := stubLivePromptBlock(t)
	_, blockId, session := seedJudgeAgent(t, ctx, "claude", t.TempDir())
	rec := doneJudge(t, session, blockId, 100)

	if err := (&WshServer{}).JudgeSendCommand(ctx, wshrpc.CommandJudgeSendData{BlockId: blockId, Id: rec.Id}); err != nil {
		t.Fatalf("JudgeSendCommand: %v", err)
	}
	if len(*typed) != 1 || (*typed)[0] != (agentsDelivery{blockId, minijudge.AgentMessage(rec)}) {
		t.Fatalf("typed %+v, want the verdict to the agent's block", *typed)
	}
	if got, _ := minijudge.Get(session, rec.Id); got.SentTs == 0 {
		t.Fatalf("record = %+v, want sentts stamped", got)
	}

	failed := &wshrpc.JudgeRecord{Id: uuid.NewString(), Session: session, BlockId: blockId, AskedTs: 200, State: wshrpc.JudgeState_Failed}
	saveJudge(t, failed)
	if err := (&WshServer{}).JudgeSendCommand(ctx, wshrpc.CommandJudgeSendData{BlockId: blockId, Id: failed.Id}); err == nil {
		t.Fatal("a judge with no verdict was sent")
	}
	if len(*typed) != 1 {
		t.Fatalf("typed %+v after a refused send", *typed)
	}
}
