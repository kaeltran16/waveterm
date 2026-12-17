// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/shirou/gopsutil/v4/process"
	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentobserve"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/runroute"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	liveSession    = "0b6f7c1e-4d2a-4f3b-9c8d-1a2b3c4d5e6f"
	siblingSession = "5d1c2b3a-6e7f-4a8b-9c0d-1e2f3a4b5c6d"
)

// writeClaudeSession writes a transcript where claude puts one launched with --session-id: the projects
// dir it derives from cwd, named by the session id.
func writeClaudeSession(t *testing.T, root, cwd, sessionId string, mtime time.Time) string {
	t.Helper()
	return writeTranscript(t, filepath.Join(root, agentobserve.SlugifyCwd(cwd), sessionId+".jsonl"), mtime)
}

// writePiSession writes a transcript the way pi names one launched with --session-id: a timestamp, then
// the id.
func writePiSession(t *testing.T, root, sessionId string, mtime time.Time) string {
	t.Helper()
	return writeTranscript(t, filepath.Join(root, "--wt--", "2026-09-15T03-10-10-831Z_"+sessionId+".jsonl"), mtime)
}

func writeTranscript(t *testing.T, path string, mtime time.Time) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, mtime, mtime); err != nil {
		t.Fatal(err)
	}
	return path
}

func stubSessionsRoot(t *testing.T, root string) {
	t.Helper()
	prev := sessionsRootFor
	sessionsRootFor = func(string) string { return root }
	t.Cleanup(func() { sessionsRootFor = prev })
}

// A child's heartbeat is its own transcript, opened by the session id it was launched with. A sibling
// spawned into the same cwd writes its own file, and its writes must not keep this child alive.
func TestLastActivityReadsTheChildsOwnSession(t *testing.T) {
	worktree := filepath.Join(t.TempDir(), "wt-t-0")
	own := time.Now().Add(-20 * time.Minute)
	sibling := time.Now().Add(-1 * time.Minute)
	for _, runtime := range []string{"claude", "pi"} {
		t.Run(runtime, func(t *testing.T) {
			root := t.TempDir()
			stubSessionsRoot(t, root)
			if runtime == "claude" {
				writeClaudeSession(t, root, worktree, liveSession, own)
				writeClaudeSession(t, root, worktree, siblingSession, sibling)
			} else {
				writePiSession(t, root, liveSession, own)
				writePiSession(t, root, siblingSession, sibling)
			}
			run := &waveobj.Run{Runtime: runtime, DagORef: "dag-1", ProjectPath: worktree, SessionId: liveSession}
			if got, tracked := lastActivityForRun(run); !tracked || got != own.UnixMilli() {
				t.Fatalf("want (%d, true) from the child's own session, got (%d, %v)", own.UnixMilli(), got, tracked)
			}
		})
	}
}

// Before its first write a child is tracked with nothing to read, which is what the first-token deadline
// judges; that is not the same as a child liveness cannot observe at all.
func TestLastActivityBeforeTheFirstWrite(t *testing.T) {
	stubSessionsRoot(t, t.TempDir())
	run := &waveobj.Run{Runtime: "pi", DagORef: "dag-1", ProjectPath: t.TempDir(), SessionId: liveSession}
	if got, tracked := lastActivityForRun(run); !tracked || got != 0 {
		t.Fatalf("want (0, true), got (%d, %v)", got, tracked)
	}
}

// A child liveness cannot read must report untracked, never a frozen timestamp: the caller's stall
// verdict is what kills a healthy child.
func TestLastActivityUntracked(t *testing.T) {
	stubSessionsRoot(t, t.TempDir())
	for _, rt := range []string{"codex", "opencode", "gemini"} {
		run := &waveobj.Run{Runtime: rt, DagORef: "dag-1", ProjectPath: t.TempDir(), SessionId: liveSession}
		if got, tracked := lastActivityForRun(run); tracked || got != 0 {
			t.Fatalf("runtime %q: want (0,false), got (%d,%v)", rt, got, tracked)
		}
	}
	// a child spawned before workers were launched under a session id has no file to open
	noSession := &waveobj.Run{Runtime: "claude", DagORef: "dag-1", ProjectPath: t.TempDir()}
	if got, tracked := lastActivityForRun(noSession); tracked || got != 0 {
		t.Fatalf("no session id: want (0,false), got (%d,%v)", got, tracked)
	}
	if got, tracked := lastActivityForRun(nil); tracked || got != 0 {
		t.Fatalf("nil run: want (0,false), got (%d,%v)", got, tracked)
	}
}

// The engine names each worker's session when it spawns it and records the name on the child run, which
// is how liveness and evidence open the right transcript. claude rejects an id that is not a UUID.
func TestDispatchLaunchesWorkerUnderRecordedSessionId(t *testing.T) {
	allowWorkerHarnessForTest(t)
	ctx, g, channelID, _ := seedDispatchDag(t, "dispatch-session-id")
	var launched string
	old := spawnWorker
	spawnWorker = func(_ context.Context, _ runroute.Capability, _, _, _, _ string, opts jarvis.RunWorkerOptions) (string, error) {
		launched = opts.SessionId
		return "tab:worker", nil
	}
	restoreAfterStages(t, func() { spawnWorker = old })

	if err := ScheduleOnce(ctx, g); err != nil {
		t.Fatal(err)
	}
	if _, err := uuid.Parse(launched); err != nil {
		t.Fatalf("worker launched with session id %q: %v", launched, err)
	}
	child, err := wstore.GetRun(ctx, channelID, g.Tasks[0].RunID)
	if err != nil {
		t.Fatal(err)
	}
	if child.SessionId != launched {
		t.Fatalf("child run records session %q, the worker was launched with %q", child.SessionId, launched)
	}
}

