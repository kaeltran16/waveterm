// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"

	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// EffortChangeMapCommand is declared ahead of its implementation so the report's views can build on its types.
func (ws *WshServer) EffortChangeMapCommand(ctx context.Context, data wshrpc.CommandEffortChangeMapData) (*wshrpc.EffortChangeMap, error) {
	return nil, errors.New("the change map is not built yet")
}
