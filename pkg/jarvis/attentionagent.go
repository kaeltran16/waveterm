// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jarvis

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// Kinds for what waits on the human outside a dag or a run's outcome. Keys are stable across polls.
//
//	agent-permission  key permission:<block oref>
//	  text: what is asked, in one line ("Allow this command? git commit -m ...", "Allow an edit to main.go?")
//	  action: Answer
//	agent-trust       key trust:<block oref>
//	  text: "Claude asks whether you trust this folder"; the folder is in Why
//	  action: Open
//	agent-dialog      key dialog:<block oref>
//	  text: "Waiting at a prompt in its terminal"
//	  action: Open
//	chunk-blocked     key chunk:effort:<oid>:<label>
//	  text: the chunk's label; Source is the initiative's title, Why what it needs
//	  action: Open
//
// The three agent kinds always set ORef to tab:<id>, and take channel, run, source and initiative as an ask does.
const (
	AttentionAgentPermission = "agent-permission"
	AttentionAgentTrust      = "agent-trust"
	AttentionAgentDialog     = "agent-dialog"
	AttentionChunkBlocked    = "chunk-blocked"
)

const (
	claudeHarness = "claude"
	// Claude's question dialog raises a permission request too, which the question's own item stands for
	toolAskUserQuestion = "AskUserQuestion"
)

// AttentionAgent is an agent stopped at a prompt only the human can answer, whoever started it. Its owner is found
// through AttentionInput's ask maps, which hold its block too.
type AttentionAgent struct {
	BlockORef  string
	Kind       string
	Since      int64                       // when the prompt was raised, the process started, or the report came
	Permission *agentask.PendingPermission // agent-permission only
	Cwd        string                      // agent-permission and agent-trust only
}

// IsAgentAttention reports a kind that names an agent at a prompt of its own.
func IsAgentAttention(kind string) bool {
	return kind == AttentionAgentPermission || kind == AttentionAgentTrust || kind == AttentionAgentDialog
}

// LatestAgentStatus is the newest status reported for a block or its tab, zero when there is none.
func LatestAgentStatus(blockId, tabId string) baseds.AgentStatusData {
	var best baseds.AgentStatusData
	scopes := []string{waveobj.MakeORef(waveobj.OType_Block, blockId).String(), waveobj.MakeORef(waveobj.OType_Tab, tabId).String()}
	for _, scope := range scopes {
		// an empty id's oref is "", the scope the broker keeps every event under
		if scope == "" {
			continue
		}
		for _, ev := range wps.Broker.ReadEventHistory(wps.Event_AgentStatus, scope, 1) {
			var d baseds.AgentStatusData
			if utilfn.ReUnmarshal(&d, ev.Data) == nil && d.State != "" && d.Ts >= best.Ts {
				best = d
			}
		}
	}
	return best
}

// waitingAgents is every live agent at a prompt with no ask of its own: an ask, also one its lead holds, stands for
// its agent. An agent runs in its tab's first block.
func waitingAgents(ctx context.Context, tabs []*waveobj.Tab, asks map[string]agentask.PendingAsk) ([]AttentionAgent, error) {
	trusts := claudeTrustNow()
	var out []AttentionAgent
	for _, tab := range tabs {
		if len(tab.BlockIds) == 0 {
			continue
		}
		blockId := tab.BlockIds[0]
		oref := waveobj.MakeORef(waveobj.OType_Block, blockId).String()
		rs := controllerStatusFn(blockId)
		if _, asked := asks[oref]; asked || rs == nil || rs.ShellProcStatus != blockcontroller.Status_Running {
			continue
		}
		a, err := waitingAgent(ctx, tab, oref, rs.ShellProcStartTs, trusts)
		if err != nil {
			return nil, err
		}
		if a != nil {
			out = append(out, *a)
		}
	}
	return out, nil
}

