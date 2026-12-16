// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// engine trees live under one short root outside the project: nested under <project>\.waveterm\worktrees\<run id>-t-N
// a tree's deep paths passed 260 chars, past which Windows cannot start an .exe or resolve Node's #imports
const (
	runIDLen     = 36
	runPrefixLen = 8
	runMarkerExt = ".run"
	// past this a folderless marker no store knows goes: a run in another store has made its first tree by then
	unstoredMarkerAge = 24 * time.Hour
)

// runMarkerMu makes a marker's create and write one step for this process: two lanes of one run claim at once, and
// the one reading the marker between the other's create and write would take it for another run's
var runMarkerMu sync.RWMutex

// rootOverride is what tests set in place of the resolved roots; an unset root resolves through wavebase.
type rootOverride struct {
	rootSet, legacySet bool
	root, legacy       string
}

var worktreeRootState struct {
	mu        sync.Mutex
	set       rootOverride
	noRootLog sync.Once
}

// worktreeRoots are the root new engine trees are created in (empty means the in-project layout) and the legacy
// root trees made before the move are still read from (empty means none).
func worktreeRoots() (root, legacy string) {
	s := &worktreeRootState
	s.mu.Lock()
	set := s.set
	s.mu.Unlock()
	root, legacy = set.root, set.legacy
	if !set.rootSet {
		root = wavebase.ScratchDir(wavebase.ScratchRunTrees)
		if root == "" {
			s.noRootLog.Do(func() {
				log.Printf("no user cache dir, engine worktrees stay under each project's .waveterm/worktrees")
			})
		}
	}
	if !set.legacySet {
		legacy = wavebase.LegacyScratchDir(wavebase.LegacyRunTreeRoot)
	}
	return root, legacy
}

func worktreeRoot() string {
	root, _ := worktreeRoots()
	return root
}

func legacyWorktreeRoot() string {
	_, legacy := worktreeRoots()
	return legacy
}

// overrideRoots applies change to the override and returns the func that puts back the one it found.
func overrideRoots(change func(o *rootOverride)) (restore func()) {
	s := &worktreeRootState
	s.mu.Lock()
	prev := s.set
	change(&s.set)
	s.mu.Unlock()
	return func() {
		s.mu.Lock()
		s.set = prev
		s.mu.Unlock()
	}
}

// UseWorktreeRootForTest points engine trees at dir (empty = the in-project layout) and turns the legacy root off,
// so no test reads the real one. It returns the restore func.
func UseWorktreeRootForTest(dir string) (restore func()) {
	return overrideRoots(func(o *rootOverride) {
		*o = rootOverride{rootSet: true, root: dir, legacySet: true}
	})
}

// UseLegacyWorktreeRootForTest makes dir the legacy root (empty = none) and returns the restore func.
func UseLegacyWorktreeRootForTest(dir string) (restore func()) {
	return overrideRoots(func(o *rootOverride) {
		o.legacySet, o.legacy = true, dir
	})
}

// initiativeKeyPrefix keys an autonomous initiative's tree and branch, init-<oid8>: no run key starts with it, so the
// sweep and the run lookups pass it by
const initiativeKeyPrefix = "init-"

// InitiativeKey is the engine key of an initiative's tree (<root>/init-<oid8>) and branch (wave/init-<oid8>).
func InitiativeKey(effortOID string) string {
	return initiativeKeyPrefix + effortOID[:min(runPrefixLen, len(effortOID))]
}

// InitiativeOfKey is the oid prefix an initiative key names, a tree folder's name with the number a fresh path adds
// (claimLaneTreeDir) dropped.
func InitiativeOfKey(name string) (string, bool) {
	oid8, ok := strings.CutPrefix(strings.TrimSuffix(name, treeDirAlt.FindString(name)), initiativeKeyPrefix)
	if !ok || oid8 == "" {
		return "", false
	}
	return oid8, true
}

// WorktreeDir is worktreeDir, for other packages' tests.
func WorktreeDir(projectPath, key string) string {
	return worktreeDir(projectPath, key)
}

func legacyWorktreeDir(projectPath, key string) string {
	return filepath.Join(LegacyWorktreesDir(projectPath), key)
}

