// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"fmt"
	"log"
	"maps"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentsessions"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/consult"
	"github.com/wavetermdev/waveterm/pkg/gitinfo"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const metaTabProject = "session:project"

// MetaWorkerInitiative is tab meta on a conductor's worker: its conductor's initiative ("effort:<oid>"), so its end is
// recorded there even once the conductor's tab is gone.
const MetaWorkerInitiative = "agent:initiative"

// WorkerStarted, when set (by pkg/conductor, which imports this package), hears a worker started under a conductor:
// initiative is the conductor's, as MetaWorkerInitiative holds it, and sessionId the worker's own session.
var WorkerStarted func(ctx context.Context, initiative, tabId, sessionId, name string)

// workerNameMax caps a worker's name in runes, so it fits a tab and a tree row.
const workerNameMax = 48

// parentTab is what a worker takes from the agent that starts it.
type parentTab struct {
	tab         *waveobj.Tab
	workspaceId string
	cwd         string
	facts       Parent
}

// Start opens a worker's tab under the agent at data.FromORef and starts it. Nothing is left behind on a refusal:
// the tab is opened unstarted, the memory gate is asked with its id, and a refusal deletes it before the one
// flush of updates, so the UI never shows it.
func Start(ctx context.Context, data wshrpc.CommandAgentsStartData) (*wshrpc.CommandAgentsStartRtnData, error) {
	if strings.TrimSpace(data.Prompt) == "" {
		return nil, fmt.Errorf("the task is empty")
	}
	parent, err := loadParentTab(ctx, data.FromORef)
	if err != nil {
		return nil, err
	}
	launch, err := ComposeLaunch(SessionOptions{
		Harness: data.Harness, Model: data.Model, Reasoning: data.Reasoning, SystemPrompt: data.SystemPrompt,
		AppendSystemPrompt: data.AppendSystemPrompt, Tools: data.Tools, PermissionMode: data.PermissionMode,
	}, parent.facts)
	if err != nil {
		return nil, err
	}
	cwd, err := workDir(ctx, parent.cwd, data.Worktree)
	if err != nil {
		return nil, err
	}
	if !wavebase.SnapshotMayStart(cwd) {
		return nil, fmt.Errorf("snapshot store: not starting a worker in %q, only inside %s", cwd, wavebase.SnapshotScratchDir())
	}
	sessionId := uuid.NewString()
	prompt, err := jarvis.LaunchPrompt(data.Prompt, sessionId)
	if err != nil {
		return nil, err
	}

	// the tab's name is the one its notices and wsh agents list show; session:label is the tree's and the cockpit's,
	// which outlives a reload as the agent's own title does not
	name := workerName(data.Prompt)
	tabMeta := waveobj.MetaMapType{
		metaTabHarness:               launch.Harness,
		metaTabProject:               parent.tab.Meta.GetString(metaTabProject, ""),
		waveobj.MetaKey_SessionLabel: name,
		MetaParentTab:                parent.tab.OID,
	}
	initiative := parent.tab.Meta.GetString(waveobj.MetaKey_SessionConductor, "")
	var startedMeta waveobj.MetaMapType
	if initiative != "" {
		startedMeta = waveobj.MetaMapType{MetaWorkerInitiative: initiative}
	}
	tabId, err := launchTab(ctx, tabLaunch{
		spec: jarvis.AgentTabSpec{
			WorkspaceId: parent.workspaceId,
			TabName:     name,
			TabMeta:     tabMeta,
			BlockMeta:   workerBlockMeta(launch, cwd, sessionId, prompt),
		},
		cwd: cwd, parentCwd: parent.cwd, branch: data.Worktree, harness: launch.Harness, startedMeta: startedMeta,
	})
	if err != nil {
		return nil, err
	}
	if initiative != "" && WorkerStarted != nil {
		WorkerStarted(ctx, initiative, tabId, sessionId, name)
	}
	return &wshrpc.CommandAgentsStartRtnData{TabId: tabId, Harness: launch.Harness, Cwd: cwd}, nil
}

// unattendedPermissionMode is the mode a session no agent started runs in: nobody is there to answer a prompt.
const unattendedPermissionMode = "bypassPermissions"

