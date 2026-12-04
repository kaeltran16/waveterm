// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// stubLeadTabDelete makes DeleteTab queue the workspace and tab updates it would, then return err.
func stubLeadTabDelete(t *testing.T, err error) *[]waveobj.UpdatesRtnType {
	t.Helper()
	oldDelete, oldSend := deleteTab, sendLeadTabUpdates
	restoreAfterStages(t, func() { deleteTab, sendLeadTabUpdates = oldDelete, oldSend })
	deleteTab = func(ctx context.Context, workspaceId, tabId string, _ bool) (string, error) {
		waveobj.ContextAddUpdate(ctx, waveobj.WaveObjUpdate{UpdateType: waveobj.UpdateType_Update, OType: waveobj.OType_Workspace, OID: workspaceId})
		waveobj.ContextAddUpdate(ctx, waveobj.WaveObjUpdate{UpdateType: waveobj.UpdateType_Delete, OType: waveobj.OType_Tab, OID: tabId})
		return "", err
	}
	var sent []waveobj.UpdatesRtnType
	sendLeadTabUpdates = func(u waveobj.UpdatesRtnType) { sent = append(sent, u) }
	return &sent
}

// the app drops a tab only on a broadcast workspace update; without one the closed lead stays a frozen row
func TestDeleteLeadTabBroadcastsTheWorkspaceChange(t *testing.T) {
	sent := stubLeadTabDelete(t, nil)
	if err := deleteLeadTab(context.Background(), "ws-1", "lead-tab"); err != nil {
		t.Fatal(err)
	}
	if len(*sent) != 1 || len((*sent)[0]) != 2 {
		t.Fatalf("want one broadcast of the workspace and tab updates, got %+v", *sent)
	}
}

// a DeleteTab that fails part-way may already have closed the blocks, so what it did is still broadcast
func TestDeleteLeadTabBroadcastsAfterAFailure(t *testing.T) {
	sent := stubLeadTabDelete(t, errors.New("boom"))
	if err := deleteLeadTab(context.Background(), "ws-1", "lead-tab"); err == nil {
		t.Fatal("the delete error must be returned")
	}
	if len(*sent) != 1 {
		t.Fatalf("want the partial updates broadcast, got %d broadcasts", len(*sent))
	}
}

// stubBlockShellStatus fakes the block controller's process status, "" meaning it has no controller.
func stubBlockShellStatus(t *testing.T, status string) {
	t.Helper()
	old := blockShellStatus
	t.Cleanup(func() { blockShellStatus = old })
	blockShellStatus = func(string) string { return status }
}

