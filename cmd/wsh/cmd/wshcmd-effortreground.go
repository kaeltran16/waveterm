// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"fmt"
	"os"

	"github.com/spf13/cobra"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wshrpc/wshclient"
	"github.com/wavetermdev/waveterm/pkg/wshutil"
)

var effortRegroundInject bool

// effortRegroundCmd prints a handed-off conductor's opening after a compaction. It runs from a SessionStart hook in
// every Claude session, so it is silent and succeeds everywhere else: outside Wave and outside such a conductor.
var effortRegroundCmd = &cobra.Command{
	Use:           "reground",
	Short:         "print the conductor's opening after a compaction (nothing outside a handed-off conductor)",
	Args:          cobra.NoArgs,
	Hidden:        true,
	SilenceErrors: true,
	SilenceUsage:  true,
	RunE:          effortRegroundRun,
}

func effortRegroundRun(cmd *cobra.Command, args []string) error {
	jwt := os.Getenv(wshutil.WaveJwtTokenVarName)
	if jwt == "" || setupRpcClient(nil, jwt) != nil {
		return nil
	}
	oref, err := resolveBlockArg()
	if err != nil {
		return nil
	}
	rtn, err := wshclient.EffortRegroundCommand(RpcClient, wshrpc.CommandEffortRegroundData{BlockORef: oref.String()}, &wshrpc.RpcOpts{Timeout: 5000})
	if err != nil || rtn.Text == "" {
		return nil
	}
	if !effortRegroundInject {
		fmt.Println(rtn.Text)
		return nil
	}
	out, err := sessionStartPayload(rtn.Text)
	if err != nil {
		return nil
	}
	fmt.Println(string(out))
	return nil
}

func init() {
	effortRegroundCmd.Flags().BoolVar(&effortRegroundInject, "inject", false, "emit the opening as a Claude Code SessionStart hook's added context")
	effortCmd.AddCommand(effortRegroundCmd)
}
