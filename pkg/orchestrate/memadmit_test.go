// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/runroute"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// gateWait bounds a call that must not wait at the gate: past it, the call is taken to be held.
const gateWait = 2 * time.Minute

// cleanBook releases what earlier tests bound and fails unless the book is then empty.
func cleanBook(t *testing.T) {
	t.Helper()
	releaseBoundClaims()
	if n := memgate.LiveClaimsForTest(); n != 0 {
		t.Fatalf("the gate's book holds %d claims before the test", n)
	}
}

// refuseAllMemory makes the gate refuse every tree: nothing free, and a claim in the book so the one-tree-always-
// starts rule does not apply. It returns that claim; releasing it empties the book.
func refuseAllMemory(t *testing.T) *memgate.Claim {
	t.Helper()
	cleanBook(t)
	blocker, ok := memgate.TryAdmit(memgate.Request{Tag: memgate.Tag{Role: "test"}})
	if !ok {
		t.Fatal("an empty book must admit")
	}
	restore := memgate.SetFreeForTest(func() (uint64, error) { return 0, nil })
	t.Cleanup(func() {
		restore()
		blocker.Release()
	})
	return blocker
}

// collectMemoryEvents writes gate events to the run log for the test.
func collectMemoryEvents(t *testing.T) {
	t.Helper()
	memgate.SetEventSink(RecordMemoryEvent)
	t.Cleanup(func() { memgate.SetEventSink(nil) })
}

