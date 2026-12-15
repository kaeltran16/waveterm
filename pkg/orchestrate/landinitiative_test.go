// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// initFixture is an initiative branch wave/init-<oid8> in its own tree, one commit ahead of main, on a clean
// checkout of main. No run has landed on it yet.
type initFixture struct {
	ctx                            context.Context
	project, tree, branch, channel string
}

func newInitFixture(t *testing.T) *initFixture {
	t.Helper()
	ctx := context.Background()
	project := newGitRepo(t)
	ch, err := wstore.CreateChannel(ctx, "init-"+t.Name(), project)
	if err != nil {
		t.Fatal(err)
	}
	// the runs table is shared by every test in the process, so each initiative needs its own branch
	key := "init-" + uuid.NewString()[:8]
	tree, err := CreateRunWorktree(ctx, project, key, gitCmd(t, project, "rev-parse", "HEAD"))
	if err != nil {
		t.Fatal(err)
	}
	commitOnBranch(t, tree, "feature.txt", "feature\n")
	return &initFixture{ctx: ctx, project: project, tree: tree, branch: "wave/" + key, channel: ch.OID}
}

// landedRun stores a done run that landed on the initiative branch at completedTs, whose plan has verify.
func (f *initFixture) landedRun(t *testing.T, verify string, completedTs int64) {
	t.Helper()
	run := jarvis.NewRun("chunk", "ws-1", f.tree, nil, jarvis.RunMode_Orchestrator, jarvis.DefaultOrchestratorPlaybook(), 1)
	g, err := NewTaskGroup(run.ID, f.channel, "chunk", 1, true, []waveobj.TaskNode{{ID: "t-0", Label: "first"}}, 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	g.Verify = verify
	if err := wstore.AppendDag(f.ctx, &g); err != nil {
		t.Fatal(err)
	}
	run.DagORef, run.BaseBranch, run.Status, run.CompletedTs = g.OID, f.branch, jarvis.RunStatus_Done, completedTs
	run.Land = &waveobj.RunLand{State: LandState_Landed}
	if err := wstore.AppendRun(f.ctx, f.channel, run); err != nil {
		t.Fatal(err)
	}
}

// landedQuickRun stores a done quick run, which has no plan, that landed on the initiative branch at completedTs.
func (f *initFixture) landedQuickRun(t *testing.T, completedTs int64) {
	t.Helper()
	run := jarvis.NewRun("small chunk", "ws-1", f.tree, nil, jarvis.RunMode_Quick, jarvis.QuickPlaybook(), 1)
	run.BaseBranch, run.Status, run.CompletedTs = f.branch, jarvis.RunStatus_Done, completedTs
	run.Land = &waveobj.RunLand{State: LandState_Landed}
	if err := wstore.AppendRun(f.ctx, f.channel, run); err != nil {
		t.Fatal(err)
	}
}

func (f *initFixture) land(t *testing.T) *waveobj.RunLand {
	t.Helper()
	land, err := LandInitiative(f.ctx, "Coupon codes", f.branch, func(*waveobj.RunLand) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	return land
}

// assertHeld checks the hold's reason, and that neither main nor the initiative branch moved.
func (f *initFixture) assertHeld(t *testing.T, land *waveobj.RunLand, main, tip, want string) {
	t.Helper()
	if land == nil || land.State != LandState_Held || !strings.Contains(land.Reason, want) {
		t.Fatalf("land = %+v, want held with %q", land, want)
	}
	if got := gitCmd(t, f.project, "rev-parse", "main"); got != main {
		t.Fatalf("main moved from %s to %s", main, got)
	}
	if got := gitCmd(t, f.project, "rev-parse", f.branch); got != tip {
		t.Fatalf("%s moved from %s to %s", f.branch, tip, got)
	}
}

func TestLandInitiativeMergesTheBranchIntoMain(t *testing.T) {
	f := newInitFixture(t)
	f.landedRun(t, "test -f feature.txt", 1)
	tip := gitCmd(t, f.project, "rev-parse", f.branch)
	pre := gitCmd(t, f.project, "rev-parse", "main")

	land := f.land(t)

	if land.State != LandState_Landed {
		t.Fatalf("land = %+v, want landed", land)
	}
	head := gitCmd(t, f.project, "rev-parse", "main")
	if land.Commit != head {
		t.Fatalf("land commit %s, want main's new head %s", land.Commit, head)
	}
	if parents := gitCmd(t, f.project, "rev-parse", head+"^1", head+"^2"); parents != pre+"\n"+tip {
		t.Fatalf("merge parents %q, want a --no-ff merge of %s onto %s", parents, tip, pre)
	}
	// core.autocrlf may check it out with CRLF
	if got := strings.ReplaceAll(readFile(t, filepath.Join(f.project, "feature.txt")), "\r\n", "\n"); got != "feature\n" {
		t.Fatalf("feature.txt = %q after the merge", got)
	}
	if branchExists(f.project, f.branch) {
		t.Fatal("the initiative branch is still there")
	}
	if _, err := os.Stat(f.tree); !os.IsNotExist(err) {
		t.Fatalf("the initiative tree is still there: %v", err)
	}
}

// the Verify is the newest landed plan's: an older run's passing one does not let the branch through, nor does a
// newer quick run's having none
func TestLandInitiativeHoldsOnTheNewestRunsFailingVerify(t *testing.T) {
	f := newInitFixture(t)
	f.landedRun(t, "true", 1)
	f.landedRun(t, "exit 1", 2)
	f.landedQuickRun(t, 3)
	main, tip := gitCmd(t, f.project, "rev-parse", "main"), gitCmd(t, f.project, "rev-parse", f.branch)

	f.assertHeld(t, f.land(t), main, tip, "Verify `exit 1` failed")
	if _, err := os.Stat(f.tree); err != nil {
		t.Fatalf("a held merge removed the initiative tree: %v", err)
	}
}

func TestLandInitiativeHoldsOnTheCheckout(t *testing.T) {
	for _, c := range []struct {
		name  string
		setup func(t *testing.T, f *initFixture)
		want  string
	}{
		{"a staged change", func(t *testing.T, f *initFixture) {
			writeFile(t, filepath.Join(f.project, "mine.txt"), "mine\n")
			gitCmd(t, f.project, "add", "mine.txt")
		}, "the checkout has staged changes"},
		{"a merge in progress", func(t *testing.T, f *initFixture) {
			gitCmd(t, f.project, "branch", "side", "main")
			gitCmd(t, f.project, "switch", "-q", "side")
			commitOnBase(t, f.project, "side.txt", "side\n")
			gitCmd(t, f.project, "switch", "-q", "main")
			gitCmd(t, f.project, "merge", "--no-commit", "--no-ff", "side")
		}, "a merge is in progress"},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newInitFixture(t)
			f.landedRun(t, "true", 1)
			c.setup(t, f)
			main, tip := gitCmd(t, f.project, "rev-parse", "main"), gitCmd(t, f.project, "rev-parse", f.branch)
			f.assertHeld(t, f.land(t), main, tip, c.want)
		})
	}
}

