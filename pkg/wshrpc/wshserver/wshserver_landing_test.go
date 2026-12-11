// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/harness"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/runroute"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

var landingRepoTemplate struct {
	once sync.Once
	dir  string
}

// gitIn runs git in dir and returns its trimmed output.
func gitIn(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

// newLandingRepo is a git project with one commit on main, with the test's own engine worktree root.
func newLandingRepo(t *testing.T) (string, func(args ...string) string) {
	t.Helper()
	useTestWorktreeRoot(t)
	return copyBaseRepo(t)
}

// copyBaseRepo is a git project with one commit on main. It copies a repo built once per test process: building
// each took six git launches, a fifth of the package's. It sets no package global, so a parallel test may call it.
func copyBaseRepo(t *testing.T) (string, func(args ...string) string) {
	t.Helper()
	landingRepoTemplate.once.Do(func() {
		dir, err := os.MkdirTemp(testTmpDir, "repo-template-*")
		if err != nil {
			t.Fatal(err)
		}
		gitIn(t, dir, "init", "-b", "main")
		gitIn(t, dir, "config", "user.email", "t@test")
		gitIn(t, dir, "config", "user.name", "t")
		// each commit would otherwise launch a `git maintenance run --auto`
		gitIn(t, dir, "config", "maintenance.auto", "false")
		if err := os.WriteFile(filepath.Join(dir, "base.txt"), []byte("base\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		gitIn(t, dir, "add", ".")
		gitIn(t, dir, "commit", "-m", "base")
		if err := os.RemoveAll(filepath.Join(dir, ".git", "hooks")); err != nil {
			t.Fatal(err)
		}
		landingRepoTemplate.dir = dir
	})
	if landingRepoTemplate.dir == "" {
		t.Fatal("the repo template failed to build in an earlier test")
	}
	dir := t.TempDir()
	if err := os.CopyFS(dir, os.DirFS(landingRepoTemplate.dir)); err != nil {
		t.Fatal(err)
	}
	return dir, func(args ...string) string {
		t.Helper()
		return gitIn(t, dir, args...)
	}
}

// a lead's bare `wsh jarvis complete` records the landing branch's tip, not the checkout's head, which is
// the human's work
func TestLeadCompletingABranchRunRecordsTheLandingTip(t *testing.T) {
	f := newLeadCompleteFixture(t)
	ctx := context.Background()
	tree, err := orchestrate.CreateRunWorktree(ctx, f.projectDir, f.owner.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(tree, "landed.txt"), []byte("lane\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	f.git(t, "-C", tree, "add", "landed.txt")
	f.git(t, "-C", tree, "commit", "-m", "run t-1: landed")
	if err := wstore.UpdateRun(ctx, f.channelId, f.owner.ID, func(r *waveobj.Run) error {
		r.LandPath = tree
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	run := f.complete(t, f.owner.ID)
	if tip := f.git(t, "rev-parse", "wave/"+f.owner.ID); run.EndCommit != tip {
		t.Fatalf("EndCommit = %q, want the landing tip %s", run.EndCommit, tip)
	}
}

// writeProjectSetup checks body in as dir's .arc/setup.
func writeProjectSetup(t *testing.T, dir, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Join(dir, ".arc"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".arc", "setup"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestDagSubmitRunsSetupInTheLandingTree(t *testing.T) {
	ctx := context.Background()
	// newRun returns the run's project, a submit of the plan whose Setup is setup (no Setup line when empty) in
	// the given context, and a read of the dag that submit stored
	newRun := func(t *testing.T, landPath, setup string) (string, func(context.Context) error, func() *waveobj.TaskGroup) {
		t.Helper()
		ch, err := wstore.CreateChannel(ctx, "landing-setup", t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		run := jarvis.NewRun("g", "ws", ch.ProjectPath, nil, jarvis.RunMode_Orchestrator, jarvis.DefaultOrchestratorPlaybook(), 1)
		run.Status = jarvis.RunStatus_Planning
		run.LandPath = landPath
		if err := wstore.AppendRun(ctx, ch.OID, run); err != nil {
			t.Fatal(err)
		}
		// a branch-landed submit commits its plan in the landing tree, so the plan is written there
		planDir := t.TempDir()
		if landPath != "" {
			planDir = landPath
		}
		plan := filepath.Join(planDir, "plan.md")
		body := "### Task 1: input\n"
		if setup != "" {
			body = "**Setup:** `" + setup + "`\n\n" + body
		}
		if err := os.WriteFile(plan, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		do := func(c context.Context) error {
			_, err := (&WshServer{}).DagSubmitCommand(c, wshrpc.CommandDagSubmitData{ChannelId: ch.OID, RunId: run.ID, PlanPath: plan})
			return err
		}
		dag := func() *waveobj.TaskGroup {
			t.Helper()
			stored, err := wstore.GetRun(ctx, ch.OID, run.ID)
			if err != nil {
				t.Fatal(err)
			}
			g, err := wstore.GetDag(ctx, stored.DagORef)
			if err != nil {
				t.Fatal(err)
			}
			return g
		}
		return ch.ProjectPath, do, dag
	}
	submit := func(t *testing.T, landPath, setup string) (string, error) {
		t.Helper()
		project, do, _ := newRun(t, landPath, setup)
		return project, do(ctx)
	}
	// c84aa179: a plan with no Setup line left the landing tree without node_modules
	t.Run("a plan with no Setup line runs the project's default", func(t *testing.T) {
		tree, _ := newLandingRepo(t)
		writeProjectSetup(t, tree, "echo ok > default.txt")
		_, do, dag := newRun(t, tree, "")
		if err := do(ctx); err != nil {
			t.Fatalf("submit: %v", err)
		}
		if _, err := os.Stat(filepath.Join(tree, "default.txt")); err != nil {
			t.Fatalf("the default Setup did not run in the landing tree: %v", err)
		}
		// and the dag carries it, so worker, bisect, base-check and final trees run it too
		if g := dag(); g.Setup != "echo ok > default.txt" {
			t.Fatalf("dag Setup = %q, want the project default", g.Setup)
		}
	})

	t.Run("the plan's Setup line wins over the project default", func(t *testing.T) {
		tree, _ := newLandingRepo(t)
		writeProjectSetup(t, tree, "echo ok > default.txt")
		project, do, dag := newRun(t, tree, "echo ok > plan.txt")
		if err := do(ctx); err != nil {
			t.Fatalf("submit: %v", err)
		}
		if _, err := os.Stat(filepath.Join(tree, "plan.txt")); err != nil {
			t.Fatalf("the plan's Setup did not run in the landing tree: %v", err)
		}
		if _, err := os.Stat(filepath.Join(project, "plan.txt")); err == nil {
			t.Fatal("setup ran in the project checkout")
		}
		if _, err := os.Stat(filepath.Join(tree, "default.txt")); err == nil {
			t.Fatal("the project default ran although the plan names a Setup")
		}
		if g := dag(); g.Setup != "echo ok > plan.txt" {
			t.Fatalf("dag Setup = %q, want the plan's", g.Setup)
		}
	})

	t.Run("a malformed default fails the submit", func(t *testing.T) {
		tree, _ := newLandingRepo(t)
		writeProjectSetup(t, tree, "a\nb\n")
		_, do, _ := newRun(t, tree, "")
		if err := do(ctx); err == nil || !strings.Contains(err.Error(), "must hold one command") {
			t.Fatalf("submit err = %v, want the one-command refusal", err)
		}
	})

	// a lead's `dag submit` carries a short RPC deadline; a Setup such as a fresh install outlives it
	t.Run("setup is not bound by the submit's deadline", func(t *testing.T) {
		tree, _ := newLandingRepo(t)
		_, do, _ := newRun(t, tree, "echo > started && until [ -f release ]; do sleep 0.05; done && echo ok > prepared.txt")
		// the deadline passes while setup runs, not on a timer: the work before setup is still bound by it,
		// and on a loaded machine a fixed 500ms expired there (loading run: context deadline exceeded)
		short, cancel := context.WithCancel(ctx)
		defer cancel()
		submitted := make(chan struct{})
		go func() {
			for {
				select {
				case <-submitted:
					return
				case <-time.After(20 * time.Millisecond):
				}
				if _, err := os.Stat(filepath.Join(tree, "started")); err == nil {
					break
				}
			}
			cancel()
			if err := os.WriteFile(filepath.Join(tree, "release"), nil, 0o644); err != nil {
				t.Errorf("releasing setup: %v", err)
			}
		}()
		err := do(short)
		close(submitted)
		if err != nil {
			t.Fatalf("submit: %v", err)
		}
		if short.Err() == nil {
			t.Fatal("the submit returned before its context ended, so setup never outlived it")
		}
		if _, err := os.Stat(filepath.Join(tree, "prepared.txt")); err != nil {
			t.Fatalf("setup did not finish: %v", err)
		}
	})

	// a resubmit after a client timeout finds the dag stored and merges possibly running in the tree
	t.Run("a resubmit does not run setup again", func(t *testing.T) {
		tree, _ := newLandingRepo(t)
		_, do, _ := newRun(t, tree, "echo run >> setup.log")
		if err := do(ctx); err != nil {
			t.Fatal(err)
		}
		_ = do(ctx)
		out, err := os.ReadFile(filepath.Join(tree, "setup.log"))
		if err != nil {
			t.Fatal(err)
		}
		if n := strings.Count(string(out), "run"); n != 1 {
			t.Fatalf("setup ran %d times, want once", n)
		}
	})

	t.Run("a failing setup refuses the submit", func(t *testing.T) {
		if _, err := submit(t, t.TempDir(), "exit 3"); err == nil || !strings.Contains(err.Error(), "setup") {
			t.Fatalf("error %v should refuse the submit over setup", err)
		}
	})

	t.Run("a run landing in the checkout runs no setup at submit", func(t *testing.T) {
		project, err := submit(t, "", "echo ok > prepared.txt")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(filepath.Join(project, "prepared.txt")); err == nil {
			t.Fatal("setup ran at submit for a run with no landing tree")
		}
	})
}

// a branch-landed submit commits the spec and plan on the run's branch before any lane is cut, and keeps
// their repo-relative paths; a retried submit with the same docs commits nothing and still succeeds
// a plan started from + Run or `wsh runs start --plan` passes no --spec: the plan's own **Spec:** line names it
func TestDagSubmitTakesTheSpecFromThePlansSpecLine(t *testing.T) {
	ctx := context.Background()
	projectDir, execGit := newLandingRepo(t)
	ch, err := wstore.CreateChannel(ctx, "landing-plan-spec", projectDir)
	if err != nil {
		t.Fatal(err)
	}
	newRun := func() waveobj.Run {
		run := jarvis.NewRun("g", "ws", projectDir, nil, jarvis.RunMode_Orchestrator, jarvis.DefaultOrchestratorPlaybook(), 1)
		run.Status = jarvis.RunStatus_Planning
		tree, err := orchestrate.CreateRunWorktree(ctx, projectDir, run.ID, "")
		if err != nil {
			t.Fatal(err)
		}
		run.LandPath = tree
		if err := wstore.AppendRun(ctx, ch.OID, run); err != nil {
			t.Fatal(err)
		}
		return run
	}
	write := func(path, text string) {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write(filepath.Join(projectDir, "docs", "specs", "coupons.md"), "# spec\n")
	plan := filepath.Join(projectDir, "docs", "plans", "coupons.md")
	write(plan, "# Coupons\n\n**Spec:** `docs/specs/coupons.md` — read it first.\n\n### Task 1: input\n")

	run := newRun()
	g, err := (&WshServer{}).DagSubmitCommand(ctx, wshrpc.CommandDagSubmitData{ChannelId: ch.OID, RunId: run.ID, PlanPath: plan})
	if err != nil {
		t.Fatal(err)
	}
	if g.SpecPath != "docs/specs/coupons.md" {
		t.Fatalf("specpath %q; want the plan's Spec line, repo-relative", g.SpecPath)
	}
	if got := execGit("show", "wave/"+run.ID+":docs/specs/coupons.md"); got != "# spec" {
		t.Fatalf("the branch holds spec %q", got)
	}

	// a Spec line naming no file is prose: the plan still runs, without a spec
	write(plan, "# Coupons\n\n**Spec:** `docs/specs/missing.md`\n\n### Task 1: input\n")
	run = newRun()
	g, err = (&WshServer{}).DagSubmitCommand(ctx, wshrpc.CommandDagSubmitData{ChannelId: ch.OID, RunId: run.ID, PlanPath: plan})
	if err != nil {
		t.Fatalf("a Spec line naming a missing file must not refuse the plan: %v", err)
	}
	if g.SpecPath != "" {
		t.Fatalf("specpath %q for a spec that does not exist", g.SpecPath)
	}
}

func TestDagSubmitCommitsTheSpecAndPlanOnTheRunsBranch(t *testing.T) {
	ctx := context.Background()
	projectDir, execGit := newLandingRepo(t)
	ch, err := wstore.CreateChannel(ctx, "landing-snapshot", projectDir)
	if err != nil {
		t.Fatal(err)
	}
	run := jarvis.NewRun("g", "ws", projectDir, nil, jarvis.RunMode_Orchestrator, jarvis.DefaultOrchestratorPlaybook(), 1)
	run.Status = jarvis.RunStatus_Planning
	tree, err := orchestrate.CreateRunWorktree(ctx, projectDir, run.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	run.LandPath = tree
	if err := wstore.AppendRun(ctx, ch.OID, run); err != nil {
		t.Fatal(err)
	}
	// the spec in the project checkout, the plan in the landing tree where the lead wrote it
	spec := filepath.Join(projectDir, "docs", "specs", "coupons.md")
	plan := filepath.Join(tree, "docs", "plans", "coupons.md")
	for path, text := range map[string]string{spec: "# spec\n", plan: "# Coupons\n\n### Task 1: input\n"} {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	submit := func() (*waveobj.TaskGroup, error) {
		return (&WshServer{}).DagSubmitCommand(ctx, wshrpc.CommandDagSubmitData{ChannelId: ch.OID, RunId: run.ID, PlanPath: plan, SpecPath: spec})
	}

	g, err := submit()
	if err != nil {
		t.Fatal(err)
	}
	if g.PlanPath != "docs/plans/coupons.md" || g.SpecPath != "docs/specs/coupons.md" {
		t.Fatalf("planpath %q, specpath %q; want repo-relative", g.PlanPath, g.SpecPath)
	}
	branch := "wave/" + run.ID
	if msg := execGit("log", "-1", "--format=%B", branch); !strings.HasPrefix(msg, "docs: spec and plan for ") || strings.Contains(msg, "\n") {
		t.Fatalf("branch tip message = %q", msg)
	}
	if got := execGit("show", branch+":docs/specs/coupons.md"); got != "# spec" {
		t.Fatalf("the branch holds spec %q", got)
	}
	tip := execGit("rev-parse", branch)
	if _, err := submit(); err != nil {
		t.Fatalf("a retried submit with the same docs must succeed: %v", err)
	}
	if got := execGit("rev-parse", branch); got != tip {
		t.Fatalf("a retried submit moved the branch from %s to %s", tip, got)
	}
}

// a submit is decided before it touches the landing tree, where engine merges may be running: a refused one
// commits no docs there and runs no Setup
func TestDagSubmitRefusedLeavesTheLandingTreeAlone(t *testing.T) {
	ctx := context.Background()
	newRun := func(t *testing.T, status string) (waveobj.Run, string, string, func(...string) string) {
		t.Helper()
		projectDir, execGit := newLandingRepo(t)
		ch, err := wstore.CreateChannel(ctx, "landing-refused", projectDir)
		if err != nil {
			t.Fatal(err)
		}
		run := jarvis.NewRun("g", "ws", projectDir, nil, jarvis.RunMode_Orchestrator, jarvis.DefaultOrchestratorPlaybook(), 1)
		run.Status = status
		tree, err := orchestrate.CreateRunWorktree(ctx, projectDir, run.ID, "")
		if err != nil {
			t.Fatal(err)
		}
		run.LandPath = tree
		if err := wstore.AppendRun(ctx, ch.OID, run); err != nil {
			t.Fatal(err)
		}
		return run, ch.OID, tree, execGit
	}
	writePlanIn := func(t *testing.T, tree, body string) string {
		t.Helper()
		plan := filepath.Join(tree, "docs", "plans", "p.md")
		if err := os.MkdirAll(filepath.Dir(plan), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(plan, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		return plan
	}

	t.Run("a conflicting resubmit commits nothing", func(t *testing.T) {
		run, channelId, tree, execGit := newRun(t, jarvis.RunStatus_Planning)
		plan := writePlanIn(t, tree, "### Task 1: input\n")
		submit := func() error {
			_, err := (&WshServer{}).DagSubmitCommand(ctx, wshrpc.CommandDagSubmitData{ChannelId: channelId, RunId: run.ID, PlanPath: plan})
			return err
		}
		if err := submit(); err != nil {
			t.Fatal(err)
		}
		branch := "wave/" + run.ID
		tip := execGit("rev-parse", branch)

		writePlanIn(t, tree, "### Task 1: input\n\n### Task 2: output\n")
		if err := submit(); err == nil || !strings.Contains(err.Error(), "dag conflict") {
			t.Fatalf("resubmit err = %v, want a dag conflict", err)
		}
		if got := execGit("rev-parse", branch); got != tip {
			t.Fatalf("the refused resubmit committed on %s: %s -> %s", branch, tip, got)
		}
	})

	// backend F1: a replaceable dag whose review rounds are spent refuses the revision, and must refuse it before
	// the revision is committed onto the run's branch
	t.Run("a revision past the last review round commits nothing", func(t *testing.T) {
		run, channelId, tree, execGit := newRun(t, jarvis.RunStatus_Planning)
		// past the fast track, whose light rounds do not count toward the limit
		plan := writePlanIn(t, tree, planOfTasks(jarvis.FastTrackMaxTasks+1))
		submit := func() error {
			_, err := (&WshServer{}).DagSubmitCommand(ctx, wshrpc.CommandDagSubmitData{ChannelId: channelId, RunId: run.ID, PlanPath: plan})
			return err
		}
		if err := submit(); err != nil {
			t.Fatal(err)
		}
		stored, err := wstore.GetRun(ctx, channelId, run.ID)
		if err != nil {
			t.Fatal(err)
		}
		g, err := wstore.GetDag(ctx, stored.DagORef)
		if err != nil {
			t.Fatal(err)
		}
		if err := wstore.UpdateDag(ctx, g.OID, func(g *waveobj.TaskGroup) error {
			g.PlanReview.State, g.PlanReview.Round = orchestrate.PlanReviewState_Failed, orchestrate.MaxPlanReviewRounds
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		branch := "wave/" + run.ID
		tip := execGit("rev-parse", branch)

		writePlanIn(t, tree, planOfTasks(jarvis.FastTrackMaxTasks+2))
		if err := submit(); err == nil || !strings.Contains(err.Error(), "the most it gets") {
			t.Fatalf("resubmit err = %v, want the round limit", err)
		}
		if got := execGit("rev-parse", branch); got != tip {
			t.Fatalf("the refused revision committed on %s: %s -> %s", branch, tip, got)
		}
	})

	t.Run("a run that cannot take a dag runs no setup", func(t *testing.T) {
		run, channelId, tree, execGit := newRun(t, jarvis.RunStatus_Done)
		plan := writePlanIn(t, tree, "**Setup:** `echo ok > prepared.txt`\n\n### Task 1: input\n")
		tip := execGit("rev-parse", "wave/"+run.ID)
		_, err := (&WshServer{}).DagSubmitCommand(ctx, wshrpc.CommandDagSubmitData{ChannelId: channelId, RunId: run.ID, PlanPath: plan})
		if err == nil || !strings.Contains(err.Error(), "want planning or executing") {
			t.Fatalf("submit err = %v, want the status refusal", err)
		}
		if _, err := os.Stat(filepath.Join(tree, "prepared.txt")); err == nil {
			t.Fatal("setup ran for a submit that was refused")
		}
		if got := execGit("rev-parse", "wave/"+run.ID); got != tip {
			t.Fatalf("the refused submit committed its docs: %s -> %s", tip, got)
		}
	})
}

// a fix round's plan is committed on the run's branch like the run's own, but only once the round is accepted:
// the landing tree may be running the final stage
func TestDagSubmitRoundCommitsTheFixPlanOnTheRunsBranch(t *testing.T) {
	ctx := context.Background()
	projectDir, execGit := newLandingRepo(t)
	ch, err := wstore.CreateChannel(ctx, "landing-round", projectDir)
	if err != nil {
		t.Fatal(err)
	}
	run := jarvis.NewRun("g", "ws", projectDir, nil, jarvis.RunMode_Orchestrator, jarvis.DefaultOrchestratorPlaybook(), 1)
	run.Status = jarvis.RunStatus_Planning
	tree, err := orchestrate.CreateRunWorktree(ctx, projectDir, run.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	run.LandPath = tree
	if err := wstore.AppendRun(ctx, ch.OID, run); err != nil {
		t.Fatal(err)
	}
	plan, fix := filepath.Join(tree, "docs", "plans", "board.md"), filepath.Join(tree, "docs", "plans", "board-fix.md")
	for path, text := range map[string]string{plan: "# Board\n\n### Task 1: layout\n", fix: "# Board fix\n\n### Task 1: widen\n"} {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	submit := func(data wshrpc.CommandDagSubmitData) (*waveobj.TaskGroup, error) {
		data.ChannelId, data.RunId = ch.OID, run.ID
		return (&WshServer{}).DagSubmitCommand(ctx, data)
	}
	g, err := submit(wshrpc.CommandDagSubmitData{PlanPath: plan})
	if err != nil {
		t.Fatal(err)
	}
	branch := "wave/" + run.ID
	tip := execGit("rev-parse", branch)
	if _, err := submit(wshrpc.CommandDagSubmitData{PlanPath: fix, Round: true}); err == nil || !strings.Contains(err.Error(), "the final stage has not finished") {
		t.Fatalf("want the round refused, got %v", err)
	}
	if got := execGit("rev-parse", branch); got != tip {
		t.Fatalf("a refused round moved the branch from %s to %s", tip, got)
	}
	if err := wstore.UpdateDag(ctx, g.OID, func(cur *waveobj.TaskGroup) error {
		cur.Tasks[0].State, cur.Tasks[0].Merged = orchestrate.TaskState_Done, true
		cur.PlanReview = &waveobj.PlanReviewStage{State: orchestrate.PlanReviewState_Passed, Round: 1}
		cur.Final = &waveobj.FinalStage{State: orchestrate.FinalState_Failed, Round: 1, Detail: "FAIL"}
		orchestrate.RecomputeDagStatus(cur)
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	got, err := submit(wshrpc.CommandDagSubmitData{PlanPath: fix, Round: true})
	if err != nil {
		t.Fatal(err)
	}
	if msg := execGit("log", "-1", "--format=%B", branch); !strings.HasPrefix(msg, "docs: spec and plan for Board fix") || strings.Contains(msg, "\n") {
		t.Fatalf("branch tip message = %q", msg)
	}
	if !strings.HasPrefix(got.Tasks[1].Description, "Fix round 2: this is task 1 of the fix plan at docs/plans/board-fix.md;") || got.PlanPath != "docs/plans/board.md" {
		t.Fatalf("the fix task names the repo-relative fix plan and the dag keeps its plan, got %q / %q", got.Tasks[1].Description, got.PlanPath)
	}
}

func createLandingRun(t *testing.T, ctx context.Context, projectDir, mode string) (*waveobj.Channel, *waveobj.Run, error) {
	t.Helper()
	stubRunServer(t, "pi", nil)
	ch, err := wstore.CreateChannel(ctx, "landing", projectDir)
	if err != nil {
		t.Fatal(err)
	}
	rtn, err := (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
		ChannelId: ch.OID, WorkspaceId: "ws", Goal: "g", Runtime: "pi", Mode: mode, DeferStart: true,
	})
	if err != nil {
		return ch, nil, err
	}
	return ch, rtn.Run, nil
}

// newSetupPlanRun is a branch-landed channel on a fresh repository and a plan whose Setup line is setup
func newSetupPlanRun(t *testing.T, setup string) (ch *waveobj.Channel, projectDir, plan string, execGit func(args ...string) string) {
	t.Helper()
	ctx := context.Background()
	projectDir, execGit = newLandingRepo(t)
	stubRunServer(t, "pi", nil)
	ch, err := wstore.CreateChannel(ctx, "landing", projectDir)
	if err != nil {
		t.Fatal(err)
	}
	plan = filepath.Join(projectDir, "plan.md")
	if err := os.WriteFile(plan, []byte("**Setup:** `"+setup+"`\n\n### Task 1: input\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	return ch, projectDir, plan, execGit
}

// stubLeadSpawn replaces the lead's spawn: it records the prompt, and fails when fail is set
func stubLeadSpawn(t *testing.T, fail error) *string {
	t.Helper()
	prompt := new(string)
	stubbed := jarvis.SpawnRunWorker
	jarvis.SpawnRunWorker = func(_ context.Context, _ runroute.Capability, _, _, _, p string, _ jarvis.RunWorkerOptions) (string, error) {
		*prompt = p
		if fail != nil {
			return "", fail
		}
		return waveobj.MakeORef(waveobj.OType_Tab, "lead-tab").String(), nil
	}
	t.Cleanup(func() { jarvis.SpawnRunWorker = stubbed })
	return prompt
}

func startPlanRun(ctx context.Context, ch *waveobj.Channel, plan string) (*wshrpc.CommandCreateRunRtnData, error) {
	return (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
		ChannelId: ch.OID, WorkspaceId: "ws", Goal: "g", Runtime: "pi", Mode: jarvis.RunMode_Orchestrator, PlanPath: plan,
	})
}

// assertRunTornDown checks the one run is cancelled, with its landing tree and branch gone: they would
// otherwise pile up with every retry
func assertRunTornDown(t *testing.T, ch *waveobj.Channel, projectDir string, execGit func(args ...string) string) {
	t.Helper()
	runs, err := wstore.GetChannelRuns(context.Background(), ch.OID)
	if err != nil || len(runs) != 1 {
		t.Fatalf("runs = %+v, %v; want the one cancelled run", runs, err)
	}
	if runs[0].Status != jarvis.RunStatus_Cancelled {
		t.Fatalf("status = %q, want cancelled", runs[0].Status)
	}
	if _, err := os.Stat(orchestrate.WorktreeDir(projectDir, runs[0].ID)); !os.IsNotExist(err) {
		t.Fatalf("the landing tree is still there: %v", err)
	}
	if branches := execGit("branch", "--list", "wave/*"); branches != "" {
		t.Fatalf("branches left behind: %q", branches)
	}
}

// a plan the engine refused leaves a cancelled run with no dag and no work. The refusal is a task pin the
// harness rejects once the run exists, the one refusal that lands only after the landing tree is made.
func TestCreateRunRemovesTheLandingTreeOfARefusedPlan(t *testing.T) {
	ctx := context.Background()
	ch, projectDir, plan, execGit := newSetupPlanRun(t, "echo ok")
	oldValidate := validateHarness
	validateHarness = func(runtime string, op harness.Operation) (harness.Spec, error) {
		if runs, _ := wstore.GetChannelRuns(ctx, ch.OID); len(runs) > 0 {
			return harness.Spec{}, fmt.Errorf("harness %q cannot run workers here", runtime)
		}
		spec, _ := harness.Lookup(runtime)
		return spec, nil
	}
	t.Cleanup(func() { validateHarness = oldValidate })

	if _, err := startPlanRun(ctx, ch, plan); err == nil || !strings.Contains(err.Error(), "submitting plan") {
		t.Fatalf("the refused plan must be reported, got %v", err)
	}
	assertRunTornDown(t, ch, projectDir, execGit)
}

// a plan its submit could not commit to the run's branch is refused before the run exists, rather than leaving a
// run cancelled at submit
func TestCreateRunRefusesAPlanItsBranchCannotCommit(t *testing.T) {
	ctx := context.Background()
	for _, c := range []struct {
		name, errPart string
		place         func(t *testing.T, projectDir string) string
	}{
		{"ignored by git", "ignored by git", func(t *testing.T, projectDir string) string {
			if err := os.WriteFile(filepath.Join(projectDir, ".gitignore"), []byte(".superpowers\n"), 0o644); err != nil {
				t.Fatal(err)
			}
			// committed, so the landing tree cut from HEAD ignores it too
			gitIn(t, projectDir, "add", ".gitignore")
			gitIn(t, projectDir, "commit", "-m", "ignore")
			return filepath.Join(projectDir, ".superpowers", "plan.md")
		}},
		{"outside the repository", "cannot be placed", func(t *testing.T, _ string) string {
			return filepath.Join(t.TempDir(), "plan.md")
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			ch, projectDir, _, _ := newSetupPlanRun(t, "echo ok")
			plan := c.place(t, projectDir)
			if err := os.MkdirAll(filepath.Dir(plan), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(plan, []byte("### Task 1: input\n"), 0o644); err != nil {
				t.Fatal(err)
			}
			if _, err := startPlanRun(ctx, ch, plan); err == nil || !strings.Contains(err.Error(), c.errPart) {
				t.Fatalf("error %v should name %q", err, c.errPart)
			}
			if runs, err := wstore.GetChannelRuns(ctx, ch.OID); err != nil || len(runs) != 0 {
				t.Fatalf("runs = %d, %v; a refused plan leaves no run", len(runs), err)
			}
		})
	}
}

// A Setup that fails in the landing tree is a judgment, not a refusal: a new project's Setup line is often
// wrong for it (a stale lockfile, a missing tool), and a run that vanished with one error line showed the
// user nothing to act on. The run stays, its landing tree stays for the retry, and its lead starts on the
// failure: it can fix the Setup line and resubmit, or ask the user.
func TestCreateRunHandsAFailedSetupToTheLead(t *testing.T) {
	ctx := context.Background()
	setup := "echo lockfile is stale && exit 3"
	ch, _, plan, execGit := newSetupPlanRun(t, setup)
	prompt := stubLeadSpawn(t, nil)

	rtn, err := startPlanRun(ctx, ch, plan)
	if err != nil {
		t.Fatalf("a failed Setup goes to the lead, not back to the launcher as a failed start: %v", err)
	}
	run, err := wstore.GetRun(ctx, ch.OID, rtn.Run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if run.Status == jarvis.RunStatus_Cancelled || run.DagORef != "" {
		t.Fatalf("the run waits on its lead with no dag yet: status %q dag %q", run.Status, run.DagORef)
	}
	if leadORef(run) != "tab:lead-tab" {
		t.Fatalf("the lead is attached to the run, got %q", leadORef(run))
	}
	for _, want := range []string{setup, "lockfile is stale", run.LandPath, "wsh jarvis dag submit --plan " + plan} {
		if !strings.Contains(*prompt, want) {
			t.Fatalf("the lead's prompt must name %q:\n%s", want, *prompt)
		}
	}
	if _, err := os.Stat(run.LandPath); err != nil {
		t.Fatalf("the landing tree is kept for the retry: %v", err)
	}
	if got := execGit("branch", "--list", "wave/"+run.ID); got == "" {
		t.Fatal("the landing branch is kept for the retry")
	}
}

// with no lead to judge it, a failed Setup is the refusal it was before
func TestCreateRunCancelsAFailedSetupWhenNoLeadStarts(t *testing.T) {
	ctx := context.Background()
	ch, projectDir, plan, execGit := newSetupPlanRun(t, "exit 3")
	stubLeadSpawn(t, fmt.Errorf("no harness"))

	_, err := startPlanRun(ctx, ch, plan)
	if err == nil || !strings.Contains(err.Error(), "running setup") {
		t.Fatalf("the Setup failure must be reported, got %v", err)
	}
	assertRunTornDown(t, ch, projectDir, execGit)
}

// the spec moves into the run's tree at dispatch, so the checkout holds no draft for the land to trip on
func TestCreateRunMovesItsSpecIntoTheLandingTree(t *testing.T) {
	ctx := context.Background()
	projectDir, execGit := newLandingRepo(t)
	stubRunServer(t, "pi", nil)
	ch, err := wstore.CreateChannel(ctx, "landing-spec", projectDir)
	if err != nil {
		t.Fatal(err)
	}
	spec := filepath.Join(projectDir, "docs", "specs", "coupons.md")
	if err := os.MkdirAll(filepath.Dir(spec), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(spec, []byte("# spec\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	rtn, err := (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
		ChannelId: ch.OID, WorkspaceId: "ws", Goal: "g", Runtime: "pi", Mode: jarvis.RunMode_Orchestrator, DeferStart: true, Spec: spec,
	})
	if err != nil {
		t.Fatal(err)
	}
	got, err := wstore.GetRun(ctx, ch.OID, rtn.Run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(got.LandPath, "docs", "specs", "coupons.md"); got.Spec != want {
		t.Fatalf("run spec = %q, want the landing tree's %q", got.Spec, want)
	}
	if text, err := os.ReadFile(got.Spec); err != nil || string(text) != "# spec\n" {
		t.Fatalf("the tree's spec = %q, %v", text, err)
	}
	if status := execGit("status", "--porcelain", "--untracked-files=all"); status != "" {
		t.Fatalf("the checkout is not clean after dispatch:\n%s", status)
	}
}

// a design session writes its spec in the checkout; attaching it moves it into the run's tree like a launch's
func TestRunDesignAttachMovesTheSpecIntoTheLandingTree(t *testing.T) {
	ctx := context.Background()
	projectDir, execGit := newLandingRepo(t)
	spawns := stubDesignSpawn(t)
	ch, err := wstore.CreateChannel(ctx, "landing-design-spec", projectDir)
	if err != nil {
		t.Fatal(err)
	}
	run := createDesignFirstRun(t, ch, waveobj.RunDesignKind_Brainstorm)
	spec := filepath.Join(projectDir, "docs", "specs", "auth.md")
	if err := os.MkdirAll(filepath.Dir(spec), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(spec, []byte("# auth\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := (&WshServer{}).RunDesignAttachCommand(ctx, wshrpc.CommandRunDesignAttachData{BlockId: (*spawns)[0].blockId, Spec: spec}); err != nil {
		t.Fatal(err)
	}
	got, err := wstore.GetRun(ctx, ch.OID, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(got.LandPath, "docs", "specs", "auth.md"); got.Spec != want {
		t.Fatalf("run spec = %q, want the landing tree's %q", got.Spec, want)
	}
	if !strings.Contains((*spawns)[1].prompt, got.Spec) {
		t.Fatalf("the lead's prompt does not name the tree's spec %s:\n%s", got.Spec, (*spawns)[1].prompt)
	}
	if status := execGit("status", "--porcelain", "--untracked-files=all"); status != "" {
		t.Fatalf("the checkout is not clean after the attach:\n%s", status)
	}
}

// an ignored spec can never be committed with the plan, so it is refused before the lead plans, not at submit
func TestIgnoredSpecIsRefusedBeforePlanning(t *testing.T) {
	ctx := context.Background()
	ignoredSpec := func(t *testing.T, projectDir string) string {
		t.Helper()
		if err := os.WriteFile(filepath.Join(projectDir, ".gitignore"), []byte(".superpowers\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		spec := filepath.Join(projectDir, ".superpowers", "brainstorm", "auth", "spec.md")
		if err := os.MkdirAll(filepath.Dir(spec), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(spec, []byte("# auth\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		return spec
	}
	t.Run("run start", func(t *testing.T) {
		projectDir, _ := newLandingRepo(t)
		stubRunServer(t, "pi", nil)
		ch, err := wstore.CreateChannel(ctx, "ignored-spec-start", projectDir)
		if err != nil {
			t.Fatal(err)
		}
		_, err = (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
			ChannelId: ch.OID, WorkspaceId: "ws", Goal: "g", Runtime: "pi", Mode: jarvis.RunMode_Orchestrator, DeferStart: true, Spec: ignoredSpec(t, projectDir),
		})
		if err == nil || !strings.Contains(err.Error(), "ignored by git") {
			t.Fatalf("an ignored spec at start: %v", err)
		}
	})
	t.Run("design approve", func(t *testing.T) {
		projectDir, _ := newLandingRepo(t)
		spawns := stubDesignSpawn(t)
		ch, err := wstore.CreateChannel(ctx, "ignored-spec-approve", projectDir)
		if err != nil {
			t.Fatal(err)
		}
		run := createDesignFirstRun(t, ch, waveobj.RunDesignKind_Brainstorm)
		spec := ignoredSpec(t, projectDir)
		_, err = (&WshServer{}).RunDesignAttachCommand(ctx, wshrpc.CommandRunDesignAttachData{BlockId: (*spawns)[0].blockId, Spec: spec})
		if err == nil || !strings.Contains(err.Error(), "ignored by git") {
			t.Fatalf("an ignored spec at approve: %v", err)
		}
		got, err := wstore.GetRun(ctx, ch.OID, run.ID)
		if err != nil || got.Design == nil {
			t.Fatalf("the run no longer waits on its design: %+v, %v", got, err)
		}
		if _, err := os.Stat(spec); err != nil {
			t.Fatalf("the refused spec moved: %v", err)
		}
	})
}

// an agent fanning out from its own worktree gets a run that branches from that worktree's branch and lands
// back into it, while the project's main checkout is left alone
func TestCreateRunFromAWorktree(t *testing.T) {
	ctx := context.Background()
	create := func(t *testing.T, projectDir, worktree string) (*waveobj.Channel, *waveobj.Run, error) {
		t.Helper()
		stubRunServer(t, "pi", nil)
		ch, err := wstore.CreateChannel(ctx, "worktree-run", projectDir)
		if err != nil {
			t.Fatal(err)
		}
		rtn, err := (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
			ChannelId: ch.OID, WorkspaceId: "ws", Goal: "g", Runtime: "pi", Mode: jarvis.RunMode_Orchestrator,
			DeferStart: true, Worktree: worktree,
		})
		if err != nil {
			return ch, nil, err
		}
		return ch, rtn.Run, nil
	}

	t.Run("the run works in the worktree and lands on its branch", func(t *testing.T) {
		projectDir, execGit := newLandingRepo(t)
		mainHead := execGit("rev-parse", "HEAD")
		wt := filepath.Join(t.TempDir(), "wt")
		execGit("worktree", "add", "-b", "feat", wt)
		if err := os.WriteFile(filepath.Join(wt, "feat.txt"), []byte("feat\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		execGit("-C", wt, "add", ".")
		execGit("-C", wt, "commit", "-m", "feat work")
		featHead := execGit("-C", wt, "rev-parse", "HEAD")

		_, run, err := create(t, projectDir, wt)
		if err != nil {
			t.Fatalf("CreateRunCommand: %v", err)
		}
		if a, aerr := os.Stat(run.ProjectPath); aerr != nil || !os.SameFile(a, mustStat(t, wt)) {
			t.Fatalf("projectpath = %q, want the worktree %s", run.ProjectPath, wt)
		}
		if run.BaseBranch != "feat" || run.BaseCommit != featHead {
			t.Fatalf("base = %s@%s, want feat@%s", run.BaseBranch, run.BaseCommit, featHead)
		}
		if got := execGit("rev-parse", "wave/"+run.ID); got != featHead {
			t.Fatalf("landing branch starts at %s, want the worktree's head %s", got, featHead)
		}
		if got := execGit("rev-parse", "--abbrev-ref", "HEAD"); got != "main" || execGit("rev-parse", "HEAD") != mainHead {
			t.Fatalf("the main checkout moved to %s", got)
		}
	})

	t.Run("a worktree of another repository is refused before anything persists", func(t *testing.T) {
		projectDir, _ := newLandingRepo(t)
		other, _ := newLandingRepo(t)
		ch, _, err := create(t, projectDir, other)
		if err == nil || !strings.Contains(err.Error(), "not a checkout of") {
			t.Fatalf("error %v should refuse the worktree", err)
		}
		if runs, _ := wstore.GetChannelRuns(ctx, ch.OID); len(runs) != 0 {
			t.Fatalf("a refused worktree left runs behind: %+v", runs)
		}
	})
}

func mustStat(t *testing.T, path string) os.FileInfo {
	t.Helper()
	fi, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	return fi
}

// the run's own --landing wins over the profile, a landing no one chose is a branch, and the run records
// the branch it will merge back into
func TestCreateRunLandingRequest(t *testing.T) {
	ctx := context.Background()
	create := func(t *testing.T, projectDir string) (*waveobj.Channel, *waveobj.Run, error) {
		t.Helper()
		stubRunServer(t, "pi", nil)
		ch, err := wstore.CreateChannel(ctx, "landing-request", projectDir)
		if err != nil {
			t.Fatal(err)
		}
		rtn, err := (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
			ChannelId: ch.OID, WorkspaceId: "ws", Goal: "g", Runtime: "pi", Mode: jarvis.RunMode_Orchestrator,
			DeferStart: true,
		})
		if err != nil {
			return ch, nil, err
		}
		return ch, rtn.Run, nil
	}

	t.Run("an engine run lands on a branch", func(t *testing.T) {
		projectDir, execGit := newLandingRepo(t)
		base := execGit("rev-parse", "HEAD")
		_, run, err := create(t, projectDir)
		if err != nil {
			t.Fatal(err)
		}
		if run.LandPath != orchestrate.WorktreeDir(projectDir, run.ID) {
			t.Fatalf("landpath = %q, want the run's own tree", run.LandPath)
		}
		if run.BaseBranch != "main" {
			t.Fatalf("basebranch = %q, want main", run.BaseBranch)
		}
		if got := execGit("-C", run.LandPath, "rev-parse", "--abbrev-ref", "HEAD"); got != "wave/"+run.ID {
			t.Fatalf("landing tree is on %q, want wave/%s", got, run.ID)
		}
		if got := execGit("rev-parse", "wave/"+run.ID); got != base {
			t.Fatalf("landing branch starts at %s, want the run's base %s", got, base)
		}
		if got := execGit("rev-parse", "--abbrev-ref", "HEAD"); got != "main" {
			t.Fatalf("the project checkout moved to %q", got)
		}
	})

	t.Run("a project override that still says checkout lands on a branch", func(t *testing.T) {
		projectDir, _ := newLandingRepo(t)
		stubRunServer(t, "pi", nil)
		ch, err := wstore.CreateChannel(ctx, "landing-stored-checkout", projectDir)
		if err != nil {
			t.Fatal(err)
		}
		seedProfileMeta(t, ctx, ch.OID, map[string]any{"landing": "checkout"})
		rtn, err := (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
			ChannelId: ch.OID, WorkspaceId: "ws", Goal: "g", Runtime: "pi", Mode: jarvis.RunMode_Orchestrator, DeferStart: true,
		})
		if err != nil {
			t.Fatal(err)
		}
		if rtn.Run.LandPath != orchestrate.WorktreeDir(projectDir, rtn.Run.ID) {
			t.Fatalf("landpath = %q, want the run's own tree", rtn.Run.LandPath)
		}
	})

	t.Run("a detached head records no base branch", func(t *testing.T) {
		projectDir, execGit := newLandingRepo(t)
		execGit("checkout", "--detach")
		_, run, err := create(t, projectDir)
		if err != nil {
			t.Fatal(err)
		}
		if run.BaseBranch != "" {
			t.Fatalf("basebranch = %q, want empty on a detached head", run.BaseBranch)
		}
		if run.LandPath == "" {
			t.Fatal("a detached run still lands on its own branch")
		}
	})
}

func TestCreateRunLandingLeavesLandPathEmpty(t *testing.T) {
	ctx := context.Background()
	cases := []struct {
		name string
		git  bool
		mode string
	}{
		{"quick run", true, jarvis.RunMode_Quick},
		{"not a git project", false, jarvis.RunMode_Orchestrator},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			projectDir := t.TempDir()
			if c.git {
				projectDir, _ = newLandingRepo(t)
			}
			_, run, err := createLandingRun(t, ctx, projectDir, c.mode)
			if err != nil {
				t.Fatalf("CreateRunCommand: %v", err)
			}
			if run.LandPath != "" {
				t.Fatalf("landpath = %q, want empty", run.LandPath)
			}
			if _, err := os.Stat(orchestrate.WorktreeDir(projectDir, run.ID)); !os.IsNotExist(err) {
				t.Fatalf("no landing tree should be created, stat err %v", err)
			}
		})
	}
}

// A run that asked for its own branch and cannot have one must not land in the checkout instead.
func TestCreateRunCancelsWhenTheLandingTreeFails(t *testing.T) {
	ctx := context.Background()
	projectDir, _ := newLandingRepo(t)
	// a file where the worktree root belongs makes the tree's creation fail
	root := filepath.Join(t.TempDir(), "arc-wt")
	if err := os.WriteFile(root, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(orchestrate.UseWorktreeRootForTest(root))
	ch, _, err := createLandingRun(t, ctx, projectDir, jarvis.RunMode_Orchestrator)
	if err == nil || !strings.Contains(err.Error(), "landing") {
		t.Fatalf("error %v should name the landing tree", err)
	}
	runs, gerr := wstore.GetChannelRuns(ctx, ch.OID)
	if gerr != nil {
		t.Fatal(gerr)
	}
	if len(runs) != 1 || runs[0].Status != jarvis.RunStatus_Cancelled {
		t.Fatalf("the failed launch leaves one cancelled run, got %+v", runs)
	}
}

// A held land had no way off the attention list short of landing: dismissing it drops the item and leaves
// the land held, and a run with no held land refuses rather than marking nothing.
func TestAckRunDismissesAHeldLand(t *testing.T) {
	ctx := context.Background()
	ch, run := newEngineRun(t, ctx, "land-dismiss", jarvis.Orchestration_Engine)
	dismiss := wshrpc.CommandAckRunData{ChannelId: ch.OID, RunId: run.ID, Land: true}
	if err := (&WshServer{}).AckRunCommand(ctx, dismiss); err == nil {
		t.Fatalf("dismissing a run with no held land succeeded")
	}
	if err := wstore.UpdateRun(ctx, ch.OID, run.ID, func(r *waveobj.Run) error {
		r.Land = &waveobj.RunLand{State: orchestrate.LandState_Held, Reason: "the merge conflicts with main"}
		return nil
	}); err != nil {
		t.Fatalf("UpdateRun: %v", err)
	}
	if err := (&WshServer{}).AckRunCommand(ctx, dismiss); err != nil {
		t.Fatalf("AckRunCommand: %v", err)
	}
	got := mustRun(t, ctx, ch.OID, run.ID)
	if got.Land == nil || !got.Land.Dismissed || got.Land.State != orchestrate.LandState_Held || got.VerificationAckTs != 0 {
		t.Fatalf("land = %+v, ackts = %d; want a dismissed held land and the unverified outcome untouched", got.Land, got.VerificationAckTs)
	}
}
