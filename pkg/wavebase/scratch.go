// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wavebase

import (
	"log"
	"os"
	"path/filepath"
	"sync/atomic"
)

// what Arc makes and throws away lives under one root, so one antivirus exclusion, one search-index exclusion and
// one Storage scan cover it. scripts/scratchroot.mjs mirrors this file.
const ScratchRootName = "arc-work"

// ScratchRunTrees stays short: run trees must keep Windows tools under 260-char paths
const (
	ScratchRunTrees  = "wt"
	ScratchFinal     = "final"
	ScratchSnap      = "snap"
	ScratchWorktrees = "worktrees"
	ScratchTmp       = "tmp"
)

// the roots used before ScratchRootName, still read until they empty
const (
	LegacyRunTreeRoot = "arc-wt"
	LegacyFinalRoot   = "arc-final"
	LegacySnapRoot    = "arc-snap"
)

var scratchRootOverride atomic.Pointer[string]

// ScratchRoot is <user cache dir>/arc-work, or "" when there is no cache dir.
func ScratchRoot() string {
	if dir := scratchRootOverride.Load(); dir != nil {
		return *dir
	}
	return LegacyScratchDir(ScratchRootName)
}

// ScratchDir is the root's subfolder name, or "" when there is no root.
func ScratchDir(name string) string {
	root := ScratchRoot()
	if root == "" {
		return ""
	}
	return filepath.Join(root, name)
}

// LegacyScratchDir is <user cache dir>/name, where a legacy root sat, or "" when there is no cache dir.
func LegacyScratchDir(name string) string {
	cache, err := os.UserCacheDir()
	if err != nil {
		return ""
	}
	return filepath.Join(cache, name)
}

// ScratchTempDir is the directory for Arc's own temp files, created on demand. It falls back to the OS temp dir,
// since a caller with a file to write is better served there than failed.
func ScratchTempDir() string {
	dir := ScratchDir(ScratchTmp)
	if dir == "" {
		log.Printf("no user cache dir, temp files go to the OS temp dir")
		return os.TempDir()
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		log.Printf("cannot create %s, temp files go to the OS temp dir: %v", dir, err)
		return os.TempDir()
	}
	return dir
}

// UseScratchRootForTest makes dir the root (empty = no root) and returns the restore func.
func UseScratchRootForTest(dir string) (restore func()) {
	prev := scratchRootOverride.Swap(&dir)
	return func() { scratchRootOverride.Store(prev) }
}
