// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// seedTab inserts a tab with one block and returns the block's oref.
func seedTab(t *testing.T, meta waveobj.MetaMapType) (tabId, blockORef string) {
	t.Helper()
	ctx := context.Background()
	tabId, blockId := uuid.NewString(), uuid.NewString()
	if err := wstore.DBInsert(ctx, &waveobj.Tab{OID: tabId, BlockIds: []string{blockId}, Meta: meta}); err != nil {
		t.Fatal(err)
	}
	if err := wstore.DBInsert(ctx, &waveobj.Block{OID: blockId, ParentORef: "tab:" + tabId}); err != nil {
		t.Fatal(err)
	}
	return tabId, "block:" + blockId
}

func TestEffortOf(t *testing.T) {
	conductorTab, conductorBlock := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:eff-1"})
	workerTab, workerBlock := seedTab(t, waveobj.MetaMapType{agentworker.MetaParentTab: conductorTab})
	_, nestedBlock := seedTab(t, waveobj.MetaMapType{agentworker.MetaParentTab: workerTab})
	_, plainBlock := seedTab(t, waveobj.MetaMapType{})
	_, orphanBlock := seedTab(t, waveobj.MetaMapType{agentworker.MetaParentTab: uuid.NewString()})
	cases := []struct {
		name, block, want string
	}{
		{"the conductor", conductorBlock, "eff-1"},
		{"its worker", workerBlock, "eff-1"},
		{"a worker's worker", nestedBlock, "eff-1"},
		{"an unrelated block", plainBlock, ""},
		{"a worker whose parent tab is gone", orphanBlock, ""},
		{"a block that does not exist", "block:" + uuid.NewString(), ""},
		{"not a block", "tab:" + conductorTab, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, ok := EffortOf(context.Background(), c.block)
			if got != c.want || ok != (c.want != "") {
				t.Fatalf("EffortOf(%s) = %q, %v; want %q", c.block, got, ok, c.want)
			}
		})
	}
}

func TestStartOpensTheConductorsTabWithItsLaunchPrompt(t *testing.T) {
	cases := []struct {
		name           string
		chunks         []waveobj.EffortChunk
		kickoff        string   // the kickoff file, set once the kickoff handed off
		named, unnamed []string // what the prompt names, and chunk labels it leaves out
	}{
		{"a fresh kickoff", nil, "", nil, nil},
		{"a kickoff for what is left", []waveobj.EffortChunk{
			{Label: "tokenizer", Status: "done"}, {Label: "grammar", Status: "pending"}, {Label: "printer", Status: "blocked"},
		}, "", []string{"grammar", "printer"}, []string{"tokenizer"}},
		{"a conductor replacing a closed one", []waveobj.EffortChunk{{Label: "grammar", Status: "pending"}}, "/k/kickoff.md",
			[]string{"/k/kickoff.md", effortauto.LinePrefix + "restarted"}, []string{"grammar"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			t.Setenv("HOME", t.TempDir())
			t.Setenv("USERPROFILE", os.Getenv("HOME"))
			dir := t.TempDir()
			prev := projectDir
			projectDir = func(name string) string {
				if name == "proj" {
					return dir
				}
				return ""
			}
			t.Cleanup(func() { projectDir = prev })
			ctx := context.Background()
			ws, err := wcore.CreateWorkspace(ctx, "", "", "", false, false)
			if err != nil {
				t.Fatal(err)
			}
			oid := uuid.NewString()
			e := &waveobj.Effort{OID: oid, Title: "Rewrite the parser", Project: "proj", Chunks: tc.chunks,
				Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff, Goal: "parse in one pass", Kickoff: tc.kickoff}}
			if err := effortstore.Create(ctx, e); err != nil {
				t.Fatal(err)
			}

			tabId, err := Start(ctx, oid, ws.OID, "", "")
			if err != nil {
				t.Fatalf("Start: %v", err)
			}
			tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabId)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: tab.BlockIds[0]}) })
			for k, want := range map[string]string{
				waveobj.MetaKey_SessionConductor: "effort:" + oid,
				waveobj.MetaKey_SessionEffort:    "effort:" + oid,
				waveobj.MetaKey_SessionAgent:     "claude",
				waveobj.MetaKey_SessionProject:   "proj",
			} {
				if got := tab.Meta.GetString(k, ""); got != want {
					t.Errorf("tab meta %s = %q, want %q", k, got, want)
				}
			}
			m := blockMeta(t, tab.BlockIds[0])
			if got := m.GetString(waveobj.MetaKey_CmdCwd, ""); got != dir {
				t.Errorf("runs in %q, want the project's folder %q", got, dir)
			}
			if got := f.startPrompts(); len(got) != 1 {
				t.Fatalf("started %d processes, want one", len(got))
			}
			prompt := f.startPrompts()[0]
			for _, s := range append([]string{oid, "Rewrite the parser", "parse in one pass", conductorSkill}, tc.named...) {
				if !strings.Contains(prompt, s) {
					t.Errorf("launch prompt %q does not name %q", prompt, s)
				}
			}
			for _, s := range tc.unnamed {
				if strings.Contains(prompt, s) {
					t.Errorf("launch prompt %q names the done chunk %q", prompt, s)
				}
			}
		})
	}
}

