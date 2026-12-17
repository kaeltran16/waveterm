// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/spf13/cobra"
	"github.com/wavetermdev/waveterm/pkg/util/shellutil"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wshrpc/wshclient"
	"github.com/wavetermdev/waveterm/pkg/wshutil"
)

var (
	jobChunkEffort string
	jobTotal       int
	jobCount       string
)

var jobCmd = &cobra.Command{
	Use:   "job",
	Short: "long commands Arc runs for an agent, outside its process",
}

var jobStartCmd = &cobra.Command{
	Use:   "start [--chunk <initiative> <chunk>] [--total <n> --count <substring>] -- <command>",
	Short: "run a command as an Arc job: it outlives this session, shows as a row, and its owner hears one line when it ends",
	Long: `Run a command as an Arc job. Arc runs it under bash in this directory, outside this agent's process, so it
survives the session or worker closing; an Arc restart kills it, and its owner hears that too.

One argument after -- is a bash script, run as written ('make && make test'). Several are one command and its
arguments, each passed as given (bash -c 'for i in 1 2; do echo $i; done').

The job shows as a row with its newest output line and elapsed time. With --total and --count, each output line
containing the substring counts one done, and the row shows a done/total bar and an ETA.

When it ends, its owner gets one line with the command, exit code, elapsed time and output tail: the agent that
started it, or with --chunk the initiative's conductor.`,
	RunE:                  jobStartRun,
	PreRunE:               preRunSetupRpcClient,
	DisableFlagsInUseLine: true,
}

var (
	jobRunTimeout    string
	jobRunBackground bool
)

var jobRunCmd = &cobra.Command{
	Use:   "run [--timeout <duration>] [--background] [-- <command>]",
	Short: "run a command as this worker's own Arc job and wait for it, printing its output and exiting with its code",
	Long: `Run a command as this worker's own Arc job: Arc runs it under bash in this directory, with this environment,
outside this agent's process, and stops it when the worker is stopped or closed.

The command comes one of two ways. After --, it is read as by wsh job start. With no --, all of stdin is one bash
script, run exactly as written, which needs no quoting under a quoted heredoc:

  wsh job run <<'ARC_JOB_EOF'
  make && make test
  ARC_JOB_EOF

It waits up to 4m30s. A command that ends by then prints its whole output and exits with its exit code: 124 when it
reached --timeout (a Go duration such as 10m), 137 when it was killed or stopped with its worker. One still running
prints its newest output and exits 75, naming the wsh job wait that continues the wait; if the worker ends its turn
instead, the job becomes its background job and its end line comes when it ends.

With --background it does not wait: it prints the job and its output file, and the end line comes when it ends.

When Arc cannot start the job, the command runs directly here, with the same --timeout.`,
	RunE:                  jobRunRun,
	DisableFlagsInUseLine: true,
}

var jobWaitCmd = &cobra.Command{
	Use:   "wait <jobid>",
	Short: "continue waiting on a job wsh job run started, as that wait does",
	Args:  cobra.ExactArgs(1),
	RunE: func(cmd *cobra.Command, args []string) error {
		return exitWith(jobWait(args[0]))
	},
	DisableFlagsInUseLine: true,
}

func init() {
	jobStartCmd.Flags().StringVar(&jobChunkEffort, "chunk", "", "the job belongs to this autonomous initiative's chunk (its label is the one argument before --)")
	jobStartCmd.Flags().IntVar(&jobTotal, "total", 0, "how many items the job does (with --count)")
	jobStartCmd.Flags().StringVar(&jobCount, "count", "", "each output line containing this counts one item done (with --total)")
	jobRunCmd.Flags().StringVar(&jobRunTimeout, "timeout", "", "kill the command past this long, as a Go duration (10m, 90s); not with --background")
	jobRunCmd.Flags().BoolVar(&jobRunBackground, "background", false, "do not wait: its end line comes when it ends")
	jobCmd.AddCommand(jobStartCmd)
	jobCmd.AddCommand(jobRunCmd)
	jobCmd.AddCommand(jobWaitCmd)
	rootCmd.AddCommand(jobCmd)
}

