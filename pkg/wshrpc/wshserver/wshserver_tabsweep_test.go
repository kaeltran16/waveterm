// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"maps"
	"path/filepath"
	"slices"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

type sweepTab struct {
	name      string
	plain     bool   // a terminal, no session agent
	parent    string // the worker's parent tab, by name
	run       string // the run its jarvis:runoref names, by name
	tabMeta   waveobj.MetaMapType
	blockMeta waveobj.MetaMapType
}

type sweepRun struct {
	mode, status string
	owner        string // the run whose dag this run belongs to, by name; the owner names itself
	stageRole    string
}

type sweepCase struct {
	name   string
	tabs   []sweepTab
	active string
	runs   map[string]sweepRun
	// efforts are autonomous initiatives by name, each with its state; a tab's conductor meta names one
	efforts map[string]string
	// owes are initiatives by name, each with the worker tab, by name, whose notice it owes its next conductor
	owes map[string]string
	kept []string
}

func TestSweepDeadTabsKeepRule(t *testing.T) {
	agent := func(name string) sweepTab { return sweepTab{name: name} }
	worker := func(name, parent string) sweepTab { return sweepTab{name: name, parent: parent} }
	owing := func(name, parent, key string) sweepTab {
		return sweepTab{name: name, parent: parent, blockMeta: waveobj.MetaMapType{key: true}}
	}
	onRun := func(name, run string) sweepTab { return sweepTab{name: name, run: run} }
	// the child's own status is the opposite of the owner's verdict, so only the owner can decide it
	orchestrator := func(status, childStatus string, kept bool) sweepCase {
		c := sweepCase{
			name: "orchestrator " + status,
			tabs: []sweepTab{onRun("lead", "lead"), onRun("child", "child")},
			runs: map[string]sweepRun{
				"lead":  {mode: jarvis.RunMode_Orchestrator, status: status, owner: "lead"},
				"child": {mode: jarvis.RunMode_Quick, status: childStatus, owner: "lead"},
			},
		}
		if kept {
			c.kept = []string{"lead", "child"}
		}
		return c
	}
	quick := func(status string, kept bool) sweepCase {
		c := sweepCase{
			name: "quick " + status,
			tabs: []sweepTab{onRun("worker", "run")},
			runs: map[string]sweepRun{"run": {mode: jarvis.RunMode_Quick, status: status}},
		}
		if kept {
			c.kept = []string{"worker"}
		}
		return c
	}
	conductorOf := func(name, effort string) sweepTab {
		return sweepTab{name: name, tabMeta: waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + effort}}
	}
	conductor := func(state string, kept bool) sweepCase {
		c := sweepCase{
			name:    "conductor of a " + state + " initiative",
			tabs:    []sweepTab{conductorOf("c", "init"), worker("w", "c")},
			efforts: map[string]string{"init": state},
		}
		if kept {
			c.kept = []string{"c", "w"}
		}
		return c
	}
	// two stopped workers whose conductor's tab is gone, the first one's notice still owed to the next conductor
	heard := func(state string, kept bool) sweepCase {
		of := waveobj.MetaMapType{agentworker.MetaWorkerInitiative: "effort:init"}
		c := sweepCase{
			name:    "worker whose notice a " + state + " initiative owes",
			tabs:    []sweepTab{{name: "w", parent: "gone", tabMeta: of}, {name: "read", parent: "gone", tabMeta: of}},
			efforts: map[string]string{"init": state},
			owes:    map[string]string{"init": "w"},
		}
		if kept {
			c.kept = []string{"w"}
		}
		return c
	}
	cases := []sweepCase{
		conductor(waveobj.EffortAuto_Auto, true),
		conductor(waveobj.EffortAuto_Paused, true),
		conductor(waveobj.EffortAuto_CheckIn, true),
		conductor(waveobj.EffortAuto_Review, true),
		conductor(waveobj.EffortAuto_Done, false),
		{name: "conductor of an initiative that is gone", tabs: []sweepTab{conductorOf("c", "gone")}},
		// the cockpit never moves the workspace's active tab, so it marks no tab the user is on
		{name: "the workspace's active tab", tabs: []sweepTab{agent("a"), agent("b")}, active: "b"},
		{name: "plain terminal", tabs: []sweepTab{{name: "term", plain: true}, agent("a")}, kept: []string{"term"}},
		{name: "agent tab with no run", tabs: []sweepTab{agent("a")}},
		{name: "agent tab whose run is gone", tabs: []sweepTab{onRun("a", "gone")}},
		{
			name: "worker of a surviving parent",
			tabs: []sweepTab{onRun("p", "run"), worker("w", "p")},
			runs: map[string]sweepRun{"run": {mode: jarvis.RunMode_Quick, status: jarvis.RunStatus_Executing}},
			kept: []string{"p", "w"},
		},
		{name: "worker swept with its parent", tabs: []sweepTab{agent("p"), worker("w", "p")}},
		{
			name: "nested worker of a kept parent",
			tabs: []sweepTab{agent("g"), {name: "p", parent: "g", run: "run"}, worker("w", "p")},
			runs: map[string]sweepRun{"run": {mode: jarvis.RunMode_Quick, status: jarvis.RunStatus_Executing}},
			kept: []string{"p", "w"},
		},
		{name: "parent owed a notice", tabs: []sweepTab{agent("p"), owing("w", "p", agentworker.MetaNoticeOwed)}, kept: []string{"p", "w"}},
		{name: "parent holding a notice", tabs: []sweepTab{agent("p"), owing("w", "p", agentworker.MetaNoticeHeld)}, kept: []string{"p", "w"}},
		{name: "owing worker whose parent is gone", tabs: []sweepTab{owing("w", "gone", agentworker.MetaNoticeOwed)}, kept: []string{"w"}},
		heard(waveobj.EffortAuto_Paused, true),
		heard(waveobj.EffortAuto_Done, false),
		orchestrator(jarvis.RunStatus_Executing, jarvis.RunStatus_Done, true),
		orchestrator(jarvis.RunStatus_Planning, jarvis.RunStatus_Done, true),
		orchestrator(jarvis.RunStatus_Blocked, jarvis.RunStatus_Done, true),
		orchestrator(jarvis.RunStatus_Done, jarvis.RunStatus_Executing, false),
		orchestrator(jarvis.RunStatus_Cancelled, jarvis.RunStatus_Executing, false),
		quick(jarvis.RunStatus_Executing, true),
		quick(jarvis.RunStatus_Done, false),
		quick(jarvis.RunStatus_Cancelled, false),
		quick(jarvis.RunStatus_Blocked, true),
		{
			name: "judge session of a blocked run",
			tabs: []sweepTab{onRun("judge", "run")},
			runs: map[string]sweepRun{"run": {mode: jarvis.RunMode_Quick, status: jarvis.RunStatus_Blocked, stageRole: jarvis.UsageRole_MiniJudge}},
		},
		{
			name: "brainstorm builder check reading",
			tabs: []sweepTab{{name: "a", tabMeta: waveobj.MetaMapType{waveobj.MetaKey_BrainstormCheckState: brainstormReading}}},
			kept: []string{"a"},
		},
		{
			name: "brainstorm judge reading",
			tabs: []sweepTab{{name: "a", tabMeta: waveobj.MetaMapType{waveobj.MetaKey_BrainstormJudgeState: brainstormReading}}},
			kept: []string{"a"},
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ctx := context.Background()
			wsId, ids := seedSweepWorld(t, ctx, c)
			ghost := uuid.NewString()
			addGhostTab(t, ctx, wsId, ghost)
			sweepDeadTabs(ctx, []string{wsId})
			ws, err := wstore.DBMustGet[*waveobj.Workspace](ctx, wsId)
			if err != nil {
				t.Fatal(err)
			}
			var want []string
			for _, name := range c.kept {
				want = append(want, ids[name])
			}
			if !slices.Equal(ws.TabIds, want) {
				t.Fatalf("tabs left %v, want %v (ids %v; ghost %s)", ws.TabIds, want, ids, ghost)
			}
			for name, id := range ids {
				tab, _ := wstore.DBGet[*waveobj.Tab](ctx, id)
				if (tab != nil) != slices.Contains(c.kept, name) {
					t.Fatalf("tab %s in store: %v, kept: %v", name, tab != nil, slices.Contains(c.kept, name))
				}
			}
		})
	}
}

