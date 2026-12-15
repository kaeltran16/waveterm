// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package shellexec

import (
	"fmt"
	"io"
	"log"
	"os/exec"
	"runtime"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/creack/pty"
	"github.com/wavetermdev/waveterm/pkg/panichandler"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/util/unixutil"
)

type ConnInterface interface {
	Kill()
	KillGraceful(time.Duration)
	Wait() error
	Start() error
	ExitCode() int
	ExitSignal() string
	StdinPipe() (io.WriteCloser, error)
	StdoutPipe() (io.ReadCloser, error)
	StderrPipe() (io.ReadCloser, error)
	SetSize(w int, h int) error
	pty.Pty
}

type CmdWrap struct {
	Cmd          *exec.Cmd
	IsShell      bool
	WaitOnce     *sync.Once
	exit         *procExit
	jobHandle    uintptr // windows job object (0 when not attached / not windows)
	jobCloseOnce *sync.Once
	pty.Pty
}

// procExit is how the process ended, shared by every copy of its CmdWrap. On Windows it is read through a handle of
// its own: the pty library waits on the same os.Process, and whichever wait comes second gets EINVAL and no state.
type procExit struct {
	handle uintptr // 0 when not windows or it could not be opened; closed by Wait
	done   atomic.Bool
	code   int // this and err are set before done
	err    error
}

func MakeCmdWrap(cmd *exec.Cmd, cmdPty pty.Pty, isShell bool, blockId string) CmdWrap {
	cw := wrapInJob(cmd, cmdPty, isShell)
	cw.registerJob(blockId)
	return cw
}

func wrapInJob(cmd *exec.Cmd, cmdPty pty.Pty, isShell bool) CmdWrap {
	cw := CmdWrap{
		Cmd:      cmd,
		IsShell:  isShell,
		WaitOnce: &sync.Once{},
		exit:     &procExit{},
		Pty:      cmdPty,
	}
	// the process already exists; put it in a job object so closing the block kills
	// the whole tree (the block's process + descendants), not just that process
	if cmd != nil && cmd.Process != nil {
		cw.exit.handle = openExitHandle(cmd.Process.Pid)
		if job, err := jobobject.Attach(cmd.Process); err != nil {
			log.Printf("MakeCmdWrap: job attach failed for pid %d: %v", cmd.Process.Pid, err)
		} else {
			cw.jobHandle = job
			cw.jobCloseOnce = &sync.Once{}
		}
	}
	return cw
}

func (cw CmdWrap) registerJob(blockId string) {
	if cw.jobHandle != 0 && blockId != "" {
		jobobject.Register(cw.jobHandle, cw.Cmd.Process.Pid, jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: blockId})
	}
}

func (cw CmdWrap) Kill() {
	jobobject.KillTree(cw.jobHandle)
	cw.Cmd.Process.Kill()
}

func (cw CmdWrap) Wait() error {
	cw.WaitOnce.Do(cw.recordExit)
	// the direct process exited; close the job handle so KILL_ON_JOB_CLOSE reaps any
	// descendants that outlived it (terminal-close semantics for the block's tree)
	if cw.jobCloseOnce != nil {
		cw.jobCloseOnce.Do(func() { jobobject.Close(cw.jobHandle) })
	}
	return cw.exit.err
}

func (cw CmdWrap) recordExit() {
	code, err := -1, cw.Cmd.Wait()
	if state := cw.Cmd.ProcessState; state != nil {
		code = state.ExitCode()
	}
	if cw.exit.handle != 0 {
		if ownCode, ownErr := waitExitHandle(cw.exit.handle); ownErr != nil {
			log.Printf("reading the exit code of pid %d: %v", cw.Cmd.Process.Pid, ownErr)
		} else {
			code, err = ownCode, nil
			if code != 0 {
				err = fmt.Errorf("exit status %d", code)
			}
		}
	}
	cw.exit.code, cw.exit.err = code, err
	cw.exit.done.Store(true)
}

// -1 until Wait() has returned
func (cw CmdWrap) ExitCode() int {
	if !cw.exit.done.Load() {
		return -1
	}
	return cw.exit.code
}

func (cw CmdWrap) ExitSignal() string {
	state := cw.Cmd.ProcessState
	if state == nil {
		return ""
	}
	if ws, ok := state.Sys().(syscall.WaitStatus); ok {
		if ws.Signaled() {
			return unixutil.GetSignalName(ws.Signal())
		}
	}
	return ""
}

func (cw CmdWrap) KillGraceful(timeout time.Duration) {
	if cw.Cmd.Process == nil {
		return
	}
	if cw.exit.done.Load() {
		return
	}
	if runtime.GOOS == "windows" {
		jobobject.KillTree(cw.jobHandle) // terminates the whole tree when the job is attached
		cw.Cmd.Process.Kill()            // direct-process fallback if job attach failed
		if cw.jobCloseOnce != nil {
			cw.jobCloseOnce.Do(func() { jobobject.Close(cw.jobHandle) })
		}
		return
	}
	if cw.IsShell {
		unixutil.SignalHup(cw.Cmd.Process.Pid)
	} else {
		unixutil.SignalTerm(cw.Cmd.Process.Pid)
	}
	go func() {
		defer func() {
			panichandler.PanicHandler("KillGraceful:Kill", recover())
		}()
		time.Sleep(timeout)
		if !cw.exit.done.Load() {
			cw.Cmd.Process.Kill() // force kill if it is already not exited
		}
	}()
}

func (cw CmdWrap) Start() error {
	defer func() {
		for _, extraFile := range cw.Cmd.ExtraFiles {
			if extraFile != nil {
				extraFile.Close()
			}
		}
	}()
	return cw.Cmd.Start()
}

func (cw CmdWrap) StdinPipe() (io.WriteCloser, error) {
	return cw.Cmd.StdinPipe()
}

func (cw CmdWrap) StdoutPipe() (io.ReadCloser, error) {
	return cw.Cmd.StdoutPipe()
}

func (cw CmdWrap) StderrPipe() (io.ReadCloser, error) {
	return cw.Cmd.StderrPipe()
}

func (cw CmdWrap) SetSize(w int, h int) error {
	err := pty.Setsize(cw.Pty, &pty.Winsize{Rows: uint16(w), Cols: uint16(h)})
	if err != nil {
		return err
	}
	return nil
}