// seedReadyDag stores a dag of n independent ready tasks that may all run at once.
func seedReadyDag(t *testing.T, n int) (context.Context, *waveobj.TaskGroup, string, string) {
	t.Helper()
	ctx := context.Background()
	ch, err := wstore.CreateChannel(ctx, "memgate-"+t.Name(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	owner := jarvis.NewRun("owner", "ws-1", ch.ProjectPath, nil, jarvis.RunMode_Orchestrator, jarvis.DefaultOrchestratorPlaybook(), 1)
	if err := wstore.AppendRun(ctx, ch.OID, owner); err != nil {
		t.Fatal(err)
	}
	var tasks []waveobj.TaskNode
	for i := range n {
		tasks = append(tasks, waveobj.TaskNode{ID: fmt.Sprintf("t-%d", i), Label: "task"})
	}
	g, err := NewTaskGroup(owner.ID, ch.OID, "g", n, false, tasks, 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := wstore.AppendDag(ctx, &g); err != nil {
		t.Fatal(err)
	}
	return ctx, &g, ch.OID, owner.ID
}

// heldTaskIDs are the tasks with a memory-held event on the run, once n have arrived (or the wait ran out).
func heldTaskIDs(t *testing.T, channelID, runID string, n int) map[string]bool {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		held := map[string]bool{}
		for _, ev := range lifecycleEvents(t, channelID, runID) {
			if ev.Kind == waveobj.RunEventKindMemoryHeld {
				held[eventDetail(t, []waveobj.RunEvent{ev}, ev.Kind)["taskid"].(string)] = true
			}
		}
		if len(held) >= n || time.Now().After(deadline) {
			return held
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// ownerRun is the dag owner's run, which keys a worker's request to its project.
func ownerRun(t *testing.T, ctx context.Context, channelID, runID string) *waveobj.Run {
	t.Helper()
	owner, err := wstore.GetRun(ctx, channelID, runID)
	if err != nil {
		t.Fatal(err)
	}
	return owner
}

func TestClaimWorkersStopsAtMemory(t *testing.T) {
	allowWorkerHarnessForTest(t)
	cleanBook(t)
	collectMemoryEvents(t)
	ctx, g, channelID, runID := seedReadyDag(t, 3)
	// the first worker starts on an empty book; its starting estimate leaves less than another for the next
	need := memgate.Estimate(workerRequest(g, ownerRun(t, ctx, channelID, runID), "t-0").Key)
	defer memgate.SetFreeForTest(func() (uint64, error) { return need + need/2, nil })()
	spawns := 0
	old := spawnWorker
	spawnWorker = func(context.Context, runroute.Capability, string, string, string, string, jarvis.RunWorkerOptions) (string, error) {
		spawns++
		return "tab:worker", nil
	}
	restoreAfterStages(t, func() { spawnWorker = old })

	if err := ScheduleOnce(ctx, g); err != nil {
		t.Fatal(err)
	}
	if spawns != 1 {
		t.Fatalf("memory for one worker started %d", spawns)
	}
	for i, want := range []string{TaskState_Running, TaskState_Pending, TaskState_Pending} {
		if g.Tasks[i].State != want {
			t.Fatalf("task %s is %s, want %s", g.Tasks[i].ID, g.Tasks[i].State, want)
		}
	}
	held := heldTaskIDs(t, channelID, runID, 2)
	if len(held) != 2 || !held["t-1"] || !held["t-2"] {
		t.Fatalf("held events for %v, want t-1 and t-2", held)
	}
}

// a tick that fails part-way releases every claim it took and did not bind, and leaves a started worker's
func TestUnboundClaimsReleasedAfterTick(t *testing.T) {
	allowWorkerHarnessForTest(t)
	cleanBook(t)
	ctx, g, _, _ := seedTwoTaskDispatchDag(t, "memgate-unbound")
	worker, _ := newWorkerTabWithBlock(t)
	orefs := []string{worker, "tab:worker-unrecorded"}
	oldSpawn, oldAppend, oldStop := spawnWorker, appendChildRun, stopSpawnedWorker
	spawnWorker = func(context.Context, runroute.Capability, string, string, string, string, jarvis.RunWorkerOptions) (string, error) {
		oref := orefs[0]
		orefs = orefs[1:]
		return oref, nil
	}
	appends := 0
	appendChildRun = func(ctx context.Context, channelID string, run waveobj.Run) error {
		appends++
		if appends == 2 {
			return errors.New("child run persist failed")
		}
		return oldAppend(ctx, channelID, run)
	}
	stopSpawnedWorker = func(context.Context, string) error { return nil }
	restoreAfterStages(t, func() { spawnWorker, appendChildRun, stopSpawnedWorker = oldSpawn, oldAppend, oldStop })

	if err := Schedule(ctx, g.OID); err == nil {
		t.Fatal("want the persist failure returned")
	}
	if n := memgate.LiveClaimsForTest(); n != 1 {
		t.Fatalf("after the failed tick the book holds %d claims, want only the started worker's bound one", n)
	}
	releaseBoundClaims()
	if n := memgate.LiveClaimsForTest(); n != 0 {
		t.Fatalf("the book holds %d unbound claims after the tick", n)
	}
}

func TestSpawnFailureReleasesClaim(t *testing.T) {
	allowWorkerHarnessForTest(t)
	cleanBook(t)
	ctx, g, _, _ := seedDispatchDag(t, "memgate-spawn-fails")
	claimsAtSpawn := -1
	old := spawnWorker
	spawnWorker = func(context.Context, runroute.Capability, string, string, string, string, jarvis.RunWorkerOptions) (string, error) {
		claimsAtSpawn = memgate.LiveClaimsForTest()
		return "", errors.New("no worker slot available")
	}
	restoreAfterStages(t, func() { spawnWorker = old })

	if err := ScheduleOnce(ctx, g); err != nil {
		t.Fatal(err)
	}
	if claimsAtSpawn != 1 {
		t.Fatalf("the spawn saw %d claims, want its own", claimsAtSpawn)
	}
	if n := memgate.LiveClaimsForTest(); n != 0 {
		t.Fatalf("a failed spawn left %d claims in the book", n)
	}
}

// a reviewer is progress: a lane's land waits on it, so memory may delay it (it counts) but never hold it
func TestIdleFinishedWorkerNeverBlocksItsReviewer(t *testing.T) {
	ctx, dag, worker := seedReviewDag(t)
	stubReviewTree(t, worker.EndCommit)
	calls := captureSpawns(t)
	_, blockID := newWorkerTabWithBlock(t)
	refuseAllMemory(t)
	// the worker's claim counts its estimate against free memory, which is already nothing
	bindToBlock(memgate.Admit(workerRequest(dag, &worker, "t-0")), blockID, nil)

	schedule(t, ctx, dag.OID)
	if task := firstTask(t, ctx, dag.OID); len(*calls) != 1 || task.ReviewRunID == "" {
		t.Fatalf("a worker's claim held its reviewer: %d spawns, reviewer %q", len(*calls), task.ReviewRunID)
	}
}

func TestStartingPlanCommandHoldsAWorker(t *testing.T) {
	allowWorkerHarnessForTest(t)
	cleanBook(t)
	ctx, g, channelID, runID := seedReadyDag(t, 1)
	owner := ownerRun(t, ctx, channelID, runID)
	verify := memgate.Key{Project: MemProjectKey(owner.ProjectPath), Role: PlanCmd_Verify}
	defer memgate.SetFreeForTest(func() (uint64, error) { return memgate.Estimate(verify) + 1<<30, nil })()
	cmd := admitPlanCommand(withRunCmdOwner(ctx, runID, PlanCmd_Verify, ""), owner.ProjectPath)
	if cmd == nil {
		t.Fatal("a Verify with a run owner takes a claim")
	}

	next, claims := claimWorkers(g, owner, []string{"t-0"})
	if len(next) != 0 {
		t.Fatalf("a starting Verify's estimate left room for a worker: %v", next)
	}
	cmd.Release()
	next, claims = claimWorkers(g, owner, []string{"t-0"})
	if len(next) != 1 {
		t.Fatalf("with the Verify's claim released the worker was not admitted: %v", next)
	}
	claims["t-0"].Release()
}

func TestWorkerRequestKeysItsProject(t *testing.T) {
	owner := &waveobj.Run{ProjectPath: t.TempDir()}
	g := &waveobj.TaskGroup{RunID: "run-" + uuid.NewString()}
	want := memgate.Key{Project: MemProjectKey(owner.ProjectPath), Role: memgate.RoleWorker}
	if got := workerRequest(g, owner, "t-0").Key; got != want {
		t.Fatalf("worker key = %+v, want %+v", got, want)
	}
}

// a detached tree's Setup runs before its command's claim is taken, so it takes none of its own
func TestDetachedTreeSetupTakesNoClaim(t *testing.T) {
	ctx := withRunCmdOwner(context.Background(), "run-"+uuid.NewString(), PlanCmd_Check, "")
	cleanBook(t)
	check := admitPlanCommand(ctx, t.TempDir())
	if check == nil {
		t.Fatal("precondition: a Check takes a claim")
	}
	check.Release()
	setupCtx := detachedSetupCtx(ctx)
	if claim := admitPlanCommand(setupCtx, t.TempDir()); claim != nil {
		t.Fatalf("a detached tree's Setup took a claim: %+v", claim)
	}
	if owner, _ := jobobject.OwnerFrom(setupCtx); owner.Cmd != PlanCmd_Setup {
		t.Fatalf("Setup's owner command = %q, want %q", owner.Cmd, PlanCmd_Setup)
	}
}

// a finished worker idles alive at its prompt until its lane lands, which waits on the review: its claim must leave
// the book once its run is done, so it no longer counts against the reviewer its lane waits on
func TestFinishedWorkerClaimDoesNotHoldItsReviewer(t *testing.T) {
	cleanBook(t)
	ctx, dag, worker := seedReviewDag(t)
	stubReviewTree(t, worker.EndCommit)
	calls := captureSpawns(t)
	tab, blockID := newWorkerTabWithBlock(t)
	if err := wstore.UpdateRun(ctx, dag.ChannelId, worker.ID, func(r *waveobj.Run) error {
		r.Phases[0].WorkerOrefs = []string{tab}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	claim, ok := memgate.TryAdmit(workerRequest(dag, &worker, "t-0"))
	if !ok {
		t.Fatal("an empty book must admit the worker")
	}
	bindToBlock(claim, blockID, nil)

	done, err := wstore.GetRun(ctx, dag.ChannelId, worker.ID)
	if err != nil {
		t.Fatal(err)
	}
	ReleaseRunClaims(ctx, done)
	if n := memgate.LiveClaimsForTest(); n != 0 {
		t.Fatalf("a done worker's claim stayed in the book: %d claims", n)
	}
	schedule(t, ctx, dag.OID)
	if task := firstTask(t, ctx, dag.OID); len(*calls) != 1 || task.ReviewRunID == "" {
		t.Fatalf("a done worker's reviewer did not start: %d spawns, reviewer %q", len(*calls), task.ReviewRunID)
	}
}

func TestWorkerCacheExpiry(t *testing.T) {
	root := t.TempDir()
	stubSessionsRoot(t, root)
	worktree := filepath.Join(t.TempDir(), "wt-t-0")
	wrote := time.Now().Add(-time.Minute).Truncate(time.Millisecond)
	writeClaudeSession(t, root, worktree, liveSession, wrote)

	run := &waveobj.Run{Runtime: "claude", ProjectPath: worktree, SessionId: liveSession}
	got, ok := workerCacheExpiry(run)
	if want := wrote.Add(5 * time.Minute); !ok || !got.Equal(want) {
		t.Fatalf("expiry = %v, %v; want %v, true", got, ok, want)
	}
	noSession := &waveobj.Run{Runtime: "claude", ProjectPath: worktree}
	if _, ok := workerCacheExpiry(noSession); ok {
		t.Fatal("a run with no session id has a known expiry")
	}
	noTranscript := &waveobj.Run{Runtime: "claude", ProjectPath: worktree, SessionId: siblingSession}
	if _, ok := workerCacheExpiry(noTranscript); ok {
		t.Fatal("a tracked run with no transcript yet has a known expiry")
	}
}

func TestDispatchBindsWorkerCacheExpiry(t *testing.T) {
	allowWorkerHarnessForTest(t)
	cleanBook(t)
	ctx, g, _, _ := seedDispatchDag(t, "memgate-expiry-worker")
	tab, _ := newWorkerTabWithBlock(t)
	old := spawnWorker
	spawnWorker = func(context.Context, runroute.Capability, string, string, string, string, jarvis.RunWorkerOptions) (string, error) {
		return tab, nil
	}
	restoreAfterStages(t, func() { spawnWorker = old })

	if err := ScheduleOnce(ctx, g); err != nil {
		t.Fatal(err)
	}
	boundClaims.Lock()
	defer boundClaims.Unlock()
	if len(boundClaims.list) != 1 || !memgate.HasCacheExpiryForTest(boundClaims.list[0]) {
		t.Fatalf("the dispatched worker's bound claim has no cache expiry: %d bound claims", len(boundClaims.list))
	}
}

func TestReviewerBindsNoCacheExpiry(t *testing.T) {
	cleanBook(t)
	ctx, dag, worker := seedReviewDag(t)
	stubReviewTree(t, worker.EndCommit)
	calls := captureSpawns(t)
	tab, _ := newWorkerTabWithBlock(t)
	old := spawnWorker
	spawnWorker = func(context.Context, runroute.Capability, string, string, string, string, jarvis.RunWorkerOptions) (string, error) {
		*calls = append(*calls, spawnCall{})
		return tab, nil
	}
	restoreAfterStages(t, func() { spawnWorker = old })

	schedule(t, ctx, dag.OID)
	boundClaims.Lock()
	defer boundClaims.Unlock()
	if len(*calls) != 1 || len(boundClaims.list) != 1 {
		t.Fatalf("%d reviewers spawned, %d claims bound; want one of each", len(*calls), len(boundClaims.list))
	}
	if memgate.HasCacheExpiryForTest(boundClaims.list[0]) {
		t.Fatal("a reviewer's claim carries a cache expiry, so the loop could pause it")
	}
}

// within gateWait, or the test fails as held
func within(t *testing.T, what string, fn func()) {
	t.Helper()
	done := make(chan struct{})
	go func() {
		defer close(done)
		fn()
	}()
	select {
	case <-done:
	case <-time.After(gateWait):
		t.Fatalf("%s waited at a gate that refuses everything", what)
	}
}

func TestPlanCommandNeverWaits(t *testing.T) {
	refuseAllMemory(t)
	// a Check, so the gate is the only thing it could wait on: a Verify also waits its turn at the Verify slot
	ctx, cancel := context.WithCancel(withRunCmdOwner(context.Background(), "run-"+uuid.NewString(), PlanCmd_Check, ""))
	defer cancel()
	dir := t.TempDir()
	done := make(chan error, 1)
	go func() {
		// it runs until cancelled, so its claim is still in the book when the test looks, however slow the machine
		_, err := execPlanCommandEnv(ctx, dir, "sleep 600", nil, VerifyTimeout, nil)
		done <- err
	}()
	// only the admission is awaited, an in-memory step before the process starts: the Git Bash after it runs at
	// below-normal priority, which a saturated machine can starve, and is cancelled rather than waited on
	var early error
	within(t, "the plan command", func() {
		for memgate.LiveClaimsForTest() < 2 {
			select {
			case early = <-done:
				return
			case <-time.After(time.Millisecond):
			}
		}
	})
	if early != nil || memgate.LiveClaimsForTest() < 2 {
		t.Fatalf("the plan command ended before its claim was seen in the book: %v", early)
	}
	cancel()
	<-done
	if n := memgate.LiveClaimsForTest(); n != 1 {
		t.Fatalf("the book holds %d claims after the command, want only the blocker", n)
	}
}

// holdVerifySlot takes the machine's Verify slot for the rest of the test, as a Verify that never finishes would.
func holdVerifySlot(t *testing.T) {
	t.Helper()
	if !takeVerifySlot(context.Background(), gateWait) {
		t.Fatal("the Verify slot stayed held before the test")
	}
	t.Cleanup(releaseVerifySlot)
}

func readTestFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	return string(b)
}

func TestSecondVerifyWaitsForTheFirst(t *testing.T) {
	dir := t.TempDir()
	logPath := filepath.Join(dir, "log")
	ctx := withRunCmdOwner(context.Background(), "run-"+uuid.NewString(), PlanCmd_Verify, "t-0")
	goFile := filepath.Join(dir, "go")
	// a failed test must not leave the first Verify holding the slot until its timeout
	t.Cleanup(func() { _ = os.WriteFile(goFile, nil, 0o644) })
	first, second := make(chan error, 1), make(chan error, 1)
	go func() {
		_, err := execPlanCommandEnv(ctx, dir, "echo first >> log; while [ ! -e go ]; do sleep 0.1; done; echo first-end >> log", nil, gateWait, nil)
		first <- err
	}()
	deadline := time.Now().Add(gateWait)
	for readTestFile(t, logPath) == "" {
		if time.Now().After(deadline) {
			t.Fatal("the first Verify never started")
		}
		time.Sleep(10 * time.Millisecond)
	}
	go func() {
		_, err := execPlanCommandEnv(ctx, dir, "echo second >> log", nil, gateWait, nil)
		second <- err
	}()
	// the window a second Verify that took no turn would have run in
	time.Sleep(time.Second)
	if got := readTestFile(t, logPath); got != "first\n" {
		t.Fatalf("a second Verify ran beside the first: log %q", got)
	}
	if err := os.WriteFile(goFile, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	within(t, "the Verifies", func() {
		if err := <-first; err != nil {
			t.Errorf("first Verify: %v", err)
		}
		if err := <-second; err != nil {
			t.Errorf("second Verify: %v", err)
		}
	})
	if got := readTestFile(t, logPath); got != "first\nfirst-end\nsecond\n" {
		t.Fatalf("the second Verify did not run after the first ended: log %q", got)
	}
}

func TestCancelledCtxEndsTheVerifySlotWait(t *testing.T) {
	holdVerifySlot(t)
	dir := t.TempDir()
	ctx, cancel := context.WithCancel(withRunCmdOwner(context.Background(), "run-"+uuid.NewString(), PlanCmd_Verify, "t-0"))
	var err error
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, err = execPlanCommandEnv(ctx, dir, "echo ok > ran", nil, time.Minute, nil)
	}()
	time.Sleep(100 * time.Millisecond)
	cancel()
	within(t, "the cancelled Verify", func() { <-done })
	if err == nil {
		t.Fatal("a Verify whose ctx was cancelled while it waited passed")
	}
	if _, statErr := os.Stat(filepath.Join(dir, "ran")); statErr == nil {
		t.Fatal("a Verify whose ctx was cancelled while it waited ran")
	}
}

// a holder that never finishes cannot stall a Verify past its bound: the time ctx leaves beyond the command's own
// timeout, none when it leaves less
func TestVerifySlotWaitIsBounded(t *testing.T) {
	const timeout = 30 * time.Second
	for _, slack := range []time.Duration{500 * time.Millisecond, -time.Second} {
		t.Run(slack.String(), func(t *testing.T) {
			holdVerifySlot(t)
			ctx, cancel := context.WithTimeout(withRunCmdOwner(context.Background(), "run-"+uuid.NewString(), PlanCmd_Verify, "t-0"), timeout+slack)
			defer cancel()
			var out string
			var err error
			within(t, "the Verify past its bound", func() { out, err = execPlanCommandEnv(ctx, t.TempDir(), "echo ok", nil, timeout, nil) })
			if err != nil {
				t.Fatalf("a Verify past its wait's bound failed rather than ran: %v (%s)", err, out)
			}
		})
	}
}

func TestOnlyVerifyWaitsForTheSlot(t *testing.T) {
	for _, cmd := range []string{PlanCmd_Check, PlanCmd_Setup, PlanCmd_Final} {
		t.Run(cmd, func(t *testing.T) {
			holdVerifySlot(t)
			ctx := withRunCmdOwner(context.Background(), "run-"+uuid.NewString(), cmd, "")
			var out string
			var err error
			within(t, "the "+cmd, func() { out, err = execPlanCommandEnv(ctx, t.TempDir(), "echo ok", nil, time.Minute, nil) })
			if err != nil {
				t.Fatalf("%s beside a held Verify slot failed: %v (%s)", cmd, err, out)
			}
		})
	}
}

// the 11-13 deadlock: a finished worker idling at its prompt kept its claim, and nothing else could start
func TestIdleFinishedWorkerNeverBlocksVerify(t *testing.T) {
	cleanBook(t)
	t.Cleanup(releaseBoundClaims)
	g := &waveobj.TaskGroup{RunID: "run-" + uuid.NewString()}
	worker, ok := memgate.TryAdmit(workerRequest(g, &waveobj.Run{}, "t-0"))
	if !ok {
		t.Fatal("an empty book must admit the worker")
	}
	bindToBlock(worker, uuid.NewString(), nil)
	defer memgate.SetFreeForTest(func() (uint64, error) { return 0, nil })()

	ctx := withRunCmdOwner(context.Background(), g.RunID, PlanCmd_Verify, "t-0")
	var out string
	var err error
	within(t, "the Verify", func() { out, err = execPlanCommandEnv(ctx, t.TempDir(), "echo ok", nil, time.Minute, nil) })
	if err != nil {
		t.Fatalf("Verify beside an idle worker's claim failed: %v (%s)", err, out)
	}
}

func TestMemProjectKeyFoldsWorktrees(t *testing.T) {
	repo := newGitRepo(t)
	worktree := filepath.Join(t.TempDir(), "wt")
	gitCmd(t, repo, "worktree", "add", "-b", "memgate-wt", worktree)
	project := MemProjectKey(repo)
	if project == "" || MemProjectKey(worktree) != project {
		t.Fatalf("worktree key %q does not fold to the project key %q", MemProjectKey(worktree), project)
	}
}

func TestLandAndBaseCheckNeverWait(t *testing.T) {
	repo := newGitRepo(t)
	commit := templateBase(t)
	f, tree := landFixture(t)
	commitOnBranch(t, tree, "code.txt", "code\n")
	out := filepath.ToSlash(t.TempDir())
	f.setLandCommands(t, "echo check > "+out+"/check", "true")
	refuseAllMemory(t)

	var state, detail string
	within(t, "the base Check", func() {
		state, detail = runBaseCheck(context.Background(), "run-"+uuid.NewString(), repo, commit, "", "true")
	})
	if state != BaseCheckState_Passed {
		t.Fatalf("base Check %s: %s", state, detail)
	}
	var land *waveobj.RunLand
	var err error
	within(t, "the land", func() { land, err = LandRun(f.ctx, f.channel, f.ownerID, false) })
	if err != nil || land.State != LandState_Landed {
		t.Fatalf("land = %+v, %v; want landed", land, err)
	}
	if _, err := os.Stat(filepath.Join(out, "check")); err != nil {
		t.Fatalf("the land's Check did not run: %v", err)
	}
}

func TestDispatchSetupNeverWaits(t *testing.T) {
	f := newMergeFixture(t, []waveobj.TaskNode{{ID: "t-0", Label: "first"}})
	f.setPlanCommands(t, "", "echo ok > setup-ran")
	var spawned []string
	stubSpawn(t, &spawned)
	cleanBook(t)
	// the worker is the one tree an empty book admits; a Setup that waited would never be let in after it
	defer memgate.SetFreeForTest(func() (uint64, error) { return 0, nil })()

	var err error
	within(t, "the dispatch", func() { err = Schedule(f.ctx, f.dagID) })
	if err != nil {
		t.Fatal(err)
	}
	wt := worktreeDir(f.project, TaskWorktreeKey(f.ownerID, "t-0"))
	if _, err := os.Stat(filepath.Join(wt, "setup-ran")); err != nil {
		t.Fatalf("Setup did not run: %v", err)
	}
	if len(spawned) != 1 {
		t.Fatalf("%d workers spawned, want 1", len(spawned))
	}
}

func TestKickHeldRunsTicksDag(t *testing.T) {
	allowWorkerHarnessForTest(t)
	ctx, g, channelID, runID := seedDispatchDag(t, "memgate-kick")
	if err := wstore.UpdateRun(ctx, channelID, runID, func(r *waveobj.Run) error {
		r.DagORef = g.OID
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	spawned := make(chan struct{}, 1)
	old := spawnWorker
	spawnWorker = func(context.Context, runroute.Capability, string, string, string, string, jarvis.RunWorkerOptions) (string, error) {
		spawned <- struct{}{}
		return "tab:worker", nil
	}
	restoreAfterStages(t, func() { spawnWorker = old })

	KickHeldRuns([]string{"no-such-run", runID})
	select {
	case <-spawned:
	case <-time.After(10 * time.Second):
		t.Fatal("kicking the held run never ticked its dag")
	}
}

func TestRecordMemoryEventDetail(t *testing.T) {
	const free, need = uint64(1) << 30, uint64(3) << 30
	cases := []struct {
		name string
		ev   memgate.Event
		want map[string]any
		not  []string
	}{
		{"memory hold", memgate.Event{Free: free, Need: need},
			map[string]any{"taskid": "t-1", "role": memgate.RoleWorker, "free": float64(free), "need": float64(need)},
			[]string{"resource", "freemillicores", "needmillicores", "lens"}},
		{"plan reviewer's lens", memgate.Event{Tag: memgate.Tag{Role: jarvis.UsageRole_PlanReviewer, Lens: PlanReviewLens_Full}},
			map[string]any{"taskid": "", "role": jarvis.UsageRole_PlanReviewer, "lens": PlanReviewLens_Full}, nil},
		{"memory hold naming its resource", memgate.Event{Resource: memgate.ResourceMemory, Free: free, Need: need},
			map[string]any{"taskid": "t-1", "free": float64(free), "need": float64(need)},
			[]string{"resource", "freemillicores", "needmillicores"}},
		{"cpu hold", memgate.Event{Resource: memgate.ResourceCPU, FreeMillicores: 400, NeedMillicores: 1000},
			map[string]any{"taskid": "t-1", "role": memgate.RoleWorker, "resource": memgate.ResourceCPU, "freemillicores": float64(400), "needmillicores": float64(1000)},
			nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, _, channelID, runID := seedDispatchDag(t, "memgate-event")
			c.ev.Kind = memgate.EventHeld
			if c.ev.Tag == (memgate.Tag{}) {
				c.ev.Tag = memgate.Tag{TaskId: "t-1", Role: memgate.RoleWorker}
			}
			c.ev.Tag.RunId = runID
			RecordMemoryEvent(c.ev)
			detail := eventDetail(t, lifecycleEvents(t, channelID, runID), waveobj.RunEventKindMemoryHeld)
			if detail == nil {
				t.Fatal("no memory-held event on the run")
			}
			for k, v := range c.want {
				if detail[k] != v {
					t.Fatalf("detail[%s] = %v, want %v (detail %v)", k, detail[k], v, detail)
				}
			}
			for _, k := range c.not {
				if _, ok := detail[k]; ok {
					t.Fatalf("detail has %s, want none (detail %v)", k, detail)
				}
			}
		})
	}
}
