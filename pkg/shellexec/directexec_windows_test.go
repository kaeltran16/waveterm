//go:build windows

// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package shellexec

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/shirou/gopsutil/v4/process"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/util/shellutil"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"golang.org/x/sys/windows"
)

const (
	helperOutEnv  = "SHELLEXEC_TEST_OUT"
	helperExitEnv = "SHELLEXEC_TEST_EXIT"
	helperLastOut = "the last line the program printed"
	// longer than it takes the pty library's own wait to release the process
	lateWait = 250 * time.Millisecond
)

// helperReport is what a started program saw of its own start.
type helperReport struct {
	Args       []string
	Ppid       int
	Cwd        string
	Env        []string
	Rows, Cols int
	ChildPid   int
}

// TestMain runs the test binary as the program a test starts: its args are under test, so they cannot hold the
// flags that would pick a test out.
func TestMain(m *testing.M) {
	switch os.Getenv(helperEnv) {
	case "report":
		writeReport(0)
		for i := range 40 {
			fmt.Println("line", i)
		}
		fmt.Println(helperLastOut)
		code, _ := strconv.Atoi(os.Getenv(helperExitEnv))
		os.Exit(code)
	case "tree":
		child := exec.Command(os.Args[0])
		child.Env = append(os.Environ(), helperEnv+"=hold")
		if err := child.Start(); err != nil {
			panic(err)
		}
		writeReport(child.Process.Pid)
		time.Sleep(time.Minute)
		os.Exit(0)
	case "hold":
		time.Sleep(time.Minute)
		os.Exit(0)
	}
	dir, err := os.MkdirTemp("", "shellexec-test-*")
	if err != nil {
		panic(err)
	}
	wavebase.DataHome_VarCache = dir
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

func writeReport(childPid int) {
	r := helperReport{Args: os.Args[1:], Ppid: os.Getppid(), Env: os.Environ(), ChildPid: childPid}
	r.Cwd, _ = os.Getwd()
	var info windows.ConsoleScreenBufferInfo
	if err := windows.GetConsoleScreenBufferInfo(windows.Handle(os.Stdout.Fd()), &info); err == nil {
		r.Rows, r.Cols = int(info.Window.Bottom-info.Window.Top+1), int(info.Window.Right-info.Window.Left+1)
	}
	data, err := json.Marshal(r)
	if err != nil {
		panic(err)
	}
	// renamed into place, so a reader never sees half of it
	out := os.Getenv(helperOutEnv)
	if err := os.WriteFile(out+".part", data, 0o644); err != nil {
		panic(err)
	}
	if err := os.Rename(out+".part", out); err != nil {
		panic(err)
	}
}

func readReport(t *testing.T, path string) helperReport {
	t.Helper()
	var data []byte
	waitFor(t, "the program's report", func() bool {
		var err error
		data, err = os.ReadFile(path)
		return err == nil
	})
	var r helperReport
	if err := json.Unmarshal(data, &r); err != nil {
		t.Fatal(err)
	}
	return r
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(20 * time.Second); !ok(); time.Sleep(20 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("never saw %s", what)
		}
	}
}

// helperMode makes every process the test starts run as the helper, and returns where it reports.
func helperMode(t *testing.T, mode string, exitCode int) string {
	t.Helper()
	out := filepath.Join(t.TempDir(), "report.json")
	t.Setenv(helperEnv, mode)
	t.Setenv(helperOutEnv, out)
	t.Setenv(helperExitEnv, strconv.Itoa(exitCode))
	return out
}

func startProc(t *testing.T, cmdStr string, opts CommandOptsType) *ShellProc {
	t.Helper()
	if opts.SwapToken == nil {
		opts.SwapToken = &shellutil.TokenSwapEntry{Token: uuid.NewString(), Exp: time.Now().Add(time.Minute)}
	}
	sp, err := StartLocalShellProc(context.Background(), waveobj.TermSize{Rows: 33, Cols: 101}, cmdStr, opts, "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		sp.Cmd.KillGraceful(0)
		sp.Cmd.Wait()
	})
	return sp
}

// readAll is everything the terminal showed until its process ended.
func readAll(t *testing.T, sp *ShellProc) string {
	t.Helper()
	outCh := make(chan string, 1)
	go func() {
		var sb strings.Builder
		buf := make([]byte, 4096)
		for {
			n, err := sp.Cmd.Read(buf)
			sb.Write(buf[:n])
			if err != nil {
				outCh <- sb.String()
				return
			}
		}
	}()
	select {
	case out := <-outCh:
		return out
	case <-time.After(30 * time.Second):
		t.Fatal("the terminal's output never ended")
		return ""
	}
}

