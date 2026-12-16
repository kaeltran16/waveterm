// pkg/gitinfo/gitinfo_test.go
package gitinfo

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

func git(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
}

// repoTemplates holds fixture repos built once per process (removed by TestMain): copying one costs less than
// the git launches that build it.
var repoTemplates = struct {
	mu   sync.Mutex
	root string
	dirs map[string]string
}{dirs: map[string]string{}}

// copyOfTemplate returns a copy, in a new temp dir, of the repo build makes in its dir, building it the first
// time name is asked for.
func copyOfTemplate(t *testing.T, name string, build func(t *testing.T, dir string)) string {
	t.Helper()
	tmpl := repoTemplate(t, name, build)
	dir := t.TempDir()
	if err := os.CopyFS(dir, os.DirFS(tmpl)); err != nil {
		t.Fatalf("copy the %s template: %v", name, err)
	}
	return dir
}

func repoTemplate(t *testing.T, name string, build func(t *testing.T, dir string)) string {
	t.Helper()
	repoTemplates.mu.Lock()
	defer repoTemplates.mu.Unlock()
	if dir, ok := repoTemplates.dirs[name]; ok {
		return dir
	}
	if repoTemplates.root == "" {
		root, err := os.MkdirTemp("", "gitinfo-templates-")
		if err != nil {
			t.Fatal(err)
		}
		repoTemplates.root = root
	}
	dir, err := os.MkdirTemp(repoTemplates.root, name+"-")
	if err != nil {
		t.Fatal(err)
	}
	build(t, dir)
	repoTemplates.dirs[name] = dir
	return dir
}