// deadLeadFixture is a finished dag under an owner run whose orchestrate phase carries a lead tab.
func deadLeadFixture(t *testing.T) (*waveobj.Run, *waveobj.TaskGroup) {
	t.Helper()
	ctx := context.Background()
	ch, err := wstore.CreateChannel(ctx, "leadclose-"+uuid.NewString(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	tabID, blockID := uuid.NewString(), uuid.NewString()
	if err := wstore.DBInsert(ctx, &waveobj.Tab{OID: tabID, BlockIds: []string{blockID}, Meta: waveobj.MetaMapType{}}); err != nil {
		t.Fatal(err)
	}
	owner := jarvis.NewRun("goal", "ws-1", ch.ProjectPath, nil, jarvis.RunMode_Orchestrator, jarvis.DefaultOrchestratorPlaybook(), 1)
	owner.Phases[0].WorkerOrefs = []string{"tab:" + tabID}
	if err := wstore.AppendRun(ctx, ch.OID, owner); err != nil {
		t.Fatal(err)
	}
	g, err := NewTaskGroup(owner.ID, ch.OID, "g", 1, false, []waveobj.TaskNode{{ID: "t-0", Label: "a"}}, 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	g.Status = DagStatus_Done
	g.Tasks[0].State = TaskState_Done
	return &owner, &g
}

func TestMaybeCompleteLeadFreeRunClosesARunWhoseLeadProcessIsGone(t *testing.T) {
	stubBlockShellStatus(t, blockcontroller.Status_Done)
	owner, g := deadLeadFixture(t)
	if !MaybeCompleteLeadFreeRun(context.Background(), owner, g) {
		t.Fatal("a lead tab with no live process must not keep a finished run open")
	}
	if owner.Status != jarvis.RunStatus_Done {
		t.Fatalf("run status = %q, want done", owner.Status)
	}
}

func TestMaybeCompleteLeadFreeRunLeavesARunWithALiveLead(t *testing.T) {
	stubBlockShellStatus(t, blockcontroller.Status_Running)
	owner, g := deadLeadFixture(t)
	before := owner.Status
	if MaybeCompleteLeadFreeRun(context.Background(), owner, g) {
		t.Fatal("a live lead still owes the human a summary")
	}
	if owner.Status != before {
		t.Fatalf("run status = %q, want unchanged %q", owner.Status, before)
	}
}

func TestMaybeCompleteLeadFreeRunLeavesALeadStillStarting(t *testing.T) {
	stubBlockShellStatus(t, blockcontroller.Status_Init)
	owner, g := deadLeadFixture(t)
	if MaybeCompleteLeadFreeRun(context.Background(), owner, g) {
		t.Fatal("a lead mid-launch must not be closed out from under it")
	}
}

// A bounded run — one the lead judged small enough to do itself — never submits a plan, so it has no
// dag. Reading that nil as "unknown" left every such lead tab behind for good, because no dag also means
// no tick that could ever re-check it.
func TestShouldCloseBoundedLeadThatHasNoDag(t *testing.T) {
	tests := []struct {
		name string
		run  waveobj.Run
		want bool
	}{
		{
			name: "done orchestrator with no dag closes",
			run:  waveobj.Run{Mode: jarvis.RunMode_Orchestrator, Status: jarvis.RunStatus_Done},
			want: true,
		},
		{
			name: "cancelled orchestrator with no dag closes",
			run:  waveobj.Run{Mode: jarvis.RunMode_Orchestrator, Status: jarvis.RunStatus_Cancelled},
			want: true,
		},
		{
			name: "still-planning orchestrator keeps its lead",
			run:  waveobj.Run{Mode: jarvis.RunMode_Orchestrator, Status: jarvis.RunStatus_Planning},
			want: false,
		},
		{
			name: "a quick run has no lead to close",
			run:  waveobj.Run{Mode: jarvis.RunMode_Quick, Status: jarvis.RunStatus_Done},
			want: false,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := ShouldCloseOrchestratorLead(&tc.run, nil); got != tc.want {
				t.Errorf("ShouldCloseOrchestratorLead(run, nil) = %v, want %v", got, tc.want)
			}
		})
	}
}

// The tab a lead is still running in must not be deleted under it: its own `wsh jarvis complete` would
// return into a dead block, so the lead never sees the result and the human never gets the report
// (run 5d361309). A terminal run says the work is done, not that the turn is over.
func TestMaybeCloseOrchestratorLeadKeepsATabWhoseLeadIsStillRunning(t *testing.T) {
	stubBlockShellStatus(t, blockcontroller.Status_Running)
	sent := stubLeadTabDelete(t, nil)
	owner, g := deadLeadFixture(t)
	owner.Status = jarvis.RunStatus_Done

	ok, err := MaybeCloseOrchestratorLead(context.Background(), owner, g)
	if err != nil {
		t.Fatal(err)
	}
	if ok || len(*sent) != 0 {
		t.Fatalf("a mid-turn lead's tab must survive: closed=%v broadcasts=%d", ok, len(*sent))
	}
}

// The lead's exit is the one moment its tab is provably free, and the only close site a bounded run ever
// reaches. It must not consult the process status: the shell wait loop launches this hook BEFORE the
// deferred write that stamps Status_Done, so a liveness check here would race that write and usually
// lose — leaving the tab behind exactly as before.
func TestCloseOrchestratorLeadOnExitClosesABoundedLeadDespiteAStaleRunningStatus(t *testing.T) {
	stubBlockShellStatus(t, blockcontroller.Status_Running)
	sent := stubLeadTabDelete(t, nil)
	owner, _ := deadLeadFixture(t)
	owner.Status = jarvis.RunStatus_Done

	ok, err := CloseOrchestratorLeadOnExit(context.Background(), owner, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !ok || len(*sent) != 1 {
		t.Fatalf("a bounded run's lead tab must be collected on exit: closed=%v broadcasts=%d", ok, len(*sent))
	}
}

// keeponexit exists for exactly this: a lead that exits while its dag still has work keeps its tab.
func TestCloseOrchestratorLeadOnExitKeepsALeadWhoseDagStillRuns(t *testing.T) {
	sent := stubLeadTabDelete(t, nil)
	owner, g := deadLeadFixture(t)
	owner.Status = jarvis.RunStatus_Done
	g.Status = DagStatus_Running
	g.Tasks[0].State = TaskState_Running

	ok, err := CloseOrchestratorLeadOnExit(context.Background(), owner, g)
	if err != nil {
		t.Fatal(err)
	}
	if ok || len(*sent) != 0 {
		t.Fatalf("children still need the tab: closed=%v broadcasts=%d", ok, len(*sent))
	}
}

// an interactive lead never exits, so a finished run's lead is closed at the end of the turn that finished it
// (seven idle leads held ~3.9 GB for hours); a turn the human starts afterwards is theirs and keeps the tab
func TestCloseLeadIfTurnFinishedRun(t *testing.T) {
	const turnStart = 1_000
	tests := []struct {
		name     string
		statusTs int64
		want     bool
	}{
		{"the run finished during this turn", turnStart + 1, true},
		{"a follow-up turn started after the run finished", turnStart - 1, false},
		{"a run stored before StatusTs existed", 0, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			sent := stubLeadTabDelete(t, nil)
			owner, _ := deadLeadFixture(t)
			owner.Status, owner.StatusTs = jarvis.RunStatus_Done, tc.statusTs
			ok, err := closeLeadIfTurnFinishedRun(context.Background(), owner, nil, turnStart)
			if err != nil {
				t.Fatal(err)
			}
			if ok != tc.want || (len(*sent) == 1) != tc.want {
				t.Fatalf("closed=%v broadcasts=%d, want closed=%v", ok, len(*sent), tc.want)
			}
		})
	}
}

// childTabsFixture is deadLeadFixture plus one child run per status, each in its own tab, all in a fresh
// workspace that holds the lead's tab and every child's except a "gone" one. blockShellStatus answers by
// block: the lead's with leadStatus, each child's with its own. It returns the child tab ids by status.
func childTabsFixture(t *testing.T, leadStatus string, childStatuses ...string) (*waveobj.Run, *waveobj.TaskGroup, []string) {
	t.Helper()
	ctx := context.Background()
	owner, g := deadLeadFixture(t)
	owner.Status = jarvis.RunStatus_Done
	owner.WorkspaceId = uuid.NewString()
	leadTab, err := wstore.DBGet[*waveobj.Tab](ctx, RunTabID(owner))
	if err != nil {
		t.Fatal(err)
	}
	statusByBlock := map[string]string{leadTab.BlockIds[0]: leadStatus}
	wsTabs := []string{leadTab.OID}
	var childTabs []string
	for _, status := range childStatuses {
		tabID, blockID := uuid.NewString(), uuid.NewString()
		if err := wstore.DBInsert(ctx, &waveobj.Tab{OID: tabID, BlockIds: []string{blockID}, Meta: waveobj.MetaMapType{}}); err != nil {
			t.Fatal(err)
		}
		statusByBlock[blockID] = status
		if status != "gone" {
			wsTabs = append(wsTabs, tabID)
		}
		childTabs = append(childTabs, tabID)
		child := jarvis.NewRun("task", owner.WorkspaceId, owner.ProjectPath, nil, jarvis.RunMode_Quick, jarvis.QuickPlaybook(), 1)
		child.DagORef = g.OID
		child.Phases[0].WorkerOrefs = []string{"tab:" + tabID}
		if err := wstore.AppendRun(ctx, g.ChannelId, child); err != nil {
			t.Fatal(err)
		}
	}
	if err := wstore.DBInsert(ctx, &waveobj.Workspace{OID: owner.WorkspaceId, TabIds: wsTabs, Meta: waveobj.MetaMapType{}}); err != nil {
		t.Fatal(err)
	}
	old := blockShellStatus
	t.Cleanup(func() { blockShellStatus = old })
	blockShellStatus = func(blockId string) string { return statusByBlock[blockId] }
	return owner, g, childTabs
}

// stubTabDeletes records each tab the deletion seam is asked to delete, failing the delete of failTab.
func stubTabDeletes(t *testing.T, failTab string) *[]string {
	t.Helper()
	oldDelete, oldSend := deleteTab, sendLeadTabUpdates
	t.Cleanup(func() { deleteTab, sendLeadTabUpdates = oldDelete, oldSend })
	var deleted []string
	deleteTab = func(_ context.Context, _, tabId string, _ bool) (string, error) {
		deleted = append(deleted, tabId)
		if tabId == failTab {
			return "", errors.New("boom")
		}
		return "", nil
	}
	sendLeadTabUpdates = func(waveobj.UpdatesRtnType) {}
	return &deleted
}

// a finished run's workers are done, so their tabs go at once, even while the lead is still mid-turn; a
// child whose process is still running keeps its tab for the startup sweep
func TestMaybeCloseOrchestratorLeadClosesFinishedChildTabsWhileTheLeadRuns(t *testing.T) {
	owner, g, children := childTabsFixture(t, blockcontroller.Status_Running,
		blockcontroller.Status_Done, blockcontroller.Status_Running, "")
	deleted := stubTabDeletes(t, "")

	ok, err := MaybeCloseOrchestratorLead(context.Background(), owner, g)
	if err != nil {
		t.Fatal(err)
	}
	if ok {
		t.Fatal("the live lead's tab must stay")
	}
	want := []string{children[0], children[2]}
	if !slices.Equal(*deleted, want) {
		t.Fatalf("deleted %v, want the finished children %v", *deleted, want)
	}
}

func TestOrchestratorLeadCloseLeavesChildTabsOfAnUnfinishedRun(t *testing.T) {
	tests := []struct {
		name  string
		setup func(run *waveobj.Run, dag *waveobj.TaskGroup)
	}{
		{"run still executing", func(r *waveobj.Run, _ *waveobj.TaskGroup) { r.Status = jarvis.RunStatus_Executing }},
		{"dag blocked", func(_ *waveobj.Run, g *waveobj.TaskGroup) { g.Status = DagStatus_Blocked }},
		{"quick run", func(r *waveobj.Run, _ *waveobj.TaskGroup) { r.Mode = jarvis.RunMode_Quick }},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			owner, g, _ := childTabsFixture(t, blockcontroller.Status_Done, blockcontroller.Status_Done)
			tc.setup(owner, g)
			deleted := stubTabDeletes(t, "")
			if _, err := MaybeCloseOrchestratorLead(context.Background(), owner, g); err != nil {
				t.Fatal(err)
			}
			if _, err := CloseOrchestratorLeadOnExit(context.Background(), owner, g); err != nil {
				t.Fatal(err)
			}
			if len(*deleted) != 0 {
				t.Fatalf("deleted %v, want nothing", *deleted)
			}
		})
	}
}

// agent blocks close on exit and the exit hook re-runs after the tick, so a child tab is often gone already;
// neither that nor a child delete that fails may keep the lead's tab open
func TestCloseOrchestratorLeadOnExitClosesTheLeadPastGoneAndFailingChildTabs(t *testing.T) {
	owner, g, children := childTabsFixture(t, blockcontroller.Status_Running, "gone", blockcontroller.Status_Done)
	deleted := stubTabDeletes(t, children[1])

	ok, err := CloseOrchestratorLeadOnExit(context.Background(), owner, g)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{children[1], RunTabID(owner)}
	if !ok || !slices.Equal(*deleted, want) {
		t.Fatalf("closed=%v deleted %v, want the failing child then the lead %v", ok, *deleted, want)
	}
}
