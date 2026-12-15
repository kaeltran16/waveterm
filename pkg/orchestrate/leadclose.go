// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"log"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// deleteTab is deleteLeadTab's side effect, a seam so a test needs no live workspace.
var deleteTab = wcore.DeleteTab

// deleteLeadTab is the tab-deletion seam. Var so tests can stub it without a live workspace. Not recursive: an
// emptied workspace keeps its window.
var deleteLeadTab = func(ctx context.Context, workspaceId, tabId string) error {
	_, err := deleteTab(ctx, workspaceId, tabId, false)
	return err
}

// RunTabID extracts the tab running a run's worker (an orchestrator's lead, a dag child's worker) from
// the run's first worker oref.
func RunTabID(run *waveobj.Run) string {
	for _, p := range run.Phases {
		for _, oref := range p.WorkerOrefs {
			if strings.HasPrefix(oref, "tab:") {
				return strings.TrimPrefix(oref, "tab:")
			}
		}
	}
	return ""
}

// MaybeCloseOrchestratorLead closes the lead (closeLead) when the orchestrator is terminal, the DAG has no
// active tasks, and the lead is not still mid-turn. No-op otherwise. Returns true when it closed.
func MaybeCloseOrchestratorLead(ctx context.Context, run *waveobj.Run, dag *waveobj.TaskGroup) (bool, error) {
	if !ShouldCloseOrchestratorLead(run, dag) {
		return false, nil
	}
	closeChildTabs(ctx, run, dag)
	// closing a lead that is still running takes its terminal with it: the lead's own
	// `wsh jarvis complete` returns into a dead block, so it never sees the result and the human never
	// gets the report (run 5d361309). A terminal run says the work is done, not that the turn is over —
	// only the process says that. The lead's exit closes what this skips, via CloseOrchestratorLeadOnExit.
	if leadProcessAlive(RunTabID(run)) {
		return false, nil
	}
	return closeLead(ctx, run)
}

// CloseOrchestratorLeadOnExit closes a terminal orchestrator run's lead from the lead's own exit
// hook. A lead opts out of the shell layer's close-on-exit (cmd:keeponexit, so its tab can outlive the
// process while DAG children run), so nothing else collects it — and a bounded run, having no DAG to
// tick, reaches no other close site at all.
//
// It skips MaybeCloseOrchestratorLead's liveness guard on purpose: the exit is itself the proof the turn
// is over, and the shell wait loop launches this hook BEFORE the deferred write that stamps
// Status_Done, so asking whether the process is alive here would race that write.
func CloseOrchestratorLeadOnExit(ctx context.Context, run *waveobj.Run, dag *waveobj.TaskGroup) (bool, error) {
	if !ShouldCloseOrchestratorLead(run, dag) {
		return false, nil
	}
	closeChildTabs(ctx, run, dag)
	return closeLead(ctx, run)
}

// CloseLeadAtTurnEnd ends a finished orchestrator run's lead session when the lead's turn that finished it ends.
// An interactive lead never exits on its own, so leaving this to its exit (CloseOrchestratorLeadOnExit)
// kept every finished lead idle at its prompt, each holding ~500 MB, until someone killed it. Only the turn the run
// finished in ends it: a lead the human prompts afterwards has a later turn start and keeps its session.
func CloseLeadAtTurnEnd(ctx context.Context, data *baseds.AgentStatusData) {
	// a mid-turn compaction's SessionStart does not end the turn; an exit is CloseOrchestratorLeadOnExit's
	if data == nil || data.State != baseds.AgentState_Idle || data.Hook == baseds.AgentHook_SessionStart {
		return
	}
	tabId, turnStart := statusTurn(ctx, data.ORef)
	if turnStart == 0 {
		return
	}
	m := jarvis.ResolveRunWorkerFromMeta(ctx, "tab:"+tabId)
	if m == nil || RunTabID(m.Run) != tabId {
		return
	}
	var dag *waveobj.TaskGroup
	if m.Run.DagORef != "" {
		g, err := wstore.GetDag(ctx, m.Run.DagORef)
		if err != nil {
			return // the dag decides whether children still need the tab; unreadable means leave it
		}
		dag = g
	}
	if _, err := closeLeadIfTurnFinishedRun(ctx, m.Run, dag, turnStart); err != nil {
		log.Printf("closing the lead of run %s at its turn end: %v", m.Run.ID, err)
	}
}