func TestReopenResumesTheClosedConductorsSession(t *testing.T) {
	f := fake(t)
	ctx := context.Background()
	prev := projectDir
	dir := t.TempDir()
	projectDir = func(string) string { return dir }
	t.Cleanup(func() { projectDir = prev })
	ws, err := wcore.CreateWorkspace(ctx, "", "", "", false, false)
	if err != nil {
		t.Fatal(err)
	}
	s := f.conductor(t, false)
	if err := effortstore.Update(ctx, s.oid, func(e *waveobj.Effort) error {
		e.Project = "proj"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := Reopen(ctx, s.oid, ws.OID); err == nil || !strings.Contains(err.Error(), "not recorded") {
		t.Fatalf("Reopen with no recorded session: err = %v", err)
	}
	s.edit(t, func(a *waveobj.EffortAutonomy) { a.State, a.Session = waveobj.EffortAuto_Done, "sess-old" })

	tabId, err := Reopen(ctx, s.oid, ws.OID)
	if err != nil {
		t.Fatalf("Reopen: %v", err)
	}
	tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: tab.BlockIds[0]}) })
	if got := tab.Meta.GetString(waveobj.MetaKey_SessionConductor, ""); got != "effort:"+s.oid {
		t.Errorf("tab is the conductor of %q, want effort:%s", got, s.oid)
	}
	m := blockMeta(t, tab.BlockIds[0])
	args := m.GetStringList(waveobj.MetaKey_CmdArgs)
	if len(args) < 2 || args[0] != "--resume" || args[1] != "sess-old" || m.GetString(agentworker.MetaSessionId, "") != "sess-old" {
		t.Fatalf("launched %q (session %q), want a resume of sess-old", args, m.GetString(agentworker.MetaSessionId, ""))
	}
	// it opens at its prompt: nothing is sent, so nothing is spent until the user types
	if slices.ContainsFunc(args, func(a string) bool { return strings.Contains(a, conductorSkill) }) {
		t.Fatalf("launched %q with a prompt", args)
	}
}

func TestStartRefusesWithoutAProjectFolderOrTheMode(t *testing.T) {
	fake(t)
	ctx := context.Background()
	ordinary, unregistered := uuid.NewString(), uuid.NewString()
	for _, e := range []*waveobj.Effort{
		{OID: ordinary, Title: "x", Project: "proj"},
		{OID: unregistered, Title: "x", Project: "nowhere", Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff}},
	} {
		if err := effortstore.Create(ctx, e); err != nil {
			t.Fatal(err)
		}
	}
	prev := projectDir
	projectDir = func(string) string { return "" }
	t.Cleanup(func() { projectDir = prev })
	for oid, want := range map[string]string{ordinary: "not autonomous", unregistered: `"nowhere"`} {
		if _, err := Start(ctx, oid, "ws", "", ""); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("Start(%s) err = %v, want one saying %s", oid, err, want)
		}
	}
}

