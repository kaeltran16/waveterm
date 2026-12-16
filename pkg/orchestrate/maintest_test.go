// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// TestMain points the wave data dir at a throwaway temp dir and initializes the wstore SQLite DB so
// the ScheduleOnce tests have a real store. Mirrors pkg/jarvis's TestMain; the pure-function tests in
// this package are unaffected by the extra init.
func TestMain(m *testing.M) {
	dir, err := os.MkdirTemp("", "orchestrate-test-*")
	if err != nil {
		panic(err)
	}
	wavebase.DataHome_VarCache = dir
	if err := wavebase.EnsureWaveDBDir(); err != nil {
		panic(err)
	}
	if err := wstore.InitWStore(); err != nil {
		panic(err)
	}
	// fixtures store worker tabs no controller runs; only the tests that script a dead one should see it stall
	workerControllerGone = func(context.Context, *waveobj.Run) bool { return false }
	// fixtures spawn workers through a stub that makes no tab, so there is nothing to start
	startWorker = func(context.Context, string) error { return nil }
	// fixture workers have no shell, so no job to lower
	lowerWorkerPriority = func(string) error { return nil }
	// a landed dag's verifier would need a workspace to spawn in; only the verifier's own tests start one
	startVerifier = skipVerifier
	// only the gate's own tests see a machine's memory
	memgate.UncapForTest()
	memgate.SetStoreDirForTest(filepath.Join(dir, "memgate"))
	// no job closes in a test, so a bound claim would stay in the book for good: keep each for releaseBoundClaims
	bind := bindClaim
	bindClaim = func(c *memgate.Claim, o jobobject.Owner) {
		boundClaims.Lock()
		boundClaims.list = append(boundClaims.list, c)
		boundClaims.Unlock()
		bind(c, o)
	}
	// a fixture's worker has no transcript, and the lookup then globs every dir under the root: against the
	// real ~/.claude/projects that was 1.4M file checks a run, all logged as test inputs for go to re-check
	sessionsRootFor = func(string) string { return filepath.Join(dir, "sessions") }
	// a claude worker spawn registers folder trust in claude's config: against the real ~/.claude.json every
	// run left one entry per test temp dir, 8,000+ of them. The env var keeps the rest of claude's dir out too.
	if err := os.Setenv("CLAUDE_CONFIG_DIR", filepath.Join(dir, "claude")); err != nil {
		panic(err)
	}
	jarvis.UseClaudeConfigForTest(filepath.Join(dir, "claude", ".claude.json"))
	defer effortstore.UseRootForTest(filepath.Join(dir, "vault"))()
	// a backstop for a test that makes trees without a repo fixture: none may land in the real user cache dir
	defer UseWorktreeRootForTest(filepath.Join(dir, "arc-wt"))()
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

// boundClaims are the gate claims tests bound to a worker's block.
var boundClaims struct {
	sync.Mutex
	list []*memgate.Claim
}

// releaseBoundClaims releases the claims earlier tests bound, so the book holds only what a test makes.
func releaseBoundClaims() {
	boundClaims.Lock()
	defer boundClaims.Unlock()
	for _, c := range boundClaims.list {
		c.Release()
	}
	boundClaims.list = nil
}

// skipVerifier ends the final stage as though the verifier passed the moment it started. Alongside the
// commands, the pass waits for them, as a real verifier's would.
func skipVerifier(_, _ context.Context, g *waveobj.TaskGroup, owner *waveobj.Run, afterCommit *[]func()) {
	if g.Final.State == FinalState_Checking {
		holdFinalVerdict(g.OID, finalVerdict{round: g.Final.Round, verdict: ReviewVerdict_Pass, text: "skipped"})
		return
	}
	finishFinal(context.Background(), g, true, afterCommit)
}

// backgroundWorkTimeout bounds every wait on background work that runs real git or processes: a stage, a Verify, a
// continue. A loaded machine slows that work, and a passing wait returns as soon as the work is done, so a long
// bound costs time only when something hangs. One land retry or Verify is 35-60 sequential git launches, and beside
// other test processes at ~96% CPU one ran past 60 s, which the wait read as a hang. Half of go test's 10-minute
// timeout still names a hung wait before that timeout's panic does.
const backgroundWorkTimeout = 5 * time.Minute

// waitStages waits until no background stage is running, and stops the test, naming them, if some still are
// after backgroundWorkTimeout: a stage that outlives its test lands in the next test's fakes, and a test that went
// on would fail every later assertion on that stage's half-done state. Like t.Fatalf, call it only on the test's
// own goroutine (a t.Cleanup func runs there too).
func waitStages(t testing.TB) {
	t.Helper()
	waitStagesWithin(t, backgroundWorkTimeout)
}

func waitStagesWithin(t testing.TB, timeout time.Duration) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for len(runningStages()) > 0 {
		if time.Now().After(deadline) {
			t.Fatalf("background stages outlived %s: %s", timeout, strings.Join(runningStages(), ", "))
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// fatalRecorder stands in for a test, recording a Fatalf and stopping its goroutine as t.Fatalf does.
type fatalRecorder struct {
	testing.TB
	fatal string
}

func (r *fatalRecorder) Helper() {}

func (r *fatalRecorder) Fatalf(format string, args ...any) {
	r.fatal = fmt.Sprintf(format, args...)
	runtime.Goexit()
}

func TestWaitStagesStopsATestWhoseStageOutlivesIt(t *testing.T) {
	release := make(chan struct{})
	goStage("slow-stage", func() { <-release })
	defer func() {
		close(release)
		waitStages(t)
	}()

	r := &fatalRecorder{TB: t}
	wentOn := false
	done := make(chan struct{})
	go func() {
		defer close(done)
		waitStagesWithin(r, 20*time.Millisecond)
		wentOn = true
	}()
	<-done

	if wentOn {
		t.Fatal("the test went on past a stage that outlived the wait")
	}
	if !strings.Contains(r.fatal, "slow-stage") {
		t.Fatalf("fatal = %q, want it to name slow-stage", r.fatal)
	}
}

// clearWatchdogWork deletes, with their channels, every dag a watchdog tick would visit and every held land it
// would retry. The store outlives each test, and fixtures leave open dags in it: a test that ticks would otherwise
// schedule every one of them, at a few git launches and store writes each.
func clearWatchdogWork(t *testing.T) {
	t.Helper()
	ctx := context.Background()
	channels := map[string]bool{}
	for _, status := range watchdogStatuses {
		dags, err := wstore.GetDagsByStatus(ctx, status)
		if err != nil {
			t.Fatal(err)
		}
		for _, g := range dags {
			channels[g.ChannelId] = true
		}
	}
	held, err := wstore.GetRunsByLandState(ctx, LandState_Held)
	if err != nil {
		t.Fatal(err)
	}
	for _, run := range held {
		channels[run.ChannelOID] = true
	}
	for id := range channels {
		if err := wstore.DeleteChannel(ctx, id); err != nil {
			t.Fatal(err)
		}
	}
}

// restoreAfterStages restores a swapped hook once the test's background stages have finished with it.
func restoreAfterStages(t *testing.T, restore func()) {
	t.Helper()
	t.Cleanup(func() {
		// a stage still running past the wait keeps the fake: restoring under it would hand it the real hook
		waitStages(t)
		restore()
	})
}

// runningStages names the stages still running, sorted.
func runningStages() []string {
	stages.Lock()
	defer stages.Unlock()
	names := make([]string, 0, len(stages.running))
	for name := range stages.running {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}
