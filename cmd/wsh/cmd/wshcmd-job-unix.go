//go:build !windows

// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"os/exec"
	"syscall"
)

func directShell(command string) (*exec.Cmd, error) {
	shell := "bash"
	if _, err := exec.LookPath(shell); err != nil {
		shell = "sh"
	}
	return exec.Command(shell, "-c", command), nil
}

// directTree is a direct run's process group, so a kill reaches everything it started.
type directTree struct {
	pid int
}

func startDirectTree(c *exec.Cmd) (*directTree, error) {
	c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := c.Start(); err != nil {
		return nil, err
	}
	return &directTree{pid: c.Process.Pid}, nil
}

func (t *directTree) kill() { syscall.Kill(-t.pid, syscall.SIGKILL) }

func (t *directTree) close() {}