// SessionStart is an agent session no agent starts (an autonomous initiative's conductor). TabMeta is added to the
// harness and label the start sets.
type SessionStart struct {
	WorkspaceId, Cwd, Harness, Name, Prompt string
	// Resume is a session id to reopen in the new tab instead of starting a new session; its Prompt may be empty
	Resume  string
	TabMeta waveobj.MetaMapType
}

// StartSession opens and starts an un-parented agent session through a worker's launch and memory admission, with
// permission prompts skipped. Like Start it leaves nothing behind on a refusal.
func StartSession(ctx context.Context, s SessionStart) (string, error) {
	if strings.TrimSpace(s.Prompt) == "" && s.Resume == "" {
		return "", fmt.Errorf("the session's prompt is empty")
	}
	if s.WorkspaceId == "" || s.Cwd == "" {
		return "", fmt.Errorf("a session needs a workspace and a directory")
	}
	launch, err := ComposeLaunch(SessionOptions{Harness: s.Harness}, Parent{Harness: s.Harness, PermissionMode: unattendedPermissionMode})
	if err != nil {
		return "", err
	}
	if !wavebase.SnapshotMayStart(s.Cwd) {
		return "", fmt.Errorf("snapshot store: not starting a session in %q, only inside %s", s.Cwd, wavebase.SnapshotScratchDir())
	}
	sessionId := uuid.NewString()
	if s.Resume != "" {
		sessionId = s.Resume
	}
	prompt := s.Prompt
	if prompt != "" {
		if prompt, err = jarvis.LaunchPrompt(prompt, sessionId); err != nil {
			return "", err
		}
	}
	tabMeta := waveobj.MetaMapType{metaTabHarness: launch.Harness, waveobj.MetaKey_SessionLabel: s.Name}
	maps.Copy(tabMeta, s.TabMeta)
	blockMeta := workerBlockMeta(launch, s.Cwd, sessionId, prompt)
	if s.Resume != "" {
		args, ok := jarvis.ResumeWorkerArgs(launch.Harness, s.Resume, launch.BaseArgs, prompt)
		if !ok {
			return "", fmt.Errorf("harness %q cannot resume a session", launch.Harness)
		}
		blockMeta[waveobj.MetaKey_CmdArgs] = args
	}
	// no parent waits on it
	delete(blockMeta, MetaNoticeOwed)
	blockMeta[waveobj.MetaKey_CmdEnv] = longCacheEnv(blockMeta)
	return launchTab(ctx, tabLaunch{
		spec: jarvis.AgentTabSpec{WorkspaceId: s.WorkspaceId, TabName: s.Name, TabMeta: tabMeta, BlockMeta: blockMeta},
		cwd:  s.Cwd, harness: launch.Harness,
	})
}

// tabLaunch is one agent tab to open and start in cwd; parentCwd and branch ask for a new worktree. startedMeta is
// tab meta set only once the agent started: a tab refused before then closes without it, so its close hooks do not
// take it for an agent that ran.
type tabLaunch struct {
	spec                            jarvis.AgentTabSpec
	cwd, parentCwd, branch, harness string
	startedMeta                     waveobj.MetaMapType
}

// launchTab opens the tab unstarted, asks the memory gate with its id, and starts it; a refusal deletes it before the
// one flush of updates, so the UI never shows it.
func launchTab(ctx context.Context, l tabLaunch) (string, error) {
	ctx = waveobj.ContextWithUpdates(ctx)
	defer func() { wps.Broker.SendUpdateEvents(waveobj.ContextGetUpdatesRtn(ctx)) }()
	workspaceId := l.spec.WorkspaceId
	tabId, blockId, err := jarvis.OpenAgentTab(ctx, l.spec)
	if err != nil {
		return "", err
	}
	claim, err := Admit(l.cwd, tabId, memgate.RoleWorker)
	if err != nil {
		removeTab(ctx, workspaceId, tabId)
		return "", err
	}
	if err := prepareDir(ctx, l.parentCwd, l.cwd, l.branch, l.harness); err != nil {
		abandon(ctx, claim, workspaceId, tabId)
		return "", err
	}
	if err := startAgentTab(ctx, tabId, blockId); err != nil {
		abandon(ctx, claim, workspaceId, tabId)
		dropWorktree(ctx, l.parentCwd, l.branch)
		return "", fmt.Errorf("starting the agent: %w", err)
	}
	Bind(claim, blockId)
	if len(l.startedMeta) > 0 {
		if _, err := wstore.UpdateObjectMeta(ctx, waveobj.MakeORef(waveobj.OType_Tab, tabId), l.startedMeta, false); err != nil {
			log.Printf("agentworker: stamping started tab %s with %v: %v", tabId, l.startedMeta, err)
		}
	}
	// the agent runs either way; the roster lists it once its own hooks report
	if err := PublishStatus(ctx, blockId, baseds.AgentState_Working, time.Now()); err != nil {
		log.Printf("agentworker: publishing the first status of %s: %v", tabId, err)
	}
	return tabId, nil
}