func repoWithChange(t *testing.T) string {
	t.Helper()
	return copyOfTemplate(t, "change", func(t *testing.T, dir string) {
		git(t, dir, "init", "-b", "main")
		if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\ntwo\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		git(t, dir, "add", ".")
		git(t, dir, "commit", "-m", "init")
		if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\ntwo\nthree\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "b.txt"), []byte("new\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	})
}

func TestHeadCommit(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t) // has one commit ("init") + uncommitted edits
	sha, err := HeadCommit(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(strings.TrimSpace(sha)) != 40 {
		t.Fatalf("HeadCommit = %q, want a 40-char sha", sha)
	}
	// not a repo -> error, empty
	if _, err := HeadCommit(context.Background(), t.TempDir()); err == nil {
		t.Fatal("expected error for a non-repo dir")
	}
}

// commitAt writes file=content, stages, and commits with a fixed committer date (rev-list --before
// filters on committer date). Returns the new commit sha.
func commitAt(t *testing.T, dir, file, content string, unixSec int64) string {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, file), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	date := time.Unix(unixSec, 0).UTC().Format(time.RFC3339)
	env := append(os.Environ(),
		"GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_AUTHOR_DATE="+date,
		"GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t", "GIT_COMMITTER_DATE="+date)
	for _, args := range [][]string{{"add", "."}, {"commit", "-m", "c"}} {
		cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
		cmd.Env = env
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	sha, err := HeadCommit(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	return sha
}

func TestCommitBefore(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	git(t, dir, "init", "-b", "main")
	_ = commitAt(t, dir, "a.txt", "1\n", 1000)
	c2 := commitAt(t, dir, "a.txt", "1\n2\n", 2000)
	c3 := commitAt(t, dir, "a.txt", "1\n2\n3\n", 3000)

	if got, _ := CommitBefore(context.Background(), dir, "HEAD", 500); got != "" {
		t.Fatalf("before-all = %q, want empty", got)
	}
	if got, _ := CommitBefore(context.Background(), dir, "HEAD", 2500); got != c2 {
		t.Fatalf("mid = %q, want c2 %q", got, c2)
	}
	if got, _ := CommitBefore(context.Background(), dir, "HEAD", 4000); got != c3 {
		t.Fatalf("after-all = %q, want c3 (HEAD) %q", got, c3)
	}
	if got, err := CommitBefore(context.Background(), t.TempDir(), "HEAD", 4000); err != nil || got != "" {
		t.Fatalf("non-repo = %q, err %v; want empty,nil", got, err)
	}
	unborn := t.TempDir()
	git(t, unborn, "init", "-b", "main")
	if got, err := CommitBefore(context.Background(), unborn, "HEAD", 4000); err != nil || got != "" {
		t.Fatalf("unborn HEAD = %q, err %v; want empty,nil", got, err)
	}
}

// a git that did not answer must not read as "no commit before that time"
func TestCommitBeforeTimedOutIsAnError(t *testing.T) {
	var err error
	cutShortAtHang(t, "rev-list", func(ctx context.Context) { _, err = CommitBefore(ctx, t.TempDir(), "HEAD", 4000) })
	if !errors.Is(err, context.DeadlineExceeded) || !strings.Contains(err.Error(), "git rev-list") || !strings.Contains(err.Error(), "timed out") {
		t.Fatalf("err = %v, want a timeout naming git rev-list", err)
	}
}

func TestGetChanges(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	ch, err := GetChanges(context.Background(), dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if !ch.IsRepo {
		t.Fatal("expected IsRepo true")
	}
	if ch.Branch != "main" {
		t.Fatalf("branch = %q, want main", ch.Branch)
	}
	if !strings.Contains(ch.StatusZ, "a.txt") || !strings.Contains(ch.StatusZ, "b.txt") {
		t.Fatalf("statusz missing files: %q", ch.StatusZ)
	}
	if !strings.Contains(ch.Numstat, "a.txt") {
		t.Fatalf("numstat missing tracked change: %q", ch.Numstat)
	}
	// b.txt is untracked with one line ("new\n") — its added line must be counted in numstat
	if !strings.Contains(ch.Numstat, "1\t0\tb.txt") {
		t.Fatalf("untracked b.txt not counted in numstat: %q", ch.Numstat)
	}
}

// The Diff surface polls the change list while it is on screen, and that poll is the only thing
// reading the repository on a timer. HEAD rides along with it so a commit landing under the open
// surface is noticed without a second RPC and without re-reading the log every tick.
func TestGetChangesReportsHead(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dir := repoWithChange(t)
	ch, err := GetChanges(ctx, dir, "")
	if err != nil {
		t.Fatal(err)
	}
	want, err := HeadCommit(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	if ch.Head != want {
		t.Fatalf("Head = %q, want %q", ch.Head, want)
	}
	// the case the poll exists for: committing must move the value the surface compares against
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "second")
	after, err := GetChanges(ctx, dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if after.Head == ch.Head {
		t.Fatalf("Head did not move after a commit: still %q", after.Head)
	}
}

// Ref mode returns through a different branch of GetChanges, and an agent-scoped surface polls in
// exactly that mode — so the field has to be populated on both paths or the poll silently stops
// working for every scope but "live".
func TestGetChangesReportsHeadInRefMode(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dir, base := repoCommittedOnBase(t)
	ch, err := GetChanges(ctx, dir, base)
	if err != nil {
		t.Fatal(err)
	}
	want, err := HeadCommit(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	if ch.Head != want {
		t.Fatalf("Head = %q, want %q", ch.Head, want)
	}
	if ch.Head == base {
		t.Fatalf("Head = base %q, but two commits were made on top of it", base)
	}
}

// A repository with no commits yet: `rev-parse HEAD` fails there, and that must not fail the read.
// The change list is still the whole point — every file in it is untracked.
func TestGetChangesEmptyRepoHasNoHead(t *testing.T) {
	t.Parallel()
	dir := initRepo(t)
	writeFile(t, dir, "a.txt", "one\n")
	ch, err := GetChanges(context.Background(), dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if !ch.IsRepo {
		t.Fatal("expected IsRepo true")
	}
	if ch.Head != "" {
		t.Fatalf("Head = %q, want empty for a repo with no commits", ch.Head)
	}
	if !strings.Contains(ch.StatusZ, "a.txt") {
		t.Fatalf("statusz missing the untracked file: %q", ch.StatusZ)
	}
}

// A ref git cannot resolve is a failed read. Returning an empty change list instead reads as "nothing
// changed", which the Diff surface would draw as a clean checkout.
func TestGetChangesRefModeUnknownRefErrors(t *testing.T) {
	t.Parallel()
	dir, _ := repoCommittedOnBase(t)
	ch, err := GetChanges(context.Background(), dir, "deadbeef")
	if err == nil {
		t.Fatalf("GetChanges with an unknown ref = %+v, want an error", ch)
	}
	if ch != nil {
		t.Fatalf("GetChanges returned changes %+v alongside the error", ch)
	}
	if !strings.Contains(err.Error(), "deadbeef") {
		t.Fatalf("error %q does not say which ref failed", err)
	}
}

// With no commits `diff --numstat HEAD` fails by nature; that must keep listing the untracked files.
func TestGetChangesNoCommitsStillLists(t *testing.T) {
	t.Parallel()
	dir := initRepo(t)
	writeFile(t, dir, "fresh.txt", "one\ntwo\n")
	ch, err := GetChanges(context.Background(), dir, "")
	if err != nil {
		t.Fatalf("GetChanges on a repo with no commits: %v", err)
	}
	if !strings.Contains(ch.StatusZ, "fresh.txt") || !strings.Contains(ch.Numstat, "2\t0\tfresh.txt") {
		t.Fatalf("untracked file not listed: statusz %q numstat %q", ch.StatusZ, ch.Numstat)
	}
}

// status only compares hashes, so it succeeds while `diff --numstat HEAD` cannot read the committed
// blob of a modified file: the list must survive, with the numstat failure carried beside it rather
// than read as "no line counts".
func TestGetChangesLiveModeNumstatFailureKeepsList(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t) // a.txt modified over its committed content
	blob := gitRun(t, dir, "rev-parse", "HEAD:a.txt")
	obj := filepath.Join(dir, ".git", "objects", blob[:2], blob[2:])
	if err := os.Chmod(obj, 0o666); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(obj); err != nil {
		t.Fatalf("removing the loose blob: %v", err)
	}
	ch, err := GetChanges(context.Background(), dir, "")
	if err != nil {
		t.Fatalf("GetChanges: %v, want the list with the numstat error beside it", err)
	}
	if !strings.Contains(ch.StatusZ, "a.txt") {
		t.Fatalf("modified file missing from statusz %q", ch.StatusZ)
	}
	if !strings.Contains(ch.NumstatError, "diff --numstat") {
		t.Fatalf("NumstatError %q does not name the failing command", ch.NumstatError)
	}
	if !strings.Contains(ch.Numstat, "1\t0\tb.txt") {
		t.Fatalf("untracked synthetic row missing from numstat %q", ch.Numstat)
	}
}

// the session-scoped readers (agent rail, hub peek, cockpit card) read in ref mode: an unreadable blob
// must leave them the list too, not an error they show as "Not a git repository".
// a.txt's change is committed, so name-status compares hashes only while numstat must read the base blob.
func TestGetChangesRefModeNumstatFailureKeepsList(t *testing.T) {
	t.Parallel()
	dir, base := repoCommittedOnBase(t)
	if err := os.WriteFile(filepath.Join(dir, "b.txt"), []byte("new\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	blob := gitRun(t, dir, "rev-parse", base+":a.txt")
	obj := filepath.Join(dir, ".git", "objects", blob[:2], blob[2:])
	if err := os.Chmod(obj, 0o666); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(obj); err != nil {
		t.Fatalf("removing the loose blob: %v", err)
	}
	ch, err := GetChanges(context.Background(), dir, base)
	if err != nil {
		t.Fatalf("GetChanges: %v, want the list with the numstat error beside it", err)
	}
	if !strings.Contains(ch.StatusZ, "a.txt") {
		t.Fatalf("modified file missing from statusz %q", ch.StatusZ)
	}
	if !strings.Contains(ch.NumstatError, "diff --numstat") {
		t.Fatalf("NumstatError %q does not name the failing command", ch.NumstatError)
	}
	if !strings.Contains(ch.Numstat, "1\t0\tb.txt") {
		t.Fatalf("untracked synthetic row missing from numstat %q", ch.Numstat)
	}
}

// repoCommittedOnBase makes a repo with an initial commit, records that SHA as the base, then commits
// a modification and a new file on top. Returns (dir, baseSHA). No uncommitted changes remain.
func repoCommittedOnBase(t *testing.T) (string, string) {
	t.Helper()
	dir := t.TempDir()
	git(t, dir, "init", "-b", "main")
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\ntwo\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "init")
	base, err := HeadCommit(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\ntwo\nthree\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "c.txt"), []byte("added\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "work")
	return dir, base
}

func TestGetChangesRefIncludesCommitted(t *testing.T) {
	t.Parallel()
	dir, base := repoCommittedOnBase(t)
	// HEAD-mode sees nothing (work is committed) — this is the bug we are fixing.
	head, err := GetChanges(context.Background(), dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(head.Numstat, "a.txt") {
		t.Fatalf("HEAD-mode unexpectedly shows committed change: %q", head.Numstat)
	}
	// ref-mode against the base sees the committed modification (a.txt) and the added file (c.txt).
	ch, err := GetChanges(context.Background(), dir, base)
	if err != nil {
		t.Fatal(err)
	}
	if !ch.IsRepo {
		t.Fatal("expected IsRepo true")
	}
	if !strings.Contains(ch.StatusZ, "a.txt") || !strings.Contains(ch.StatusZ, "c.txt") {
		t.Fatalf("ref statusz missing committed files: %q", ch.StatusZ)
	}
	if !strings.Contains(ch.Numstat, "1\t0\ta.txt") {
		t.Fatalf("ref numstat missing a.txt +1: %q", ch.Numstat)
	}
}

// TestGetRangeChangesExcludesSiblings is the core guard for the fan-out over-attribution fix: a
// commit-range diff (base..tipA) must show only tipA's own commits, never a sibling that merely shares
// the working tree (branch b). It also proves the untracked/working-tree noise never leaks in.
func TestGetRangeChangesExcludesSiblings(t *testing.T) {
	t.Parallel()
	dir := initRepo(t)
	writeFile(t, dir, "base.txt", "base\n")
	commitAll(t, dir)
	base, err := HeadCommit(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	// branch A off base: commits a.txt (this run's own work)
	git(t, dir, "checkout", "-b", "a")
	writeFile(t, dir, "a.txt", "a1\na2\n")
	git(t, dir, "add", "-A")
	git(t, dir, "commit", "-m", "a")
	tipA, err := HeadCommit(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	// branch B off base: commits b.txt (a sibling that shares the tree but not A's lineage), then leaves
	// an uncommitted working-tree edit (must also be excluded from a pure commit-range diff)
	git(t, dir, "checkout", base)
	git(t, dir, "checkout", "-b", "b")
	writeFile(t, dir, "b.txt", "b1\n")
	git(t, dir, "add", "-A")
	git(t, dir, "commit", "-m", "b")
	writeFile(t, dir, "dirty.txt", "d\n")

	ch, err := GetRangeChanges(context.Background(), dir, base, tipA)
	if err != nil {
		t.Fatalf("GetRangeChanges: %v", err)
	}
	if !ch.IsRepo {
		t.Fatal("expected IsRepo=true")
	}
	if !strings.Contains(ch.StatusZ, "a.txt") {
		t.Errorf("expected a.txt in range, got %q", ch.StatusZ)
	}
	if strings.Contains(ch.StatusZ, "b.txt") || strings.Contains(ch.StatusZ, "dirty.txt") {
		t.Errorf("sibling/working-tree noise leaked into range diff: %q", ch.StatusZ)
	}
	if !strings.Contains(ch.Numstat, "a.txt") || strings.Contains(ch.Numstat, "b.txt") {
		t.Errorf("numstat wrong: %q", ch.Numstat)
	}
	// not a repo -> IsRepo false, no error
	nc, err := GetRangeChanges(context.Background(), t.TempDir(), base, tipA)
	if err != nil {
		t.Fatalf("non-repo should not error: %v", err)
	}
	if nc.IsRepo {
		t.Fatal("expected IsRepo=false outside a repo")
	}
}

func TestGetCommitsChangesSumsOnlyKeptCommits(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dir := initRepo(t)
	writeFile(t, dir, "base.txt", "base\n")
	writeFile(t, dir, "old.txt", "keep\n")
	commitAll(t, dir)
	base, err := HeadCommit(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	commit := func(msg string) string {
		t.Helper()
		git(t, dir, "add", "-A")
		git(t, dir, "commit", "-m", msg)
		head, err := HeadCommit(ctx, dir)
		if err != nil {
			t.Fatal(err)
		}
		return head
	}
	writeFile(t, dir, "mine.txt", "a\nb\n")
	first := commit("lane")
	writeFile(t, dir, "other.txt", "o\n")
	writeFile(t, dir, "mine.txt", "a\nb\nc\n")
	commit("someone else")
	writeFile(t, dir, "mine.txt", "a\nc\n")
	git(t, dir, "rm", "-q", "old.txt")
	second := commit("another lane")
	writeFile(t, dir, "prefix.txt", "p\n")
	end := commit("another run")

	keep := func(sha string) bool { return sha == first || sha == second }
	ch, err := GetCommitsChanges(ctx, dir, base, end, keep)
	if err != nil {
		t.Fatalf("GetCommitsChanges: %v", err)
	}
	if !ch.IsRepo {
		t.Fatal("expected IsRepo=true")
	}
	// mine.txt: +2 in the lane, then +0/-1 in the second (the unkept commit's +1 is not counted)
	if !strings.Contains(ch.Numstat, "2\t1\tmine.txt\n") {
		t.Errorf("mine.txt should sum its kept commits to +2/-1, got %q", ch.Numstat)
	}
	if !strings.Contains(ch.Numstat, "0\t1\told.txt\n") {
		t.Errorf("old.txt deletion missing, got %q", ch.Numstat)
	}
	for _, leaked := range []string{"other.txt", "prefix.txt"} {
		if strings.Contains(ch.Numstat, leaked) || strings.Contains(ch.StatusZ, leaked) {
			t.Errorf("%s belongs to another commit's author, leaked: %q / %q", leaked, ch.Numstat, ch.StatusZ)
		}
	}
	// the last kept commit's status wins: mine.txt was added, then modified
	if !strings.Contains(ch.StatusZ, "M  mine.txt\x00") || !strings.Contains(ch.StatusZ, "D  old.txt\x00") {
		t.Errorf("statusZ = %q", ch.StatusZ)
	}

	nc, err := GetCommitsChanges(ctx, t.TempDir(), base, end, keep)
	if err != nil || nc.IsRepo {
		t.Fatalf("non-repo: IsRepo=%v err=%v", nc != nil && nc.IsRepo, err)
	}
}

// re-emitting a rename without its source would make the TS parser eat the next entry as the source
func TestGetCommitsChangesKeepsRenameSource(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dir := initRepo(t)
	writeFile(t, dir, "old.txt", "one\ntwo\nthree\n")
	commitAll(t, dir)
	base, err := HeadCommit(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	git(t, dir, "mv", "old.txt", "new.txt")
	writeFile(t, dir, "after.txt", "a\n")
	git(t, dir, "add", "-A")
	git(t, dir, "commit", "-m", "rename")
	end, err := HeadCommit(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	ch, err := GetCommitsChanges(ctx, dir, base, end, func(sha string) bool { return sha == end })
	if err != nil {
		t.Fatalf("GetCommitsChanges: %v", err)
	}
	if !strings.Contains(ch.StatusZ, "R  new.txt\x00old.txt\x00") || !strings.Contains(ch.StatusZ, "A  after.txt\x00") {
		t.Errorf("StatusZ = %q, want the rename with its source and the add after it", ch.StatusZ)
	}
}

func TestUntrackedAdds(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	write := func(name, content string) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	cases := []struct{ name, content, want string }{
		{"three.txt", "a\nb\nc\n", "3"},
		{"notrail.txt", "a\nb", "2"}, // final line without a trailing newline still counts
		{"empty.txt", "", "0"},
		{"binary.bin", "a\x00b\n", "-"},
	}
	for _, c := range cases {
		if got := untrackedAdds(write(c.name, c.content)); got != c.want {
			t.Fatalf("%s: adds = %q, want %q", c.name, got, c.want)
		}
	}
	if got := untrackedAdds(filepath.Join(dir, "missing")); got != "-" {
		t.Fatalf("missing file: adds = %q, want -", got)
	}
}

func TestGetChangesExpandsUntrackedDir(t *testing.T) {
	t.Parallel()
	dir := initRepo(t)
	writeFile(t, dir, "base.txt", "base\n")
	commitAll(t, dir)
	// a brand-new directory with files: default porcelain collapses this to a single "newdir/" entry,
	// which the Files surface can't diff (a directory has no content to read). -uall must expand it.
	if err := os.MkdirAll(filepath.Join(dir, "newdir"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "newdir", "a.txt"), []byte("aa\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "newdir", "b.txt"), []byte("bb\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	ch, err := GetChanges(context.Background(), dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(ch.StatusZ, "newdir/a.txt") || !strings.Contains(ch.StatusZ, "newdir/b.txt") {
		t.Fatalf("statusz should list untracked files individually: %q", ch.StatusZ)
	}
	// the collapsed "newdir/" entry must be gone — it names a directory, not a file
	for _, e := range strings.Split(ch.StatusZ, "\x00") {
		if len(e) >= 3 && e[3:] == "newdir/" {
			t.Fatalf("statusz still has the collapsed directory entry: %q", ch.StatusZ)
		}
	}
}

// repoCheckReads is every read whose first git call asks whether cwd is a repository, each saying
// whether it took cwd for one.
var repoCheckReads = []struct {
	name string
	read func(ctx context.Context, cwd string) (isRepo bool, err error)
}{
	{"GetChanges", func(ctx context.Context, cwd string) (bool, error) {
		r, err := GetChanges(ctx, cwd, "")
		return r != nil && r.IsRepo, err
	}},
	{"GetPatch", func(ctx context.Context, cwd string) (bool, error) {
		r, err := GetPatch(ctx, cwd, "", "", "", false)
		return r != nil && (r.IsRepo || r.Patch != ""), err
	}},
	{"GetRangeChanges", func(ctx context.Context, cwd string) (bool, error) {
		r, err := GetRangeChanges(ctx, cwd, "HEAD~1", "HEAD")
		return r != nil && r.IsRepo, err
	}},
	{"GetCommitsChanges", func(ctx context.Context, cwd string) (bool, error) {
		r, err := GetCommitsChanges(ctx, cwd, "HEAD~1", "HEAD", func(string) bool { return true })
		return r != nil && r.IsRepo, err
	}},
	{"CommitChanges", func(ctx context.Context, cwd string) (bool, error) {
		r, err := CommitChanges(ctx, cwd, "HEAD")
		return r != nil && r.IsRepo, err
	}},
	{"CompareChanges", func(ctx context.Context, cwd string) (bool, error) {
		r, err := CompareChanges(ctx, cwd, "main", "feature", false)
		return r != nil && r.IsRepo, err
	}},
	{"HistoryLog", func(ctx context.Context, cwd string) (bool, error) {
		r, err := HistoryLog(ctx, cwd, HistoryOpts{})
		return r != nil && r.IsRepo, err
	}},
	{"FileAtRef", func(ctx context.Context, cwd string) (bool, error) {
		r, err := FileAtRef(ctx, cwd, "HEAD", "a.txt", 0)
		return r != nil && r.IsRepo, err
	}},
	{"FileInWorktree", func(ctx context.Context, cwd string) (bool, error) {
		r, err := FileInWorktree(ctx, cwd, "a.txt", 0)
		return r != nil && r.IsRepo, err
	}},
	{"ListFiles", func(ctx context.Context, cwd string) (bool, error) {
		r, err := ListFiles(ctx, cwd)
		return r != nil && (r.IsRepo || len(r.Paths) > 0), err
	}},
	{"ListBranches", func(ctx context.Context, cwd string) (bool, error) {
		r, err := ListBranches(ctx, cwd, false)
		return len(r) > 0, err
	}},
	// outside a repository the list is empty but not nil
	{"ListWorktrees", func(ctx context.Context, cwd string) (bool, error) {
		r, err := ListWorktrees(ctx, cwd)
		return r == nil || len(r) > 0, err
	}},
	// the launcher needs a repository, so outside one is an error of its own
	{"CreateWorktree", func(ctx context.Context, cwd string) (bool, error) {
		_, err := CreateWorktree(ctx, cwd, "feat/x")
		if err != nil && strings.HasPrefix(err.Error(), "not a git repository") {
			return false, nil
		}
		return err == nil, err
	}},
	{"Blame", func(ctx context.Context, cwd string) (bool, error) {
		r, err := Blame(ctx, cwd, "a.txt")
		return r != nil && r.IsRepo, err
	}},
	{"IsWorkTree", IsWorkTree},
	{"Fetch", func(ctx context.Context, cwd string) (bool, error) {
		r, err := Fetch(ctx, cwd, "origin")
		return r != nil && r.IsRepo, err
	}},
	{"Push", func(ctx context.Context, cwd string) (bool, error) {
		r, err := Push(ctx, cwd)
		return r != nil && (r.IsRepo || r.Failure != nil), err
	}},
}

func TestReadsOutsideARepoAreNotARepo(t *testing.T) {
	t.Parallel()
	for _, tc := range repoCheckReads {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			isRepo, err := tc.read(context.Background(), t.TempDir())
			if err != nil || isRepo {
				t.Fatalf("isRepo = %v, err = %v; want not a repository and no error", isRepo, err)
			}
		})
	}
}

// a git killed at its deadline exits 1 on Windows, which reads like git's own "not a repository"
func TestReadsTimedOutRepoCheckIsAnError(t *testing.T) {
	const check = "git rev-parse --is-inside-work-tree"
	for _, tc := range repoCheckReads {
		t.Run(tc.name, func(t *testing.T) {
			var err error
			cutShortAtHang(t, "--is-inside-work-tree", func(ctx context.Context) { _, err = tc.read(ctx, t.TempDir()) })
			if !errors.Is(err, context.DeadlineExceeded) || !strings.Contains(err.Error(), check) || !strings.Contains(err.Error(), "timed out") {
				t.Fatalf("err = %v, want a timeout naming %s", err, check)
			}
		})
	}
}

// subdirRepoWithChange builds a monorepo whose changes live under services/foo/ (plus one root
// file), returning the repo root. Models a "microservice" agent whose cwd is a subdirectory of the
// git root — the case where paths from `status` (repo-root-relative) diverge from `git -C <cwd>`
// pathspecs (cwd-relative).
func subdirRepoWithChange(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	git(t, dir, "init", "-b", "main")
	git(t, dir, "config", "core.autocrlf", "false")
	sub := filepath.Join(dir, "services", "foo")
	if err := os.MkdirAll(filepath.Join(sub, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, dir, "README.md", "root\n")
	if err := os.WriteFile(filepath.Join(sub, "app.js"), []byte("one\ntwo\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sub, "nested", "deep.js"), []byte("d\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "init")
	// changes: modify a tracked file in the subtree, add an untracked file in the subtree, and touch
	// a file OUTSIDE the subtree (must be excluded from the microservice-scoped view).
	if err := os.WriteFile(filepath.Join(sub, "app.js"), []byte("one\ntwo\nthree\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sub, "new.js"), []byte("new\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	writeFile(t, dir, "README.md", "root\nchanged\n")
	return dir
}

func TestGetChangesSubdir(t *testing.T) {
	t.Parallel()
	root := subdirRepoWithChange(t)
	cwd := filepath.Join(root, "services", "foo")
	ch, err := GetChanges(context.Background(), cwd, "")
	if err != nil {
		t.Fatal(err)
	}
	if !ch.IsRepo {
		t.Fatal("expected IsRepo true from a subdir")
	}
	// paths are relative to cwd (the microservice), not the repo root
	if !strings.Contains(ch.StatusZ, "app.js") || strings.Contains(ch.StatusZ, "services/foo/app.js") {
		t.Fatalf("statusz should be cwd-relative: %q", ch.StatusZ)
	}
	// scoped to the subtree: the out-of-subtree README.md change must not appear
	if strings.Contains(ch.StatusZ, "README.md") {
		t.Fatalf("statusz leaked out-of-subtree file: %q", ch.StatusZ)
	}
	// numstat correlates with cwd-relative status paths, and the untracked new.js is counted
	if !strings.Contains(ch.Numstat, "app.js") {
		t.Fatalf("numstat missing tracked change (cwd-relative): %q", ch.Numstat)
	}
	if !strings.Contains(ch.Numstat, "1\t0\tnew.js") {
		t.Fatalf("untracked new.js not counted in numstat: %q", ch.Numstat)
	}
}

func TestWorktreePath(t *testing.T) {
	t.Parallel()
	code := t.TempDir()
	repo := filepath.Join(code, "payments-api")
	got := WorktreePath(repo, "feat/new-agent")

	repoDir := filepath.Dir(got)
	if parent := filepath.Dir(repoDir); parent != filepath.Join(testScratchRoot, "worktrees") {
		t.Errorf("WorktreePath = %q, want it under %q", got, filepath.Join(testScratchRoot, "worktrees"))
	}
	if !regexp.MustCompile(`^payments-api-[0-9a-f]{8}$`).MatchString(filepath.Base(repoDir)) {
		t.Errorf("repo folder %q, want payments-api-<8 hex>", filepath.Base(repoDir))
	}
	if leaf := filepath.Base(got); leaf != "feat-new-agent" {
		t.Errorf("branch folder %q, want feat-new-agent", leaf)
	}
	if other := WorktreePath(filepath.Join(code, "fork", "payments-api"), "feat/new-agent"); other == got {
		t.Errorf("two repos named payments-api share the worktree %q", got)
	}
	unclean := code + string(filepath.Separator) + "x" + string(filepath.Separator) + ".." +
		string(filepath.Separator) + "payments-api" + string(filepath.Separator)
	if again := WorktreePath(unclean, "feat/new-agent"); again != got {
		t.Errorf("WorktreePath(%q) = %q, want %q", unclean, again, got)
	}
	// windows names one folder in either case
	if runtime.GOOS == "windows" {
		if upper := WorktreePath(strings.ToUpper(repo), "feat/new-agent"); !strings.EqualFold(upper, got) {
			t.Errorf("the upper-cased repo path got %q, want %q", upper, got)
		}
	}
}

// not parallel: it swaps the scratch root, the data dir and the environment
func TestWorktreePathStaysBesideTheRepo(t *testing.T) {
	cases := []struct {
		name  string
		setup func(t *testing.T) (repo string)
	}{
		{"with no scratch root", func(t *testing.T) string {
			t.Cleanup(wavebase.UseScratchRootForTest(""))
			return filepath.Join(t.TempDir(), "payments-api")
		}},
		{"in a snapshot app, inside its scratch dir", func(t *testing.T) string {
			old := wavebase.DataHome_VarCache
			wavebase.DataHome_VarCache = filepath.Join(t.TempDir(), "snap", "data")
			t.Cleanup(func() { wavebase.DataHome_VarCache = old })
			t.Setenv(wavebase.ArcSnapshotVarName, "1")
			return filepath.Join(wavebase.SnapshotScratchDir(), "payments-api")
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			repo := c.setup(t)
			want := filepath.Join(filepath.Dir(repo), "payments-api-worktrees", "feat-new-agent")
			if got := WorktreePath(repo, "feat/new-agent"); got != want {
				t.Errorf("WorktreePath = %q, want %q", got, want)
			}
		})
	}
}

func TestAWorktreeLeftBesideTheRepoIsStillUsed(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	ctx := context.Background()
	sibling := filepath.Join(filepath.Dir(dir), filepath.Base(dir)+"-worktrees", "feat-old")
	t.Cleanup(func() { os.RemoveAll(filepath.Dir(sibling)) })
	git(t, dir, "worktree", "add", sibling, "-b", "feat/old")

	wt, err := CreateWorktree(ctx, dir, "feat/old")
	if err != nil || wt != sibling {
		t.Fatalf("CreateWorktree = %q, %v, want the existing %q", wt, err, sibling)
	}
	if err := RemoveWorktree(ctx, dir, "feat/old"); err != nil {
		t.Fatalf("RemoveWorktree: %v", err)
	}
	if _, err := os.Stat(sibling); !os.IsNotExist(err) {
		t.Errorf("worktree dir still there (stat err %v)", err)
	}
}

func TestCreateWorktreeNewBranch(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	wt, err := CreateWorktree(context.Background(), dir, "feat/new-agent")
	if err != nil {
		t.Fatalf("CreateWorktree: %v", err)
	}
	if _, err := os.Stat(wt); err != nil {
		t.Fatalf("worktree dir not created: %v", err)
	}
	if !wavebase.PathInside(filepath.Join(testScratchRoot, "worktrees"), wt) {
		t.Fatalf("unexpected worktree path: %s", wt)
	}
	// idempotent: a second call reuses the existing worktree dir
	wt2, err := CreateWorktree(context.Background(), dir, "feat/new-agent")
	if err != nil || wt2 != wt {
		t.Fatalf("reuse failed: wt2=%q err=%v", wt2, err)
	}
}

func TestRemoveWorktreeDropsTheTreeAndItsBranch(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	ctx := context.Background()
	wt, err := CreateWorktree(ctx, dir, "feat/gone")
	if err != nil {
		t.Fatalf("CreateWorktree: %v", err)
	}
	// uncommitted work in it is the agent's own, removed with the tree
	if err := os.WriteFile(filepath.Join(wt, "scratch.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := RemoveWorktree(ctx, dir, "feat/gone"); err != nil {
		t.Fatalf("RemoveWorktree: %v", err)
	}
	if _, err := os.Stat(wt); !os.IsNotExist(err) {
		t.Errorf("worktree dir still there (stat err %v)", err)
	}
	if _, err := ResolveCommit(ctx, dir, "refs/heads/feat/gone"); err == nil {
		t.Error("branch feat/gone still exists")
	}
	if wts, err := ListWorktrees(ctx, dir); err != nil || len(wts) != 1 {
		t.Errorf("worktrees %+v (%v), want only the main checkout", wts, err)
	}
}

// git prints worktree paths with forward slashes and resolved, so compare the directories themselves
func sameDir(t *testing.T, a, b string) bool {
	t.Helper()
	ai, err := os.Stat(a)
	if err != nil {
		t.Fatalf("stat %s: %v", a, err)
	}
	bi, err := os.Stat(b)
	if err != nil {
		t.Fatalf("stat %s: %v", b, err)
	}
	return os.SameFile(ai, bi)
}

func TestListWorktreesMainOnly(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	got, err := ListWorktrees(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || !got[0].IsMain || got[0].Branch != "main" || !sameDir(t, got[0].Path, dir) {
		t.Fatalf("got %+v, want just the main checkout on main", got)
	}
}

func TestListWorktreesLinkedWithBranch(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	wt, err := CreateWorktree(context.Background(), dir, "feat/x")
	if err != nil {
		t.Fatal(err)
	}
	got, err := ListWorktrees(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("got %+v, want main and one linked worktree", got)
	}
	if got[1].IsMain || got[1].Branch != "feat/x" || !sameDir(t, got[1].Path, wt) {
		t.Fatalf("linked worktree = %+v, want feat/x at %s", got[1], wt)
	}
}

func TestLinkedWorktreeBranch(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dir := repoWithChange(t)
	wt, err := CreateWorktree(ctx, dir, "feat/x")
	if err != nil {
		t.Fatal(err)
	}
	sub := filepath.Join(wt, "sub")
	if err := os.Mkdir(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name, cwd, want string
	}{
		{"linked worktree", wt, "feat/x"},
		{"subdir of a linked worktree", sub, "feat/x"},
		{"main checkout", dir, ""},
	} {
		got, err := LinkedWorktreeBranch(ctx, c.cwd)
		if err != nil || got != c.want {
			t.Errorf("%s: got %q, %v; want %q", c.name, got, err, c.want)
		}
	}
	if _, err := LinkedWorktreeBranch(ctx, t.TempDir()); err == nil {
		t.Error("not a repo: want an error")
	}
}

// the Code surface browses a worktree and still needs to know which repository it belongs to
func TestListWorktreesFromALinkedWorktreeListsMainFirst(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	wt, err := CreateWorktree(context.Background(), dir, "feat/x")
	if err != nil {
		t.Fatal(err)
	}
	got, err := ListWorktrees(context.Background(), wt)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || !got[0].IsMain || !sameDir(t, got[0].Path, dir) {
		t.Fatalf("got %+v, want the main checkout first", got)
	}
}

func TestListWorktreesDetachedHasNoBranch(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	detached := filepath.Join(t.TempDir(), "detached")
	git(t, dir, "worktree", "add", "--detach", detached)
	got, err := ListWorktrees(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[1].Branch != "" || !sameDir(t, got[1].Path, detached) {
		t.Fatalf("got %+v, want a detached worktree with no branch", got)
	}
}

// a row for a directory that no longer exists would only lead to an empty tree
func TestListWorktreesSkipsAWorktreeWhoseDirectoryIsGone(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	wt, err := CreateWorktree(context.Background(), dir, "feat/gone")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(wt); err != nil {
		t.Fatal(err)
	}
	got, err := ListWorktrees(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || !got[0].IsMain {
		t.Fatalf("got %+v, want only the main checkout", got)
	}
}

// a run started from a linked worktree works there, so a project registered at a subfolder of the main
// checkout maps onto the same subfolder of the worktree
func TestProjectInCheckout(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	repo := t.TempDir()
	git(t, repo, "init", "-b", "main")
	writeFile(t, repo, "root.txt", "r\n")
	git(t, repo, "add", ".")
	git(t, repo, "commit", "-m", "before svc")
	svc := filepath.Join(repo, "svc")
	if err := os.MkdirAll(filepath.Join(svc, "deep"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, svc, filepath.Join("deep", "x.txt"), "x\n")
	git(t, repo, "add", ".")
	git(t, repo, "commit", "-m", "add svc")
	wt := filepath.Join(t.TempDir(), "wt")
	git(t, repo, "worktree", "add", "-b", "feat", wt)
	old := filepath.Join(t.TempDir(), "old")
	git(t, repo, "worktree", "add", "-b", "old", old, "HEAD~1")

	for _, dir := range []string{wt, filepath.Join(wt, "svc", "deep")} {
		got, err := ProjectInCheckout(ctx, svc, dir)
		if err != nil {
			t.Fatalf("from %s: %v", dir, err)
		}
		if !sameDir(t, got, filepath.Join(wt, "svc")) {
			t.Fatalf("from %s: got %s, want the worktree's svc", dir, got)
		}
	}
	if got, err := ProjectInCheckout(ctx, svc, filepath.Join(repo, "svc", "deep")); err != nil || got != svc {
		t.Fatalf("the project's own checkout keeps the project path: got %q, %v", got, err)
	}
	if _, err := ProjectInCheckout(ctx, svc, initRepo(t)); err == nil || !strings.Contains(err.Error(), "not a checkout of") {
		t.Fatalf("another repository must be refused, got %v", err)
	}
	if _, err := ProjectInCheckout(ctx, svc, old); err == nil || !strings.Contains(err.Error(), "has no svc") {
		t.Fatalf("a checkout without the project's folder must be refused, got %v", err)
	}
	if _, err := ProjectInCheckout(ctx, svc, t.TempDir()); err == nil {
		t.Fatal("a directory outside any repository must be refused")
	}
}

func TestListBranches(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	branches, err := ListBranches(context.Background(), dir, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(branches) != 1 || branches[0].Name != "main" {
		t.Fatalf("branches = %+v, want [main]", branches)
	}
	if branches[0].Age == "" {
		t.Fatal("expected a non-empty relative age")
	}
}

func TestListBranchesMultiple(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	git(t, dir, "branch", "feat/x")
	git(t, dir, "branch", "feat/y")
	branches, err := ListBranches(context.Background(), dir, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(branches) != 3 {
		t.Fatalf("want 3 branches, got %d: %+v", len(branches), branches)
	}
	names := map[string]bool{}
	for _, b := range branches {
		names[b.Name] = true
	}
	for _, want := range []string{"main", "feat/x", "feat/y"} {
		if !names[want] {
			t.Fatalf("missing branch %q in %+v", want, branches)
		}
	}
}

// A remote-tracking ref written by hand: enough for ref listing, and hermetic — no network, no
// second repository to clone from.
func repoWithRemote(t *testing.T) string {
	t.Helper()
	dir := repoWithChange(t)
	git(t, dir, "update-ref", "refs/remotes/origin/main", "HEAD")
	git(t, dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main")
	return dir
}

// The New Agent launcher is the caller that must not see remotes: a worktree cannot be created on a
// remote-tracking ref, so offering one would produce a branch named "origin/main".
func TestListBranchesLocalOnlyByDefault(t *testing.T) {
	t.Parallel()
	dir := repoWithRemote(t)
	got, err := ListBranches(context.Background(), dir, false)
	if err != nil {
		t.Fatal(err)
	}
	for _, b := range got {
		if b.Remote {
			t.Fatalf("got remote branch %q with includeRemotes=false", b.Name)
		}
	}
	if len(got) != 1 || got[0].Name != "main" {
		t.Errorf("got %+v, want just local main", got)
	}
}

func TestListBranchesIncludesRemotesAndSkipsOriginHead(t *testing.T) {
	t.Parallel()
	dir := repoWithRemote(t)
	got, err := ListBranches(context.Background(), dir, true)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	remote := map[string]bool{}
	for _, b := range got {
		names = append(names, b.Name)
		remote[b.Name] = b.Remote
	}
	if len(names) != 2 {
		t.Fatalf("got %v, want local main and origin/main only", names)
	}
	if !remote["origin/main"] {
		t.Errorf("origin/main not tagged Remote: %+v", got)
	}
	if remote["main"] {
		t.Errorf("local main tagged Remote: %+v", got)
	}
	for _, n := range names {
		if n == "origin/HEAD" {
			t.Error("origin/HEAD is a symbolic ref, not a comparison target — it must be filtered")
		}
	}
}

// The compare picker lists remotes now, so the default base can be the remote ref itself rather than
// a local branch that may be behind it.
func TestDefaultBranchPrefersRemote(t *testing.T) {
	t.Parallel()
	dir := repoWithRemote(t)
	got, err := DefaultBranch(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if got != "origin/main" {
		t.Errorf("got %q, want origin/main — the picker can show remotes now", got)
	}
}

func initRepo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	ctx := context.Background()
	for _, args := range [][]string{
		{"init"}, {"config", "user.email", "t@t"}, {"config", "user.name", "t"},
		// hermetic line endings: Git-for-Windows' system config defaults core.autocrlf=true,
		// which would rewrite LF<->CRLF on checkout/apply and make these assertions nondeterministic.
		{"config", "core.autocrlf", "false"},
	} {
		if _, err := run(ctx, dir, args...); err != nil {
			t.Fatalf("git %v: %v", args, err)
		}
	}
	return dir
}

func writeFile(t *testing.T, dir, name, content string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func commitAll(t *testing.T, dir string) {
	t.Helper()
	ctx := context.Background()
	if _, err := run(ctx, dir, "add", "-A"); err != nil {
		t.Fatal(err)
	}
	if _, err := run(ctx, dir, "commit", "-m", "base"); err != nil {
		t.Fatal(err)
	}
}

func gitRun(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.CommandContext(context.Background(), "git", append([]string{"-C", dir}, args...)...)
	cmd.Env = append(os.Environ(),
		"GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func TestRangeLog(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	gitRun(t, dir, "init", "-q")
	gitRun(t, dir, "commit", "-q", "--allow-empty", "-m", "base commit")
	base := gitRun(t, dir, "rev-parse", "HEAD")
	gitRun(t, dir, "commit", "-q", "--allow-empty", "-m", "PROJ-142 add pkce flow")
	gitRun(t, dir, "commit", "-q", "--allow-empty", "-m", "fix token rotation")
	end := gitRun(t, dir, "rev-parse", "HEAD")

	commits, err := RangeLog(context.Background(), dir, base, end)
	if err != nil {
		t.Fatalf("RangeLog: %v", err)
	}
	if len(commits) != 2 {
		t.Fatalf("want 2 commits in base..end, got %d: %+v", len(commits), commits)
	}
	// git log lists newest first
	if commits[0].Subject != "fix token rotation" || commits[1].Subject != "PROJ-142 add pkce flow" {
		t.Fatalf("subjects wrong: %+v", commits)
	}
	if commits[0].Hash == "" || commits[0].Ts == 0 {
		t.Fatalf("hash/ts not populated: %+v", commits[0])
	}

	// empty range returns empty, not an error
	empty, err := RangeLog(context.Background(), dir, end, end)
	if err != nil {
		t.Fatalf("RangeLog empty: %v", err)
	}
	if len(empty) != 0 {
		t.Fatalf("want 0 commits for end..end, got %d", len(empty))
	}
}

// gitAuthored is git(t, ...) with a named author instead of the bare "t", so the history and
// divergence tests can assert on the author field they carry.
func gitAuthored(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	cmd.Env = append(os.Environ(),
		"GIT_AUTHOR_NAME=dana k", "GIT_AUTHOR_EMAIL=dana@example.com",
		"GIT_COMMITTER_NAME=dana k", "GIT_COMMITTER_EMAIL=dana@example.com")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v: %s", args, err, out)
	}
}

// commitAuthored writes name=body, stages everything and commits as "dana k".
func commitAuthored(t *testing.T, dir, name, body, msg string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	gitAuthored(t, dir, "add", ".")
	gitAuthored(t, dir, "commit", "-m", msg)
}

// repoBranchMerge builds: root -> a -> (feature: b) -> merge, so history has a real merge commit
// with two parents and a branch ref to decorate.
func repoBranchMerge(t *testing.T) string {
	t.Helper()
	return copyOfTemplate(t, "branchmerge", func(t *testing.T, dir string) {
		gitAuthored(t, dir, "init", "--initial-branch=main")
		commitAuthored(t, dir, "root.txt", "root\n", "root commit")
		commitAuthored(t, dir, "a.txt", "a\n", "second on main")
		gitAuthored(t, dir, "checkout", "-b", "feature")
		commitAuthored(t, dir, "b.txt", "b\n", "only on feature")
		gitAuthored(t, dir, "checkout", "main")
		gitAuthored(t, dir, "merge", "--no-ff", "feature", "-m", "merge feature into main")
	})
}

func TestHistoryLogParentsAndOrder(t *testing.T) {
	t.Parallel()
	dir := repoBranchMerge(t)
	h, err := HistoryLog(context.Background(), dir, HistoryOpts{})
	if err != nil {
		t.Fatalf("HistoryLog: %v", err)
	}
	if !h.IsRepo {
		t.Fatal("IsRepo = false, want true")
	}
	if len(h.Commits) != 4 {
		t.Fatalf("got %d commits, want 4", len(h.Commits))
	}
	tip := h.Commits[0]
	if tip.Subject != "merge feature into main" {
		t.Errorf("tip subject = %q, want the merge commit (newest first)", tip.Subject)
	}
	if len(tip.Parents) != 2 {
		t.Errorf("merge commit has %d parents, want 2", len(tip.Parents))
	}
	if tip.Author != "dana k" {
		t.Errorf("author = %q, want %q", tip.Author, "dana k")
	}
	if tip.Ts == 0 {
		t.Error("Ts = 0, want a UnixMilli author time")
	}
	root := h.Commits[len(h.Commits)-1]
	if len(root.Parents) != 0 {
		t.Errorf("root commit has %d parents, want 0", len(root.Parents))
	}
}

func TestHistoryLogDecoratesRefs(t *testing.T) {
	t.Parallel()
	dir := repoBranchMerge(t)
	h, err := HistoryLog(context.Background(), dir, HistoryOpts{})
	if err != nil {
		t.Fatalf("HistoryLog: %v", err)
	}
	var tipRefs []string
	for _, c := range h.Commits {
		if c.Subject == "merge feature into main" {
			tipRefs = c.Refs
		}
	}
	joined := strings.Join(tipRefs, "|")
	if !strings.Contains(joined, "main") {
		t.Errorf("tip refs = %v, want one entry naming main", tipRefs)
	}
	// The frontend (historyrows.ts classifyRef) tells a remote branch from a slashed local branch by
	// the refs/ namespace, which only --decorate=full emits. Short form ("HEAD -> main") is
	// indistinguishable from a remote, so guard the full form here rather than downstream.
	if !strings.Contains(joined, "refs/heads/main") {
		t.Errorf("tip refs = %v, want the full refs/heads/main form (--decorate=full)", tipRefs)
	}
}

func TestHistoryLogPaginates(t *testing.T) {
	t.Parallel()
	dir := repoBranchMerge(t)
	first, err := HistoryLog(context.Background(), dir, HistoryOpts{Limit: 2})
	if err != nil {
		t.Fatalf("HistoryLog: %v", err)
	}
	if len(first.Commits) != 2 {
		t.Fatalf("Limit=2 returned %d commits", len(first.Commits))
	}
	next, err := HistoryLog(context.Background(), dir, HistoryOpts{Limit: 2, Skip: 2})
	if err != nil {
		t.Fatalf("HistoryLog skip: %v", err)
	}
	if len(next.Commits) != 2 {
		t.Fatalf("Skip=2 returned %d commits", len(next.Commits))
	}
	if next.Commits[0].Hash == first.Commits[0].Hash {
		t.Error("Skip=2 returned the same page as Skip=0")
	}
}

func TestHistoryLogFiltersByAuthorAndPath(t *testing.T) {
	t.Parallel()
	dir := repoBranchMerge(t)
	byAuthor, err := HistoryLog(context.Background(), dir, HistoryOpts{Author: "nobody@example.com"})
	if err != nil {
		t.Fatalf("HistoryLog author: %v", err)
	}
	if len(byAuthor.Commits) != 0 {
		t.Errorf("author filter matched %d commits, want 0", len(byAuthor.Commits))
	}
	byPath, err := HistoryLog(context.Background(), dir, HistoryOpts{Path: "b.txt"})
	if err != nil {
		t.Fatalf("HistoryLog path: %v", err)
	}
	if len(byPath.Commits) != 1 {
		t.Fatalf("path filter matched %d commits, want 1", len(byPath.Commits))
	}
	if byPath.Commits[0].Subject != "only on feature" {
		t.Errorf("path filter returned %q", byPath.Commits[0].Subject)
	}
}

// repoDiverged builds root -> shared, then main gains one commit and feature gains two, so the two
// branches have genuinely divergent commits and a merge base that is neither tip.
func repoDiverged(t *testing.T) string {
	t.Helper()
	return copyOfTemplate(t, "diverged", func(t *testing.T, dir string) {
		gitAuthored(t, dir, "init", "--initial-branch=main")
		commitAuthored(t, dir, "root.txt", "root.txt\n", "root commit")
		gitAuthored(t, dir, "checkout", "-b", "feature")
		commitAuthored(t, dir, "f1.txt", "f1.txt\n", "feature one")
		commitAuthored(t, dir, "f2.txt", "f2.txt\n", "feature two")
		gitAuthored(t, dir, "checkout", "main")
		commitAuthored(t, dir, "m1.txt", "m1.txt\n", "main one")
	})
}

func TestGetDivergenceSplitsBothSides(t *testing.T) {
	t.Parallel()
	dir := repoDiverged(t)
	d, err := GetDivergence(context.Background(), dir, "main", "feature")
	if err != nil {
		t.Fatalf("GetDivergence: %v", err)
	}
	if !d.IsRepo {
		t.Fatal("IsRepo = false, want true")
	}
	if len(d.Ahead) != 2 {
		t.Errorf("Ahead has %d commits, want 2 (feature one, feature two)", len(d.Ahead))
	}
	if len(d.Behind) != 1 {
		t.Errorf("Behind has %d commits, want 1 (main one)", len(d.Behind))
	}
	if d.Ahead[0].Subject != "feature two" {
		t.Errorf("Ahead[0] = %q, want the newest feature commit", d.Ahead[0].Subject)
	}
	if d.Behind[0].Subject != "main one" {
		t.Errorf("Behind[0] = %q, want %q", d.Behind[0].Subject, "main one")
	}
	if d.Ahead[0].Author != "dana k" {
		t.Errorf("Ahead[0].Author = %q, want an author (this is why RangeLog was not reused)", d.Ahead[0].Author)
	}
}

func TestGetDivergenceReportsMergeBase(t *testing.T) {
	t.Parallel()
	dir := repoDiverged(t)
	d, err := GetDivergence(context.Background(), dir, "main", "feature")
	if err != nil {
		t.Fatalf("GetDivergence: %v", err)
	}
	if d.MergeBase == "" {
		t.Fatal("MergeBase is empty")
	}
	root, err := HistoryLog(context.Background(), dir, HistoryOpts{Ref: "main"})
	if err != nil {
		t.Fatal(err)
	}
	want := root.Commits[len(root.Commits)-1].Hash
	if d.MergeBase != want {
		t.Errorf("MergeBase = %q, want the root commit %q", d.MergeBase, want)
	}
}

func TestGetDivergenceReportsMergeBaseTime(t *testing.T) {
	t.Parallel()
	dir := repoDiverged(t)
	d, err := GetDivergence(context.Background(), dir, "main", "feature")
	if err != nil {
		t.Fatalf("GetDivergence: %v", err)
	}
	root, err := HistoryLog(context.Background(), dir, HistoryOpts{Ref: "main"})
	if err != nil {
		t.Fatal(err)
	}
	want := root.Commits[len(root.Commits)-1].Ts
	if d.MergeBaseTs != want {
		t.Errorf("MergeBaseTs = %d, want the root commit's time %d", d.MergeBaseTs, want)
	}
}

func TestGetDivergenceIdenticalRefs(t *testing.T) {
	t.Parallel()
	dir := repoDiverged(t)
	d, err := GetDivergence(context.Background(), dir, "main", "main")
	if err != nil {
		t.Fatalf("GetDivergence: %v", err)
	}
	if len(d.Ahead) != 0 || len(d.Behind) != 0 {
		t.Errorf("comparing a ref to itself gave %d ahead / %d behind, want 0 / 0", len(d.Ahead), len(d.Behind))
	}
}

func TestGetDivergenceNotARepo(t *testing.T) {
	t.Parallel()
	d, err := GetDivergence(context.Background(), t.TempDir(), "main", "feature")
	if err != nil {
		t.Fatalf("GetDivergence on non-repo returned error %v, want IsRepo=false", err)
	}
	if d.IsRepo {
		t.Error("IsRepo = true for a directory with no .git")
	}
}

// commitBySubject finds a commit hash in the repo's history by its subject line, so the tests below
// do not depend on --date-order tie-breaking between commits made in the same second.
func commitBySubject(t *testing.T, dir, subject string) string {
	t.Helper()
	h, err := HistoryLog(context.Background(), dir, HistoryOpts{})
	if err != nil {
		t.Fatalf("HistoryLog: %v", err)
	}
	for _, c := range h.Commits {
		if c.Subject == subject {
			return c.Hash
		}
	}
	t.Fatalf("no commit with subject %q in %d commits", subject, len(h.Commits))
	return ""
}

func TestCommitChangesIsolatesOneCommit(t *testing.T) {
	t.Parallel()
	dir := repoBranchMerge(t)
	hash := commitBySubject(t, dir, "second on main")
	ch, err := CommitChanges(context.Background(), dir, hash)
	if err != nil {
		t.Fatalf("CommitChanges: %v", err)
	}
	if !ch.IsRepo {
		t.Fatal("IsRepo = false, want true")
	}
	// that commit added a.txt and nothing else — root.txt already existed, b.txt did not yet
	if !strings.Contains(ch.StatusZ, "a.txt") {
		t.Errorf("StatusZ = %q, want it to mention a.txt", ch.StatusZ)
	}
	if strings.Contains(ch.StatusZ, "root.txt") {
		t.Errorf("StatusZ = %q, want it NOT to mention root.txt", ch.StatusZ)
	}
	if !strings.Contains(ch.Numstat, "a.txt") {
		t.Errorf("Numstat = %q, want it to mention a.txt", ch.Numstat)
	}
}

// the Diff pane reads a renamed file's left side at its old path, so the list must still name it
func TestCommitChangesKeepsRenameSource(t *testing.T) {
	t.Parallel()
	dir := initRepo(t)
	writeFile(t, dir, "old.txt", "one\ntwo\nthree\n")
	commitAll(t, dir)
	git(t, dir, "mv", "old.txt", "new.txt")
	git(t, dir, "commit", "-m", "rename")
	hash, err := HeadCommit(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	ch, err := CommitChanges(context.Background(), dir, hash)
	if err != nil {
		t.Fatalf("CommitChanges: %v", err)
	}
	if want := "R  new.txt\x00old.txt\x00"; ch.StatusZ != want {
		t.Errorf("StatusZ = %q, want %q", ch.StatusZ, want)
	}
}

func TestCommitChangesHandlesRootCommit(t *testing.T) {
	t.Parallel()
	dir := repoBranchMerge(t)
	hash := commitBySubject(t, dir, "root commit")
	ch, err := CommitChanges(context.Background(), dir, hash)
	if err != nil {
		t.Fatalf("CommitChanges: %v", err)
	}
	// a root commit has no parent; every file in it reads as added against the empty tree
	if !strings.Contains(ch.StatusZ, "root.txt") {
		t.Errorf("StatusZ = %q, want it to mention root.txt", ch.StatusZ)
	}
	if !strings.Contains(ch.StatusZ, "A") {
		t.Errorf("StatusZ = %q, want an A status", ch.StatusZ)
	}
}

func TestCommitChangesOnMergeUsesFirstParent(t *testing.T) {
	t.Parallel()
	dir := repoBranchMerge(t)
	hash := commitBySubject(t, dir, "merge feature into main")
	ch, err := CommitChanges(context.Background(), dir, hash)
	if err != nil {
		t.Fatalf("CommitChanges: %v", err)
	}
	// against its first parent (main's tip) the merge brings in exactly b.txt
	if !strings.Contains(ch.StatusZ, "b.txt") {
		t.Errorf("StatusZ = %q, want it to mention b.txt", ch.StatusZ)
	}
	if strings.Contains(ch.StatusZ, "a.txt") {
		t.Errorf("StatusZ = %q, want it NOT to mention a.txt", ch.StatusZ)
	}
}

// the history lists every commit in the repo, so from a subdirectory a commit that changed only files
// outside it must still list them, at paths the diff pane's FileAtRef reads
func TestCommitChangesFromSubdirKeepsFilesOutsideIt(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	git(t, dir, "init", "-b", "main")
	writeAt(t, dir, "src/mine/a.txt", "a\n")
	writeAt(t, dir, "src/other/b.txt", "b\n")
	writeAt(t, dir, "top.txt", "t\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "init")
	writeAt(t, dir, "src/mine/a.txt", "a2\n")
	writeAt(t, dir, "src/other/b.txt", "b2\n")
	writeAt(t, dir, "top.txt", "t2\n")
	git(t, dir, "commit", "-am", "edit all")
	sub := filepath.Join(dir, "src", "mine")

	ch, err := CommitChanges(context.Background(), sub, "HEAD")
	if err != nil {
		t.Fatalf("CommitChanges: %v", err)
	}
	// git's order, by repo-root path
	if want := "M  a.txt\x00M  ../other/b.txt\x00M  ../../top.txt\x00"; ch.StatusZ != want {
		t.Errorf("StatusZ = %q, want %q", ch.StatusZ, want)
	}
	if want := "1\t1\ta.txt\n1\t1\t../other/b.txt\n1\t1\t../../top.txt\n"; ch.Numstat != want {
		t.Errorf("Numstat = %q, want %q", ch.Numstat, want)
	}
	got, err := FileAtRef(context.Background(), sub, "HEAD", "../other/b.txt", 0)
	if err != nil {
		t.Fatal(err)
	}
	if got.Content != "b2\n" {
		t.Errorf("FileAtRef(../other/b.txt) = %q, want %q", got.Content, "b2\n")
	}
}

// The three-dot anchor is the whole point of CompareChanges: main's own m1.txt must not appear.
// Under the two-dot form it would appear as a deletion, which is the regression this guards.
func TestCompareChangesUsesMergeBaseAnchor(t *testing.T) {
	t.Parallel()
	dir := repoDiverged(t)
	ch, err := CompareChanges(context.Background(), dir, "main", "feature", false)
	if err != nil {
		t.Fatalf("CompareChanges: %v", err)
	}
	if !ch.IsRepo {
		t.Fatal("IsRepo = false, want true")
	}
	if strings.Contains(ch.StatusZ, "m1.txt") {
		t.Errorf("StatusZ mentions m1.txt (%q); three-dot must ignore the base side's own commits", ch.StatusZ)
	}
	for _, want := range []string{"f1.txt", "f2.txt"} {
		if !strings.Contains(ch.StatusZ, want) {
			t.Errorf("StatusZ missing %s: %q", want, ch.StatusZ)
		}
	}
	if !strings.Contains(ch.Numstat, "f1.txt") {
		t.Errorf("Numstat missing f1.txt: %q", ch.Numstat)
	}
}

func TestCompareChangesEmptyWhenRefsAgree(t *testing.T) {
	t.Parallel()
	dir := repoDiverged(t)
	ch, err := CompareChanges(context.Background(), dir, "main", "main", false)
	if err != nil {
		t.Fatalf("CompareChanges: %v", err)
	}
	if !ch.IsRepo {
		t.Fatal("IsRepo = false, want true")
	}
	if strings.TrimSpace(ch.StatusZ) != "" || strings.TrimSpace(ch.Numstat) != "" {
		t.Errorf("want an empty change set, got statusz=%q numstat=%q", ch.StatusZ, ch.Numstat)
	}
}

func TestDefaultBranchFromOriginHead(t *testing.T) {
	t.Parallel()
	dir := repoDiverged(t)
	// origin/HEAD is an ordinary symbolic ref under refs/remotes; writing it by hand needs no network.
	gitAuthored(t, dir, "update-ref", "refs/remotes/origin/trunk", "main")
	gitAuthored(t, dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk")
	got, err := DefaultBranch(context.Background(), dir)
	if err != nil {
		t.Fatalf("DefaultBranch: %v", err)
	}
	if got != "origin/trunk" {
		t.Errorf("DefaultBranch = %q, want %q (the remote ref itself, not the local name)", got, "origin/trunk")
	}
}

func TestDefaultBranchProbesMain(t *testing.T) {
	t.Parallel()
	dir := repoDiverged(t) // init -b main, no remote at all
	got, err := DefaultBranch(context.Background(), dir)
	if err != nil {
		t.Fatalf("DefaultBranch: %v", err)
	}
	if got != "main" {
		t.Errorf("DefaultBranch = %q, want %q", got, "main")
	}
}

func TestDefaultBranchProbesMaster(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	gitAuthored(t, dir, "init", "--initial-branch=master")
	commitAuthored(t, dir, "root.txt", "root.txt\n", "root commit")
	got, err := DefaultBranch(context.Background(), dir)
	if err != nil {
		t.Fatalf("DefaultBranch: %v", err)
	}
	if got != "master" {
		t.Errorf("DefaultBranch = %q, want %q", got, "master")
	}
}

// No origin/HEAD, no main, no master -> "" and no error, so the ref picker opens with an empty base
// field rather than surfacing an error the user cannot act on.
func TestDefaultBranchNoneResolve(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	gitAuthored(t, dir, "init", "--initial-branch=dev")
	commitAuthored(t, dir, "root.txt", "root.txt\n", "root commit")
	got, err := DefaultBranch(context.Background(), dir)
	if err != nil {
		t.Fatalf("DefaultBranch: %v", err)
	}
	if got != "" {
		t.Errorf("DefaultBranch = %q, want \"\"", got)
	}
}

func TestHistoryLogReportsFailureDetail(t *testing.T) {
	t.Parallel()
	dir := repoBranchMerge(t)
	h, err := HistoryLog(context.Background(), dir, HistoryOpts{Ref: "no-such-ref-anywhere"})
	if err != nil {
		t.Fatalf("HistoryLog should describe a git failure, not return an error: %v", err)
	}
	if !h.IsRepo {
		t.Fatal("IsRepo = false, want true — the directory IS a repo; the read is what failed")
	}
	if h.Failure == nil {
		t.Fatal("Failure = nil, want the failing command described")
	}
	if h.Failure.ExitCode != 128 {
		t.Errorf("ExitCode = %d, want 128 (git's fatal-error code)", h.Failure.ExitCode)
	}
	if !strings.Contains(h.Failure.Command, "log") {
		t.Errorf("Command = %q, want it to name the log invocation", h.Failure.Command)
	}
	// no Skip and no Grep add no flag for them
	wantCmd := "git log --date-order --no-color --decorate=full --pretty=format:%H%x1f%P%x1f%an%x1f%ae%x1f%ct%x1f%D%x1f%s%x1e --max-count=200 no-such-ref-anywhere"
	if h.Failure.Command != wantCmd {
		t.Errorf("Command = %q, want %q", h.Failure.Command, wantCmd)
	}
	// the failure panel prints the command verbatim, where a raw separator byte draws as a box
	if strings.ContainsAny(h.Failure.Command, fieldSep+recordSep) {
		t.Errorf("Command = %q, want git's %%x escapes, not raw separator bytes", h.Failure.Command)
	}
	if !strings.Contains(h.Failure.Stderr, "no-such-ref-anywhere") {
		t.Errorf("Stderr = %q, want git's own message naming the bad revision", h.Failure.Stderr)
	}
}

// A freshly initialised repo has no commits. With no Ref, HistoryLog walks --all, which exits 0 there, so
// this reads as an empty history, not a failed read: reporting it as a failure would greet every new
// project with an error panel. Naming the unborn branch is TestHistoryLogUnbornRefIsEmptyHistory.
func TestHistoryLogNoRefInEmptyRepoIsEmptyHistory(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	gitAuthored(t, dir, "init", "--initial-branch=main")
	h, err := HistoryLog(context.Background(), dir, HistoryOpts{})
	if err != nil {
		t.Fatalf("HistoryLog: %v", err)
	}
	if !h.IsRepo {
		t.Error("IsRepo = false, want true for an initialised repo with no commits")
	}
	if h.Failure != nil {
		t.Errorf("Failure = %+v, want nil for a repo with no commits", h.Failure)
	}
	if len(h.Commits) != 0 {
		t.Errorf("got %d commits, want 0", len(h.Commits))
	}
}

// naming the unborn branch makes git log itself fail; rev-parse --verify exits 1 for the missing HEAD, which is
// still empty history
func TestHistoryLogUnbornRefIsEmptyHistory(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	gitAuthored(t, dir, "init", "--initial-branch=main")
	h, err := HistoryLog(context.Background(), dir, HistoryOpts{Ref: "main"})
	if err != nil {
		t.Fatalf("HistoryLog: %v", err)
	}
	if want := (&History{IsRepo: true}); !reflect.DeepEqual(h, want) {
		t.Errorf("HistoryLog = %+v, want %+v", h, want)
	}
}

// a fatal error from rev-parse --verify (here a corrupt packed-refs) is a failed read, not an unborn branch
func TestHistoryLogFatalVerifyIsAFailure(t *testing.T) {
	t.Parallel()
	dir := repoBranchMerge(t)
	gitAuthored(t, dir, "pack-refs", "--all")
	if err := os.WriteFile(filepath.Join(dir, ".git", "packed-refs"), []byte("garbage line here\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	h, err := HistoryLog(context.Background(), dir, HistoryOpts{})
	if err != nil {
		t.Fatalf("HistoryLog: %v", err)
	}
	if !h.IsRepo || h.Commits != nil || h.Failure == nil || h.Failure.ExitCode != 128 {
		t.Fatalf("HistoryLog = %+v (failure %+v), want a repo with no commits and an exit-128 failure", h, h.Failure)
	}
}

// the .git directory itself is inside a repository but not inside its work tree
func TestHistoryLogGitDirIsNotARepo(t *testing.T) {
	t.Parallel()
	dir := repoBranchMerge(t)
	h, err := HistoryLog(context.Background(), filepath.Join(dir, ".git"), HistoryOpts{})
	if err != nil {
		t.Fatalf("HistoryLog: %v", err)
	}
	if want := (&History{IsRepo: false}); !reflect.DeepEqual(h, want) {
		t.Errorf("HistoryLog = %+v, want %+v", h, want)
	}
}

func TestHistoryLogHealthyReadHasNoFailure(t *testing.T) {
	t.Parallel()
	dir := repoBranchMerge(t)
	h, err := HistoryLog(context.Background(), dir, HistoryOpts{})
	if err != nil {
		t.Fatalf("HistoryLog: %v", err)
	}
	if h.Failure != nil {
		t.Errorf("Failure = %+v, want nil — a working repo must not be able to trip the panel", h.Failure)
	}
}

func writeAt(t *testing.T, dir, rel, body string) {
	t.Helper()
	full := filepath.Join(dir, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestListFilesIncludesTrackedAndUntrackedButNotIgnored(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	git(t, dir, "init", "-b", "main")
	writeAt(t, dir, ".gitignore", "ignored.txt\n")
	writeAt(t, dir, "a.go", "package a\n")
	writeAt(t, dir, "sub/b.go", "package b\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "init")
	writeAt(t, dir, "untracked.go", "package u\n")
	writeAt(t, dir, "ignored.txt", "nope\n")
	writeAt(t, dir, "has space.go", "package s\n")

	fl, err := ListFiles(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if !fl.IsRepo {
		t.Fatalf("IsRepo = false, want true")
	}
	if fl.Truncated {
		t.Fatalf("Truncated = true, want false")
	}
	want := []string{".gitignore", "a.go", "has space.go", "sub/b.go", "untracked.go"}
	if strings.Join(fl.Paths, "|") != strings.Join(want, "|") {
		t.Fatalf("Paths = %v, want %v", fl.Paths, want)
	}
}

// A repository with one match in each interesting category: tracked, untracked-not-ignored,
// ignored, binary, and a CRLF line (this is a Windows checkout, so real files have CRLF).
func repoForGrep(t *testing.T) string {
	t.Helper()
	return copyOfTemplate(t, "grep", func(t *testing.T, dir string) {
		git(t, dir, "init", "-b", "main")
		write := func(name, body string) {
			t.Helper()
			if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		write("tracked.txt", "alpha NEEDLE here\nsecond line\n")
		write("crlf.txt", "carriage NEEDLE return\r\n")
		write(".gitignore", "ignored.txt\n")
		git(t, dir, "add", ".")
		git(t, dir, "commit", "-m", "init")
		write("untracked.txt", "another needle line\n")
		write("ignored.txt", "NEEDLE in an ignored file\n")
		write("bin.dat", "NEEDLE\x00binary\n")
	})
}

func grepPaths(res *GrepResult) map[string]bool {
	out := map[string]bool{}
	for _, m := range res.Matches {
		out[m.Path] = true
	}
	return out
}

func TestGrepReturnsPathLineAndText(t *testing.T) {
	t.Parallel()
	res, err := Grep(context.Background(), repoForGrep(t), "NEEDLE", GrepOpts{})
	if err != nil {
		t.Fatal(err)
	}
	var got *GrepMatch
	for i := range res.Matches {
		if res.Matches[i].Path == "tracked.txt" {
			got = &res.Matches[i]
		}
	}
	if got == nil {
		t.Fatalf("no match in tracked.txt; got %+v", res.Matches)
	}
	if got.Line != 1 {
		t.Errorf("Line = %d, want 1", got.Line)
	}
	if got.Text != "alpha NEEDLE here" {
		t.Errorf("Text = %q, want %q", got.Text, "alpha NEEDLE here")
	}
}

func TestGrepStripsTheCarriageReturn(t *testing.T) {
	t.Parallel()
	res, err := Grep(context.Background(), repoForGrep(t), "carriage", GrepOpts{})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Matches) != 1 {
		t.Fatalf("want exactly one match, got %+v", res.Matches)
	}
	if res.Matches[0].Text != "carriage NEEDLE return" {
		t.Errorf("Text = %q — a trailing \\r must be stripped", res.Matches[0].Text)
	}
}

func TestGrepNoMatchIsNotAnError(t *testing.T) {
	t.Parallel()
	res, err := Grep(context.Background(), repoForGrep(t), "no-such-string-anywhere", GrepOpts{})
	if err != nil {
		t.Fatalf("git grep exits 1 for no matches; that is not an error: %v", err)
	}
	if len(res.Matches) != 0 {
		t.Errorf("want no matches, got %+v", res.Matches)
	}
	if res.Truncated {
		t.Error("Truncated must be false when there are no matches")
	}
}

func TestGrepSearchesUntrackedAndHonorsGitignore(t *testing.T) {
	t.Parallel()
	res, err := Grep(context.Background(), repoForGrep(t), "NEEDLE", GrepOpts{})
	if err != nil {
		t.Fatal(err)
	}
	paths := grepPaths(res)
	if !paths["untracked.txt"] {
		t.Error("untracked.txt not searched — --untracked is missing, so search disagrees with the file tree")
	}
	if paths["ignored.txt"] {
		t.Error("ignored.txt searched — .gitignore must still be honored")
	}
}

func TestGrepSkipsBinaryFiles(t *testing.T) {
	t.Parallel()
	res, err := Grep(context.Background(), repoForGrep(t), "NEEDLE", GrepOpts{})
	if err != nil {
		t.Fatal(err)
	}
	if grepPaths(res)["bin.dat"] {
		t.Error("bin.dat searched — -I must skip binary files")
	}
}

func TestGrepIsCaseInsensitive(t *testing.T) {
	t.Parallel()
	res, err := Grep(context.Background(), repoForGrep(t), "needle", GrepOpts{})
	if err != nil {
		t.Fatal(err)
	}
	if !grepPaths(res)["tracked.txt"] {
		t.Error("lowercase query did not match uppercase NEEDLE")
	}
}

func TestGrepEmptyQueryReturnsNoMatches(t *testing.T) {
	t.Parallel()
	res, err := Grep(context.Background(), repoForGrep(t), "   ", GrepOpts{})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Matches) != 0 {
		t.Errorf("an empty query must match nothing (git grep -e \"\" matches every line), got %d", len(res.Matches))
	}
}

func TestGrepTruncatesAtTheCap(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	git(t, dir, "init", "-b", "main")
	var sb strings.Builder
	for i := 0; i < maxGrepMatches+100; i++ {
		sb.WriteString("NEEDLE line\n")
	}
	if err := os.WriteFile(filepath.Join(dir, "many.txt"), []byte(sb.String()), 0o644); err != nil {
		t.Fatal(err)
	}
	res, err := Grep(context.Background(), dir, "NEEDLE", GrepOpts{})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Matches) != maxGrepMatches {
		t.Errorf("len(Matches) = %d, want the cap %d", len(res.Matches), maxGrepMatches)
	}
	if !res.Truncated {
		t.Error("Truncated must be true once the cap is hit")
	}
}

func TestGrepOnNonRepoIsAnError(t *testing.T) {
	t.Parallel()
	if _, err := Grep(context.Background(), t.TempDir(), "anything", GrepOpts{}); err == nil {
		t.Error("a non-repository must error (git exits 128), not report zero matches")
	}
}

func TestGrepCaseSensitiveExcludesOtherCase(t *testing.T) {
	t.Parallel()
	res, err := Grep(context.Background(), repoForGrep(t), "needle", GrepOpts{CaseSensitive: true})
	if err != nil {
		t.Fatal(err)
	}
	paths := grepPaths(res)
	if !paths["untracked.txt"] {
		t.Error("untracked.txt has the lowercase needle and must still match")
	}
	if paths["tracked.txt"] {
		t.Error("tracked.txt only has NEEDLE — CaseSensitive must drop -i")
	}
}

func TestGrepWholeWordExcludesASubstringHit(t *testing.T) {
	t.Parallel()
	dir := repoForGrep(t)
	writeAt(t, dir, "word.txt", "needlework\n")
	res, err := Grep(context.Background(), dir, "needle", GrepOpts{WholeWord: true})
	if err != nil {
		t.Fatal(err)
	}
	paths := grepPaths(res)
	if !paths["untracked.txt"] {
		t.Error("untracked.txt has needle as a word and must match")
	}
	if paths["word.txt"] {
		t.Error("word.txt only has needlework — WholeWord must exclude a substring hit")
	}
}

func TestGrepRegexAcceptsAnExtendedPattern(t *testing.T) {
	t.Parallel()
	// alternation is ERE syntax: under -F, or a basic regex, this pattern matches nothing
	res, err := Grep(context.Background(), repoForGrep(t), "alpha|carriage", GrepOpts{Regex: true})
	if err != nil {
		t.Fatal(err)
	}
	paths := grepPaths(res)
	if !paths["tracked.txt"] || !paths["crlf.txt"] {
		t.Errorf("want tracked.txt and crlf.txt, got %+v", res.Matches)
	}
}

// Git's regex engine is a build-time choice, so the search never relies on \b; this asserts the
// flag it relies on instead works together with -E on the git this runs against.
func TestGrepWholeWordWorksWithRegex(t *testing.T) {
	t.Parallel()
	dir := repoForGrep(t)
	writeAt(t, dir, "word.txt", "needlework\n")
	res, err := Grep(context.Background(), dir, "need(le|ful)", GrepOpts{Regex: true, WholeWord: true})
	if err != nil {
		t.Fatal(err)
	}
	paths := grepPaths(res)
	if !paths["untracked.txt"] {
		t.Error("untracked.txt has needle as a word and must match")
	}
	if paths["word.txt"] {
		t.Error("word.txt only has needlework — -w must still apply under -E")
	}
}

func TestGrepInvalidRegexReportsInvalidPatternNotAnError(t *testing.T) {
	t.Parallel()
	res, err := Grep(context.Background(), repoForGrep(t), "(", GrepOpts{Regex: true})
	if err != nil {
		t.Fatalf("an uncompilable regex is the user's typo, not a failed read: %v", err)
	}
	if !res.InvalidPattern {
		t.Error("InvalidPattern must be set")
	}
	if len(res.Matches) != 0 {
		t.Errorf("want no matches, got %+v", res.Matches)
	}
}

func TestGrepIncludeMatchesAtAnyDepth(t *testing.T) {
	t.Parallel()
	dir := repoForGrep(t)
	writeAt(t, dir, "pkg/sub/deep.go", "NEEDLE deep\n")
	writeAt(t, dir, "top.go", "NEEDLE top\n")
	res, err := Grep(context.Background(), dir, "NEEDLE", GrepOpts{Include: []string{"*.go"}})
	if err != nil {
		t.Fatal(err)
	}
	paths := grepPaths(res)
	// what someone typing *.go means; a glob-magic pathspec would only reach top.go
	if len(paths) != 2 || !paths["pkg/sub/deep.go"] || !paths["top.go"] {
		t.Errorf("want exactly the two .go files, got %+v", res.Matches)
	}
}

func TestGrepExcludeDropsPathsFromAnIncludedSet(t *testing.T) {
	t.Parallel()
	res, err := Grep(context.Background(), repoForGrep(t), "needle", GrepOpts{
		Include: []string{"*.txt"},
		Exclude: []string{"untracked*", " "},
	})
	if err != nil {
		t.Fatal(err)
	}
	paths := grepPaths(res)
	if !paths["tracked.txt"] || !paths["crlf.txt"] {
		t.Errorf("want tracked.txt and crlf.txt, got %+v", res.Matches)
	}
	if paths["untracked.txt"] {
		t.Error("untracked.txt matched an exclude and must be dropped")
	}
}

func TestFileAtRefReadsCommittedContent(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	got, err := FileAtRef(context.Background(), dir, "HEAD", "a.txt", 0)
	if err != nil {
		t.Fatal(err)
	}
	if !got.IsRepo || got.Missing || got.Binary || got.TooLarge {
		t.Fatalf("flags = %+v, want a plain text hit", got)
	}
	if got.Content != "one\ntwo\n" {
		t.Errorf("content = %q, want the committed text not the dirty worktree text", got.Content)
	}
}

// The regression this test exists for: paths from every other reader in this package are
// cwd-relative (--relative), and "<ref>:<path>" resolves from the repo root, so a bare path
// silently misses whenever the surface is scoped to a subdirectory.
func TestFileAtRefSubdir(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	git(t, dir, "init", "-b", "main")
	writeAt(t, dir, "sub/c.txt", "deep\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "init")

	got, err := FileAtRef(context.Background(), filepath.Join(dir, "sub"), "HEAD", "c.txt", 0)
	if err != nil {
		t.Fatal(err)
	}
	if got.Content != "deep\n" {
		t.Errorf("content = %q, want %q", got.Content, "deep\n")
	}
}

// A file added since the ref is an answer, not a failure: the diff renders it as wholly added.
func TestFileAtRefMissingIsNotAnError(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t) // b.txt exists on disk, was never committed
	got, err := FileAtRef(context.Background(), dir, "HEAD", "b.txt", 0)
	if err != nil {
		t.Fatal(err)
	}
	if !got.Missing || got.Content != "" {
		t.Errorf("got %+v, want Missing with no content", got)
	}
	if got.Root == "" {
		t.Errorf("Root is empty, want it set for a Missing answer in a repo")
	}
}

func TestFileAtRefReportsRootAndPrefix(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	git(t, dir, "init", "-b", "main")
	writeAt(t, dir, "sub/c.txt", "deep\n")
	writeAt(t, dir, "top.txt", "top\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "init")

	fromSub, err := FileAtRef(context.Background(), filepath.Join(dir, "sub"), "HEAD", "c.txt", 0)
	if err != nil {
		t.Fatal(err)
	}
	if !sameDir(t, fromSub.Root, dir) {
		t.Errorf("Root = %q, want the repo dir %q", fromSub.Root, dir)
	}
	if fromSub.Prefix != "sub/" {
		t.Errorf("Prefix = %q, want %q", fromSub.Prefix, "sub/")
	}

	fromRoot, err := FileAtRef(context.Background(), dir, "HEAD", "top.txt", 0)
	if err != nil {
		t.Fatal(err)
	}
	if !sameDir(t, fromRoot.Root, dir) {
		t.Errorf("Root = %q, want the repo dir %q", fromRoot.Root, dir)
	}
	if fromRoot.Prefix != "" {
		t.Errorf("Prefix = %q, want empty at the repo root", fromRoot.Prefix)
	}
}

func TestFileAtRefPathWithASpace(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	git(t, dir, "init", "-b", "main")
	writeAt(t, dir, "has space.txt", "spaced\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "init")

	got, err := FileAtRef(context.Background(), dir, "HEAD", "has space.txt", 0)
	if err != nil {
		t.Fatal(err)
	}
	if got.Content != "spaced\n" {
		t.Errorf("content = %q, want %q", got.Content, "spaced\n")
	}
}

func TestFileAtRefBinary(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	git(t, dir, "init", "-b", "main")
	if err := os.WriteFile(filepath.Join(dir, "bin.dat"), []byte{0x00, 0xff, 0xfe, 0x01}, 0o644); err != nil {
		t.Fatal(err)
	}
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "init")

	got, err := FileAtRef(context.Background(), dir, "HEAD", "bin.dat", 0)
	if err != nil {
		t.Fatal(err)
	}
	if !got.Binary || got.Content != "" {
		t.Errorf("got %+v, want Binary with no content", got)
	}
}

func TestFileAtRefTooLargeSkipsTheRead(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	got, err := FileAtRef(context.Background(), dir, "HEAD", "a.txt", 4) // "one\ntwo\n" is 8 bytes
	if err != nil {
		t.Fatal(err)
	}
	if !got.TooLarge || got.Content != "" {
		t.Errorf("got %+v, want TooLarge with no content", got)
	}
	if got.Size != 8 {
		t.Errorf("Size = %d, want 8", got.Size)
	}
}

// Fetching from a real remote is not hermetic, so what is tested is the failure shape: a fetch that
// cannot run must come back as data carrying git's own words, not as an RPC error.
func TestFetchFailureCarriesStderr(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "second")

	got, err := Fetch(context.Background(), dir, "nosuchremote")
	if err != nil {
		t.Fatalf("a git failure belongs in the result, not the error: %v", err)
	}
	if got.Failure == nil {
		t.Fatal("want a Failure describing the fetch that did not run")
	}
	if !strings.HasPrefix(got.Failure.Stderr, "fatal:") {
		t.Errorf("stderr = %q, want git's stderr verbatim, not the Go error wrapping it", got.Failure.Stderr)
	}
	if got.Failure.ExitCode != 128 {
		t.Errorf("exitcode = %d, want git's 128", got.Failure.ExitCode)
	}
	if !strings.Contains(got.Failure.Command, "fetch") {
		t.Errorf("command = %q, want the fetch invocation", got.Failure.Command)
	}
}

// A remote name is user-supplied text reaching an exec argv. git has no "--" terminator for fetch,
// so a name beginning with a dash would be read as an option instead of a remote; it is refused as a
// failure rather than handed to git to interpret.
func TestFetchRefusesAnOptionShapedRemote(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t)
	got, err := Fetch(context.Background(), dir, "--upload-pack=whatever")
	if err != nil {
		t.Fatal(err)
	}
	if got.Failure == nil {
		t.Fatal("want a Failure: an option-shaped remote must not reach git")
	}
	if got.FetchedAt != 0 {
		t.Error("nothing was fetched, so the freshness clock must not advance")
	}
}

// The two forms only diverge when both sides have commits of their own: three-dot hides base's, two-
// dot shows them inverted. Anything less than a genuine divergence tests nothing.
func TestCompareChangesTipsIncludesBaseSideChanges(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	git(t, dir, "init", "-b", "main")
	writeFile(t, dir, "a.txt", "one\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "init")

	git(t, dir, "checkout", "-b", "feature")
	writeFile(t, dir, "feat.txt", "f\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "feature work")

	git(t, dir, "checkout", "main")
	writeFile(t, dir, "onmain.txt", "m\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-m", "main moved on")

	mergeBase, err := CompareChanges(context.Background(), dir, "main", "feature", false)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(mergeBase.StatusZ, "onmain.txt") {
		t.Error("three-dot must not include the base side's own commits")
	}
	if !strings.Contains(mergeBase.StatusZ, "feat.txt") {
		t.Error("three-dot must include what head introduced")
	}

	tips, err := CompareChanges(context.Background(), dir, "main", "feature", true)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(tips.StatusZ, "onmain.txt") {
		t.Error("two-dot must include the base side's changes — that is the whole point of it")
	}
	if !strings.Contains(tips.StatusZ, "feat.txt") {
		t.Error("two-dot must still include head's changes")
	}
}

// Roughly 2.8MB of plausible text — the shape of a regenerated lockfile, which is the case the diff
// cap exists for. Built once for the whole run rather than per test; three of the four tests below
// write it.
var hugeBody = strings.Repeat(strings.Repeat("x", 45)+"\n", 60000)

func TestFileInWorktree(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dir := repoWithChange(t) // a.txt is edited on disk, never committed
	t.Run("text", func(t *testing.T) {
		got, err := FileInWorktree(ctx, dir, "a.txt", 0)
		if err != nil {
			t.Fatal(err)
		}
		if !got.IsRepo || got.Content != "one\ntwo\nthree\n" || got.Size != 14 {
			t.Errorf("got %+v, want the on-disk text", got)
		}
		if got.Root == "" {
			t.Error("Root is empty, want it set in a repo")
		}
	})
	t.Run("absent", func(t *testing.T) {
		got, err := FileInWorktree(ctx, dir, "nope.txt", 0)
		if err != nil {
			t.Fatal(err)
		}
		if !got.IsRepo || !got.Missing || got.Content != "" {
			t.Errorf("got %+v, want Missing", got)
		}
	})
	t.Run("too large", func(t *testing.T) {
		got, err := FileInWorktree(ctx, dir, "a.txt", 4)
		if err != nil {
			t.Fatal(err)
		}
		if !got.TooLarge || got.Content != "" || got.Size != 14 {
			t.Errorf("got %+v, want TooLarge with Size 14 and no content", got)
		}
	})
	t.Run("nul byte", func(t *testing.T) {
		writeFile(t, dir, "nul.dat", "ab\x00cd")
		got, err := FileInWorktree(ctx, dir, "nul.dat", 0)
		if err != nil {
			t.Fatal(err)
		}
		if !got.Binary || got.Content != "" {
			t.Errorf("got %+v, want Binary", got)
		}
	})
	t.Run("invalid utf8", func(t *testing.T) {
		writeFile(t, dir, "bad.dat", "\xff\xfe")
		got, err := FileInWorktree(ctx, dir, "bad.dat", 0)
		if err != nil {
			t.Fatal(err)
		}
		if !got.Binary || got.Content != "" {
			t.Errorf("got %+v, want Binary", got)
		}
	})
	t.Run("subdirectory", func(t *testing.T) {
		writeAt(t, dir, "sub/c.txt", "deep\n")
		got, err := FileInWorktree(ctx, filepath.Join(dir, "sub"), "c.txt", 0)
		if err != nil {
			t.Fatal(err)
		}
		if got.Content != "deep\n" || got.Prefix != "sub/" {
			t.Errorf("got %+v, want deep content and Prefix sub/", got)
		}
	})
	t.Run("no commits", func(t *testing.T) {
		unborn := initRepo(t)
		writeFile(t, unborn, "x.txt", "fresh\n")
		got, err := FileInWorktree(ctx, unborn, "x.txt", 0)
		if err != nil {
			t.Fatal(err)
		}
		if !got.IsRepo || got.Content != "fresh\n" {
			t.Errorf("got %+v, want the file read in a repo with no commits", got)
		}
	})
	t.Run("not a repo", func(t *testing.T) {
		got, err := FileInWorktree(ctx, t.TempDir(), "a.txt", 0)
		if err != nil {
			t.Fatal(err)
		}
		if got.IsRepo {
			t.Error("IsRepo = true, want false")
		}
	})
}

func TestGetChangesTo(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	gitRun(t, dir, "init", "-q", "-b", "main")
	writeFile(t, dir, "a.txt", "one\n")
	gitRun(t, dir, "add", ".")
	gitRun(t, dir, "commit", "-q", "-m", "base")
	base := gitRun(t, dir, "rev-parse", "HEAD")
	writeFile(t, dir, "b.txt", "two\n")
	gitRun(t, dir, "add", ".")
	gitRun(t, dir, "commit", "-q", "-m", "end")
	end := gitRun(t, dir, "rev-parse", "HEAD")
	// the checkout moves on after end: neither this commit, an uncommitted edit nor an untracked file belongs to base..end
	writeFile(t, dir, "c.txt", "three\n")
	gitRun(t, dir, "add", ".")
	gitRun(t, dir, "commit", "-q", "-m", "later")
	head := gitRun(t, dir, "rev-parse", "HEAD")
	writeFile(t, dir, "a.txt", "edited\n")
	writeFile(t, dir, "untracked.txt", "u\n")

	ch, err := GetChangesTo(context.Background(), dir, base, end)
	if err != nil {
		t.Fatal(err)
	}
	if !ch.IsRepo || !strings.Contains(ch.StatusZ, "b.txt") {
		t.Fatalf("StatusZ = %q, want only b.txt", ch.StatusZ)
	}
	for _, leak := range []string{"a.txt", "c.txt", "untracked.txt"} {
		if strings.Contains(ch.StatusZ, leak) || strings.Contains(ch.Numstat, leak) {
			t.Errorf("%s leaked into base..end: %q / %q", leak, ch.StatusZ, ch.Numstat)
		}
	}
	if ch.Branch != "main" || ch.Head != head {
		t.Errorf("Branch/Head = %q/%q, want main/%s", ch.Branch, ch.Head, head)
	}
}

func TestHasRemote(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dir := repoWithChange(t)
	if got, err := HasRemote(ctx, dir); err != nil || got {
		t.Fatalf("HasRemote with no remote = %v, %v; want false, nil", got, err)
	}
	bare := t.TempDir()
	gitRun(t, bare, "init", "-q", "--bare")
	gitRun(t, dir, "remote", "add", "origin", bare)
	if got, err := HasRemote(ctx, dir); err != nil || !got {
		t.Fatalf("HasRemote with origin = %v, %v; want true, nil", got, err)
	}
}

func TestHistoryLogExcludesStash(t *testing.T) {
	t.Parallel()
	dir := repoWithChange(t) // a.txt is dirty
	gitRun(t, dir, "stash", "push", "-m", "wip")
	stash := gitRun(t, dir, "rev-parse", "refs/stash")
	h, err := HistoryLog(context.Background(), dir, HistoryOpts{})
	if err != nil {
		t.Fatal(err)
	}
	if len(h.Commits) != 1 {
		t.Fatalf("got %d commits, want only the init commit", len(h.Commits))
	}
	for _, c := range h.Commits {
		if c.Hash == stash {
			t.Error("the stash's WIP commit is in the history")
		}
		for _, r := range c.Refs {
			if strings.Contains(r, "refs/stash") {
				t.Errorf("commit %s carries %q", c.Hash, r)
			}
		}
	}
}

func TestHistoryLogUnbornHead(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	gitAuthored(t, dir, "init", "--initial-branch=main")
	h, err := HistoryLog(context.Background(), dir, HistoryOpts{Ref: "HEAD"})
	if err != nil {
		t.Fatal(err)
	}
	if want := (&History{IsRepo: true}); !reflect.DeepEqual(h, want) {
		t.Errorf("HistoryLog = %+v, want %+v", h, want)
	}
}

// GetChanges reads branch, HEAD and cwd's prefix in one rev-parse; every shape of checkout must still
// report what asking one at a time did, the unborn HEAD (where that one call fails) included.
func TestGetChangesRepoFacts(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	headOf := func(t *testing.T, dir string) string {
		out, err := run(ctx, dir, "rev-parse", "HEAD")
		if err != nil {
			t.Fatal(err)
		}
		return strings.TrimSpace(out)
	}
	t.Run("root", func(t *testing.T) {
		dir := repoWithChange(t)
		ch, err := GetChanges(ctx, dir, "")
		if err != nil {
			t.Fatal(err)
		}
		if !ch.IsRepo || ch.Branch != "main" || ch.Head != headOf(t, dir) {
			t.Fatalf("got repo %v branch %q head %q", ch.IsRepo, ch.Branch, ch.Head)
		}
	})
	t.Run("subdirectory", func(t *testing.T) {
		root := subdirRepoWithChange(t)
		ch, err := GetChanges(ctx, filepath.Join(root, "services", "foo"), "")
		if err != nil {
			t.Fatal(err)
		}
		if ch.Head != headOf(t, root) || strings.Contains(ch.StatusZ, "services/foo/") {
			t.Fatalf("head %q, statusz %q: want HEAD and cwd-relative paths", ch.Head, ch.StatusZ)
		}
	})
	t.Run("detached", func(t *testing.T) {
		dir := repoWithChange(t)
		git(t, dir, "checkout", "-q", "--detach")
		ch, err := GetChanges(ctx, dir, "")
		if err != nil {
			t.Fatal(err)
		}
		if ch.Branch != "HEAD" || ch.Head != headOf(t, dir) {
			t.Fatalf("branch %q head %q, want HEAD and the sha", ch.Branch, ch.Head)
		}
	})
	t.Run("unborn", func(t *testing.T) {
		dir := initRepo(t)
		writeFile(t, dir, "a.txt", "one\n")
		ch, err := GetChanges(ctx, dir, "")
		if err != nil {
			t.Fatal(err)
		}
		if !ch.IsRepo || ch.Branch != "HEAD" || ch.Head != "" || !strings.Contains(ch.StatusZ, "a.txt") {
			t.Fatalf("got repo %v branch %q head %q statusz %q", ch.IsRepo, ch.Branch, ch.Head, ch.StatusZ)
		}
	})
	t.Run("not a repo", func(t *testing.T) {
		ch, err := GetChanges(ctx, t.TempDir(), "")
		if err != nil || ch.IsRepo {
			t.Fatalf("got %+v, %v; want IsRepo false", ch, err)
		}
	})
}
