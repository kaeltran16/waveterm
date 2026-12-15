// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	viaWorker         = "via a worker"
	viaRunAgent       = "via its run's agent"
	viaNestedRunAgent = "via the agent of a run its run's agent started"
)

// a conductor's run start is gated on its initiative's state and shaped to the mode
func TestCreateRunGatesAConductorsRuns(t *testing.T) {
	ctx := context.Background()
	stubRunServer(t, "pi", nil)
	projectDir, execGit := newLandingRepo(t)
	ch, err := wstore.CreateChannel(ctx, "autonomy-gate", projectDir)
	if err != nil {
		t.Fatal(err)
	}
	newTree := func(t *testing.T, oid string) string {
		t.Helper()
		_, tree, _, err := effortauto.CreateBranch(ctx, projectDir, oid)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { execGit("worktree", "remove", "--force", tree) })
		return tree
	}
	startOn := func(originBlockId, mode, chunk string) (*waveobj.Run, error) {
		asking := false
		rtn, err := (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
			ChannelId: ch.OID, WorkspaceId: "ws", Goal: "a chunk", Runtime: "pi", Mode: mode, DeferStart: true,
			ChunkLabel: chunk, Autonomous: &asking, OriginBlockId: originBlockId,
		})
		if err != nil {
			return nil, err
		}
		return rtn.Run, nil
	}
	start := func(originBlockId, mode string) (*waveobj.Run, error) { return startOn(originBlockId, mode, "c1") }
	// a tab whose agent works for run
	seedRunAgent := func(t *testing.T, oid string, run *waveobj.Run) (block string) {
		t.Helper()
		runTab, block := seedConductorTab(t, oid, waveobj.MetaMapType{})
		if err := wstore.UpdateRun(ctx, ch.OID, run.ID, func(r *waveobj.Run) error {
			r.Phases[0].WorkerOrefs = append(r.Phases[0].WorkerOrefs, "tab:"+runTab)
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		if err := wstore.StampWorkerOwner(ctx, "tab:"+runTab, "run:"+run.ID, "channel:"+ch.OID); err != nil {
			t.Fatal(err)
		}
		return block
	}
	// an initiative on the branch landing, with its tree (a new one when tree is empty), whose conductor, its
	// worker, an agent of a run the conductor started, or an agent of a run that agent started (via) starts the run
	arrange := func(t *testing.T, state, via string, tree string) (oid, originBlockId, _ string) {
		t.Helper()
		oid = uuid.NewString()
		if tree == "" {
			tree = newTree(t, oid)
		}
		// the nested run is started while the initiative runs, and the state set after
		initial := state
		if via == viaNestedRunAgent {
			initial = waveobj.EffortAuto_Auto
		}
		e := &waveobj.Effort{OID: oid, Title: "gated", Chunks: []waveobj.EffortChunk{{Label: "c1", Status: "pending"}, {Label: "c2", Status: "pending"}},
			Autonomy: &waveobj.EffortAutonomy{State: initial, Landing: effortauto.Landing_Branch, Worktree: tree}}
		if err := effortstore.Create(ctx, e); err != nil {
			t.Fatal(err)
		}
		cleanupEffort(t, oid)
		conductorTab, block := seedConductorTab(t, oid, nil)
		switch via {
		case viaWorker:
			_, block = seedConductorTab(t, oid, waveobj.MetaMapType{agentworker.MetaParentTab: conductorTab})
		case viaRunAgent, viaNestedRunAgent:
			run := jarvis.NewRun("the conductor's run", "ws", projectDir, nil, jarvis.RunMode_Orchestrator, jarvis.DefaultOrchestratorPlaybook(), 1)
			run.ConductorEffort = oid
			if err := wstore.AppendRun(ctx, ch.OID, run); err != nil {
				t.Fatal(err)
			}
			block = seedRunAgent(t, oid, &run)
		}
		if via == viaNestedRunAgent {
			nested, err := start(strings.TrimPrefix(block, "block:"), jarvis.RunMode_Orchestrator)
			if err != nil {
				t.Fatal(err)
			}
			block = seedRunAgent(t, oid, nested)
			if err := effortstore.Update(ctx, oid, func(e *waveobj.Effort) error {
				e.Autonomy.State = state
				return nil
			}); err != nil {
				t.Fatal(err)
			}
		}
		return oid, strings.TrimPrefix(block, "block:"), tree
	}

	// the gate refuses on the initiative's state before the tree is used, so the gated starts share one
	gatedTree := newTree(t, uuid.NewString())
	for _, state := range []string{waveobj.EffortAuto_Kickoff, waveobj.EffortAuto_Paused, waveobj.EffortAuto_CheckIn,
		waveobj.EffortAuto_Usage, waveobj.EffortAuto_Stopped, waveobj.EffortAuto_Review, waveobj.EffortAuto_Done} {
		for _, via := range []string{"", viaWorker, viaRunAgent, viaNestedRunAgent} {
			t.Run(strings.TrimSpace(state+" "+via), func(t *testing.T) {
				_, origin, _ := arrange(t, state, via, gatedTree)
				before, _ := wstore.GetChannelRuns(ctx, ch.OID)
				_, err := start(origin, jarvis.RunMode_Orchestrator)
				if err == nil || !strings.Contains(err.Error(), "EC-AUTO-GATE") || !strings.Contains(err.Error(), state) {
					t.Fatalf("err = %v, want the gate naming %s", err, state)
				}
				if after, _ := wstore.GetChannelRuns(ctx, ch.OID); len(after) != len(before) {
					t.Fatal("a gated start left a run behind")
				}
			})
		}
	}

	t.Run("auto starts a quick run on its own branch", func(t *testing.T) {
		_, origin, tree := arrange(t, waveobj.EffortAuto_Auto, "", "")
		run, err := start(origin, "")
		if err != nil {
			t.Fatal(err)
		}
		if run.Mode != jarvis.RunMode_Quick || run.Autonomous {
			t.Errorf("mode = %q, autonomous = %v; want a quick run without autonomous approvals", run.Mode, run.Autonomous)
		}
		if a, aerr := os.Stat(run.ProjectPath); aerr != nil || !os.SameFile(a, mustStat(t, tree)) {
			t.Errorf("projectpath = %q, want the initiative's tree %s, which it lands into", run.ProjectPath, tree)
		}
		if run.LandPath == "" {
			t.Fatal("a conductor's quick run has no landing tree of its own")
		}
		t.Cleanup(func() { execGit("worktree", "remove", "--force", run.LandPath) })
		if _, err := startOn(origin, jarvis.RunMode_Orchestrator, "c2"); err != nil {
			t.Fatalf("a run beside the quick run was refused: %v", err)
		}
	})

	t.Run("auto lets its run's agent start a run of its own", func(t *testing.T) {
		_, origin, _ := arrange(t, waveobj.EffortAuto_Auto, viaRunAgent, gatedTree)
		run, err := start(origin, jarvis.RunMode_Orchestrator)
		if err != nil {
			t.Fatal(err)
		}
		if run.EffortRef != nil || run.ConductorEffort != "" {
			t.Errorf("effortref = %+v, conductoreffort = %q; want the agent's own run, not a chunk's", run.EffortRef, run.ConductorEffort)
		}
	})

	t.Run("auto shapes the run", func(t *testing.T) {
		oid, origin, tree := arrange(t, waveobj.EffortAuto_Auto, "", "")
		run, err := start(origin, jarvis.RunMode_Orchestrator)
		if err != nil {
			t.Fatal(err)
		}
		if !run.Autonomous {
			t.Error("Ask me reached an autonomous initiative's run")
		}
		if run.EffortRef == nil || run.EffortRef.EffortOID != oid || run.EffortRef.ChunkLabel != "c1" {
			t.Errorf("effortref = %+v, want %s / c1", run.EffortRef, oid)
		}
		if run.ConductorEffort != oid {
			t.Errorf("conductoreffort = %q, want the initiative %s", run.ConductorEffort, oid)
		}
		if a, aerr := os.Stat(run.ProjectPath); aerr != nil || !os.SameFile(a, mustStat(t, tree)) {
			t.Errorf("projectpath = %q, want the initiative's tree %s", run.ProjectPath, tree)
		}
	})

	t.Run("a chunk takes one working run", func(t *testing.T) {
		_, origin, _ := arrange(t, waveobj.EffortAuto_Auto, "", "")
		first, err := start(origin, jarvis.RunMode_Orchestrator)
		if err != nil {
			t.Fatal(err)
		}
		before, _ := wstore.GetChannelRuns(ctx, ch.OID)
		_, err = start(origin, jarvis.RunMode_Orchestrator)
		if err == nil || !strings.Contains(err.Error(), "EC-CHUNK-BUSY") || !strings.Contains(err.Error(), first.ID) {
			t.Fatalf("err = %v, want the second run refused naming %s", err, first.ID)
		}
		if after, _ := wstore.GetChannelRuns(ctx, ch.OID); len(after) != len(before) {
			t.Fatal("a refused start left a run behind")
		}
		// held, the first waits on its conductor, whose retry may start
		if err := wstore.UpdateRun(ctx, ch.OID, first.ID, func(r *waveobj.Run) error {
			jarvis.SetRunStatus(r, jarvis.RunStatus_Blocked, 1)
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := start(origin, jarvis.RunMode_Orchestrator); err != nil {
			t.Fatalf("a retry beside a held run was refused: %v", err)
		}
	})
}
