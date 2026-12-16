// pkg/gitinfo/remote_test.go
package gitinfo

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

// fakeGitHangEnv makes the test binary act as a git that hangs on the argument it names and otherwise
// answers as a repo on branch main with an origin remote, so a test can time out one chosen git call.
const fakeGitHangEnv = "GITINFO_FAKE_GIT_HANG"

// fakeGitMarkerEnv names the file the fake creates when it reaches the argument it hangs on.
const fakeGitMarkerEnv = "GITINFO_FAKE_GIT_MARKER"

// fakeGit is the copy of the test binary useHangingGit puts on PATH, made once per process: a fresh exe's
// first start is slow on Windows (it is scanned), and that must not be repeated in each test.
var fakeGit struct {
	once sync.Once
	dir  string
	err  error
}

// testGitTimeout replaces gitTimeout for this package's tests. Each budgeted call is 2-6 git process starts,
// about 0.2s apiece here when idle, and the package's parallel tests start them beside other test processes:
// under that load one call outran 10s. These tests check what git answers, not the budget (the hang tests end
// their own context), and a hung git still fails well inside go test's own timeout.
const testGitTimeout = time.Minute

var testScratchRoot string

func TestMain(m *testing.M) {
	if hang := os.Getenv(fakeGitHangEnv); hang != "" {
		runFakeGit(hang, os.Args[1:])
	}
	// each commit a fixture makes otherwise starts one more git process, "git maintenance run --auto"
	n, _ := strconv.Atoi(os.Getenv("GIT_CONFIG_COUNT"))
	os.Setenv(fmt.Sprintf("GIT_CONFIG_KEY_%d", n), "maintenance.auto")
	os.Setenv(fmt.Sprintf("GIT_CONFIG_VALUE_%d", n), "false")
	os.Setenv("GIT_CONFIG_COUNT", strconv.Itoa(n+1))
	gitTimeout = testGitTimeout
	scratch, err := os.MkdirTemp("", "gitinfo-scratch-")
	if err != nil {
		panic(err)
	}
	// every worktree a test creates goes here, never under the real cache dir
	testScratchRoot = scratch
	wavebase.UseScratchRootForTest(scratch)
	code := m.Run()
	for _, dir := range []string{fakeGit.dir, repoTemplates.root, testScratchRoot} {
		if dir == "" {
			continue
		}
		if err := os.RemoveAll(dir); err != nil {
			fmt.Fprintf(os.Stderr, "remove %s: %v\n", dir, err)
		}
	}
	os.Exit(code)
}

func runFakeGit(hang string, args []string) {
	if slices.Contains(args, hang) {
		if err := os.WriteFile(os.Getenv(fakeGitMarkerEnv), nil, 0o644); err != nil {
			fmt.Fprintf(os.Stderr, "fake git marker: %v\n", err)
			os.Exit(1)
		}
		time.Sleep(time.Minute)
	}
	switch {
	case slices.Contains(args, "--is-inside-work-tree"):
		fmt.Println("true")
	case slices.Contains(args, "remote"):
		fmt.Println("origin")
	case slices.Contains(args, "symbolic-ref"):
		fmt.Println("main")
	}
	os.Exit(0)
}

// cutShortAtHang runs call with the fake above as git and ends call's context once the fake reaches hang, so
// the git call cut short is that one however slowly the machine starts processes.
func cutShortAtHang(t *testing.T, hang string, call func(ctx context.Context)) {
	t.Helper()
	marker := filepath.Join(t.TempDir(), "hanging")
	useHangingGit(t, hang, marker)
	limited, stop := context.WithTimeout(context.Background(), hangReachLimit)
	defer stop()
	// ended as the call's own deadline would end it, so the error reads as that timeout
	ctx, cancel := context.WithCancelCause(limited)
	defer cancel(nil)
	go func() {
		for ctx.Err() == nil {
			if _, err := os.Stat(marker); err == nil {
				cancel(context.DeadlineExceeded)
				return
			}
			time.Sleep(hangPollInterval)
		}
	}()
	start := time.Now()
	call(ctx)
	if _, err := os.Stat(marker); err != nil {
		t.Fatalf("the fake git never reached %q, the call it hangs on, in %s: %v", hang, time.Since(start), err)
	}
}

