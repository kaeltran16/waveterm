// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/consult"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// seedWorker gives the conductor a worker tab whose process runs while running is set, and returns its block id.
func seedWorker(t *testing.T, f *fakes, c seeded, running bool) string {
	t.Helper()
	_, workerBlock := seedTab(t, waveobj.MetaMapType{agentworker.MetaParentTab: c.tabId})
	blockId := workerBlock[len("block:"):]
	if _, err := wstore.UpdateObjectMeta(context.Background(), waveobj.MakeORef(waveobj.OType_Block, blockId),
		waveobj.MetaMapType{waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd}, false); err != nil {
		t.Fatal(err)
	}
	f.setRunning(blockId, running)
	return blockId
}

func (f *fakes) setRunning(blockId string, running bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.running[blockId] = running
}

// seedEffortRun gives the initiative a run in status.
func seedEffortRun(t *testing.T, oid, status string) {
	t.Helper()
	ch, err := wstore.CreateChannel(context.Background(), "runs", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	run := waveobj.Run{ID: uuid.NewString(), Status: status, EffortRef: &waveobj.RunEffortRef{EffortOID: "effort:" + oid}}
	if err := wstore.AppendRun(context.Background(), ch.OID, run); err != nil {
		t.Fatal(err)
	}
}

// the first tick owes the idle line and delivers it ahead of the stop; the second, the sweep having ended idle, stops
func TestIdleConductorIsStoppedOnlyWithNothingLeftToWaitOn(t *testing.T) {
	// a conductor runs on the long prompt cache, so the workers' short one is no reason to stop it
	pastThreshold := -consult.LongSessionCacheLife - time.Minute
	cases := []struct {
		name          string
		idleFor       time.Duration
		runningWorker bool
		stopped       bool
		typed         []string
	}{
		{"idle past the long cache", pastThreshold, false, true, []string{lineIdle}},
		{"idle past the long cache with a running worker", pastThreshold, true, false, nil},
		{"idle past the workers' cache, under the long one", -orchestrate.WorkerCacheTTL - time.Minute, false, false, []string{lineIdle}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, true)
			seedWorker(t, f, c, tc.runningWorker)
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now().Add(tc.idleFor))

			sessionTick(context.Background())
			if !armed(t, c.blockId) {
				t.Fatal("stopped before its idle line arrived")
			}
			sessionTick(context.Background())
			if stopped := !armed(t, c.blockId); stopped != tc.stopped {
				t.Fatalf("stopped = %v, want %v", stopped, tc.stopped)
			}
			if got := f.typedLines(); !slices.Equal(got, tc.typed) {
				t.Fatalf("typed %q, want %q", got, tc.typed)
			}
		})
	}
}

// a conductor waiting on a worker is compacted just before its prompt cache expires, while the compaction still reads
// its context cached
func TestIdleConductorIsCompactedBeforeItsCacheExpires(t *testing.T) {
	nearExpiry := -consult.LongSessionCacheLife + expiryCompactLead - time.Minute
	usageHeld := func(a *waveobj.EffortAutonomy) { a.State = waveobj.EffortAuto_Usage }
	cases := []struct {
		name    string
		edit    func(a *waveobj.EffortAutonomy)
		pct     float64
		idleFor time.Duration
		compact bool
	}{
		{"near expiry over the floor", nil, 15, nearExpiry, true},
		{"near expiry under the floor", nil, 5, nearExpiry, false},
		{"well before expiry", nil, 15, -consult.LongSessionCacheLife / 2, false},
		{"past expiry", nil, 15, -consult.LongSessionCacheLife - time.Minute, false},
		{"in the kickoff", inKickoff, 15, nearExpiry, false},
		{"held for usage", usageHeld, 15, nearExpiry, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, true)
			c.edit(t, tc.edit)
			seedWorker(t, f, c, true)
			c.contextAt(tc.pct)
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now().Add(tc.idleFor))

			sessionTick(context.Background())
			sessionTick(context.Background())
			var want []string
			if tc.compact {
				want = []string{typedCompact}
			}
			if got := f.typedLines(); !slices.Equal(got, want) {
				t.Fatalf("typed %q, want %q", got, want)
			}
		})
	}
}