// a swept tab closes through the tab deletion: its initiative is recorded, and emptying the workspace leaves its
// window open
func TestSweepDeadTabsClosesThroughDeleteTab(t *testing.T) {
	ctx := context.Background()
	transcript := filepath.Join("projects", "C--repo", uuid.NewString()+".jsonl")
	wsId, ids := seedSweepWorld(t, ctx, sweepCase{tabs: []sweepTab{
		{name: "tagged", tabMeta: waveobj.MetaMapType{waveobj.MetaKey_SessionEffort: "effort:swept"}},
		{name: "other"},
	}})
	setTabTranscript(t, ctx, firstBlock(t, ctx, ids["tagged"]), transcript)
	window := &waveobj.Window{OID: uuid.NewString(), WorkspaceId: wsId}
	if err := wstore.DBInsert(ctx, window); err != nil {
		t.Fatal(err)
	}
	if removed, _ := sweepDeadTabs(ctx, []string{wsId}); removed != 2 {
		t.Fatalf("swept %d tabs, want 2", removed)
	}
	if w, _ := wstore.DBGet[*waveobj.Window](ctx, window.OID); w == nil {
		t.Fatal("the window closed with its last tab")
	}
	rows, err := wstore.GetSessionEfforts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range rows {
		if r.Transcript == transcript && r.EffortOID == "swept" {
			return
		}
	}
	t.Fatalf("no initiative recorded for the swept tab's transcript %s", transcript)
}

