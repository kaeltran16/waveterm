// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"
	"time"

	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// landInitiative is the initiative's final merge. A var so a test can script the land's outcome.
var landInitiative = orchestrate.LandInitiative

// EffortMergeCommand is the final Merge of an initiative on the branch landing: its branch lands into main
// through the run land, from review only (a held merge stays in review, so Retry is another Merge). The outcome
// is saved on Autonomy.Merge; a landed one finishes the initiative. Like LandRunCommand it runs detached from
// the caller's budget: it re-runs Check and Verify, and a merge cut off halfway would leave the checkout mid-merge.
func (ws *WshServer) EffortMergeCommand(ctx context.Context, data wshrpc.CommandEffortMergeData) (*waveobj.RunLand, error) {
	oid := effortstore.BareOID(data.EffortOID)
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		return nil, err
	}
	a := e.Autonomy
	if a == nil {
		return nil, fmt.Errorf("initiative %s is not autonomous, so it has no branch to merge", oid)
	}
	if a.State != waveobj.EffortAuto_Review {
		return nil, fmt.Errorf("initiative %s is %s; only one in review merges", oid, a.State)
	}
	if a.Branch == "" {
		return nil, fmt.Errorf("initiative %s lands on main, so it has no branch to merge", oid)
	}
	lctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), orchestrate.LandTimeout)
	defer cancel()
	land, err := landInitiative(lctx, e.Title, a.Branch)
	if err != nil {
		return nil, err
	}
	if err := effortstore.Update(lctx, oid, func(cur *waveobj.Effort) error {
		if cur.Autonomy == nil || cur.Autonomy.State != waveobj.EffortAuto_Review {
			return fmt.Errorf("initiative %s left review while it merged", oid)
		}
		cur.Autonomy.Merge = land
		if land.State != orchestrate.LandState_Landed {
			return nil
		}
		cur.Autonomy.State = waveobj.EffortAuto_Done
		return jarvis.ApplyEffortOps(cur, []wshrpc.EffortOp{{Op: "setStatus", Status: "done"}}, "its branch merged into main", time.Now().UnixMilli())
	}); err != nil {
		return nil, fmt.Errorf("saving the merge of initiative %s: %w", oid, err)
	}
	return land, nil
}
