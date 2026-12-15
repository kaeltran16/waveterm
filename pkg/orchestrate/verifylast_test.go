// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func TestFinalVerifyStandsInOnlyForTheLastMerge(t *testing.T) {
	landed := waveobj.TaskNode{ID: "t-0", Label: "a", State: TaskState_Done, Merged: true}
	other := func(state string, merged bool) waveobj.TaskNode {
		return waveobj.TaskNode{ID: "t-1", Label: "b", State: state, Merged: merged}
	}
	cases := []struct {
		name   string
		verify string
		final  *waveobj.FinalStage
		other  waveobj.TaskNode
		want   bool
	}{
		{"every task landed", verifyCmd, nil, other(TaskState_Done, true), true},
		{"the rest skipped", verifyCmd, nil, other(TaskState_Skipped, false), true},
		{"no Verify for the final stage to run", "", nil, other(TaskState_Done, true), false},
		{"a task pending", verifyCmd, nil, other(TaskState_Pending, false), false},
		{"a task running", verifyCmd, nil, other(TaskState_Running, false), false},
		{"a task in review", verifyCmd, nil, other(TaskState_Reviewing, false), false},
		{"a task waiting to merge", verifyCmd, nil, other(TaskState_Done, false), false},
		{"a batch mate verifying", verifyCmd, nil, other(TaskState_Verifying, true), false},
		{"a fix round", verifyCmd, &waveobj.FinalStage{Round: 2}, other(TaskState_Done, true), false},
	}
	for _, c := range cases {
		g := &waveobj.TaskGroup{Verify: c.verify, Final: c.final, MergeRequired: true, Tasks: []waveobj.TaskNode{landed, c.other}}
		if got := finalVerifyStandsIn(g); got != c.want {
			t.Fatalf("%s: want %v, got %v", c.name, c.want, got)
		}
	}
}

// lastMergeFixture is a dag of two lanes with a Verify line, a chunk on each task, and t-0 landed and verified
// while t-1 was still open. t-1 is finished: the next tick lands it as the dag's last merge.
func lastMergeFixture(t *testing.T, run func(command string) error) (*mergeFixture, *planCalls, string) {
	t.Helper()
	f := newMergeFixture(t, []waveobj.TaskNode{{ID: "t-0", Label: "first"}, {ID: "t-1", Label: "second"}})
	f.land(t)
	f.setPlanCommands(t, verifyCmd, "")
	effort := f.effortFor(t, "first's", "second's")
	f.taskChunks(t, "t-0", "first's")
	f.taskChunks(t, "t-1", "second's")
	f.finish(t, "t-0")
	stubMerge(t, landedSha)
	calls := stubPlanCommand(t, func(_ context.Context, _, command string) error { return run(command) })
	await := awaitVerify(t)
	if err := Schedule(f.ctx, f.dagID); err != nil {
		t.Fatal(err)
	}
	await()
	if n := len(calls.in(f.landPath(t))); n != 1 || f.dag(t).Tasks[0].State != TaskState_Done {
		t.Fatalf("setup: a merge with a task still open runs its own Verify, got %d runs and %s", n, f.dag(t).Tasks[0].State)
	}
	assertChunkOpen(t, f.ctx, effort, "first's", "its task merged and passed its own Verify")
	f.finish(t, "t-1")
	return f, calls, effort
}

func mergedRow(lead *fakeLead, taskID string) map[string]any {
	return taskRow(lead, waveobj.RunEventKindTaskMerged, taskID)
}

func taskRow(lead *fakeLead, kind, taskID string) map[string]any {
	for _, row := range lead.rows {
		if row["eventkind"] == kind && row["taskid"] == taskID {
			return row
		}
	}
	return nil
}

func TestTheLastMergeLeavesItsVerifyToTheFinalStage(t *testing.T) {
	lead := newFakeLead(t)
	f, calls, _ := lastMergeFixture(t, func(string) error { return nil })

	g := runFinal(t, f)

	if g.Tasks[1].State != TaskState_Done || !g.Tasks[1].Merged || g.Tasks[1].VerifyStartedTs != 0 {
		t.Fatalf("the last merge is done without verifying, got %s merged=%v started=%d", g.Tasks[1].State, g.Tasks[1].Merged, g.Tasks[1].VerifyStartedTs)
	}
	// t-0's merge Verify, then the final stage's, both in the landing tree: none for t-1's merge
	list := calls.list()
	if len(list) != 2 || len(calls.in(f.landPath(t))) != 2 {
		t.Fatalf("want t-0's Verify and the final stage's, one each, got %+v", list)
	}
	if g.Final == nil || g.Final.State != FinalState_Passed || g.Status != DagStatus_Done {
		t.Fatalf("the final stage's Verify stands for the skipped one and passes, got %+v / %s", g.Final, g.Status)
	}
	if row := mergedRow(lead, "t-1"); row == nil || row["verify"] != mergeVerifyFinal {
		t.Fatalf("the timeline says the merge left its Verify to the final stage, got %v", row)
	}
	if row := mergedRow(lead, "t-0"); row == nil || row["verify"] != nil {
		t.Fatalf("a merge that verified says nothing of the final stage, got %v", row)
	}
	for _, row := range lead.rows {
		kind := row["eventkind"]
		if row["taskid"] == "t-1" && (kind == waveobj.RunEventKindTaskVerifyStarted || kind == waveobj.RunEventKindTaskVerifyPassed) {
			t.Fatalf("the last merge ran no Verify, got a %s row", kind)
		}
	}
}