// a spent budget leaves the dead tabs for the next sweep
func TestSweepDeadTabsStopsAtItsBudget(t *testing.T) {
	ctx := context.Background()
	wsId, _ := seedSweepWorld(t, ctx, sweepCase{tabs: []sweepTab{{name: "a"}, {name: "b"}}})
	old := sweepBudget
	sweepBudget = 0
	removed, left := sweepDeadTabs(ctx, []string{wsId})
	sweepBudget = old
	if removed != 0 || left != 2 {
		t.Fatalf("spent budget: removed %d, left %d; want 0 and 2", removed, left)
	}
	if removed, left = sweepDeadTabs(ctx, []string{wsId}); removed != 2 || left != 0 {
		t.Fatalf("next sweep: removed %d, left %d; want 2 and 0", removed, left)
	}
}

// seedSweepWorld inserts the case's runs and a workspace holding its tabs, each with one block. It returns the
// workspace id and each tab's id by name.
func seedSweepWorld(t *testing.T, ctx context.Context, c sweepCase) (string, map[string]string) {
	t.Helper()
	ids := map[string]string{}
	for _, tab := range c.tabs {
		ids[tab.name] = uuid.NewString()
	}
	t.Cleanup(effortstore.UseRootForTest(t.TempDir()))
	for name, state := range c.efforts {
		a := &waveobj.EffortAutonomy{State: state}
		if worker := c.owes[name]; worker != "" {
			a.Pending = []string{agentmsg.WorkerNotice("fix", ids[worker], nil)}
		}
		if err := effortstore.Create(ctx, &waveobj.Effort{OID: name, Title: name, Autonomy: a}); err != nil {
			t.Fatal(err)
		}
	}
	runIds := map[string]string{}
	for name := range c.runs {
		runIds[name] = uuid.NewString()
	}
	dagIds := map[string]string{}
	for name, r := range c.runs {
		if r.owner == name {
			dag := &waveobj.TaskGroup{OID: uuid.NewString(), RunID: runIds[name]}
			dag.ID = dag.OID
			mustInsert(t, ctx, dag)
			dagIds[name] = dag.OID
		}
	}
	for name, r := range c.runs {
		run := &waveobj.Run{OID: runIds[name], ID: runIds[name], Mode: r.mode, Status: r.status, StageRole: r.stageRole, DagORef: dagIds[r.owner]}
		mustInsert(t, ctx, run)
	}
	ws := &waveobj.Workspace{OID: uuid.NewString(), ActiveTabId: ids[c.active]}
	for _, st := range c.tabs {
		meta := waveobj.MetaMapType{}
		maps.Copy(meta, st.tabMeta)
		if !st.plain {
			meta[waveobj.MetaKey_SessionAgent] = "claude"
		}
		if st.parent != "" {
			parentId := ids[st.parent]
			if parentId == "" {
				parentId = uuid.NewString()
			}
			meta[agentworker.MetaParentTab] = parentId
		}
		if st.run != "" {
			runId := runIds[st.run]
			if runId == "" {
				runId = uuid.NewString()
			}
			meta[wstore.MetaKey_JarvisRunORef] = waveobj.MakeORef(waveobj.OType_Run, runId).String()
		}
		blockId := uuid.NewString()
		mustInsert(t, ctx, &waveobj.Tab{OID: ids[st.name], BlockIds: []string{blockId}, Meta: meta})
		mustInsert(t, ctx, &waveobj.Block{OID: blockId, ParentORef: "tab:" + ids[st.name], Meta: st.blockMeta})
		ws.TabIds = append(ws.TabIds, ids[st.name])
	}
	mustInsert(t, ctx, ws)
	return ws.OID, ids
}

func addGhostTab(t *testing.T, ctx context.Context, wsId, tabId string) {
	t.Helper()
	ws, err := wstore.DBMustGet[*waveobj.Workspace](ctx, wsId)
	if err != nil {
		t.Fatal(err)
	}
	ws.TabIds = append(ws.TabIds, tabId)
	if err := wstore.DBUpdate(ctx, ws); err != nil {
		t.Fatal(err)
	}
}

func firstBlock(t *testing.T, ctx context.Context, tabId string) string {
	t.Helper()
	tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		t.Fatal(err)
	}
	return tab.BlockIds[0]
}

func mustInsert(t *testing.T, ctx context.Context, obj waveobj.WaveObj) {
	t.Helper()
	if err := wstore.DBInsert(ctx, obj); err != nil {
		t.Fatalf("DBInsert %T: %v", obj, err)
	}
}
