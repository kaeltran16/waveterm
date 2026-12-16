// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// landFixture is a done, branch-landed run on main whose branch added feature.txt, and whose final stage
// passed on the branch's head. Its checkout is clean.
func landFixture(t *testing.T) (*mergeFixture, string) {
	t.Helper()
	f := newMergeFixture(t, []waveobj.TaskNode{{ID: "t-0", Label: "first"}})
	// the branch starts at the template's feature commit: committing it here cost five git launches a fixture
	base, head := templateBase(t), templateFeature(t)
	tree, err := CreateRunWorktree(f.ctx, f.project, f.ownerID, head)
	if err != nil {
		t.Fatal(err)
	}
	if err := wstore.UpdateRun(f.ctx, f.channel, f.ownerID, func(r *waveobj.Run) error {
		r.LandPath, r.BaseBranch, r.BaseCommit, r.Status = tree, "main", base, jarvis.RunStatus_Done
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	f.setFinal(t, &waveobj.FinalStage{State: FinalState_Passed, Round: 1, Commit: head})
	if err := wstore.UpdateDag(f.ctx, f.dagID, func(cur *waveobj.TaskGroup) error {
		cur.Title = "Coupon codes"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return f, tree
}

func (f *mergeFixture) setFinal(t *testing.T, final *waveobj.FinalStage) {
	t.Helper()
	if err := wstore.UpdateDag(f.ctx, f.dagID, func(cur *waveobj.TaskGroup) error {
		cur.Final = final
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

// commitOnBranch commits file on the run's branch, as a lane or the lead's wrap-up would.
func commitOnBranch(t *testing.T, tree, file, content string) {
	t.Helper()
	writeFile(t, filepath.Join(tree, file), content)
	gitCmd(t, tree, "add", ".")
	gitCmd(t, tree, "commit", "-m", "change "+file)
}

func (f *mergeFixture) landRun(t *testing.T, force bool) *waveobj.RunLand {
	t.Helper()
	land, err := LandRun(f.ctx, f.channel, f.ownerID, force)
	if err != nil {
		t.Fatal(err)
	}
	return land
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func branchExists(dir, branch string) bool {
	return exec.Command("git", "-C", dir, "rev-parse", "--verify", "--quiet", "refs/heads/"+branch).Run() == nil
}

// assertHeld checks a held land's reason, that it is stored on the run with a land-held event, and that the
// checkout's branch did not move.
func (f *mergeFixture) assertHeld(t *testing.T, land *waveobj.RunLand, head, want string) {
	t.Helper()
	if land == nil || land.State != LandState_Held || !strings.Contains(land.Reason, want) {
		t.Fatalf("land = %+v, want held with %q", land, want)
	}
	if got := f.owner(t).Land; !reflect.DeepEqual(got, land) {
		t.Fatalf("stored land = %+v, want %+v", got, land)
	}
	if n := countEvents(t, f.ctx, f.channel, f.ownerID, waveobj.RunEventKindLandHeld); n != 1 {
		t.Fatalf("%d land-held events, want 1", n)
	}
	// the conductor decides whether to wake from the event, not the run's land a retry may have cleared
	detail := firstEventDetail(t, f.ctx, f.channel, f.ownerID, waveobj.RunEventKindLandHeld)
	if detail["busy"] != land.Busy || detail["dirty"] != land.Dirty {
		t.Fatalf("land-held detail = %v, want busy %v dirty %v", detail, land.Busy, land.Dirty)
	}
	if got := gitCmd(t, f.project, "rev-parse", "main"); got != head {
		t.Fatalf("main moved from %s to %s", head, got)
	}
	if !branchExists(f.project, "wave/"+f.ownerID) {
		t.Fatal("a held land deleted the run's branch")
	}
}

func TestLandMergesTheBranchIntoACleanCheckout(t *testing.T) {
	f, tree := landFixture(t)
	land := f.landRun(t, false)

	if land == nil || land.State != LandState_Landed || land.Reason != "" || len(land.Notes) != 0 {
		t.Fatalf("land = %+v, want landed with no notes", land)
	}
	head := gitCmd(t, f.project, "rev-parse", "HEAD")
	if land.Commit != head {
		t.Fatalf("land commit %s, want the checkout's new head %s", land.Commit, head)
	}
	if parents := strings.Fields(gitCmd(t, f.project, "log", "-1", "--format=%P")); len(parents) != 2 {
		t.Fatalf("head has parents %v, want a --no-ff merge", parents)
	} else if land.Tip != parents[1] {
		t.Fatalf("land tip %s, want the merged branch tip %s", land.Tip, parents[1])
	}
	msg := gitCmd(t, f.project, "log", "-1", "--format=%B")
	if msg != "feat(coupons): Coupon codes" {
		t.Fatalf("merge message %q, want only the plan title typed from the branch", msg)
	}
	// core.autocrlf may check it out with CRLF
	if got := strings.ReplaceAll(readFile(t, filepath.Join(f.project, "feature.txt")), "\r\n", "\n"); got != "feature\n" {
		t.Fatalf("feature.txt = %q after the land", got)
	}
	if _, err := os.Stat(tree); !os.IsNotExist(err) {
		t.Fatalf("the landing tree is still there: %v", err)
	}
	if branchExists(f.project, "wave/"+f.ownerID) {
		t.Fatal("the run's branch was not deleted")
	}
	if got := f.owner(t).Land; !reflect.DeepEqual(got, land) {
		t.Fatalf("stored land = %+v, want %+v", got, land)
	}
	// a second call finds it landed and does nothing
	if again := f.landRun(t, false); !reflect.DeepEqual(again, land) {
		t.Fatalf("second land = %+v, want the first %+v", again, land)
	}
	if n := countEvents(t, f.ctx, f.channel, f.ownerID, waveobj.RunEventKindLanded); n != 1 {
		t.Fatalf("%d landed events, want 1", n)
	}
}

// a bounded run with no dag panicked in its land (run 4c3271f6), leaving the land pending
func TestLandMergesARunWithNoDag(t *testing.T) {
	f, _ := landFixture(t)
	if err := wstore.UpdateRun(f.ctx, f.channel, f.ownerID, func(r *waveobj.Run) error {
		r.DagORef = ""
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if land := f.landRun(t, false); land == nil || land.State != LandState_Landed {
		t.Fatalf("land = %+v, want landed", land)
	}
}

// the land runs while the lead is still finishing in its landing tree, so the first removal fails; four runs left
// an empty directory under .waveterm/worktrees this way
func TestLandRemovesALandingTreeItsLeadHeldOnceItLetsGo(t *testing.T) {
	every := landTreeRetryEvery
	landTreeRetryEvery = time.Millisecond
	f, tree := landFixture(t)
	// the lead holds the tree through the land's own removal, which fails as Windows fails it; the first retry
	// waits until the lead lets go, so no retry budget runs out while the test looks
	letGo, removed := make(chan struct{}), make(chan error, 1)
	calls := 0
	orig := removeLandingTree
	removeLandingTree = func(ctx context.Context, project, runID string) error {
		calls++
		if calls == 1 {
			return fmt.Errorf("removing %s: the lead holds it", tree)
		}
		<-letGo
		err := orig(ctx, project, runID)
		select {
		case removed <- err:
		default: // a failed removal retried again: the test already has the first result
		}
		return err
	}
	restoreAfterStages(t, func() { removeLandingTree, landTreeRetryEvery = orig, every })
	letGoOnce := sync.OnceFunc(func() { close(letGo) })
	t.Cleanup(letGoOnce)

	if land := f.landRun(t, false); land.State != LandState_Landed {
		t.Fatalf("land = %+v, want landed", land)
	}
	if _, err := os.Stat(tree); err != nil {
		t.Fatalf("the held tree must survive the land's own removal: %v", err)
	}
	letGoOnce()
	select {
	case err := <-removed:
		if err != nil {
			t.Fatalf("removing the landing tree once its lead let go: %v", err)
		}
	case <-time.After(backgroundWorkTimeout):
		t.Fatal("the landing tree was never removed again after its lead let go")
	}
	if _, err := os.Stat(tree); !os.IsNotExist(err) {
		t.Fatalf("the landing tree %s is still there after its lead let go: %v", tree, err)
	}
}

func TestLandTitleNamesTheChangeOnOneLine(t *testing.T) {
	// a subject git log --oneline shows whole
	const subjectLen = 72
	long := strings.Repeat("fix the orchestrator findings ", 40)
	goal2993 := `Close the last open orchestrator gaps in C:\Users\cktra\Projects\waveterm\docs\orchestrator-findings-2026-09-25.md and C:\Users\cktra\Projects\waveterm\docs\orchestrator-redesign-flaws.md. 1. Finding 22 known gap: a worker resuming after a long ask`
	cases := []struct {
		name, title, goal, want string
	}{
		{"the plan's title", "Coupon codes", "a goal", "chore: Coupon codes"},
		{"the template's suffix dropped", "Orchestrator small findings Implementation Plan", "", "chore: Orchestrator small findings"},
		{"a title that is only the suffix", " Implementation Plan", "Add coupons\nmore", "chore: Implementation Plan"},
		{"the goal's first line with no title", "", "Add coupons\nand more", "chore: Add coupons"},
		{"run 2993e463's goal is cut before the path", "", goal2993, "chore: Close the last open orchestrator gaps in…"},
		{"an absolute path becomes its base name", "", `Fix the land title in C:\x\pkg\orchestrate\land.go`, "chore: Fix the land title in land.go"},
		{"a unix path becomes its base name", "", "Fix /home/u/src/land.go, then ship", "chore: Fix land.go, then ship"},
		{"the first sentence only", "", "Fix it. Then more", "chore: Fix it"},
		{"a question keeps its mark", "", "Why does it hang? Find out", "chore: Why does it hang?"},
		{"a long goal is cut at a word", "", long, "chore: fix the orchestrator findings fix the orchestrator findings fix…"},
		{"a long title is cut at a word", long, "", "chore: fix the orchestrator findings fix the orchestrator findings fix…"},
		{"one long token is clipped", "", strings.Repeat("x", 100), "chore: " + strings.Repeat("x", 64) + "…"},
		{"a conventional title is kept", "fix(land): type the merge", "", "fix(land): type the merge"},
		{"nothing to go on", "", "", "chore: Land run r-1"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := landTitle(&waveobj.Run{ID: "r-1", Goal: c.goal}, &waveobj.TaskGroup{Title: c.title}, nil)
			if got != c.want {
				t.Fatalf("landTitle = %q, want %q", got, c.want)
			}
			if n := len([]rune(got)); n > subjectLen {
				t.Fatalf("landTitle is %d runes, over %d", n, subjectLen)
			}
		})
	}
}

// a planless run's brief made merges like "docs: Edit only README.md" (quick run 5b34f662)
func TestLandTitleOfAPlanlessRun(t *testing.T) {
	const goal = "Edit only README.md. Its last line reads 'Teh greeting'"
	cases := []struct {
		name     string
		subjects []string
		want     string
	}{
		{"its one commit", []string{"docs: fix and reword README greeting line"}, "docs: fix and reword README greeting line"},
		{"its one commit, typed", []string{"fix README typo"}, "chore: fix README typo"},
		{"several commits fall back to the goal", []string{"docs: a", "fix: b"}, "fix: Edit only README.md"},
		{"no commits fall back to the goal", []string{""}, "chore: Edit only README.md"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := landTitle(&waveobj.Run{ID: "r-1", Goal: goal}, nil, c.subjects); got != c.want {
				t.Fatalf("landTitle = %q, want %q", got, c.want)
			}
		})
	}
}

// a land is typed by the most telling change on its branch: run 1062afff's feat(agents) lanes, with a
// fix(jarvis) and the docs snapshot beside them, landed as a bare "Shell Task Standing-By"
func TestConventionalPrefixTypesTheBranch(t *testing.T) {
	cases := []struct {
		name     string
		subjects []string
		want     string
	}{
		{"a feature outranks its fixes and docs", []string{"docs: spec and plan for X", "feat(agents): a", "fix(jarvis): b", "feat(agents): c", "test(agents): d"}, "feat(agents): "},
		{"the scope its type uses most", []string{"fix(ui): a", "fix(land): b", "fix(land): c"}, "fix(land): "},
		{"a scope tie names none", []string{"feat(schema): a", "feat(ui): b"}, "feat: "},
		{"unscoped commits name no scope", []string{"fix: a", "docs(x): b"}, "fix: "},
		{"a breaking mark still types it", []string{"refactor(api)!: a"}, "refactor(api): "},
		{"no conventional subject", []string{"add feature", "Merge branch 'main'", "WIP: x"}, "chore: "},
		{"no subjects", nil, "chore: "},
		{"the engine's plan commit does not type the run", []string{snapshotSubjectPrefix + "X", "add the feature"}, "chore: "},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := conventionalPrefix(c.subjects); got != c.want {
				t.Fatalf("conventionalPrefix = %q, want %q", got, c.want)
			}
		})
	}
}

func TestLandHoldsWhatItCannotMergeSafely(t *testing.T) {
	cases := []struct {
		name  string
		setup func(t *testing.T, f *mergeFixture)
		want  string
	}{
		{"checkout on another branch", func(t *testing.T, f *mergeFixture) {
			gitCmd(t, f.project, "checkout", "-b", "x")
		}, "checkout is on x, not main"},
		{"staged change", func(t *testing.T, f *mergeFixture) {
			writeFile(t, filepath.Join(f.project, "base.txt"), "staged\n")
			gitCmd(t, f.project, "add", "base.txt")
		}, "staged"},
		{"merge in progress", func(t *testing.T, f *mergeFixture) {
			writeFile(t, filepath.Join(f.project, ".git", "MERGE_HEAD"), templateBase(t)+"\n")
		}, "a merge is in progress"},
		{"rebase in progress", func(t *testing.T, f *mergeFixture) {
			if err := os.MkdirAll(filepath.Join(f.project, ".git", "rebase-merge"), 0o755); err != nil {
				t.Fatal(err)
			}
		}, "a rebase is in progress"},
		{"final stage failed", func(t *testing.T, f *mergeFixture) {
			f.setFinal(t, &waveobj.FinalStage{State: FinalState_Failed, Round: 2, Detail: "Check failed"})
		}, "the final stage failed"},
		{"final stage not finished", func(t *testing.T, f *mergeFixture) {
			f.setFinal(t, &waveobj.FinalStage{State: FinalState_Verifying, Round: 1})
		}, "the final stage has not finished"},
		{"detached base", func(t *testing.T, f *mergeFixture) {
			if err := wstore.UpdateRun(f.ctx, f.channel, f.ownerID, func(r *waveobj.Run) error {
				r.BaseBranch = ""
				return nil
			}); err != nil {
				t.Fatal(err)
			}
		}, "the run started on a detached HEAD"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f, _ := landFixture(t)
			c.setup(t, f)
			// no setup moves main
			f.assertHeld(t, f.landRun(t, false), templateBase(t), c.want)
		})
	}
}

func TestLandConflictsPredictsTheLandsConflicts(t *testing.T) {
	t.Run("every file both sides changed, with no tree touched", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "base.txt", "branch\n")
		commitOnBranch(t, tree, "list.txt", "branch\n")
		commitOnBase(t, f.project, "base.txt", "main\n")
		commitOnBase(t, f.project, "list.txt", "main\n")
		head := gitCmd(t, f.project, "rev-parse", "main")

		got, err := LandConflicts(f.ctx, f.owner(t))
		if err != nil {
			t.Fatal(err)
		}
		if want := []string{"base.txt", "list.txt"}; !slices.Equal(got, want) {
			t.Fatalf("LandConflicts = %v, want %v", got, want)
		}
		if gitCmd(t, f.project, "rev-parse", "main") != head || mergeInProgress(f.project) || mergeInProgress(tree) {
			t.Fatal("predicting the land touched the checkout or the landing tree")
		}
	})
	// the cases below read the repo and change only their own copy of the run, so they share one fixture
	f, _ := landFixture(t)
	t.Run("none when the base moved elsewhere", func(t *testing.T) {
		commitOnBase(t, f.project, "upstream.txt", "base\n")
		if got, err := LandConflicts(f.ctx, f.owner(t)); err != nil || got != nil {
			t.Fatalf("LandConflicts = %v, %v, want none", got, err)
		}
	})
	t.Run("none for a run that lands in the checkout", func(t *testing.T) {
		run := f.owner(t)
		run.LandPath = ""
		if got, err := LandConflicts(f.ctx, run); err != nil || got != nil {
			t.Fatalf("LandConflicts = %v, %v, want none", got, err)
		}
	})
	t.Run("an error for a branch that is gone", func(t *testing.T) {
		run := f.owner(t)
		run.BaseBranch = "no-such-branch"
		if _, err := LandConflicts(f.ctx, run); err == nil {
			t.Fatal("LandConflicts against a missing base returned no error")
		}
	})
}

func TestLandAbortsAConflictedMerge(t *testing.T) {
	f, tree := landFixture(t)
	commitOnBranch(t, tree, "base.txt", "branch\n")
	f.setFinal(t, &waveobj.FinalStage{State: FinalState_Passed, Round: 1, Commit: gitCmd(t, tree, "rev-parse", "HEAD")})
	commitOnBranch(t, f.project, "base.txt", "main\n")
	head := gitCmd(t, f.project, "rev-parse", "main")

	land := f.landRun(t, false)
	f.assertHeld(t, land, head, "base.txt")
	if !strings.Contains(land.Reason, "conflict") {
		t.Fatalf("land = %+v, want a held conflict", land)
	}
	if status := gitCmd(t, f.project, "status", "--porcelain"); status != "" {
		t.Fatalf("checkout left dirty after the abort:\n%s", status)
	}
	if _, err := os.Stat(filepath.Join(f.project, ".git", "MERGE_HEAD")); !os.IsNotExist(err) {
		t.Fatal("the conflicted merge was not aborted")
	}
}

// a merge refused at its commit (a commit-msg hook here) leaves MERGE_HEAD and no conflict; the land aborts it, or
// the checkout stays mid-merge with the run's change staged and every later land holds on it
func TestLandAbortsAMergeItsCommitRefused(t *testing.T) {
	f, tree := landFixture(t)
	commitOnBranch(t, tree, "feature.txt", "branch\n")
	f.setFinal(t, &waveobj.FinalStage{State: FinalState_Passed, Round: 1, Commit: gitCmd(t, tree, "rev-parse", "HEAD")})
	head := gitCmd(t, f.project, "rev-parse", "HEAD")
	refuseCommits(t, f.project)

	land := f.landRun(t, false)
	if land.State != LandState_Held || !strings.Contains(land.Reason, "aborted") {
		t.Fatalf("land = %+v, want held on the refused, aborted merge", land)
	}
	if mergeInProgress(f.project) {
		t.Fatal("the refused merge was left in progress")
	}
	if status := gitCmd(t, f.project, "status", "--porcelain"); status != "" {
		t.Fatalf("checkout left dirty after the abort:\n%s", status)
	}
	if got := gitCmd(t, f.project, "rev-parse", "HEAD"); got != head {
		t.Fatalf("nothing may land, HEAD moved to %s", got)
	}
}

func TestLandKeepsUncommittedEdits(t *testing.T) {
	// run d9a7d94b re-ran Check and Verify for ~7 min before git merge refused the human's unstaged edit
	t.Run("an edit to a file the branch changes holds the land before Verify", func(t *testing.T) {
		f, tree := landFixture(t)
		// after the final stage, so the land would re-run Verify
		commitOnBranch(t, tree, "base.txt", "branch\n")
		out := filepath.ToSlash(t.TempDir())
		f.setLandCommands(t, "", "echo verify > "+out+"/verify")
		edit := "the human's edit\r\nwith odd bytes \x00\n"
		writeFile(t, filepath.Join(f.project, "base.txt"), edit)
		head := gitCmd(t, f.project, "rev-parse", "main")

		land := f.landRun(t, false)
		f.assertHeld(t, land, head, "unstaged edits to files the run changes: base.txt")
		if !land.Dirty {
			t.Fatalf("land = %+v, want a dirty hold the engine retries", land)
		}
		if _, err := os.Stat(filepath.Join(out, "verify")); !os.IsNotExist(err) {
			t.Fatalf("Verify ran before the hold: %v", err)
		}
		if got := readFile(t, filepath.Join(f.project, "base.txt")); got != edit {
			t.Fatalf("base.txt = %q, want the edit byte-identical", got)
		}
	})
	t.Run("an edit to the plan the base already held keeps the plan", func(t *testing.T) {
		f, _ := landFixture(t)
		if err := wstore.UpdateDag(f.ctx, f.dagID, func(g *waveobj.TaskGroup) error {
			g.PlanPath = "base.txt"
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		writeFile(t, filepath.Join(f.project, "base.txt"), "the human's edit\n")

		if land := f.landRun(t, false); land.State != LandState_Landed {
			t.Fatalf("land = %+v, want landed", land)
		}
		if got := readFile(t, filepath.Join(f.project, "base.txt")); got != "the human's edit\n" {
			t.Fatalf("base.txt = %q, want the edit intact", got)
		}
	})
	t.Run("an edit to an unrelated file lands around it", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "wrapup.txt", "wrap-up\n")
		f.setLandCommands(t, "", "true")
		writeFile(t, filepath.Join(f.project, "base.txt"), "the human's edit\n")

		if land := f.landRun(t, false); land.State != LandState_Landed {
			t.Fatalf("land = %+v, want landed", land)
		}
		if got := readFile(t, filepath.Join(f.project, "base.txt")); got != "the human's edit\n" {
			t.Fatalf("base.txt = %q, want the edit intact", got)
		}
	})
}

// the lead writes its spec or plan in the checkout before submit, and the engine commits the same file on the run's
// branch; the untracked copy is the one git would refuse to overwrite. The lead adopts a spec from the checkout and the
// run revises it: the untracked original is an earlier version of the run's file, so the land replaces it (run
// dca34385 held on it); a file the run never held stays the human's
func TestLandUntrackedEarlierVersionOfWhatTheBranchAdds(t *testing.T) {
	t.Run("a revision on the branch replaces the original", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "feature.txt", "feature, revised\n")
		writeFile(t, filepath.Join(f.project, "feature.txt"), "feature\n")

		if land := f.landRun(t, false); land.State != LandState_Landed {
			t.Fatalf("land = %+v, want landed", land)
		}
		if got := strings.ReplaceAll(readFile(t, filepath.Join(f.project, "feature.txt")), "\r\n", "\n"); got != "feature, revised\n" {
			t.Fatalf("feature.txt = %q, want the run's revision", got)
		}
	})
	t.Run("a snapshot a resubmit amended away replaces the original", func(t *testing.T) {
		f, tree := landFixture(t)
		writeFile(t, filepath.Join(tree, "feature.txt"), "feature, revised\n")
		gitCmd(t, tree, "commit", "-a", "--amend", "--no-edit")
		writeFile(t, filepath.Join(f.project, "feature.txt"), "feature\n")

		if land := f.landRun(t, false); land.State != LandState_Landed {
			t.Fatalf("land = %+v, want landed", land)
		}
		if got := strings.ReplaceAll(readFile(t, filepath.Join(f.project, "feature.txt")), "\r\n", "\n"); got != "feature, revised\n" {
			t.Fatalf("feature.txt = %q, want the run's revision", got)
		}
	})
	t.Run("a version the run never held holds the land", func(t *testing.T) {
		f, _ := landFixture(t)
		writeFile(t, filepath.Join(f.project, "feature.txt"), "the human's feature\n")
		head := gitCmd(t, f.project, "rev-parse", "main")

		f.assertHeld(t, f.landRun(t, false), head, "an untracked feature.txt in the checkout differs from the one the run adds")
		if got := readFile(t, filepath.Join(f.project, "feature.txt")); got != "the human's feature\n" {
			t.Fatalf("feature.txt = %q, want the human's file intact", got)
		}
	})
}

// a project in a subfolder of its repo: git names what the run adds from the repo root, not the project (runs
// 8cd593bb and d8a2a706 held on an identical copy)
func TestLandUntrackedCopyInASubfolderProject(t *testing.T) {
	subfolderLand := func(t *testing.T, copy string) (*mergeFixture, string) {
		t.Helper()
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "sub/spec.md", "spec\n")
		f.setFinal(t, &waveobj.FinalStage{State: FinalState_Passed, Round: 1, Commit: gitCmd(t, tree, "rev-parse", "HEAD")})
		sub := filepath.Join(f.project, "sub")
		writeFile(t, filepath.Join(sub, "spec.md"), copy)
		if err := wstore.UpdateRun(f.ctx, f.channel, f.ownerID, func(r *waveobj.Run) error {
			r.ProjectPath = sub
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		return f, sub
	}
	t.Run("an identical copy is cleared and the land merges", func(t *testing.T) {
		f, _ := subfolderLand(t, "spec\n")

		if land := f.landRun(t, false); land.State != LandState_Landed {
			t.Fatalf("land = %+v, want landed", land)
		}
		if got := gitCmd(t, f.project, "ls-files", "sub/spec.md"); got != "sub/spec.md" {
			t.Fatalf("sub/spec.md is not tracked after the land: %q", got)
		}
	})
	t.Run("a differing copy holds the land", func(t *testing.T) {
		f, sub := subfolderLand(t, "the human's spec\n")
		head := gitCmd(t, f.project, "rev-parse", "main")

		f.assertHeld(t, f.landRun(t, false), head, untrackedDiffersReason("sub/spec.md"))
		if got := readFile(t, filepath.Join(sub, "spec.md")); got != "the human's spec\n" {
			t.Fatalf("spec.md = %q, want the human's file intact", got)
		}
	})
}

// a plan is deleted once it ships: each run used to end with a wrap-up commit undoing its plan's snapshot
func TestLandDeletesTheRunsPlansInTheMerge(t *testing.T) {
	for _, sub := range []string{"", "sub"} {
		t.Run("project at "+sub+"/", func(t *testing.T) {
			f, tree := landFixture(t)
			for _, doc := range []string{"docs/spec.md", "docs/plan.md", "docs/fix.md"} {
				writeFile(t, filepath.Join(tree, doc), doc+"\n")
			}
			gitCmd(t, tree, "add", ".")
			gitCmd(t, tree, "commit", "-m", "docs: spec and plan for Coupon codes")
			f.setFinal(t, &waveobj.FinalStage{State: FinalState_Passed, Round: 1, Commit: gitCmd(t, tree, "rev-parse", "HEAD")})
			if err := wstore.UpdateDag(f.ctx, f.dagID, func(g *waveobj.TaskGroup) error {
				g.SpecPath, g.PlanPath = "docs/spec.md", "docs/plan.md"
				g.Tasks[0].Description = fmt.Sprintf(fixRoundLineFmt, 2, 1, "docs/fix.md")
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			project := filepath.Join(f.project, sub)
			if err := os.MkdirAll(project, 0o755); err != nil {
				t.Fatal(err)
			}
			if err := wstore.UpdateRun(f.ctx, f.channel, f.ownerID, func(r *waveobj.Run) error {
				r.ProjectPath = project
				return nil
			}); err != nil {
				t.Fatal(err)
			}

			if land := f.landRun(t, false); land.State != LandState_Landed {
				t.Fatalf("land = %+v, want landed", land)
			}
			if parents := strings.Fields(gitCmd(t, f.project, "log", "-1", "--format=%P")); len(parents) != 2 {
				t.Fatalf("head has parents %v, want the plans deleted in the merge commit itself", parents)
			}
			if got := gitCmd(t, f.project, "ls-tree", "-r", "--name-only", "HEAD", "docs"); got != "docs/spec.md" {
				t.Fatalf("docs after the land = %q, want only the spec", got)
			}
			if _, err := os.Stat(filepath.Join(f.project, "docs", "plan.md")); !os.IsNotExist(err) {
				t.Fatalf("the plan is still in the checkout: %v", err)
			}
		})
	}
}

func TestLandReverifiesCommitsAfterTheFinalStage(t *testing.T) {
	t.Run("a failing Verify holds", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "wrapup.txt", "wrap-up\n")
		if err := wstore.UpdateDag(f.ctx, f.dagID, func(cur *waveobj.TaskGroup) error {
			cur.Verify = "exit 1"
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		head := gitCmd(t, f.project, "rev-parse", "main")
		f.assertHeld(t, f.landRun(t, false), head, "Verify `exit 1` failed")
	})
	t.Run("a passing Check and Verify land", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "wrapup.txt", "wrap-up\n")
		out := filepath.ToSlash(t.TempDir())
		if err := wstore.UpdateDag(f.ctx, f.dagID, func(cur *waveobj.TaskGroup) error {
			cur.Check = "test -f wrapup.txt && echo check > " + out + "/check"
			cur.Verify = "test -f wrapup.txt && echo verify > " + out + "/verify"
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		if land := f.landRun(t, false); land.State != LandState_Landed {
			t.Fatalf("land = %+v, want landed", land)
		}
		for _, name := range []string{"check", "verify"} {
			if _, err := os.Stat(filepath.Join(out, name)); err != nil {
				t.Fatalf("%s did not run in the landing tree: %v", name, err)
			}
		}
	})
	// run 33880f82's docs-only wrap-ups paid for a whole Check (tsc, go vet, a build) that Markdown cannot break
	t.Run("a docs-only wrap-up skips Check and still runs Verify", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "docs/wrapup.md", "wrap-up\n")
		out := filepath.ToSlash(t.TempDir())
		f.setLandCommands(t, "exit 1", "echo verify > "+out+"/verify")
		if land := f.landRun(t, false); land.State != LandState_Landed {
			t.Fatalf("land = %+v, want landed without Check", land)
		}
		if _, err := os.Stat(filepath.Join(out, "verify")); err != nil {
			t.Fatalf("Verify did not run: %v", err)
		}
	})
	t.Run("a wrap-up with code beside its docs runs Check", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "wrapup.md", "wrap-up\n")
		commitOnBranch(t, tree, "code.txt", "code\n")
		f.setLandCommands(t, "exit 1", "true")
		head := gitCmd(t, f.project, "rev-parse", "main")
		f.assertHeld(t, f.landRun(t, false), head, "Check `exit 1` failed")
	})
	t.Run("a docs-only wrap-up on a moved base runs Check", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "wrapup.md", "wrap-up\n")
		commitOnBase(t, f.project, "upstream.txt", "base\n")
		f.setLandCommands(t, "exit 1", "true")
		head := gitCmd(t, f.project, "rev-parse", "main")
		f.assertHeld(t, f.landRun(t, false), head, "Check `exit 1` failed")
	})
	t.Run("a verified commit that cannot be listed runs Check", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "wrapup.md", "wrap-up\n")
		f.setFinal(t, &waveobj.FinalStage{State: FinalState_Passed, Round: 1, Commit: strings.Repeat("0", 40)})
		f.setLandCommands(t, "exit 1", "true")
		head := gitCmd(t, f.project, "rev-parse", "main")
		f.assertHeld(t, f.landRun(t, false), head, "Check `exit 1` failed")
	})
	// run c84aa179's Check was killed from outside mid-land, and the hold read as a failure of the run's work
	t.Run("a Check killed from outside holds with a retry", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "code.txt", "code\n")
		f.setLandCommands(t, "task check:ts", "true")
		orig := runPlanCommand
		runPlanCommand = func(ctx context.Context, dir, command string, env []string, timeout time.Duration, progress planProgress) (string, error) {
			if command == "task check:ts" {
				return "", &planCommandError{exitCode: 1073807364, killed: "exit 0x40010004"}
			}
			return orig(ctx, dir, command, env, timeout, progress)
		}
		restoreAfterStages(t, func() { runPlanCommand = orig })
		head := gitCmd(t, f.project, "rev-parse", "main")
		land := f.landRun(t, false)
		f.assertHeld(t, land, head, "Check `task check:ts` did not finish")
		for _, want := range []string{"killed from outside (exit 0x40010004)", "`wsh runs land " + f.ownerID + "` runs it again"} {
			if !strings.Contains(land.Reason, want) {
				t.Fatalf("held reason %q, want it to contain %q", land.Reason, want)
			}
		}
	})
	t.Run("an unmoved branch runs nothing", func(t *testing.T) {
		f, _ := landFixture(t)
		if err := wstore.UpdateDag(f.ctx, f.dagID, func(cur *waveobj.TaskGroup) error {
			cur.Verify = "exit 1"
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		if land := f.landRun(t, false); land.State != LandState_Landed {
			t.Fatalf("land = %+v, want landed without re-running Verify", land)
		}
	})
}

func (f *mergeFixture) setLandCommands(t *testing.T, check, verify string) {
	t.Helper()
	if err := wstore.UpdateDag(f.ctx, f.dagID, func(cur *waveobj.TaskGroup) error {
		cur.Check, cur.Verify = check, verify
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

// commitOnBase commits file on the checkout's branch, as another session would. Only that file: "." would also
// commit the landing tree nested under .waveterm, which a real base never holds.
func commitOnBase(t *testing.T, project, file, content string) {
	t.Helper()
	writeFile(t, filepath.Join(project, file), content)
	gitCmd(t, project, "add", "--", file)
	gitCmd(t, project, "commit", "-m", "change "+file)
}

// mergeInProgress reports whether dir is stopped inside a merge.
func mergeInProgress(dir string) bool {
	return exec.Command("git", "-C", dir, "rev-parse", "-q", "--verify", "MERGE_HEAD").Run() == nil
}

func TestLandChecksTheRunMergedWithItsMovedBase(t *testing.T) {
	t.Run("the check sees the base's commits and lands with no note", func(t *testing.T) {
		f, _ := landFixture(t)
		commitOnBase(t, f.project, "upstream.txt", "base\n")
		f.setLandCommands(t, "", "test -f upstream.txt && test -f feature.txt")
		land := f.landRun(t, false)
		if land.State != LandState_Landed || len(land.Notes) != 0 {
			t.Fatalf("land = %+v, want landed with no unverified-combination note", land)
		}
	})
	t.Run("a Verify that fails on the combination holds, and the tree is put back", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBase(t, f.project, "upstream.txt", "base\n")
		f.setLandCommands(t, "", "test ! -f upstream.txt")
		head := gitCmd(t, f.project, "rev-parse", "main")
		branchHead := gitCmd(t, tree, "rev-parse", "HEAD")
		f.assertHeld(t, f.landRun(t, false), head, "Verify `test ! -f upstream.txt` failed")
		if mergeInProgress(tree) || gitCmd(t, tree, "rev-parse", "HEAD") != branchHead {
			t.Fatal("the landing tree is left mid-merge or moved")
		}
		if _, err := os.Stat(filepath.Join(tree, "upstream.txt")); !os.IsNotExist(err) {
			t.Fatalf("the base's file is left in the landing tree, stat err %v", err)
		}
	})
	t.Run("a conflict with the base holds, and the tree is put back", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBase(t, f.project, "feature.txt", "the base's own feature\n")
		f.setLandCommands(t, "", "true")
		head := gitCmd(t, f.project, "rev-parse", "main")
		f.assertHeld(t, f.landRun(t, false), head, "feature.txt")
		if mergeInProgress(tree) {
			t.Fatal("the landing tree is left mid-merge")
		}
	})
	t.Run("Verify is scoped to what changed since the verified commit", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "wrapup.md", "wrap-up\n")
		commitOnBase(t, f.project, "upstream.txt", "base\n")
		out := filepath.ToSlash(t.TempDir())
		f.setLandCommands(t, "", `cat "$ARC_VERIFY_CHANGED" > `+out+`/changed`)
		if land := f.landRun(t, false); land.State != LandState_Landed {
			t.Fatalf("land = %+v, want landed", land)
		}
		if got := strings.Fields(readFile(t, filepath.Join(out, "changed"))); !reflect.DeepEqual(got, []string{"upstream.txt", "wrapup.md"}) {
			t.Fatalf("the scope is the wrap-up plus the base's change, got %q", got)
		}
	})
	t.Run("a base commit that lands during the check is still noted", func(t *testing.T) {
		f, _ := landFixture(t)
		commitOnBase(t, f.project, "upstream.txt", "base\n")
		// the check itself moves main, the way another session's commit would
		f.setLandCommands(t, "git -C '"+filepath.ToSlash(f.project)+"' commit -q --allow-empty -m late", "true")
		land := f.landRun(t, false)
		want := []string{"merged onto 1 commit that landed on main during the run; the combination was not verified"}
		if land.State != LandState_Landed || !reflect.DeepEqual(land.Notes, want) {
			t.Fatalf("land = %+v, want landed noting only the late commit", land)
		}
	})
}

