// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package gitexe

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/shirou/gopsutil/v4/process"
)

func windowsOnly(t *testing.T) {
	t.Helper()
	if runtime.GOOS != "windows" {
		t.Skip("Git for Windows' launchers exist only on Windows")
	}
}

// layout creates empty files under a temp root and returns the root.
func layout(t *testing.T, files ...string) string {
	t.Helper()
	root := t.TempDir()
	for _, f := range files {
		path := filepath.Join(root, filepath.FromSlash(f))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return root
}

// setPath puts root's dirs on PATH and nothing else.
func setPath(t *testing.T, root string, dirs ...string) {
	t.Helper()
	var abs []string
	for _, d := range dirs {
		abs = append(abs, filepath.Join(root, filepath.FromSlash(d)))
	}
	t.Setenv("PATH", strings.Join(abs, string(os.PathListSeparator)))
}

// checkStarts fails unless Command starts want (slash-separated, below root), or plain git when want is "".
func checkStarts(t *testing.T, root, want string) {
	t.Helper()
	cmd := Command(context.Background(), "status")
	if want == "" {
		if cmd.Args[0] != "git" || cmd.Env != nil {
			t.Errorf("Command starts %q with env %v, want plain git with the inherited env", cmd.Args[0], cmd.Env)
		}
		return
	}
	if abs := filepath.Join(root, filepath.FromSlash(want)); !strings.EqualFold(cmd.Path, abs) {
		t.Errorf("Command starts %q, want %q", cmd.Path, abs)
	}
}

func TestCommandResolvesGit(t *testing.T) {
	windowsOnly(t)
	const realGit = "Git/mingw64/bin/git.exe"
	install := []string{"Git/bin/git.exe", "Git/cmd/git.exe", realGit}
	tests := []struct {
		name  string
		files []string
		path  []string
		want  string
	}{
		{"bin launcher", install, []string{"Git/bin"}, realGit},
		{"cmd launcher", install, []string{"other", "Git/cmd"}, realGit},
		{"launcher directory in another case", install, []string{"git/CMD"}, realGit},
		{"real git first on PATH", install, []string{"Git/mingw64/bin", "Git/cmd"}, ""},
		{"no real git behind the launcher", install[:2], []string{"Git/cmd"}, ""},
		{"another git before the launcher", append([]string{"shims/git.exe"}, install...), []string{"shims", "Git/cmd"}, ""},
		{"a script before the launcher", append([]string{"Git/bin/git.cmd"}, install[1:]...), []string{"Git/bin", "Git/cmd"}, ""},
		{"no git", nil, []string{"other"}, ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			root := layout(t, tc.files...)
			setPath(t, root, tc.path...)
			checkStarts(t, root, tc.want)
		})
	}
}

func TestCommandFollowsPathChange(t *testing.T) {
	windowsOnly(t)
	root := layout(t, "Git/cmd/git.exe", "Git/mingw64/bin/git.exe", "fake/git.exe")
	setPath(t, root, "Git/cmd")
	checkStarts(t, root, "Git/mingw64/bin/git.exe")
	setPath(t, root, "fake", "Git/cmd")
	checkStarts(t, root, "")
	setPath(t, root, "Git/cmd")
	checkStarts(t, root, "Git/mingw64/bin/git.exe")
}

// launcherOnly leaves one launcher directory of the installed Git for Windows and Windows' own directories on
// PATH, and returns the launcher. It skips where Git for Windows is not installed.
func launcherOnly(t *testing.T, dir string) string {
	t.Helper()
	windowsOnly(t)
	found, err := exec.LookPath("git")
	if err != nil {
		t.Skip("git is not installed")
	}
	for root := filepath.Dir(found); root != filepath.Dir(root); root = filepath.Dir(root) {
		launcher := filepath.Join(root, dir, "git.exe")
		_, launcherErr := os.Stat(launcher)
		_, realErr := os.Stat(filepath.Join(root, "mingw64", "bin", "git.exe"))
		if launcherErr == nil && realErr == nil {
			win := os.Getenv("SystemRoot")
			t.Setenv("PATH", strings.Join([]string{filepath.Dir(launcher), filepath.Join(win, "system32"), win}, ";"))
			return launcher
		}
	}
	t.Skipf("%s is not in a Git for Windows install", found)
	return ""
}

// unsetenv is t.Setenv for a variable that must be absent, as it is in an app started from the desktop.
func unsetenv(t *testing.T, name string) {
	t.Helper()
	t.Setenv(name, "")
	if err := os.Unsetenv(name); err != nil {
		t.Fatal(err)
	}
}