// jobStartData builds the start request from the args, where dashAt is the index of the first arg after `--` (-1 for
// none): the command is the args after it, and a --chunk label the one arg before it.
func jobStartData(args []string, dashAt int, effort string, total int, count, blockId, cwd string) (wshrpc.CommandJobStartData, error) {
	var data wshrpc.CommandJobStartData
	if blockId == "" {
		return data, errors.New("wsh job start runs for an agent, and this shell has no WAVETERM_BLOCKID (a job cannot start another job)")
	}
	command, err := commandAfterDash(args, dashAt, "wsh job start [flags] -- <command>")
	if err != nil {
		return data, err
	}
	before := args[:dashAt]
	var chunk string
	switch {
	case effort == "" && len(before) > 0:
		return data, fmt.Errorf("unexpected %q before --: a chunk label goes with --chunk <initiative>", before[0])
	case effort != "" && len(before) == 0:
		return data, errors.New("--chunk <initiative> needs its chunk label before --")
	case effort != "" && len(before) > 1:
		return data, fmt.Errorf("--chunk takes one chunk label, got %d: %s", len(before), strings.Join(before, " "))
	case effort != "":
		chunk = before[0]
	}
	return wshrpc.CommandJobStartData{
		BlockId: blockId, Cwd: cwd, Command: command, EffortOID: effort, Chunk: chunk, Total: total, Count: count,
	}, nil
}

// commandAfterDash is the command after `--`, where dashAt is the index of the first arg after it (-1 for none) and
// form the usage line naming where it goes.
func commandAfterDash(args []string, dashAt int, form string) (string, error) {
	if dashAt < 0 {
		return "", fmt.Errorf("put the command after --: %s", form)
	}
	command := bashCommand(args[dashAt:])
	if strings.TrimSpace(command) == "" {
		return "", errors.New("no command after --")
	}
	return command, nil
}

// jobRunCommand is the command of a job run: the args after `--`, or with no `--` the script on stdin, verbatim.
func jobRunCommand(args []string, dashAt int) (string, error) {
	if dashAt < 0 && len(args) == 0 {
		script, err := io.ReadAll(WrappedStdin)
		if err != nil {
			return "", fmt.Errorf("reading the command from stdin: %w", err)
		}
		if strings.TrimSpace(string(script)) == "" {
			return "", errors.New("no command: put it after --, or give a script on stdin")
		}
		return string(script), nil
	}
	command, err := commandAfterDash(args, dashAt, "wsh job run [--timeout <duration>] [--background] -- <command>")
	if err != nil {
		return "", err
	}
	if dashAt > 0 {
		return "", fmt.Errorf("unexpected %q before --: the command goes after it", args[0])
	}
	return command, nil
}

// bashCommand is what the job's bash -c runs: one arg is a script as written, several an argv, each arg quoted so the
// shell that received them already split it once and bash must not split it again
func bashCommand(argv []string) string {
	if len(argv) == 1 {
		return argv[0]
	}
	quoted := make([]string, len(argv))
	for i, a := range argv {
		quoted[i] = shellutil.HardQuote(a)
	}
	return strings.Join(quoted, " ")
}

func jobStartRun(cmd *cobra.Command, args []string) error {
	cwd, err := os.Getwd()
	if err != nil {
		return fmt.Errorf("reading the working directory: %w", err)
	}
	data, err := jobStartData(args, cmd.ArgsLenAtDash(), jobChunkEffort, jobTotal, jobCount, os.Getenv("WAVETERM_BLOCKID"), cwd)
	if err != nil {
		return err
	}
	rtn, err := wshclient.JobStartCommand(RpcClient, data, &wshrpc.RpcOpts{Timeout: 10000})
	if err != nil {
		return fmt.Errorf("starting the job: %w", err)
	}
	WriteStdout("job %s started\noutput: %s\n", rtn.JobId, rtn.OutputPath)
	return nil
}

// the exit codes a wait maps a job's end to, so a check that did not pass never reads as passed
const (
	exitStillRunning = 75 // EX_TEMPFAIL: the wait ended early, or the job went background
	exitTimedOut     = 124
	exitKilled       = 137
)

// the End values of a job record; pkg/jobs is out of a CGO-free wsh's reach
const (
	jobEndExited  = "exited"
	jobEndKilled  = "killed"
	jobEndTimeout = "timeout"
	jobEndStopped = "stopped"
)

// a wait call blocks up to 3 s on the server: give it room under wshrpc's 5 s
const jobWaitCallMs = 4500

// how long one wait lasts, and the pause before retrying a call that lost Arc; tests shorten them
var (
	jobWaitSlice = 4*time.Minute + 30*time.Second
	jobWaitRetry = time.Second
)

// a direct run's background children may hold its output pipes: the run ends this long after its shell does
const directPipeGrace = time.Second

// the refusals JobWaitCommand sends as text: Arc answered, so they are not retried
var jobWaitRefusals = []string{"belongs to another tab", "was started with wsh job start", "already delivered", "WAVETERM_BLOCKID", "waiting on job"}

