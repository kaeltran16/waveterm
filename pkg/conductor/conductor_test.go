// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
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