// existingLegacyTree is key's tree where a run in flight when the root moved made it: in the project, else under the
// legacy root, named by that root's own marker. ok=false when neither is on disk.
func existingLegacyTree(projectPath, key string) (string, bool) {
	inProject := legacyWorktreeDir(projectPath, key)
	if _, err := os.Stat(inProject); err == nil {
		return inProject, true
	}
	if legacy := legacyWorktreeRoot(); legacy != "" {
		dir := shortWorktreeDir(legacy, key)
		if _, err := os.Stat(dir); err == nil {
			return dir, true
		}
	}
	return "", false
}

// worktreeDir is the engine tree for key. A legacy tree wins, so a run in flight when the root moved keeps its
// trees until it removes them. It only reads: creation goes through claimWorktreeDir.
func worktreeDir(projectPath, key string) string {
	if dir, ok := existingLegacyTree(projectPath, key); ok {
		return dir
	}
	root := worktreeRoot()
	if root == "" {
		return legacyWorktreeDir(projectPath, key)
	}
	return shortWorktreeDir(root, key)
}

// claimWorktreeDir is worktreeDir for a tree about to be created: it creates the root and claims the key's run
// prefix, so the path it returns is the one worktreeDir resolves from then on.
func claimWorktreeDir(projectPath, key string) (string, error) {
	if dir, ok := existingLegacyTree(projectPath, key); ok {
		return dir, nil
	}
	root := worktreeRoot()
	if root == "" {
		return legacyWorktreeDir(projectPath, key), nil
	}
	if err := os.MkdirAll(root, 0o755); err != nil {
		return "", fmt.Errorf("creating the worktree root %s: %w", root, err)
	}
	if runID, _, ok := splitRunKey(key); ok {
		if err := claimRunPrefix(root, runID); err != nil {
			return "", err
		}
	}
	return shortWorktreeDir(root, key), nil
}

// splitRunKey splits an engine key into its run id and the suffix after it ("", "-t-3", "-final").
func splitRunKey(key string) (string, string, bool) {
	if len(key) < runIDLen {
		return "", "", false
	}
	runID, suffix := key[:runIDLen], key[runIDLen:]
	if _, err := uuid.Parse(runID); err != nil {
		return "", "", false
	}
	if suffix != "" && !strings.HasPrefix(suffix, "-") {
		return "", "", false
	}
	return runID, suffix, true
}

func runMarkerPath(root, runID string) string {
	return filepath.Join(root, runID[:runPrefixLen]+runMarkerExt)
}

// shortWorktreeDir is <root>/<8><suffix> while the prefix is free or this run's, else <root>/<full key>: a removal
// resolving the same way can never reach another run's tree.
func shortWorktreeDir(root, key string) string {
	runID, suffix, ok := splitRunKey(key)
	if !ok {
		return filepath.Join(root, key)
	}
	runMarkerMu.RLock()
	owner, err := os.ReadFile(runMarkerPath(root, runID))
	runMarkerMu.RUnlock()
	if errors.Is(err, fs.ErrNotExist) || (err == nil && string(owner) == runID) {
		return filepath.Join(root, runID[:runPrefixLen]+suffix)
	}
	// another run's, or one a crash left empty or unreadable
	return filepath.Join(root, key)
}

