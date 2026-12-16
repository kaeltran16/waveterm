// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"

	"github.com/wavetermdev/waveterm/pkg/conductor"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// ConductorCloseCheckCommand tells the window what closing a conductor's tab would do.
func (ws *WshServer) ConductorCloseCheckCommand(ctx context.Context, data wshrpc.CommandConductorCloseCheckData) (*wshrpc.CommandConductorCloseCheckRtnData, error) {
	outcome, state, err := conductor.CloseOutcome(ctx, data.TabId)
	if err != nil {
		return nil, fmt.Errorf("reading what the close does to the initiative: %w", err)
	}
	return &wshrpc.CommandConductorCloseCheckRtnData{Outcome: outcome, State: state}, nil
}
