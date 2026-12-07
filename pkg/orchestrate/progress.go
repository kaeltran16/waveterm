// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// StagnationThreshold is how long a worker's worktree may stay unchanged while the worker is active before the
// lead hears of it. Unmeasured: no worker on record looped (the longest stretch without an edit was 3.8 min).
const StagnationThreshold = 20 * time.Minute

// ActiveWindow is how recent a transcript write or a busy CPU sample must be for a worker to count as active. A
// worker that is not active is the stall path's, not this one's.
const ActiveWindow = 5 * time.Minute

// progressCheckEvery is the least time between two progress checks of a task: each is a git process. A var so
// tests that tick back to back can zero it.
var progressCheckEvery = time.Minute

// progressFingerprint is the worktree probe, a var so tests need no repo.
var progressFingerprint = worktreeFingerprint

// worktreeFingerprint hashes the tree's status (HEAD's commit, changed and untracked paths) with the size and
// mtime of every listed path, which catch a further edit to an already-changed file that the status text alone
// does not show. Ignored paths are not listed, so a test run's artifacts are not progress. --no-optional-locks
// (GIT_OPTIONAL_LOCKS=0) keeps status from refreshing the index under index.lock, which the worker's own git commit in
// the same tree needs.
func worktreeFingerprint(ctx context.Context, dir string) (string, error) {
	out, err := git(ctx, dir, "--no-optional-locks", "status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all")
	if err != nil {
		return "", err
	}
	h := sha256.New()
	io.WriteString(h, out)
	for _, p := range statusPaths(out) {
		// porcelain paths are relative to the tree's root, which a task's worktree is
		if info, err := os.Lstat(filepath.Join(dir, p)); err == nil {
			fmt.Fprintf(h, "\x00%s\x00%d\x00%d", p, info.Size(), info.ModTime().UnixNano())
		} else {
			fmt.Fprintf(h, "\x00%s\x00gone", p)
		}
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// statusPaths are the paths a `git status --porcelain=v2 -z` output lists. A rename's second field is its
// original path, which no longer exists in the tree, so it is skipped.
func statusPaths(out string) []string {
	var paths []string
	records := strings.Split(out, "\x00")
	for i := 0; i < len(records); i++ {
		rec := records[i]
		fieldCount := 0
		switch {
		case strings.HasPrefix(rec, "1 "):
			fieldCount = 9
		case strings.HasPrefix(rec, "2 "):
			fieldCount = 10
			i++
		case strings.HasPrefix(rec, "u "):
			fieldCount = 11
		case strings.HasPrefix(rec, "? "):
			paths = append(paths, strings.TrimPrefix(rec, "? "))
			continue
		default:
			continue
		}
		if fields := strings.SplitN(rec, " ", fieldCount); len(fields) == fieldCount {
			paths = append(paths, fields[fieldCount-1])
		}
	}
	return paths
}

// suspectReason names the stagnation, then what the worker is running now, so the lead can tell a slow test from
// a loop.
func suspectReason(unchangedMs int64, latestTool string) string {
	reason := fmt.Sprintf("worktree unchanged %dm while active", unchangedMs/time.Minute.Milliseconds())
	if latestTool != "" {
		reason += "; now: " + latestTool
	}
	return reason
}

// progressProbe is a running task's tree fingerprint, taken without the dag lock for the attempt (runID) and tree it
// names.
type progressProbe struct {
	runID, projectPath string
	fp                 string
	err                error
}

func progressDue(t *waveobj.TaskNode, now int64) bool {
	return now-t.ProgressCheckTs >= progressCheckEvery.Milliseconds()
}

// probeProgress fingerprints the tree of each running task whose progress check is due, before the tick takes the dag
// lock: git status takes seconds in a busy tree, and the lock holds the dag's exits and rpcs meanwhile. It reads the
// dag unlocked, so a probe may be stale when it applies; checkProgress drops one whose task moved on.
func probeProgress(ctx context.Context, dagID string) map[string]progressProbe {
	g, err := wstore.GetDag(ctx, dagID)
	if err != nil || g.Status == DagStatus_Cancelled {
		return nil
	}
	now := time.Now().UnixMilli()
	probes := map[string]progressProbe{}
	for i := range g.Tasks {
		t := &g.Tasks[i]
		if t.State != TaskState_Running || t.RunID == "" || !progressDue(t, now) {
			continue
		}
		run, err := wstore.GetRun(ctx, g.ChannelId, t.RunID)
		// a worker on an ask is not checked, so its tree is not read
		if err != nil || run.ProjectPath == "" || workerAsking(ctx, run) {
			continue
		}
		fp, err := progressFingerprint(ctx, run.ProjectPath)
		probes[t.ID] = progressProbe{runID: t.RunID, projectPath: run.ProjectPath, fp: fp, err: err}
	}
	return probes
}

// checkProgress flags a running task whose worker is active but not progressing: its worktree unchanged for
// StagnationThreshold while active. It fires once per episode and re-arms on a tree change. A worker waiting on an
// ask is the question queue's, and its unchanged-tree clock restarts while it waits. The fingerprint is the task's
// probe from before the lock; without one for this attempt and tree the check waits for the next tick.
// detail is the task-suspect row's.
func checkProgress(ctx context.Context, t *waveobj.TaskNode, run *waveobj.Run, probes map[string]progressProbe, now int64) (reason string, detail map[string]any, flagged bool) {
	if run == nil || run.ProjectPath == "" || !progressDue(t, now) {
		return "", nil, false
	}
	if blockId, _ := workerBlockFn(ctx, run); blockId != "" {
		if _, asking := agentask.GlobalRegistry.Get(waveobj.MakeORef(waveobj.OType_Block, blockId).String()); asking {
			// the wait is not stagnation: without this, a worker answered after a long ask is flagged at once
			t.ProgressTs = now
			return "", nil, false
		}
	}
	// a probe of an earlier attempt (a retry while it ran) or of another tree says nothing about this one
	probe, ok := probes[t.ID]
	if !ok || probe.runID != t.RunID || probe.projectPath != run.ProjectPath {
		return "", nil, false
	}
	t.ProgressCheckTs = now
	if probe.err != nil {
		log.Printf("orchestrate: progress check for dag task %s (run %s): %v", t.ID, run.ID, probe.err)
		return "", nil, false
	}
	if fp := probe.fp; fp != t.ProgressHash {
		t.ProgressHash, t.ProgressTs = fp, now
		t.SuspectTs, t.SuspectReason = 0, ""
	}
	active := now-max(t.LastActivity, t.BusyTs) <= ActiveWindow.Milliseconds()
	unchanged := now - t.ProgressTs
	stagnant := t.SuspectTs == 0 && active && unchanged >= StagnationThreshold.Milliseconds()
	if !stagnant {
		return "", nil, false
	}
	t.SuspectTs = now
	t.SuspectReason = suspectReason(unchanged, t.LatestTool)
	detail = map[string]any{"taskid": t.ID, "unchangedms": unchanged}
	return t.SuspectReason, detail, true
}
