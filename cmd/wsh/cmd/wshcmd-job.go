// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/spf13/cobra"
	"github.com/wavetermdev/waveterm/pkg/util/shellutil"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wshrpc/wshclient"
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

func init() {
	jobStartCmd.Flags().StringVar(&jobChunkEffort, "chunk", "", "the job belongs to this autonomous initiative's chunk (its label is the one argument before --)")
	jobStartCmd.Flags().IntVar(&jobTotal, "total", 0, "how many items the job does (with --count)")
	jobStartCmd.Flags().StringVar(&jobCount, "count", "", "each output line containing this counts one item done (with --total)")
	jobCmd.AddCommand(jobStartCmd)
	rootCmd.AddCommand(jobCmd)
}

// jobStartData builds the start request from the args, where dashAt is the index of the first arg after `--` (-1 for
// none): the command is the args after it, and a --chunk label the one arg before it.
func jobStartData(args []string, dashAt int, effort string, total int, count, blockId, cwd string) (wshrpc.CommandJobStartData, error) {
	var data wshrpc.CommandJobStartData
	if blockId == "" {
		return data, errors.New("wsh job start runs for an agent, and this shell has no WAVETERM_BLOCKID (a job cannot start another job)")
	}
	if dashAt < 0 {
		return data, errors.New("put the command after --: wsh job start [flags] -- <command>")
	}
	command := bashCommand(args[dashAt:])
	if strings.TrimSpace(command) == "" {
		return data, errors.New("no command after --")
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
