// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package gitexe starts git. Git for Windows puts a launcher on PATH that starts the real git.exe and waits
// for it, so every call costs two processes; this package starts the real one.
package gitexe

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
)

const plainGit = "git"

// resolved is the git behind the launcher on pathEnv, or "" when plain git is the one to start.
type resolved struct {
	pathEnv string
	realGit string
}

// keyed by PATH, not kept for good: PATH can change while the process runs
var lastResolved atomic.Pointer[resolved]

// Command is exec.CommandContext for git with args. To add variables, append to cmd.Environ(), never to
// os.Environ(): the launcher's part of the environment is already in the command.
func Command(ctx context.Context, args ...string) *exec.Cmd {
	realGit := resolve()
	if realGit == "" {
		return exec.CommandContext(ctx, plainGit, args...)
	}
	cmd := exec.CommandContext(ctx, realGit, args...)
	cmd.Env = append(os.Environ(), launcherEnv(realGit)...)
	return cmd
}

// launcherEnv is what the launcher sets for the git it starts and hooks, ssh and credential helpers rely on.
// The real git.exe adds the same PATH entries itself, but only when MSYSTEM is unset, so an Arc started from an
// MSYS shell would leave it without sh, and it puts the home's bin first. HOME, PLINK_PROTOCOL and TERM it
// always sets as the launcher does.
func launcherEnv(realGit string) []string {
	mingwBin := filepath.Dir(realGit)
	usrBin := filepath.Join(filepath.Dir(filepath.Dir(mingwBin)), "usr", "bin")
	dirs := []string{mingwBin, usrBin}
	if home := homeDir(); home != "" {
		dirs = append(dirs, filepath.Join(home, "bin"))
	}
	dirs = append(dirs, os.Getenv("PATH"))
	return []string{"MSYSTEM=MINGW64", "PATH=" + strings.Join(dirs, string(os.PathListSeparator))}
}

// homeDir is the directory the launcher and git take as HOME.
func homeDir() string {
	if home := os.Getenv("HOME"); home != "" {
		return home
	}
	if path := os.Getenv("HOMEPATH"); path != "" {
		home := os.Getenv("HOMEDRIVE") + path
		if info, err := os.Stat(home); err == nil && info.IsDir() {
			return home
		}
	}
	return os.Getenv("USERPROFILE")
}

func resolve() string {
	if runtime.GOOS != "windows" {
		return ""
	}
	pathEnv := os.Getenv("PATH")
	if last := lastResolved.Load(); last != nil && last.pathEnv == pathEnv {
		return last.realGit
	}
	r := &resolved{pathEnv: pathEnv, realGit: behindLauncher()}
	lastResolved.Store(r)
	return r.realGit
}

// behindLauncher is <install>\mingw64\bin\git.exe when the git on PATH is <install>\bin\git.exe or
// <install>\cmd\git.exe, and "" for any other git.
func behindLauncher() string {
	found, err := exec.LookPath(plainGit)
	if err != nil || !strings.EqualFold(filepath.Base(found), "git.exe") {
		return ""
	}
	dir := filepath.Dir(found)
	if name := filepath.Base(dir); !strings.EqualFold(name, "bin") && !strings.EqualFold(name, "cmd") {
		return ""
	}
	realGit := filepath.Join(filepath.Dir(dir), "mingw64", "bin", "git.exe")
	if info, err := os.Stat(realGit); err != nil || info.IsDir() {
		return ""
	}
	return realGit
}