func TestClosingTheConductorsTab(t *testing.T) {
	const atPrompt, working, stopped = "at its prompt", "working", "stopped"
	cases := []struct {
		name      string
		state     string
		session   string
		worker    bool // a worker of its own runs
		replaced  bool // the initiative names a newer conductor than the closing tab
		wantState string
		wantOpen  bool // the initiative runs on, to open a new conductor for the next line
	}{
		{name: "mid-turn", state: waveobj.EffortAuto_Auto, session: working, wantState: waveobj.EffortAuto_Paused},
		{name: "idle with a worker running", state: waveobj.EffortAuto_Auto, session: atPrompt, worker: true, wantState: waveobj.EffortAuto_Paused},
		{name: "idle", state: waveobj.EffortAuto_Auto, session: atPrompt, wantState: waveobj.EffortAuto_Auto, wantOpen: true},
		{name: "stopped by Arc", state: waveobj.EffortAuto_Auto, session: stopped, wantState: waveobj.EffortAuto_Auto, wantOpen: true},
		{name: "idle at the usage limit", state: waveobj.EffortAuto_Usage, session: atPrompt, wantState: waveobj.EffortAuto_Usage, wantOpen: true},
		{name: "in its kickoff", state: waveobj.EffortAuto_Kickoff, session: atPrompt, wantState: waveobj.EffortAuto_Paused},
		{name: "waiting on the user's check-in", state: waveobj.EffortAuto_CheckIn, session: atPrompt, wantState: waveobj.EffortAuto_CheckIn},
		{name: "done", state: waveobj.EffortAuto_Done, session: stopped, wantState: waveobj.EffortAuto_Done},
		{name: "a stale tab of a replaced conductor", state: waveobj.EffortAuto_Auto, session: atPrompt, replaced: true, wantState: waveobj.EffortAuto_Auto},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := fake(t)
			ctx := context.Background()
			ws, err := wcore.CreateWorkspace(ctx, "", "", "", false, false)
			if err != nil {
				t.Fatal(err)
			}
			s := f.conductor(t, c.session != stopped)
			switch c.session {
			case atPrompt:
				s.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())
			case working:
				s.status(t, baseds.AgentState_Working, "", time.Now())
			}
			if c.worker {
				seedWorker(t, f, s, true)
			}
			ws.TabIds = append(ws.TabIds, s.tabId)
			if err := wstore.DBUpdate(ctx, ws); err != nil {
				t.Fatal(err)
			}
			s.edit(t, func(a *waveobj.EffortAutonomy) {
				a.State = c.state
				if c.replaced {
					a.Conductor = "tab:" + uuid.NewString()
				}
			})

			if _, err := wcore.DeleteTab(ctx, ws.OID, s.tabId, false); err != nil {
				t.Fatal(err)
			}
			e, err := effortstore.Get(ctx, s.oid)
			if err != nil {
				t.Fatal(err)
			}
			if e.Autonomy.State != c.wantState {
				t.Fatalf("state = %s, want %s", e.Autonomy.State, c.wantState)
			}
			if c.wantState == waveobj.EffortAuto_Paused && e.Autonomy.PausedFrom != c.state {
				t.Fatalf("paused from %q, want %q", e.Autonomy.PausedFrom, c.state)
			}
			paused := slices.IndexFunc(e.Events, func(ev waveobj.EffortEvent) bool { return ev.Kind == "auto-paused" }) >= 0
			if want := c.wantState == waveobj.EffortAuto_Paused; paused != want {
				t.Fatalf("auto-paused recorded = %v, want %v (events %+v)", paused, want, e.Events)
			}
			if open := e.Autonomy.Conductor == "" && e.Autonomy.Workspace == ws.OID; open != c.wantOpen {
				t.Fatalf("conductor %q, workspace %q: open to a new conductor = %v, want %v", e.Autonomy.Conductor, e.Autonomy.Workspace, open, c.wantOpen)
			}
			// every close records it, telling a conductor closed here from another machine's; a stale tab's is not the initiative's
			if want := map[bool]string{false: ws.OID, true: ""}[c.replaced]; e.Autonomy.Workspace != want {
				t.Fatalf("workspace = %q, want %q", e.Autonomy.Workspace, want)
			}
			// kept so the closed conductor can be reopened; a stale tab's session is not the initiative's
			if want := map[bool]string{false: "sess-" + s.oid[:8], true: ""}[c.replaced]; e.Autonomy.Session != want {
				t.Fatalf("session = %q, want %q", e.Autonomy.Session, want)
			}
		})
	}
}

