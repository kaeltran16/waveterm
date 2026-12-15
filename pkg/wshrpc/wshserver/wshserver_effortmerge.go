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

// EffortMergeCommand merges an initiative's branch into main through the run land: the conductor's branch, from review
// only (a held merge stays in review, so Retry is another Merge), or the one Make manual kept. saveMerge records the
// outcome. Like LandRunCommand it runs detached from the caller's budget: it re-runs Check and Verify, and a merge cut
// off halfway would leave the checkout mid-merge.
func (ws *WshServer) EffortMergeCommand(ctx context.Context, data wshrpc.CommandEffortMergeData) (*waveobj.RunLand, error) {
	oid := effortstore.BareOID(data.EffortOID)
	// held until the land has removed the branch and its tree
	release, err := claimBranch(oid, branchOp_Merge)
	if err != nil {
		return nil, err
	}
	defer release()
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		return nil, err
	}
	branch, err := mergeableBranch(e)
	if err != nil {
		return nil, err
	}
	lctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), orchestrate.LandTimeout)
	defer cancel()
	project := func() (string, error) { return initiativeProjectPath(e.Project) }
	return landInitiative(lctx, e.Title, branch, project, func(land *waveobj.RunLand) error {
		err := effortstore.Update(lctx, oid, func(cur *waveobj.Effort) error {
			return saveMerge(cur, branch, land)
		})
		if err != nil {
			return fmt.Errorf("saving the merge of initiative %s: %w", oid, err)
		}
		return nil
	})
}

// mergeableBranch is the branch a Merge of e lands: its conductor's in review, else the kept one.
func mergeableBranch(e *waveobj.Effort) (string, error) {
	a := e.Autonomy
	switch {
	// a live conductor's branch is not for merging, whatever else is kept
	case a != nil && a.Branch != "" && a.State != waveobj.EffortAuto_Review:
		return "", fmt.Errorf("initiative %s is %s; only one in review merges", e.OID, a.State)
	case a != nil && a.Branch != "":
		return a.Branch, nil
	case e.KeptBranch != nil:
		return e.KeptBranch.Branch, nil
	case a == nil:
		return "", fmt.Errorf("initiative %s is not autonomous and keeps no branch, so it has none to merge", e.OID)
	}
	return "", fmt.Errorf("initiative %s lands on main, so it has no branch to merge", e.OID)
}

// saveMerge records the land of branch on e. The conductor's, landed, finishes the initiative; a kept one, landed, is
// no longer kept, and the initiative's status is the user's. Make manual during the land moves the branch from the
// first to the second, so the record is read here and not before it.
func saveMerge(e *waveobj.Effort, branch string, land *waveobj.RunLand) error {
	landed, now := land.State == orchestrate.LandState_Landed, time.Now().UnixMilli()
	if a := e.Autonomy; a != nil && a.State == waveobj.EffortAuto_Review && a.Branch == branch {
		a.Merge = land
		if !landed {
			return nil
		}
		a.State = waveobj.EffortAuto_Done
		return jarvis.ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setStatus", Status: "done"}}, "its branch merged into main", now)
	}
	kept := e.KeptBranch != nil && e.KeptBranch.Branch == branch
	if !landed {
		if !kept {
			return fmt.Errorf("initiative %s no longer has %s to merge", e.OID, branch)
		}
		e.KeptBranch.Merge = land
		return nil
	}
	// not kept when Make manual read git after the merge and before this: main has the work either way
	if kept {
		e.KeptBranch = nil
	}
	e.Notes = append(e.Notes, waveobj.EffortNote{Ts: now, Text: "kept branch " + branch + " merged into main"})
	return nil
}
