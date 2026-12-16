// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// mergeInitiative stores an autonomous initiative in state on the branch landing, and makes the land return
// land; the returned count is how many lands ran.
func mergeInitiative(t *testing.T, state string, land *waveobj.RunLand) (string, *int) {
	t.Helper()
	ctx := context.Background()
	e := &waveobj.Effort{Title: "Coupon codes", Status: "active", Autonomy: &waveobj.EffortAutonomy{
		State: state, Landing: "branch", Branch: "wave/init-abcd1234", Worktree: t.TempDir(),
	}}
	if err := effortstore.Create(ctx, e); err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, e.OID)
	calls := 0
	orig := landInitiative
	landInitiative = func(_ context.Context, title, branch string, _ func() (string, error), save func(*waveobj.RunLand) error) (*waveobj.RunLand, error) {
		calls++
		if title != "Coupon codes" || branch != "wave/init-abcd1234" {
			t.Errorf("landed %q titled %q, want the initiative's branch and title", branch, title)
		}
		return land, save(land)
	}
	t.Cleanup(func() { landInitiative = orig })
	return e.OID, &calls
}

func TestEffortMergeLandsTheInitiative(t *testing.T) {
	ctx := context.Background()
	landed := &waveobj.RunLand{State: orchestrate.LandState_Landed, Commit: "abc"}
	oid, _ := mergeInitiative(t, waveobj.EffortAuto_Review, landed)

	got, err := (&WshServer{}).EffortMergeCommand(ctx, wshrpc.CommandEffortMergeData{EffortOID: oid})
	if err != nil || got.State != orchestrate.LandState_Landed {
		t.Fatalf("merge = %+v, %v; want landed", got, err)
	}
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		t.Fatal(err)
	}
	if e.Autonomy.State != waveobj.EffortAuto_Done || e.Status != "done" || e.Autonomy.Merge == nil || e.Autonomy.Merge.Commit != "abc" {
		t.Fatalf("after the merge: status %s, autonomy %+v; want done with the land saved", e.Status, e.Autonomy)
	}
}

// a held merge stays in review with its hold on the record, and Retry merges again from there
func TestEffortMergeKeepsAHoldInReview(t *testing.T) {
	ctx := context.Background()
	held := &waveobj.RunLand{State: orchestrate.LandState_Held, Reason: "Verify `exit 1` failed"}
	oid, calls := mergeInitiative(t, waveobj.EffortAuto_Review, held)

	for range 2 {
		got, err := (&WshServer{}).EffortMergeCommand(ctx, wshrpc.CommandEffortMergeData{EffortOID: oid})
		if err != nil || got.State != orchestrate.LandState_Held {
			t.Fatalf("merge = %+v, %v; want held", got, err)
		}
	}
	if *calls != 2 {
		t.Fatalf("%d lands, want the retry to land again", *calls)
	}
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		t.Fatal(err)
	}
	if e.Autonomy.State != waveobj.EffortAuto_Review || e.Status != "active" || e.Autonomy.Merge == nil || e.Autonomy.Merge.Reason != held.Reason {
		t.Fatalf("after a held merge: status %s, autonomy %+v; want review with the hold saved", e.Status, e.Autonomy)
	}
}

func TestEffortMergeRefusedOutsideReview(t *testing.T) {
	for _, state := range []string{waveobj.EffortAuto_Kickoff, waveobj.EffortAuto_Auto, waveobj.EffortAuto_Stopped, waveobj.EffortAuto_Done} {
		t.Run(state, func(t *testing.T) {
			oid, calls := mergeInitiative(t, state, &waveobj.RunLand{State: orchestrate.LandState_Landed})
			_, err := (&WshServer{}).EffortMergeCommand(context.Background(), wshrpc.CommandEffortMergeData{EffortOID: oid})
			if err == nil || !strings.Contains(err.Error(), state) {
				t.Fatalf("err = %v, want a refusal naming %s", err, state)
			}
			if *calls != 0 {
				t.Fatal("a refused merge ran the land")
			}
		})
	}
}

