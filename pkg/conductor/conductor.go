// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package conductor runs the agent session that drives an autonomous initiative: its start, the lines owed to
// it, its restart and idle stop, and the run and usage events it is woken for. The initiative's state lives on
// waveobj.Effort.Autonomy; this package only keeps the session alive and fed.
package conductor

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wconfig"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	tickEvery = time.Minute
	// maxWorkerDepth bounds the parent walk of EffortOf, so a corrupt parent cycle ends instead of spinning
	maxWorkerDepth = 8
)

const (
	// conductorSkill is the skill holding the conductor's rules for the mode
	conductorSkill = "arc:conductor"
	defaultHarness = "claude"
)

// projectDir is the folder a project is registered at, "" when it is not. A var so tests need no config watcher.
var projectDir = func(name string) string {
	return wconfig.GetWatcher().GetFullConfig().Projects[name].Path
}

// Start opens the conductor's tab for the initiative in its project's folder and returns its id. The tab is tagged
// with the initiative (session:conductor, session:effort); the launch prompt names it and the skill to load, and
// prompt, when given, is added to it. runtime "" is claude.
func Start(ctx context.Context, effortOID, workspaceId, runtime, prompt string) (string, error) {
	e, err := effortstore.Get(ctx, effortOID)
	if err != nil {
		return "", err
	}
	if e.Autonomy == nil {
		return "", fmt.Errorf("initiative %s is not autonomous", e.OID)
	}
	if e.Project == "" {
		return "", fmt.Errorf("initiative %s names no project to start its conductor in", e.OID)
	}
	cwd := projectDir(e.Project)
	if cwd == "" {
		return "", fmt.Errorf("project %q has no registered folder to start the conductor in", e.Project)
	}
	if runtime == "" {
		runtime = defaultHarness
	}
	ref := waveobj.MakeORef(waveobj.OType_Effort, e.OID).String()
	return agentworker.StartSession(ctx, agentworker.SessionStart{
		WorkspaceId: workspaceId, Cwd: cwd, Harness: runtime, Name: "Conductor: " + e.Title, Prompt: launchPrompt(e, prompt),
		TabMeta: waveobj.MetaMapType{
			waveobj.MetaKey_SessionConductor: ref,
			waveobj.MetaKey_SessionEffort:    ref,
			waveobj.MetaKey_SessionProject:   e.Project,
		},
	})
}

// launchPrompt names the initiative, says whether the kickoff is fresh or for what is left (the chunks not done),
// and points the conductor at its skill.
func launchPrompt(e *waveobj.Effort, extra string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "You are the conductor of the autonomous initiative %q (effort %s).\n", e.Title, e.OID)
	if goal := strings.TrimSpace(e.Autonomy.Goal); goal != "" {
		fmt.Fprintf(&b, "What it should achieve: %s\n", goal)
	}
	var open []string
	for _, c := range e.Chunks {
		if c.Status != "done" && c.Status != "skipped" {
			open = append(open, c.Label)
		}
	}
	switch {
	case len(open) > 0:
		fmt.Fprintf(&b, "It already has a plan: run the kickoff for what is left, the chunks not done: %s.\n", strings.Join(open, ", "))
	case len(e.Chunks) > 0:
		b.WriteString("Every chunk of its plan is done: run the kickoff for what is left, if anything.\n")
	default:
		b.WriteString("Nothing is planned yet: run a fresh kickoff.\n")
	}
	fmt.Fprintf(&b, "Load the %s skill now and follow it.", conductorSkill)
	if extra = strings.TrimSpace(extra); extra != "" {
		b.WriteString("\n\n" + extra)
	}
	return b.String()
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

// StartLoops disarms the conductors the previous wavesrv left, registers the conductor's event handlers once and
// ticks its session and usage upkeep each minute.
func StartLoops(ctx context.Context) {
	// before any terminal resync, which StartLoops precedes at server start
	disarmAtBoot(ctx)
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
