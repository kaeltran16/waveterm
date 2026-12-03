// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"time"

	"github.com/wavetermdev/waveterm/pkg/remotemode"
)

// fixtureChat is every kind of chat the remote-chat scenario opens, with an otherwise empty list
const fixtureChat = "chat"

// exitingTab's agent exits once it is sent anything, so its chat ends while it is open
const exitingTab = "fx-leaving"

const planText = `# Split the ingest worker

1. Move the retry queue into its own process.
2. Point the dashboard at the new metrics.

Nothing is deployed until you approve the **second** step, and the old worker keeps running until the last batch is in.`

// chatAgents holds one agent per kind of chat.
func chatAgents(now time.Time) []fixtureAgent {
	ago := func(d time.Duration) int64 { return now.Add(-d).UnixMilli() }
	const restart = "ssh deploy@siem-236 'sudo systemctl restart ingest'"
	return []fixtureAgent{
		{transcript: "vault-sync", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-vault-sync", Name: "vault-sync", Project: "arc_vault", Runtime: "pi",
			State: remotemode.PhoneIdle, Since: ago(6 * time.Minute), Line: "Moved the 3 stale notes to archive/ and pushed. Anything else?",
		}},
		{transcript: "phone-chat", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-phone-chat", Name: "phone-chat", Project: "waveterm", Runtime: "claude",
			State: remotemode.PhoneWorking, Since: ago(time.Minute), Line: "Running node scripts/cdp/verify.mjs remote-phone",
		}},
		{transcript: "siem-deploy", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-siem-deploy", Name: "siem-deploy", Project: "siem", Runtime: "claude",
			State: remotemode.PhonePermission, Since: ago(4 * time.Minute), Line: "Wants to run: " + restart,
			Permission: &remotemode.PermissionAsk{Id: "fx-perm-restart", Kind: "command", Tool: "Bash", Text: restart},
		}},
		{transcript: "docs-worker", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-ingest-plan", Name: "ingest-plan", Project: "siem", Runtime: "claude",
			State: remotemode.PhonePermission, Since: ago(2 * time.Minute), Line: "Wants its plan approved",
			Permission: &remotemode.PermissionAsk{Id: "fx-perm-plan", Kind: "plan", Tool: "ExitPlanMode", Text: planText},
		}},
		// two prompts at once, which only the desk's terminal tells apart
		{transcript: "siem-deploy", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-two-prompts", Name: "two-prompts", Project: "siem", Runtime: "claude",
			State: remotemode.PhonePermission, Since: ago(5 * time.Minute), Line: "Wants approval · answer it at the desk",
		}},
		{transcript: "docs-worker", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-docs-worker", Name: "docs-worker", Project: "waveterm", Runtime: "claude",
			State: remotemode.PhoneInput, Since: ago(3 * time.Minute), Line: "Drafted the Access policy section with the one-email rule:",
		}},
		{transcript: "vault-sync", PhoneAgent: remotemode.PhoneAgent{
			Tab: exitingTab, Name: "leaving", Project: "arc_vault", Runtime: "pi",
			State: remotemode.PhoneIdle, Since: ago(8 * time.Minute), Line: "Moved the 3 stale notes to archive/ and pushed. Anything else?",
		}},
		// a run's lead, its transcript holding one of every kind of row
		{transcript: "transcript-kinds", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-kinds", Name: "kinds", Project: "waveterm", Runtime: "claude", Lead: true,
			State: remotemode.PhoneWorking, Since: ago(time.Minute), Line: "Running List the batches",
		}},
		// a run's lead whose chat opens past its brief, on a message the person typed
		{transcript: "phone-chat", cut: true, PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-long-lead", Name: "long-lead", Project: "waveterm", Runtime: "claude", Lead: true,
			State: remotemode.PhoneWorking, Since: ago(time.Minute), Line: "Running node scripts/cdp/verify.mjs remote-phone",
		}},
	}
}
