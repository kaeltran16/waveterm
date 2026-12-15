// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package harness

import (
	"path/filepath"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

func TestRefuseHomeWrite(t *testing.T) {
	home := t.TempDir()
	t.Setenv("USERPROFILE", home)
	t.Setenv("HOME", home)
	settings := filepath.Join(home, ".claude", "settings.json")
	cases := []struct {
		name, noInstall, snapshot, path string
		refused                         bool
	}{
		{"a normal app writes", "", "", settings, false},
		{"isolated, claude", "1", "", settings, true},
		{"isolated, codex", "1", "", filepath.Join(home, ".codex", "skills", "x"), true},
		{"isolated, pi beside its agent folder", "1", "", filepath.Join(home, ".pi", "settings.json"), true},
		{"isolated, the home itself", "1", "", filepath.Join(home, ".claude"), true},
		{"isolated, claude's trust file", "1", "", filepath.Join(home, ".claude.json"), false},
		{"isolated, a sibling sharing the prefix", "1", "", filepath.Join(home, ".claude-store", "settings.json"), false},
		{"snapshot", "", "1", settings, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Setenv(wavebase.DevNoGlobalInstallVarName, c.noInstall)
			t.Setenv(wavebase.ArcSnapshotVarName, c.snapshot)
			if err := RefuseHomeWrite(c.path); (err != nil) != c.refused {
				t.Errorf("RefuseHomeWrite(%s) = %v, want refused = %v", c.path, err, c.refused)
			}
		})
	}
}