func TestDueWakeOpensANewConductorOnceTheLastOnesTabIsClosed(t *testing.T) {
	cases := []struct {
		name, state, status string
		opens, elsewhere    bool
	}{
		{"running on", waveobj.EffortAuto_Auto, effortActive, true, false},
		{"paused since", waveobj.EffortAuto_Paused, effortActive, false, false},
		{"archived since", waveobj.EffortAuto_Auto, "archived", false, false},
		{"closed on another machine", waveobj.EffortAuto_Auto, effortActive, false, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := fake(t)
			t.Setenv("HOME", t.TempDir())
			t.Setenv("USERPROFILE", os.Getenv("HOME"))
			dir := t.TempDir()
			prev := projectDir
			projectDir = func(string) string { return dir }
			t.Cleanup(func() { projectDir = prev })
			ctx := context.Background()
			ws, err := wcore.CreateWorkspace(ctx, "", "", "", false, false)
			if err != nil {
				t.Fatal(err)
			}
			wsId := ws.OID
			if c.elsewhere {
				wsId = uuid.NewString()
			}
			oid := uuid.NewString()
			if err := effortstore.Create(ctx, &waveobj.Effort{OID: oid, Title: "x", Project: "proj", Status: c.status,
				Chunks:   []waveobj.EffortChunk{{Label: "gpu bench", Status: "pending", WakeTs: time.Now().Add(-time.Minute).UnixMilli()}},
				Autonomy: &waveobj.EffortAutonomy{State: c.state, Workspace: wsId, Kickoff: "kickoff.md"}}); err != nil {
				t.Fatal(err)
			}

			sessionTick(ctx)
			sessionTick(ctx)
			e, err := effortstore.Get(ctx, oid)
			if err != nil {
				t.Fatal(err)
			}
			prompts := f.startPrompts()
			if !c.opens {
				if len(prompts) != 0 || e.Autonomy.Conductor != "" || e.Chunks[0].WakeTs == 0 {
					t.Fatalf("started %q with conductor %q and wake %d, want nothing started and the wake kept", prompts, e.Autonomy.Conductor, e.Chunks[0].WakeTs)
				}
				return
			}
			if len(prompts) != 1 || !strings.Contains(prompts[0], "initiative: chunk due: gpu bench") {
				t.Fatalf("started %q, want one conductor told of the due chunk", prompts)
			}
			s := sessionOf(ctx, e.Autonomy.Conductor)
			if s == nil || len(e.Autonomy.Pending) != 0 {
				t.Fatalf("conductor %q, still owed %q; want the new tab recorded and nothing owed", e.Autonomy.Conductor, e.Autonomy.Pending)
			}
			t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: s.blockId}) })
		})
	}
}

