// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"

	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// ConductorCloseCheckCommand tells the window what closing a conductor's tab would do.
func (ws *WshServer) ConductorCloseCheckCommand(ctx context.Context, data wshrpc.CommandConductorCloseCheckData) (*wshrpc.CommandConductorCloseCheckRtnData, error) {
	return nil, fmt.Errorf("EC-CLOSE-NOTBUILT: the conductor close check is not built yet")
}