func TestIdleLineIsOwedOncePerIdleStretch(t *testing.T) {
	landed := "initiative: run aaaa1111 landed"
	seedRunAs := func(status string) func(*testing.T, *fakes, seeded) {
		return func(t *testing.T, _ *fakes, c seeded) {
			seedEffortRun(t, c.oid, status)
		}
	}
	// liveJob seeds a running job as edit shapes it, and ends it in between
	liveJob := func(edit func(*testing.T, seeded, *waveobj.Job)) (setup, between func(*testing.T, *fakes, seeded)) {
		var oid string
		setup = func(t *testing.T, _ *fakes, c seeded) {
			oid = seedJob(t, func(j *waveobj.Job) { edit(t, c, j) }).OID
		}
		between = func(t *testing.T, _ *fakes, _ seeded) {
			if _, err := jobs.Update(context.Background(), oid, func(j *waveobj.Job) error {
				j.End, j.LineState = jobs.EndKilled, jobs.LineDelivered
				return nil
			}); err != nil {
				t.Fatal(err)
			}
		}
		return setup, between
	}
	chunkJob, chunkJobEnds := liveJob(func(_ *testing.T, c seeded, j *waveobj.Job) { j.EffortOID, j.Chunk = c.oid, testJobChunk })
	// a parked worker: its tab stays, its process stopped
	parkedWorkersJob, _ := liveJob(func(t *testing.T, c seeded, j *waveobj.Job) {
		j.TabId, _ = seedTab(t, waveobj.MetaMapType{agentworker.MetaParentTab: c.tabId})
	})
	cases := []struct {
		name string
		// setup runs before the first tick, between after the second and before the last
		setup, between func(*testing.T, *fakes, seeded)
		want           []string
	}{
		{name: "a chunk job running", setup: chunkJob},
		{name: "a parked worker's job running", setup: parkedWorkersJob},
		{name: "a chunk job that ended arms it again", setup: chunkJob, between: chunkJobEnds, want: []string{lineIdle}},
		{name: "nothing live", want: []string{lineIdle}},
		{name: "a run executing", setup: seedRunAs(jarvis.RunStatus_Executing)},
		{name: "a run in plan review", setup: seedRunAs(jarvis.RunStatus_AwaitingReview)},
		{name: "only a held run", setup: seedRunAs(jarvis.RunStatus_Blocked), want: []string{lineIdle}},
		{name: "paused", setup: func(t *testing.T, _ *fakes, c seeded) {
			if err := effortstore.Update(context.Background(), c.oid, func(e *waveobj.Effort) error {
				e.Autonomy.State = waveobj.EffortAuto_Paused
				return nil
			}); err != nil {
				t.Fatal(err)
			}
		}},
		{name: "another line delivered arms it again", between: func(t *testing.T, _ *fakes, c seeded) {
			Post(context.Background(), c.oid, landed)
		}, want: []string{lineIdle, landed, lineIdle}},
		{name: "a worker of its own seen running arms it again", between: func(t *testing.T, f *fakes, c seeded) {
			worker := seedWorker(t, f, c, true)
			sessionTick(context.Background())
			f.setRunning(worker, false)
		}, want: []string{lineIdle, lineIdle}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, true)
			if tc.setup != nil {
				tc.setup(t, f, c)
			}
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())

			sessionTick(context.Background())
			sessionTick(context.Background())
			if tc.between != nil {
				tc.between(t, f, c)
			}
			sessionTick(context.Background())
			if got := f.typedLines(); !slices.Equal(got, tc.want) {
				t.Fatalf("typed %q, want %q", got, tc.want)
			}
		})
	}
}