func TestWorkFinishedOnceItsChunkOrInitiativeSettles(t *testing.T) {
	cases := []struct {
		name         string
		state        string // the initiative's
		chunkStatus  string // "" when the worker is attached to no chunk
		shortRef     bool   // attached by the short id `wsh agents list` prints
		notConductor bool   // its parent is an ordinary agent
		parentGone   bool   // its conductor's tab is closed; the worker is stamped with the initiative
		want         bool
	}{
		{name: "its chunk done", state: waveobj.EffortAuto_Auto, chunkStatus: "done", want: true},
		{name: "its chunk skipped", state: waveobj.EffortAuto_Auto, chunkStatus: "skipped", want: true},
		{name: "its chunk deferred", state: waveobj.EffortAuto_Auto, chunkStatus: "deferred", want: true},
		{name: "its chunk still active", state: waveobj.EffortAuto_Auto, chunkStatus: "active"},
		{name: "its chunk parked", state: waveobj.EffortAuto_Auto, chunkStatus: "blocked"},
		{name: "attached by its short id", state: waveobj.EffortAuto_Auto, chunkStatus: "done", shortRef: true, want: true},
		{name: "on no chunk while the initiative works", state: waveobj.EffortAuto_Auto},
		{name: "on no chunk once the initiative is in review", state: waveobj.EffortAuto_Review, want: true},
		{name: "on no chunk once the initiative is done", state: waveobj.EffortAuto_Done, want: true},
		{name: "a worker of an ordinary agent", state: waveobj.EffortAuto_Done, notConductor: true},
		{name: "its chunk done after its conductor's tab closed", state: waveobj.EffortAuto_Auto, chunkStatus: "done", parentGone: true, want: true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ctx := context.Background()
			oid := uuid.NewString()
			parentMeta := waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid}
			if c.notConductor {
				parentMeta = waveobj.MetaMapType{}
			}
			parentTab, _ := seedTab(t, parentMeta)
			workerMeta := waveobj.MetaMapType{agentworker.MetaParentTab: parentTab}
			if c.parentGone {
				workerMeta = waveobj.MetaMapType{agentworker.MetaParentTab: uuid.NewString(), agentworker.MetaWorkerInitiative: "effort:" + oid}
			}
			workerTab, _ := seedTab(t, workerMeta)
			e := &waveobj.Effort{OID: oid, Title: "x", Autonomy: &waveobj.EffortAutonomy{State: c.state, Conductor: "tab:" + parentTab}}
			if c.chunkStatus != "" {
				ref := workerTab
				if c.shortRef {
					ref = workerTab[:runIdLen]
				}
				e.Chunks = []waveobj.EffortChunk{
					{Label: "other", Status: "done"},
					{Label: "design", Status: c.chunkStatus, WorkRefs: []waveobj.ChunkWorkRef{{Kind: "agent", ORef: "agent:" + ref}}},
				}
			}
			if err := effortstore.Create(ctx, e); err != nil {
				t.Fatal(err)
			}
			tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, workerTab)
			if err != nil {
				t.Fatal(err)
			}
			if got := workFinished(ctx, tab); got != c.want {
				t.Fatalf("workFinished = %v, want %v", got, c.want)
			}
		})
	}
}

// a closed worker works no chunk: `wsh agents close` while its chunk stays open left its workref behind, an orphan
// the cockpit still read as a worker on the chunk
func TestClosingAWorkerDetachesItFromItsChunk(t *testing.T) {
	cases := []struct {
		name       string
		shortRef   bool
		parentGone bool // its conductor's tab closed first; the worker is stamped with the initiative
	}{
		{name: "attached by its id"},
		{name: "attached by its short id", shortRef: true},
		{name: "after its conductor's tab closed", parentGone: true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ctx := context.Background()
			oid := uuid.NewString()
			parentTab, _ := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid})
			workerMeta := waveobj.MetaMapType{agentworker.MetaParentTab: parentTab}
			if c.parentGone {
				workerMeta = waveobj.MetaMapType{agentworker.MetaParentTab: uuid.NewString(), agentworker.MetaWorkerInitiative: "effort:" + oid}
			}
			workerTab, _ := seedTab(t, workerMeta)
			ref := workerTab
			if c.shortRef {
				ref = workerTab[:runIdLen]
			}
			runRef := waveobj.ChunkWorkRef{Kind: "run", ORef: "run:" + uuid.NewString()}
			e := &waveobj.Effort{OID: oid, Title: "x", Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Conductor: "tab:" + parentTab},
				Chunks: []waveobj.EffortChunk{{Label: "design", Status: "active", WorkRefs: []waveobj.ChunkWorkRef{{Kind: "agent", ORef: "agent:" + ref}, runRef}}}}
			if err := effortstore.Create(ctx, e); err != nil {
				t.Fatal(err)
			}
			ws, err := wcore.CreateWorkspace(ctx, "", "", "", false, false)
			if err != nil {
				t.Fatal(err)
			}
			ws.TabIds = append(ws.TabIds, parentTab, workerTab)
			if err := wstore.DBUpdate(ctx, ws); err != nil {
				t.Fatal(err)
			}

			if _, err := wcore.DeleteTab(ctx, ws.OID, workerTab, false); err != nil {
				t.Fatal(err)
			}
			got, err := effortstore.Get(ctx, oid)
			if err != nil {
				t.Fatal(err)
			}
			c := got.Chunks[0]
			if c.Status != "active" || len(c.WorkRefs) != 1 || c.WorkRefs[0].ORef != runRef.ORef {
				t.Fatalf("want the chunk still active with only the run attached, got status %q refs %+v", c.Status, c.WorkRefs)
			}
		})
	}
}