// a lane's merge and a final stage that passed are not the land: the branch can still be held or dropped
func TestChunksStayOpenUntilTheRunLands(t *testing.T) {
	newFakeLead(t)
	const finalCmd = "final"
	stageRan := make(chan struct{})
	release := make(chan struct{})
	// also on a failed assertion, or the blocked stage would hang the cleanup that waits for it
	letGo := sync.OnceFunc(func() { close(release) })
	defer letGo()
	f, _, effort := lastMergeFixture(t, func(command string) error {
		if command == finalCmd {
			close(stageRan)
			<-release
		}
		return nil
	})
	if err := wstore.UpdateDag(f.ctx, f.dagID, func(cur *waveobj.TaskGroup) error {
		cur.FinalCmd = finalCmd
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	bothOpen := func(when string) {
		t.Helper()
		assertChunkOpen(t, f.ctx, effort, "first's", when)
		assertChunkOpen(t, f.ctx, effort, "second's", when)
	}
	finalDone := awaitFinal(t)
	if err := Schedule(f.ctx, f.dagID); err != nil {
		t.Fatal(err)
	}
	<-stageRan
	bothOpen("the final stage passed Verify and is still running")
	letGo()
	finalDone()
	g := f.dag(t)
	if g.Final.State != FinalState_Passed {
		t.Fatalf("setup: the final stage passes, got %+v", g.Final)
	}
	bothOpen("the final stage passed and the run has not landed")

	if err := wstore.UpdateRun(f.ctx, f.channel, f.ownerID, func(r *waveobj.Run) error {
		r.BaseBranch, r.Status = "main", jarvis.RunStatus_Done
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	land := f.landRun(t, false)
	for label, task := range map[string]string{"first's": "t-0", "second's": "t-1"} {
		assertChunkTicked(t, f.ctx, effort, label, "landed "+land.Commit+" (run "+f.ownerID+", task "+task+")")
	}
}

func TestAFailingFinalVerifyAfterASkippedOneBlocksTheRun(t *testing.T) {
	lead := newFakeLead(t)
	var failing atomic.Bool
	f, _, effort := lastMergeFixture(t, func(string) error {
		// only the final stage's Verify: the last merge runs none of its own
		if failing.Load() {
			return &planCommandError{exitCode: 1, output: "--- FAIL: TestX"}
		}
		return nil
	})
	failing.Store(true)

	g := runFinal(t, f)

	if g.Final.State != FinalState_Failed || g.Status != DagStatus_Blocked {
		t.Fatalf("a failing final Verify fails the stage and blocks the run, got %+v / %s", g.Final, g.Status)
	}
	if !strings.Contains(g.Final.Detail, "Verify `"+verifyCmd+"` failed on the merged result (exit 1)") {
		t.Fatalf("the failure is the final stage's, as any final Verify failure, got %q", g.Final.Detail)
	}
	want := finalFailedWake(1, MaxFinalRounds, g.Final.Commit, g.RunID, g.Final.Detail, false, false)
	if len(lead.sends) == 0 || lead.sends[len(lead.sends)-1] != want {
		t.Fatalf("the lead is woken for a fix round, want %q, got %q", want, lead.sends)
	}
	if g.Tasks[1].State != TaskState_Done {
		t.Fatalf("the merge stays landed, got %s", g.Tasks[1].State)
	}
	assertChunkOpen(t, f.ctx, effort, "second's", "the final stage failed")

	// the fix round's one merge is the dag's last again, and runs its own Verify as every fix-round merge does
	failing.Store(false)
	round, err := AppendRound(f.ctx, f.dagID, "", []waveobj.TaskNode{{ID: "t-1", Label: "fix"}}, "")
	if err != nil {
		t.Fatal(err)
	}
	fix := round.Tasks[2].ID
	f.finish(t, fix)
	await := awaitVerify(t)
	// the Verify's own tick may start round 2 before this test asks
	finalDone := awaitFinal(t)
	if err := Schedule(f.ctx, f.dagID); err != nil {
		t.Fatal(err)
	}
	// the merge stamps these before the tick returns, so a skipped Verify fails here, not at await's limit
	if task := taskByID(f.dag(t), fix); task.VerifyDeferred || task.VerifyStartedTs == 0 {
		t.Fatalf("a fix round's merge starts its own Verify, got deferred=%v started=%d", task.VerifyDeferred, task.VerifyStartedTs)
	}
	await()

	if err := Schedule(f.ctx, f.dagID); err != nil {
		t.Fatal(err)
	}
	finalDone()
	g = f.dag(t)

	if g.Final.Round != 2 || g.Final.State != FinalState_Passed {
		t.Fatalf("round 2 passes, got %+v", g.Final)
	}
	// the merge's own rows, not a count of Verify runs: round 2's stage runs Verify in the same tree
	if row := mergedRow(lead, fix); row == nil || row["verify"] != nil {
		t.Fatalf("a fix round's merge leaves no Verify to the final stage, got %v", row)
	}
	if taskRow(lead, waveobj.RunEventKindTaskVerifyPassed, fix) == nil {
		t.Fatal("a fix round's merge passes a Verify of its own")
	}
	assertChunkOpen(t, f.ctx, effort, "second's", "the fix round passed and the run has not landed")
}
