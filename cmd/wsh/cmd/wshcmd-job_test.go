// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wshutil"
)

func TestJobStartData(t *testing.T) {
	cases := []struct {
		name    string
		args    []string
		dashAt  int
		effort  string
		blockId string
		want    wshrpc.CommandJobStartData
		wantErr string
	}{
		{
			name: "joins the command after --", args: []string{"python", "x.py", "--flag"}, dashAt: 0, blockId: "blk",
			want: wshrpc.CommandJobStartData{BlockId: "blk", Cwd: "/w", Command: "python x.py --flag", Total: 3, Count: "step"},
		},
		{
			name: "a chunk takes the one argument before --", args: []string{"c2", "make", "bench"}, dashAt: 1, effort: "eff-1", blockId: "blk",
			want: wshrpc.CommandJobStartData{BlockId: "blk", Cwd: "/w", Command: "make bench", EffortOID: "eff-1", Chunk: "c2", Total: 3, Count: "step"},
		},
		{
			name: "quotes each argument of an argv, so a script keeps its spaces", args: []string{"bash", "-c", "for i in 1 2; do echo $i; done"}, dashAt: 0, blockId: "blk",
			want: wshrpc.CommandJobStartData{BlockId: "blk", Cwd: "/w", Command: `bash -c "for i in 1 2; do echo \$i; done"`, Total: 3, Count: "step"},
		},
		{
			name: "runs one argument as a script", args: []string{"make && make test"}, dashAt: 0, blockId: "blk",
			want: wshrpc.CommandJobStartData{BlockId: "blk", Cwd: "/w", Command: "make && make test", Total: 3, Count: "step"},
		},
		{name: "no --", args: []string{"make"}, dashAt: -1, blockId: "blk", wantErr: "--"},
		{name: "nothing after --", args: []string{}, dashAt: 0, blockId: "blk", wantErr: "command"},
		{name: "--chunk with no label", args: []string{"make"}, dashAt: 0, effort: "eff-1", blockId: "blk", wantErr: "chunk label"},
		{name: "a label without --chunk", args: []string{"c2", "make"}, dashAt: 1, blockId: "blk", wantErr: "--chunk"},
		{name: "two labels", args: []string{"c1", "c2", "make"}, dashAt: 2, effort: "eff-1", blockId: "blk", wantErr: "one chunk label"},
		{name: "a caller with no block", args: []string{"make"}, dashAt: 0, wantErr: "WAVETERM_BLOCKID"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := jobStartData(tc.args, tc.dashAt, tc.effort, 3, "step", tc.blockId, "/w")
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("err %v, want one naming %q", err, tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("got %+v, want %+v", got, tc.want)
			}
		})
	}
}

// fakeJobRPC swaps wavesrv for a fake for one test: start returns jobId and outPath (or startErr), and each wait
// call returns the next of waits, the last one repeating.
type fakeJobRPC struct {
	connectErr error
	startErr   error
	outPath    string
	waits      []fakeWait
	started    *wshrpc.CommandJobStartData
	waitCalls  int
	connects   int
}

type fakeWait struct {
	rtn *wshrpc.CommandJobWaitRtnData
	err error
}

func (f *fakeJobRPC) install(t *testing.T) {
	t.Helper()
	saved, savedSlice, savedRetry := jobRPC, jobWaitSlice, jobWaitRetry
	t.Cleanup(func() { jobRPC, jobWaitSlice, jobWaitRetry = saved, savedSlice, savedRetry })
	jobWaitSlice, jobWaitRetry = 50*time.Millisecond, 5*time.Millisecond
	jobRPC.connect = func() error {
		f.connects++
		return f.connectErr
	}
	jobRPC.start = func(data wshrpc.CommandJobStartData) (*wshrpc.CommandJobStartRtnData, error) {
		f.started = &data
		if f.startErr != nil {
			return nil, f.startErr
		}
		return &wshrpc.CommandJobStartRtnData{JobId: "job-1", OutputPath: f.outPath}, nil
	}
	jobRPC.wait = func(data wshrpc.CommandJobWaitData) (*wshrpc.CommandJobWaitRtnData, error) {
		w := f.waits[min(f.waitCalls, len(f.waits)-1)]
		f.waitCalls++
		return w.rtn, w.err
	}
}

