// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"fmt"
	"log"
	"strings"

	"github.com/wavetermdev/waveterm/pkg/gitinfo"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// initiativeRetry is what lands an initiative's branch again once a hold is cleared.
const initiativeRetry = "Merge on the initiative's card"

// LandInitiative merges an initiative's branch (wave/init-<oid8>) into the project's default branch through the
// run land: the same holds, re-run of Check and Verify, --no-ff merge and refusal reasons, then the branch's tree
// and the branch are removed. Check and Verify are those of the newest planned run that landed on the branch, none
// when only quick runs or no run landed on it. The project is the newest landed run's; ownProject, the initiative's,
// is read only when no run landed, so an initiative whose project is no longer registered still lands its runs' work.
// title names the merge commit. save records the outcome, and the tree and branch go only after it: a retry of a land
// that was not saved reads the branch to find it already merged.
func LandInitiative(ctx context.Context, title, branch string, ownProject func() (string, error), save func(*waveobj.RunLand) error) (*waveobj.RunLand, error) {
	key, ok := strings.CutPrefix(branch, "wave/")
	if !ok || key == "" {
		return nil, fmt.Errorf("%q is not an initiative branch", branch)
	}
	landLocks.Lock(key)
	defer landLocks.Unlock(key)
	run, planned, err := newestLandedRuns(ctx, branch)
	if err != nil {
		return nil, err
	}
	var check, verify string
	if planned != nil {
		g, err := wstore.GetDag(ctx, planned.DagORef)
		if err != nil {
			return nil, fmt.Errorf("loading the plan of run %s, the newest planned run to land on %s: %w", planned.ID, branch, err)
		}
		check, verify = g.Check, g.Verify
	}
	var project string
	if run != nil {
		ch, err := wstore.DBMustGet[*waveobj.Channel](ctx, run.ChannelOID)
		if err != nil {
			return nil, fmt.Errorf("loading the project of run %s: %w", run.ID, err)
		}
		project = ch.ProjectPath
	} else if project, err = ownProject(); err != nil {
		return nil, fmt.Errorf("finding the project of %s, which no run has landed on: %w", branch, err)
	}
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
	land := landBranch(ctx, &branchLand{
		run: &waveobj.Run{ID: key, Goal: title, ProjectPath: project, LandPath: laneTree(ctx, project, key),
			BaseBranch: base, BaseCommit: fork},
		// no Final commit: Check and Verify always re-run on the whole initiative
		g:     &waveobj.TaskGroup{OID: key, Title: title, Check: check, Verify: verify},
		what:  branch,
		retry: initiativeRetry,
		keep:  true,
	})
	if err := save(land); err != nil {
		return nil, err
	}
	if land.State == LandState_Landed {
		if err := removeLandingTree(ctx, project, key); err != nil {
			log.Printf("%s landed; removing its tree: %v; retrying the directory until it is let go of", branch, err)
			// the directory only: a hand off may have made the branch and a tree again by the time of a retry
			go retryLandTreeRemoval(project, key, removeLeftovers)
		}
	}
	return land, nil
}

// newestLandedRuns is the last run to land on branch, and the last with a plan (a quick run has none); each is nil
// when no such run has landed.
func newestLandedRuns(ctx context.Context, branch string) (newest, planned *waveobj.Run, err error) {
	runs, err := wstore.GetRunsByLandState(ctx, LandState_Landed)
	if err != nil {
		return nil, nil, fmt.Errorf("listing landed runs: %w", err)
	}
	for _, r := range runs {
		if r.BaseBranch != branch {
			continue
		}
		if newest == nil || r.CompletedTs > newest.CompletedTs {
			newest = r
		}
		if r.DagORef != "" && (planned == nil || r.CompletedTs > planned.CompletedTs) {
			planned = r
		}
	}
	return newest, planned, nil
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
