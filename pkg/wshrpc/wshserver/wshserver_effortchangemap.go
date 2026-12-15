// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/effortreport"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/gitinfo"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/util/gitexe"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// changeMapTimeout bounds the map's git reads: a main landing reads each counted commit, more than the RPC's 5 s.
const changeMapTimeout = 60 * time.Second

const (
	changeForm_MergeBase = "mergebase"
	changeForm_Tips      = "tips"
)

// EffortChangeMapCommand is what an autonomous initiative changed, read from git on each call: its branch against
// the local base while in review, its merge once merged, or on a main landing the commits its runs recorded.
func (ws *WshServer) EffortChangeMapCommand(ctx context.Context, data wshrpc.CommandEffortChangeMapData) (*wshrpc.EffortChangeMap, error) {
	oid := effortstore.BareOID(data.EffortOID)
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		return nil, err
	}
	a := e.Autonomy
	if a == nil {
		return nil, fmt.Errorf("initiative %s is not autonomous, so it has no changes to map", oid)
	}
	project, err := initiativeProjectPath(e.Project)
	if err != nil {
		return nil, fmt.Errorf("mapping the changes of initiative %s: %w", oid, err)
	}
	gctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), changeMapTimeout)
	defer cancel()
	root, err := gitRead(gctx, project, "rev-parse", "--show-toplevel")
	if err != nil {
		return nil, fmt.Errorf("finding the repo of initiative %s's project: %w", oid, err)
	}
	root = filepath.FromSlash(root)
	var m *wshrpc.EffortChangeMap
	switch {
	case a.Merge != nil && a.Merge.State == orchestrate.LandState_Landed && a.Merge.Commit != "":
		m, err = mergedBranchMap(gctx, root, a.Merge.Commit)
	case a.Branch != "":
		m, err = reviewBranchMap(gctx, root, a.Branch)
	default:
		m, err = mainLandingMap(gctx, root, oid)
	}
	if err != nil {
		return nil, err
	}
	m.Cwd = root
	return m, nil
}

// reviewBranchMap is branch against the local base it forked from, merge-base form.
func reviewBranchMap(ctx context.Context, root, branch string) (*wshrpc.EffortChangeMap, error) {
	base, err := orchestrate.InitiativeBase(ctx, root)
	if err != nil {
		return nil, err
	}
	ch, err := gitinfo.CompareChanges(ctx, root, base, branch, false)
	if err != nil {
		return nil, fmt.Errorf("reading %s...%s: %w", base, branch, err)
	}
	commits, err := countCommits(ctx, root, base+".."+branch)
	if err != nil {
		return nil, err
	}
	return rangeMap(ch, base, branch, changeForm_MergeBase, commits), nil
}

// mergedBranchMap is the merge commit against its first parent; its commits are the merged side's.
func mergedBranchMap(ctx context.Context, root, merge string) (*wshrpc.EffortChangeMap, error) {
	first, err := gitinfo.ResolveCommit(ctx, root, merge+"^1")
	if err != nil {
		return nil, fmt.Errorf("reading the first parent of merge %s: %w", merge, err)
	}
	ch, err := gitinfo.CompareChanges(ctx, root, first, merge, true)
	if err != nil {
		return nil, fmt.Errorf("reading %s..%s: %w", first, merge, err)
	}
	commits, err := countCommits(ctx, root, merge+"^1.."+merge+"^2")
	if err != nil {
		return nil, err
	}
	return rangeMap(ch, first, merge, changeForm_Tips, commits), nil
}

// mainLandingMap sums the commits the initiative's runs recorded, each against its first parent. The range Open
// the diff gets spans them, so it can hold other sessions' commits the map does not count.
func mainLandingMap(ctx context.Context, root, oid string) (*wshrpc.EffortChangeMap, error) {
	shas, err := initiativeCommits(ctx, root, oid)
	if err != nil {
		return nil, err
	}
	if len(shas) == 0 {
		m := effortreport.Build(nil)
		m.Form = changeForm_Tips
		return &m, nil
	}
	list := make([]string, 0, len(shas))
	for sha := range shas {
		list = append(list, sha)
	}
	head, err := gitRead(ctx, root, append([]string{"merge-base", "--independent"}, list...)...)
	if err != nil {
		return nil, fmt.Errorf("finding the newest of initiative %s's commits: %w", oid, err)
	}
	if strings.Contains(head, "\n") {
		return nil, fmt.Errorf("initiative %s's commits do not lie on one line of history (tips %s)", oid, strings.Join(strings.Fields(head), ", "))
	}
	// below every counted commit: the oldest one's first parent when they lie on one line
	parents := make([]string, len(list))
	for i, sha := range list {
		parents[i] = sha + "^1"
	}
	base, err := gitRead(ctx, root, append([]string{"merge-base", "--octopus"}, parents...)...)
	if err != nil {
		return nil, fmt.Errorf("finding where initiative %s's commits start: %w", oid, err)
	}
	ch, err := gitinfo.GetCommitsChanges(ctx, root, base, head, func(sha string) bool { return shas[sha] })
	if err != nil {
		return nil, fmt.Errorf("reading initiative %s's commits in %s..%s: %w", oid, base, head, err)
	}
	return rangeMap(ch, base, head, changeForm_Tips, len(shas)), nil
}