// seedSilentChild records a running pi child spawned past the first-token deadline that has written
// nothing, so the next tick flags its task stalled.
func seedSilentChild(t *testing.T, name string) (context.Context, *waveobj.TaskGroup) {
	t.Helper()
	allowWorkerHarnessForTest(t)
	stubSessionsRoot(t, t.TempDir())
	ctx, g, channelID, _ := seedDispatchDag(t, name)
	spawned := time.Now().Add(-FirstTokenDeadline - time.Minute).UnixMilli()
	child := jarvis.NewRun("child", "ws-1", t.TempDir(), nil, jarvis.RunMode_Quick, jarvis.QuickPlaybook(), spawned)
	child.Runtime = "pi"
	child.DagORef = g.OID
	child.SessionId = liveSession
	if err := wstore.AppendRun(ctx, channelID, child); err != nil {
		t.Fatal(err)
	}
	if err := wstore.UpdateDag(ctx, g.OID, func(cur *waveobj.TaskGroup) error {
		cur.Tasks[0].RunID = child.ID
		cur.Tasks[0].State = TaskState_Running
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return ctx, g
}

// A stalled task is the lead's judgment. A worker waiting on an answer belongs to the question queue and
// does not stall at all. A worker whose process is gone while its task still runs was missed by the exit
// path, so the lead hears of it.
func TestStalledTaskWakesLeadUnlessWorkerIsAsking(t *testing.T) {
	const workerBlock = "3c9d2e1f-8a7b-4c6d-9e5f-0a1b2c3d4e5f"
	cases := []struct {
		name      string
		alive     bool
		asking    bool
		status    string
		wantState string
		want      []string
	}{
		{"hung-alive", true, false, blockcontroller.Status_Running, TaskState_Stalled, []string{"wake: task t-0 hung: silent 6m, process alive, no ask pending. wsh jarvis dag status t-0"}},
		{"hung-asking", true, true, blockcontroller.Status_Running, TaskState_Running, nil},
		{"hung-exited", false, false, blockcontroller.Status_Done, TaskState_Stalled, []string{"wake: task t-0's worker exited without reporting complete. wsh jarvis dag status t-0"}},
		// no process ever means no exit hook either, so the lead is the only one who will hear of it
		{"never-started", false, false, blockcontroller.Status_Init, TaskState_Stalled, []string{"wake: task t-0 never started: no worker process 6m after spawn. wsh jarvis dag retry t-0"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFakeLead(t)
			ctx, g := seedSilentChild(t, tc.name)
			prev := workerBlockFn
			workerBlockFn = func(context.Context, *waveobj.Run) (string, bool) { return workerBlock, tc.alive }
			prevStatus := blockShellStatus
			blockShellStatus = func(string) string { return tc.status }
			t.Cleanup(func() { workerBlockFn, blockShellStatus = prev, prevStatus })
			if tc.asking {
				oref := waveobj.MakeORef(waveobj.OType_Block, workerBlock).String()
				agentask.GlobalRegistry.Set(oref, agentask.PendingAsk{AskId: "a1", BlockId: workerBlock})
			}

			if err := ScheduleOnce(ctx, g); err != nil {
				t.Fatal(err)
			}
			if g.Tasks[0].State != tc.wantState {
				t.Fatalf("a pi child silent past the first-token deadline: want %s, got %s", tc.wantState, g.Tasks[0].State)
			}
			if !reflect.DeepEqual(f.sends, tc.want) {
				t.Fatalf("want wakes %q, got %q", tc.want, f.sends)
			}
		})
	}
}

// seedQuietChild records a running pi child whose transcript last moved past StallThreshold ago, under a
// live lead so a stall stays a stall. It returns the dag and the transcript's mtime.
func seedQuietChild(t *testing.T, name string) (context.Context, *waveobj.TaskGroup, int64) {
	ctx, g, _ := seedChildWrittenAt(t, name, time.Now().Add(-StallThreshold-time.Minute))
	noCPUThrottle(t)
	return ctx, g, g.Tasks[0].LastActivity
}

func noCPUThrottle(t *testing.T) {
	t.Helper()
	prev := cpuSampleEvery
	cpuSampleEvery = 0
	t.Cleanup(func() { cpuSampleEvery = prev })
}

// seedChildWrittenAt records a running pi child whose transcript last moved at lastWrite, under a live lead,
// and returns the fake lead so a test can read the wakes it was sent.
func seedChildWrittenAt(t *testing.T, name string, lastWrite time.Time) (context.Context, *waveobj.TaskGroup, *fakeLead) {
	t.Helper()
	allowWorkerHarnessForTest(t)
	f := newFakeLead(t)
	f.state.Alive = true
	root := t.TempDir()
	stubSessionsRoot(t, root)
	writePiSession(t, root, liveSession, lastWrite)
	ctx, g, channelID, _ := seedDispatchDag(t, name)
	child := jarvis.NewRun("child", "ws-1", t.TempDir(), nil, jarvis.RunMode_Quick, jarvis.QuickPlaybook(), lastWrite.UnixMilli())
	child.Runtime = "pi"
	child.DagORef = g.OID
	child.SessionId = liveSession
	if err := wstore.AppendRun(ctx, channelID, child); err != nil {
		t.Fatal(err)
	}
	if err := wstore.UpdateDag(ctx, g.OID, func(cur *waveobj.TaskGroup) error {
		cur.Tasks[0].RunID = child.ID
		cur.Tasks[0].State = TaskState_Running
		cur.Tasks[0].LastActivity = lastWrite.UnixMilli()
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	g.Tasks[0].LastActivity = lastWrite.UnixMilli()
	prevBlock := workerBlockFn
	workerBlockFn = func(context.Context, *waveobj.Run) (string, bool) { return "worker-block", true }
	t.Cleanup(func() { workerBlockFn = prevBlock })
	return ctx, g, f
}

func stubTurnEnded(t *testing.T, at int64) {
	t.Helper()
	prev := workerTurnEndedAt
	workerTurnEndedAt = func(context.Context, *waveobj.Run) int64 { return at }
	t.Cleanup(func() { workerTurnEndedAt = prev })
}

func stubChildCPU(t *testing.T, sample func(call int) (int64, bool)) {
	t.Helper()
	prev, calls := childCPUTime, 0
	childCPUTime = func(string) (int64, bool) {
		calls++
		return sample(calls)
	}
	t.Cleanup(func() { childCPUTime = prev })
}

func tick(t *testing.T, ctx context.Context, g *waveobj.TaskGroup) *waveobj.TaskNode {
	t.Helper()
	if err := ScheduleOnce(ctx, g); err != nil {
		t.Fatal(err)
	}
	return &g.Tasks[0]
}

// A worker sitting in a foreground test run writes no transcript, but its process tree is using CPU.
func TestBusyChildIsNotStalled(t *testing.T) {
	ctx, g, quiet := seedQuietChild(t, "busy-child")
	stubChildCPU(t, func(call int) (int64, bool) { return int64(call) * 1000, true })

	if task := tick(t, ctx, g); task.State != TaskState_Running {
		t.Fatalf("the first reading is only a baseline, got %s", task.State)
	}
	before := time.Now().UnixMilli()
	task := tick(t, ctx, g)
	if task.State != TaskState_Running {
		t.Fatalf("a child whose CPU advanced is not stalled, got %s", task.State)
	}
	if task.BusyTs < before || task.LastActivity != quiet {
		t.Fatalf("busy CPU sets BusyTs and leaves the transcript's LastActivity %d, got %+v", quiet, task)
	}
}

// finding 28: a worker in a long foreground command is seen as busy long before StallThreshold
func TestCPUIsSampledWellInsideTheStallThreshold(t *testing.T) {
	ctx, g, _ := seedChildWrittenAt(t, "fresh-busy", time.Now().Add(-2*time.Minute))
	noCPUThrottle(t)
	stubChildCPU(t, func(call int) (int64, bool) { return int64(call) * 5000, true })
	tick(t, ctx, g)
	task := tick(t, ctx, g)
	if task.BusyTs == 0 || task.State != TaskState_Running {
		t.Fatalf("a fresh busy worker gets BusyTs, got %+v", task)
	}
}

func TestCPUSampleIsThrottled(t *testing.T) {
	ctx, g, _ := seedChildWrittenAt(t, "throttled", time.Now().Add(-2*time.Minute))
	calls := 0
	stubChildCPU(t, func(int) (int64, bool) { calls++; return int64(calls) * 5000, true })
	tick(t, ctx, g)
	tick(t, ctx, g)
	if calls != 1 {
		t.Fatalf("two ticks inside cpuSampleEvery sample once, got %d", calls)
	}
}

func TestLatestToolComesFromTheWorkersStatus(t *testing.T) {
	ctx, g, _ := seedChildWrittenAt(t, "latest-tool", time.Now().Add(-2*time.Minute))
	prev := workerLatestTool
	workerLatestTool = func(context.Context, *waveobj.Run) string { return "running go test ./pkg/x" }
	t.Cleanup(func() { workerLatestTool = prev })
	if task := tick(t, ctx, g); task.LatestTool != "running go test ./pkg/x" {
		t.Fatalf("LatestTool = %q", task.LatestTool)
	}
}

// the 2026-12-09 burst held the dag lock 10-73 s reading workers, and `runs cancel` waited behind it
func TestSlowWorkerReadHoldsNoDagLock(t *testing.T) {
	ctx, g, _ := seedChildWrittenAt(t, "slow-reader", time.Now().Add(-2*time.Minute))
	dagID := g.OID
	entered := make(chan struct{}, 1)
	prev := workerLatestTool
	workerLatestTool = func(context.Context, *waveobj.Run) string {
		select {
		case entered <- struct{}{}:
		default:
		}
		time.Sleep(2 * time.Second)
		return ""
	}
	t.Cleanup(func() { workerLatestTool = prev })
	done := make(chan error, 1)
	go func() { done <- Schedule(ctx, dagID) }()
	select {
	case <-entered:
	case <-time.After(10 * time.Second):
		t.Fatal("setup: the tick never read the worker")
	}
	start := time.Now()
	if err := withDagMutation(dagID, func() error { return nil }); err != nil {
		t.Fatal(err)
	}
	if waited := time.Since(start); waited > time.Second {
		t.Fatalf("a mutation during the worker read waited %v for the lock", waited)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

// A retry that lands while the worker is read makes the reading the old attempt's, which must not judge the new one;
// the next tick reads the new attempt.
func TestWorkerReadingOfAnEarlierAttemptIsDropped(t *testing.T) {
	ctx, g, _ := seedChildWrittenAt(t, "stale-reading", time.Now().Add(-StallThreshold-time.Minute))
	noCPUThrottle(t)
	stubChildCPU(t, func(int) (int64, bool) { return 0, false })
	oldRunID := mustLoadDag(t, ctx, g.OID).Tasks[0].RunID
	swapped, unlocked := false, false
	var swapErr error
	prev := workerLatestTool
	workerLatestTool = func(context.Context, *waveobj.Run) string {
		if !swapped {
			swapped = true
			unlocked, swapErr = TryWithDagMutation(g.OID, func() error {
				run, err := wstore.GetRun(ctx, g.ChannelId, oldRunID)
				if err != nil {
					return err
				}
				next := *run
				next.ID = uuid.NewString()
				if err := wstore.AppendRun(ctx, g.ChannelId, next); err != nil {
					return err
				}
				return wstore.UpdateDag(ctx, g.OID, func(cur *waveobj.TaskGroup) error {
					return MarkRunning(cur, "t-0", next.ID)
				})
			})
		}
		return "running go test ./pkg/x"
	}
	t.Cleanup(func() { workerLatestTool = prev })

	task := tick(t, ctx, g)
	if !unlocked {
		t.Fatal("the worker was read under the dag lock")
	}
	if swapErr != nil || task.RunID == oldRunID {
		t.Fatalf("setup: the retry did not land: %v", swapErr)
	}
	if task.State != TaskState_Running || task.LatestTool != "" {
		t.Fatalf("a reading of the earlier attempt judged the new one, got state %s tool %q", task.State, task.LatestTool)
	}
	if task := tick(t, ctx, g); task.State != TaskState_Stalled || task.LatestTool == "" {
		t.Fatalf("the next tick reads the new attempt, got state %s tool %q", task.State, task.LatestTool)
	}
}

func TestRetryClearsTheCPUReadings(t *testing.T) {
	g := &waveobj.TaskGroup{Tasks: []waveobj.TaskNode{{ID: "t-0", CPUSample: 9, CPUSampleTs: 9, BusyTs: 9, LatestTool: "x"}}}
	if err := MarkRunning(g, "t-0", "run-2"); err != nil {
		t.Fatal(err)
	}
	n := g.Tasks[0]
	if n.CPUSample != 0 || n.CPUSampleTs != 0 || n.BusyTs != 0 || n.LatestTool != "" {
		t.Fatalf("a new attempt starts with no readings, got %+v", n)
	}
}

func TestRetryRestampsSpawnedTs(t *testing.T) {
	g := &waveobj.TaskGroup{Tasks: []waveobj.TaskNode{{ID: "t-0", SpawnedTs: 1}}}
	before := time.Now().UnixMilli()
	if err := MarkRunning(g, "t-0", "run-2"); err != nil {
		t.Fatal(err)
	}
	if got := g.Tasks[0].SpawnedTs; got < before {
		t.Fatalf("a new attempt's elapsed runs from its own spawn, got SpawnedTs %d < %d", got, before)
	}
}

func TestIdleChildStillStalls(t *testing.T) {
	ctx, g, _ := seedQuietChild(t, "idle-child")
	stubChildCPU(t, func(int) (int64, bool) { return 5000, true })

	if task := tick(t, ctx, g); task.State != TaskState_Running {
		t.Fatalf("the first reading is only a baseline, got %s", task.State)
	}
	if task := tick(t, ctx, g); task.State != TaskState_Stalled {
		t.Fatalf("a child with flat CPU stalls, got %s", task.State)
	}
}

func TestNoCPUReadingLeavesTheMtimeRule(t *testing.T) {
	ctx, g, _ := seedQuietChild(t, "no-cpu-reading")
	stubChildCPU(t, func(int) (int64, bool) { return 0, false })

	if task := tick(t, ctx, g); task.State != TaskState_Stalled {
		t.Fatalf("with no CPU reading the transcript age decides, got %s", task.State)
	}
}

// An idle harness at its prompt still ticks: about 110ms in 20s on an idle claude (measured 2026-09-24). Only
// CPU above IdleCPUShare of a core is work; a lower total means a child in the tree exited, which is activity.
func TestIdleHarnessCPUTrickleIsNotWork(t *testing.T) {
	now := time.Now().UnixMilli()
	cases := []struct {
		name    string
		next    int64
		elapsed int64
		want    cpuVerdict
	}{
		{"idle claude's trickle", 5_110, 20_000, cpuIdle},
		{"a test run", 15_000, 20_000, cpuBusy},
		{"a child in the tree exited", 4_000, 20_000, cpuBusy},
		{"flat CPU in the same millisecond", 5_000, 0, cpuIdle},
	}
	noCPUThrottle(t)
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			task := waveobj.TaskNode{CPUSample: 5_000, CPUSampleTs: now - tc.elapsed}
			if got := sampleWorkerCPU(&task, workerReading{cpuTs: now, cpu: tc.next, cpuOK: true}); got != tc.want {
				t.Fatalf("sampleWorkerCPU = %v, want %v", got, tc.want)
			}
		})
	}
}

// an empty id makes the scope "", which the broker keeps every event under: a worker with no tab must not read
// another block's status as its own
func TestLatestAgentStatusIgnoresAnEmptyScope(t *testing.T) {
	const otherBlock = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"
	wps.Broker.Publish(blockcontroller.AgentStatusEvent(otherBlock, baseds.AgentState_Idle, "claude", time.Now().UnixMilli()))
	if st := LatestAgentStatus("9f8e7d6c-5b4a-4938-8271-605f4e3d2c1b", ""); st.State != "" {
		t.Fatalf("a block with no status of its own read %q from another block", st.State)
	}
}

// Run 28caa81f's t-4: its complete timed out, it ended its turn, and the lead heard nothing for 25 minutes,
// because its transcript was fresh and an idle claude's CPU read as work.
func TestWorkerThatEndedItsTurnWakesTheLead(t *testing.T) {
	ctx, g, f := seedChildWrittenAt(t, "turn-ended", time.Now().Add(-4*time.Minute))
	noCPUThrottle(t)
	stubTurnEnded(t, time.Now().Add(-4*time.Minute).UnixMilli())
	stubChildCPU(t, func(int) (int64, bool) { return 5_000, true })

	if task := tick(t, ctx, g); task.State != TaskState_Running {
		t.Fatalf("the first CPU reading is only a baseline, got %s", task.State)
	}
	if task := tick(t, ctx, g); task.State != TaskState_Stalled {
		t.Fatalf("a worker idle past TurnEndedGrace with flat CPU stalls, got %s", task.State)
	}
	if want := []string{taskTurnEndedWake("t-0")}; !reflect.DeepEqual(f.sends, want) {
		t.Fatalf("want wakes %q, got %q", want, f.sends)
	}
}

func TestWorkerJustAfterItsTurnIsLeftAlone(t *testing.T) {
	ctx, g, f := seedChildWrittenAt(t, "turn-just-ended", time.Now().Add(-30*time.Second))
	stubTurnEnded(t, time.Now().Add(-30*time.Second).UnixMilli())
	stubChildCPU(t, func(int) (int64, bool) { return 5_000, true })
	tick(t, ctx, g)
	if task := tick(t, ctx, g); task.State != TaskState_Running || len(f.sends) != 0 {
		t.Fatalf("inside TurnEndedGrace the worker is left alone, got %s and wakes %q", task.State, f.sends)
	}
}

// a turn can end on a background test run: Claude is idle, its process tree is not
func TestTurnEndedOnABackgroundTestIsNotStalled(t *testing.T) {
	ctx, g, f := seedChildWrittenAt(t, "turn-ended-busy", time.Now().Add(-4*time.Minute))
	stubTurnEnded(t, time.Now().Add(-4*time.Minute).UnixMilli())
	stubChildCPU(t, func(call int) (int64, bool) { return int64(call) * 60_000, true })
	tick(t, ctx, g)
	if task := tick(t, ctx, g); task.State != TaskState_Running || len(f.sends) != 0 {
		t.Fatalf("a busy process tree keeps the task running, got %s and wakes %q", task.State, f.sends)
	}
}

func askOnWorkerBlock(t *testing.T) string {
	t.Helper()
	oref := waveobj.MakeORef(waveobj.OType_Block, "worker-block").String()
	agentask.GlobalRegistry.Set(oref, agentask.PendingAsk{AskId: "a1", BlockId: "worker-block"})
	return oref
}

// RAD-dd31849e: a worker blocked on an ask is quiet by design. With no lead alive a stall is retried, which
// killed a worker that was only waiting for its answer.
func TestWorkerWaitingOnAnAskIsNotStalled(t *testing.T) {
	ctx, g, f := seedChildWrittenAt(t, "quiet-asking", time.Now().Add(-StallThreshold-time.Minute))
	f.state.Alive = false
	noCPUThrottle(t)
	stubChildCPU(t, func(int) (int64, bool) { return 0, false })
	oref := askOnWorkerBlock(t)
	run := mustLoadDag(t, ctx, g.OID).Tasks[0].RunID

	before := time.Now().UnixMilli()
	task := tick(t, ctx, g)
	if task.State != TaskState_Running || task.RunID != run || task.StallRetries != 0 {
		t.Fatalf("a worker waiting on an ask keeps its task running, got state=%s run=%q stallretries=%d", task.State, task.RunID, task.StallRetries)
	}
	if task.AskTs < before {
		t.Fatalf("a tick that finds a pending ask restarts the silence clock, got ts %d (before %d)", task.AskTs, before)
	}
	// the wait does not count: an answered worker gets a whole threshold from then on
	agentask.GlobalRegistry.Drop(oref)
	if task := tick(t, ctx, g); task.State != TaskState_Running || task.RunID != run {
		t.Fatalf("a worker just answered is not stalled, got state=%s run=%q", task.State, task.RunID)
	}
}

// a prose question ends the worker's turn, so it sits idle at its prompt past TurnEndedGrace until it is answered
func TestWorkerThatEndedItsTurnOnAQuestionIsNotStalled(t *testing.T) {
	ctx, g, f := seedChildWrittenAt(t, "turn-ended-asking", time.Now().Add(-4*time.Minute))
	noCPUThrottle(t)
	stubTurnEnded(t, time.Now().Add(-4*time.Minute).UnixMilli())
	stubChildCPU(t, func(int) (int64, bool) { return 5_000, true })
	oref := askOnWorkerBlock(t)

	tick(t, ctx, g)
	if task := tick(t, ctx, g); task.State != TaskState_Running || len(f.sends) != 0 {
		t.Fatalf("a worker idle on its own question is left alone, got %s and wakes %q", task.State, f.sends)
	}
	agentask.GlobalRegistry.Drop(oref)
	if task := tick(t, ctx, g); task.State != TaskState_Running || len(f.sends) != 0 {
		t.Fatalf("the grace restarts once the question is gone, got %s and wakes %q", task.State, f.sends)
	}
}

// deadRouteError is a provider refusing a turn the way a lapsed subscription does; busyRouteError is one that
// passes with time.
const (
	deadRouteError = "403: An active subscription is required to use this model."
	busyRouteError = "502 status code (no body)"
)

// writeFailedTurn makes the run's own transcript end on a provider error, last written at mtime.
func writeFailedTurn(t *testing.T, run *waveobj.Run, failure string, mtime time.Time) {
	t.Helper()
	path, runtime, _ := transcriptForRun(run)
	body := `{"type":"assistant","isApiErrorMessage":true,"message":{"content":[{"type":"text","text":"` + failure + `"}]}}` + "\n"
	if runtime == "pi" {
		body = `{"type":"session","version":3,"id":"s1","timestamp":"2026-09-24T14:03:55Z","cwd":"C:\\wt"}` + "\n" +
			`{"type":"message","id":"a1","parentId":null,"timestamp":"2026-09-24T14:03:58Z","message":{"role":"assistant","content":[],"provider":"dead","model":"m1","stopReason":"error","errorMessage":"` + failure + `"}}` + "\n"
	}
	if path == "" {
		path = filepath.Join(sessionsRootFor(runtime), agentobserve.SlugifyCwd(run.ProjectPath), run.SessionId+".jsonl")
		if runtime == "pi" {
			path = filepath.Join(sessionsRootFor(runtime), "--wt--", "2026-09-24T14-03-55-613Z_"+run.SessionId+".jsonl")
		}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, mtime, mtime); err != nil {
		t.Fatal(err)
	}
}

// firstChildRun is the stored run of the dag's first task.
func firstChildRun(t *testing.T, ctx context.Context, g *waveobj.TaskGroup) *waveobj.Run {
	t.Helper()
	stored, err := wstore.GetDag(ctx, g.OID)
	if err != nil {
		t.Fatal(err)
	}
	run, err := wstore.GetRun(ctx, g.ChannelId, stored.Tasks[0].RunID)
	if err != nil {
		t.Fatal(err)
	}
	return run
}

// a provider error that passes with time leaves the worker to the turn-ended path, which now names the error
func TestWorkerIdleAfterAFailedTurnWakesTheLeadWithTheError(t *testing.T) {
	lastWrite := time.Now().Add(-4 * time.Minute)
	ctx, g, f := seedChildWrittenAt(t, "turn-failed", lastWrite)
	writeFailedTurn(t, firstChildRun(t, ctx, g), busyRouteError, lastWrite)
	noCPUThrottle(t)
	stubTurnEnded(t, lastWrite.UnixMilli())
	stubChildCPU(t, func(int) (int64, bool) { return 5_000, true })

	tick(t, ctx, g)
	if task := tick(t, ctx, g); task.State != TaskState_Stalled {
		t.Fatalf("a worker idle past TurnEndedGrace with flat CPU stalls, got %s", task.State)
	}
	if want := []string{"wake: task t-0's worker is idle after its last turn failed: 502 status code (no body). wsh jarvis dag status t-0"}; !reflect.DeepEqual(f.sends, want) {
		t.Fatalf("want wakes %q, got %q", want, f.sends)
	}
}

// Run bf3a2fe3: a pi route whose subscription had lapsed refused every turn. The worker stalls on the first tick
// after its retries stop, with no CPU baseline or turn-end signal, and goes to the lead instead of a retry that the
// route would refuse too.
func TestWorkerOnARefusedRouteStallsAtOnceForTheLead(t *testing.T) {
	lastWrite := time.Now().Add(-RefusedQuiet - time.Second)
	ctx, g, f := seedChildWrittenAt(t, "turn-refused", lastWrite)
	if err := runroute.ClearRefused(); err != nil {
		t.Fatal(err)
	}
	writeFailedTurn(t, firstChildRun(t, ctx, g), deadRouteError, lastWrite)
	if task := tick(t, ctx, g); task.State != TaskState_Stalled {
		t.Fatalf("a refused worker stalls on the first tick, got %s", task.State)
	}
	// the route it was launched on (pi's own default) and the model that default resolved to
	var marked []string
	for _, r := range runroute.RefusedRoutes(time.Now().UnixMilli()) {
		marked = append(marked, r.Runtime+" "+r.Model+": "+r.Text)
	}
	if want := []string{"pi : " + deadRouteError, "pi dead/m1: " + deadRouteError}; !reflect.DeepEqual(marked, want) {
		t.Fatalf("refused routes = %q, want %q", marked, want)
	}
	if want := []string{"wake: task t-0's worker is idle after its last turn failed: 403: An active subscription is required to use this model. wsh jarvis dag status t-0"}; !reflect.DeepEqual(f.sends, want) {
		t.Fatalf("want wakes %q, got %q", want, f.sends)
	}
}

// pi is still retrying inside RefusedQuiet, and a refusal it has not settled on is not the end of the worker
func TestWorkerStillRetryingARefusalIsLeftAlone(t *testing.T) {
	lastWrite := time.Now().Add(-10 * time.Second)
	ctx, g, f := seedChildWrittenAt(t, "turn-refused-fresh", lastWrite)
	writeFailedTurn(t, firstChildRun(t, ctx, g), deadRouteError, lastWrite)
	if task := tick(t, ctx, g); task.State != TaskState_Running || len(f.sends) != 0 {
		t.Fatalf("a refusal still inside RefusedQuiet: want running and no wake, got %s, %q", task.State, f.sends)
	}
}

// the refusal read waits for an idle worker: one whose CPU is moving is working, whatever its last message says
func TestBusyWorkerIsNotReadForARefusal(t *testing.T) {
	lastWrite := time.Now().Add(-2 * time.Minute)
	ctx, g, f := seedChildWrittenAt(t, "busy-refused", lastWrite)
	noCPUThrottle(t)
	stubChildCPU(t, func(call int) (int64, bool) { return int64(call) * 5000, true })
	writeFailedTurn(t, firstChildRun(t, ctx, g), deadRouteError, lastWrite)
	for i := 0; i < 2; i++ {
		if task := tick(t, ctx, g); task.State != TaskState_Running || len(f.sends) != 0 {
			t.Fatalf("tick %d: a busy worker stays running, got %s, %q", i+1, task.State, f.sends)
		}
	}
}

// stallQuietChild stalls a quiet pi child under a live lead and returns its fake lead, which has the stall's wake.
func stallQuietChild(t *testing.T, name string) (context.Context, *waveobj.TaskGroup, *fakeLead) {
	t.Helper()
	ctx, g, f := seedChildWrittenAt(t, name, time.Now().Add(-StallThreshold-time.Minute))
	noCPUThrottle(t)
	stubChildCPU(t, func(int) (int64, bool) { return 0, false })
	if task := tick(t, ctx, g); task.State != TaskState_Stalled || len(wakeLines(f)) != 1 {
		t.Fatalf("a quiet child stalls and wakes the lead once, got %s and wakes %q", task.State, f.sends)
	}
	return ctx, g, f
}

// wakeLines leaves out what the fake lead saw typed into a worker.
func wakeLines(f *fakeLead) []string {
	var out []string
	for _, s := range f.sends {
		if strings.HasPrefix(s, "wake:") {
			out = append(out, s)
		}
	}
	return out
}

// tellAndWrite is the lead's `dag tell` reaching the worker, which writes its transcript as it resumes.
func tellAndWrite(t *testing.T, ctx context.Context, g *waveobj.TaskGroup, written time.Time) {
	t.Helper()
	prev := runBlockORefs
	runBlockORefs = func(context.Context, *waveobj.Run) []string {
		return []string{waveobj.MakeORef(waveobj.OType_Block, wakeLeadBlock).String()}
	}
	t.Cleanup(func() { runBlockORefs = prev })
	if err := TellTask(ctx, g.OID, "t-0", "the fixture moved to testdata/"); err != nil {
		t.Fatal(err)
	}
	writePiSession(t, sessionsRootFor("pi"), liveSession, written)
}

// t-9 and t-15 read "stalled · running a command" after the lead's tell revived them
func TestStalledTaskRunsAgainWhenItsWorkerWritesAfterATell(t *testing.T) {
	ctx, g, f := stallQuietChild(t, "revived-by-tell")
	tellAndWrite(t, ctx, g, time.Now())
	if task := tick(t, ctx, g); task.State != TaskState_Running {
		t.Fatalf("a stalled worker that writes after a tell is running, got %s", task.State)
	}
	if got := wakeLines(f); len(got) != 1 {
		t.Fatalf("a revival wakes nobody, got wakes %q", got)
	}
}

// the stall wake fires on running -> stalled, so a revived worker that never left stalled could not wake the lead again
func TestRevivedTaskThatGoesQuietAgainStallsAndWakesTheLeadAgain(t *testing.T) {
	ctx, g, f := stallQuietChild(t, "revived-then-quiet")
	written := time.Now().Add(-StallThreshold + time.Minute)
	tellAndWrite(t, ctx, g, written)
	if task := tick(t, ctx, g); task.State != TaskState_Running {
		t.Fatalf("a stalled worker that writes after a tell is running, got %s", task.State)
	}
	// the worker goes quiet past StallThreshold from its resumed write
	quiet := written.Add(-2 * time.Minute)
	writePiSession(t, sessionsRootFor("pi"), liveSession, quiet)
	if err := wstore.UpdateDag(ctx, g.OID, func(cur *waveobj.TaskGroup) error {
		cur.Tasks[0].LastActivity = quiet.UnixMilli()
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	// the lead took the first wake and is back at its prompt
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Working))
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Idle))
	if task := tick(t, ctx, g); task.State != TaskState_Stalled {
		t.Fatalf("a revived worker quiet past StallThreshold stalls again, got %s", task.State)
	}
	if got := wakeLines(f); len(got) != 2 {
		t.Fatalf("the second stall wakes the lead again, got wakes %q", got)
	}
}

// a write cannot bring back a worker whose controller is gone: nothing runs it
func TestStalledTaskWhoseControllerIsGoneStaysStalled(t *testing.T) {
	ctx, g, f := stallQuietChild(t, "revived-controller-gone")
	t.Cleanup(SetWorkerGoneForTest(func(context.Context, *waveobj.Run) bool { return true }))
	tellAndWrite(t, ctx, g, time.Now())
	if task := tick(t, ctx, g); task.State != TaskState_Stalled {
		t.Fatalf("a worker whose controller is gone stays stalled, got %s", task.State)
	}
	if got := wakeLines(f); len(got) != 1 {
		t.Fatalf("no second wake for a task that never ran again, got %q", got)
	}
}

// stubOwnedJob scripts whether the worker's tab has a running owned job, read through *running on every call.
func stubOwnedJob(t *testing.T, running *bool) {
	t.Helper()
	prev := workerOwnedJob
	workerOwnedJob = func(context.Context, *waveobj.Run) bool { return *running }
	t.Cleanup(func() { workerOwnedJob = prev })
}

// a worker waiting on its own background command is idle at its prompt and silent by design until the end line
// comes; once the job is gone its clocks run from the last tick that saw it, so the end line has time to land
func TestWorkerWaitingOnItsOwnedJobIsNotStalled(t *testing.T) {
	cases := []struct {
		name      string
		lastWrite time.Duration
		turnEnded bool
		clock     time.Duration // the clock that stalls this worker once nothing holds it
	}{
		{"turn ended past the grace", 4 * time.Minute, true, TurnEndedGrace},
		{"silent past the stall threshold", StallThreshold + time.Minute, false, StallThreshold},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, g, f := seedChildWrittenAt(t, "owned-job-"+strings.ReplaceAll(tc.name, " ", "-"), time.Now().Add(-tc.lastWrite))
			noCPUThrottle(t)
			if tc.turnEnded {
				stubTurnEnded(t, time.Now().Add(-tc.lastWrite).UnixMilli())
			}
			stubChildCPU(t, func(int) (int64, bool) { return 5_000, true })
			running := true
			stubOwnedJob(t, &running)

			for i := range 2 {
				before := time.Now().UnixMilli()
				task := tick(t, ctx, g)
				if task.State != TaskState_Running || len(wakeLines(f)) != 0 {
					t.Fatalf("tick %d: a worker with a running owned job stays running, got %s and wakes %q", i+1, task.State, f.sends)
				}
				if task.AskTs < before {
					t.Fatalf("tick %d: a tick that finds a running owned job restarts the silence clock, got ts %d (before %d)", i+1, task.AskTs, before)
				}
			}
			running = false
			if task := tick(t, ctx, g); task.State != TaskState_Running || len(wakeLines(f)) != 0 {
				t.Fatalf("a job that just ended leaves the worker its end line to react to, got %s and wakes %q", task.State, f.sends)
			}
			if err := wstore.UpdateDag(ctx, g.OID, func(cur *waveobj.TaskGroup) error {
				cur.Tasks[0].AskTs -= (tc.clock + time.Second).Milliseconds()
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			if task := tick(t, ctx, g); task.State != TaskState_Stalled {
				t.Fatalf("with its owned job gone and the clock run out the worker stalls as any other, got %s", task.State)
			}
		})
	}
}

// a worker the lead's stall left idle at its prompt, waiting on its owned job, is not lost: it is working through the job
func TestStalledTaskWithARunningOwnedJobRunsAgain(t *testing.T) {
	ctx, g, f := stallQuietChild(t, "owned-job-revived")
	stubTurnEnded(t, time.Now().Add(-4*time.Minute).UnixMilli())
	running := true
	stubOwnedJob(t, &running)
	if task := tick(t, ctx, g); task.State != TaskState_Running {
		t.Fatalf("a stalled worker with a running owned job runs again, got %s", task.State)
	}
	if got := wakeLines(f); len(got) != 1 {
		t.Fatalf("a revival wakes nobody, got wakes %q", got)
	}
}

// a gone controller and a refused route are not waits on a job: nothing will read the job's end line
func TestOwnedJobDoesNotHoldALostWorker(t *testing.T) {
	t.Run("controller gone", func(t *testing.T) {
		ctx, g, _ := seedChildWrittenAt(t, "owned-job-gone", time.Now().Add(-time.Minute))
		running := true
		stubOwnedJob(t, &running)
		t.Cleanup(SetWorkerGoneForTest(func(context.Context, *waveobj.Run) bool { return true }))
		for i := range 2 {
			if task := tick(t, ctx, g); task.State != TaskState_Stalled {
				t.Fatalf("tick %d: a worker whose controller is gone stalls, got %s", i+1, task.State)
			}
		}
	})
	t.Run("route refused", func(t *testing.T) {
		lastWrite := time.Now().Add(-RefusedQuiet - time.Second)
		ctx, g, _ := seedChildWrittenAt(t, "owned-job-refused", lastWrite)
		if err := runroute.ClearRefused(); err != nil {
			t.Fatal(err)
		}
		writeFailedTurn(t, firstChildRun(t, ctx, g), deadRouteError, lastWrite)
		running := true
		stubOwnedJob(t, &running)
		for i := range 2 {
			if task := tick(t, ctx, g); task.State != TaskState_Stalled {
				t.Fatalf("tick %d: a refused worker stalls, got %s", i+1, task.State)
			}
		}
	})
}

// reviewerLost and the stage session's lost check read an idle session as one that ended without its verdict; one that
// waits on its owned job, or whose job ended too recently for its end line to have landed, has not
func TestSessionIdlePastGraceOnItsOwnedJobIsNotIdle(t *testing.T) {
	past, within := TurnEndedGrace+time.Minute, TurnEndedGrace-time.Minute
	cases := []struct {
		name      string
		turnEnded time.Duration
		running   bool
		jobEnded  time.Duration // 0: no ended owned job
		want      bool
	}{
		{"no owned jobs", past, false, 0, true},
		{"owned job running", past, true, 0, false},
		{"owned job ended within the grace", past, false, within, false},
		{"owned job ended past the grace", past, false, past + time.Minute, true},
		{"turn ended within the grace", within, false, past, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			now := time.Now()
			stubTurnEnded(t, now.Add(-tc.turnEnded).UnixMilli())
			stubOwnedJob(t, &tc.running)
			var jobEnded int64
			if tc.jobEnded > 0 {
				jobEnded = now.Add(-tc.jobEnded).UnixMilli()
			}
			prev := workerOwnedJobEndedAt
			workerOwnedJobEndedAt = func(context.Context, *waveobj.Run) int64 { return jobEnded }
			t.Cleanup(func() { workerOwnedJobEndedAt = prev })
			if got := idlePastGrace(context.Background(), &waveobj.Run{ID: "r"}, now.UnixMilli()); got != tc.want {
				t.Fatalf("idlePastGrace = %v, want %v", got, tc.want)
			}
		})
	}
}

