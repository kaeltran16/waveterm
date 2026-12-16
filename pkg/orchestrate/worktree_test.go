package orchestrate

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

func gitCmd(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func newGitRepo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	newGitRepoAt(t, dir)
	return dir
}

var repoTemplate struct {
	once    sync.Once
	dir     string
	base    string
	feature string
}

// gitRepoTemplate is a repo on main with one base commit, built once per test process: a fixture copies it,
// where building its own took six git launches, about 1,400 of the package's 6,000.
func gitRepoTemplate(t *testing.T) string {
	t.Helper()
	repoTemplate.once.Do(func() {
		dir, err := os.MkdirTemp(wavebase.DataHome_VarCache, "repo-template-*")
		if err != nil {
			t.Fatal(err)
		}
		gitCmd(t, dir, "init", "-b", "main")
		gitCmd(t, dir, "config", "user.email", "t@test")
		gitCmd(t, dir, "config", "user.name", "t")
		// fixtures commit hundreds of times a run, and each commit launched a `git maintenance run --auto`
		gitCmd(t, dir, "config", "maintenance.auto", "false")
		writeFile(t, filepath.Join(dir, "base.txt"), "base\n")
		gitCmd(t, dir, "add", ".")
		gitCmd(t, dir, "commit", "-m", "base")
		if err := os.RemoveAll(filepath.Join(dir, ".git", "hooks")); err != nil {
			t.Fatal(err)
		}
		repoTemplate.base = gitCmd(t, dir, "rev-parse", "HEAD")
		// the feature commit is an object no ref names, so a copy's branches and log are the base's alone
		writeFile(t, filepath.Join(dir, "feature.txt"), "feature\n")
		gitCmd(t, dir, "add", "feature.txt")
		tree := gitCmd(t, dir, "write-tree")
		repoTemplate.feature = gitCmd(t, dir, "commit-tree", tree, "-p", repoTemplate.base, "-m", "feat(coupons): add feature")
		gitCmd(t, dir, "rm", "-q", "--cached", "feature.txt")
		if err := os.Remove(filepath.Join(dir, "feature.txt")); err != nil {
			t.Fatal(err)
		}
		repoTemplate.dir = dir
	})
	if repoTemplate.dir == "" {
		t.Fatal("the repo template failed to build in an earlier test")
	}
	return repoTemplate.dir
}

// templateBase is main's head in every repo copied from the template, known without asking git.
func templateBase(t *testing.T) string {
	t.Helper()
	gitRepoTemplate(t)
	return repoTemplate.base
}

// templateFeature is a commit every repo copied from the template holds: a child of the base that adds feature.txt,
// which a fixture can branch from without committing it again.
func templateFeature(t *testing.T) string {
	t.Helper()
	gitRepoTemplate(t)
	return repoTemplate.feature
}

func TestCreateAndRemoveWorktree(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	wt, err := CreateRunWorktree(context.Background(), dir, "run-1", base)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(wt, "base.txt")); err != nil {
		t.Fatalf("worktree missing base file: %v", err)
	}
	if err := RemoveRunWorktree(context.Background(), dir, "run-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(wt); !os.IsNotExist(err) {
		t.Fatalf("worktree still exists: %v", err)
	}
}

// A tree's root can be longer than the project's, so a file the project checks out fits under MAX_PATH there and
// not in the tree: run 58942051 failed its landing tree with "unable to create file".
func TestCreateRunWorktreeChecksOutPathsPastMaxPath(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("only Windows caps a path at MAX_PATH")
	}
	empty := filepath.Join(t.TempDir(), "gitconfig")
	os.WriteFile(empty, nil, 0o644)
	t.Setenv("GIT_CONFIG_GLOBAL", empty)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	dir := newGitRepo(t)
	// the test's own root is as long as the project; this one puts the tree's copy of the file past MAX_PATH
	t.Cleanup(UseWorktreeRootForTest(filepath.Join(t.TempDir(), "a-root-longer-than-the-project-dir")))
	const maxPath = 260
	rel := ""
	for len(dir)+len(rel)+len("\\f.txt") < maxPath-20 {
		rel = filepath.Join(rel, "segment")
	}
	rel = filepath.Join(rel, "f.txt")
	os.MkdirAll(filepath.Join(dir, filepath.Dir(rel)), 0o755)
	os.WriteFile(filepath.Join(dir, rel), []byte("deep\n"), 0o644)
	gitCmd(t, dir, "add", ".")
	gitCmd(t, dir, "commit", "-m", "deep")
	base := gitCmd(t, dir, "rev-parse", "HEAD")

	runID := "58942051-063d-4de2-96f0-7348f22bc389"
	wt, err := CreateRunWorktree(context.Background(), dir, runID, base)
	if err != nil {
		t.Fatal(err)
	}
	if len(filepath.Join(wt, rel)) <= maxPath {
		t.Fatalf("the tree's copy %s fits under MAX_PATH, so the test proves nothing", filepath.Join(wt, rel))
	}
	if _, err := os.Stat(filepath.Join(wt, rel)); err != nil {
		t.Fatalf("tree missing the deep file: %v", err)
	}
	// a worker's own git in the tree must see the deep file too, or its `git add -A` stages a deletion
	if out := gitCmd(t, wt, "status", "--porcelain"); out != "" {
		t.Fatalf("the fresh tree must be clean, got %q", out)
	}
}

