//go:build windows

// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package shellexec

import (
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"

	"github.com/creack/pty"
	"github.com/wavetermdev/waveterm/pkg/panichandler"
	"golang.org/x/sys/windows"
)

const (
	exeExt         = ".exe"
	ps1Ext         = ".ps1"
	defaultPathExt = ".COM;.EXE;.BAT;.CMD"
	// how long a console waits for its last output to be read once its program ended
	consoleDrainWait = 5 * time.Second
)

func isSlash(c byte) bool {
	return c == '\\' || c == '/'
}

// resolveDirectExe is the .exe that PowerShell would run for program in a process with this environment and
// directory, or "" when it would run something else (a script beside or before it) or nothing: those stay the
// shell's. A bare name is never looked up in dir, as PowerShell does not.
func resolveDirectExe(program string, env []string, dir string) string {
	var bases []string
	if strings.ContainsAny(program, `\/:`) {
		if !filepath.IsAbs(program) {
			// relative to a drive or to its root: rare enough to leave to the shell
			if filepath.VolumeName(program) != "" || isSlash(program[0]) {
				return ""
			}
			program = filepath.Join(dir, program)
		}
		bases = []string{program}
	} else if program != "" {
		for _, d := range filepath.SplitList(envValue(env, "PATH")) {
			if d == "" {
				continue
			}
			if !filepath.IsAbs(d) {
				d = filepath.Join(dir, d)
			}
			bases = append(bases, filepath.Join(d, program))
		}
	}
	pathExt := envValue(env, "PATHEXT")
	if pathExt == "" {
		pathExt = defaultPathExt
	}
	exts := append([]string{ps1Ext}, strings.Split(strings.ToLower(pathExt), ";")...)
	if slices.Contains(exts, strings.ToLower(filepath.Ext(program))) {
		exts = []string{""}
	}
	for _, base := range bases {
		for _, ext := range exts {
			path := base + ext
			if info, err := os.Stat(path); err != nil || info.IsDir() {
				continue
			}
			if strings.EqualFold(filepath.Ext(path), exeExt) {
				return path
			}
			return ""
		}
	}
	return ""
}

// envValue is the value a process started with env sees for name: the last one set, in any case.
func envValue(env []string, name string) string {
	for _, kv := range slices.Backward(env) {
		if key, val, ok := strings.Cut(kv, "="); ok && strings.EqualFold(key, name) {
			return val
		}
	}
	return ""
}

// conPty is a pseudoconsole whose output stays readable after its program ended. The pty library closes the read
// end as soon as the process exits, which lost the last output of a program that prints and exits at once (4 of 10
// runs, measured 2026-12-15), so an agent that dies at its start would not show why. A shell around the program hid
// that: its own exit gave the output time to arrive.
type conPty struct {
	console   atomic.Uintptr // 0 once closed
	r, w      *os.File
	drained   chan struct{} // closed once a read ended in an error, EOF included
	drainOnce sync.Once
}

func openConPty(size pty.Winsize) (*conPty, error) {
	outR, outW, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	// the pseudoconsole holds its own copies of its two ends
	defer outW.Close()
	inR, inW, err := os.Pipe()
	if err != nil {
		outR.Close()
		return nil, err
	}
	defer inR.Close()
	var console windows.Handle
	coord := windows.Coord{X: int16(size.Cols), Y: int16(size.Rows)}
	if err := windows.CreatePseudoConsole(coord, windows.Handle(inR.Fd()), windows.Handle(outW.Fd()), 0, &console); err != nil {
		outR.Close()
		inW.Close()
		return nil, fmt.Errorf("CreatePseudoConsole: %w", err)
	}
	p := &conPty{r: outR, w: inW, drained: make(chan struct{})}
	p.console.Store(uintptr(console))
	return p, nil
}

func (p *conPty) Fd() uintptr                       { return p.console.Load() }
func (p *conPty) Name() string                      { return p.r.Name() }
func (p *conPty) Write(data []byte) (int, error)    { return p.w.Write(data) }
func (p *conPty) WriteString(s string) (int, error) { return p.w.WriteString(s) }

func (p *conPty) Read(data []byte) (int, error) {
	n, err := p.r.Read(data)
	if err != nil {
		p.drainOnce.Do(func() { close(p.drained) })
	}
	return n, err
}

// hangUp ends the console; what it has shown stays readable, then reads end in EOF.
func (p *conPty) hangUp() {
	if console := p.console.Swap(0); console != 0 {
		p.w.Close()
		windows.ClosePseudoConsole(windows.Handle(console))
	}
}

func (p *conPty) Close() error {
	p.hangUp()
	return p.r.Close()
}

// closeWhenDone closes the console once proc ended and its output was read, and closes proc.
func (p *conPty) closeWhenDone(proc windows.Handle) {
	defer func() {
		panichandler.PanicHandler("conPty:closeWhenDone", recover())
	}()
	defer p.r.Close()
	windows.WaitForSingleObject(proc, windows.INFINITE)
	windows.CloseHandle(proc)
	go func() {
		defer func() {
			panichandler.PanicHandler("conPty:hangUp", recover())
		}()
		// older Windows blocks here until the output is read, and nobody reads a process that was never adopted
		p.hangUp()
	}()
	select {
	case <-p.drained:
	case <-time.After(consoleDrainWait):
	}
}

