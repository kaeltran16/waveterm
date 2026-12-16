// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentedits"
	"github.com/wavetermdev/waveterm/pkg/gitinfo"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

const (
	reasonNoCwd        = "No working directory for this agent"
	reasonNoTranscript = "No transcript for this agent yet"
	reasonNotRepo      = "Not a git repository"
	reasonNoCommits    = "No commits yet"
	reasonNoEdits      = "No file edits by this agent in this repository yet"
)

type agentEditsEntry struct {
	key       string
	editCalls int
	rtn       wshrpc.CommandGitAgentEditsRtnData
	parser    *agentedits.Parser // resumes from the last parse, so a grown transcript reads only its new lines
	used      time.Time
}

// maxAgentEdits bounds the transcripts kept: each entry holds its transcript's parse state
const maxAgentEdits = 64

// one entry per transcript path, so the Diff surface's poll rebuilds only when a transcript has grown
var agentEditsCache = struct {
	sync.Mutex
	m map[string]agentEditsEntry
}{m: map[string]agentEditsEntry{}}

// maxSpellings bounds the spelling maps kept: each holds every path of a tree
const maxSpellings = 32

// a commit's tree never changes, so its spelling map is kept per checkout root and commit
var spellingCache = struct {
	sync.Mutex
	m map[string]func(string) string
}{m: map[string]func(string) string{}}

// maxCheckouts bounds the checkouts and anchors kept: a few per agent's cwd
const maxCheckouts = 64

type knownCheckout struct {
	head string // agentedits.HeadState when co was read
	co   agentedits.Checkout
}

// each call read the checkout with a git launch (about 20 ms on Windows) though HEAD rarely moves between polls
var checkoutCache = struct {
	sync.Mutex
	m map[string]knownCheckout
}{m: map[string]knownCheckout{}}

// the newest first-parent commit before a time is fixed once HEAD's commit is, so it is kept per checkout root,
// HEAD and session start
var anchorCache = struct {
	sync.Mutex
	m map[string]string
}{m: map[string]string{}}

type builtCommits struct {
	sum       string
	base, end string
}

// the last commits built per checkout, anchor and session start: a transcript that grew without changing a
// file's images would rebuild the same shas, so the build is skipped. Git prunes unreferenced commits only
// after about two weeks.
var commitsCache = struct {
	sync.Mutex
	m map[string]builtCommits
}{m: map[string]builtCommits{}}

// slowAgentEdits sits under the 0.6-3 s calls the perf audit measured right after an agent edits, so they stay
// in waveapp.log while the Diff surface's routine polls, which filled its rotation in about two days, do not
const slowAgentEdits = 500 * time.Millisecond

func agentEditsWorthLogging(elapsed time.Duration, err error) bool {
	return err != nil || elapsed >= slowAgentEdits
}

func (ws *WshServer) GitAgentEditsCommand(ctx context.Context, data wshrpc.CommandGitAgentEditsData) (*wshrpc.CommandGitAgentEditsRtnData, error) {
	start := time.Now()
	rtn, calls, hit, err := readAgentEdits(ctx, data)
	elapsed := time.Since(start)
	if !agentEditsWorthLogging(elapsed, err) {
		return rtn, err
	}
	files, cache := 0, "miss"
	if rtn != nil {
		files = len(rtn.Files)
	}
	if hit {
		cache = "hit"
	}
	line := fmt.Sprintf("agentedits: transcript=%q calls=%d files=%d cache=%s ms=%d", data.TranscriptPath, calls, files, cache, elapsed.Milliseconds())
	if err != nil {
		line += fmt.Sprintf(" err=%q", err.Error())
	}
	log.Print(line)
	return rtn, err
}

func nothingToShow(reason string) *wshrpc.CommandGitAgentEditsRtnData {
	return &wshrpc.CommandGitAgentEditsRtnData{Files: []wshrpc.GitAgentEditFile{}, Reason: reason}
}