func TestDropProgressKeepsTheFailureLine(t *testing.T) {
	out := "Preparing worktree (new branch 'wave/x')\nUpdating files:   7% (1016/13562)\rUpdating files:   8% (1085/13562)\r" +
		"Updating files: 100% (13562/13562), done.\nerror: unable to create file a/b.txt: Filename too long\n"
	want := "Preparing worktree (new branch 'wave/x')\nerror: unable to create file a/b.txt: Filename too long"
	if got := dropProgress(out); got != want {
		t.Fatalf("dropProgress = %q, want %q", got, want)
	}
}

func TestIsGitRepo(t *testing.T) {
	repo := newGitRepo(t)
	sub := filepath.Join(repo, "sub")
	if err := os.Mkdir(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	wt, err := CreateRunWorktree(context.Background(), repo, "run-1", "")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name string
		path string
		want bool
	}{
		{"plain dir", t.TempDir(), false},
		{"repo root", repo, true},
		{"subfolder of a repo", sub, true},
		{"linked worktree", wt, true},
		{"missing folder inside a repo", filepath.Join(repo, "gone"), false},
		{"file inside a repo", filepath.Join(repo, "base.txt"), false},
	} {
		if got := IsGitRepo(tc.path); got != tc.want {
			t.Errorf("%s: IsGitRepo(%s) = %v, want %v", tc.name, tc.path, got, tc.want)
		}
	}
}

// a git its context killed has given no answer: on Windows a killed process exits 1, which gitAsk read as "no"
func TestGitAskReportsAGitItsContextKilled(t *testing.T) {
	old := gitWaitDelay
	gitWaitDelay = 200 * time.Millisecond
	defer func() { gitWaitDelay = old }()
	dir := newGitRepo(t)
	hook := filepath.Join(dir, ".git", "hooks", "pre-commit")
	writeFile(t, hook, "#!/bin/sh\nsleep 10\n")
	if err := os.Chmod(hook, 0o755); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if yes, err := gitAsk(ctx, dir, "commit", "--allow-empty", "-q", "-m", "slow"); err == nil {
		t.Fatalf("a killed git must be an error, got yes=%v", yes)
	}
}

// the patch is git's diff as written: trimmed, it lost its final newline and git apply rejected it as corrupt
func TestRecoveryPatchApplies(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	wt, _ := CreateRunWorktree(context.Background(), dir, "run-1", base)
	writeFile(t, filepath.Join(wt, "new.txt"), "one\ntwo\n\n")
	gitCmd(t, wt, "add", ".")
	gitCmd(t, wt, "commit", "-m", "wip")
	writeFile(t, filepath.Join(wt, "dirty.txt"), "uncommitted\n")
	if err := DumpRecoveryPatch(context.Background(), dir, "run-1", ""); err != nil {
		t.Fatal(err)
	}
	gitCmd(t, dir, "apply", "--check", filepath.Join(dir, ".waveterm", "recovery", "run-1.patch"))
}

