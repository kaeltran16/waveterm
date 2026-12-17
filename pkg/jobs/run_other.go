// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

//go:build !windows

package jobs

import (
	"os/exec"
	"syscall"

	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
)

func shellCommand(command string) (*exec.Cmd, error) {
	return exec.Command("sh", "-c", command), nil
}

// procTree is a started job's process group, so a kill reaches everything the job started.
type procTree struct {
	pid int
}

// no job objects here, so o is not registered
func startTree(c *exec.Cmd, _ jobobject.Owner) (*procTree, error) {
	c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := c.Start(); err != nil {
		return nil, err
	}
	return &procTree{pid: c.Process.Pid}, nil
}

func (t *procTree) kill() { syscall.Kill(-t.pid, syscall.SIGKILL) }

func (t *procTree) close() {}