// a Check the base already failed at submit fails on the merged base too; holding on it would leave no way to land
func TestLandNotesACheckFailureTheBaseShares(t *testing.T) {
	setup := func(t *testing.T, verify string) *mergeFixture {
		f, _ := landFixture(t)
		commitOnBase(t, f.project, "upstream.txt", "base\n")
		f.setLandCommands(t, "echo 'error TS2307: three'; exit 2", verify)
		if err := wstore.UpdateDag(f.ctx, f.dagID, func(cur *waveobj.TaskGroup) error {
			cur.BaseCheck = &waveobj.BaseCheck{State: BaseCheckState_Failed, Commit: "abc", Detail: "exit 2: error TS2307"}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		return f
	}
	t.Run("it lands with a note", func(t *testing.T) {
		land := setup(t, "true").landRun(t, false)
		if land.State != LandState_Landed || !slices.ContainsFunc(land.Notes, func(n string) bool {
			return strings.Contains(n, "already failed on the base") && strings.Contains(n, "TS2307")
		}) {
			t.Fatalf("land = %+v, want landed with a note on the shared Check failure", land)
		}
	})
	t.Run("a failing Verify still holds", func(t *testing.T) {
		f := setup(t, "exit 1")
		head := gitCmd(t, f.project, "rev-parse", "main")
		f.assertHeld(t, f.landRun(t, false), head, "Verify `exit 1` failed")
	})
}

// a landing tree someone left mid-merge is not a tree the check can speak for
func TestLandHoldsALandingTreeLeftMidMerge(t *testing.T) {
	f, tree := landFixture(t)
	commitOnBranch(t, tree, "wrapup.md", "wrap-up\n")
	gitCmd(t, f.project, "branch", "side", "main")
	gitCmd(t, f.project, "switch", "-q", "side")
	commitOnBase(t, f.project, "side.txt", "side\n")
	gitCmd(t, f.project, "switch", "-q", "main")
	gitCmd(t, tree, "merge", "--no-commit", "--no-ff", "side")
	f.setLandCommands(t, "", "true")
	head := gitCmd(t, f.project, "rev-parse", "main")
	f.assertHeld(t, f.landRun(t, false), head, "mid-merge")
}

// whether the landing tree is mid-merge is asked before the check runs there: a probe git could not answer read as
// "no", so the check ran over the open merge, the run landed, and the land removed the tree with the merge in it
func TestLandHoldsWhenGitCannotSayTheLandingTreeIsMidMerge(t *testing.T) {
	f, tree := landFixture(t)
	commitOnBranch(t, tree, "wrapup.md", "wrap-up\n")
	gitDir := gitCmd(t, tree, "rev-parse", "--git-dir")
	if !filepath.IsAbs(gitDir) {
		gitDir = filepath.Join(tree, gitDir)
	}
	// a merge with nothing to change: the tree has no uncommitted changes for landingTreeHold to see
	writeFile(t, filepath.Join(gitDir, "MERGE_HEAD"), gitCmd(t, f.project, "rev-parse", "main")+"\n")
	marker := filepath.ToSlash(filepath.Join(t.TempDir(), "verified"))
	f.setLandCommands(t, "", "touch '"+marker+"'")
	failGit(t, tree, "MERGE_HEAD")
	head := gitCmd(t, f.project, "rev-parse", "main")

	f.assertHeld(t, f.landRun(t, false), head, "mid-merge")
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatalf("Verify ran over the open merge, stat err %v", err)
	}
	if !mergeInProgress(tree) {
		t.Fatal("the landing tree's open merge is gone")
	}
}

func TestLandNotesCommitsThatLandedOnTheBaseDuringTheRun(t *testing.T) {
	f, _ := landFixture(t)
	commitOnBranch(t, f.project, "one.txt", "1\n")
	commitOnBranch(t, f.project, "two.txt", "2\n")

	land := f.landRun(t, false)
	want := []string{"merged onto 2 commits that landed on main during the run; the combination was not verified"}
	if land.State != LandState_Landed || !reflect.DeepEqual(land.Notes, want) {
		t.Fatalf("land = %+v, want landed with notes %q", land, want)
	}
}

func TestLandLeavesACheckoutLandedRunAlone(t *testing.T) {
	f := newMergeFixture(t, []waveobj.TaskNode{{ID: "t-0", Label: "first"}})
	if err := wstore.UpdateRun(f.ctx, f.channel, f.ownerID, func(r *waveobj.Run) error {
		r.BaseBranch, r.Status = "main", jarvis.RunStatus_Done
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if land := f.landRun(t, false); land != nil {
		t.Fatalf("land = %+v, want nothing for a checkout-landed run", land)
	}
	if got := f.owner(t).Land; got != nil {
		t.Fatalf("stored land = %+v, want none", got)
	}
}

// a held land the human merged by hand, after its branch and tree were removed, is landed on the merge that took in
// the commit the run completed on, whatever the final stage said
func TestLandRecognizesAHandMergeAfterItsBranchIsGone(t *testing.T) {
	f, tree := landFixture(t)
	f.setFinal(t, &waveobj.FinalStage{State: FinalState_Failed, Round: 2})
	tip := gitCmd(t, tree, "rev-parse", "HEAD")
	if err := wstore.UpdateRun(f.ctx, f.channel, f.ownerID, func(r *waveobj.Run) error {
		r.EndCommit = tip
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	f.assertHeld(t, f.landRun(t, false), gitCmd(t, f.project, "rev-parse", "main"), "final stage failed")

	gitCmd(t, f.project, "merge", "--no-ff", "-m", "by hand", "wave/"+f.ownerID)
	merge := gitCmd(t, f.project, "rev-parse", "HEAD")
	commitOnBase(t, f.project, "later.txt", "later\n")
	if err := RemoveRunWorktree(f.ctx, f.project, f.ownerID); err != nil {
		t.Fatal(err)
	}
	head := gitCmd(t, f.project, "rev-parse", "HEAD")

	land := f.landRun(t, false)
	if land.State != LandState_Landed || land.Commit != merge || land.Reason != "" || len(land.Notes) != 0 {
		t.Fatalf("land = %+v, want landed on the hand merge %s", land, merge)
	}
	if got := gitCmd(t, f.project, "rev-parse", "HEAD"); got != head {
		t.Fatalf("main moved from %s to %s", head, got)
	}
}

// a branch merged by hand while it still exists lands without a second merge, and its tree and branch go
func TestLandRecognizesAHandMergedBranch(t *testing.T) {
	f, tree := landFixture(t)
	gitCmd(t, f.project, "merge", "--ff-only", "wave/"+f.ownerID)
	head := gitCmd(t, f.project, "rev-parse", "HEAD")

	land := f.landRun(t, false)
	if land.State != LandState_Landed || land.Commit != head {
		t.Fatalf("land = %+v, want landed on the fast-forwarded tip %s", land, head)
	}
	if got := gitCmd(t, f.project, "rev-parse", "HEAD"); got != head {
		t.Fatalf("main moved from %s to %s", head, got)
	}
	if _, err := os.Stat(tree); !os.IsNotExist(err) {
		t.Fatalf("the landing tree is still there: %v", err)
	}
	if branchExists(f.project, "wave/"+f.ownerID) {
		t.Fatal("the run's branch was not deleted")
	}
}

// run 1409ee43: another session's edits held the land, that session then committed them, and the run sat held
// until the human asked how to land it. A hold made only by uncommitted changes retries once they are gone.
func TestADirtyHoldLandsOnceTheCheckoutIsClean(t *testing.T) {
	t.Run("a staged change another session then commits", func(t *testing.T) {
		f, _ := landFixture(t)
		writeFile(t, filepath.Join(f.project, "other.txt"), "another session's work\n")
		gitCmd(t, f.project, "add", "other.txt")
		head := gitCmd(t, f.project, "rev-parse", "main")
		land := f.landRun(t, false)
		f.assertHeld(t, land, head, "staged changes")
		if !land.Dirty {
			t.Fatalf("land = %+v, want a dirty hold", land)
		}

		retryHeldLands(f.ctx)
		waitStages(t)
		f.assertHeld(t, f.owner(t).Land, head, "staged changes")

		gitCmd(t, f.project, "commit", "-m", "another session's work")
		retryHeldLands(f.ctx)
		waitStages(t)
		if got := f.owner(t).Land; got == nil || got.State != LandState_Landed || got.Commit != gitCmd(t, f.project, "rev-parse", "HEAD") {
			t.Fatalf("land = %+v, want landed on the checkout's new head", got)
		}
	})
	t.Run("an unstaged edit another session then reverts", func(t *testing.T) {
		f, tree := landFixture(t)
		commitOnBranch(t, tree, "base.txt", "branch\n")
		f.setFinal(t, &waveobj.FinalStage{State: FinalState_Passed, Round: 1, Commit: gitCmd(t, tree, "rev-parse", "HEAD")})
		writeFile(t, filepath.Join(f.project, "base.txt"), "another session's edit\n")
		if land := f.landRun(t, false); land.State != LandState_Held || !land.Dirty {
			t.Fatalf("land = %+v, want a dirty hold", land)
		}

		gitCmd(t, f.project, "checkout", "--", "base.txt")
		retryHeldLands(f.ctx)
		waitStages(t)
		if got := f.owner(t).Land; got == nil || got.State != LandState_Landed {
			t.Fatalf("land = %+v, want landed", got)
		}
	})
	t.Run("a forced land keeps its force", func(t *testing.T) {
		f, _ := landFixture(t)
		f.setFinal(t, &waveobj.FinalStage{State: FinalState_Failed, Round: 2, Detail: "Check failed"})
		writeFile(t, filepath.Join(f.project, "other.txt"), "staged\n")
		gitCmd(t, f.project, "add", "other.txt")
		if land := f.landRun(t, true); land.State != LandState_Held || !land.Dirty || !land.Force {
			t.Fatalf("land = %+v, want a forced dirty hold", land)
		}

		gitCmd(t, f.project, "commit", "-m", "staged")
		retryHeldLands(f.ctx)
		waitStages(t)
		if got := f.owner(t).Land; got == nil || got.State != LandState_Landed {
			t.Fatalf("land = %+v, want landed past the failed final stage", got)
		}
	})
	t.Run("a failed final stage's hold lands once a rerun passed", func(t *testing.T) {
		f, _ := landFixture(t)
		f.setFinal(t, &waveobj.FinalStage{State: FinalState_Failed, Round: 1, Detail: "docker is not running"})
		head := gitCmd(t, f.project, "rev-parse", "main")
		f.assertHeld(t, f.landRun(t, false), head, finalFailedHold)

		// the rerun is still running: nothing lands yet
		f.setFinal(t, &waveobj.FinalStage{State: FinalState_Checking, Round: 1})
		retryHeldLands(f.ctx)
		waitStages(t)
		f.assertHeld(t, f.owner(t).Land, head, finalFailedHold)

		f.setFinal(t, &waveobj.FinalStage{State: FinalState_Passed, Round: 1})
		retryHeldLands(f.ctx)
		waitStages(t)
		if got := f.owner(t).Land; got == nil || got.State != LandState_Landed {
			t.Fatalf("land = %+v, want landed after the rerun passed", got)
		}
	})
	t.Run("a hold that is not a dirty checkout waits for the human", func(t *testing.T) {
		f, _ := landFixture(t)
		gitCmd(t, f.project, "checkout", "-b", "x")
		head := gitCmd(t, f.project, "rev-parse", "main")
		if land := f.landRun(t, false); land.State != LandState_Held || land.Dirty {
			t.Fatalf("land = %+v, want a hold that is not dirty", land)
		}

		gitCmd(t, f.project, "checkout", "main")
		retryHeldLands(f.ctx)
		waitStages(t)
		f.assertHeld(t, f.owner(t).Land, head, "checkout is on x, not main")
	})
}

// The land removes the landing tree with `worktree remove --force`, so changes the lead left uncommitted there
// would be deleted with it, after a final stage that may have passed on them.
func TestLandHoldsUncommittedChangesInTheLandingTree(t *testing.T) {
	f, tree := landFixture(t)
	writeFile(t, filepath.Join(tree, "feature.txt"), "the lead's uncommitted fix\n")
	head := gitCmd(t, f.project, "rev-parse", "main")

	land := f.landRun(t, false)
	f.assertHeld(t, land, head, "uncommitted changes to feature.txt")
	if got := readFile(t, filepath.Join(tree, "feature.txt")); got != "the lead's uncommitted fix\n" {
		t.Fatalf("feature.txt = %q, want the change kept", got)
	}
}

// Another run's merge Verify holds the checkout's claim for up to its timeout, and another land for as long as its
// merge: both let go by themselves, so the land waits for them instead of for a human.
func TestABusyCheckoutHoldLandsOnceTheClaimIsFree(t *testing.T) {
	f, _ := landFixture(t)
	other, err := claimProject(f.project, "other-dag", "t-9")
	if err != nil {
		t.Fatal(err)
	}
	head := gitCmd(t, f.project, "rev-parse", "main")
	land := f.landRun(t, false)
	f.assertHeld(t, land, head, "busy")
	if !land.Busy {
		t.Fatalf("land = %+v, want a busy hold the engine retries", land)
	}

	retryHeldLands(f.ctx)
	waitStages(t)
	f.assertHeld(t, f.owner(t).Land, head, "busy")

	releaseProject(f.project, other)
	retryHeldLands(f.ctx)
	waitStages(t)
	if got := f.owner(t).Land; got == nil || got.State != LandState_Landed {
		t.Fatalf("land = %+v, want landed once the claim was free", got)
	}
}

// setTasks replaces the dag's tasks, each done and merged unless it carries a state.
func (f *mergeFixture) setTasks(t *testing.T, tasks ...waveobj.TaskNode) {
	t.Helper()
	for i := range tasks {
		if tasks[i].State == "" {
			tasks[i].State, tasks[i].Merged = TaskState_Done, true
		}
	}
	if err := wstore.UpdateDag(f.ctx, f.dagID, func(cur *waveobj.TaskGroup) error {
		cur.Tasks = tasks
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

func (f *mergeFixture) landedNote(commit, tasks string) string {
	return "landed " + commit + " (run " + f.ownerID + ", " + tasks + ")"
}

func TestALandTicksTheChunksItsTasksBuilt(t *testing.T) {
	failedFinal := &waveobj.FinalStage{State: FinalState_Failed, Round: 3, Detail: "Check failed"}
	cases := []struct {
		name  string
		tasks []waveobj.TaskNode
		final *waveobj.FinalStage // nil keeps the fixture's passed one
		force bool
		want  map[string]string // chunk label to the tasks its note names
		open  []string
	}{
		{name: "each task's own chunk", tasks: []waveobj.TaskNode{{ID: "t-0", Chunks: []string{"one"}}, {ID: "t-1", Chunks: []string{"two"}}},
			want: map[string]string{"one": "task t-0", "two": "task t-1"}, open: []string{"three"}},
		{name: "one tick for a chunk two tasks name, by label and by number", tasks: []waveobj.TaskNode{{ID: "t-0", Chunks: []string{"two"}}, {ID: "t-1", Chunks: []string{"2", "two"}}},
			want: map[string]string{"two": "tasks t-0, t-1"}},
		{name: "a chunk a skipped task names too stays open", tasks: []waveobj.TaskNode{{ID: "t-0", Chunks: []string{"one", "two"}}, {ID: "t-1", Chunks: []string{"two"}, State: TaskState_Skipped}},
			want: map[string]string{"one": "task t-0"}, open: []string{"two"}},
		{name: "a finished task whose lane never merged did not land", tasks: []waveobj.TaskNode{{ID: "t-0", Chunks: []string{"one"}}, {ID: "t-1", Chunks: []string{"two"}, State: TaskState_Done}},
			final: failedFinal, force: true, want: map[string]string{"one": "task t-0"}, open: []string{"two"}},
		{name: "a forced land past a failed final stage", tasks: []waveobj.TaskNode{{ID: "t-0", Chunks: []string{"one"}}},
			final: failedFinal, force: true, want: map[string]string{"one": "task t-0"}},
		{name: "a chunk gone from the initiative costs only its own tick", tasks: []waveobj.TaskNode{{ID: "t-0", Chunks: []string{"renamed away", "one"}}},
			want: map[string]string{"one": "task t-0"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f, _ := landFixture(t)
			effort := f.effortFor(t, "one", "two", "three")
			f.setTasks(t, c.tasks...)
			if c.final != nil {
				f.setFinal(t, c.final)
			}

			land := f.landRun(t, c.force)

			if land.State != LandState_Landed {
				t.Fatalf("land = %+v, want landed", land)
			}
			for label, tasks := range c.want {
				assertChunkTicked(t, f.ctx, effort, label, f.landedNote(land.Commit, tasks))
			}
			for _, label := range c.open {
				assertChunkOpen(t, f.ctx, effort, label, "the run landed")
			}
		})
	}
}

// the human or the conductor can tick a chunk before the land does
func TestALandLeavesADoneChunkAlone(t *testing.T) {
	f, _ := landFixture(t)
	effort := f.effortFor(t, "one")
	f.setTasks(t, waveobj.TaskNode{ID: "t-0", Chunks: []string{"one"}})
	if err := effortstore.Update(f.ctx, effort, func(e *waveobj.Effort) error {
		return jarvis.ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setChunkStatus", Chunk: "one", Status: "done", Note: "by hand"}}, "", 1)
	}); err != nil {
		t.Fatal(err)
	}

	f.landRun(t, false)

	assertChunkTicked(t, f.ctx, effort, "one", "by hand")
}

func TestALandWithAnUnreadableInitiativeStillLands(t *testing.T) {
	f, _ := landFixture(t)
	effort := f.effortFor(t, "one")
	f.setTasks(t, waveobj.TaskNode{ID: "t-0", Chunks: []string{"one"}})
	if err := wstore.UpdateDag(f.ctx, f.dagID, func(cur *waveobj.TaskGroup) error {
		cur.EffortOID = effort + "-gone"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if land := f.landRun(t, false); land.State != LandState_Landed {
		t.Fatalf("land = %+v, want landed", land)
	}
}

func TestAHeldLandTicksOnlyOnceARetryLands(t *testing.T) {
	f, _ := landFixture(t)
	effort := f.effortFor(t, "one")
	f.setTasks(t, waveobj.TaskNode{ID: "t-0", Chunks: []string{"one"}})
	writeFile(t, filepath.Join(f.project, "other.txt"), "another session's work\n")
	gitCmd(t, f.project, "add", "other.txt")
	if land := f.landRun(t, false); land.State != LandState_Held {
		t.Fatalf("land = %+v, want held", land)
	}
	assertChunkOpen(t, f.ctx, effort, "one", "the land is held")

	gitCmd(t, f.project, "commit", "-m", "another session's work")
	retryHeldLands(f.ctx)
	waitStages(t)

	land := f.owner(t).Land
	if land.State != LandState_Landed {
		t.Fatalf("land = %+v, want the retry to land", land)
	}
	assertChunkTicked(t, f.ctx, effort, "one", f.landedNote(land.Commit, "task t-0"))
}

func TestACancelledRunTicksNothing(t *testing.T) {
	f, _ := landFixture(t)
	effort := f.effortFor(t, "one")
	f.setTasks(t, waveobj.TaskNode{ID: "t-0", Chunks: []string{"one"}})
	if err := wstore.UpdateRun(f.ctx, f.channel, f.ownerID, func(r *waveobj.Run) error {
		r.Status = jarvis.RunStatus_Cancelled
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if land, err := LandRun(f.ctx, f.channel, f.ownerID, true); err == nil {
		t.Fatalf("a cancelled run landed: %+v", land)
	}
	assertChunkOpen(t, f.ctx, effort, "one", "the run was cancelled")
}

// Arc can stop at any point between the merge and the save of the landed state, and a landed run never lands again
func TestALandCutOffAfterItsMergeTicksOnce(t *testing.T) {
	setup := func(t *testing.T) (*mergeFixture, string) {
		f, tree := landFixture(t)
		effort := f.effortFor(t, "one")
		f.setTasks(t, waveobj.TaskNode{ID: "t-0", Chunks: []string{"one"}})
		tip := gitCmd(t, tree, "rev-parse", "HEAD")
		if err := wstore.UpdateRun(f.ctx, f.channel, f.ownerID, func(r *waveobj.Run) error {
			r.EndCommit = tip
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		return f, effort
	}
	landTwice := func(t *testing.T, f *mergeFixture, effort, merge string) {
		t.Helper()
		for range 2 {
			if land := f.landRun(t, false); land.State != LandState_Landed || land.Commit != merge {
				t.Fatalf("land = %+v, want landed on the merge already made, %s", land, merge)
			}
			assertChunkTicked(t, f.ctx, effort, "one", f.landedNote(merge, "task t-0"))
		}
	}
	t.Run("before the tick", func(t *testing.T) {
		f, effort := setup(t)
		gitCmd(t, f.project, "merge", "--no-ff", "-m", "the land's merge", "wave/"+f.ownerID)
		if err := RemoveRunWorktree(f.ctx, f.project, f.ownerID); err != nil {
			t.Fatal(err)
		}
		if err := wstore.UpdateRun(f.ctx, f.channel, f.ownerID, func(r *waveobj.Run) error {
			r.Land = &waveobj.RunLand{State: LandState_Pending}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		landTwice(t, f, effort, gitCmd(t, f.project, "rev-parse", "HEAD"))
	})
	t.Run("before the landed state was saved", func(t *testing.T) {
		f, effort := setup(t)
		ctx, stop := context.WithCancel(f.ctx)
		orig := removeLandingTree
		removeLandingTree = func(ctx context.Context, project, runID string) error {
			err := orig(ctx, project, runID)
			stop()
			return err
		}
		restoreAfterStages(t, func() { removeLandingTree = orig })
		if land, err := LandRun(ctx, f.channel, f.ownerID, false); err == nil {
			t.Fatalf("setup: the landed state was saved: %+v", land)
		}
		merge := gitCmd(t, f.project, "rev-parse", "HEAD")
		assertChunkTicked(t, f.ctx, effort, "one", f.landedNote(merge, "task t-0"))
		landTwice(t, f, effort, merge)
	})
}
