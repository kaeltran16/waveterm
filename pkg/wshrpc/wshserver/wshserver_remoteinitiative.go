// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"

	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
)

// RemoteInitiative applies one of the owner's three phone actions to an initiative, with the desk's effect. The phone's
// Stop only answers a check-in.
func RemoteInitiative(ctx context.Context, effortOID, action string) error {
	switch action {
	case effortauto.Action_KeepGoing, effortauto.Action_Stop, effortauto.Action_Ack:
	default:
		return fmt.Errorf("EC-AUTO-ACTION: the phone cannot %q an initiative", action)
	}
	_, err := actOnAutonomy(ctx, effortstore.BareOID(effortOID), action, effortauto.Facts{CheckInOnly: true}, firstWindowWorkspace, nil)
	return err
}