// workerName names a worker by its task: the task's first line, cut to workerNameMax. A double quote becomes a single
// one, since a notice quotes the name.
func workerName(task string) string {
	line := ""
	for _, l := range strings.Split(task, "\n") {
		if line = strings.Join(strings.Fields(l), " "); line != "" {
			break
		}
	}
	line = strings.ReplaceAll(line, `"`, "'")
	if r := []rune(line); len(r) > workerNameMax {
		return strings.TrimSpace(string(r[:workerNameMax-1])) + "…"
	}
	return line
}

// loadParentTab reads the calling agent's tab, workspace, directory and latest status. Its directory is the one it
// reports, or its block's cmd:cwd before it has reported one.
func loadParentTab(ctx context.Context, fromORef string) (*parentTab, error) {
	oref, err := waveobj.ParseORef(fromORef)
	if err != nil || oref.OType != waveobj.OType_Block {
		return nil, fmt.Errorf("cannot tell who is starting the worker: %q is not a block; wsh agents start runs inside an agent's terminal", fromORef)
	}
	tabId, err := wstore.DBFindTabForBlockId(ctx, oref.OID)
	if err != nil {
		return nil, fmt.Errorf("finding the tab of block %s: %w", oref.OID, err)
	}
	tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		return nil, fmt.Errorf("loading the parent's tab %s: %w", tabId, err)
	}
	if len(tab.BlockIds) == 0 {
		return nil, fmt.Errorf("the parent's tab %s has no block", tabId)
	}
	block, err := wstore.DBMustGet[*waveobj.Block](ctx, tab.BlockIds[0])
	if err != nil {
		return nil, fmt.Errorf("loading the parent's block: %w", err)
	}
	workspaceId, err := wstore.DBFindWorkspaceForTabId(ctx, tabId)
	if err != nil {
		return nil, fmt.Errorf("finding the workspace of tab %s: %w", tabId, err)
	}
	if workspaceId == "" {
		return nil, fmt.Errorf("the parent's tab %s is in no workspace", tabId)
	}
	status := orchestrate.LatestAgentStatus(block.OID, tabId)
	harness := status.Agent
	if harness == "" {
		harness = tab.Meta.GetString(metaTabHarness, "")
	}
	p := &parentTab{tab: tab, workspaceId: workspaceId, cwd: status.Cwd, facts: Parent{
		Harness: harness, Model: parentModel(harness, status), PermissionMode: status.PermissionMode,
	}}
	if p.cwd == "" {
		p.cwd = block.Meta.GetString(waveobj.MetaKey_CmdCwd, "")
	}
	if p.cwd == "" {
		return nil, fmt.Errorf("the parent reports no directory to start the worker in")
	}
	return p, nil
}

// parentModel is the model the parent runs, as a route names it. pi reports its provider apart from the model id. A
// claude status may carry no model (a Notification, the mod's own idle), and then the transcript says it.
func parentModel(harness string, status baseds.AgentStatusData) string {
	switch {
	case harness == "pi" && status.Provider != "" && status.Model != "":
		return status.Provider + "/" + status.Model
	case harness == "claude" && status.Model == "" && status.TranscriptPath != "":
		return agentsessions.LastClaudeModel(status.TranscriptPath)
	}
	return status.Model
}