func TestDueChunkWakeResumesAStoppedConductorOnce(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, false)
	ctx := context.Background()
	later := time.Now().Add(time.Hour).UnixMilli()
	if err := effortstore.Update(ctx, c.oid, func(e *waveobj.Effort) error {
		e.Chunks = []waveobj.EffortChunk{{Label: "gpu bench", Status: "pending", WakeTs: time.Now().Add(-time.Minute).UnixMilli()}, {Label: "rollout", Status: "pending", WakeTs: later}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	sessionTick(ctx)
	sessionTick(ctx)
	if got, want := f.startPrompts(), []string{"initiative: chunk due: gpu bench"}; !slices.Equal(got, want) {
		t.Fatalf("resumed with %q, want %q once", got, want)
	}
	e, err := effortstore.Get(ctx, c.oid)
	if err != nil {
		t.Fatal(err)
	}
	if e.Chunks[0].WakeTs != 0 || e.Chunks[1].WakeTs != later {
		t.Fatalf("wakes after the tick %+v: the due one clears, the later one stays", e.Chunks)
	}
}

// the vault syncs initiatives across machines: a conductor whose tab is not in this Arc's store runs on another one,
// which owes it its wakes (12-05: both machines owing one wake raced, and the merge dropped the autonomy record)
func TestDueWakeOfAnotherMachinesConductorIsLeftToIt(t *testing.T) {
	fake(t)
	ctx := context.Background()
	due := time.Now().Add(-time.Minute).UnixMilli()
	oid := uuid.NewString()
	if err := effortstore.Create(ctx, &waveobj.Effort{OID: oid, Title: "x", Status: effortActive,
		Chunks:   []waveobj.EffortChunk{{Label: "gpu bench", Status: "pending", WakeTs: due}},
		Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Conductor: "tab:" + uuid.NewString(), Kickoff: "kickoff.md"}}); err != nil {
		t.Fatal(err)
	}

	sessionTick(ctx)
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		t.Fatal(err)
	}
	if e.Chunks[0].WakeTs != due || len(e.Autonomy.Pending) != 0 {
		t.Fatalf("wake %d, owed %q; want the wake kept and nothing owed here", e.Chunks[0].WakeTs, e.Autonomy.Pending)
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
		{"its process dies after a mid-turn auto-compaction", func(t *testing.T, f *fakes, c seeded) {
			c.status(t, baseds.AgentState_Working, baseds.AgentHook_PreToolUse, time.Now())
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_SessionStart, time.Now())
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

// claude's own compaction inside a turn reports its session start at the prompt; the turn goes on, so owed lines wait
// for its end
func TestMidTurnAutoCompactionDoesNotEndTheTurn(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, true)
	c.status(t, baseds.AgentState_Working, baseds.AgentHook_PreToolUse, time.Now())
	Post(context.Background(), c.oid, landedLine)

	c.status(t, baseds.AgentState_Idle, baseds.AgentHook_SessionStart, time.Now().Add(time.Millisecond))
	if got := f.typedLines(); len(got) != 0 {
		t.Fatalf("typed %q into a turn its compaction did not end", got)
	}
	c.status(t, baseds.AgentState_Working, baseds.AgentHook_PreToolUse, time.Now().Add(2*time.Millisecond))
	c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now().Add(3*time.Millisecond))
	if got := f.typedLines(); !slices.Equal(got, []string{landedLine}) {
		t.Fatalf("typed %q at the turn's end, want %q", got, landedLine)
	}
}

// a worker settled at boot, before the loops start, can open a conductor with its notice: that one runs on
func TestStartLoopsLeavesAConductorOpenedSinceTheBoot(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, true)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	StartLoops(ctx)

	if !armed(t, c.blockId) {
		t.Error("the conductor opened since the boot was stopped")
	}
}

// at boot no conductor's process survived: each armed block is disarmed before a resync replays its prompt, and each
// conductor still at its initiative is listed again as of its transcript's last write
func TestStartLoopsSettlesConductorsAtBoot(t *testing.T) {
	idleAt := time.Now().Add(-72 * time.Hour).Truncate(time.Millisecond)
	cases := []struct {
		name    string
		state   string
		midTurn bool
		listed  bool
		owed    []string
	}{
		{"idle between wakes", waveobj.EffortAuto_Auto, false, true, nil},
		{"paused", waveobj.EffortAuto_Paused, false, true, nil},
		{"cut off mid-turn", waveobj.EffortAuto_Auto, true, true, []string{lineRestarted}},
		{"its initiative done", waveobj.EffortAuto_Done, false, false, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, false)
			c.edit(t, func(a *waveobj.EffortAutonomy) { a.State = tc.state })
			transcript := filepath.Join(t.TempDir(), "sess.jsonl")
			if err := os.WriteFile(transcript, []byte("{}\n"), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := os.Chtimes(transcript, idleAt, idleAt); err != nil {
				t.Fatal(err)
			}
			meta := waveobj.MetaMapType{waveobj.MetaKey_AgentTranscriptPath: transcript, metaBusy: tc.midTurn}
			if _, err := wstore.UpdateObjectMeta(context.Background(), waveobj.MakeORef(waveobj.OType_Block, c.blockId), meta, false); err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()

			StartLoops(ctx)
			if armed(t, c.blockId) {
				t.Error("a conductor left armed at boot would replay its last prompt on a terminal resync")
			}
			if got := f.startPrompts(); len(got) != 0 {
				t.Errorf("boot started %q, want the process left stopped", got)
			}
			if got := c.pending(t); !slices.Equal(got, tc.owed) {
				t.Errorf("owed %q, want %q", got, tc.owed)
			}
			events := wps.Broker.ReadEventHistory(wps.Event_AgentStatus, "block:"+c.blockId, 1)
			if !tc.listed {
				if len(events) != 0 {
					t.Errorf("published %+v for a finished initiative", events)
				}
				return
			}
			if len(events) != 1 {
				t.Fatalf("retained statuses %+v, want one", events)
			}
			got := events[0].Data.(baseds.AgentStatusData)
			want := baseds.AgentStatusData{ORef: "block:" + c.blockId, State: baseds.AgentState_Idle, Agent: "claude",
				Cwd: blockMeta(t, c.blockId).GetString(waveobj.MetaKey_CmdCwd, ""), TranscriptPath: transcript, Ts: idleAt.UnixMilli()}
			if !reflect.DeepEqual(got, want) {
				t.Errorf("status %+v, want %+v", got, want)
			}
		})
	}
}
