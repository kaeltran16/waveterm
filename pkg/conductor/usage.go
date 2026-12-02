// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"

	"github.com/wavetermdev/waveterm/pkg/baseds"
)

// noteUsage reads the rate limits of one claude status: a window at 100 puts the auto initiatives in usage.
func noteUsage(ctx context.Context, data *baseds.AgentStatusData) {}

// usageTick returns usage-held initiatives to auto once their window has reset.
func usageTick(ctx context.Context) {}