// workDir is where the worker works: the parent's directory, or with a branch the worktree that branch will get.
// It creates nothing, so a refusal later leaves no worktree behind.
func workDir(ctx context.Context, parentCwd, branch string) (string, error) {
	if branch == "" {
		return parentCwd, nil
	}
	if _, err := gitinfo.HeadCommit(ctx, parentCwd); err != nil {
		return "", fmt.Errorf("--worktree needs a git repository with a commit, and %s is not one: %w", parentCwd, err)
	}
	if _, err := gitinfo.ResolveCommit(ctx, parentCwd, "refs/heads/"+branch); err == nil {
		return "", fmt.Errorf("branch %q already exists: --worktree takes a new branch", branch)
	}
	wt := gitinfo.WorktreePath(parentCwd, branch)
	if _, err := os.Stat(wt); err == nil {
		return "", fmt.Errorf("%s already exists: --worktree takes a new branch with a new worktree", wt)
	}
	return wt, nil
}

// prepareDir creates the worktree when one was asked for, and registers claude's folder trust, whose first-run
// prompt would otherwise hold an unattended start. A failure leaves no worktree.
func prepareDir(ctx context.Context, parentCwd, cwd, branch, harness string) error {
	if branch != "" {
		if _, err := gitinfo.CreateWorktree(ctx, parentCwd, branch); err != nil {
			return fmt.Errorf("creating the worktree for %s: %w", branch, err)
		}
	}
	if harness == "claude" {
		if err := jarvis.EnsureClaudeDirTrusted(cwd); err != nil {
			dropWorktree(ctx, parentCwd, branch)
			return fmt.Errorf("registering claude folder trust for %s: %w", cwd, err)
		}
	}
	return nil
}

// dropWorktree removes the worktree and new branch prepareDir created for a start that then failed, so a retry with
// the same branch is not refused (workDir). Uncancelled, like removeTab.
func dropWorktree(ctx context.Context, parentCwd, branch string) {
	if branch == "" {
		return
	}
	if err := gitinfo.RemoveWorktree(context.WithoutCancel(ctx), parentCwd, branch); err != nil {
		log.Printf("agentworker: removing the worktree for %s of a failed start: %v", branch, err)
	}
}

// workerBlockMeta is the worker block's launch meta. Unlike a run worker's it has no ARC_RUN_AGENT: a worker is an
// ordinary agent that asks in its own terminal.
func workerBlockMeta(l Launch, cwd, sessionId, prompt string) waveobj.MetaMapType {
	// non-nil even when empty: a missing agent:baseargs reads as "launched before resume support"
	baseArgs := l.BaseArgs
	if baseArgs == nil {
		baseArgs = []string{}
	}
	return waveobj.MetaMapType{
		waveobj.MetaKey_View:          "term",
		waveobj.MetaKey_Controller:    "cmd",
		waveobj.MetaKey_Cmd:           l.Bin,
		waveobj.MetaKey_CmdArgs:       FirstStartArgs(l, sessionId, prompt),
		"agent:baseargs":              baseArgs,
		waveobj.MetaKey_CmdShell:      false,
		waveobj.MetaKey_CmdJwt:        true,
		waveobj.MetaKey_CmdCwd:        cwd,
		waveobj.MetaKey_CmdKeepOnExit: true,
		waveobj.MetaKey_CmdEnv:        map[string]any{consult.PromptCacheTTLEnv: consult.ShortSessionCacheTTL},
		MetaSessionId:                 sessionId,
		MetaNoticeOwed:                true,
	}
}

// longCacheEnv is the block's cmd:env with the prompt cache at consult.LongSessionCacheTTL: a session no agent starts
// (a conductor) waits on runs that outlast the workers' short cache.
func longCacheEnv(meta waveobj.MetaMapType) map[string]any {
	env := map[string]any{}
	maps.Copy(env, meta.GetMap(waveobj.MetaKey_CmdEnv))
	env[consult.PromptCacheTTLEnv] = consult.LongSessionCacheTTL
	return env
}

// abandon undoes an admitted start that failed before its process ran.
func abandon(ctx context.Context, claim *memgate.Claim, workspaceId, tabId string) {
	claim.Release()
	removeTab(ctx, workspaceId, tabId)
}

// removeTab deletes a worker's tab that never started. Uncancelled, since an expired ctx is one way to get here.
func removeTab(ctx context.Context, workspaceId, tabId string) {
	if _, err := wcore.DeleteTab(context.WithoutCancel(ctx), workspaceId, tabId, false); err != nil {
		log.Printf("agentworker: removing the tab %s of a refused start: %v", tabId, err)
	}
}
