// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package effortauto

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/orchestrate"
)

func gitOut(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v: %s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

// commitRepo is a repository on main with one commit.
func commitRepo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	gitOut(t, dir, "init", "-q", "-b", "main")
	gitOut(t, dir, "config", "user.email", "t@example.com")
	gitOut(t, dir, "config", "user.name", "t")
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("a\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gitOut(t, dir, "add", ".")
	gitOut(t, dir, "commit", "-q", "-m", "first")
	return dir
}

func TestCreateBranchChecksOutTheInitiativeBranchUnderTheRoot(t *testing.T) {
	root := t.TempDir()
	t.Cleanup(orchestrate.UseWorktreeRootForTest(root))
	repo := commitRepo(t)
	// the checkout is on a feature branch, whose commit must not land with the initiative
	gitOut(t, repo, "switch", "-q", "-c", "feature-x")
	gitOut(t, repo, "commit", "-q", "--allow-empty", "-m", "unfinished")
	const oid = "3f81c2d4-0000-4000-8000-000000000001"
	branch, tree, created, err := CreateBranch(context.Background(), repo, oid)
	if err != nil {
		t.Fatal(err)
	}
	if !created {
		t.Fatal("a new branch reads as taken up, so a failed hand off would leave it")
	}
	t.Cleanup(func() { gitOut(t, repo, "worktree", "remove", "--force", tree) })
	if branch != "wave/init-3f81c2d4" || tree != filepath.Join(root, "init-3f81c2d4") {
		t.Fatalf("got branch %s tree %s", branch, tree)
	}
	if got := gitOut(t, tree, "rev-parse", "--abbrev-ref", "HEAD"); got != branch {
		t.Fatalf("the tree is on %s, want %s", got, branch)
	}
	if got, want := gitOut(t, tree, "rev-parse", "HEAD"), gitOut(t, repo, "rev-parse", "main"); got != want {
		t.Fatalf("the branch starts at %s, want main's head %s", got, want)
	}
	// a second call has the branch already: it takes the same one up and says so
	if b, tr, created, err := CreateBranch(context.Background(), repo, oid); err != nil || created || b != branch || tr != tree {
		t.Fatalf("again = %s %s created %v, %v; want %s %s taken up", b, tr, created, err, branch, tree)
	}
	if _, _, _, err := CreateBranch(context.Background(), t.TempDir(), oid); err == nil {
		t.Fatal("a project that is not a repository got a branch")
	}
}