// a lane rebuilt dirty twice dumps under the same name; the first patch is the only copy of that attempt's
// uncommitted work, so the second goes beside it
func TestRecoveryPatchNeverOverwritesAnEarlierOne(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	wt, _ := CreateRunWorktree(context.Background(), dir, "run-1", base)
	recDir := filepath.Join(dir, ".waveterm", "recovery")
	for _, attempt := range []string{"first", "second"} {
		writeFile(t, filepath.Join(wt, attempt+".txt"), attempt+"\n")
		if err := DumpRecoveryPatch(context.Background(), dir, "run-1", ""); err != nil {
			t.Fatal(err)
		}
		gitCmd(t, wt, "reset", "-q", "--hard")
		gitCmd(t, wt, "clean", "-fdq")
	}
	first, second := readFile(t, filepath.Join(recDir, "run-1.patch")), readFile(t, filepath.Join(recDir, "run-1-2.patch"))
	if !strings.Contains(first, "first.txt") || !strings.Contains(second, "second.txt") || strings.Contains(second, "first.txt") {
		t.Fatalf("each dump keeps its own attempt:\nrun-1.patch:\n%s\nrun-1-2.patch:\n%s", first, second)
	}
}

func TestEnsureRunWorktreeReusesCleanTree(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	key := TaskWorktreeKey("owner-1", "t-1")
	wt, err := CreateRunWorktree(context.Background(), dir, key, base)
	if err != nil {
		t.Fatal(err)
	}
	// sentinel: a reused tree keeps its files; a recreated one would not
	os.WriteFile(filepath.Join(wt, "sentinel.txt"), []byte("x"), 0o644)
	gitCmd(t, wt, "add", ".")
	gitCmd(t, wt, "commit", "-m", "child work")
	got, _, created, err := EnsureRunWorktree(context.Background(), dir, key, base)
	if err != nil {
		t.Fatal(err)
	}
	if created {
		t.Fatal("a reused tree was not created by this call")
	}
	if got != wt {
		t.Fatalf("clean committed tree must be reused: got %s want %s", got, wt)
	}
	if _, err := os.Stat(filepath.Join(wt, "sentinel.txt")); err != nil {
		t.Fatal("sentinel lost on reuse")
	}
}

// A clean tree is always reusable even when head != baseCommit: committed child work must survive,
// and owner.BaseCommit is constant per run so a legitimately wrong-base tree cannot arise from the
// engine itself. This pins that contract.
func TestEnsureRunWorktreeKeepsCommittedWorkWhenBaseAdvanced(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	key := TaskWorktreeKey("owner-1", "t-1")
	wt, err := CreateRunWorktree(context.Background(), dir, key, base)
	if err != nil {
		t.Fatal(err)
	}
	os.WriteFile(filepath.Join(wt, "feature.txt"), []byte("feat"), 0o644)
	gitCmd(t, wt, "add", ".")
	gitCmd(t, wt, "commit", "-m", "child work")
	// project advances past base while the child works
	os.WriteFile(filepath.Join(dir, "new.txt"), []byte("n"), 0o644)
	gitCmd(t, dir, "add", ".")
	gitCmd(t, dir, "commit", "-m", "advance")
	newBase := gitCmd(t, dir, "rev-parse", "HEAD")

	got, _, _, err := EnsureRunWorktree(context.Background(), dir, key, newBase)
	if err != nil {
		t.Fatal(err)
	}
	if got != wt {
		t.Fatalf("committed child work must not be discarded: %s vs %s", got, wt)
	}
	if _, err := os.Stat(filepath.Join(wt, "feature.txt")); err != nil {
		t.Fatal("child work lost on ensure")
	}
}

// testRootOwner is the test whose own worktree root is installed.
var testRootOwner *testing.T

// useTestWorktreeRoot gives the test a worktree root of its own, once, so a second repo in the test resolves its
// trees beside the first's. Fixture keys like run-1 would otherwise collide under one shared root and outlive the
// test.
func useTestWorktreeRoot(t *testing.T) {
	t.Helper()
	if testRootOwner == t {
		return
	}
	prev := testRootOwner
	testRootOwner = t
	restore := UseWorktreeRootForTest(t.TempDir())
	t.Cleanup(func() {
		restore()
		testRootOwner = prev
	})
}

// newGitRepoAt git-inits an existing directory (the channel's project path) with one base commit.
func newGitRepoAt(t *testing.T, dir string) {
	t.Helper()
	useTestWorktreeRoot(t)
	if err := os.CopyFS(dir, os.DirFS(gitRepoTemplate(t))); err != nil {
		t.Fatal(err)
	}
}