// waitingAgent is what the agent in tab's first block waits at, nil for nothing: a permission request, else the folder
// trust prompt, else a dialog of which Arc knows only that it is open.
func waitingAgent(ctx context.Context, tab *waveobj.Tab, oref string, startTs int64, trusts func(string) bool) (*AttentionAgent, error) {
	blockId := tab.BlockIds[0]
	// a killed process retires none of its requests, so an agent run again in the block starts with them
	requests := slices.DeleteFunc(agentask.GlobalPermissions.List(oref), func(p agentask.PendingPermission) bool { return p.Ts < startTs })
	status := LatestAgentStatus(blockId, tab.OID)
	if i := slices.IndexFunc(requests, func(p agentask.PendingPermission) bool { return p.ToolName != toolAskUserQuestion }); i >= 0 {
		cwd := status.Cwd
		if cwd == "" {
			var err error
			if cwd, err = blockFolder(ctx, blockId); err != nil {
				return nil, err
			}
		}
		return &AttentionAgent{BlockORef: oref, Kind: AttentionAgentPermission, Since: requests[i].Ts, Permission: &requests[i], Cwd: cwd}, nil
	}
	if status.State == "" || status.Ts < startTs {
		cwd, err := trustPromptFolder(ctx, tab, blockId, trusts)
		if err != nil || cwd == "" {
			return nil, err
		}
		return &AttentionAgent{BlockORef: oref, Kind: AttentionAgentTrust, Since: startTs, Cwd: cwd}, nil
	}
	if status.State != baseds.AgentState_Waiting && status.State != baseds.AgentState_Asking {
		return nil, nil
	}
	// the report outlives the prompt: an answer Arc typed is followed by no report until the tool ends, and the
	// question dialog's request until just after the question is cleared
	if len(requests) > 0 || agentask.GlobalRegistry.AnswerInFlight(oref) || agentask.GlobalPermissions.LastAnswer(oref).Ts >= status.Ts {
		return nil, nil
	}
	return &AttentionAgent{BlockORef: oref, Kind: AttentionAgentDialog, Since: status.Ts}, nil
}

// trustPromptFolder is the folder the claude in tab's first block asks the person to trust, "" for none. The caller has
// read no report from its process: Claude runs no hook until its folder is trusted.
func trustPromptFolder(ctx context.Context, tab *waveobj.Tab, blockId string, trusts func(string) bool) (string, error) {
	if tab.Meta.GetString(waveobj.MetaKey_SessionAgent, "") != claudeHarness {
		return "", nil
	}
	cwd, err := blockFolder(ctx, blockId)
	if err != nil || cwd == "" || trusts(cwd) {
		return "", err
	}
	return cwd, nil
}

// How far a claude is into its start, for a sender about to type into it (ClaudeStartOf).
const (
	ClaudeStart_Up       = ""
	ClaudeStart_Starting = "starting"
	ClaudeStart_Trust    = "trust"
)

// ClaudeStartWindowMs is how long after its process starts a claude that has reported nothing still reads as starting.
// Its prompt is up within seconds; past this, silence is a claude idle at a prompt nobody has typed into yet.
const ClaudeStartWindowMs = 15_000

// ClaudeStartOf reads how far the claude in tab's first block, blockId, is into its start: at the folder-trust prompt,
// where typed text answers that prompt (Claude exits on its default) and dir names the folder; still starting, where
// typed text can arrive before its prompt is up and be lost; or up. Anything but a running claude reads up, and so does
// one whose mod holds its stream or that reported since its process started.
func ClaudeStartOf(ctx context.Context, tab *waveobj.Tab, blockId string, streamHeld bool, now int64) (state, dir string, err error) {
	rs := controllerStatusFn(blockId)
	if tab == nil || streamHeld || rs == nil || rs.ShellProcStatus != blockcontroller.Status_Running {
		return ClaudeStart_Up, "", nil
	}
	if status := LatestAgentStatus(blockId, tab.OID); status.State != "" && status.Ts >= rs.ShellProcStartTs {
		return ClaudeStart_Up, "", nil
	}
	if dir, err = trustPromptFolder(ctx, tab, blockId, claudeTrustNow()); err != nil {
		return ClaudeStart_Up, "", err
	}
	if dir != "" {
		return ClaudeStart_Trust, dir, nil
	}
	if tab.Meta.GetString(waveobj.MetaKey_SessionAgent, "") == claudeHarness && now-rs.ShellProcStartTs < ClaudeStartWindowMs {
		return ClaudeStart_Starting, "", nil
	}
	return ClaudeStart_Up, "", nil
}

