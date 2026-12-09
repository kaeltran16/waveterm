// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"os"
	"path/filepath"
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

func TestEmbeddedPiGuardExtensionMatchesPackage(t *testing.T) {
	want := readRepoFile(t, "pi/extensions/waveterm-guard.ts")
	if piGuardExtensionTemplate != want {
		t.Fatalf("piGuardExtensionTemplate != pi/extensions/waveterm-guard.ts\nrun: task sync:piartifacts")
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

func TestEmbeddedPiCacheExtensionMatchesPackage(t *testing.T) {
	want := readRepoFile(t, "pi/extensions/waveterm-cache.ts")
	if piCacheExtensionTemplate != want {
		t.Fatalf("piCacheExtensionTemplate != pi/extensions/waveterm-cache.ts\nrun: task sync:piartifacts")
	}
}

func TestEmbeddedPiJudgeExtensionMatchesPackage(t *testing.T) {
	want := readRepoFile(t, "pi/extensions/waveterm-judge.ts")
	if piJudgeExtensionTemplate != want {
		t.Fatalf("piJudgeExtensionTemplate != pi/extensions/waveterm-judge.ts\nrun: task sync:piartifacts")
	}
}

func TestEmbeddedPiSkillAndPromptMatchPackage(t *testing.T) {
	for rel, got := range map[string]string{
		"pi/skills/arc-dev/SKILL.md": piArcDevSkill,
		"pi/prompts/arc-review.md":   piArcReviewPrompt,
	} {
		if got != readRepoFile(t, rel) {
			t.Fatalf("the embedded copy of %s is stale\nrun: task sync:piartifacts", rel)
		}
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