func TestEnsureRunWorktreeReturnsTheCommitATaskStartsAt(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	key := TaskWorktreeKey("owner-1", "t-1")
	wt, head, created, err := EnsureRunWorktree(context.Background(), dir, key, base)
	if err != nil || !created || head != base {
		t.Fatalf("a new tree starts at the base: head %s created %v err %v", head, created, err)
	}
	os.WriteFile(filepath.Join(wt, "schema.txt"), []byte("schema\n"), 0o644)
	gitCmd(t, wt, "add", ".")
	gitCmd(t, wt, "commit", "-m", "schema")
	committed := gitCmd(t, wt, "rev-parse", "HEAD")

	got, head, created, err := EnsureRunWorktree(context.Background(), dir, key, base)
	if err != nil || created || got != wt || head != committed {
		t.Fatalf("the next task in the lane starts at the last commit: head %s created %v err %v", head, created, err)
	}
}

func TestEnsureRunWorktreeRebuildsADirtyTreeFromItsBranch(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	key := TaskWorktreeKey("owner-1", "t-1")
	wt, err := CreateRunWorktree(context.Background(), dir, key, base)
	if err != nil {
		t.Fatal(err)
	}
	os.WriteFile(filepath.Join(wt, "schema.txt"), []byte("schema\n"), 0o644)
	gitCmd(t, wt, "add", ".")
	gitCmd(t, wt, "commit", "-m", "schema")
	committed := gitCmd(t, wt, "rev-parse", "HEAD")
	os.WriteFile(filepath.Join(wt, "leftover.txt"), []byte("wip\n"), 0o644)

	_, head, created, err := EnsureRunWorktree(context.Background(), dir, key, base)
	if err != nil || !created || head != committed {
		t.Fatalf("a dirty tree is checked out again at its branch: head %s created %v err %v", head, created, err)
	}
	if _, err := os.Stat(filepath.Join(wt, "schema.txt")); err != nil {
		t.Fatalf("the lane's committed work must survive the rebuild: %v", err)
	}
	if _, err := os.Stat(filepath.Join(wt, "leftover.txt")); !os.IsNotExist(err) {
		t.Fatalf("uncommitted state must not survive the rebuild, stat err = %v", err)
	}
	if status := gitCmd(t, wt, "status", "--porcelain"); status != "" {
		t.Fatalf("the rebuilt tree must be clean, status = %q", status)
	}
	patch, err := os.ReadFile(filepath.Join(dir, ".waveterm", "recovery", key+".patch"))
	if err != nil || !strings.Contains(string(patch), "leftover.txt") {
		t.Fatalf("the uncommitted state goes to a recovery patch, got %q err %v", patch, err)
	}
}

func TestEnsureRunWorktreeChecksOutAMissingTreeFromItsBranch(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	key := TaskWorktreeKey("owner-1", "t-1")
	wt, err := CreateRunWorktree(context.Background(), dir, key, base)
	if err != nil {
		t.Fatal(err)
	}
	os.WriteFile(filepath.Join(wt, "schema.txt"), []byte("schema\n"), 0o644)
	gitCmd(t, wt, "add", ".")
	gitCmd(t, wt, "commit", "-m", "schema")
	if err := os.RemoveAll(wt); err != nil {
		t.Fatal(err)
	}

	if _, _, created, err := EnsureRunWorktree(context.Background(), dir, key, base); err != nil || !created {
		t.Fatalf("a registered tree whose directory is gone is checked out again: created %v err %v", created, err)
	}
	if _, err := os.Stat(filepath.Join(wt, "schema.txt")); err != nil {
		t.Fatalf("the branch's work must be in the new tree: %v", err)
	}
}

// git run inside a directory that is no longer a worktree acts on the project checkout above it, so a
// recovery dump there would stage the project's own changes
func TestEnsureRunWorktreeLeavesTheProjectIndexAloneForAStrayDirectory(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	key := TaskWorktreeKey("owner-1", "t-1")
	wt, err := CreateRunWorktree(context.Background(), dir, key, base)
	if err != nil {
		t.Fatal(err)
	}
	gitCmd(t, dir, "worktree", "remove", "--force", wt)
	if err := os.MkdirAll(wt, 0o755); err != nil {
		t.Fatal(err)
	}
	os.WriteFile(filepath.Join(wt, "stray.txt"), []byte("stray\n"), 0o644)

	_, _, _, _ = EnsureRunWorktree(context.Background(), dir, key, base)
	if staged := gitCmd(t, dir, "diff", "--cached", "--name-only"); staged != "" {
		t.Fatalf("nothing may be staged in the project checkout, got %q", staged)
	}
}

