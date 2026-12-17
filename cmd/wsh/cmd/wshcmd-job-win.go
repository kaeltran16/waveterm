//go:build windows

// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"errors"
	"fmt"
	"os/exec"

	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/util/shellutil"
)

// directShell runs command through Git Bash: PATH's bash can be WSL's System32 one.
func directShell(command string) (*exec.Cmd, error) {
	bash := shellutil.FindGitBash(nil, false)
	if bash == "" {
		return nil, errors.New("the command runs in Git Bash on Windows, and none was found: install Git for Windows")
	}
	return exec.Command(bash, "-c", command), nil
}

// directTree is a direct run's process and everything it starts, held in a job object of its own.
type directTree struct {
	job uintptr
}

func startDirectTree(c *exec.Cmd) (*directTree, error) {
	if err := c.Start(); err != nil {
		return nil, err
	}
	job, err := jobobject.Attach(c.Process)
	if err != nil {
		// outside a job object a kill would leave its children running
		c.Process.Kill()
		c.Wait()
		return nil, fmt.Errorf("putting the command in a job object: %w", err)
	}
	return &directTree{job: job}, nil
}

func (t *directTree) kill() { jobobject.KillTree(t.job) }

// close releases the job object once the shell exited, ending anything it left running in the background.
func (t *directTree) close() { jobobject.Close(t.job) }
