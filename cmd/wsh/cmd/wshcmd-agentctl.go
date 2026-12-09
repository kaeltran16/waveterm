// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"time"

	"github.com/spf13/cobra"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wshrpc/wshclient"
)

// agentCtlTimeout is the stream's RPC ceiling: it lives as long as the agent session that holds it.
const agentCtlTimeout = 30 * 24 * time.Hour

// agentCtlMaxDroppedBytes bounds a dropped prompt read from stdin: a prompt is far smaller
const agentCtlMaxDroppedBytes = 1 << 20

var agentCtlDropped bool

var agentCtlCmd = &cobra.Command{
	Use:                   "agentctl",
	Short:                 "stream the cockpit's prompts for this block's agent session, one JSON line each (the Claude mod, the pi extension)",
	Args:                  cobra.NoArgs,
	RunE:                  agentCtlRun,
	PreRunE:               preRunSetupRpcClient,
	Hidden:                true,
	DisableFlagsInUseLine: true,
}

func init() {
	agentCtlCmd.Flags().BoolVar(&agentCtlDropped, "dropped", false, "type the prompt on stdin, which the session refused from the stream, into this block's terminal")
	rootCmd.AddCommand(agentCtlCmd)
}

func agentCtlRun(cmd *cobra.Command, args []string) error {
	oref, err := resolveBlockArg()
	if err != nil {
		return fmt.Errorf("resolving block: %w", err)
	}
	if agentCtlDropped {
		// stdin, not argv: a prompt can run past Windows' 32 K command line
		raw, err := io.ReadAll(io.LimitReader(os.Stdin, agentCtlMaxDroppedBytes))
		if err != nil {
			return fmt.Errorf("agentctl --dropped for block %s: reading the prompt from stdin: %w", oref.OID, err)
		}
		data := wshrpc.CommandAgentPromptData{BlockId: oref.OID, Text: string(raw), Dropped: true}
		if err := wshclient.AgentPromptCommand(RpcClient, data, nil); err != nil {
			return fmt.Errorf("agentctl --dropped for block %s: %w", oref.OID, err)
		}
		return nil
	}
	msgs := wshclient.AgentControlCommand(RpcClient, wshrpc.CommandAgentControlData{ORef: oref.String()}, &wshrpc.RpcOpts{Timeout: agentCtlTimeout.Milliseconds()})
	out := json.NewEncoder(os.Stdout)
	for msg := range msgs {
		if msg.Error != nil {
			return msg.Error
		}
		if err := out.Encode(msg.Response); err != nil {
			return fmt.Errorf("writing a prompt: %w", err)
		}
	}
	return nil
}
