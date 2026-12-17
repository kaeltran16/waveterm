// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jobs

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const testJobWait = 20 * time.Second

// routedToAgent counts the jobs Ended hands the plain chain while the test runs.
func routedToAgent(t *testing.T) *atomic.Int32 {
	t.Helper()
	var n atomic.Int32
	prevC, prevA := ToConductor, ToAgent
	ToConductor = nil
	ToAgent = func(context.Context, *waveobj.Job) { n.Add(1) }
	t.Cleanup(func() { ToConductor, ToAgent = prevC, prevA })
	return &n
}

func startJob(t *testing.T, ctx context.Context, job *waveobj.Job, env map[string]string) *waveobj.Job {
	t.Helper()
	if job.Cwd == "" {
		job.Cwd = t.TempDir()
	}
	if job.TabId == "" {
		job.TabId = "tab-run"
	}
	if err := Start(ctx, job, nil, env); err != nil {
		t.Fatal(err)
	}
	return job
}

func waitEnded(t *testing.T, oid string) *waveobj.Job {
	t.Helper()
	deadline := time.Now().Add(testJobWait)
	for time.Now().Before(deadline) {
		job, err := Get(context.Background(), oid)
		if err != nil {
			t.Fatal(err)
		}
		if job.LineState != "" {
			return job
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("job %s did not end within %s", oid, testJobWait)
	return nil
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(testJobWait)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func TestStartProgress(t *testing.T) {
	routedToAgent(t)
	cases := []struct {
		name     string
		command  string
		total    int
		count    string
		wantDone int
		wantLast string
	}{
		{"counts the lines holding the substring", `printf 'step 1\nstep 2\nstep 3\nall done\n'`, 3, "step", 3, "all done"},
		{"a redrawn line reads as its latest redraw", `printf 'load 1%%\rload 50%%\rload 100%%\r\n\n'`, 0, "", 0, "load 100%"},
		{"strips ansi and reads a last line with no newline", `printf '\033[32mgreen\033[0m'`, 0, "", 0, "green"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			job := startJob(t, context.Background(), &waveobj.Job{Command: tc.command, Total: tc.total, Count: tc.count}, nil)
			got := waitEnded(t, job.OID)
			if got.Done != tc.wantDone || got.LastLine != tc.wantLast {
				t.Fatalf("Done %d LastLine %q, want %d %q", got.Done, got.LastLine, tc.wantDone, tc.wantLast)
			}
		})
	}
}

func TestStartRunsInCwdWithEnvAndOutlivesCaller(t *testing.T) {
	routed := routedToAgent(t)
	t.Setenv("WAVETERM_BLOCKID", "inherited-block")
	ctx, cancel := context.WithCancel(context.Background())
	release := filepath.Join(t.TempDir(), "release")
	command := `touch here; echo "tab=$WAVETERM_TABID block=${WAVETERM_BLOCKID:-none}"; ` +
		`while [ ! -e '` + filepath.ToSlash(release) + `' ]; do sleep 0.1; done; echo finished`
	job := startJob(t, ctx, &waveobj.Job{Command: command}, map[string]string{"WAVETERM_TABID": "tab-env"})
	// the caller's call is over: the job must not be bound to it
	cancel()
	waitFor(t, "the output while the job runs", func() bool {
		b, _ := os.ReadFile(job.OutputPath)
		return strings.Contains(string(b), "tab=tab-env block=none")
	})
	if cur, _ := Get(context.Background(), job.OID); cur.End != "" {
		t.Fatalf("job ended before it was released: %+v", cur)
	}
	if _, err := os.Stat(filepath.Join(job.Cwd, "here")); err != nil {
		t.Fatalf("the command did not run in its cwd: %v", err)
	}
	if err := os.WriteFile(release, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	got := waitEnded(t, job.OID)
	if got.End != EndExited || got.ExitCode != 0 || got.LastLine != "finished" {
		t.Fatalf("got End %q ExitCode %d LastLine %q", got.End, got.ExitCode, got.LastLine)
	}
	if got.LineState != LineOwed || routed.Load() != 1 {
		t.Fatalf("LineState %q routed %d, want owed and routed once", got.LineState, routed.Load())
	}
}

func TestStartExitLine(t *testing.T) {
	routedToAgent(t)
	command := `echo first; echo second; exit 3`
	job := startJob(t, context.Background(), &waveobj.Job{Command: command, Chunk: "c2", EffortOID: "effort-1"}, nil)
	got := waitEnded(t, job.OID)
	if got.End != EndExited || got.ExitCode != 3 || got.EndedTs < got.StartedTs {
		t.Fatalf("got End %q ExitCode %d StartedTs %d EndedTs %d", got.End, got.ExitCode, got.StartedTs, got.EndedTs)
	}
	head := regexp.QuoteMeta("job "+job.OID[:8]+" on c2 exited 3 after ") + `\d+s: ` + regexp.QuoteMeta(command) + "\nfirst\nsecond$"
	if !regexp.MustCompile(head).MatchString(got.Line) {
		t.Fatalf("Line %q does not match %q", got.Line, head)
	}
}

// held is a command that prints started, then runs until release exists.
func held(t *testing.T) (command, release string) {
	t.Helper()
	release = filepath.Join(t.TempDir(), "release")
	return `echo started; while [ ! -e '` + filepath.ToSlash(release) + `' ]; do sleep 0.1; done; echo finished`, release
}

func releaseJob(t *testing.T, release string) {
	t.Helper()
	if err := os.WriteFile(release, nil, 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestEndsTheWholeTree(t *testing.T) {
	for _, tc := range []struct {
		name      string
		job       waveobj.Job
		end       func(oid string) error
		wantEnd   string
		wantWhat  string
		wantState string
	}{
		{"killed from its row", waveobj.Job{}, func(oid string) error { return Kill(context.Background(), oid) }, EndKilled, "killed from its row", LineOwed},
		{"an attached job past its timeout", waveobj.Job{Owned: true, Attached: true, TimeoutMs: 1500}, func(string) error { return nil }, EndTimeout, "timed out", LineAwaited},
	} {
		t.Run(tc.name, func(t *testing.T) {
			routed := routedToAgent(t)
			dir := t.TempDir()
			// the beat comes from a grandchild: a background loop under the job's shell
			job := tc.job
			job.Command = `(while true; do echo tick >> beat; sleep 0.1; done) & echo started; wait`
			job.Cwd = dir
			startJob(t, context.Background(), &job, nil)
			beat := filepath.Join(dir, "beat")
			waitFor(t, "the grandchild's first beat", func() bool { _, err := os.Stat(beat); return err == nil })
			if err := tc.end(job.OID); err != nil {
				t.Fatal(err)
			}
			got := waitEnded(t, job.OID)
			if got.End != tc.wantEnd || got.LineState != tc.wantState {
				t.Fatalf("End %q LineState %q, want %q %q", got.End, got.LineState, tc.wantEnd, tc.wantState)
			}
			if wantRouted := map[bool]int32{true: 1, false: 0}[tc.wantState == LineOwed]; routed.Load() != wantRouted {
				t.Fatalf("routed %d lines, want %d", routed.Load(), wantRouted)
			}
			want := regexp.MustCompile("^" + regexp.QuoteMeta("job "+job.OID[:8]+" "+tc.wantWhat+" after ") + `\d+s: `)
			if !want.MatchString(got.Line) {
				t.Fatalf("Line %q does not say %q", got.Line, tc.wantWhat)
			}
			before, _ := os.ReadFile(beat)
			time.Sleep(500 * time.Millisecond)
			after, _ := os.ReadFile(beat)
			if len(after) != len(before) {
				t.Fatalf("the grandchild still beats after the end (%d -> %d bytes)", len(before), len(after))
			}
			if err := Kill(context.Background(), job.OID); err == nil {
				t.Fatal("killing an ended job should fail")
			}
		})
	}
}

func TestAttachedJobEndsAwaitingItsWait(t *testing.T) {
	ctx := context.Background()
	routed := routedToAgent(t)
	job := startJob(t, ctx, &waveobj.Job{Command: `echo out; exit 3`, Owned: true, Attached: true}, nil)
	if got := waitEnded(t, job.OID); got.LineState != LineAwaited || routed.Load() != 0 {
		t.Fatalf("LineState %q routed %d, want awaited and nothing routed", got.LineState, routed.Load())
	}
	got, _, err := Wait(ctx, job.OID, job.TabId, time.Second)
	if err != nil || got.End != EndExited || got.ExitCode != 3 || got.LineState != LineDelivered {
		t.Fatalf("wait got %+v, err %v; want it exited 3 and delivered", got, err)
	}
	if _, _, err := Wait(ctx, job.OID, job.TabId, time.Second); err == nil {
		t.Fatal("a second wait on a delivered job was not refused")
	}
	if routed.Load() != 0 {
		t.Fatalf("routed %d lines", routed.Load())
	}
}

func TestDetachedRunningJobRoutesItsEnd(t *testing.T) {
	ctx := context.Background()
	routed := routedToAgent(t)
	command, release := held(t)
	job := startJob(t, ctx, &waveobj.Job{Command: command, Owned: true, Attached: true, TabId: uuid.NewString()}, nil)
	waitFor(t, "the job's first output", func() bool {
		b, _ := os.ReadFile(job.OutputPath)
		return len(b) > 0
	})
	const max = 300 * time.Millisecond
	start := time.Now()
	got, outTail, err := Wait(ctx, job.OID, job.TabId, max)
	if took := time.Since(start); took > max+time.Second {
		t.Fatalf("the wait took %s, past its %s", took, max)
	}
	if err != nil || got.End != "" || outTail != "started" {
		t.Fatalf("wait got End %q tail %q err %v; want running with its tail", got.End, outTail, err)
	}

	Detach(ctx, job.TabId)
	releaseJob(t, release)
	if got := waitEnded(t, job.OID); got.LineState != LineOwed || routed.Load() != 1 {
		t.Fatalf("LineState %q routed %d, want owed and routed once", got.LineState, routed.Load())
	}
	if _, _, err := Wait(ctx, job.OID, job.TabId, max); err == nil || !strings.Contains(err.Error(), "went background") {
		t.Fatalf("err %v, want a refusal saying it went background", err)
	}
}

func TestStopOwnedStopsOnlyTheTabsOwnedJobs(t *testing.T) {
	ctx := context.Background()
	routed := routedToAgent(t)
	tab := uuid.NewString()
	command, release := held(t)
	stopped := startJob(t, ctx, &waveobj.Job{Command: command, TabId: tab, Owned: true, Attached: true}, nil)
	detached := startJob(t, ctx, &waveobj.Job{Command: command, TabId: tab, Owned: true}, nil)
	plain := startJob(t, ctx, &waveobj.Job{Command: command, TabId: tab}, nil)
	other := startJob(t, ctx, &waveobj.Job{Command: command, TabId: uuid.NewString(), Owned: true}, nil)

	StopOwned(ctx, tab)

	for _, j := range []*waveobj.Job{stopped, detached} {
		got := waitEnded(t, j.OID)
		if got.End != EndStopped || got.LineState != LineDelivered {
			t.Fatalf("End %q LineState %q, want stopped and delivered", got.End, got.LineState)
		}
		if w, _, err := Wait(ctx, j.OID, tab, time.Second); err != nil || w.End != EndStopped {
			t.Fatalf("wait on a stopped job got %+v, err %v; want the stopped job", w, err)
		}
	}
	if routed.Load() != 0 {
		t.Fatalf("a stop routed %d lines", routed.Load())
	}
	for _, j := range []*waveobj.Job{plain, other} {
		if got, _ := Get(ctx, j.OID); got.End != "" {
			t.Fatalf("StopOwned ended job %s (End %q)", j.OID, got.End)
		}
	}
	releaseJob(t, release)
	for _, j := range []*waveobj.Job{plain, other} {
		if got := waitEnded(t, j.OID); got.End != EndExited {
			t.Fatalf("End %q, want exited", got.End)
		}
	}
}

// an owned job's tree counts as its worker's at the gate: registered under the worker's block, by the job's oid
func TestOwnedJobRegistersUnderItsWorkersBlock(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("job objects are windows-only")
	}
	ctx := context.Background()
	routedToAgent(t)
	workerBlock := uuid.NewString()
	tab := &waveobj.Tab{OID: uuid.NewString(), BlockIds: []string{workerBlock, uuid.NewString()}}
	if err := wstore.DBInsert(ctx, tab); err != nil {
		t.Fatal(err)
	}
	command, release := held(t)
	owned := startJob(t, ctx, &waveobj.Job{Command: command, TabId: tab.OID, Owned: true}, nil)
	plain := startJob(t, ctx, &waveobj.Job{Command: command, TabId: tab.OID}, nil)

	var got []jobobject.Owner
	for _, j := range jobobject.LiveJobs() {
		got = append(got, j.Owner)
	}
	want := []jobobject.Owner{{Kind: jobobject.OwnerKind_Block, Id: workerBlock, Job: owned.OID}}
	if !slices.Equal(got, want) {
		t.Fatalf("registered owners %+v, want only the owned job's %+v", got, want)
	}
	releaseJob(t, release)
	for _, j := range []*waveobj.Job{owned, plain} {
		waitEnded(t, j.OID)
	}
}
