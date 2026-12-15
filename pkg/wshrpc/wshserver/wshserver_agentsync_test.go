// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/agentsync"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// useAgentSyncHome points the agentsync RPCs at a temp home and vault, with no shipped skills to seed,
// and runs as a normal app unless the test makes it a snapshot or an isolated one.
func useAgentSyncHome(t *testing.T) agentsync.Paths {
	t.Helper()
	home := t.TempDir()
	vault := filepath.Join(home, "vault")
	p := agentsync.Paths{Home: home, SteeringDoc: filepath.Join(vault, "steering", "AGENTS.md"), SkillsRoot: filepath.Join(vault, "skills")}
	old := defaultPaths
	defaultPaths = func() agentsync.Paths { return p }
	t.Cleanup(func() { defaultPaths = old })
	t.Setenv(wavebase.ArcSnapshotVarName, "")
	t.Setenv(wavebase.DevNoGlobalInstallVarName, "")
	return p
}

func writeAgentSyncFile(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

// harnessSkill writes an unmanaged claude skill and returns its SKILL.md path.
func harnessSkill(t *testing.T, p agentsync.Paths, name string) string {
	t.Helper()
	path := filepath.Join(p.Home, ".claude", "skills", name, "SKILL.md")
	writeAgentSyncFile(t, path, "---\nname: "+name+"\n---\nbody\n")
	return path
}

func TestAgentSyncAdoptPassesSkip(t *testing.T) {
	p := useAgentSyncHome(t)
	skipped := harnessSkill(t, p, "graphify")
	harnessSkill(t, p, "notes")

	rtn, err := (&WshServer{}).AgentSyncAdoptCommand(context.Background(), wshrpc.CommandAgentSyncAdoptData{Apply: true, Skip: []string{"graphify"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(rtn.Moves) != 1 || rtn.Moves[0].Name != "notes" {
		t.Fatalf("moves = %+v, want only the skill not skipped", rtn.Moves)
	}
	if rtn.DryRun {
		t.Error("an apply outside a snapshot is not a dry run")
	}
	if _, err := os.Stat(skipped); err != nil {
		t.Fatalf("the skipped skill left the harness folder: %v", err)
	}
	if _, err := os.Stat(filepath.Join(p.SkillsRoot, "graphify")); !os.IsNotExist(err) {
		t.Error("the skipped skill reached the vault")
	}
	if _, err := os.Stat(filepath.Join(p.SkillsRoot, "notes", "SKILL.md")); err != nil {
		t.Errorf("the other skill was not adopted: %v", err)
	}
}

// an rpc reply that is an error carries no data, so a failed apply must report its reason inside the reply
// for the plan it was applying to reach the caller
func TestAgentSyncAdoptFailureKeepsThePlan(t *testing.T) {
	p := useAgentSyncHome(t)
	harnessSkill(t, p, "notes")
	// the vault cannot be created: its skills root is taken by a file
	writeAgentSyncFile(t, filepath.Dir(p.SkillsRoot), "not a folder")

	rtn, err := (&WshServer{}).AgentSyncAdoptCommand(context.Background(), wshrpc.CommandAgentSyncAdoptData{Apply: true})
	if err != nil {
		t.Fatalf("err = %v: an error reply would drop the plan", err)
	}
	if !strings.Contains(rtn.Error, "adopting harness skills") {
		t.Fatalf("reply error = %q, want the adopt failure", rtn.Error)
	}
	if len(rtn.Moves) != 1 || rtn.Moves[0].Name != "notes" {
		t.Fatalf("moves = %+v, want the plan the apply was making", rtn.Moves)
	}
}

func TestAgentSyncAdoptDryRunInAnIsolatedApp(t *testing.T) {
	for _, env := range []string{wavebase.ArcSnapshotVarName, wavebase.DevNoGlobalInstallVarName} {
		t.Run(env, func(t *testing.T) {
			p := useAgentSyncHome(t)
			src := harnessSkill(t, p, "graphify")
			t.Setenv(env, "1")

			rtn, err := (&WshServer{}).AgentSyncAdoptCommand(context.Background(), wshrpc.CommandAgentSyncAdoptData{Apply: true})
			if err != nil {
				t.Fatal(err)
			}
			if !rtn.DryRun {
				t.Fatalf("reply = %+v, want DryRun", rtn)
			}
			if len(rtn.Moves) != 1 {
				t.Fatalf("moves = %+v, want what an apply would move", rtn.Moves)
			}
			if _, err := os.Stat(src); err != nil {
				t.Fatalf("the skill left the harness folder: %v", err)
			}
			if _, err := os.Stat(p.SkillsRoot); !os.IsNotExist(err) {
				t.Error("the vault skills root was created")
			}
		})
	}
}

// a steering write then an apply, as Setup's save and an agent launch do, over a home holding a skill Arc wrote
// that this app's vault lacks
func TestAgentSyncApplyLeavesTheHomesOfAnIsolatedApp(t *testing.T) {
	cases := []struct {
		name, env string
		untouched bool
	}{
		{"a normal app syncs", "", false},
		{"no global install", wavebase.DevNoGlobalInstallVarName, true},
		{"snapshot", wavebase.ArcSnapshotVarName, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p := useAgentSyncHome(t)
			skill := harnessSkill(t, p, "mine")
			writeAgentSyncFile(t, filepath.Join(filepath.Dir(skill), ".arc-managed"), "canonical: elsewhere\n")
			steering := filepath.Join(p.Home, ".claude", "CLAUDE.md")
			writeAgentSyncFile(t, steering, "my rules\n")
			if c.env != "" {
				t.Setenv(c.env, "1")
			}

			ws := &WshServer{}
			if _, err := ws.AgentSyncSteeringWriteCommand(context.Background(), wshrpc.CommandAgentSyncSteeringWriteData{Content: "shared rules\n"}); err != nil {
				t.Fatal(err)
			}
			rtn, err := ws.AgentSyncApplyCommand(context.Background(), wshrpc.CommandAgentSyncApplyData{})
			if err != nil {
				t.Fatal(err)
			}
			if len(rtn.Actions) != 2 {
				t.Errorf("actions = %+v, want the steering write and the skill removal", rtn.Actions)
			}
			if _, err := os.Stat(skill); (err == nil) != c.untouched {
				t.Errorf("skill stat = %v, want it kept = %v", err, c.untouched)
			}
			got, err := os.ReadFile(steering)
			if err != nil {
				t.Fatal(err)
			}
			if (string(got) == "my rules\n") != c.untouched {
				t.Errorf("steering file = %q, want it untouched = %v", got, c.untouched)
			}
			if doc, err := os.ReadFile(p.SteeringDoc); err != nil || string(doc) != "shared rules\n" {
				t.Errorf("the app's own vault doc = %q, %v", doc, err)
			}
		})
	}
}

func TestAgentSyncSkillsLinkedNeverNull(t *testing.T) {
	p := useAgentSyncHome(t)
	harnessSkill(t, p, "graphify")

	rtn, err := (&WshServer{}).AgentSyncSkillsCommand(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if rtn.Linked == nil || len(rtn.Linked) != 0 {
		t.Fatalf("linked = %#v, want an empty slice", rtn.Linked)
	}
	data, err := json.Marshal(rtn)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `"linked":[]`) {
		t.Fatalf("reply = %s, want linked serialized as []", data)
	}
}

func TestAgentSyncStatusMapsNoteTone(t *testing.T) {
	p := useAgentSyncHome(t)
	settings, err := json.Marshal(map[string]any{"skills": []string{p.SkillsRoot}})
	if err != nil {
		t.Fatal(err)
	}
	writeAgentSyncFile(t, filepath.Join(p.Home, ".pi", "agent", "settings.json"), string(settings))

	rtn, err := (&WshServer{}).AgentSyncStatusCommand(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	for _, h := range rtn.Harnesses {
		if h.Runtime == "pi" {
			if h.NoteTone != "ok" || h.Note == "" {
				t.Fatalf("pi = %+v, want its note in the ok tone", h)
			}
			return
		}
	}
	t.Fatalf("harnesses = %+v, want a pi row", rtn.Harnesses)
}

func TestKeepVaultMatchesWire(t *testing.T) {
	if agentsync.KeepVault != wshrpc.AgentSyncKeepVault {
		t.Fatalf("agentsync.KeepVault = %q, wshrpc.AgentSyncKeepVault = %q: the frontend sends the wire value", agentsync.KeepVault, wshrpc.AgentSyncKeepVault)
	}
}