// initiativeCommits is the set of full shas the initiative's runs landed on the checkout: a run's land commit when
// it landed through a land, else a dag lead's lane merges, else a quick run's BaseCommit..EndCommit. A run landing
// in its own tree whose land has not landed counts nothing: its lane merges are on its branch.
func initiativeCommits(ctx context.Context, root, oid string) (map[string]bool, error) {
	runs, err := wstore.GetAllRunsShared(ctx)
	if err != nil {
		return nil, fmt.Errorf("listing the runs of initiative %s: %w", oid, err)
	}
	shas := map[string]bool{}
	add := func(rev string) error {
		sha, err := gitinfo.ResolveCommit(ctx, root, rev)
		if err != nil {
			return fmt.Errorf("reading commit %s of initiative %s: %w", rev, oid, err)
		}
		shas[sha] = true
		return nil
	}
	for _, r := range runs {
		if r.TaskId != "" || !runOfInitiative(r, oid) {
			continue
		}
		var revs []string
		switch {
		case r.Land != nil && r.Land.State == orchestrate.LandState_Landed && r.Land.Commit != "":
			revs = []string{r.Land.Commit}
		case jarvis.LandsOnCheckout(r):
			for sha := range jarvis.LaneMergeCommits(ctx, r) {
				revs = append(revs, sha)
			}
		case r.DagORef == "" && r.LandPath == "" && r.BaseCommit != "" && r.EndCommit != "" && r.BaseCommit != r.EndCommit:
			out, err := gitRead(ctx, root, "rev-list", r.BaseCommit+".."+r.EndCommit)
			if err != nil {
				return nil, fmt.Errorf("reading the commits of run %s: %w", r.ID, err)
			}
			revs = strings.Fields(out)
		}
		for _, rev := range revs {
			if err := add(rev); err != nil {
				return nil, err
			}
		}
	}
	return shas, nil
}

// runOfInitiative reports a run attached to the initiative or started by its conductor or a worker of it.
func runOfInitiative(r *waveobj.Run, oid string) bool {
	return r.ConductorEffort == oid || (r.EffortRef != nil && effortstore.BareOID(r.EffortRef.EffortOID) == oid)
}

func rangeMap(ch *gitinfo.Changes, base, head, form string, commits int) *wshrpc.EffortChangeMap {
	m := effortreport.Build(effortreport.ParseNumstat(ch.Numstat))
	m.Base, m.Head, m.Form, m.Commits = base, head, form, commits
	return &m
}

func countCommits(ctx context.Context, root, spec string) (int, error) {
	out, err := gitRead(ctx, root, "rev-list", "--count", spec)
	if err != nil {
		return 0, fmt.Errorf("counting the commits in %s: %w", spec, err)
	}
	n, err := strconv.Atoi(out)
	if err != nil {
		return 0, fmt.Errorf("counting the commits in %s: unparsable %q", spec, out)
	}
	return n, nil
}

// gitRead runs one git read in dir and returns its trimmed output; an error carries git's stderr.
func gitRead(ctx context.Context, dir string, args ...string) (string, error) {
	out, err := gitexe.Command(ctx, append([]string{"-C", dir}, args...)...).Output()
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) && len(ee.Stderr) > 0 {
			return "", fmt.Errorf("git %s: %w: %s", strings.Join(args, " "), err, strings.TrimSpace(string(ee.Stderr)))
		}
		return "", fmt.Errorf("git %s: %w", strings.Join(args, " "), err)
	}
	return strings.TrimSpace(string(out)), nil
}
