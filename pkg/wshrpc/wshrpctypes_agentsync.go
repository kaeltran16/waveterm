// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshrpc

import "context"

type AgentSyncCommands interface {
	AgentSyncStatusCommand(ctx context.Context) (*CommandAgentSyncStatusRtnData, error)
	AgentSyncSteeringReadCommand(ctx context.Context) (*CommandAgentSyncSteeringReadRtnData, error)
	AgentSyncSteeringWriteCommand(ctx context.Context, data CommandAgentSyncSteeringWriteData) (*CommandAgentSyncSteeringWriteRtnData, error)
	AgentSyncApplyCommand(ctx context.Context, data CommandAgentSyncApplyData) (*CommandAgentSyncApplyRtnData, error)
	AgentSyncAdoptCommand(ctx context.Context, data CommandAgentSyncAdoptData) (*CommandAgentSyncAdoptRtnData, error)
	AgentSyncSkillsCommand(ctx context.Context) (*CommandAgentSyncSkillsRtnData, error)
}

type AgentSyncHarness struct {
	Runtime string `json:"runtime"`
	Label   string `json:"label"`
	Path    string `json:"path"`
	Present bool   `json:"present"`
	// Steering is current | stale | absent | blank (blank: the shared doc is empty).
	Steering        string `json:"steering"`
	SkillsManaged   int    `json:"skillsmanaged"`
	SkillsUnmanaged int    `json:"skillsunmanaged"`
	Note            string `json:"note,omitempty"`
	// NoteTone is ok | warn: the backend knows which note is a warning, the frontend must not match text.
	NoteTone string `json:"notetone,omitempty"`
}

type AgentSyncAction struct {
	Kind    string `json:"kind"`
	Runtime string `json:"runtime"`
	Path    string `json:"path"`
	Detail  string `json:"detail,omitempty"`
}

type CommandAgentSyncStatusRtnData struct {
	Harnesses   []AgentSyncHarness `json:"harnesses"`
	SteeringDoc string             `json:"steeringdoc"`
	SkillsRoot  string             `json:"skillsroot"`
}

type CommandAgentSyncApplyData struct {
	DryRun bool `json:"dryrun,omitempty"`
}

type CommandAgentSyncApplyRtnData struct {
	Actions []AgentSyncAction `json:"actions"`
}

type CommandAgentSyncAdoptData struct {
	Apply bool `json:"apply,omitempty"`
	// Keep maps a skill name to the runtime whose copy seeds it; every other copy is set aside.
	Keep map[string]string `json:"keep,omitempty"`
	// Skip names the user chose to leave alone: nothing of them moves or is set aside, even with a keep.
	Skip []string `json:"skip,omitempty"`
}

// AgentSyncKeepVault is the keep value that picks the vault copy for a vault skill's stray copies.
const AgentSyncKeepVault = "vault"

// AgentSyncSkillMove is one harness-local skill tree folded into the vault. Seed marks the copy that
// becomes the shared tree; Keys and Files are what a later copy overrides.
type AgentSyncSkillMove struct {
	Runtime  string   `json:"runtime"`
	Name     string   `json:"name"`
	From     string   `json:"from"`
	Seed     bool     `json:"seed"`
	Keys     []string `json:"keys,omitempty"`
	Files    []string `json:"files,omitempty"`
	BodyDiff bool     `json:"bodydiff"`
	// Vault marks a copy whose name is already a vault skill.
	Vault bool `json:"vault,omitempty"`
}

type CommandAgentSyncAdoptRtnData struct {
	Moves      []AgentSyncSkillMove `json:"moves,omitempty"`
	Unresolved []string             `json:"unresolved,omitempty"`
	// DryRun is true when nothing was moved (a snapshot or an isolated dev app).
	DryRun bool `json:"dryrun,omitempty"`
	// Error is why an apply failed partway; Moves and Unresolved are then the plan it was applying. It rides in
	// the reply because an rpc error reply carries no data.
	Error string `json:"error,omitempty"`
}

type CommandAgentSyncSteeringReadRtnData struct {
	Path    string `json:"path"`
	Content string `json:"content"`
	Mtime   int64  `json:"mtime"`
}

type CommandAgentSyncSteeringWriteData struct {
	Content   string `json:"content"`
	BaseMtime int64  `json:"basemtime"`
}

type CommandAgentSyncSteeringWriteRtnData struct {
	Mtime    int64 `json:"mtime"`
	Conflict bool  `json:"conflict"`
}

// AgentSyncSkill is one canonical skill and its state in each harness that scans a skills directory.
type AgentSyncSkill struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	// States maps runtime -> synced | differs | unmanaged | linked | absent.
	States map[string]string `json:"states"`
	// Deltas maps runtime -> the frontmatter keys and sidecar files it overrides.
	Deltas map[string][]string `json:"deltas,omitempty"`
}

// AgentSyncSkillColumn is one column of the skills matrix: a harness with a fixed skills directory.
type AgentSyncSkillColumn struct {
	Runtime string `json:"runtime"`
	Label   string `json:"label"`
	Present bool   `json:"present"`
}

// AgentSyncSkillLink is a link in a harness skills folder, a vault skill's name included: Arc never adopts
// it or writes through it.
type AgentSyncSkillLink struct {
	Runtime string `json:"runtime"`
	Name    string `json:"name"`
	Path    string `json:"path"`
	Target  string `json:"target"`
}

type CommandAgentSyncSkillsRtnData struct {
	Skills     []AgentSyncSkill       `json:"skills"`
	Columns    []AgentSyncSkillColumn `json:"columns"`
	SkillsRoot string                 `json:"skillsroot"`
	// Unmanaged and Unresolved are what an adopt would do, ungrouped: the frontend groups them.
	Unmanaged  []AgentSyncSkillMove `json:"unmanaged"`
	Unresolved []string             `json:"unresolved"`
	// Linked is every link in a present harness's skills folder, which Arc never adopts or writes through,
	// a vault skill's name included.
	Linked []AgentSyncSkillLink `json:"linked"`
}
