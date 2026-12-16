// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jarvis

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

// pruneDoc renders a config the way Claude Code writes one, with fields on both sides of projects, holding an entry
// per key: a prune that drops some keys must yield exactly pruneDoc of the rest.
func pruneDoc(t *testing.T, keys ...string) string {
	t.Helper()
	entries := make([]string, len(keys))
	for i, k := range keys {
		quoted, err := json.Marshal(k)
		if err != nil {
			t.Fatal(err)
		}
		entries[i] = string(quoted) + `: {
      "allowedTools": [],
      "hasTrustDialogAccepted": true
    }`
	}
	projects := "{}"
	if len(entries) > 0 {
		projects = "{\n    " + strings.Join(entries, ",\n    ") + "\n  }"
	}
	return `{
  "numStartups": 12,
  "projects": ` + projects + `,
  "oauthAccount": {"emailAddress": "a@b.c"},
  "autoUpdates": false
}`
}

func lowerDrive(p string) string {
	if len(p) > 1 && p[1] == ':' {
		return strings.ToLower(p[:1]) + p[1:]
	}
	return p
}

func TestPruneClaudeProjects(t *testing.T) {
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	tmp := filepath.Join(base, "tmp")
	for _, v := range []string{"TMP", "TEMP", "TMPDIR"} {
		t.Setenv(v, tmp)
	}
	t.Setenv("LOCALAPPDATA", filepath.Join(base, "cache"))
	t.Setenv("XDG_CACHE_HOME", filepath.Join(base, "cache"))
	cache, err := os.UserCacheDir()
	if err != nil {
		t.Fatal(err)
	}
	existing := filepath.Join(tmp, "verify-live")
	if err := os.MkdirAll(existing, 0o755); err != nil {
		t.Fatal(err)
	}
	// a user's own project, outside every root
	other := filepath.ToSlash(filepath.Join(base, "elsewhere", "project"))

	cases := []struct {
		name    string
		key     string
		dropped bool
		windows bool
	}{
		{name: "gone under temp", key: filepath.ToSlash(filepath.Join(tmp, "verify-needs-you-1")), dropped: true},
		{name: "gone under the scratch root", key: filepath.ToSlash(filepath.Join(cache, "arc-work", "wt", "cda6ec31-t-1")), dropped: true},
		{name: "gone, the scratch root's sibling", key: filepath.ToSlash(filepath.Join(cache, "arc-work-other", "x"))},
		{name: "gone under the worktree root", key: filepath.ToSlash(filepath.Join(cache, "arc-wt", "cda6ec31-t-1")), dropped: true},
		{name: "gone under the snapshot scratch", key: filepath.ToSlash(filepath.Join(cache, "arc-snap", "scratch", "repo")), dropped: true},
		{name: "existing under temp", key: filepath.ToSlash(existing)},
		{name: "gone outside the roots", key: filepath.ToSlash(filepath.Join(base, "elsewhere", "gone"))},
		{name: "gone, the root itself's sibling", key: filepath.ToSlash(filepath.Join(cache, "arc-wt-other", "x"))},
		{name: "lower-case drive letter", key: lowerDrive(filepath.ToSlash(filepath.Join(tmp, "gone"))), dropped: true},
		{name: "backslashes", key: filepath.Join(tmp, "gone"), dropped: true, windows: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if tc.windows && runtime.GOOS != "windows" {
				t.Skip("a backslash separates paths only on windows")
			}
			before := pruneDoc(t, other, tc.key)
			path := withTempClaudeConfig(t, before)
			old := time.Now().Add(-time.Hour).Truncate(time.Second)
			if err := os.Chtimes(path, old, old); err != nil {
				t.Fatal(err)
			}
			if err := PruneClaudeProjects(); err != nil {
				t.Fatal(err)
			}
			got, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			want := before
			if tc.dropped {
				want = pruneDoc(t, other)
			}
			if string(got) != want {
				t.Fatalf("config:\n%s\nwant:\n%s", got, want)
			}
			if st, err := os.Stat(path); err != nil {
				t.Fatal(err)
			} else if !tc.dropped && !st.ModTime().Equal(old) {
				t.Fatalf("nothing changed, yet the config was rewritten at %v", st.ModTime())
			}
		})
	}
}

// the splice keeps the document valid and byte-identical whichever entries go
func TestPruneClaudeProjectsSplicesAnyPosition(t *testing.T) {
	keys := []string{"C:/a", "C:/b", "C:/c"}
	for _, drop := range [][]string{{"C:/a"}, {"C:/b"}, {"C:/c"}, {"C:/a", "C:/c"}, keys} {
		t.Run(strings.Join(drop, ","), func(t *testing.T) {
			out, n, err := pruneClaudeProjects([]byte(pruneDoc(t, keys...)), func(k string) bool { return slices.Contains(drop, k) })
			if err != nil {
				t.Fatal(err)
			}
			var kept []string
			for _, k := range keys {
				if !slices.Contains(drop, k) {
					kept = append(kept, k)
				}
			}
			if want := pruneDoc(t, kept...); string(out) != want || n != len(drop) {
				t.Fatalf("dropped %d, config:\n%s\nwant %d:\n%s", n, out, len(drop), want)
			}
		})
	}
}
