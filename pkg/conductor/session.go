// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"

	"github.com/wavetermdev/waveterm/pkg/baseds"
)

// noteSession reads one agent status for the conductor's session: idle flushes owed lines, the context share
// drives compaction, a mid-turn exit is owed a restart line.
func noteSession(ctx context.Context, data *baseds.AgentStatusData) {}

// sessionTick retries refused restarts, restarts conductors owed lines after an Arc start, and stops idle ones.
func sessionTick(ctx context.Context) {}
