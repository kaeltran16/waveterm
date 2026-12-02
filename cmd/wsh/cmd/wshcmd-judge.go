// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"fmt"
	"strings"

	"github.com/spf13/cobra"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wshrpc/wshclient"
)

const judgeAgainWord = "again"

var judgeCmd = &cobra.Command{
	Use:   "judge [again] [line...]",
	Short: "start /judge: a fresh session checks this agent's last proposal and the verdict lands in the Judge tab",
	Long: "The arc mod runs this for /judge. Put -- before the line when it may start with a dash. " +
		"A first word of \"again\" re-judges the earlier verdict, the rest of the line being the user's pushback.",
	Args: cobra.ArbitraryArgs,
	// runs after cobra has validated the arguments
	PreRunE: preRunSetupRpcClient,
	RunE:    judgeRun,
}

func init() {
	rootCmd.AddCommand(judgeCmd)
}

func judgeRun(cmd *cobra.Command, args []string) error {
	oref, err := resolveBlockArg()
	if err != nil {
		return err
	}
	send := func(data wshrpc.CommandJudgeStartData) error {
		_, err := wshclient.JudgeStartCommand(RpcClient, data, &wshrpc.RpcOpts{Timeout: runsReadTimeoutMs})
		return err
	}
	if err := judgeStart(oref.OID, args, send); err != nil {
		return err
	}
	fmt.Println("judge started")
	return nil
}

// judgeStart hands the caller's block and what the user typed to send. a first argument of "again" is the keyword;
// the other arguments are the line, joined as typed words.
func judgeStart(blockId string, args []string, send func(wshrpc.CommandJudgeStartData) error) error {
	data := wshrpc.CommandJudgeStartData{BlockId: blockId}
	if len(args) > 0 && args[0] == judgeAgainWord {
		data.Again = true
		args = args[1:]
	}
	data.Line = strings.Join(args, " ")
	return send(data)
}
