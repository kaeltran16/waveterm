// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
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

func TestClosingTheConductorsTabPausesItsInitiative(t *testing.T) {
	cases := []struct {
		name      string
		state     string
		replaced  bool // the initiative names a newer conductor than the closing tab
		wantState string
	}{
		{"working", waveobj.EffortAuto_Auto, false, waveobj.EffortAuto_Paused},
		{"in its kickoff", waveobj.EffortAuto_Kickoff, false, waveobj.EffortAuto_Paused},
		{"waiting on the user's check-in", waveobj.EffortAuto_CheckIn, false, waveobj.EffortAuto_CheckIn},
		{"a stale tab of a replaced conductor", waveobj.EffortAuto_Auto, true, waveobj.EffortAuto_Auto},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ctx := context.Background()
			ws, err := wcore.CreateWorkspace(ctx, "", "", "", false, false)
			if err != nil {
				t.Fatal(err)
			}
			oid := uuid.NewString()
			tabId, _ := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid})
			ws.TabIds = append(ws.TabIds, tabId)
			if err := wstore.DBUpdate(ctx, ws); err != nil {
				t.Fatal(err)
			}
			conductor := "tab:" + tabId
			if c.replaced {
				conductor = "tab:" + uuid.NewString()
			}
			if err := effortstore.Create(ctx, &waveobj.Effort{OID: oid, Title: "x",
				Autonomy: &waveobj.EffortAutonomy{State: c.state, Conductor: conductor}}); err != nil {
				t.Fatal(err)
			}

			if _, err := wcore.DeleteTab(ctx, ws.OID, tabId, false); err != nil {
				t.Fatal(err)
			}
			e, err := effortstore.Get(ctx, oid)
			if err != nil {
				t.Fatal(err)
			}
			if e.Autonomy.State != c.wantState {
				t.Fatalf("state = %s, want %s", e.Autonomy.State, c.wantState)
			}
			if c.wantState == waveobj.EffortAuto_Paused && e.Autonomy.PausedFrom != c.state {
				t.Fatalf("paused from %q, want %q", e.Autonomy.PausedFrom, c.state)
			}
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
			workerTab, _ := seedTab(t, waveobj.MetaMapType{agentworker.MetaParentTab: parentTab})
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