// A process git starts must see the environment it sees under the launcher, whatever wavesrv was started from.
func TestCommandEnvironmentMatchesLauncher(t *testing.T) {
	tests := []struct {
		name          string
		dir           string
		msystem, home string
	}{
		{"desktop", "bin", "", ""},
		{"desktop, cmd", "cmd", "", ""},
		{"own home", "cmd", "", `C:\no such home`},
		{"under an MSYS shell", "cmd", "MINGW64", ""},
		{"under another MSYS shell", "bin", "UCRT64", ""},
	}
	args := []string{"-c", "alias.arcenv=!env", "arcenv"}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			launcher := launcherOnly(t, tc.dir)
			for name, value := range map[string]string{"MSYSTEM": tc.msystem, "HOME": tc.home} {
				if value == "" {
					unsetenv(t, name)
				} else {
					t.Setenv(name, value)
				}
			}
			want := envSeen(t, exec.Command(launcher, args...))
			got := envSeen(t, Command(context.Background(), args...))
			for name := range want {
				if _, ok := got[name]; !ok {
					t.Errorf("%s is missing", name)
				}
			}
			for name, value := range got {
				if value == want[name] {
					continue
				}
				// names only for the rest: the environment holds secrets, and a failure's text ends up in logs
				if slices.Contains([]string{"PATH", "MSYSTEM", "HOME", "PLINK_PROTOCOL"}, name) {
					t.Errorf("%s is %q, through the launcher %q", name, value, want[name])
				} else {
					t.Errorf("%s differs from what the launcher gives", name)
				}
			}
		})
	}
}

// envSeen runs cmd, which prints its environment, and returns it by name.
func envSeen(t *testing.T, cmd *exec.Cmd) map[string]string {
	t.Helper()
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("%s: %v", cmd.Path, err)
	}
	seen := map[string]string{}
	for line := range strings.SplitSeq(string(out), "\n") {
		if name, value, ok := strings.Cut(line, "="); ok {
			seen[name] = value
		}
	}
	if seen["PATH"] == "" {
		t.Fatalf("%s printed no environment", cmd.Path)
	}
	return seen
}

func TestCommandReportsWhatTheLauncherDoes(t *testing.T) {
	launcher := launcherOnly(t, "cmd")
	for _, args := range [][]string{
		{"--exec-path"},
		{"config", "user.name"},
		{"config", "credential.helper"},
		{"config", "core.autocrlf"},
	} {
		// an unset key exits 1 with no output: the same answer on both sides is what counts
		want, wantErr := exec.Command(launcher, args...).CombinedOutput()
		got, gotErr := Command(context.Background(), args...).CombinedOutput()
		if string(got) != string(want) || (gotErr == nil) != (wantErr == nil) {
			t.Errorf("git %v: %q (%v), through the launcher %q (%v)", args, got, gotErr, want, wantErr)
		}
	}
}

func TestCommitRunsShellHook(t *testing.T) {
	// bin holds an sh.exe beside its git.exe and cmd does not
	for _, dir := range []string{"bin", "cmd"} {
		t.Run(dir, func(t *testing.T) {
			launcherOnly(t, dir)
			unsetenv(t, "MSYSTEM")
			repo := t.TempDir()
			git := func(args ...string) {
				t.Helper()
				args = append([]string{"-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "maintenance.auto=false"}, args...)
				if out, err := Command(context.Background(), args...).CombinedOutput(); err != nil {
					t.Fatalf("git %v: %v\n%s", args, err, out)
				}
			}
			git("init", "-q")
			git("config", "core.hooksPath", ".git/hooks")
			hook := "#!/bin/sh\necho needle | grep -o needle > hook-ran\n"
			hooks := filepath.Join(repo, ".git", "hooks")
			if err := os.MkdirAll(hooks, 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(hooks, "pre-commit"), []byte(hook), 0o755); err != nil {
				t.Fatal(err)
			}
			git("commit", "-q", "--allow-empty", "-m", "c")
			got, err := os.ReadFile(filepath.Join(repo, "hook-ran"))
			if err != nil || string(got) != "needle\n" {
				t.Errorf("the hook wrote %q (%v), want %q", got, err, "needle\n")
			}
		})
	}
}

func TestCancelEndsGit(t *testing.T) {
	launcherOnly(t, "bin")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	// with its stdin open, hash-object waits for paths until it is killed
	cmd := Command(ctx, "hash-object", "--stdin-paths")
	in, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	// a launcher's child appears within this; the real git has none
	time.Sleep(500 * time.Millisecond)
	proc, err := process.NewProcess(int32(cmd.Process.Pid))
	if err != nil {
		t.Fatalf("git did not stay running: %v", err)
	}
	children, err := proc.Children()
	if err != nil && err != process.ErrorNoChildren {
		t.Fatal(err)
	}
	for _, c := range children {
		if name, _ := c.Name(); strings.EqualFold(name, "git.exe") {
			t.Errorf("the started git runs another git, pid %d", c.Pid)
		}
	}
	cancel()
	if err := cmd.Wait(); err == nil {
		t.Error("git exited cleanly, want it killed by the cancel")
	}
	if running, _ := proc.IsRunning(); running {
		t.Error("git still runs after the cancel")
	}
}
