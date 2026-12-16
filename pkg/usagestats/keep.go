// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package usagestats

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// Keep stores the buckets and session metas a scan read, so Usage keeps them once their transcripts are gone.
// A stored bucket only grows, and a Codex session's buckets are its whole record (one running total, dated by
// its last token count), so keeping one on a later day drops its earlier day's. wstore.KeepUsage has the rules.
func Keep(ctx context.Context, buckets []Bucket, metas []SessionMeta) error {
	rows := make([]wstore.UsageBucket, len(buckets))
	var whole []wstore.UsageSessionKey
	for i, b := range buckets {
		rows[i] = wstore.UsageBucket(b)
		if b.Harness == scanCodex.harness() {
			whole = append(whole, wstore.UsageSessionKey{Harness: b.Harness, Session: b.Session})
		}
	}
	sessions := make([]wstore.UsageSession, len(metas))
	for i, m := range metas {
		sessions[i] = wstore.UsageSession(m)
	}
	if _, err := wstore.KeepUsage(ctx, rows, sessions, whole); err != nil {
		return fmt.Errorf("keeping usage: %w", err)
	}
	return nil
}

// Kept returns every kept bucket from sinceDay ("YYYY-MM-DD"; "" for all of them) on, and the kept meta of each
// session among them.
func Kept(ctx context.Context, sinceDay string) ([]Bucket, []SessionMeta, error) {
	rows, sessions, err := wstore.GetUsage(ctx, sinceDay)
	if err != nil {
		return nil, nil, err
	}
	buckets := make([]Bucket, len(rows))
	for i, r := range rows {
		buckets[i] = Bucket(r)
	}
	metas := make([]SessionMeta, len(sessions))
	for i, s := range sessions {
		metas[i] = SessionMeta(s)
	}
	return buckets, metas, nil
}

// KeepChanged keeps the all-time usage of every session with a transcript that is new or changed since the last
// KeepChanged, and reads only those sessions' files: all of each one's, since a stored bucket only grows and a
// session's buckets sum its subagents' files too. A session holding a file it could not read is not recorded, so
// the next KeepChanged reads it again. Records are deduped only among the sessions read, so a message copied into a
// new session (a fork) also counts there; the full scan this replaces did that for some of them as well.
func KeepChanged(ctx context.Context) error {
	recorded, err := wstore.GetUsageKeptFiles(ctx)
	if err != nil {
		return err
	}
	was := make(map[string]wstore.UsageKeptFile, len(recorded))
	for _, f := range recorded {
		was[f.Path] = f
	}
	type sessionKey struct{ harness, session string }
	keyOf := func(f scanFile) sessionKey { return sessionKey{f.kind.harness(), f.session} }
	claudeRoot, codexRoot, piRoot := userRoots()
	var files []scanFile
	var now []wstore.UsageKeptFile
	changed := map[sessionKey]bool{}
	for _, f := range walkRoots(claudeRoot, codexRoot, piRoot, time.Time{}, time.Time{}) {
		info, err := os.Stat(f.path)
		if err != nil {
			continue
		}
		kf := wstore.UsageKeptFile{Path: f.path, MTime: info.ModTime().UnixNano(), Size: info.Size()}
		if was[f.path] != kf {
			changed[keyOf(f)] = true
		}
		files = append(files, f)
		now = append(now, kf)
	}
	var read []scanFile
	for _, f := range files {
		if changed[keyOf(f)] {
			read = append(read, f)
		}
	}
	records, unread := parseFiles(read)
	buckets := bucket(dedupe(records))
	if err := Keep(ctx, buckets, sessionMetas(buckets, read)); err != nil {
		return err
	}
	failed := map[sessionKey]bool{}
	for _, f := range read {
		if slices.Contains(unread, f.path) {
			failed[keyOf(f)] = true
		}
	}
	var kept []wstore.UsageKeptFile
	for i, f := range files {
		if !failed[keyOf(f)] {
			kept = append(kept, now[i])
		}
	}
	if err := wstore.SetUsageKeptFiles(ctx, kept); err != nil {
		return fmt.Errorf("recording kept transcripts: %w", err)
	}
	return nil
}

// KeepTranscriptDirs keeps the usage of every transcript under dirs, each a Claude project folder or a Pi session
// folder, read all-time with their subagents' files and named as the Usage scan names them. Storage runs it
// before clearing the folders.
func KeepTranscriptDirs(ctx context.Context, dirs []string) error {
	var files []scanFile
	for _, dir := range dirs {
		root := filepath.Dir(dir)
		if isPiTranscriptPath(dir) {
			files = append(files, walkPiDir(root, dir, time.Time{})...)
		} else {
			files = append(files, walkClaudeDir(root, dir, time.Time{})...)
		}
	}
	records, _ := parseFiles(files)
	buckets := bucket(dedupe(records))
	return Keep(ctx, buckets, sessionMetas(buckets, files))
}
