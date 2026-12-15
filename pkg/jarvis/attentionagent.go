// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jarvis

// Kinds for what waits on the human outside a dag or a run's outcome. Keys are stable across polls.
//
//	agent-permission  key permission:<block oref>
//	  text: what is asked, in one line ("Allow this command? git commit -m ...", "Allow an edit to main.go?")
//	  action: Answer
//	agent-trust       key trust:<block oref>
//	  text: "Claude asks whether you trust this folder"; the folder is in Why
//	  action: Open
//	agent-dialog      key dialog:<block oref>
//	  text: "Waiting at a prompt in its terminal"
//	  action: Open
//	chunk-blocked     key chunk:effort:<oid>:<label>
//	  text: the chunk's label; Source is the initiative's title, Why what it needs
//	  action: Open
//
// The three agent kinds always set ORef to tab:<id>, and take channel, run, source and initiative as an ask does.
const (
	AttentionAgentPermission = "agent-permission"
	AttentionAgentTrust      = "agent-trust"
	AttentionAgentDialog     = "agent-dialog"
	AttentionChunkBlocked    = "chunk-blocked"
)