// closeLeadIfTurnFinishedRun closes the lead when the run went terminal at or after turnStart, the start of
// the turn that just ended. A run from before StatusTs existed has no time to compare and keeps its session.
func closeLeadIfTurnFinishedRun(ctx context.Context, run *waveobj.Run, dag *waveobj.TaskGroup, turnStart int64) (bool, error) {
	if run.StatusTs == 0 || run.StatusTs < turnStart {
		return false, nil
	}
	return CloseOrchestratorLeadOnExit(ctx, run, dag)
}

// statusTurn is the tab an agent status names and the start of its block's latest turn, 0 when unknown (a
// harness that does not stamp it, or an unreadable block). A status names its block or its tab.
func statusTurn(ctx context.Context, orefStr string) (string, int64) {
	oref, err := waveobj.ParseORef(orefStr)
	if err != nil {
		return "", 0
	}
	var block *waveobj.Block
	tabId := ""
	switch oref.OType {
	case waveobj.OType_Block:
		block, err = wstore.DBGet[*waveobj.Block](ctx, oref.OID)
		if err != nil || block == nil {
			return "", 0
		}
		tabRef, err := waveobj.ParseORef(block.ParentORef)
		if err != nil || tabRef.OType != waveobj.OType_Tab {
			return "", 0
		}
		tabId = tabRef.OID
	case waveobj.OType_Tab:
		tab, err := wstore.DBGet[*waveobj.Tab](ctx, oref.OID)
		if err != nil || tab == nil || len(tab.BlockIds) == 0 {
			return "", 0
		}
		tabId = oref.OID
		if block, err = wstore.DBGet[*waveobj.Block](ctx, tab.BlockIds[0]); err != nil || block == nil {
			return "", 0
		}
	default:
		return "", 0
	}
	return tabId, int64(block.Meta.GetInt(waveobj.MetaKey_AgentTurnStartTs, 0))
}

// closeChildTabs deletes the tab of every child run of a finished run's dag (tasks, reviewers, stage roles),
// whatever the lead's liveness: the Run tab still shows a finished worker's transcript, and a kept tab only
// costs every later boot a load. A tab already gone is skipped, since agent blocks close on exit and the exit
// entry point re-runs after the tick's; one whose process still runs is left for the startup sweep. Failures
// are logged, never returned, so the lead's own close always proceeds.
func closeChildTabs(ctx context.Context, run *waveobj.Run, dag *waveobj.TaskGroup) {
	if dag == nil || run.WorkspaceId == "" {
		return
	}
	children := jarvis.DagChildRuns(ctx, dag.ChannelId, dag.OID, run.ID)
	if len(children) == 0 {
		return
	}
	// every child is spawned in its owner's workspace
	ws, err := wstore.DBGet[*waveobj.Workspace](ctx, run.WorkspaceId)
	if err != nil || ws == nil {
		log.Printf("closing child tabs of run %s: workspace %s: %v", run.ID, run.WorkspaceId, err)
		return
	}
	open := make(map[string]bool, len(ws.TabIds))
	for _, id := range ws.TabIds {
		open[id] = true
	}
	for _, child := range children {
		tabId := RunTabID(child)
		if !open[tabId] || leadProcessAlive(tabId) {
			continue
		}
		delete(open, tabId)
		if err := deleteLeadTab(ctx, ws.OID, tabId); err != nil {
			log.Printf("closing tab %s of run %s's child %s: %v", tabId, run.ID, child.ID, err)
		}
	}
}