// a `git worktree add -b` cut off at its deadline leaves the branch and a part-written directory; the retry's add
// must not trip on either
func TestEnsureRunWorktreeRebuildsWhatAnInterruptedAddLeft(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	key := TaskWorktreeKey("owner-1", "t-1")
	wt := worktreeDir(dir, key)
	strayDir := func() {
		if err := os.MkdirAll(filepath.Join(wt, "half"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	cases := []struct {
		name  string
		leave func()
	}{
		{"the branch and an unregistered directory", func() {
			gitCmd(t, dir, "branch", "wave/"+key, base)
			strayDir()
		}},
		{"a directory and no branch", strayDir},
		{"a registered tree with none of its files", func() {
			gitCmd(t, dir, "worktree", "add", "--no-checkout", "-b", "wave/"+key, wt, base)
		}},
	}
	for _, tc := range cases {
		tc.leave()
		got, head, created, err := EnsureRunWorktree(context.Background(), dir, key, base)
		if err != nil || !created || got != wt || head != base {
			t.Fatalf("%s: want a new tree at %s, got %q head=%q created=%v err=%v", tc.name, base, got, head, created, err)
		}
		if !worktreeOnBranch(context.Background(), wt, key) || gitCmd(t, wt, "status", "--porcelain") != "" {
			t.Fatalf("%s: the rebuilt tree is not a clean checkout of its branch", tc.name)
		}
		if err := RemoveRunWorktree(context.Background(), dir, key); err != nil {
			t.Fatal(err)
		}
	}
}

// a branch an earlier hand off left is taken up as it stands, whatever became of its tree
func TestTakeUpWorktree(t *testing.T) {
	ctx := context.Background()
	const key = "init-3f81c2d4"
	cases := []struct {
		name     string
		lose     func(t *testing.T, dir, wt string)
		sameTree bool
	}{
		{"its tree is on disk", func(t *testing.T, _, wt string) {
			writeFile(t, filepath.Join(wt, "unsaved.txt"), "unsaved\n")
		}, true},
		{"its tree was removed", func(t *testing.T, dir, wt string) { gitCmd(t, dir, "worktree", "remove", "--force", wt) }, false},
		{"its tree was deleted and is still registered", func(t *testing.T, _, wt string) {
			if err := os.RemoveAll(wt); err != nil {
				t.Fatal(err)
			}
		}, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			dir := newGitRepo(t)
			if wt, found, err := TakeUpWorktree(ctx, dir, key); err != nil || found || wt != "" {
				t.Fatalf("with no branch: %q, %v, %v; want nothing found", wt, found, err)
			}
			wt, err := CreateRunWorktree(ctx, dir, key, templateBase(t))
			if err != nil {
				t.Fatal(err)
			}
			commitOnBranch(t, wt, "feature.txt", "feature\n")
			tip := gitCmd(t, dir, "rev-parse", "wave/"+key)
			c.lose(t, dir, wt)

			got, found, err := TakeUpWorktree(ctx, dir, key)
			if err != nil || !found {
				t.Fatalf("take up: %v, found %v", err, found)
			}
			if c.sameTree {
				if got != wt {
					t.Fatalf("took up %s, want the branch's tree %s", got, wt)
				}
				if _, err := os.Stat(filepath.Join(wt, "unsaved.txt")); err != nil {
					t.Fatalf("the tree's uncommitted work is gone: %v", err)
				}
			}
			if on, head := gitCmd(t, got, "rev-parse", "--abbrev-ref", "HEAD"), gitCmd(t, got, "rev-parse", "HEAD"); on != "wave/"+key || head != tip {
				t.Fatalf("the tree is on %s at %s, want wave/%s at %s", on, head, key, tip)
			}
		})
	}
	// git has the branch checked out in the project's own checkout, which is no tree to give a conductor
	t.Run("checked out in the project", func(t *testing.T) {
		dir := newGitRepo(t)
		gitCmd(t, dir, "switch", "-q", "-c", "wave/"+key)
		if wt, _, err := TakeUpWorktree(ctx, dir, key); err == nil {
			t.Fatalf("took up the project's checkout %s", wt)
		}
	})
}

func TestBranchAhead(t *testing.T) {
	ctx := context.Background()
	const branch = "wave/init-3f81c2d4"
	cases := []struct {
		name    string
		arrange func(t *testing.T, dir string)
		want    bool
		wantErr bool
	}{
		{"no branch", func(*testing.T, string) {}, false, false},
		{"an empty branch", func(t *testing.T, dir string) { gitCmd(t, dir, "branch", branch) }, false, false},
		{"commits main lacks", func(t *testing.T, dir string) { gitCmd(t, dir, "branch", branch, templateFeature(t)) }, true, false},
		{"merged", func(t *testing.T, dir string) {
			gitCmd(t, dir, "branch", branch, templateFeature(t))
			gitCmd(t, dir, "merge", "-q", "--no-ff", "-m", "merge", branch)
		}, false, false},
		{"git cannot be read", func(t *testing.T, dir string) {
			if err := os.RemoveAll(filepath.Join(dir, ".git")); err != nil {
				t.Fatal(err)
			}
		}, false, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			dir := newGitRepo(t)
			c.arrange(t, dir)
			if got, err := BranchAhead(ctx, dir, branch); got != c.want || (err != nil) != c.wantErr {
				t.Fatalf("BranchAhead = %v, %v; want %v, an error %v", got, err, c.want, c.wantErr)
			}
		})
	}
}

func TestRemoveWorktreeDirKeepsTheBranch(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	wt, err := CreateRunWorktree(context.Background(), dir, "run-1", base)
	if err != nil {
		t.Fatal(err)
	}
	if err := removeWorktreeDir(context.Background(), dir, wt); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(wt); !os.IsNotExist(err) {
		t.Fatalf("the directory must go, stat err = %v", err)
	}
	if got := gitCmd(t, dir, "rev-parse", "wave/run-1"); got != base {
		t.Fatalf("the branch must stay, got %q", got)
	}
}

// a conflicted path is one unmerged entry per stage, which `git diff --name-only` lists once each: the refusal that
// joins the list named the file twice (W1-49)
func TestLandingTreeChangesListsAConflictedPathOnce(t *testing.T) {
	ctx := context.Background()
	dir := newGitRepo(t)
	base := templateBase(t)
	gitCmd(t, dir, "checkout", "-q", "-b", "other")
	writeFile(t, filepath.Join(dir, "base.txt"), "theirs\n")
	gitCmd(t, dir, "commit", "-q", "-am", "theirs")
	wt, err := CreateRunWorktree(ctx, dir, "run-1", base)
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(wt, "base.txt"), "ours\n")
	gitCmd(t, wt, "commit", "-q", "-am", "ours")
	if out, err := exec.Command("git", "-C", wt, "merge", "--squash", "other").CombinedOutput(); err == nil {
		t.Fatalf("setup: the squash must conflict\n%s", out)
	}

	got, err := landingTreeChanges(ctx, &waveobj.Run{ID: "run-1", LandPath: wt}, true)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, []string{"base.txt"}) {
		t.Fatalf("landingTreeChanges = %q, want [base.txt]", got)
	}
}

