// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func (ws *WshServer) EffortMergeCommand(ctx context.Context, data wshrpc.CommandEffortMergeData) (*waveobj.RunLand, error) {
	return nil, errors.New("EC-NOT-BUILT: the initiative's final merge is not built yet")
}
