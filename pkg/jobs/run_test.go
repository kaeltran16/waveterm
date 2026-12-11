// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jobs

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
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
	if err := Start(ctx, job, env); err != nil {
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

func TestKillEndsTheWholeTree(t *testing.T) {
	routedToAgent(t)
	dir := t.TempDir()
	// the beat comes from a grandchild: a background loop under the job's shell
	command := `(while true; do echo tick >> beat; sleep 0.1; done) & echo started; wait`
	job := startJob(t, context.Background(), &waveobj.Job{Command: command, Cwd: dir}, nil)
	beat := filepath.Join(dir, "beat")
	waitFor(t, "the grandchild's first beat", func() bool { _, err := os.Stat(beat); return err == nil })
	if err := Kill(context.Background(), job.OID); err != nil {
		t.Fatal(err)
	}
	got := waitEnded(t, job.OID)
	if got.End != EndKilled {
		t.Fatalf("End %q, want %q", got.End, EndKilled)
	}
	want := regexp.MustCompile("^" + regexp.QuoteMeta("job "+job.OID[:8]+" killed from its row after ") + `\d+s: `)
	if !want.MatchString(got.Line) {
		t.Fatalf("Line %q does not say it was killed from its row", got.Line)
	}
	before, _ := os.ReadFile(beat)
	time.Sleep(500 * time.Millisecond)
	after, _ := os.ReadFile(beat)
	if len(after) != len(before) {
		t.Fatalf("the grandchild still beats after the kill (%d -> %d bytes)", len(before), len(after))
	}
	if err := Kill(context.Background(), job.OID); err == nil {
		t.Fatal("killing an ended job should fail")
	}
}