// useHangingGit puts a copy of the test binary first on PATH as git, run as the fake above.
func useHangingGit(t *testing.T, hang, marker string) {
	t.Helper()
	fakeGit.once.Do(func() { fakeGit.dir, fakeGit.err = makeFakeGit() })
	if fakeGit.err != nil {
		t.Fatal(fakeGit.err)
	}
	t.Setenv("PATH", fakeGit.dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv(fakeGitHangEnv, hang)
	t.Setenv(fakeGitMarkerEnv, marker)
}

// makeFakeGit copies the test binary into a new directory as git and starts it once, so the copy's
// slow first start does not count against a test's hangReachLimit.
func makeFakeGit() (string, error) {
	self, err := os.Executable()
	if err != nil {
		return "", err
	}
	dir, err := os.MkdirTemp("", "gitinfo-fakegit-")
	if err != nil {
		return "", err
	}
	name := "git"
	if runtime.GOOS == "windows" {
		name = "git.exe"
	}
	path := filepath.Join(dir, name)
	if err := copyExecutable(self, path); err != nil {
		return dir, err
	}
	warm := exec.Command(path, "--version")
	warm.Env = append(os.Environ(), fakeGitHangEnv+"=none")
	if out, err := warm.CombinedOutput(); err != nil {
		return dir, fmt.Errorf("first start of the fake git: %v\n%s", err, out)
	}
	return dir, nil
}

func copyExecutable(from, to string) error {
	src, err := os.Open(from)
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := os.OpenFile(to, os.O_CREATE|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(dst, src); err != nil {
		dst.Close()
		return err
	}
	return dst.Close()
}

// hangReachLimit only bounds a fake that never reaches its hang; a passing test ends when the marker appears
const hangReachLimit = time.Minute

const hangPollInterval = 10 * time.Millisecond

// cloneOfBare makes a bare remote holding one commit on main and a clone of it whose main tracks
// origin/main. It returns the bare remote's and the clone's directories.
func cloneOfBare(t *testing.T) (string, string) {
	t.Helper()
	seed := t.TempDir()
	gitRun(t, seed, "init", "-q", "-b", "main")
	gitRun(t, seed, "commit", "-q", "--allow-empty", "-m", "base")
	bare := filepath.Join(t.TempDir(), "remote.git")
	gitRun(t, seed, "clone", "-q", "--bare", seed, bare)
	clone := filepath.Join(t.TempDir(), "clone")
	gitRun(t, seed, "clone", "-q", bare, clone)
	return bare, clone
}

// pushFromOther lands one commit on the remote's main from a second clone, so the first clone lacks it.
func pushFromOther(t *testing.T, bare string) {
	t.Helper()
	other := filepath.Join(t.TempDir(), "other")
	gitRun(t, bare, "clone", "-q", bare, other)
	gitRun(t, other, "commit", "-q", "--allow-empty", "-m", "theirs")
	gitRun(t, other, "push", "-q", "origin", "main")
}

func TestPushWithUpstreamMovesRemoteBranch(t *testing.T) {
	t.Parallel()
	bare, clone := cloneOfBare(t)
	gitRun(t, clone, "commit", "-q", "--allow-empty", "-m", "mine")
	tip := gitRun(t, clone, "rev-parse", "HEAD")

	got, err := Push(context.Background(), clone)
	if err != nil {
		t.Fatal(err)
	}
	if got.Failure != nil || !got.IsRepo || got.PushedAt == 0 {
		t.Fatalf("push = %+v (failure %+v), want success", got, got.Failure)
	}
	if remoteTip := gitRun(t, bare, "rev-parse", "main"); remoteTip != tip {
		t.Fatalf("remote main = %s, want local tip %s", remoteTip, tip)
	}
}

func TestPushPublishesBranchWithoutUpstream(t *testing.T) {
	t.Parallel()
	bare, clone := cloneOfBare(t)
	gitRun(t, clone, "switch", "-q", "-c", "feat/x")
	gitRun(t, clone, "commit", "-q", "--allow-empty", "-m", "mine")
	tip := gitRun(t, clone, "rev-parse", "HEAD")

	got, err := Push(context.Background(), clone)
	if err != nil {
		t.Fatal(err)
	}
	if got.Failure != nil || got.PushedAt == 0 {
		t.Fatalf("publish = %+v (failure %+v), want success", got, got.Failure)
	}
	if remoteTip := gitRun(t, bare, "rev-parse", "feat/x"); remoteTip != tip {
		t.Fatalf("remote feat/x = %s, want %s", remoteTip, tip)
	}
	if up := gitRun(t, clone, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"); up != "origin/feat/x" {
		t.Fatalf("upstream = %q, want origin/feat/x", up)
	}
}

func TestPushNonFastForwardIsRejectedNotForced(t *testing.T) {
	t.Parallel()
	bare, clone := cloneOfBare(t)
	pushFromOther(t, bare)
	theirs := gitRun(t, bare, "rev-parse", "main")
	gitRun(t, clone, "commit", "-q", "--allow-empty", "-m", "mine")

	got, err := Push(context.Background(), clone)
	if err != nil {
		t.Fatal(err)
	}
	if got.Failure == nil || !strings.Contains(got.Failure.Stderr, "[rejected]") {
		t.Fatalf("push = %+v (failure %+v), want a [rejected] failure", got, got.Failure)
	}
	if got.PushedAt != 0 {
		t.Fatalf("PushedAt = %d on failure, want 0", got.PushedAt)
	}
	if remoteTip := gitRun(t, bare, "rev-parse", "main"); remoteTip != theirs {
		t.Fatalf("remote main moved to %s, want it left at %s", remoteTip, theirs)
	}
}

func TestPushDetachedHeadFailsWithoutPushing(t *testing.T) {
	t.Parallel()
	bare, clone := cloneOfBare(t)
	before := gitRun(t, bare, "rev-parse", "main")
	gitRun(t, clone, "commit", "-q", "--allow-empty", "-m", "mine")
	gitRun(t, clone, "checkout", "-q", "--detach")

	got, err := Push(context.Background(), clone)
	if err != nil {
		t.Fatal(err)
	}
	if got.Failure == nil || !strings.Contains(got.Failure.Stderr, "detached") || got.PushedAt != 0 {
		t.Fatalf("push = %+v (failure %+v), want a detached-HEAD failure", got, got.Failure)
	}
	if after := gitRun(t, bare, "rev-parse", "main"); after != before {
		t.Fatalf("remote main moved from %s to %s", before, after)
	}
}

// a git killed at its deadline exits 1 on Windows, the same code as "no such ref", so a timeout must
// not read as a detached HEAD or a branch to publish (the repository check is TestReadsTimedOutRepoCheckIsAnError)
func TestPushTimedOutGitIsAnError(t *testing.T) {
	for _, hang := range []string{"symbolic-ref", "@{u}"} {
		t.Run(hang, func(t *testing.T) {
			var got *PushResult
			var err error
			cutShortAtHang(t, hang, func(ctx context.Context) { got, err = Push(ctx, t.TempDir()) })
			if err == nil {
				t.Fatalf("push = %+v (failure %+v), want an error", got, got.Failure)
			}
		})
	}
}

func TestRemoteStatusTimedOutGitIsAnError(t *testing.T) {
	var got *RemoteFacts
	var err error
	cutShortAtHang(t, "@{u}", func(ctx context.Context) { got, err = RemoteStatus(ctx, t.TempDir()) })
	if err == nil {
		t.Fatalf("status = %+v, want an error", got)
	}
}

func TestRemoteStatusAheadBehind(t *testing.T) {
	t.Parallel()
	bare, clone := cloneOfBare(t)
	gitRun(t, clone, "commit", "-q", "--allow-empty", "-m", "one")
	gitRun(t, clone, "commit", "-q", "--allow-empty", "-m", "two")
	ctx := context.Background()

	got, err := RemoteStatus(ctx, clone)
	if err != nil {
		t.Fatal(err)
	}
	want := RemoteFacts{HasRemote: true, Upstream: "origin/main", Ahead: 2, Behind: 0}
	if *got != want {
		t.Fatalf("status = %+v, want %+v", *got, want)
	}

	pushFromOther(t, bare)
	gitRun(t, clone, "fetch", "-q", "origin")
	got, err = RemoteStatus(ctx, clone)
	if err != nil {
		t.Fatal(err)
	}
	want.Behind = 1
	if *got != want {
		t.Fatalf("status after fetch = %+v, want %+v", *got, want)
	}
}

func TestRemoteStatusNoUpstream(t *testing.T) {
	t.Parallel()
	_, clone := cloneOfBare(t)
	gitRun(t, clone, "switch", "-q", "-c", "feat/x")
	got, err := RemoteStatus(context.Background(), clone)
	if err != nil {
		t.Fatal(err)
	}
	if want := (RemoteFacts{HasRemote: true}); *got != want {
		t.Fatalf("status = %+v, want %+v", *got, want)
	}
}

func TestRemoteStatusNoRemote(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	gitRun(t, dir, "init", "-q", "-b", "main")
	gitRun(t, dir, "commit", "-q", "--allow-empty", "-m", "base")
	got, err := RemoteStatus(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if *got != (RemoteFacts{}) {
		t.Fatalf("status = %+v, want no remote and no upstream", *got)
	}
}

// the env is the only thing between a network git command and a credential prompt that blocks a
// headless wavesrv until its timeout
func TestNetworkCommandsNeverPrompt(t *testing.T) {
	t.Parallel()
	cmd := networkCmd(context.Background(), t.TempDir(), "push")
	for _, v := range []string{"GIT_TERMINAL_PROMPT=0", "GCM_INTERACTIVE=never"} {
		if !slices.Contains(cmd.Env, v) {
			t.Fatalf("network git env lacks %s", v)
		}
	}
}