func readAgentEdits(ctx context.Context, data wshrpc.CommandGitAgentEditsData) (rtn *wshrpc.CommandGitAgentEditsRtnData, calls int, hit bool, err error) {
	if data.Cwd == "" {
		return nothingToShow(reasonNoCwd), 0, false, nil
	}
	if data.TranscriptPath == "" {
		return nothingToShow(reasonNoTranscript), 0, false, nil
	}
	co, err := checkoutOf(ctx, data.Cwd)
	switch {
	case errors.Is(err, agentedits.ErrNotRepo):
		return nothingToShow(reasonNotRepo), 0, false, nil
	case errors.Is(err, agentedits.ErrNoCommits):
		return nothingToShow(reasonNoCommits), 0, false, nil
	case err != nil:
		return nil, 0, false, err
	}
	key, err := agentEditsKey(data.Cwd, data.TranscriptPath)
	if errors.Is(err, os.ErrNotExist) {
		return nothingToShow(reasonNoTranscript), 0, false, nil
	}
	if err != nil {
		return nil, 0, false, err
	}
	agentEditsCache.Lock()
	e, ok := agentEditsCache.m[data.TranscriptPath]
	if ok {
		e.used = time.Now()
		agentEditsCache.m[data.TranscriptPath] = e
	}
	agentEditsCache.Unlock()
	if ok && e.key == key {
		r := e.rtn
		return &r, e.editCalls, true, nil
	}
	parser := e.parser
	if parser == nil {
		parser = agentedits.NewParser(data.TranscriptPath, agentedits.FileHistoryDir(data.TranscriptPath))
	}
	l, err := parser.Parse()
	if err != nil {
		return nil, 0, false, err
	}
	cwd := data.Cwd
	if other := l.OtherCheckout(co.Root); other != "" {
		if cwd, co, err = checkoutAt(ctx, other, co.Prefix); err != nil {
			return nil, l.EditCalls, false, err
		}
	}
	rtn, err = buildAgentEdits(ctx, cwd, co, l)
	if err != nil {
		return nil, l.EditCalls, false, err
	}
	if cwd != data.Cwd {
		rtn.Cwd = cwd
	}
	storeAgentEdits(data.TranscriptPath, agentEditsEntry{key: key, editCalls: l.EditCalls, rtn: *rtn, parser: parser, used: time.Now()})
	return rtn, l.EditCalls, false, nil
}

// storeAgentEdits caches a transcript's entry, dropping the transcript asked about least recently when full.
func storeAgentEdits(transcript string, e agentEditsEntry) {
	agentEditsCache.Lock()
	defer agentEditsCache.Unlock()
	m := agentEditsCache.m
	if _, ok := m[transcript]; !ok && len(m) >= maxAgentEdits {
		oldest := ""
		for p, x := range m {
			if oldest == "" || x.used.Before(m[oldest].used) {
				oldest = p
			}
		}
		delete(m, oldest)
	}
	m[transcript] = e
}

// checkoutAt reads the checkout at root, from the session cwd's subfolder in it when it has one, so a sibling
// worktree of the same repository lists paths as the session's own checkout would.
func checkoutAt(ctx context.Context, root, prefix string) (string, agentedits.Checkout, error) {
	dir := filepath.Join(root, filepath.FromSlash(prefix))
	if fi, err := os.Stat(dir); err != nil || !fi.IsDir() {
		dir = root
	}
	co, err := checkoutOf(ctx, dir)
	if err != nil {
		return "", co, fmt.Errorf("reading the checkout the agent edited, %s: %w", dir, err)
	}
	return dir, co, nil
}

// agentEditsKey is the request cwd plus the size and mtime of the transcript and each subagent transcript.
func agentEditsKey(cwd, transcript string) (string, error) {
	subs, err := agentedits.SubagentTranscripts(transcript)
	if err != nil {
		return "", err
	}
	var b strings.Builder
	b.WriteString(cwd)
	for _, p := range append([]string{transcript}, subs...) {
		fi, err := os.Stat(p)
		if err != nil {
			return "", err
		}
		fmt.Fprintf(&b, "\x00%s|%d|%d", p, fi.Size(), fi.ModTime().UnixNano())
	}
	return b.String(), nil
}

func noEdits(l *agentedits.Log) *wshrpc.CommandGitAgentEditsRtnData {
	rtn := nothingToShow(reasonNoEdits)
	rtn.BashCalls = l.BashCalls
	return rtn
}

func buildAgentEdits(ctx context.Context, cwd string, co agentedits.Checkout, l *agentedits.Log) (*wshrpc.CommandGitAgentEditsRtnData, error) {
	if l.EditCalls == 0 && l.BashCalls == 0 {
		return noEdits(l), nil
	}
	// CommitBefore answers "" for no anchor; HEAD then stands in for the session start
	anchor := commitBefore(ctx, cwd, co, l.SessionStart)
	if anchor == "" {
		anchor = co.Head
	}
	spell, err := treeSpelling(ctx, co.Root, anchor)
	if err != nil {
		return nil, err
	}
	base, closeBase := agentedits.BaseReader(ctx, co.Root, anchor)
	worktree := agentedits.WorktreeReader(co.Root)
	files, err := agentedits.Replay(l, co.Root, spell, base, worktree)
	if err == nil && l.BashCalls > 0 {
		var paths []string
		if paths, err = agentedits.ChangedPaths(ctx, co.Root, anchor); err == nil {
			files, err = agentedits.ShellWrites(l, co.Root, files, paths, base, worktree)
		}
	}
	if cerr := closeBase(); err == nil && cerr != nil {
		err = cerr
	}
	if err != nil {
		return nil, err
	}
	// a net no-op is in no diff of B..H, so it gets no row to flag
	var changed []agentedits.File
	for _, f := range files {
		if f.PreExists != f.PostExists || string(f.Pre) != string(f.Post) {
			changed = append(changed, f)
		}
	}
	if len(changed) == 0 {
		return noEdits(l), nil
	}
	b, h, err := buildCommits(ctx, co.Root, anchor, l.SessionStart, changed)
	if err != nil {
		return nil, err
	}
	rtn := &wshrpc.CommandGitAgentEditsRtnData{Base: b, End: h, Files: []wshrpc.GitAgentEditFile{}, BashCalls: l.BashCalls}
	for _, f := range changed {
		// the change list lists paths below the cwd only, relative to it
		if rel, ok := cutPathPrefix(f.Path, co.Prefix); ok {
			rtn.Files = append(rtn.Files, wshrpc.GitAgentEditFile{Path: rel, Flag: string(f.Flag)})
		}
	}
	return rtn, nil
}

