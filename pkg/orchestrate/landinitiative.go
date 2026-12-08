// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"fmt"
	"strings"

	"github.com/wavetermdev/waveterm/pkg/gitinfo"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// initiativeRetry is what lands an initiative's branch again once a hold is cleared.
const initiativeRetry = "Merge on the initiative's card"

// LandInitiative merges an initiative's branch (wave/init-<oid8>) into the project's default branch through the
// run land: the same holds, re-run of Check and Verify, --no-ff merge and refusal reasons, then the branch's tree
// and the branch are removed. Check and Verify are those of the newest run that landed on the branch; a branch no
// run landed on has none to re-run, and is refused. title names the merge commit.
func LandInitiative(ctx context.Context, title, branch string) (*waveobj.RunLand, error) {
	key, ok := strings.CutPrefix(branch, "wave/")
	if !ok || key == "" {
		return nil, fmt.Errorf("%q is not an initiative branch", branch)
	}
	landLocks.Lock(key)
	defer landLocks.Unlock(key)
	run, err := newestLandedRun(ctx, branch)
	if err != nil {
		return nil, err
	}
	if run == nil {
		return nil, fmt.Errorf("no run has landed on %s, so it has no Check or Verify to merge it with", branch)
	}
	g, err := wstore.GetDag(ctx, run.DagORef)
	if err != nil {
		return nil, fmt.Errorf("loading the plan of run %s, the newest to land on %s: %w", run.ID, branch, err)
	}
	ch, err := wstore.DBMustGet[*waveobj.Channel](ctx, run.ChannelOID)
	if err != nil {
		return nil, fmt.Errorf("loading the project of run %s: %w", run.ID, err)
	}
	project := ch.ProjectPath
	if _, err := WorktreeHeadCommit(ctx, project, key); err != nil {
		return nil, fmt.Errorf("reading %s: %w", branch, err)
	}
	base, err := InitiativeBase(ctx, project)
	if err != nil {
		return nil, err
	}
	fork, err := git(ctx, project, "merge-base", base, branch)
	if err != nil {
		return nil, fmt.Errorf("finding where %s forked from %s: %w", branch, base, err)
	}
	return landBranch(ctx, &branchLand{
		run: &waveobj.Run{ID: key, Goal: title, ProjectPath: project, LandPath: laneTree(ctx, project, key),
			BaseBranch: base, BaseCommit: fork},
		// no Final commit: Check and Verify always re-run on the whole initiative
		g:     &waveobj.TaskGroup{OID: key, Title: title, Check: g.Check, Verify: g.Verify},
		what:  branch,
		retry: initiativeRetry,
	}), nil
}

// newestLandedRun is the last run to land on branch, nil when none has.
func newestLandedRun(ctx context.Context, branch string) (*waveobj.Run, error) {
	runs, err := wstore.GetRunsByLandState(ctx, LandState_Landed)
	if err != nil {
		return nil, fmt.Errorf("listing landed runs: %w", err)
	}
	var newest *waveobj.Run
	for _, r := range runs {
		if r.BaseBranch == branch && r.DagORef != "" && (newest == nil || r.CompletedTs > newest.CompletedTs) {
			newest = r
		}
	}
	return newest, nil
}

// InitiativeBase is the project's default branch, the one its initiative branches fork from and land into.
func InitiativeBase(ctx context.Context, project string) (string, error) {
	name, err := gitinfo.DefaultBranch(ctx, project)
	if err != nil {
		return "", fmt.Errorf("reading the project's default branch: %w", err)
	}
	name = strings.TrimPrefix(name, "origin/")
	if name == "" {
		return "", fmt.Errorf("the project at %s has no main or master branch to merge into", project)
	}
	if _, err := git(ctx, project, "show-ref", "--verify", "-q", "refs/heads/"+name); err != nil {
		return "", fmt.Errorf("the project at %s has no local %s branch to merge into", project, name)
	}
	return name, nil
}
