// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"
	"log"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/conductor"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// SweepDeadTabsAtBoot deletes the agent tabs no session needs after a restart, in every workspace, and drops tab
// ids with no tab behind them. Called once at startup, before workers resume and interrupted runs are marked: a run
// the restart cut off still reads executing here, so its tabs stay. Nothing runs yet, so no tab has a live process.
func SweepDeadTabsAtBoot(ctx context.Context) {
	workspaces, err := wstore.DBGetAllObjsByType[*waveobj.Workspace](ctx, waveobj.OType_Workspace)
	if err != nil {
		log.Printf("tab sweep: loading workspaces: %v", err)
		return
	}
	ids := make([]string, len(workspaces))
	for i, ws := range workspaces {
		ids[i] = ws.OID
	}
	removed, left := sweepDeadTabs(ctx, ids)
	log.Printf("tab sweep: removed %d dead agent tabs, %d left for the next boot\n", removed, left)
}

// sweepBudget bounds the sweep's time: each delete runs the tab close hooks, about 15 ms a tab on a loaded machine
// (588 tabs took 7-14 s), so a backlog would hold up the boot for seconds. Tabs go in workspace order, and what the
// budget leaves goes at the next boot.
var sweepBudget = 1500 * time.Millisecond

// sweepDeadTabs sweeps the workspaces and returns how many tabs it deleted and how many dead ones the budget left.
func sweepDeadTabs(ctx context.Context, workspaceIds []string) (removed, left int) {
	deadline := time.Now().Add(sweepBudget)
	tabs := map[string]*waveobj.Tab{}
	home := map[string]string{} // tab id -> its workspace
	var order []string
	keep := map[string]bool{}
	for _, wsId := range workspaceIds {
		ws, live := liveWorkspaceTabs(ctx, wsId)
		if ws == nil {
			continue
		}
		for _, tab := range live {
			tabs[tab.OID], home[tab.OID] = tab, wsId
			order = append(order, tab.OID)
		}
	}
	runs := &sweepRuns{ctx: ctx, runs: map[string]*waveobj.Run{}, owners: map[string]*waveobj.Run{}}
	for id, tab := range tabs {
		if keepsItself(tab, runs) {
			keep[id] = true
		}
		// its initiative's next conductor is told to read its answer in this tab
		if conductor.OwesNoticeOf(ctx, tab) {
			keep[id] = true
		}
		// an owing worker's boot resume delivers its answer to the parent or its initiative, or raises it as an orphan
		if parent := agentworker.ParentOf(tab); parent != "" && owesNotice(ctx, tab) {
			keep[id] = true
			keep[parent] = true
		}
	}
	// a worker survives with its parent, at any depth
	for changed := true; changed; {
		changed = false
		for id, tab := range tabs {
			if parent := agentworker.ParentOf(tab); !keep[id] && parent != "" && keep[parent] {
				keep[id], changed = true, true
			}
		}
	}
	for _, id := range order {
		if keep[id] {
			continue
		}
		if !time.Now().Before(deadline) {
			left++
			continue
		}
		// not recursive: an emptied workspace keeps its window
		if _, err := wcore.DeleteTab(ctx, home[id], id, false); err != nil {
			log.Printf("tab sweep: deleting tab %s: %v", id, err)
			continue
		}
		removed++
	}
	return removed, left
}

// liveWorkspaceTabs loads a workspace and its tabs in order, first dropping the ids with no tab behind them.
func liveWorkspaceTabs(ctx context.Context, wsId string) (*waveobj.Workspace, []*waveobj.Tab) {
	ws, err := wstore.DBGet[*waveobj.Workspace](ctx, wsId)
	if err != nil || ws == nil {
		log.Printf("tab sweep: loading workspace %s: %v", wsId, err)
		return nil, nil
	}
	var live []*waveobj.Tab
	var ids []string
	for _, tabId := range ws.TabIds {
		tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
		if err != nil {
			log.Printf("tab sweep: loading tab %s: %v", tabId, err)
			return nil, nil
		}
		if tab == nil {
			continue
		}
		live = append(live, tab)
		ids = append(ids, tabId)
	}
	if len(ids) != len(ws.TabIds) {
		if err := wcore.UpdateWorkspaceTabIds(ctx, wsId, ids); err != nil {
			log.Printf("tab sweep: dropping missing tabs from workspace %s: %v", wsId, err)
		}
	}
	return ws, live
}

