// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// repoRoot resolves the repository root relative to this package (cmd/wsh/cmd -> 3 levels up).
func repoRoot(t *testing.T) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatalf("getwd: %v", err)
	}
	root, err := filepath.Abs(filepath.Join(dir, "..", "..", ".."))
	if err != nil {
		t.Fatalf("abs: %v", err)
	}
	return root
}

func readRepoFile(t *testing.T, rel string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(repoRoot(t), rel))
	if err != nil {
		t.Fatalf("reading %s: %v", rel, err)
	}
	return string(b)
}

// embeddedPiStatusExtension must track the authored pi/ package file; task sync:piartifacts keeps
// the embed copy current, and this test fails the build when someone edits the authored file without
// re-syncing (or hand-edits the generated copy).
func TestEmbeddedPiStatusExtensionMatchesPackage(t *testing.T) {
	want := readRepoFile(t, "pi/extensions/waveterm-status.ts")
	if piStatusExtensionTemplate != want {
		t.Fatalf("piStatusExtensionTemplate != pi/extensions/waveterm-status.ts\nrun: task sync:piartifacts")
	}
}

func TestEmbeddedArcThemeMatchesPackage(t *testing.T) {
	want := readRepoFile(t, "pi/themes/arc.json")
	if arcThemeTemplate != want {
		t.Fatalf("arcThemeTemplate != pi/themes/arc.json\nrun: task sync:piartifacts")
	}
}

func TestEmbeddedPiAskExtensionMatchesPackage(t *testing.T) {
	want := readRepoFile(t, "pi/extensions/waveterm-ask.ts")
	if piAskExtensionTemplate != want {
		t.Fatalf("piAskExtensionTemplate != pi/extensions/waveterm-ask.ts\nrun: task sync:piartifacts")
	}
}

func TestEmbeddedPiAskCoreExtensionMatchesPackage(t *testing.T) {
	want := readRepoFile(t, "pi/extensions/waveterm-ask-core.ts")
	if piAskCoreExtensionTemplate != want {
		t.Fatalf("piAskCoreExtensionTemplate != pi/extensions/waveterm-ask-core.ts\nrun: task sync:piartifacts")
	}
}

// the installed extensions dir is flat, so the embedded guard imports its core from beside it
func TestEmbeddedPiGuardExtensionMatchesPackage(t *testing.T) {
	authored := readRepoFile(t, "pi/extensions/waveterm-guard.ts")
	want := strings.Replace(authored, `"../../claude/arc-mod/hooks/guard-core"`, `"./waveterm-guard-core"`, 1)
	if want == authored {
		t.Fatalf("pi/extensions/waveterm-guard.ts no longer imports the arc mod's guard-core")
	}
	if piGuardExtensionTemplate != want {
		t.Fatalf("piGuardExtensionTemplate != pi/extensions/waveterm-guard.ts with its core import made local\nrun: task sync:piartifacts")
	}
}

// pi's guard core is the arc mod's guard-core.ts itself, plus the no-op factory pi needs of every file it loads
func TestEmbeddedPiGuardCoreExtensionMatchesArcMod(t *testing.T) {
	core := readRepoFile(t, "claude/arc-mod/hooks/guard-core.ts")
	if !strings.HasPrefix(piGuardCoreExtensionTemplate, core) {
		t.Fatalf("piGuardCoreExtensionTemplate does not start with claude/arc-mod/hooks/guard-core.ts\nrun: task sync:piartifacts")
	}
	if !strings.Contains(piGuardCoreExtensionTemplate[len(core):], "export default") {
		t.Fatalf("piGuardCoreExtensionTemplate lacks the appended no-op default export\nrun: task sync:piartifacts")
	}
}

func TestEmbeddedPiSessionTabExtensionMatchesPackage(t *testing.T) {
	for rel, got := range map[string]string{
		"pi/extensions/waveterm-sessiontab.ts":      piSessionTabExtensionTemplate,
		"pi/extensions/waveterm-sessiontab-core.ts": piSessionTabCoreExtensionTemplate,
	} {
		if got != readRepoFile(t, rel) {
			t.Fatalf("embedded copy != %s\nrun: task sync:piartifacts", rel)
		}
	}
}

func TestEmbeddedPiMentionExtensionMatchesPackage(t *testing.T) {
	want := readRepoFile(t, "pi/extensions/waveterm-mention.ts")
	if piMentionExtensionTemplate != want {
		t.Fatalf("piMentionExtensionTemplate != pi/extensions/waveterm-mention.ts\nrun: task sync:piartifacts")
	}
}

func TestEmbeddedPiJudgeExtensionMatchesPackage(t *testing.T) {
	want := readRepoFile(t, "pi/extensions/waveterm-judge.ts")
	if piJudgeExtensionTemplate != want {
		t.Fatalf("piJudgeExtensionTemplate != pi/extensions/waveterm-judge.ts\nrun: task sync:piartifacts")
	}
}

func TestEmbeddedPiControlExtensionMatchesPackage(t *testing.T) {
	for rel, got := range map[string]string{
		"pi/extensions/waveterm-control.ts":      piControlExtensionTemplate,
		"pi/extensions/waveterm-control-core.ts": piControlCoreExtensionTemplate,
	} {
		if got != readRepoFile(t, rel) {
			t.Fatalf("the embedded copy of %s is stale\nrun: task sync:piartifacts", rel)
		}
	}
}