// a conductor's worker's start and its one end land on the initiative; the end names the chunk it worked
func TestConductorsWorkerEventsOnItsInitiative(t *testing.T) {
	cases := []struct {
		name    string
		stamped bool
		settle  bool // its turn settles before its tab closes
		want    []waveobj.EffortEvent
	}{
		{"settled, then closed", true, true, []waveobj.EffortEvent{{Kind: "worker-ended", Label: "design", Text: "<tab> done · Fixed the parser."}}},
		{"closed before it settled", true, false, []waveobj.EffortEvent{{Kind: "worker-ended", Label: "design", Text: "<tab> closed"}}},
		{"started before Arc recorded workers", false, true, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ctx := context.Background()
			oid := uuid.NewString()
			parentTab, _ := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid})
			meta := waveobj.MetaMapType{agentworker.MetaParentTab: parentTab}
			if c.stamped {
				meta[agentworker.MetaWorkerInitiative] = "effort:" + oid
			}
			workerTab, _ := seedTab(t, meta)
			e := &waveobj.Effort{OID: oid, Title: "x", Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Conductor: "tab:" + parentTab},
				Chunks: []waveobj.EffortChunk{{Label: "design", Status: "active", WorkRefs: []waveobj.ChunkWorkRef{{Kind: "agent", ORef: "agent:" + workerTab}}}}}
			if err := effortstore.Create(ctx, e); err != nil {
				t.Fatal(err)
			}
			ws, err := wcore.CreateWorkspace(ctx, "", "", "", false, false)
			if err != nil {
				t.Fatal(err)
			}
			ws.TabIds = append(ws.TabIds, parentTab, workerTab)
			if err := wstore.DBUpdate(ctx, ws); err != nil {
				t.Fatal(err)
			}
			tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, workerTab)
			if err != nil {
				t.Fatal(err)
			}

			if c.settle {
				agentworker.WorkerEnded(ctx, tab, "done", "Fixed the parser.\nThe details follow.")
			}
			if _, err := wcore.DeleteTab(ctx, ws.OID, workerTab, false); err != nil {
				t.Fatal(err)
			}
			var got []waveobj.EffortEvent
			for _, ev := range mustGet(t, oid).Events {
				if ev.Kind == "worker-ended" {
					got = append(got, waveobj.EffortEvent{Kind: ev.Kind, Label: ev.Label, Text: strings.Replace(ev.Text, workerTab, "<tab>", 1)})
				}
			}
			if !reflect.DeepEqual(got, c.want) {
				t.Fatalf("ends %+v, want %+v", got, c.want)
			}
		})
	}
}

