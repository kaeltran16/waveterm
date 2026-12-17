// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

//go:build windows

package jobs

import (
	"errors"
	"fmt"
	"os/exec"

	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/util/shellutil"
	"github.com/wavetermdev/waveterm/pkg/wconfig"
)

// shellCommand runs command through Git Bash: agents write bash, and an ssh follow passes as one quoted string.
func shellCommand(command string) (*exec.Cmd, error) {
	fullConfig := wconfig.GetWatcher().GetFullConfig()
	bash := shellutil.FindGitBash(&fullConfig, false)
	if bash == "" {
		return nil, errors.New("jobs run in Git Bash on Windows, and none was found: install Git for Windows or set term:gitbashpath")
	}
	return exec.Command(bash, "-c", command), nil
}

// procTree is a started job's process and everything it starts, held in a job object of its own. An owned job's is
// registered under its worker's owner, so the memory gate and the Resource Manager count it as the worker's; a plain
// job's has no owner and is read and killed from its row.
type procTree struct {
	job uintptr
}

// startTree starts c in a new job object, registered for o unless o is the zero owner.
func startTree(c *exec.Cmd, o jobobject.Owner) (*procTree, error) {
	if err := c.Start(); err != nil {
		return nil, err
	}
	job, err := jobobject.Attach(c.Process)
	if err != nil {
		// outside a job object a kill would leave its children running
		c.Process.Kill()
		c.Wait()
		return nil, fmt.Errorf("putting the job in a job object: %w", err)
	}
	if o != (jobobject.Owner{}) {
		jobobject.Register(job, c.Process.Pid, o)
	}
	return &procTree{job: job}, nil
}

func (t *procTree) kill() { jobobject.KillTree(t.job) }

// close releases the job object once the job's shell exited, ending anything it left running in the background.
func (t *procTree) close() { jobobject.Close(t.job) }