// a killed pi leaves its terminal's shell at its prompt, where typed text would run as a command
func TestBlockRunsProgram(t *testing.T) {
	shell, program := "sh", "sleep 30\n"
	if runtime.GOOS == "windows" {
		shell, program = "cmd.exe", "ping -n 30 127.0.0.1\r\n"
	}
	cmd := exec.Command(shell)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	root, err := process.NewProcess(int32(cmd.Process.Pid))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		for _, p := range processTree(root) {
			p.Kill()
		}
		cmd.Wait()
	})
	prev := blockShellPid
	t.Cleanup(func() { blockShellPid = prev })
	blockShellPid = func(string) int { return cmd.Process.Pid }

	if BlockRunsProgram("b1") {
		t.Fatal("a shell at its prompt runs no program")
	}
	if _, err := io.WriteString(stdin, program); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(10 * time.Second); !BlockRunsProgram("b1"); time.Sleep(50 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the program the shell runs was never seen")
		}
	}
	direct := exec.Command("sleep", "30")
	if runtime.GOOS == "windows" {
		direct = exec.Command("ping", "-n", "30", "127.0.0.1")
	}
	if err := direct.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		direct.Process.Kill()
		direct.Wait()
	})
	blockShellPid = func(string) int { return direct.Process.Pid }
	if !BlockRunsProgram("b1") {
		t.Fatal("a program that is the block's root process was not seen")
	}
	blockShellPid = func(string) int { return 0 }
	if BlockRunsProgram("b1") {
		t.Fatal("a block with no local shell runs no program")
	}
}