// checkoutOf is agentedits.CheckoutOf, reused while dir's HEAD state is unchanged. A failure is never kept, so a
// directory that becomes a repository or gets its first commit is read again.
func checkoutOf(ctx context.Context, dir string) (agentedits.Checkout, error) {
	// read before git, so a HEAD that moves during the read leaves a key that no longer matches
	head, known := agentedits.HeadState(dir)
	if known {
		checkoutCache.Lock()
		c, ok := checkoutCache.m[dir]
		checkoutCache.Unlock()
		if ok && c.head == head {
			return c.co, nil
		}
	}
	co, err := agentedits.CheckoutOf(ctx, dir)
	if err != nil || !known {
		return co, err
	}
	checkoutCache.Lock()
	if len(checkoutCache.m) >= maxCheckouts {
		clear(checkoutCache.m)
	}
	checkoutCache.m[dir] = knownCheckout{head: head, co: co}
	checkoutCache.Unlock()
	return co, nil
}

// commitBefore is gitinfo.CommitBefore on co.Head, not the live HEAD, so the answer matches its key. Only a
// found commit is kept: "" may be a failed read.
func commitBefore(ctx context.Context, cwd string, co agentedits.Checkout, sessionStart int64) string {
	key := fmt.Sprintf("%s\x00%s\x00%d", co.Root, co.Head, sessionStart)
	anchorCache.Lock()
	anchor, ok := anchorCache.m[key]
	anchorCache.Unlock()
	if ok {
		return anchor
	}
	anchor, err := gitinfo.CommitBefore(ctx, cwd, co.Head, sessionStart)
	if err != nil {
		log.Printf("agent edits %s: session start commit: %v", cwd, err)
	}
	if anchor == "" {
		return ""
	}
	anchorCache.Lock()
	if len(anchorCache.m) >= maxCheckouts {
		clear(anchorCache.m)
	}
	anchorCache.m[key] = anchor
	anchorCache.Unlock()
	return anchor
}

func treeSpelling(ctx context.Context, root, anchor string) (func(string) string, error) {
	key := root + "\x00" + anchor
	spellingCache.Lock()
	spell, ok := spellingCache.m[key]
	spellingCache.Unlock()
	if ok {
		return spell, nil
	}
	spell, err := agentedits.TreeSpelling(ctx, root, anchor)
	if err != nil {
		return nil, err
	}
	spellingCache.Lock()
	if len(spellingCache.m) >= maxSpellings {
		clear(spellingCache.m)
	}
	spellingCache.m[key] = spell
	spellingCache.Unlock()
	return spell, nil
}

func buildCommits(ctx context.Context, root, anchor string, sessionStart int64, files []agentedits.File) (string, string, error) {
	key := fmt.Sprintf("%s\x00%s\x00%d", root, anchor, sessionStart)
	sum := imagesSum(files)
	commitsCache.Lock()
	c, ok := commitsCache.m[key]
	commitsCache.Unlock()
	if ok && c.sum == sum {
		return c.base, c.end, nil
	}
	b, h, err := agentedits.BuildCommits(ctx, root, anchor, sessionStart, files)
	if err != nil {
		return "", "", err
	}
	commitsCache.Lock()
	commitsCache.m[key] = builtCommits{sum: sum, base: b, end: h}
	commitsCache.Unlock()
	return b, h, nil
}

// imagesSum hashes what BuildCommits commits: each file's path and its pre- and post-image.
func imagesSum(files []agentedits.File) string {
	h := sha256.New()
	for _, f := range files {
		fmt.Fprintf(h, "%s\x00%t %d\x00%t %d\x00", f.Path, f.PreExists, len(f.Pre), f.PostExists, len(f.Post))
		h.Write(f.Pre)
		h.Write(f.Post)
	}
	return string(h.Sum(nil))
}

// cutPathPrefix strips a repo-relative directory prefix, case-insensitively where the filesystem is.
func cutPathPrefix(p, prefix string) (string, bool) {
	if len(p) < len(prefix) {
		return "", false
	}
	head := p[:len(prefix)]
	if head == prefix || (runtime.GOOS == "windows" && strings.EqualFold(head, prefix)) {
		return p[len(prefix):], true
	}
	return "", false
}