// captureJobOutput swaps stdout and stderr for buffers for one test.
func captureJobOutput(t *testing.T) (stdout, stderr *bytes.Buffer) {
	t.Helper()
	savedOut, savedErr := WrappedStdout, WrappedStderr
	t.Cleanup(func() { WrappedStdout, WrappedStderr = savedOut, savedErr })
	stdout, stderr = &bytes.Buffer{}, &bytes.Buffer{}
	WrappedStdout, WrappedStderr = stdout, stderr
	return stdout, stderr
}

// setJobStdin gives wsh job run s as its stdin for one test, and returns the reader to see what was left unread.
func setJobStdin(t *testing.T, s string) *strings.Reader {
	t.Helper()
	saved := WrappedStdin
	t.Cleanup(func() { WrappedStdin = saved })
	r := strings.NewReader(s)
	WrappedStdin = r
	return r
}

func endedWait(end string, code int) fakeWait {
	return fakeWait{rtn: &wshrpc.CommandJobWaitRtnData{Job: &waveobj.Job{OID: "job-1", End: end, ExitCode: code, TimeoutMs: 600000}}}
}

var runningWait = fakeWait{rtn: &wshrpc.CommandJobWaitRtnData{Job: &waveobj.Job{OID: "job-1"}, Tail: "step 7 of 9"}}

func TestJobRunWaits(t *testing.T) {
	const fullOutput = "step 1 of 9\nstep 7 of 9\n"
	cases := []struct {
		name       string
		wait       bool // wsh job wait job-1, else wsh job run -- make test
		waits      []fakeWait
		wantCode   int
		wantStdout string // the whole stdout
		wantStderr string // a substring of stderr
		retried    bool
	}{
		{name: "ends within the slice", waits: []fakeWait{runningWait, endedWait("exited", 0)}, wantCode: 0, wantStdout: fullOutput},
		{name: "ends failing", waits: []fakeWait{endedWait("exited", 3)}, wantCode: 3, wantStdout: fullOutput},
		{name: "still running at the slice end", waits: []fakeWait{runningWait}, wantCode: 75, wantStdout: "step 7 of 9\n", wantStderr: "wsh job wait job-1"},
		{name: "a later wait prints the output from the start", wait: true, waits: []fakeWait{endedWait("exited", 2)}, wantCode: 2, wantStdout: fullOutput},
		{name: "timed out", waits: []fakeWait{endedWait("timeout", 0)}, wantCode: 124, wantStdout: fullOutput, wantStderr: "timed out"},
		{name: "killed from its row", waits: []fakeWait{endedWait("killed", 0)}, wantCode: 137, wantStdout: fullOutput, wantStderr: "killed"},
		{name: "stopped with its worker", wait: true, waits: []fakeWait{endedWait("stopped", 0)}, wantCode: 137, wantStdout: fullOutput, wantStderr: "stopped"},
		{name: "an end this wait does not know", waits: []fakeWait{endedWait("cutoff", 0)}, wantCode: 1, wantStdout: fullOutput, wantStderr: "cutoff"},
		{
			name: "went background", wait: true, waits: []fakeWait{{err: errors.New("job job-1 went background: its end line comes when it ends")}},
			wantCode: 75, wantStderr: "end line",
		},
		{name: "another tab's job", wait: true, waits: []fakeWait{{err: errors.New("job job-1 belongs to another tab")}}, wantCode: 1, wantStderr: "another tab"},
		{name: "loses Arc", waits: []fakeWait{{err: errors.New("EC-TIME: timeout waiting for response")}}, wantCode: 1, wantStderr: "EC-TIME", retried: true},
		{
			name: "loses Arc for a while", waits: []fakeWait{{err: errors.New("connection reset")}, endedWait("exited", 0)},
			wantCode: 0, wantStdout: fullOutput, retried: true,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			outPath := filepath.Join(t.TempDir(), "out.log")
			if err := os.WriteFile(outPath, []byte(fullOutput), 0o644); err != nil {
				t.Fatal(err)
			}
			for i := range tc.waits {
				if tc.waits[i].rtn != nil {
					job := *tc.waits[i].rtn.Job
					job.OutputPath = outPath
					tc.waits[i].rtn = &wshrpc.CommandJobWaitRtnData{Job: &job, Tail: tc.waits[i].rtn.Tail}
				}
			}
			f := &fakeJobRPC{outPath: outPath, waits: tc.waits}
			f.install(t)
			stdout, stderr := captureJobOutput(t)
			t.Setenv("WAVETERM_BLOCKID", "blk")
			var code int
			var err error
			if tc.wait {
				code, err = jobWait("job-1")
			} else {
				code, err = jobRun([]string{"make", "test"}, 0, "", false)
			}
			if err != nil {
				t.Fatal(err)
			}
			if code != tc.wantCode {
				t.Fatalf("exit %d, want %d; stderr %q", code, tc.wantCode, stderr)
			}
			if stdout.String() != tc.wantStdout {
				t.Fatalf("stdout %q, want %q", stdout, tc.wantStdout)
			}
			if !strings.Contains(stderr.String(), tc.wantStderr) {
				t.Fatalf("stderr %q, want it naming %q", stderr, tc.wantStderr)
			}
			if tc.retried && (f.waitCalls < 2 || f.connects < 2) {
				t.Fatalf("%d waits on %d connects, want a retry on a new connection", f.waitCalls, f.connects)
			}
		})
	}
}