// a manual initiative's kept branch merges through the same land, which says nothing about whether the initiative is done
func TestEffortMergeLandsAKeptBranch(t *testing.T) {
	ctx := context.Background()
	for _, land := range []*waveobj.RunLand{
		{State: orchestrate.LandState_Held, Reason: "Verify `exit 1` failed"},
		{State: orchestrate.LandState_Landed, Commit: "abc"},
	} {
		t.Run(land.State, func(t *testing.T) {
			oid, calls := mergeInitiative(t, waveobj.EffortAuto_Review, land)
			if err := effortstore.Update(ctx, oid, func(e *waveobj.Effort) error {
				e.KeptBranch = &waveobj.EffortKeptBranch{Branch: e.Autonomy.Branch, Worktree: e.Autonomy.Worktree, KeptTs: 1}
				e.Autonomy = nil
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			got, err := (&WshServer{}).EffortMergeCommand(ctx, wshrpc.CommandEffortMergeData{EffortOID: oid})
			if err != nil || got.State != land.State || *calls != 1 {
				t.Fatalf("merge = %+v, %v after %d lands; want %s", got, err, *calls, land.State)
			}
			e, err := effortstore.Get(ctx, oid)
			if err != nil {
				t.Fatal(err)
			}
			if e.Status != "active" || e.Autonomy != nil {
				t.Fatalf("the merge left status %s, autonomy %+v; want both as they were", e.Status, e.Autonomy)
			}
			if land.State == orchestrate.LandState_Held {
				if e.KeptBranch == nil || e.KeptBranch.Merge == nil || e.KeptBranch.Merge.Reason != land.Reason {
					t.Fatalf("kept branch = %+v, want it kept with the hold's reason", e.KeptBranch)
				}
				return
			}
			if e.KeptBranch != nil {
				t.Fatalf("the landed branch is still kept: %+v", e.KeptBranch)
			}
			if n := len(e.Notes); n == 0 || !strings.Contains(e.Notes[n-1].Text, "wave/init-abcd1234") {
				t.Fatalf("notes = %+v, want the merge noted with its branch", e.Notes)
			}
		})
	}
}

// Make manual pressed while the merge runs moves the branch to KeptBranch, where the land then settles; pressed once git
// has the merge, it keeps none, and the land is still saved
func TestEffortMergeSettlesAfterMakeManual(t *testing.T) {
	ctx := context.Background()
	projectDir, _ := newLandingRepo(t)
	old := initiativeProjectPath
	t.Cleanup(func() { initiativeProjectPath = old })
	for name, c := range map[string]struct {
		project  string
		wantKept bool
	}{
		// a project git cannot read keeps the branch; one where the branch holds nothing main lacks does not
		"kept": {t.TempDir(), true}, "nothing kept": {projectDir, false},
	} {
		t.Run(name, func(t *testing.T) {
			initiativeProjectPath = func(string) (string, error) { return c.project, nil }
			oid, _ := mergeInitiative(t, waveobj.EffortAuto_Review, &waveobj.RunLand{State: orchestrate.LandState_Landed, Commit: "abc"})
			land := landInitiative
			landInitiative = func(ctx context.Context, title, branch string, project func() (string, error), save func(*waveobj.RunLand) error) (*waveobj.RunLand, error) {
				if _, err := leaveAutonomy(ctx, oid); err != nil {
					t.Error(err)
				}
				if kept := mustEffort(t, oid).KeptBranch; (kept != nil) != c.wantKept {
					t.Errorf("make manual kept %+v, want one: %v", kept, c.wantKept)
				}
				return land(ctx, title, branch, project, save)
			}
			if _, err := (&WshServer{}).EffortMergeCommand(ctx, wshrpc.CommandEffortMergeData{EffortOID: oid}); err != nil {
				t.Fatal(err)
			}
			if e := mustEffort(t, oid); e.KeptBranch != nil || e.Autonomy != nil || e.Status != "active" {
				t.Fatalf("after the merge: kept %+v, autonomy %+v, status %s; want neither, still active", e.KeptBranch, e.Autonomy, e.Status)
			}
		})
	}
}

// a merge ends by removing the branch a Continue takes up, so each is refused while the other runs
func TestAContinueAndAMergeExcludeEachOther(t *testing.T) {
	ctx := context.Background()
	stubConductor(t, nil)
	projectDir, git := newLandingRepo(t)
	old := initiativeProjectPath
	t.Cleanup(func() { initiativeProjectPath = old })
	initiativeProjectPath = func(string) (string, error) { return projectDir, nil }
	oid, calls := mergeInitiative(t, waveobj.EffortAuto_Review, &waveobj.RunLand{State: orchestrate.LandState_Held, Reason: "dirty"})
	cont := func() error {
		return autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: oid, Action: effortauto.Action_Continue, WorkspaceId: "ws-1"})
	}
	merge := func() error {
		_, err := (&WshServer{}).EffortMergeCommand(ctx, wshrpc.CommandEffortMergeData{EffortOID: oid})
		return err
	}
	var during error
	land := landInitiative
	landInitiative = func(ctx context.Context, title, branch string, project func() (string, error), save func(*waveobj.RunLand) error) (*waveobj.RunLand, error) {
		during = cont()
		return land(ctx, title, branch, project, save)
	}
	mustAct(t, merge())
	if during == nil || !strings.Contains(during.Error(), "EC-AUTO-BUSY") || !strings.Contains(during.Error(), "merge") {
		t.Fatalf("a continue during the merge: err = %v, want a refusal naming the merge", during)
	}
	if a := mustEffort(t, oid).Autonomy; a.State != waveobj.EffortAuto_Review || git("branch", "--list", "wave/*") != "" {
		t.Fatalf("the refused continue left %+v, or made a branch", a)
	}

	initiativeProjectPath = func(string) (string, error) {
		during = merge()
		return projectDir, nil
	}
	mustAct(t, cont())
	if during == nil || !strings.Contains(during.Error(), "EC-AUTO-BUSY") || *calls != 1 {
		t.Fatalf("a merge during the continue: err = %v after %d lands, want it refused", during, *calls)
	}
}

