// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"reflect"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

type seedTab struct {
	agent  string // session:agent, "" for a plain terminal
	blocks int
	status string // retained agent:status state on the first block, "" for none
}

// insertSeedWorkspace stores a workspace of the given tabs, in order, and retains each tab's status.
func insertSeedWorkspace(t *testing.T, ctx context.Context, activeIdx int, tabs []seedTab) (*waveobj.Workspace, [][]string) {
	t.Helper()
	ws := &waveobj.Workspace{OID: uuid.NewString()}
	blockIds := make([][]string, len(tabs))
	for i, st := range tabs {
		tab := &waveobj.Tab{OID: uuid.NewString(), Meta: waveobj.MetaMapType{}}
		if st.agent != "" {
			tab.Meta[waveobj.MetaKey_SessionAgent] = st.agent
		}
		for range st.blocks {
			block := &waveobj.Block{OID: uuid.NewString(), ParentORef: waveobj.MakeORef(waveobj.OType_Tab, tab.OID).String()}
			if err := wstore.DBInsert(ctx, block); err != nil {
				t.Fatal(err)
			}
			tab.BlockIds = append(tab.BlockIds, block.OID)
		}
		blockIds[i] = tab.BlockIds
		if err := wstore.DBInsert(ctx, tab); err != nil {
			t.Fatal(err)
		}
		ws.TabIds = append(ws.TabIds, tab.OID)
		if st.status != "" {
			oref := waveobj.MakeORef(waveobj.OType_Block, tab.BlockIds[0]).String()
			wps.Broker.Publish(wps.WaveEvent{
				Event: wps.Event_AgentStatus, Scopes: []string{oref}, Persist: 1,
				Data: baseds.AgentStatusData{ORef: oref, State: st.status, Agent: st.agent, Ts: int64(i + 1)},
			})
		}
	}
	ws.ActiveTabId = ws.TabIds[activeIdx]
	if err := wstore.DBInsert(ctx, ws); err != nil {
		t.Fatal(err)
	}
	return ws, blockIds
}

func blockORefsOf(ids ...string) []string {
	orefs := make([]string, len(ids))
	for i, id := range ids {
		orefs[i] = waveobj.MakeORef(waveobj.OType_Block, id).String()
	}
	return orefs
}

func TestGetCockpitSeedNamesTheTabsTheCockpitShows(t *testing.T) {
	ctx := context.Background()
	// the cockpit never moves the workspace's active tab (1); the Agent surface's viewed tab is what it shows
	ws, blocks := insertSeedWorkspace(t, ctx, 1, []seedTab{
		{agent: "", blocks: 2},                   // 0: plain terminal, two blocks
		{agent: "claude", blocks: 1},             // 1: exited agent, no status, the workspace's active tab: skipped
		{agent: "pi", blocks: 1, status: "idle"}, // 2: agent with a retained status
		{agent: "claude", blocks: 1},             // 3: no status, kept only while viewed
		{agent: "claude", blocks: 1, status: "working"},
	})
	cases := []struct {
		name     string
		viewed   string
		wantTabs []int
	}{
		{name: "viewed tab", viewed: ws.TabIds[3], wantTabs: []int{0, 2, 3, 4}},
		{name: "cold start, none viewed", viewed: "", wantTabs: []int{0, 2, 4}},
	}
	t.Cleanup(func() { agentworker.SetViewedTab("") })
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			agentworker.SetViewedTab(c.viewed)
			rtn, err := (&WshServer{}).GetCockpitSeedCommand(ctx, wshrpc.CommandGetCockpitSeedData{WorkspaceId: ws.OID})
			if err != nil {
				t.Fatal(err)
			}
			var wantTabs, wantBlockIds []string
			for _, i := range c.wantTabs {
				wantTabs = append(wantTabs, ws.TabIds[i])
				wantBlockIds = append(wantBlockIds, blocks[i]...)
			}
			if !reflect.DeepEqual(rtn.TabIds, wantTabs) {
				t.Errorf("tabids = %v, want %v", rtn.TabIds, wantTabs)
			}
			if wantBlocks := blockORefsOf(wantBlockIds...); !reflect.DeepEqual(rtn.BlockORefs, wantBlocks) {
				t.Errorf("blockorefs = %v, want %v", rtn.BlockORefs, wantBlocks)
			}
			got := map[string]string{}
			for _, st := range rtn.Statuses {
				got[st.ORef] = st.State
			}
			want := map[string]string{blockORefsOf(blocks[2][0])[0]: "idle", blockORefsOf(blocks[4][0])[0]: "working"}
			if !reflect.DeepEqual(got, want) {
				t.Errorf("statuses = %v, want %v", got, want)
			}
		})
	}
}

// a tab id with no tab behind it names nothing for the cockpit to load
func TestGetCockpitSeedSkipsAMissingTab(t *testing.T) {
	ctx := context.Background()
	ws, _ := insertSeedWorkspace(t, ctx, 0, []seedTab{{blocks: 1}})
	gone := uuid.NewString()
	if err := wstore.DBUpdate(ctx, &waveobj.Workspace{OID: ws.OID, TabIds: []string{gone, ws.TabIds[0]}, ActiveTabId: ws.ActiveTabId}); err != nil {
		t.Fatal(err)
	}
	rtn, err := (&WshServer{}).GetCockpitSeedCommand(ctx, wshrpc.CommandGetCockpitSeedData{WorkspaceId: ws.OID})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(rtn.TabIds, []string{ws.TabIds[0]}) {
		t.Errorf("tabids = %v, want only the stored tab", rtn.TabIds)
	}
}
