// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// SetWorkStampCommand writes a block's edit or commit stamp only when it is newer than the stored one: the per-tool
// hooks run in the background, so a slow one lands after a later one's stamp and would roll it back. The branch is
// written or cleared only with the commit ts it belongs to.
func (ws *WshServer) SetWorkStampCommand(ctx context.Context, data wshrpc.CommandSetWorkStampData) error {
	changed, err := wstore.WithTxRtn(ctx, func(tx *wstore.TxWrap) (bool, error) {
		obj, _ := wstore.DBGetORef(tx.Context(), data.ORef)
		if obj == nil {
			return false, wstore.ErrNotFound
		}
		stored := waveobj.GetMeta(obj)
		meta := waveobj.MetaMapType{}
		if data.EditTs > metaTs(stored, waveobj.MetaKey_AgentLastEditTs) {
			meta[waveobj.MetaKey_AgentLastEditTs] = data.EditTs
		}
		if data.CommitTs > metaTs(stored, waveobj.MetaKey_AgentLastCommitTs) {
			meta[waveobj.MetaKey_AgentLastCommitTs] = data.CommitTs
			meta[waveobj.MetaKey_AgentLastCommitBranch] = nil
			if data.CommitBranch != "" {
				meta[waveobj.MetaKey_AgentLastCommitBranch] = data.CommitBranch
			}
		}
		if len(meta) == 0 {
			return false, nil
		}
		return wstore.UpdateObjectMeta(tx.Context(), data.ORef, meta, false)
	})
	if err != nil {
		return fmt.Errorf("work stamp for %s: %w", data.ORef, err)
	}
	if changed {
		wcore.SendWaveObjUpdate(data.ORef)
	}
	return nil
}

// metaTs reads a stored stamp: a float64 once round-tripped through JSON, an int64 as a write left it
func metaTs(meta waveobj.MetaMapType, key string) int64 {
	switch v := meta[key].(type) {
	case float64:
		return int64(v)
	case int64:
		return v
	}
	return 0
}