// a conductor's answer to its worker lands on the initiative, and reopens the worker's end for its next turn
func TestConductorsAnswerToItsWorker(t *testing.T) {
	cases := []struct {
		name    string
		stamped bool
		steps   []string // "end", "answer" or "close", in order
		want    []string // kind, chunk label and text of each worker-ended and worker-answered event, <tab> for the worker's tab
	}{
		{"an answer", true, []string{"answer"}, []string{"worker-answered[design] <tab> Use the shared one."}},
		{"settled, answered, settled again", true, []string{"end", "answer", "end"},
			[]string{"worker-ended[design] <tab> done · which cache?", "worker-answered[design] <tab> Use the shared one.", "worker-ended[design] <tab> done · which cache?"}},
		{"answered, then closed before it settled", true, []string{"answer", "close"},
			[]string{"worker-answered[design] <tab> Use the shared one.", "worker-ended[design] <tab> closed"}},
		{"settled, answered, then closed", true, []string{"end", "answer", "close"},
			[]string{"worker-ended[design] <tab> done · which cache?", "worker-answered[design] <tab> Use the shared one.", "worker-ended[design] <tab> closed"}},
		{"a worker started before Arc recorded workers", false, []string{"answer"}, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ctx := context.Background()
			oid := uuid.NewString()
			parentTab, _ := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid})
			meta := waveobj.MetaMapType{agentworker.MetaParentTab: parentTab}
			if c.stamped {
				meta[agentworker.MetaWorkerInitiative] = "effort:" + oid
			}
			workerTab, _ := seedTab(t, meta)
			e := &waveobj.Effort{OID: oid, Title: "x", Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Conductor: "tab:" + parentTab},
				Chunks: []waveobj.EffortChunk{{Label: "design", Status: "active", WorkRefs: []waveobj.ChunkWorkRef{{Kind: "agent", ORef: "agent:" + workerTab}}}}}
			if err := effortstore.Create(ctx, e); err != nil {
				t.Fatal(err)
			}
			ws, err := wcore.CreateWorkspace(ctx, "", "", "", false, false)
			if err != nil {
				t.Fatal(err)
			}
			ws.TabIds = append(ws.TabIds, parentTab, workerTab)
			if err := wstore.DBUpdate(ctx, ws); err != nil {
				t.Fatal(err)
			}
			tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, workerTab)
			if err != nil {
				t.Fatal(err)
			}

			for _, step := range c.steps {
				switch step {
				case "end":
					agentworker.WorkerEnded(ctx, tab, "done", "which cache?\nIt matters.")
				case "answer":
					WorkerAnswered(ctx, workerTab, "\nUse the shared one.\nThe local one is stale.")
				case "close":
					if _, err := wcore.DeleteTab(ctx, ws.OID, workerTab, false); err != nil {
						t.Fatal(err)
					}
				}
			}
			var got []string
			for _, ev := range mustGet(t, oid).Events {
				if ev.Kind == "worker-ended" || ev.Kind == "worker-answered" {
					got = append(got, ev.Kind+"["+ev.Label+"] "+strings.Replace(ev.Text, workerTab, "<tab>", 1))
				}
			}
			if !reflect.DeepEqual(got, c.want) {
				t.Fatalf("events %q, want %q", got, c.want)
			}
		})
	}
}

func TestConductorsWorkerStartLandsOnItsInitiative(t *testing.T) {
	ctx := context.Background()
	oid := uuid.NewString()
	if err := effortstore.Create(ctx, &waveobj.Effort{OID: oid, Title: "x", Chunks: []waveobj.EffortChunk{{Label: "design"}}}); err != nil {
		t.Fatal(err)
	}
	agentworker.WorkerStarted(ctx, "effort:"+oid, "tab-1", "sess-1", "fix the parser")
	evs := mustGet(t, oid).Events
	if n := len(evs); n == 0 || evs[n-1].Kind != "worker-started" || evs[n-1].Text != "tab-1 fix the parser" || evs[n-1].Session != "sess-1" || evs[n-1].Ts == 0 {
		t.Fatalf("events %+v, want a stamped worker-started naming the tab, the worker and its session", evs)
	}
}

func mustGet(t *testing.T, oid string) *waveobj.Effort {
	t.Helper()
	e, err := effortstore.Get(context.Background(), oid)
	if err != nil {
		t.Fatal(err)
	}
	return e
}