// jobRPC is wavesrv as job run and job wait reach it; tests swap in a fake
var jobRPC = struct {
	connect func() error
	start   func(wshrpc.CommandJobStartData) (*wshrpc.CommandJobStartRtnData, error)
	wait    func(wshrpc.CommandJobWaitData) (*wshrpc.CommandJobWaitRtnData, error)
}{
	connect: func() error {
		jwt := os.Getenv(wshutil.WaveJwtTokenVarName)
		if jwt == "" {
			return fmt.Errorf("this shell has no %s", wshutil.WaveJwtTokenVarName)
		}
		return setupRpcClient(nil, jwt)
	},
	start: func(data wshrpc.CommandJobStartData) (*wshrpc.CommandJobStartRtnData, error) {
		return wshclient.JobStartCommand(RpcClient, data, &wshrpc.RpcOpts{Timeout: 10000})
	},
	wait: func(data wshrpc.CommandJobWaitData) (*wshrpc.CommandJobWaitRtnData, error) {
		return wshclient.JobWaitCommand(RpcClient, data, &wshrpc.RpcOpts{Timeout: jobWaitCallMs})
	},
}

func jobRunRun(cmd *cobra.Command, args []string) error {
	return exitWith(jobRun(args, cmd.ArgsLenAtDash(), jobRunTimeout, jobRunBackground))
}

// exitWith makes code wsh's exit code, unless err is a usage error.
func exitWith(code int, err error) error {
	if err != nil {
		return err
	}
	WshExitCode = code
	return nil
}

// jobRun starts command as the worker's owned job and waits on it, or runs it here when Arc cannot start it. It
// returns the exit code, or an error for a usage mistake, which runs nothing.
func jobRun(args []string, dashAt int, timeoutStr string, background bool) (int, error) {
	command, err := jobRunCommand(args, dashAt)
	if err != nil {
		return 0, err
	}
	timeout, err := parseJobTimeout(timeoutStr, background)
	if err != nil {
		return 0, err
	}
	cwd, err := os.Getwd()
	if err != nil {
		return 0, fmt.Errorf("reading the working directory: %w", err)
	}
	blockId := os.Getenv("WAVETERM_BLOCKID")
	if blockId == "" {
		return runDirect(command, timeout, "this shell has no WAVETERM_BLOCKID"), nil
	}
	if err := jobRPC.connect(); err != nil {
		return runDirect(command, timeout, fmt.Sprintf("connecting to Arc: %v", err)), nil
	}
	rtn, err := jobRPC.start(wshrpc.CommandJobStartData{
		BlockId: blockId, Cwd: cwd, Command: command, Owned: true, Attach: !background,
		TimeoutMs: timeout.Milliseconds(), Env: environMap(os.Environ()),
	})
	if err == nil && rtn == nil {
		err = errors.New("no job in the reply")
	}
	if err != nil {
		return runDirect(command, timeout, fmt.Sprintf("starting the job: %v", err)), nil
	}
	if background {
		WriteStdout("job %s started in the background\noutput: %s\nits end line comes when it ends\n", rtn.JobId, rtn.OutputPath)
		return 0, nil
	}
	return waitJob(rtn.JobId, blockId), nil
}

func parseJobTimeout(s string, background bool) (time.Duration, error) {
	if s == "" {
		return 0, nil
	}
	if background {
		return 0, errors.New("--timeout is for a command this waits on, not with --background")
	}
	d, err := time.ParseDuration(s)
	if err != nil || d <= 0 {
		return 0, fmt.Errorf("--timeout takes a Go duration above 0 (10m, 90s), got %q", s)
	}
	return d, nil
}

// environMap is env as a map. Windows' per-drive entries (=C:=C:\x) have no name and are left out.
func environMap(env []string) map[string]string {
	m := make(map[string]string, len(env))
	for _, kv := range env {
		k, v, ok := strings.Cut(kv, "=")
		if ok && k != "" {
			m[k] = v
		}
	}
	return m
}

// jobWait continues the wait on a job wsh job run started.
func jobWait(jobId string) (int, error) {
	blockId := os.Getenv("WAVETERM_BLOCKID")
	if blockId == "" {
		return 0, errors.New("a job is waited on by the agent that started it, and this shell has no WAVETERM_BLOCKID")
	}
	if err := jobRPC.connect(); err != nil {
		WriteStderr("wsh: connecting to Arc: %v\n", err)
		return 1, nil
	}
	return waitJob(jobId, blockId), nil
}

