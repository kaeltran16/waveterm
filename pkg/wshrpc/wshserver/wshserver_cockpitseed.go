// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// GetCockpitSeedCommand names the tabs the cockpit loads at boot. Only the backend can tell an agent tab from a
// plain terminal without loading it, and an agent tab with no retained status is one the roster hides, so the
// cockpit skips it; of the hundreds of tabs a workspace keeps, few are left.
func (ws *WshServer) GetCockpitSeedCommand(ctx context.Context, data wshrpc.CommandGetCockpitSeedData) (*wshrpc.CommandGetCockpitSeedRtnData, error) {
	workspace, err := wstore.DBMustGet[*waveobj.Workspace](ctx, data.WorkspaceId)
	if err != nil {
		return nil, fmt.Errorf("loading workspace %s: %w", data.WorkspaceId, err)
	}
	// the cockpit never moves the workspace's active tab; the Agent surface reports its own, none on a cold start
	viewed := agentworker.ViewedTab()
	rtn := &wshrpc.CommandGetCockpitSeedRtnData{TabIds: []string{}, BlockORefs: []string{}, Statuses: []baseds.AgentStatusData{}}
	for _, tabId := range workspace.TabIds {
		tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
		if err != nil {
			return nil, fmt.Errorf("loading tab %s: %w", tabId, err)
		}
		if tab == nil {
			continue
		}
		var statuses []baseds.AgentStatusData
		for _, blockId := range tab.BlockIds {
			if status, ok := retainedBlockStatus(blockId); ok {
				statuses = append(statuses, status)
			}
		}
		isAgent := tab.Meta.GetString(waveobj.MetaKey_SessionAgent, "") != ""
		if isAgent && tabId != viewed && len(statuses) == 0 {
			continue
		}
		rtn.TabIds = append(rtn.TabIds, tabId)
		for _, blockId := range tab.BlockIds {
			rtn.BlockORefs = append(rtn.BlockORefs, waveobj.MakeORef(waveobj.OType_Block, blockId).String())
		}
		rtn.Statuses = append(rtn.Statuses, statuses...)
	}
	return rtn, nil
}

// retainedBlockStatus is the block's last retained agent:status, the one the cockpit's per-block read returns. A
// stateless one seeds nothing there, so it counts as none.
func retainedBlockStatus(blockId string) (baseds.AgentStatusData, bool) {
	oref := waveobj.MakeORef(waveobj.OType_Block, blockId).String()
	for _, ev := range wps.Broker.ReadEventHistory(wps.Event_AgentStatus, oref, 1) {
		var status baseds.AgentStatusData
		if utilfn.ReUnmarshal(&status, ev.Data) != nil || status.State == "" {
			continue
		}
		status.ORef = oref
		return status, true
	}
	return baseds.AgentStatusData{}, false
}