func TestEffortMergeRefusesAManualInitiativeWithNoKeptBranch(t *testing.T) {
	ctx := context.Background()
	oid, calls := mergeInitiative(t, waveobj.EffortAuto_Review, &waveobj.RunLand{State: orchestrate.LandState_Landed})
	if err := effortstore.Update(ctx, oid, func(e *waveobj.Effort) error { e.Autonomy = nil; return nil }); err != nil {
		t.Fatal(err)
	}
	if _, err := (&WshServer{}).EffortMergeCommand(ctx, wshrpc.CommandEffortMergeData{EffortOID: oid}); err == nil || *calls != 0 {
		t.Fatalf("err = %v after %d lands, want a refusal", err, *calls)
	}
}

// a branch with only the conductor's own commits, which no run landed on, through the real land: a hold first, then
// the merge
func TestEffortMergeTakesABranchNoRunLandedOn(t *testing.T) {
	ctx := context.Background()
	for _, kept := range []bool{true, false} {
		name := "in review"
		if kept {
			name = "kept"
		}
		t.Run(name, func(t *testing.T) {
			e, branch, git := keptBranchEffort(t)
			mustAct(t, handoffOn(t, e.OID, effortauto.Landing_Branch))
			tree := mustEffort(t, e.OID).Autonomy.Worktree
			mustAct(t, os.WriteFile(filepath.Join(tree, "own.txt"), []byte("own\n"), 0o644))
			git("-C", tree, "add", ".")
			git("-C", tree, "commit", "-q", "-m", "the conductor's own commit")
			tip := git("rev-parse", branch)
			if kept {
				makeManual(t, e.OID)
			} else {
				mustAct(t, effortstore.Update(ctx, e.OID, func(s *waveobj.Effort) error {
					s.Autonomy.State = waveobj.EffortAuto_Review
					return nil
				}))
			}
			merge := func() *waveobj.RunLand {
				t.Helper()
				land, err := (&WshServer{}).EffortMergeCommand(ctx, wshrpc.CommandEffortMergeData{EffortOID: e.OID})
				mustAct(t, err)
				return land
			}
			saved := func(s *waveobj.Effort) *waveobj.RunLand {
				if kept {
					return s.KeptBranch.Merge
				}
				return s.Autonomy.Merge
			}

			project, _ := initiativeProjectPath("")
			mustAct(t, os.WriteFile(filepath.Join(project, "mine.txt"), []byte("mine\n"), 0o644))
			git("add", "mine.txt")
			const hold = "the checkout has staged changes"
			if land := merge(); land.State != orchestrate.LandState_Held || land.Reason != hold {
				t.Fatalf("land = %+v, want held with %q", land, hold)
			}
			if land := saved(mustEffort(t, e.OID)); land == nil || land.Reason != hold {
				t.Fatalf("saved land = %+v, want the hold's reason", land)
			}

			git("rm", "-q", "-f", "mine.txt")
			if land := merge(); land.State != orchestrate.LandState_Landed {
				t.Fatalf("land = %+v, want landed", land)
			}
			if got := git("rev-parse", "main^2"); got != tip {
				t.Fatalf("main merged %s, want the branch tip %s", got, tip)
			}
			if _, err := os.Stat(tree); !os.IsNotExist(err) || git("branch", "--list", branch) != "" {
				t.Fatalf("the branch or its tree is still there: %v", err)
			}
			got := mustEffort(t, e.OID)
			if !kept {
				if got.Status != "done" || got.Autonomy.State != waveobj.EffortAuto_Done {
					t.Fatalf("after the merge: status %s, autonomy %+v; want done", got.Status, got.Autonomy)
				}
				return
			}
			if n := len(got.Notes); got.KeptBranch != nil || got.Status == "done" || n == 0 || !strings.Contains(got.Notes[n-1].Text, branch) {
				t.Fatalf("after the merge: kept %+v, status %s, notes %+v; want none kept, not done, the merge noted", got.KeptBranch, got.Status, got.Notes)
			}
		})
	}
}