// waitJob waits on an attached job for at most jobWaitSlice, in calls that each block a few seconds on the server,
// and returns the exit code. The rpc client is connected; a call that loses Arc reconnects and retries.
func waitJob(jobId, blockId string) int {
	deadline := time.Now().Add(jobWaitSlice)
	connected := true
	var running *wshrpc.CommandJobWaitRtnData
	var lost error
	for {
		rtn, err := waitJobOnce(&connected, jobId, blockId)
		if err == nil && rtn.Job.End != "" {
			return jobEnded(rtn.Job)
		}
		if err == nil {
			running, lost = rtn, nil
		} else if code, refused := jobWaitRefused(jobId, err); refused {
			return code
		} else {
			lost, connected = err, false
		}
		if !time.Now().Before(deadline) {
			break
		}
		if lost != nil {
			time.Sleep(min(jobWaitRetry, time.Until(deadline)))
		}
	}
	if lost != nil {
		WriteStderr("wsh: lost Arc waiting on job %s: %v\n", jobId, lost)
		return 1
	}
	tail := running.Tail
	if tail != "" && !strings.HasSuffix(tail, "\n") {
		tail += "\n"
	}
	WriteStdout("%s", tail)
	WriteStderr("wsh: job %s still runs after %s: continue the wait with `wsh job wait %s`; if this turn ends instead, its end line comes when it ends\n", jobId, jobWaitSlice, jobId)
	return exitStillRunning
}

func waitJobOnce(connected *bool, jobId, blockId string) (*wshrpc.CommandJobWaitRtnData, error) {
	if !*connected {
		if err := jobRPC.connect(); err != nil {
			return nil, err
		}
		*connected = true
	}
	rtn, err := jobRPC.wait(wshrpc.CommandJobWaitData{JobId: jobId, BlockId: blockId})
	if err == nil && (rtn == nil || rtn.Job == nil) {
		err = errors.New("no job in the reply")
	}
	return rtn, err
}

// jobWaitRefused prints a refusal and returns its exit code, or false for an error that lost Arc.
func jobWaitRefused(jobId string, err error) (int, bool) {
	msg := err.Error()
	if strings.Contains(msg, "went background") {
		WriteStderr("wsh: job %s went background: its end line comes when it ends\n", jobId)
		return exitStillRunning, true
	}
	for _, r := range jobWaitRefusals {
		if strings.Contains(msg, r) {
			WriteStderr("wsh: %v\n", err)
			return 1, true
		}
	}
	return 0, false
}

// jobEnded prints an ended job's whole output and returns the exit code its end maps to.
func jobEnded(job *waveobj.Job) int {
	out, err := os.ReadFile(job.OutputPath)
	if err != nil {
		WriteStderr("wsh: reading job %s's output: %v\n", job.OID, err)
	}
	WrappedStdout.Write(out)
	switch job.End {
	case jobEndExited:
		return job.ExitCode
	case jobEndTimeout:
		WriteStderr("wsh: job %s timed out after %s and was killed\n", job.OID, time.Duration(job.TimeoutMs)*time.Millisecond)
		return exitTimedOut
	case jobEndKilled:
		WriteStderr("wsh: job %s was killed from its row\n", job.OID)
		return exitKilled
	case jobEndStopped:
		WriteStderr("wsh: job %s was stopped with its worker\n", job.OID)
		return exitKilled
	default:
		WriteStderr("wsh: job %s ended %q, with no exit code\n", job.OID, job.End)
		return 1
	}
}

// runDirect runs command in this process, for when Arc cannot run it as a job, and returns its exit code. At timeout
// (0: none) its whole tree is killed.
func runDirect(command string, timeout time.Duration, why string) int {
	WriteStderr("wsh: running the command here, not as an Arc job: %s\n", why)
	c, err := directShell(command)
	if err != nil {
		WriteStderr("wsh: %v\n", err)
		return 1
	}
	c.Stdout, c.Stderr = WrappedStdout, WrappedStderr
	c.WaitDelay = directPipeGrace
	tree, err := startDirectTree(c)
	if err != nil {
		WriteStderr("wsh: starting the command: %v\n", err)
		return 1
	}
	defer tree.close()
	done := make(chan error, 1)
	go func() { done <- c.Wait() }()
	var expired <-chan time.Time
	if timeout > 0 {
		timer := time.NewTimer(timeout)
		defer timer.Stop()
		expired = timer.C
	}
	select {
	case err := <-done:
		return directExitCode(c, err)
	case <-expired:
		tree.kill()
		<-done
		WriteStderr("wsh: the command timed out after %s and was killed\n", timeout)
		return exitTimedOut
	}
}

func directExitCode(c *exec.Cmd, err error) int {
	if c.ProcessState == nil {
		WriteStderr("wsh: running the command: %v\n", err)
		return 1
	}
	if code := c.ProcessState.ExitCode(); code >= 0 {
		return code
	}
	// ended by a signal
	return exitKilled
}