// A dag run whose lead is gone, with no worker live and nothing for the engine to do, is relaunched while an
// automatic relaunch is left and failed once none is. Anything that could still move it leaves it running.
func TestRunWithItsLeadAndWorkersGone(t *testing.T) {
	cases := []struct {
		name        string
		human       bool // Approvals are not autonomous
		leadAlive   bool
		task        string
		workerAlive bool
		relaunches  int   // automatic relaunches already spent
		relaunchErr error // what each relaunch returns; with one, the run is checked again after it
		wantFailed  bool
		wantCalls   int
		noLeadTab   bool // the run names no lead tab: never launched, or cleared by a failed relaunch
		hadLead     bool // the store holds the dead lead's row while the waker knows nothing, as after a restart
		leadSession bool // the run records a lead session but no lead row, as after pruning or a failed human relaunch
	}{
		{"relaunches spent", false, false, TaskState_Stalled, false, MaxAutoRelaunches, nil, true, 0, false, false, false},
		{"a relaunch left", false, false, TaskState_Stalled, false, 0, nil, false, 1, false, false, false},
		{"the last relaunch failed", false, false, TaskState_Stalled, false, 0, errors.New("no route"), true, 1, false, false, false},
		{"lead idle at its prompt", false, true, TaskState_Failed, false, MaxAutoRelaunches, nil, false, 0, false, false, false},
		{"a worker live", false, false, TaskState_Running, true, MaxAutoRelaunches, nil, false, 0, false, false, false},
		{"a review in flight", false, false, TaskState_Reviewing, false, MaxAutoRelaunches, nil, false, 0, false, false, false},
		{"a task to dispatch", false, false, TaskState_Pending, false, MaxAutoRelaunches, nil, false, 0, false, false, false},
		{"human-driven", true, false, TaskState_Failed, false, MaxAutoRelaunches, nil, false, 0, false, false, false},
		{"lead tab cleared before a restart", false, false, TaskState_Stalled, false, 0, errors.New("no route"), true, 1, true, true, false},
		{"lead not launched yet", false, false, TaskState_Stalled, false, 0, nil, false, 0, true, false, false},
		{"lead session recorded, no lead rows, before a restart", false, false, TaskState_Stalled, false, 0, errors.New("no route"), true, 1, true, false, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f, ctx, dag := seedGoneLeadRun(t, !tc.human, tc.task, tc.workerAlive)
			f.state.Alive = tc.leadAlive
			calls := stubRelaunch(t, func() error {
				if tc.relaunchErr != nil {
					dropLeadTab(t, f, ctx, dag)
				}
				return tc.relaunchErr
			})
			wakes.runLocked(dag.ChannelId, dag.RunID).autoRelaunches = tc.relaunches
			if tc.noLeadTab {
				dropLeadTab(t, f, ctx, dag)
			}
			if tc.hadLead {
				if _, err := wstore.AppendRunEvent(ctx, dag.ChannelId, dag.RunID, waveobj.RunEventKindLeadWakeFailed, nil, map[string]any{"reason": leadNotRunningNote}); err != nil {
					t.Fatal(err)
				}
			}
			if tc.leadSession {
				if err := wstore.UpdateRun(ctx, dag.ChannelId, dag.RunID, func(r *waveobj.Run) error {
					r.LeadSessionIds = []string{"lead-1"}
					return nil
				}); err != nil {
					t.Fatal(err)
				}
			}

			failRunIfLeadGone(ctx, dag.OID)
			waitStages(t)
			if tc.relaunchErr != nil {
				failRunIfLeadGone(ctx, dag.OID)
				waitStages(t)
			}

			got, err := wstore.GetRun(ctx, dag.ChannelId, dag.RunID)
			if err != nil {
				t.Fatal(err)
			}
			failed := got.Status == jarvis.RunStatus_Blocked && jarvis.RunningPhaseIndex(*got) < 0
			if failed != tc.wantFailed {
				t.Fatalf("want failed %v, got status %q phases %+v", tc.wantFailed, got.Status, got.Phases)
			}
			exited := 0
			for _, r := range f.rows {
				if r["eventkind"] == waveobj.RunEventKindLeadExited && r["reason"] == leadGoneNote {
					exited++
				}
			}
			if want := map[bool]int{true: 1, false: 0}[tc.wantFailed]; exited != want {
				t.Fatalf("want %d lead-exited rows with the reason, got %+v", want, f.rows)
			}
			if *calls != tc.wantCalls {
				t.Fatalf("want %d relaunches, got %d", tc.wantCalls, *calls)
			}
			if tc.human && len(f.rows) != 0 {
				t.Fatalf("a human-driven run's dead lead is left to the human, got rows %+v", f.rows)
			}
		})
	}
}