// Git drops a worktree's registration before it deletes the tree, so a removal that fails part-way
// leaves an unregistered directory on disk. Cleanup used to read unregistered as removed and report
// task-cleanup-completed over a worktree that was still there.
// git prints a worktree's path with forward slashes on Windows, where the engine's paths use backslashes
func TestIsWorktreeRegisteredFindsARegisteredTree(t *testing.T) {
	dir := newGitRepo(t)
	wt, err := CreateRunWorktree(context.Background(), dir, "run-1", templateBase(t))
	if err != nil {
		t.Fatal(err)
	}
	if !isWorktreeRegistered(context.Background(), dir, wt) {
		t.Fatalf("%s is registered", wt)
	}
	if isWorktreeRegistered(context.Background(), dir, wt+"-other") {
		t.Fatalf("%s-other is not registered", wt)
	}
	gitCmd(t, dir, "worktree", "remove", "--force", wt)
	if isWorktreeRegistered(context.Background(), dir, wt) {
		t.Fatalf("%s was removed", wt)
	}
}

// A landed run's lead still has its landing tree open when the land removes it, so the directory's delete fails
// after git has already unregistered the tree. The branch is free by then and must go with it: runs 2993e463,
// 33880f82, 5952d714 and 9ef34e06 each left their wave/ branch behind this way.
func TestRemoveRunWorktreeDeletesTheBranchOfAHeldDir(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("only Windows refuses to delete a directory holding an open file")
	}
	dir := newGitRepo(t)
	base := templateBase(t)
	wt, err := CreateRunWorktree(context.Background(), dir, "run-1", base)
	if err != nil {
		t.Fatal(err)
	}
	held, err := os.Open(filepath.Join(wt, "base.txt"))
	if err != nil {
		t.Fatal(err)
	}
	defer held.Close()

	if err := RemoveRunWorktree(context.Background(), dir, "run-1"); err == nil {
		t.Fatal("removing a held worktree dir must report the directory it could not delete")
	}
	if out := gitCmd(t, dir, "branch", "--list", "wave/run-1"); out != "" {
		t.Fatalf("the unregistered tree's branch must be deleted, still have %q", out)
	}
}

