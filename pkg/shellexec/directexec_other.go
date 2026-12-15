//go:build !windows

// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package shellexec

import (
	"errors"
	"os/exec"

	"github.com/creack/pty"
)

func resolveDirectExe(program string, env []string, dir string) string {
	return ""
}

func startDirect(cmd *exec.Cmd, size pty.Winsize) (_ pty.Pty, resume func() error, err error) {
	return nil, nil, errors.ErrUnsupported
}

func openExitHandle(pid int) uintptr {
	return 0
}

func waitExitHandle(handle uintptr) (int, error) {
	return -1, errors.ErrUnsupported
}