func testExe(t *testing.T) string {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	return exe
}

func TestDirectStart(t *testing.T) {
	args := []string{
		"two words", "", `a "double" quote`, "a 'single' quote", `C:\trailing\`, `C:\trailing space\`, `\\"`, "%PATH%",
		"$HOME", "a `backtick`", "line one\nline two\r\nline three", "tiếng Việt, 日本語, 🙂, “typographic”",
		"-test.run=x", "; exit 3", strings.Repeat(`a "quoted" word `, 1024),
	}
	for _, code := range []int{0, 7} {
		t.Run(fmt.Sprintf("exit %d", code), func(t *testing.T) {
			out := helperMode(t, "report", code)
			cwd := t.TempDir()
			sp := startProc(t, "the shell must not run", CommandOptsType{Argv: append([]string{testExe(t)}, args...), Cwd: cwd})

			shown := readAll(t, sp)
			time.Sleep(lateWait)
			if err := sp.Cmd.Wait(); (err == nil) != (code == 0) {
				t.Errorf("Wait = %v for exit code %d", err, code)
			}
			if got := sp.Cmd.ExitCode(); got != code {
				t.Errorf("ExitCode = %d, want %d", got, code)
			}
			if !strings.Contains(shown, helperLastOut) {
				t.Errorf("the terminal lost the program's last output: %q", shown)
			}

			r := readReport(t, out)
			if !slices.Equal(r.Args, args) {
				t.Errorf("args = %q\nwant %q", r.Args, args)
			}
			if r.Ppid != os.Getpid() {
				t.Errorf("parent pid = %d, want the test process %d", r.Ppid, os.Getpid())
			}
			if !strings.EqualFold(r.Cwd, cwd) {
				t.Errorf("cwd = %q, want %q", r.Cwd, cwd)
			}
			if r.Rows != 33 || r.Cols != 101 {
				t.Errorf("terminal size = %dx%d, want 33x101", r.Rows, r.Cols)
			}
		})
	}
}

func TestDirectStartSeesSessionEnv(t *testing.T) {
	out := helperMode(t, "report", 0)
	token := &shellutil.TokenSwapEntry{Token: uuid.NewString(), Exp: time.Now().Add(time.Minute), Env: map[string]string{
		wavebase.WaveJwtTokenVarName: "jwt-1", "WAVETERM_BLOCKID": "block-1", "FROM_CMD_ENV": "a b",
	}}
	sp := startProc(t, "the shell must not run", CommandOptsType{Argv: []string{testExe(t)}, SwapToken: token, ForceJwt: true})
	readAll(t, sp)

	env := (&exec.Cmd{Env: readReport(t, out).Env}).Environ()
	for name, want := range token.Env {
		if !slices.Contains(env, name+"="+want) {
			t.Errorf("the program does not see %s=%s", name, want)
		}
	}
	wshDir := filepath.Join(wavebase.GetWaveDataDir(), shellutil.WaveHomeBinDir)
	if !slices.Contains(filepath.SplitList(envValue(env, "PATH")), wshDir) {
		t.Errorf("wsh's dir %s is not on the program's PATH", wshDir)
	}
}

func TestClosingADirectStartEndsItsTree(t *testing.T) {
	out := helperMode(t, "tree", 0)
	sp := startProc(t, "the shell must not run", CommandOptsType{Argv: []string{testExe(t)}, BlockId: "block-tree"})
	child := readReport(t, out).ChildPid
	pid := sp.Cmd.(CmdWrap).Cmd.Process.Pid
	for _, p := range []int{pid, child} {
		if alive, _ := process.PidExists(int32(p)); !alive {
			t.Fatalf("pid %d is not running before the close", p)
		}
	}

	sp.Close()
	sp.Wait()

	waitFor(t, "the program and its child end", func() bool {
		rootAlive, _ := process.PidExists(int32(pid))
		childAlive, _ := process.PidExists(int32(child))
		return !rootAlive && !childAlive
	})
}

