// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wavebase

import (
	"bytes"
	"log"
	"os"
	"path/filepath"
	"testing"
)

// setUserCacheHome points every variable os.UserCacheDir reads, on any platform, at dir
func setUserCacheHome(t *testing.T, dir string) {
	t.Helper()
	for _, name := range []string{"LOCALAPPDATA", "XDG_CACHE_HOME", "HOME"} {
		t.Setenv(name, dir)
	}
}

func TestScratchPathsSitUnderTheUserCacheDir(t *testing.T) {
	setUserCacheHome(t, t.TempDir())
	cache, err := os.UserCacheDir()
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct{ name, got, want string }{
		{"root", ScratchRoot(), filepath.Join(cache, "arc-work")},
		{"run trees", ScratchDir(ScratchRunTrees), filepath.Join(cache, "arc-work", "wt")},
		{"legacy run trees", LegacyScratchDir(LegacyRunTreeRoot), filepath.Join(cache, "arc-wt")},
	}
	for _, c := range cases {
		if c.got != c.want {
			t.Errorf("%s = %q, want %q", c.name, c.got, c.want)
		}
	}
}

func TestScratchPathsAreEmptyWithNoUserCacheDir(t *testing.T) {
	setUserCacheHome(t, "")
	for name, got := range map[string]string{
		"ScratchRoot":      ScratchRoot(),
		"ScratchDir":       ScratchDir(ScratchRunTrees),
		"LegacyScratchDir": LegacyScratchDir(LegacyRunTreeRoot),
	} {
		if got != "" {
			t.Errorf("%s = %q, want empty", name, got)
		}
	}
}

func TestUseScratchRootForTestMovesTheRootUntilRestored(t *testing.T) {
	setUserCacheHome(t, t.TempDir())
	real := ScratchDir(ScratchTmp)
	dir := t.TempDir()
	restore := UseScratchRootForTest(dir)
	if got, want := ScratchDir(ScratchTmp), filepath.Join(dir, "tmp"); got != want {
		t.Errorf("overridden ScratchDir = %q, want %q", got, want)
	}
	restore()
	if got := ScratchDir(ScratchTmp); got != real {
		t.Errorf("restored ScratchDir = %q, want %q", got, real)
	}
}

func TestScratchTempDirCreatesTmpUnderTheRoot(t *testing.T) {
	root := filepath.Join(t.TempDir(), "arc-work")
	t.Cleanup(UseScratchRootForTest(root))
	got := ScratchTempDir()
	if want := filepath.Join(root, "tmp"); got != want {
		t.Fatalf("ScratchTempDir = %q, want %q", got, want)
	}
	if info, err := os.Stat(got); err != nil || !info.IsDir() {
		t.Fatalf("ScratchTempDir did not create %q: %v", got, err)
	}
}

func TestScratchTempDirFallsBackToOsTempAndLogsWhy(t *testing.T) {
	blocked := filepath.Join(t.TempDir(), "a-file")
	if err := os.WriteFile(blocked, nil, 0600); err != nil {
		t.Fatal(err)
	}
	for name, root := range map[string]string{"root is a file": blocked, "no root": ""} {
		t.Run(name, func(t *testing.T) {
			t.Cleanup(UseScratchRootForTest(root))
			var logged bytes.Buffer
			old := log.Writer()
			log.SetOutput(&logged)
			t.Cleanup(func() { log.SetOutput(old) })
			if got := ScratchTempDir(); got != os.TempDir() {
				t.Errorf("ScratchTempDir = %q, want %q", got, os.TempDir())
			}
			if logged.Len() == 0 {
				t.Error("nothing logged about the fallback")
			}
		})
	}
}