func TestRemoveRunWorktreeDeletesAnUnregisteredDir(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	wt, err := CreateRunWorktree(context.Background(), dir, "run-1", base)
	if err != nil {
		t.Fatal(err)
	}
	// drop the registration without touching the tree: the state git leaves behind when its delete fails
	if err := os.RemoveAll(filepath.Join(dir, ".git", "worktrees")); err != nil {
		t.Fatal(err)
	}
	gitCmd(t, dir, "worktree", "prune")

	if err := RemoveRunWorktree(context.Background(), dir, "run-1"); err != nil {
		t.Fatalf("removing an unregistered worktree dir: %v", err)
	}
	if _, err := os.Stat(wt); !os.IsNotExist(err) {
		t.Fatalf("unregistered worktree dir must be deleted, stat err = %v", err)
	}
}

// git does not lock its worktree registry: an add reads every registered tree's admin dir, and fails when a
// concurrent remove has half-deleted one ("failed to read .git/worktrees/<name>/commondir"). A lane's cleanup racing
// a bisect tree's creation stopped a bisect this way and blamed the wrong lane.
func TestConcurrentWorktreeAddAndRemoveDoNotFail(t *testing.T) {
	dir := newGitRepo(t)
	base := templateBase(t)
	ctx := context.Background()
	const rounds = 15
	errs := make(chan error, 2*rounds)
	var wg sync.WaitGroup
	for _, key := range []string{"lane", "other"} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < rounds; i++ {
				if _, err := CreateRunWorktree(ctx, dir, key, base); err != nil {
					errs <- err
					return
				}
				if err := RemoveRunWorktree(ctx, dir, key); err != nil {
					errs <- err
					return
				}
			}
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < rounds; i++ {
			if err := withDetachedTree(ctx, dir, "bisect", "bisect tree", base, "", func(string) error { return nil }); err != nil {
				errs <- err
				return
			}
		}
	}()
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Error(err)
	}
}

// failGit fails every git call in dir whose arguments include arg, as a git unable to read the repository would
// (exit 128), until the test ends.
func failGit(t *testing.T, dir, arg string) {
	t.Helper()
	gitFault = func(d string, args []string) error {
		if d == dir && slices.Contains(args, arg) {
			return errors.New("exit status 128: injected failure")
		}
		return nil
	}
	t.Cleanup(func() { gitFault = nil })
}

// A merged tree's removal can unregister it and leave its directory behind, held by a process. The pass reads the
// registry once before the removal, when the tree is still registered; its leftover sweep must read it again, or it
// keeps the directory as the live tree.
func TestCleanupDeletesTheDirectoryItsOwnRemovalLeftBehind(t *testing.T) {
	f := newMergeFixture(t, []waveobj.TaskNode{{ID: "t-0", Label: "first"}})
	f.finish(t, "t-0")
	g := f.dag(t)
	g.Tasks[0].Merged, g.Tasks[0].CleanupPending = true, true
	wt, err := CreateRunWorktree(f.ctx, f.project, LaneWorktreeKey(g, "t-0"), "")
	if err != nil {
		t.Fatal(err)
	}
	stubStopRunWorkers(t)
	stubCleanupRemover(t, func(context.Context, string, string) error {
		gitCmd(t, f.project, "worktree", "remove", "--force", wt)
		if err := os.MkdirAll(wt, 0o755); err != nil {
			t.Fatal(err)
		}
		return errors.New("the directory is held by a process")
	})

	_ = CleanupTaskWorktree(f.ctx, g, "t-0")
	if _, err := os.Stat(wt); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("the directory the removal left behind is still there: %v", err)
	}
}