// closeLead ends the lead's session. Shared by the two entry points above, which differ only in how they establish
// that the lead is no longer mid-turn. A cancelled run's tab goes with it. A done run's tab stays, with no process:
// it is what keeps the run in the Agent tree, and the human closes it once they have read the run. A run an
// autonomous conductor started is the conductor's to read, so its tab goes too.
func closeLead(ctx context.Context, run *waveobj.Run) (bool, error) {
	tabId := RunTabID(run)
	if tabId == "" || run.WorkspaceId == "" {
		return false, nil
	}
	if run.Status == jarvis.RunStatus_Done && run.ConductorEffort == "" {
		if err := stopWorkerTab(ctx, waveobj.MakeORef(waveobj.OType_Tab, tabId).String()); err != nil {
			return false, err
		}
		return true, nil
	}
	if err := deleteLeadTab(ctx, run.WorkspaceId, tabId); err != nil {
		return false, err
	}
	return true, nil
}

// CloseCancelledQuickWorker deletes a cancelled quick run's tab, its worker stopped by the cancel or gone before it.
func CloseCancelledQuickWorker(ctx context.Context, run *waveobj.Run) {
	if run.Status == jarvis.RunStatus_Cancelled {
		closeQuickTab(ctx, run)
	}
}

// CloseFinishedQuickWorker deletes a done quick run's tab once its worker's process is gone. A live worker completed
// its own run mid-turn and then sits at its prompt: its exit closes the tab (HandleRunWorkerExit).
func CloseFinishedQuickWorker(ctx context.Context, run *waveobj.Run) {
	if run.Status == jarvis.RunStatus_Done && !leadProcessAlive(RunTabID(run)) {
		closeQuickTab(ctx, run)
	}
}

// closeQuickTab deletes the tab a quick run's worker keeps past its exit (jarvis.KeepsTabOnExit). A dag's task run and
// a stage session have tabs of their own kind, closed elsewhere. A tab already gone is no failure.
func closeQuickTab(ctx context.Context, run *waveobj.Run) {
	if run.Mode != jarvis.RunMode_Quick || run.DagORef != "" || !jarvis.KeepsTabOnExit(run) {
		return
	}
	tabId := RunTabID(run)
	if tabId == "" || run.WorkspaceId == "" || workerTabGone(ctx, waveobj.MakeORef(waveobj.OType_Tab, tabId).String()) {
		return
	}
	// a caller's short RPC budget must not leave the tab half deleted
	if err := deleteLeadTab(context.WithoutCancel(ctx), run.WorkspaceId, tabId); err != nil {
		log.Printf("closing the tab of quick run %s: %v", run.ID, err)
	}
}

// ShouldCloseOrchestratorLead reports whether an orchestrator's lead can be
// closed (closeLead). The lead's lifecycle is owned by Run/DAG, not by the shell exit:
// it must stay (even idle) while DAG children are still active, and only be
// closed after both the run and the DAG are terminal.
func ShouldCloseOrchestratorLead(run *waveobj.Run, dag *waveobj.TaskGroup) bool {
	if run == nil {
		return false
	}
	if run.Mode != jarvis.RunMode_Orchestrator {
		return false
	}
	if run.Status != jarvis.RunStatus_Done && run.Status != jarvis.RunStatus_Cancelled {
		return false
	}
	// no dag means the lead judged the goal bounded and did the work itself, so there are no children
	// to outlive: nil is "nothing to wait for", not "unknown". Reading it as unknown is what left every
	// bounded run's lead running for good, since no dag also means no tick to re-check it later.
	if dag == nil {
		return true
	}
	// dag must be terminal — no active tasks. done/cancelled are the only
	// terminal dag statuses; blocked still needs the lead to
	// triage the gate, so keep it.
	if dag.Status != DagStatus_Done && dag.Status != DagStatus_Cancelled {
		return false
	}
	return allTasksTerminal(dag)
}

// leadProcessAlive reports whether the tab's agent block has a live controller. A lead still starting
// counts as alive, so a run whose lead is mid-launch is not closed out from under it.
func leadProcessAlive(tabID string) bool {
	tab, err := wstore.DBGet[*waveobj.Tab](context.Background(), tabID)
	if err != nil || tab == nil || len(tab.BlockIds) == 0 {
		return false
	}
	status := blockShellStatus(tab.BlockIds[0])
	return status == blockcontroller.Status_Running || status == blockcontroller.Status_Init
}

