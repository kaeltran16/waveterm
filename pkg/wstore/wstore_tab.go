// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wstore

import (
	"context"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

// GetAllTabsShared is every tab, for a caller that only reads: the tabs are shared, not copies (see selectShared).
func GetAllTabsShared(ctx context.Context) ([]*waveobj.Tab, error) {
	return selectShared[*waveobj.Tab](ctx, `SELECT oid, version FROM db_tab`)
}
