// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"

	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func (ws *WshServer) EffortAutoCommand(ctx context.Context, data wshrpc.CommandEffortAutoData) (*wshrpc.CommandEffortMutateRtnData, error) {
	return nil, errors.New("EC-NOT-BUILT: initiative autonomy is not built yet")
}
