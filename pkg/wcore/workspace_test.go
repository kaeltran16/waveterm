// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wcore

import (
	"context"
	"os"
	"slices"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// TestMain gives the tests a real wstore in a throwaway data dir.
func TestMain(m *testing.M) {
	dir, err := os.MkdirTemp("", "wcore-test-*")
	if err != nil {
		panic(err)
	}
	wavebase.DataHome_VarCache = dir
	if err := wavebase.EnsureWaveDBDir(); err != nil {
		panic(err)
	}
	if err := wstore.InitWStore(); err != nil {
		panic(err)
	}
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

// the app drops a tab only on a broadcast workspace update: a backend close (`wsh agents close`, the stopped sweep)
// collects no updates of its own, and without this broadcast the closed worker stayed a "stopped" card; a caller
// that collects them (a service) broadcasts them itself, so DeleteTab must not send them twice
func TestDeleteTabBroadcastsUnlessTheCallerCollects(t *testing.T) {
	tests := []struct {
		name       string
		ctx        context.Context
		broadcasts int
	}{
		{"a backend close with no collector", context.Background(), 1},
		{"a service that collects its own updates", waveobj.ContextWithUpdates(context.Background()), 0},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			var sent []waveobj.UpdatesRtnType
			old := sendTabUpdates
			t.Cleanup(func() { sendTabUpdates = old })
			sendTabUpdates = func(u waveobj.UpdatesRtnType) { sent = append(sent, u) }
			wsId, tabId, keptId := uuid.NewString(), uuid.NewString(), uuid.NewString()
			for _, id := range []string{tabId, keptId} {
				if err := wstore.DBInsert(context.Background(), &waveobj.Tab{OID: id, Meta: waveobj.MetaMapType{}}); err != nil {
					t.Fatal(err)
				}
			}
			ws := &waveobj.Workspace{OID: wsId, TabIds: []string{keptId, tabId}, ActiveTabId: keptId, Meta: waveobj.MetaMapType{}}
			if err := wstore.DBInsert(context.Background(), ws); err != nil {
				t.Fatal(err)
			}

			if _, err := DeleteTab(tc.ctx, wsId, tabId, false); err != nil {
				t.Fatal(err)
			}
			if len(sent) != tc.broadcasts {
				t.Fatalf("got %d broadcasts, want %d", len(sent), tc.broadcasts)
			}
			if tc.broadcasts == 0 {
				return
			}
			var wsSent *waveobj.Workspace
			tabGone := false
			for _, u := range sent[0] {
				if u.OType == waveobj.OType_Workspace && u.OID == wsId {
					wsSent, _ = u.Obj.(*waveobj.Workspace)
				}
				if u.OType == waveobj.OType_Tab && u.OID == tabId && u.UpdateType == waveobj.UpdateType_Delete {
					tabGone = true
				}
			}
			if wsSent == nil || slices.Contains(wsSent.TabIds, tabId) || !tabGone {
				t.Fatalf("want the workspace without tab %s and the tab's delete broadcast, got %+v", tabId, sent[0])
			}
		})
	}
}

// a close can open a tab in its own workspace: a worker's notice that the close leaves owed opens a new conductor
func TestDeleteTabKeepsATabCreatedDuringTheClose(t *testing.T) {
	ctx := waveobj.ContextWithUpdates(context.Background())
	wsId, tabId := uuid.NewString(), uuid.NewString()
	if err := wstore.DBInsert(ctx, &waveobj.Tab{OID: tabId, Meta: waveobj.MetaMapType{}}); err != nil {
		t.Fatal(err)
	}
	ws := &waveobj.Workspace{OID: wsId, TabIds: []string{tabId}, ActiveTabId: tabId, Meta: waveobj.MetaMapType{}}
	if err := wstore.DBInsert(ctx, ws); err != nil {
		t.Fatal(err)
	}
	var created string
	old := AgentTabCloseHook
	t.Cleanup(func() { AgentTabCloseHook = old })
	AgentTabCloseHook = func(ctx context.Context, _ string) {
		var err error
		if created, err = CreateTab(ctx, wsId, "opened meanwhile", false, true); err != nil {
			t.Fatal(err)
		}
	}

	active, err := DeleteTab(ctx, wsId, tabId, false)
	if err != nil {
		t.Fatal(err)
	}

	got, err := GetWorkspace(ctx, wsId)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got.TabIds, []string{created}) {
		t.Errorf("the workspace holds %q, want only the tab created during the close, %s", got.TabIds, created)
	}
	if active != created || got.ActiveTabId != created {
		t.Errorf("active tab: returned %q, stored %q, want %s", active, got.ActiveTabId, created)
	}
}