// a variable so a test can see the moment of the resume, or fail it
var resumeThread = windows.ResumeThread

// missing from x/sys
var procSetConsoleCtrlHandler = windows.NewLazySystemDLL("kernel32.dll").NewProc("SetConsoleCtrlHandler")

// startDirect creates cmd's process in a pseudoconsole of its own, suspended: the caller must call resume, once, to
// let it run. On an error, of resume too, the process has been ended and its console closed.
func startDirect(cmd *exec.Cmd, size pty.Winsize) (_ pty.Pty, resume func() error, err error) {
	console, err := openConPty(size)
	if err != nil {
		return nil, nil, err
	}
	defer func() {
		if err != nil {
			console.Close()
		}
	}()
	// a child inherits whether this process ignores Ctrl+C, and an Arc started in a new process group, as a tool's
	// shell starts one, ignores it
	if ok, _, ctrlErr := procSetConsoleCtrlHandler.Call(0, 0); ok == 0 {
		log.Printf("letting %s see Ctrl+C: %v", cmd.Path, ctrlErr)
	}
	proc, err := createSuspended(cmd, windows.Handle(console.Fd()))
	if err != nil {
		return nil, nil, err
	}
	// its handle keeps the pid from being reused until CmdWrap has opened its own
	cmd.Process, err = os.FindProcess(int(proc.ProcessId))
	if err != nil {
		windows.CloseHandle(proc.Thread)
		windows.TerminateProcess(proc.Process, 1)
		windows.CloseHandle(proc.Process)
		return nil, nil, err
	}
	resume = func() error {
		defer windows.CloseHandle(proc.Thread)
		if _, err := resumeThread(proc.Thread); err != nil {
			windows.TerminateProcess(proc.Process, 1)
			windows.CloseHandle(proc.Process)
			console.Close()
			return fmt.Errorf("ResumeThread: %w", err)
		}
		go console.closeWhenDone(proc.Process)
		return nil
	}
	return console, resume, nil
}

func createSuspended(cmd *exec.Cmd, console windows.Handle) (*windows.ProcessInformation, error) {
	path, err := windows.UTF16PtrFromString(cmd.Path)
	if err != nil {
		return nil, err
	}
	cmdLine, err := windows.UTF16PtrFromString(windows.ComposeCommandLine(cmd.Args))
	if err != nil {
		return nil, err
	}
	dir, err := windows.UTF16PtrFromString(cmd.Dir)
	if err != nil {
		return nil, err
	}
	var envBlock []uint16
	for _, kv := range cmd.Environ() {
		entry, err := windows.UTF16FromString(kv)
		if err != nil {
			return nil, err
		}
		envBlock = append(envBlock, entry...)
	}
	envBlock = append(envBlock, 0)

	attrs, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		return nil, fmt.Errorf("NewProcThreadAttributeList: %w", err)
	}
	defer attrs.Delete()
	// the attribute's value is the console handle itself, not a pointer to it
	value := *(*unsafe.Pointer)(unsafe.Pointer(&console))
	if err := attrs.Update(windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, value, unsafe.Sizeof(console)); err != nil {
		return nil, fmt.Errorf("UpdateProcThreadAttribute: %w", err)
	}
	startup := windows.StartupInfoEx{ProcThreadAttributeList: attrs.List()}
	startup.Cb = uint32(unsafe.Sizeof(startup))
	// with no handles set: keeps the program off wavesrv's own stdio
	startup.Flags = windows.STARTF_USESTDHANDLES
	var proc windows.ProcessInformation
	const flags = windows.CREATE_UNICODE_ENVIRONMENT | windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_SUSPENDED
	if err := windows.CreateProcess(path, cmdLine, nil, nil, false, flags, &envBlock[0], dir, &startup.StartupInfo, &proc); err != nil {
		return nil, fmt.Errorf("CreateProcess: %w", err)
	}
	return &proc, nil
}

// openExitHandle opens a handle to pid that its exit code can be read from, 0 when it cannot.
func openExitHandle(pid int) uintptr {
	h, err := windows.OpenProcess(windows.SYNCHRONIZE|windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		log.Printf("opening pid %d to read its exit code: %v", pid, err)
		return 0
	}
	return uintptr(h)
}

// waitExitHandle waits for the process and returns its exit code, closing the handle.
func waitExitHandle(handle uintptr) (int, error) {
	h := windows.Handle(handle)
	defer windows.CloseHandle(h)
	if _, err := windows.WaitForSingleObject(h, windows.INFINITE); err != nil {
		return -1, fmt.Errorf("WaitForSingleObject: %w", err)
	}
	var code uint32
	if err := windows.GetExitCodeProcess(h, &code); err != nil {
		return -1, fmt.Errorf("GetExitCodeProcess: %w", err)
	}
	return int(code), nil
}