func TestJobRunStart(t *testing.T) {
	t.Run("an attached start sends its environment and timeout", func(t *testing.T) {
		f := &fakeJobRPC{waits: []fakeWait{runningWait}}
		f.install(t)
		captureJobOutput(t)
		t.Setenv("WAVETERM_BLOCKID", "blk")
		t.Setenv("JOB_RUN_TEST_VAR", "a=b")
		if _, err := jobRun([]string{"make test"}, 0, "10m", false); err != nil {
			t.Fatal(err)
		}
		cwd, _ := os.Getwd()
		got := f.started
		if got == nil || got.BlockId != "blk" || got.Cwd != cwd || got.Command != "make test" || !got.Owned || !got.Attach ||
			got.TimeoutMs != 600000 || got.Env["JOB_RUN_TEST_VAR"] != "a=b" {
			t.Fatalf("started %+v", got)
		}
	})
	t.Run("a background start prints the job and does not wait", func(t *testing.T) {
		f := &fakeJobRPC{outPath: "/out/job-1.log", waits: []fakeWait{runningWait}}
		f.install(t)
		stdout, _ := captureJobOutput(t)
		t.Setenv("WAVETERM_BLOCKID", "blk")
		code, err := jobRun([]string{"make", "bench"}, 0, "", true)
		if err != nil || code != 0 {
			t.Fatalf("exit %d, err %v", code, err)
		}
		if f.waitCalls != 0 || !f.started.Owned || f.started.Attach || f.started.TimeoutMs != 0 {
			t.Fatalf("%d waits, started %+v", f.waitCalls, f.started)
		}
		for _, want := range []string{"job-1", "/out/job-1.log", "end line"} {
			if !strings.Contains(stdout.String(), want) {
				t.Fatalf("stdout %q, want it naming %q", stdout, want)
			}
		}
	})
}

func TestJobRunScriptOnStdin(t *testing.T) {
	const script = "cd /tmp && echo \"$HOME\" 'a b'\nfor i in 1 2; do\n\techo \\$i\ndone\n"
	cases := []struct {
		name       string
		args       []string
		dashAt     int
		background bool
		want       string
		wantUnread bool
	}{
		{name: "waits on the script as written", dashAt: -1, want: script},
		{name: "starts it in the background as written", dashAt: -1, background: true, want: script},
		{name: "a command after -- leaves stdin unread", args: []string{"make test"}, dashAt: 0, want: "make test", wantUnread: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := &fakeJobRPC{waits: []fakeWait{runningWait}}
			f.install(t)
			captureJobOutput(t)
			stdin := setJobStdin(t, script)
			t.Setenv("WAVETERM_BLOCKID", "blk")
			if _, err := jobRun(tc.args, tc.dashAt, "", tc.background); err != nil {
				t.Fatal(err)
			}
			if f.started == nil || f.started.Command != tc.want || f.started.Attach == tc.background {
				t.Fatalf("started %+v, want command %q", f.started, tc.want)
			}
			if unread := stdin.Len() == len(script); unread != tc.wantUnread {
				t.Fatalf("stdin unread %v, want %v", unread, tc.wantUnread)
			}
		})
	}
}