func TestCtrlCInterruptsADirectStart(t *testing.T) {
	// what a process started in a new process group, such as an Arc started from a tool's shell, inherits
	if ok, _, err := procSetConsoleCtrlHandler.Call(0, 1); ok == 0 {
		t.Fatal(err)
	}
	t.Cleanup(func() { procSetConsoleCtrlHandler.Call(0, 0) })
	out := helperMode(t, "tree", 0)
	sp := startProc(t, "the shell must not run", CommandOptsType{Argv: []string{testExe(t)}})
	readReport(t, out)

	if _, err := sp.Cmd.Write([]byte("\x03")); err != nil {
		t.Fatal(err)
	}

	readAll(t, sp)
	sp.Cmd.Wait()
	if got := uint32(sp.Cmd.ExitCode()); got != uint32(windows.STATUS_CONTROL_C_EXIT) {
		t.Errorf("exit code = %#x, want STATUS_CONTROL_C_EXIT", got)
	}
}

// childrenNamed counts the running processes of that name this process started.
func childrenNamed(t *testing.T, want string) int {
	t.Helper()
	self, err := process.NewProcess(int32(os.Getpid()))
	if err != nil {
		t.Fatal(err)
	}
	children, _ := self.Children()
	n := 0
	for _, c := range children {
		if name, _ := c.Name(); strings.EqualFold(name, want) {
			n++
		}
	}
	return n
}

// consoles counts the pseudoconsole hosts this process started.
func consoles(t *testing.T) int {
	t.Helper()
	return childrenNamed(t, "conhost.exe")
}

func stubResumeThread(t *testing.T, fn func(thread windows.Handle) (uint32, error)) {
	t.Helper()
	orig := resumeThread
	resumeThread = fn
	t.Cleanup(func() { resumeThread = orig })
}

func TestDirectStartRunsOnlyInItsJob(t *testing.T) {
	out := helperMode(t, "tree", 0)
	stubResumeThread(t, func(thread windows.Handle) (uint32, error) {
		if _, err := os.Stat(out); !os.IsNotExist(err) {
			t.Errorf("the program's report before it was resumed: stat = %v, want none", err)
		}
		suspends, err := windows.ResumeThread(thread)
		if suspends != 1 {
			t.Errorf("the program was suspended %d times at its resume, want 1", suspends)
		}
		// the start goes no further until the program has a child: a job attached after this would miss the child
		readReport(t, out)
		return suspends, err
	})
	sp := startProc(t, "the shell must not run", CommandOptsType{Argv: []string{testExe(t)}, BlockId: "block-order"})

	pid, child := sp.Cmd.(CmdWrap).Cmd.Process.Pid, readReport(t, out).ChildPid
	job, ok := jobWithRoot(pid)
	if !ok || !slices.Contains(job.Members, pid) || !slices.Contains(job.Members, child) {
		t.Errorf("job of pid %d = %+v (found %v), want the program and its child %d in it", pid, job, ok, child)
	}
}

func TestDirectStartThatCannotResumeGoesToTheShell(t *testing.T) {
	out := helperMode(t, "report", 0)
	exe := testExe(t)
	consolesBefore, programsBefore := consoles(t), childrenNamed(t, filepath.Base(exe))
	stubResumeThread(t, func(windows.Handle) (uint32, error) { return 0, windows.ERROR_ACCESS_DENIED })
	var closed atomic.Int32
	jobobject.SetCloseHook(func(jobobject.Owner, int, jobobject.JobStats) { closed.Add(1) })
	t.Cleanup(func() { jobobject.SetCloseHook(nil) })

	sp := startProc(t, "Write-Output ('from' + ' the shell')", CommandOptsType{Argv: []string{exe}, BlockId: "block-refused"})
	// the close of a block's job releases its memory claim, which the shell's process still needs
	if n := closed.Load(); n != 0 {
		t.Errorf("the failed try closed %d jobs of the block, want 0", n)
	}
	if n := childrenNamed(t, filepath.Base(exe)); n != programsBefore {
		t.Errorf("%d programs run after the failed try, want %d", n, programsBefore)
	}
	if shown := readAll(t, sp); !strings.Contains(shown, "from the shell") {
		t.Errorf("the terminal shows %q, want the shell's output", shown)
	}
	if _, err := os.Stat(out); !os.IsNotExist(err) {
		t.Errorf("the program ran: stat of its report = %v", err)
	}
	waitFor(t, "the consoles of the start close", func() bool { return consoles(t) <= consolesBefore })
}