// claimRunPrefix writes the prefix marker naming runID unless one exists. Only SweepWorktreeRoot deletes one, once
// no folder is left under the prefix: a run's leftover trees can outlive it, and a later run taking the freed
// prefix would resolve, and remove, them.
func claimRunPrefix(root, runID string) error {
	marker := runMarkerPath(root, runID)
	runMarkerMu.Lock()
	defer runMarkerMu.Unlock()
	f, err := os.OpenFile(marker, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if errors.Is(err, fs.ErrExist) {
		// whoever won, the marker's content now decides the path
		return nil
	}
	if err != nil {
		return fmt.Errorf("claiming worktree prefix %s: %w", marker, err)
	}
	_, werr := f.WriteString(runID)
	if cerr := f.Close(); werr == nil {
		werr = cerr
	}
	if werr != nil {
		return fmt.Errorf("writing worktree prefix marker %s: %w", marker, werr)
	}
	return nil
}

// SweepWorktreeRoot deletes what finished runs left under each worktree root. A land or cancel can fail to delete a
// tree a process still holds, on Windows most often the lead, whose session stays in its landing tree after it
// completes; git has already unregistered that tree, so its folder has no .git and nothing in it is kept. Each
// finished run's folder with no .git goes, then each finished run's marker with no folder left under its prefix.
// A folder still held is logged and left for the next sweep. A marker whose run no store holds goes too once it has
// no folder and is a day old: a dev app on a throwaway store (Final's) shares this root, and its store is deleted.
func SweepWorktreeRoot(ctx context.Context) {
	fate := runFates(ctx)
	for _, root := range WorktreeRoots() {
		sweepRoot(root, fate)
	}
}

// sweepRoot is SweepWorktreeRoot for one root: each root's markers name its own folders.
func sweepRoot(root string, fate func(runID string) runFate) {
	entries, err := os.ReadDir(root)
	if err != nil {
		if !errors.Is(err, fs.ErrNotExist) {
			log.Printf("sweeping worktrees: %v", err)
		}
		return
	}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		key, ok := RunKeyForTreeDir(root, e.Name())
		if !ok {
			continue
		}
		runID, _, _ := splitRunKey(key)
		dir := filepath.Join(root, e.Name())
		if _, err := os.Lstat(filepath.Join(dir, ".git")); !errors.Is(err, fs.ErrNotExist) || fate(runID) != runFinished {
			continue
		}
		if err := RemoveDirExclusive(dir); err != nil {
			log.Printf("sweeping worktrees: run %s: %v", runID, err)
		}
	}
	sweepRunMarkers(root, fate, time.Now())
}

type runFate int

const (
	runLive runFate = iota
	runFinished
	runUnstored
)

// runFates reports whether a run is finished (done or cancelled), not stored, or live, reading each run once. A
// run it cannot read is live.
func runFates(ctx context.Context) func(runID string) runFate {
	seen := map[string]runFate{}
	return func(runID string) runFate {
		if f, ok := seen[runID]; ok {
			return f
		}
		run, err := wstore.DBGet[*waveobj.Run](ctx, runID)
		f := runLive
		switch {
		case err != nil:
			log.Printf("sweeping worktrees: reading run %s: %v", runID, err)
		case run == nil:
			f = runUnstored
		case run.Status == jarvis.RunStatus_Done || run.Status == jarvis.RunStatus_Cancelled:
			f = runFinished
		}
		seen[runID] = f
		return f
	}
}

// sweepRunMarkers deletes the marker of each finished run with no folder under its prefix, its own or another
// run's full-key one: a marker decides where every key with its prefix resolves. An unstored run's marker goes
// under the same rule once it is unstoredMarkerAge old.
func sweepRunMarkers(root string, fate func(runID string) runFate, now time.Time) {
	// held across the listing and the deletes, so no claim lands between them
	runMarkerMu.Lock()
	defer runMarkerMu.Unlock()
	entries, err := os.ReadDir(root)
	if err != nil {
		log.Printf("sweeping worktree markers: %v", err)
		return
	}
	inUse := map[string]bool{}
	for _, e := range entries {
		if e.IsDir() && len(e.Name()) >= runPrefixLen {
			inUse[e.Name()[:runPrefixLen]] = true
		}
	}
	for _, e := range entries {
		prefix, ok := strings.CutSuffix(e.Name(), runMarkerExt)
		if e.IsDir() || !ok || inUse[prefix] {
			continue
		}
		marker := filepath.Join(root, e.Name())
		owner, err := os.ReadFile(marker)
		if err != nil {
			log.Printf("sweeping worktree markers: %v", err)
			continue
		}
		if !markerGone(e, fate(string(owner)), now) {
			continue
		}
		if err := os.Remove(marker); err != nil {
			log.Printf("sweeping worktree markers: %v", err)
		}
	}
}

func markerGone(marker fs.DirEntry, f runFate, now time.Time) bool {
	if f != runUnstored {
		return f == runFinished
	}
	info, err := marker.Info()
	if err != nil {
		log.Printf("sweeping worktree markers: %v", err)
		return false
	}
	return now.Sub(info.ModTime()) >= unstoredMarkerAge
}