// claudeTrustNow answers whether Claude trusts a folder, reading its config at the first call only. A config that
// cannot be read, or an entry in it, answers yes: nothing says Claude asks.
func claudeTrustNow() func(dir string) bool {
	read := sync.OnceValues(func() (map[string]json.RawMessage, error) {
		projects, err := readClaudeProjects()
		if err != nil {
			log.Printf("attention: claude's folder trust: %v", err)
		}
		return projects, err
	})
	return func(dir string) bool {
		projects, err := read()
		if err != nil {
			return true
		}
		trusted, err := targetIsTrusted(projects, resolveClaudeTrust(dir))
		if err != nil {
			log.Printf("attention: claude's folder trust: %v", err)
		}
		return err != nil || trusted
	}
}

// blockFolder is the folder a block's process started in, "" when the block names none.
func blockFolder(ctx context.Context, blockId string) (string, error) {
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		return "", fmt.Errorf("loading agent block %s: %w", blockId, err)
	}
	if block == nil {
		return "", nil
	}
	cwd := block.Meta.GetString(waveobj.MetaKey_CmdCwd, "")
	if cwd == "" {
		return "", nil
	}
	dir, err := wavebase.ExpandHomeDir(cwd)
	if err != nil {
		// one agent's odd folder must not cost the whole list
		log.Printf("attention: the folder of agent block %s: %v", blockId, err)
		return "", nil
	}
	return dir, nil
}

// agentItem is a waiting agent's item, named as an ask of the same agent would be.
func agentItem(a AttentionAgent, from attentionAsker) wshrpc.AttentionItem {
	effortOID, chunkLabel := attribution(from.run)
	item := wshrpc.AttentionItem{
		Kind:         a.Kind,
		ChannelId:    from.ch.OID,
		ChannelName:  from.ch.Name,
		RunId:        runID(from.run),
		Source:       from.source,
		Action:       "Open",
		WaitingSince: a.Since,
		ORef:         from.tabORef,
		EffortOID:    effortOID,
		ChunkLabel:   chunkLabel,
		Why:          from.paused,
	}
	switch a.Kind {
	case AttentionAgentPermission:
		item.Key, item.Action, item.Text = "permission:"+a.BlockORef, "Answer", permissionText(*a.Permission, a.Cwd)
	case AttentionAgentTrust:
		item.Key, item.Text = "trust:"+a.BlockORef, "Claude asks whether you trust this folder"
		item.Why = a.Cwd + " is not trusted yet, so the agent starts nothing until you answer in its terminal."
	case AttentionAgentDialog:
		item.Key, item.Text = "dialog:"+a.BlockORef, "Waiting at a prompt in its terminal"
	}
	return item
}

// permissionText is what a permission request asks, in the words of the agent's own card (permissionTitle in
// frontend/app/view/agents/permissionmodel.ts), with a command's own text after it.
func permissionText(p agentask.PendingPermission, cwd string) string {
	var input struct {
		Command      string `json:"command"`
		FilePath     string `json:"file_path"`
		NotebookPath string `json:"notebook_path"`
	}
	// input that does not parse leaves the request named by its tool
	_ = json.Unmarshal([]byte(p.ToolInput), &input)
	switch p.ToolName {
	case "Edit", "Write", "MultiEdit", "NotebookEdit":
		path := input.FilePath
		if path == "" {
			path = input.NotebookPath
		}
		if path == "" {
			path = "a file"
		}
		return rowLine(fmt.Sprintf("Allow an edit to %s?", pathUnder(path, cwd)))
	case "Bash", "PowerShell":
		return rowLine("Allow this command? " + input.Command)
	case "ExitPlanMode":
		return "Approve this plan?"
	}
	return rowLine(fmt.Sprintf("Allow %s?", p.ToolName))
}

// pathUnder is path relative to cwd, or path itself when it is not under it.
func pathUnder(path, cwd string) string {
	if cwd == "" || !filepath.IsAbs(path) {
		return path
	}
	rel, err := filepath.Rel(cwd, path)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return path
	}
	return filepath.ToSlash(rel)
}