func TestJobRunUsage(t *testing.T) {
	cases := []struct {
		name       string
		args       []string
		dashAt     int
		stdin      string
		timeout    string
		background bool
		wantErr    string
	}{
		{name: "no --", args: []string{"echo", "ran"}, dashAt: -1, stdin: "echo ran", wantErr: "--"},
		{name: "no -- and nothing on stdin", dashAt: -1, wantErr: "stdin"},
		{name: "no -- and only blank lines on stdin", dashAt: -1, stdin: " \n\t\r\n", wantErr: "stdin"},
		{name: "nothing after --", args: []string{}, dashAt: 0, wantErr: "command"},
		{name: "an argument before --", args: []string{"x", "echo ran"}, dashAt: 1, wantErr: `"x"`},
		{name: "a bad duration", args: []string{"echo ran"}, dashAt: 0, timeout: "10", wantErr: "--timeout"},
		{name: "a timeout below zero", args: []string{"echo ran"}, dashAt: 0, timeout: "-1m", wantErr: "--timeout"},
		{name: "a timeout on a background job", args: []string{"echo ran"}, dashAt: 0, timeout: "1m", background: true, wantErr: "--background"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			stdout, stderr := captureJobOutput(t)
			setJobStdin(t, tc.stdin)
			// no block, so a fallback would run the command
			t.Setenv("WAVETERM_BLOCKID", "")
			_, err := jobRun(tc.args, tc.dashAt, tc.timeout, tc.background)
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("err %v, want one naming %q", err, tc.wantErr)
			}
			if stdout.Len() != 0 || stderr.Len() != 0 {
				t.Fatalf("a usage error ran something: stdout %q stderr %q", stdout, stderr)
			}
		})
	}
}

func TestJobRunFallback(t *testing.T) {
	cases := []struct {
		name       string
		blockId    string
		jwt        string
		realRPC    bool // the real connect, which reads WAVETERM_JWT
		startErr   error
		background bool
		onStdin    bool // the script is on stdin, with no --
		wantWhy    string
	}{
		{name: "no block", wantWhy: "WAVETERM_BLOCKID"},
		{name: "a script on stdin", blockId: "blk", startErr: errors.New("refused"), onStdin: true, wantWhy: "refused"},
		{name: "no jwt", blockId: "blk", realRPC: true, wantWhy: "WAVETERM_JWT"},
		{name: "the start errors", blockId: "blk", startErr: errors.New("EC-TIME: timeout"), wantWhy: "EC-TIME"},
		{name: "a background start errors", blockId: "blk", startErr: errors.New("refused"), background: true, wantWhy: "refused"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if !tc.realRPC {
				(&fakeJobRPC{startErr: tc.startErr, waits: []fakeWait{runningWait}}).install(t)
			}
			stdout, stderr := captureJobOutput(t)
			t.Setenv("WAVETERM_BLOCKID", tc.blockId)
			t.Setenv(wshutil.WaveJwtTokenVarName, tc.jwt)
			dir := t.TempDir()
			t.Chdir(dir)
			const script = "echo ran > here.txt; echo out; echo err >&2; exit 3"
			args, dashAt := []string{script}, 0
			if tc.onStdin {
				args, dashAt = nil, -1
				setJobStdin(t, script+"\n")
			}
			code, err := jobRun(args, dashAt, "", tc.background)
			if err != nil {
				t.Fatal(err)
			}
			if code != 3 {
				t.Fatalf("exit %d, want 3; stderr %q", code, stderr)
			}
			if stdout.String() != "out\n" {
				t.Fatalf("stdout %q", stdout)
			}
			lines := strings.Split(strings.TrimSpace(stderr.String()), "\n")
			if len(lines) != 2 || !strings.Contains(lines[0], tc.wantWhy) || lines[1] != "err" {
				t.Fatalf("stderr %q, want one line naming %q, then the command's", stderr, tc.wantWhy)
			}
			if _, err := os.Stat(filepath.Join(dir, "here.txt")); err != nil {
				t.Fatalf("not run in the cwd: %v", err)
			}
		})
	}
}

func TestJobRunFallbackTimeoutKillsTree(t *testing.T) {
	captureJobOutput(t)
	t.Setenv("WAVETERM_BLOCKID", "")
	dir := t.TempDir()
	t.Chdir(dir)
	start := time.Now()
	// the subshell is a child the timeout must reach; it would write its marker after the timeout
	code, err := jobRun([]string{"(sleep 2; echo late > marker.txt) & sleep 30"}, 0, "500ms", false)
	if err != nil {
		t.Fatal(err)
	}
	if code != 124 {
		t.Fatalf("exit %d, want 124", code)
	}
	if took := time.Since(start); took > 10*time.Second {
		t.Fatalf("took %s to return after the timeout", took)
	}
	time.Sleep(3 * time.Second)
	if _, err := os.Stat(filepath.Join(dir, "marker.txt")); err == nil {
		t.Fatal("the child outlived the timeout")
	}
}