// an action between stopping a stalled worker and starting the next leaves nothing running for a moment
func TestLeadGoneWaitsForAnActionOnATask(t *testing.T) {
	_, ctx, dag := seedGoneLeadRun(t, true, TaskState_Stalled, false)
	wakes.runLocked(dag.ChannelId, dag.RunID).autoRelaunches = MaxAutoRelaunches
	taskActions.Lock(dag.OID)
	failRunIfLeadGone(ctx, dag.OID)
	taskActions.Unlock(dag.OID)
	run, err := wstore.GetRun(ctx, dag.ChannelId, dag.RunID)
	if err != nil {
		t.Fatal(err)
	}
	if jarvis.RunningPhaseIndex(*run) < 0 {
		t.Fatalf("the run failed while an action held its task, status %s", run.Status)
	}
}

// the tick can wait minutes on the dag lock after its reading, and a worker prompted meanwhile is working
func TestAWorkerIsJudgedAsOfItsReading(t *testing.T) {
	read := time.Now().Add(-2 * TurnEndedGrace).UnixMilli()
	reading := workerReading{runID: "r", readTs: read, live: true, tracked: true, activity: read, cpuTs: read, turnEndedAt: read - 1000}
	g := &waveobj.TaskGroup{Tasks: []waveobj.TaskNode{{ID: "t-0", RunID: "r", State: TaskState_Running}}}
	var afterCommit []func()
	observeWorkers(context.Background(), g, nil, map[string]workerReading{"t-0": reading}, &afterCommit)
	if g.Tasks[0].State != TaskState_Running {
		t.Fatalf("a worker read a second after its turn ended is %s, want running", g.Tasks[0].State)
	}
}

