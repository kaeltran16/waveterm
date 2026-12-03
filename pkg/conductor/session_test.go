// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/consult"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func TestIdleConductorIsStoppedOnlyWithNothingLeftToWaitOn(t *testing.T) {
	// a conductor runs on the long prompt cache, so the workers' short one is no reason to stop it
	pastThreshold := -consult.LongSessionCacheLife - time.Minute
	cases := []struct {
		name          string
		idleFor       time.Duration
		runningWorker bool
		stopped       bool
	}{
		{"idle past the long cache", pastThreshold, false, true},
		{"idle past the long cache with a running worker", pastThreshold, true, false},
		{"idle past the workers' cache, under the long one", -orchestrate.WorkerCacheTTL - time.Minute, false, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, true)
			_, workerBlock := seedTab(t, waveobj.MetaMapType{agentworker.MetaParentTab: c.tabId})
			if _, err := wstore.UpdateObjectMeta(context.Background(), waveobj.MakeORef(waveobj.OType_Block, workerBlock[len("block:"):]),
				waveobj.MetaMapType{waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd}, false); err != nil {
				t.Fatal(err)
			}
			f.running[workerBlock[len("block:"):]] = tc.runningWorker
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now().Add(tc.idleFor))

			sessionTick(context.Background())
			if stopped := !armed(t, c.blockId); stopped != tc.stopped {
				t.Fatalf("stopped = %v, want %v", stopped, tc.stopped)
			}
		})
	}
}

func TestConductorThatExitsMidTurnIsOwedARestart(t *testing.T) {
	cases := []struct {
		name string
		exit func(t *testing.T, f *fakes, c seeded)
		owed bool
	}{
		{"its process dies mid-turn", func(t *testing.T, f *fakes, c seeded) {
			c.status(t, baseds.AgentState_Working, baseds.AgentHook_PreToolUse, time.Now())
			f.running[c.blockId] = false
		}, true},
		{"it reports its end mid-turn", func(t *testing.T, f *fakes, c seeded) {
			c.status(t, baseds.AgentState_Working, baseds.AgentHook_PreToolUse, time.Now())
			c.ended(t)
			f.running[c.blockId] = false
		}, true},
		{"it exits at its prompt", func(t *testing.T, f *fakes, c seeded) {
			c.status(t, baseds.AgentState_Working, baseds.AgentHook_PreToolUse, time.Now())
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())
			f.running[c.blockId] = false
		}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, true)
			tc.exit(t, f, c)

			sessionTick(context.Background())
			var want []string
			if tc.owed {
				want = []string{lineRestarted}
			}
			if got := f.startPrompts(); !slices.Equal(got, want) {
				t.Fatalf("resumed with %q, want %q", got, want)
			}
		})
	}
}

// at boot no conductor's process survived, so each armed block is disarmed before a resync replays its prompt
func TestStartLoopsDisarmsConductorsAtBoot(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, false)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	StartLoops(ctx)
	if armed(t, c.blockId) {
		t.Fatal("a conductor left armed at boot would replay its last prompt on a terminal resync")
	}
}