func TestLandInitiativeRefusesABranchNoRunLandedOn(t *testing.T) {
	f := newInitFixture(t)
	if land, err := LandInitiative(f.ctx, "Coupon codes", f.branch, func(*waveobj.RunLand) error { return nil }); err == nil {
		t.Fatalf("land = %+v, want a refusal", land)
	}
	if !branchExists(f.project, f.branch) {
		t.Fatal("a refused merge deleted the branch")
	}
}

// a conductor that did every chunk as a quick run leaves no plan's Check or Verify, so the branch merges without
func TestLandInitiativeMergesABranchOnlyQuickRunsLandedOn(t *testing.T) {
	f := newInitFixture(t)
	f.landedQuickRun(t, 1)
	tip := gitCmd(t, f.project, "rev-parse", f.branch)

	land := f.land(t)

	if land.State != LandState_Landed {
		t.Fatalf("land = %+v, want landed", land)
	}
	if got := gitCmd(t, f.project, "rev-parse", "main^2"); got != tip {
		t.Fatalf("main's merged parent %s, want the branch tip %s", got, tip)
	}
}

// a merge whose outcome could not be saved keeps the branch, so the retry finds it merged instead of finding nothing
func TestLandInitiativeRetriesAMergeThatWasNotSaved(t *testing.T) {
	f := newInitFixture(t)
	f.landedRun(t, "true", 1)
	if _, err := LandInitiative(f.ctx, "Coupon codes", f.branch, func(*waveobj.RunLand) error { return errors.New("disk full") }); err == nil {
		t.Fatal("a land that was not saved must report it")
	}
	merged := gitCmd(t, f.project, "rev-parse", "main")

	if land := f.land(t); land.State != LandState_Landed || land.Commit != merged {
		t.Fatalf("land = %+v, want landed at the first merge %s", land, merged)
	}
	if got := gitCmd(t, f.project, "rev-parse", "main"); got != merged {
		t.Fatalf("the retry moved main from %s to %s", merged, got)
	}
	if branchExists(f.project, f.branch) {
		t.Fatal("the initiative branch is still there after the saved land")
	}
}

// a land that could not delete the tree's directory retries it in the background; a hand off may have the same branch
// and a new tree by then, which the retry must leave alone
func TestLandInitiativeRetryLeavesABranchTakenSince(t *testing.T) {
	every := landTreeRetryEvery
	landTreeRetryEvery = time.Millisecond
	f := newInitFixture(t)
	f.landedRun(t, "true", 1)
	var again string
	orig := removeLandingTree
	removeLandingTree = func(ctx context.Context, project, key string) error {
		if again != "" {
			return orig(ctx, project, key)
		}
		// what a held directory leaves: the tree unregistered, the branch deleted, the directory there
		gitCmd(t, project, "worktree", "remove", "--force", f.tree)
		gitCmd(t, project, "branch", "-D", f.branch)
		if err := os.MkdirAll(f.tree, 0o755); err != nil {
			t.Error(err)
		}
		var err error
		if again, err = CreateRunWorktree(ctx, project, key, "main"); err != nil {
			t.Error(err)
		}
		return errors.New("the directory is held by a process")
	}
	restoreAfterStages(t, func() { removeLandingTree, landTreeRetryEvery = orig, every })

	if land := f.land(t); land.State != LandState_Landed {
		t.Fatalf("land = %+v, want landed", land)
	}
	for deadline := time.Now().Add(backgroundWorkTimeout); ; time.Sleep(time.Millisecond) {
		if _, err := os.Stat(again); err != nil {
			t.Fatalf("the retry removed the tree made since: %v", err)
		}
		if _, err := os.Stat(f.tree); os.IsNotExist(err) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the directory the land left behind was never removed")
		}
	}
	if !branchExists(f.project, f.branch) {
		t.Fatal("the retry deleted the branch made since")
	}
}
