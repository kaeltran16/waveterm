// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jarvis

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

// Every folder an agent runs in gets a project entry in Claude Code's user config, Arc's trust write and Claude's own,
// and nothing ever drops one. Arc deletes most of those folders later (run trees, the test app's temp folders, the
// snapshot app's scratch), so their entries pile up by the hundred. The prune drops an entry only when its folder is
// gone and lies under a root whose folders Arc creates and deletes: a user's own project that is merely moved or
// unmounted keeps its entry.

// claudeScratchRoots are those roots: the temp dir, the engine's worktree root (orchestrate's worktreeRootName under
// the user cache dir) and the snapshot app's scratch (scripts/cdp/snapshot-dev.mjs's arc-snap\scratch).
func claudeScratchRoots() []string {
	roots := []string{os.TempDir()}
	if cache, err := os.UserCacheDir(); err == nil {
		roots = append(roots, filepath.Join(cache, "arc-wt"), filepath.Join(cache, "arc-snap", "scratch"))
	}
	for i, root := range roots {
		// claude keys a folder by its real path
		if real, err := filepath.EvalSymlinks(root); err == nil {
			roots[i] = real
		}
	}
	return roots
}

// goneScratchFolder reports whether a project key names a folder that no longer exists under one of roots. A folder
// whose existence can't be read is not gone.
func goneScratchFolder(roots []string) func(key string) bool {
	return func(key string) bool {
		path := filepath.FromSlash(key)
		if !slices.ContainsFunc(roots, func(root string) bool { return wavebase.PathInside(root, path) }) {
			return false
		}
		_, err := os.Lstat(path)
		return errors.Is(err, fs.ErrNotExist)
	}
}

// PruneClaudeProjects drops the project entry of every folder Arc removed from Claude Code's user config. A caller
// logs its error and carries on: a stale entry costs nothing until there are hundreds.
func PruneClaudeProjects() error {
	gone := goneScratchFolder(claudeScratchRoots())
	dropped := 0
	err := updateClaudeConfig(func(cfg []byte) ([]byte, bool, error) {
		out, n, err := pruneClaudeProjects(cfg, gone)
		dropped = n
		return out, n > 0, err
	})
	if err == nil && dropped > 0 {
		log.Printf("claude config: dropped %d project entries for removed folders\n", dropped)
	}
	return err
}

// claudeProjectSpan is one projects entry's bytes: from the end of the token before it, so it carries its leading
// comma and whitespace, to the end of its value.
type claudeProjectSpan struct {
	start, end int64
	drop       bool
}

// pruneClaudeProjects cuts each projects entry gone reports out of the document and returns how many it cut. It
// splices rather than re-encodes, so every byte it keeps is the input's: key order, formatting and every other field.
func pruneClaudeProjects(cfg []byte, gone func(key string) bool) ([]byte, int, error) {
	if len(bytes.TrimSpace(cfg)) == 0 {
		return cfg, 0, nil
	}
	if !json.Valid(cfg) {
		return nil, 0, errors.New("parsing claude config: invalid JSON")
	}
	dec := json.NewDecoder(bytes.NewReader(cfg))
	if tok, _ := dec.Token(); tok != json.Delim('{') {
		return nil, 0, errors.New("parsing claude config: not an object")
	}
	for dec.More() {
		key, err := dec.Token()
		if err != nil {
			return nil, 0, fmt.Errorf("parsing claude config: %w", err)
		}
		if key == claudeProjectsKey {
			return spliceClaudeProjects(cfg, dec, gone)
		}
		var skip json.RawMessage
		if err := dec.Decode(&skip); err != nil {
			return nil, 0, fmt.Errorf("parsing claude config: %w", err)
		}
	}
	return cfg, 0, nil
}

// spliceClaudeProjects reads the projects value dec is at and rebuilds cfg without the entries gone reports.
func spliceClaudeProjects(cfg []byte, dec *json.Decoder, gone func(key string) bool) ([]byte, int, error) {
	if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
		// null or another shape holds no entries to drop
		return cfg, 0, err
	}
	open := dec.InputOffset()
	var spans []claudeProjectSpan
	dropped := 0
	for prev := open; dec.More(); {
		key, err := dec.Token()
		if err != nil {
			return nil, 0, fmt.Errorf("parsing claude config projects: %w", err)
		}
		var value json.RawMessage
		if err := dec.Decode(&value); err != nil {
			return nil, 0, fmt.Errorf("parsing claude config projects: %w", err)
		}
		s := claudeProjectSpan{start: prev, end: dec.InputOffset(), drop: gone(key.(string))}
		if s.drop {
			dropped++
		}
		spans = append(spans, s)
		prev = s.end
	}
	if _, err := dec.Token(); err != nil {
		return nil, 0, fmt.Errorf("parsing claude config projects: %w", err)
	}
	closeEnd := dec.InputOffset()
	if dropped == 0 {
		return cfg, 0, nil
	}
	out := slices.Clone(cfg[:open])
	if dropped == len(spans) {
		// the object's own brace is already in out; JSON.stringify writes an empty object as {}
		return append(append(out, '}'), cfg[closeEnd:]...), dropped, nil
	}
	first := true
	for _, s := range spans {
		if s.drop {
			continue
		}
		if first {
			// the first entry kept takes the first entry's leading whitespace, which has no comma
			out = append(out, cfg[spans[0].start:keyStart(cfg, spans[0])]...)
			out = append(out, cfg[keyStart(cfg, s):s.end]...)
			first = false
			continue
		}
		out = append(out, cfg[s.start:s.end]...)
	}
	out = append(out, cfg[spans[len(spans)-1].end:]...)
	return out, dropped, nil
}

// keyStart is where a span's key begins: what precedes it is only a comma and whitespace.
func keyStart(cfg []byte, s claudeProjectSpan) int64 {
	return s.start + int64(bytes.IndexByte(cfg[s.start:s.end], '"'))
}