// SealRunEvidenceHook seals a done run's evidence snapshot, then lands its branch (LandRun). Wired to wshserver
// at startup so a run the engine closes itself gets the same snapshot and land-back `wsh jarvis complete`
// produces; no-op by default, because wsh and the tests link this package without the server.
var SealRunEvidenceHook = func(channelId, runId string) {}

// MaybeCompleteLeadFreeRun closes an owner run whose DAG finished but which has no lead to report the
// completion (no lead tab, or one whose process is gone). RunStatus_Done is only ever written by CompletePhase, reachable only through
// `wsh jarvis complete` — so a human-planned run (DeferStart never spawns a lead) finished its DAG and
// then sat in planning forever, its evidence never sealed. Returns true when it closed the run.
//
// Only a done DAG qualifies. Cancelling a dag already cascades CancelRun onto the owner, and closing a
// run whose tasks were cancelled would claim a success that did not happen.
func MaybeCompleteLeadFreeRun(ctx context.Context, run *waveobj.Run, dag *waveobj.TaskGroup) bool {
	if run == nil || dag == nil || run.Mode != jarvis.RunMode_Orchestrator {
		return false
	}
	if dag.Status != DagStatus_Done || !allTasksTerminal(dag) {
		return false
	}
	if run.Status == jarvis.RunStatus_Done || run.Status == jarvis.RunStatus_Cancelled {
		return false
	}
	// a lead's process, not its tab, is what owes the human a summary after the last task lands. a tab
	// outlives its process, so one whose controller is gone reports nothing and must not keep the run open.
	if tabId := RunTabID(run); tabId != "" && leadProcessAlive(tabId) {
		return false
	}
	idx := jarvis.RunningPhaseIndex(*run)
	if idx < 0 || run.Phases[idx].Kind != jarvis.PhaseKind_Orchestrate || run.Phases[idx].Held {
		return false
	}
	// the commit a lead's `wsh jarvis complete` records for its plan run (AdvanceRunCommand). It scopes
	// the sealed diff to BaseCommit..EndCommit; SealEvidence falls back to the working tree when it is
	// absent, so a non-repo project is not a reason to leave the run open.
	endCommit, cerr := ProjectHeadCommit(ctx, jarvis.LandPath(run))
	if cerr != nil {
		log.Printf("complete lead-free run %s: no head commit, evidence falls back to the working tree: %v", run.ID, cerr)
	}
	ts := time.Now().UnixMilli()
	var completedIdx int
	// detached: two of the three Schedule callers are RPC handlers, and this is the write that closes
	// the run. A done dag is outside the watchdog's tick set, so nothing retries — a cancelled ctx here
	// would strand the run exactly as the missing lead did.
	if err := wstore.UpdateRun(context.WithoutCancel(ctx), dag.ChannelId, run.ID, func(r *waveobj.Run) error {
		completedIdx = jarvis.RunningPhaseIndex(*r)
		next, e := jarvis.CompletePhase(*r, completedIdx, nil, ts)
		if e != nil {
			return e
		}
		if endCommit != "" {
			next.EndCommit = endCommit
		}
		*r = next
		return nil
	}); err != nil {
		log.Printf("complete lead-free run %s: %v", run.ID, err)
		return false
	}
	if fresh, err := wstore.GetRun(ctx, dag.ChannelId, run.ID); err == nil {
		*run = *fresh
	}
	appendRunEvent(ctx, dag.ChannelId, run.ID, waveobj.RunEventKindPhaseComplete, &completedIdx, map[string]any{"commit": endCommit, "source": "engine"})
	wcore.SendWaveObjUpdate(waveobj.MakeORef(waveobj.OType_Run, run.ID))
	wcore.SendWaveObjUpdate(waveobj.MakeORef(waveobj.OType_Channel, dag.ChannelId))
	SealRunEvidenceHook(dag.ChannelId, run.ID)
	return true
}

// allTasksTerminal reports whether no task is still active — a dag status claiming done can be a stale
// snapshot, so both close paths check the tasks themselves.
func allTasksTerminal(dag *waveobj.TaskGroup) bool {
	for _, t := range dag.Tasks {
		if !taskStates[t.State].terminal {
			return false
		}
	}
	return true
}