// keepsItself reports whether a tab stays on its own account: a plain terminal, the conductor of an initiative still in
// the autonomous mode (its session is resumed when a line is owed to it), a brainstorm session still reading, or a tab
// of an unfinished run.
func keepsItself(tab *waveobj.Tab, runs *sweepRuns) bool {
	if tab.Meta.GetString(waveobj.MetaKey_SessionAgent, "") == "" {
		return true
	}
	if oid := effortstore.BareOID(tab.Meta.GetString(waveobj.MetaKey_SessionConductor, "")); oid != "" && autonomousLive(runs.ctx, oid) {
		return true
	}
	// ResumeBrainstormSessions re-arms it
	for _, k := range []*sessionKind{builderCheckKind, judgeKind} {
		if tab.Meta.GetString(k.stateKey, "") == brainstormReading {
			return true
		}
	}
	owner := runs.owner(tab.Meta.GetString(wstore.MetaKey_JarvisRunORef, ""))
	if owner == nil {
		return false
	}
	switch owner.Status {
	case jarvis.RunStatus_Done, jarvis.RunStatus_Cancelled:
		return false
	case jarvis.RunStatus_Blocked:
		// the run waits on the user: its agent's tab is where it says so, and Resume restarts a quick run's worker in it
		return jarvis.KeepsTabOnExit(owner)
	}
	return true
}

// autonomousLive reports whether the initiative is in the autonomous mode and not done.
func autonomousLive(ctx context.Context, oid string) bool {
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		if !errors.Is(err, wstore.ErrNotFound) {
			log.Printf("tab sweep: loading initiative %s of a conductor tab: %v", oid, err)
		}
		return false
	}
	return e.Autonomy != nil && e.Autonomy.State != waveobj.EffortAuto_Done
}

func owesNotice(ctx context.Context, tab *waveobj.Tab) bool {
	if len(tab.BlockIds) == 0 {
		return false
	}
	block, err := wstore.DBGet[*waveobj.Block](ctx, tab.BlockIds[0])
	if err != nil || block == nil {
		return false
	}
	return block.Meta.GetBool(agentworker.MetaNoticeOwed, false) || block.Meta.GetBool(agentworker.MetaNoticeHeld, false)
}

// sweepRuns resolves a tab's run to the run whose status decides it, loading each run once.
type sweepRuns struct {
	ctx    context.Context
	runs   map[string]*waveobj.Run // by run id
	owners map[string]*waveobj.Run // by run oref
}

// owner is the run a tab's run oref names, or, for a dag child, the orchestrator run owning its dag. nil when the run
// or its dag's owner no longer loads; a run whose dag no longer loads stands for itself.
func (s *sweepRuns) owner(runORef string) *waveobj.Run {
	if runORef == "" {
		return nil
	}
	if owner, seen := s.owners[runORef]; seen {
		return owner
	}
	var owner *waveobj.Run
	if oref, err := waveobj.ParseORef(runORef); err == nil && oref.OType == waveobj.OType_Run {
		owner = s.run(oref.OID)
	}
	if owner != nil && owner.DagORef != "" {
		if dag, err := wstore.GetDagShared(s.ctx, owner.DagORef); err == nil && dag.RunID != "" {
			owner = s.run(dag.RunID)
		}
	}
	s.owners[runORef] = owner
	return owner
}

func (s *sweepRuns) run(id string) *waveobj.Run {
	if run, seen := s.runs[id]; seen {
		return run
	}
	run, err := wstore.DBGet[*waveobj.Run](s.ctx, id)
	if err != nil {
		log.Printf("tab sweep: loading run %s: %v", id, err)
	}
	s.runs[id] = run
	return run
}