// a human's relaunch after a failed automatic one gives the run back the automatic relaunches it has left
func TestLeadGoneAfterAHumanRelaunchIsRelaunchedAgain(t *testing.T) {
	f, ctx, dag := seedGoneLeadRun(t, true, TaskState_Stalled, false)
	first := true
	calls := stubRelaunch(t, func() error {
		if first {
			first = false
			dropLeadTab(t, f, ctx, dag)
			return errors.New("no route")
		}
		return nil
	})
	oldHook := LaunchLeadHook
	LaunchLeadHook = func(ctx context.Context, channelId, runId, _ string) error {
		// the human's lead comes up, then dies too
		f.state = leadState{BlockId: wakeLeadBlock, TabId: wakeLeadTab}
		return setLeadTab(ctx, channelId, runId)
	}
	restoreAfterStages(t, func() { LaunchLeadHook = oldHook })

	failRunIfLeadGone(ctx, dag.OID)
	waitStages(t)
	if err := RelaunchLead(ctx, dag.ChannelId, dag.RunID); err != nil {
		t.Fatal(err)
	}
	failRunIfLeadGone(ctx, dag.OID)
	waitStages(t)

	got, err := wstore.GetRun(ctx, dag.ChannelId, dag.RunID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != jarvis.RunStatus_Executing || jarvis.RunningPhaseIndex(*got) < 0 {
		t.Fatalf("the run keeps going, got status %q phases %+v", got.Status, got.Phases)
	}
	if *calls != 2 {
		t.Fatalf("want the dead lead relaunched again automatically, got %d relaunches", *calls)
	}
}

// seedGoneLeadRun is seedDeadLeadRun with its lead's tab on the running phase, its one task in state, and the
// task's worker live or not.
func seedGoneLeadRun(t *testing.T, autonomous bool, state string, workerAlive bool) (*fakeLead, context.Context, *waveobj.TaskGroup) {
	t.Helper()
	f, ctx, dag := seedDeadLeadRun(t, autonomous)
	if err := setLeadTab(ctx, dag.ChannelId, dag.RunID); err != nil {
		t.Fatal(err)
	}
	if err := wstore.UpdateDag(ctx, dag.OID, func(g *waveobj.TaskGroup) error {
		g.Tasks[0].State = state
		if state != TaskState_Pending {
			g.Tasks[0].RunID = "child-run"
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	prevBlock, prevStatus := workerBlockFn, blockShellStatus
	workerBlockFn = func(context.Context, *waveobj.Run) (string, bool) { return "worker-block", workerAlive }
	blockShellStatus = func(string) string { return "" }
	t.Cleanup(func() { workerBlockFn, blockShellStatus = prevBlock, prevStatus })
	return f, ctx, dag
}

func setLeadTab(ctx context.Context, channelId, runId string) error {
	return wstore.UpdateRun(ctx, channelId, runId, func(r *waveobj.Run) error {
		r.Phases[jarvis.RunningPhaseIndex(*r)].WorkerOrefs = []string{"tab:" + wakeLeadTab}
		return nil
	})
}

// dropLeadTab is a relaunch that fails after clearLeadTab: the run names no lead tab, so the lead reads as never
// launched.
func dropLeadTab(t *testing.T, f *fakeLead, ctx context.Context, dag *waveobj.TaskGroup) {
	t.Helper()
	if err := wstore.UpdateRun(ctx, dag.ChannelId, dag.RunID, func(r *waveobj.Run) error {
		r.Phases[jarvis.RunningPhaseIndex(*r)].WorkerOrefs = nil
		return nil
	}); err != nil {
		t.Error(err)
	}
	f.state = leadState{NoLead: true}
}
