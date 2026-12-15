// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/runroute"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func dagOwner(t *testing.T, ctx context.Context, g *waveobj.TaskGroup) *waveobj.Run {
	t.Helper()
	owner, err := wstore.GetRun(ctx, g.ChannelId, g.RunID)
	if err != nil {
		t.Fatal(err)
	}
	return owner
}

// a stage session works no task: its run is placed in the dag by its role, and counted under it
func TestSpawnStageSessionRecordsARunWithItsRoleAndNoTask(t *testing.T) {
	ctx, dag := seedPendingDag(t)
	calls := captureSpawns(t)
	f := newFakeLead(t)
	owner := dagOwner(t, ctx, dag)
	tree := t.TempDir()
	runID, err := spawnStageSession(ctx, ctx, dag, owner, StageSession{Role: "verifier", Label: "final check", Tree: tree, Prompt: "judge it"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := (*calls)[0]
	if c.cwd != tree || c.prompt != "judge it" || c.opts.TaskId != "" || c.opts.RunId != runID || c.opts.SessionId == "" || c.opts.Label != "final check" || !c.opts.ShortCache || !c.opts.StrictMCP || !c.opts.NoSlashCommands || c.opts.Tools != judgeTools {
		t.Fatalf("spawned %+v", c)
	}
	if c.cap.Runtime != runroute.DefaultRuntime(owner.Runtime) {
		t.Fatalf("the session runs on the lead's route, got %q", c.cap.Runtime)
	}
	ch, err := wstore.DBMustGet[*waveobj.Channel](ctx, dag.ChannelId)
	if err != nil {
		t.Fatal(err)
	}
	if ch.Name == "" || c.project != ch.Name {
		t.Fatalf("stage session project = %q, want the channel's name %q", c.project, ch.Name)
	}
	run, err := wstore.GetRun(ctx, dag.ChannelId, runID)
	if err != nil {
		t.Fatal(err)
	}
	if run.StageRole != "verifier" || run.SessionId != c.opts.SessionId || run.DagORef != dag.OID || run.TaskId != "" || run.Review || run.ProjectPath != tree {
		t.Fatalf("stage run = %+v", run)
	}
	if jarvis.UsageRole(run) != "verifier" {
		t.Fatalf("usage role = %q", jarvis.UsageRole(run))
	}
	if f.countKind(waveobj.RunEventKindStageSessionStarted) != 1 {
		t.Fatalf("want one stage-session-started row, got %v", f.rows)
	}
}

// a judging session no dag owns (the brainstorm builder check) is a child run with its role and no dag
func TestLaunchJudgingSessionOutsideADag(t *testing.T) {
	ctx := context.Background()
	calls := captureSpawns(t)
	ch, err := wstore.CreateChannel(ctx, "judging-session-test", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	tree := t.TempDir()
	route := waveobj.RoutePin{Runtime: "claude", Model: "haiku"}
	runID, err := LaunchJudgingSession(ctx, JudgingSession{
		ChannelId: ch.OID, WorkspaceId: "ws-1", Role: jarvis.UsageRole_Verifier, Label: "check", Tree: tree, Prompt: "judge it", Route: route,
	})
	if err != nil {
		t.Fatal(err)
	}
	c := (*calls)[0]
	if c.cwd != tree || c.prompt != "judge it" || c.opts.RunId != runID || c.opts.SessionId == "" || c.cap.Runtime != "claude" {
		t.Fatalf("spawned %+v", c)
	}
	run, err := wstore.GetRun(ctx, ch.OID, runID)
	if err != nil {
		t.Fatal(err)
	}
	if run.StageRole != jarvis.UsageRole_Verifier || run.DagORef != "" || run.SessionId != c.opts.SessionId || run.Runtime != "claude" || run.Model != "haiku" {
		t.Fatalf("judging run = %+v", run)
	}
}

// a brainstorm's judge records the agent it was started for, so usage can fold its tokens into that session
func TestLaunchJudgingSessionRecordsTheLead(t *testing.T) {
	ctx := context.Background()
	captureSpawns(t)
	ch, err := wstore.CreateChannel(ctx, "judging-session-test", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	runID, err := LaunchJudgingSession(ctx, JudgingSession{
		ChannelId: ch.OID, WorkspaceId: "ws-1", Role: jarvis.UsageRole_BrainstormJudge, Tree: t.TempDir(), Prompt: "weigh it",
		Route: waveobj.RoutePin{Runtime: "claude"}, Lead: "pi:lead-session",
	})
	if err != nil {
		t.Fatal(err)
	}
	run, err := wstore.GetRun(ctx, ch.OID, runID)
	if err != nil {
		t.Fatal(err)
	}
	if run.BrainstormLead != "pi:lead-session" {
		t.Fatalf("brainstorm lead = %q, want pi:lead-session", run.BrainstormLead)
	}
}

func TestLaunchJudgingSessionNeedsARoute(t *testing.T) {
	ctx := context.Background()
	calls := captureSpawns(t)
	ch, err := wstore.CreateChannel(ctx, "judging-session-test", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := LaunchJudgingSession(ctx, JudgingSession{ChannelId: ch.OID, Role: jarvis.UsageRole_Verifier, Tree: t.TempDir()}); err == nil {
		t.Fatal("an empty route must be an error")
	}
	if len(*calls) != 0 {
		t.Fatalf("nothing is spawned without a route, got %d spawns", len(*calls))
	}
}

func TestSpawnStageSessionReportsASpawnFailure(t *testing.T) {
	ctx, dag := seedPendingDag(t)
	allowWorkerHarnessForTest(t)
	old := spawnWorker
	spawnWorker = func(context.Context, runroute.Capability, string, string, string, string, jarvis.RunWorkerOptions) (string, error) {
		return "", errors.New("no terminal")
	}
	restoreAfterStages(t, func() { spawnWorker = old })
	if _, err := spawnStageSession(ctx, ctx, dag, dagOwner(t, ctx, dag), StageSession{Role: "verifier", Tree: t.TempDir()}, nil); err == nil || !strings.Contains(err.Error(), "no terminal") {
		t.Fatalf("want the spawn's error, got %v", err)
	}
}

func TestStageSessionLost(t *testing.T) {
	ctx, dag := seedPendingDag(t)
	captureSpawns(t)
	newFakeLead(t)
	runID, err := spawnStageSession(ctx, ctx, dag, dagOwner(t, ctx, dag), StageSession{Role: "verifier", Tree: t.TempDir()}, nil)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UnixMilli()
	if reason, _ := stageSessionLost(ctx, dag, runID, now, now); reason != "" {
		t.Fatalf("a fresh session is working, got %q", reason)
	}
	if reason, _ := stageSessionLost(ctx, dag, runID, now-ReviewTimeout.Milliseconds()-1, now); !strings.Contains(reason, "no verdict within") {
		t.Fatalf("past the timeout, got %q", reason)
	}
	endRun(t, ctx, dag.ChannelId, runID)
	if reason, _ := stageSessionLost(ctx, dag, runID, now, now); reason != "it ended without a verdict" {
		t.Fatalf("an ended session, got %q", reason)
	}
}

// run b4e4a19d: a reviewer that ends its turn with no verdict is lost once the grace passes, not at the timeout
func TestJudgeIdleAtItsPromptIsLostAfterTheGrace(t *testing.T) {
	ctx, dag := seedPendingDag(t)
	captureSpawns(t)
	newFakeLead(t)
	runID, err := spawnStageSession(ctx, ctx, dag, dagOwner(t, ctx, dag), StageSession{Role: jarvis.UsageRole_PlanReviewer, Tree: t.TempDir()}, nil)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UnixMilli()
	review := &waveobj.TaskNode{ReviewRunID: runID, ReviewSpawnedTs: now}
	stubTurnEnded(t, now-TurnEndedGrace.Milliseconds()+1000)
	if reason, _ := stageSessionLost(ctx, dag, runID, now, now); reason != "" {
		t.Fatalf("stage session within the grace is working, got %q", reason)
	}
	if reason, _ := reviewerLost(ctx, dag, review, now); reason != "" {
		t.Fatalf("reviewer within the grace is working, got %q", reason)
	}
	stubTurnEnded(t, now-TurnEndedGrace.Milliseconds()-1)
	if reason, want := lostReason(stageSessionLost(ctx, dag, runID, now, now)), "it ended its turn without a verdict"; reason != want {
		t.Fatalf("stage session: got %q, want %q", reason, want)
	}
	if reason, want := lostReason(reviewerLost(ctx, dag, review, now)), "reviewer ended its turn without a verdict"; reason != want {
		t.Fatalf("reviewer: got %q, want %q", reason, want)
	}
}

// a session that cannot start is retried on the next tick, once
func TestTendStageSessionGivesUpAfterOneRespawn(t *testing.T) {
	ctx, dag := seedPendingDag(t)
	allowWorkerHarnessForTest(t)
	old := spawnWorker
	spawnWorker = func(context.Context, runroute.Capability, string, string, string, string, jarvis.RunWorkerOptions) (string, error) {
		return "", errors.New("no terminal")
	}
	restoreAfterStages(t, func() { spawnWorker = old })
	owner := dagOwner(t, ctx, dag)
	session := func() (StageSession, error) { return StageSession{Role: "verifier", Tree: t.TempDir()}, nil }
	var runID string
	var startedTs int64
	var respawns int
	var afterCommit []func()
	if reason, _ := tendStageSession(ctx, ctx, dag, owner, "verifier", "", session, &runID, &startedTs, &respawns, 1, &afterCommit); reason != "" || respawns != 1 {
		t.Fatalf("the first failure is retried, got %q with %d respawns", reason, respawns)
	}
	if reason, _ := tendStageSession(ctx, ctx, dag, owner, "verifier", "", session, &runID, &startedTs, &respawns, 2, &afterCommit); !strings.Contains(reason, "could not start: no terminal") {
		t.Fatalf("the second failure gives up, got %q", reason)
	}
}

// a session whose brief cannot be built is spent like one that could not start, and nothing is spawned
func TestTendStageSessionCountsABuilderErrorAsASpawnFailure(t *testing.T) {
	ctx, dag := seedPendingDag(t)
	calls := captureSpawns(t)
	owner := dagOwner(t, ctx, dag)
	session := func() (StageSession, error) { return StageSession{}, errors.New("no diff") }
	var runID string
	var startedTs int64
	var respawns int
	var afterCommit []func()
	if reason, _ := tendStageSession(ctx, ctx, dag, owner, "verifier", "", session, &runID, &startedTs, &respawns, 1, &afterCommit); reason != "" || respawns != 1 {
		t.Fatalf("the first builder error is retried, got %q with %d respawns", reason, respawns)
	}
	if reason, _ := tendStageSession(ctx, ctx, dag, owner, "verifier", "", session, &runID, &startedTs, &respawns, 2, &afterCommit); reason != "it could not start: no diff" {
		t.Fatalf("the second builder error gives up, got %q", reason)
	}
	if len(*calls) != 0 || runID != "" {
		t.Fatalf("nothing is spawned without a brief, got %d spawns and run %q", len(*calls), runID)
	}
}

// a session with its own route runs on it, and its lens rides on the started event; the final verifier has none
func TestSpawnStageSessionRunsOnItsRouteAndNamesItsLens(t *testing.T) {
	ctx, dag := seedPendingDag(t)
	calls := captureSpawns(t)
	f := newFakeLead(t)
	owner := dagOwner(t, ctx, dag)
	route := waveobj.RoutePin{Runtime: "claude", Model: "haiku"}
	runID, err := spawnStageSession(ctx, ctx, dag, owner, StageSession{Role: jarvis.UsageRole_PlanReviewer, Tree: t.TempDir(), Lens: PlanReviewLens_Second, Route: route}, nil)
	if err != nil {
		t.Fatal(err)
	}
	run, err := wstore.GetRun(ctx, dag.ChannelId, runID)
	if err != nil {
		t.Fatal(err)
	}
	if run.Runtime != "claude" || run.Model != "haiku" || (*calls)[0].cap.Runtime != "claude" {
		t.Fatalf("the session runs on its route, got run %s/%s", run.Runtime, run.Model)
	}
	if _, err := spawnStageSession(ctx, ctx, dag, owner, StageSession{Role: jarvis.UsageRole_Verifier, Tree: t.TempDir()}, nil); err != nil {
		t.Fatal(err)
	}
	var lenses []any
	for _, row := range f.rows {
		if row["eventkind"] == waveobj.RunEventKindStageSessionStarted {
			lens, ok := row["lens"]
			lenses = append(lenses, lens, ok)
		}
	}
	if want := []any{PlanReviewLens_Second, true, nil, false}; !reflect.DeepEqual(lenses, want) {
		t.Fatalf("started rows' lens = %v, want %v", lenses, want)
	}
}

// Run bf3a2fe3's reviewer: its route refused every turn, it sat idle, and the review failed as a plain timeout
func TestLostSessionsSayWhyTheirLastTurnFailed(t *testing.T) {
	ctx, dag := seedPendingDag(t)
	captureSpawns(t)
	newFakeLead(t)
	stubSessionsRoot(t, t.TempDir())
	runID, err := spawnStageSession(ctx, ctx, dag, dagOwner(t, ctx, dag), StageSession{Role: "verifier", Tree: t.TempDir()}, nil)
	if err != nil {
		t.Fatal(err)
	}
	run, err := wstore.GetRun(ctx, dag.ChannelId, runID)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UnixMilli()
	timedOut := now - ReviewTimeout.Milliseconds() - 1
	if reason, want := lostReason(stageSessionLost(ctx, dag, runID, timedOut, now)), "it gave no verdict within "+ReviewTimeout.String(); reason != want {
		t.Fatalf("with no transcript, got %q, want %q", reason, want)
	}
	writeFailedTurn(t, run, deadRouteError, time.Now())
	if reason, _ := stageSessionLost(ctx, dag, runID, now, now); reason != "" {
		t.Fatalf("a failed turn alone does not end a session before the timeout, got %q", reason)
	}
	failed := "; its last turn failed: " + deadRouteError
	if reason, want := lostReason(stageSessionLost(ctx, dag, runID, timedOut, now)), "it gave no verdict within "+ReviewTimeout.String()+failed; reason != want {
		t.Fatalf("stage session: got %q, want %q", reason, want)
	}
	review := &waveobj.TaskNode{ReviewRunID: runID, ReviewSpawnedTs: timedOut}
	if reason, want := lostReason(reviewerLost(ctx, dag, review, now)), "reviewer gave no verdict within "+ReviewTimeout.String()+failed; reason != want {
		t.Fatalf("reviewer: got %q, want %q", reason, want)
	}
	endRun(t, ctx, dag.ChannelId, runID)
	if reason, want := lostReason(stageSessionLost(ctx, dag, runID, now, now)), "it ended without a verdict"+failed; reason != want {
		t.Fatalf("ended session: got %q, want %q", reason, want)
	}
}

// lostReason is the reason alone, marked when final so that a comparison with a plain reason fails.
func lostReason(reason string, final bool) string {
	if final {
		return "final: " + reason
	}
	return reason
}

// a refusal the session has stopped retrying ends it before any timeout, and as final: a replacement on the same
// route would be refused too. An error that passes with time is not one.
func TestRefusedSessionsAreLostAtOnceAndForGood(t *testing.T) {
	ctx, dag := seedPendingDag(t)
	captureSpawns(t)
	newFakeLead(t)
	stubSessionsRoot(t, t.TempDir())
	runID, err := spawnStageSession(ctx, ctx, dag, dagOwner(t, ctx, dag), StageSession{Role: "verifier", Tree: t.TempDir()}, nil)
	if err != nil {
		t.Fatal(err)
	}
	run, err := wstore.GetRun(ctx, dag.ChannelId, runID)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UnixMilli()
	settled := time.Now().Add(-RefusedQuiet - time.Second)
	writeFailedTurn(t, run, busyRouteError, settled)
	if reason, final := stageSessionLost(ctx, dag, runID, now, now); reason != "" || final {
		t.Fatalf("a 502 is not a refusal, got %q final %v", reason, final)
	}
	writeFailedTurn(t, run, deadRouteError, settled)
	if reason, final := stageSessionLost(ctx, dag, runID, now, now); reason != "its route refused it: "+deadRouteError || !final {
		t.Fatalf("stage session: got %q final %v", reason, final)
	}
	review := &waveobj.TaskNode{ReviewRunID: runID, ReviewSpawnedTs: now}
	if reason, final := reviewerLost(ctx, dag, review, now); reason != "reviewer's route refused it: "+deadRouteError || !final {
		t.Fatalf("reviewer: got %q final %v", reason, final)
	}
}

// 2026-12-09: a burst of plan starts spawned every reviewer at once, none of them asking the gate
func TestPlanReviewWaitsAtTheGateWithoutSpendingARespawn(t *testing.T) {
	ctx, dag := seedPlanReviewDag(t)
	calls := captureSpawns(t)
	newFakeLead(t)
	cleanBook(t)
	held := make(chan memgate.Event, 2*len(planRoundOneLenses))
	memgate.SetEventSink(func(ev memgate.Event) {
		if ev.Kind == memgate.EventHeld {
			held <- ev
		}
	})
	t.Cleanup(func() { memgate.SetEventSink(nil) })
	blocker, ok := memgate.TryAdmit(memgate.Request{Tag: memgate.Tag{Role: "test"}})
	if !ok {
		t.Fatal("an empty book must admit")
	}
	restoreFree := memgate.SetFreeForTest(func() (uint64, error) { return 0, nil })
	t.Cleanup(func() {
		restoreFree()
		blocker.Release()
	})

	schedule(t, ctx, dag.OID)
	if len(*calls) != 0 {
		t.Fatalf("a gate that refuses must hold the reviewers, got %d spawns", len(*calls))
	}
	for _, r := range loadDag(t, ctx, dag.OID).PlanReview.Reviewers {
		if r.State != PlanReviewerState_Reviewing || r.RunID != "" || r.Respawns != 0 {
			t.Fatalf("a held reviewer waits with its respawns unspent, got %+v", r)
		}
	}
	// each reviewer is its own entry at the gate, so the digest can show each one's hold
	lenses := map[string]bool{}
	for range planRoundOneLenses {
		select {
		case ev := <-held:
			lenses[ev.Tag.Lens] = ev.Tag.Role == jarvis.UsageRole_PlanReviewer
		case <-time.After(5 * time.Second):
			t.Fatalf("held events for lenses %v, want one for each of %v", lenses, planRoundOneLenses)
		}
	}
	for _, lens := range planRoundOneLenses {
		if !lenses[lens] {
			t.Fatalf("plan reviewers held as %v, want one for each of %v", lenses, planRoundOneLenses)
		}
	}
	restoreFree()
	schedule(t, ctx, dag.OID)
	if len(*calls) != len(planRoundOneLenses) {
		t.Fatalf("the tick after the gate admits must spawn the round's %d reviewers, got %d", len(planRoundOneLenses), len(*calls))
	}
}

// a started session's claim belongs to its job; one that could not start gives its claim back
func TestStageSessionClaimIsBoundOrReleased(t *testing.T) {
	for _, tc := range []struct {
		name     string
		spawnErr error
		wantLive int
	}{
		{"started", nil, 1},
		{"spawn fails", errors.New("no terminal"), 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, dag := seedPendingDag(t)
			allowWorkerHarnessForTest(t)
			cleanBook(t)
			t.Cleanup(releaseBoundClaims)
			tab, _ := newWorkerTabWithBlock(t)
			claimsAtSpawn := -1
			old := spawnWorker
			spawnWorker = func(context.Context, runroute.Capability, string, string, string, string, jarvis.RunWorkerOptions) (string, error) {
				claimsAtSpawn = memgate.LiveClaimsForTest()
				return tab, tc.spawnErr
			}
			restoreAfterStages(t, func() { spawnWorker = old })
			session := func() (StageSession, error) { return StageSession{Role: "verifier", Tree: t.TempDir()}, nil }
			var runID string
			var startedTs int64
			var respawns int
			var afterCommit []func()
			tendStageSession(ctx, ctx, dag, dagOwner(t, ctx, dag), "verifier", "", session, &runID, &startedTs, &respawns, 1, &afterCommit)
			if claimsAtSpawn != 1 {
				t.Fatalf("the session must spawn holding a gate claim, the book held %d", claimsAtSpawn)
			}
			if n := memgate.LiveClaimsForTest(); n != tc.wantLive {
				t.Fatalf("the book holds %d claims after the tick, want %d", n, tc.wantLive)
			}
		})
	}
}

// refuseUntilAdmitted makes the gate refuse every start, with the shortage short sets up, until the returned func runs.
func refuseUntilAdmitted(t *testing.T, short func() (restore func())) (admit func()) {
	t.Helper()
	cleanBook(t)
	t.Cleanup(releaseBoundClaims)
	// an empty book always admits one
	blocker, ok := memgate.TryAdmit(memgate.Request{Tag: memgate.Tag{Role: "test"}})
	if !ok {
		t.Fatal("an empty book must admit")
	}
	restore := short()
	admit = sync.OnceFunc(func() {
		restore()
		blocker.Release()
	})
	t.Cleanup(admit)
	return admit
}

// the final stage's two sessions each store the resource the gate held them for, and an admitted start clears it
func TestAHeldFinalSessionStoresItsResourceUntilAdmitted(t *testing.T) {
	noMemory := func() func() { return memgate.SetFreeForTest(func() (uint64, error) { return 0, nil }) }
	noCores := func() func() { return memgate.SetCoresForTest(0) }
	cases := []struct {
		name, resource string
		endReview      bool
		short          func() (restore func())
	}{
		{"verifier on cpu", memgate.ResourceCPU, false, noCores},
		{"verifier on memory", memgate.ResourceMemory, false, noMemory},
		{"end review on cpu", memgate.ResourceCPU, true, noCores},
		{"end review on memory", memgate.ResourceMemory, true, noMemory},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			useVerifier(t)
			calls := captureSpawns(t)
			newFakeLead(t)
			// with no commands the tick that starts the round starts its sessions
			fixture := finalFixture
			if c.endReview {
				fixture = fastTrackFixture
			}
			f := fixture(t, "", "", "")
			admit := refuseUntilAdmitted(t, c.short)
			// a second refused tick must spend nothing either
			schedule(t, f.ctx, f.dagID)
			schedule(t, f.ctx, f.dagID)

			g := f.dag(t)
			if g.Final.State != FinalState_Verifying || g.Final.VerifierRunID != "" || len(*calls) != 0 {
				t.Fatalf("a refused stage waits with no session, got %+v after %d spawns", g.Final, len(*calls))
			}
			if g.Final.Held != c.resource || g.Final.Respawns != 0 {
				t.Fatalf("the verifier's hold: got %q with %d respawns, want %q with none", g.Final.Held, g.Final.Respawns, c.resource)
			}
			if c.endReview {
				if er := g.Final.EndReview; er == nil || er.Held != c.resource || er.Respawns != 0 || er.RunID != "" {
					t.Fatalf("the end review's hold: got %+v, want held for %q with no respawn", er, c.resource)
				}
			}

			admit()
			schedule(t, f.ctx, f.dagID)
			g = f.dag(t)
			if g.Final.VerifierRunID == "" || g.Final.Held != "" {
				t.Fatalf("an admitted verifier clears its hold, got run %q held %q", g.Final.VerifierRunID, g.Final.Held)
			}
			if er := g.Final.EndReview; c.endReview && (er.RunID == "" || er.Held != "") {
				t.Fatalf("an admitted end review clears its hold, got %+v", er)
			}
		})
	}
}