func TestStartsThroughTheShell(t *testing.T) {
	dir := t.TempDir()
	for name, content := range map[string]string{
		"shim.cmd":    "@echo shim got %1\r\n@exit /b 5\r\n",
		"corrupt.exe": "this is text, not a program",
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	tests := []struct {
		name     string
		cmdStr   string
		opts     CommandOptsType
		want     string
		wantCode int // what the shell itself ends with
	}{
		{"a .cmd shim", `shim "hello"`, CommandOptsType{Argv: []string{"shim", "hello"}}, "shim got hello", 1},
		{"a missing program", "no-such-program-here", CommandOptsType{Argv: []string{"no-such-program-here"}}, "is not recognized", 1},
		{"an exe Windows refuses to start", "corrupt", CommandOptsType{Argv: []string{"corrupt"}}, "corrupt.exe", 1},
		{"a shell command line", "Write-Output ('from' + ' the shell'); exit 7", CommandOptsType{}, "from the shell", 7},
		{"shell options of the block's own", "Write-Output ('from' + ' the shell')",
			CommandOptsType{Argv: []string{testExe(t)}, ShellOpts: []string{"-NoProfile"}}, "from the shell", 0},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			before := consoles(t)
			sp := startProc(t, tc.cmdStr, tc.opts)
			shown := readAll(t, sp)
			time.Sleep(lateWait)
			if err := sp.Cmd.Wait(); (err == nil) != (tc.wantCode == 0) {
				t.Errorf("Wait = %v for exit code %d", err, tc.wantCode)
			}
			if got := sp.Cmd.ExitCode(); got != tc.wantCode {
				t.Errorf("ExitCode = %d, want %d", got, tc.wantCode)
			}
			if !strings.Contains(shown, tc.want) {
				t.Errorf("the terminal shows %q, want %q in it", shown, tc.want)
			}
			waitFor(t, "the consoles of the start close", func() bool { return consoles(t) <= before })
		})
	}
}

func TestResolveDirectExe(t *testing.T) {
	root := t.TempDir()
	for _, f := range []string{`bin\tool.exe`, `bin\both.exe`, `bin\both.ps1`, `first\shadowed.cmd`, `bin\shadowed.exe`,
		`bin\script.cmd`, `bin\v1.2.exe`, `cwd\local.exe`, `cwd\sub\nested.exe`, `later\tool.exe`} {
		path := filepath.Join(root, f)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.MkdirAll(filepath.Join(root, `first\tool.exe`), 0o755); err != nil {
		t.Fatal(err)
	}
	path := "PATH=" + filepath.Join(root, "first") + ";;" + filepath.Join(root, "bin")
	later := "PATH=" + filepath.Join(root, "later")
	const pathExt = "PATHEXT=.COM;.EXE;.BAT;.CMD"
	tests := []struct {
		name    string
		program string
		env     []string
		want    string // under root, "" for the shell
	}{
		{"a bare name on PATH, past a directory of that name", "tool", []string{path, pathExt}, `bin\tool.exe`},
		{"with its extension", "tool.EXE", []string{path, pathExt}, `bin\tool.EXE`},
		{"a dotted name", "v1.2", []string{path, pathExt}, `bin\v1.2.exe`},
		{"no PATHEXT", "tool", []string{path}, `bin\tool.exe`},
		{"a PATH set again in another case wins", "tool", []string{"Path=" + path[5:], later, pathExt}, `later\tool.exe`},
		{"a script beside the exe, which PowerShell runs first", "both", []string{path, pathExt}, ""},
		{"a .cmd earlier on PATH", "shadowed", []string{path, pathExt}, ""},
		{"a .cmd", "script", []string{path, pathExt}, ""},
		{"missing", "nothing", []string{path, pathExt}, ""},
		{"a bare name only in the cwd", "local", []string{path, pathExt}, ""},
		{"relative to the cwd", `.\local`, []string{path, pathExt}, `cwd\local.exe`},
		{"relative with slashes", "sub/nested.exe", []string{path, pathExt}, `cwd\sub\nested.exe`},
		{"absolute", filepath.Join(root, `bin\tool.exe`), []string{pathExt}, `bin\tool.exe`},
		{"absolute without its extension", filepath.Join(root, `bin\tool`), []string{pathExt}, `bin\tool.exe`},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			want := tc.want
			if want != "" {
				want = filepath.Join(root, want)
			}
			if got := resolveDirectExe(tc.program, tc.env, filepath.Join(root, "cwd")); got != want {
				t.Fatalf("resolveDirectExe(%q) = %q, want %q", tc.program, got, want)
			}
		})
	}
}
