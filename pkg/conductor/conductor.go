// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package conductor runs the agent session that drives an autonomous initiative: its start, the lines owed to
// it, its restart and idle stop, and the run and usage events it is woken for. The initiative's state lives on
// waveobj.Effort.Autonomy; this package only keeps the session alive and fed.
package conductor

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	tickEvery = time.Minute
	// maxWorkerDepth bounds the parent walk of EffortOf, so a corrupt parent cycle ends instead of spinning
	maxWorkerDepth = 8
)

// Start opens the conductor's tab for the initiative and returns its id.
func Start(ctx context.Context, effortOID, workspaceId, runtime, prompt string) (string, error) {
	return "", errors.New("conductor: Start is not built yet")
}

// Post owes the conductor one line (they all begin "initiative:") and delivers it. A var so tests in other
// packages replace it.
var Post = func(ctx context.Context, effortOID, line string) {}

// NoteStatus is the agent-status feed: the conductor's session state and the usage limits are read from it.
func NoteStatus(ctx context.Context, data *baseds.AgentStatusData) {
	noteSession(ctx, data)
	noteUsage(ctx, data)
}

// EffortOf names the initiative whose conductor, or whose conductor's worker, owns the block.
func EffortOf(ctx context.Context, blockORef string) (string, bool) {
	oref, err := waveobj.ParseORef(blockORef)
	if err != nil || oref.OType != waveobj.OType_Block {
		return "", false
	}
	tabId, err := wstore.DBFindTabForBlockId(ctx, oref.OID)
	if err != nil || tabId == "" {
		return "", false
	}
	for range maxWorkerDepth {
		tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
		if err != nil || tab == nil {
			return "", false
		}
		if oid := effortstore.BareOID(tab.Meta.GetString(waveobj.MetaKey_SessionConductor, "")); oid != "" {
			return oid, true
		}
		if tabId = agentworker.ParentOf(tab); tabId == "" {
			return "", false
		}
	}
	return "", false
}

var registerOnce sync.Once

// StartLoops registers the conductor's event handlers once and ticks its session and usage upkeep each minute.
func StartLoops(ctx context.Context) {
	registerOnce.Do(registerEvents)
	go func() {
		t := time.NewTicker(tickEvery)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				sessionTick(ctx)
				usageTick(ctx)
			}
		}
	}()
}
