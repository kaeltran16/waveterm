// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/conductor"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// AgentsStartCommand starts a worker under the calling agent. A run's agent is refused: its tree is merged and
// deleted by the engine, so a worker there would work outside review, landing and the run's memory accounting.
func (ws *WshServer) AgentsStartCommand(ctx context.Context, data wshrpc.CommandAgentsStartData) (*wshrpc.CommandAgentsStartRtnData, error) {
	facts, err := loadAgentRosterFacts(ctx)
	if err != nil {
		return nil, err
	}
	blockId, tab, err := senderTab(facts, data.FromORef)
	if err != nil {
		return nil, err
	}
	block, err := wstore.DBMustGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		return nil, fmt.Errorf("loading the caller's block %s: %w", blockId, err)
	}
	if block.Meta.GetString("agent:runid", "") != "" || ownerRun(facts.Runs, tab.OID) != nil {
		return nil, fmt.Errorf("a run's agent cannot start workers: runs delegate through their plan")
	}
	effortOID, autonomy, err := conductorInitiative(ctx, data.FromORef)
	if err != nil {
		return nil, err
	}
	if err := effortauto.GateStart(autonomy); err != nil {
		return nil, err
	}
	rtn, err := agentworker.Start(ctx, data)
	if isConductorBlock(ctx, autonomy, data.FromORef) {
		var started memgate.Key
		if err == nil {
			started = agentworker.StartKey(rtn.Cwd, memgate.RoleWorker)
		}
		conductor.NoteStart(ctx, effortOID, started, err)
	}
	return rtn, err
}

// isConductorBlock reports a block ("block:<id>") that is the conductor's own, not a worker's under it.
func isConductorBlock(ctx context.Context, a *waveobj.EffortAutonomy, blockORef string) bool {
	if a == nil {
		return false
	}
	tab := tabOfBlock(ctx, blockORef)
	return tab != "" && tab == a.Conductor
}

// closeWorker closes a worker's tab. A var so tests need no store.
var closeWorker = agentworker.CloseWorker

// AgentsCloseCommand closes a worker's tab for the agent that started it, which is finished with it, without waiting
// for the stopped sweep. Another agent's worker is refused, as is one that still runs or has anything left to deliver.
func (ws *WshServer) AgentsCloseCommand(ctx context.Context, data wshrpc.CommandAgentsCloseData) error {
	facts, err := loadAgentRosterFacts(ctx)
	if err != nil {
		return err
	}
	_, caller, err := senderTab(facts, data.FromORef)
	if err != nil {
		return err
	}
	target, err := resolveFactsTab(facts.Tabs, data.Tab)
	if err != nil {
		return err
	}
	if target.ParentTab != caller.OID {
		return fmt.Errorf("tab %s is not a worker you started; only the agent that started a worker closes it", target.Tab.OID)
	}
	return closeWorker(ctx, target.Tab.OID)
}

// SetViewedTabCommand records the tab the Agent surface shows, so the stopped sweep does not close it under the user.
func (ws *WshServer) SetViewedTabCommand(ctx context.Context, tabId string) error {
	agentworker.SetViewedTab(tabId)
	return nil
}
