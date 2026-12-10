// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"fmt"
	"log"
	"maps"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// startAgentTab starts a worker's process. A var so tests need no pty.
var startAgentTab = jarvis.StartAgentTab

// SetStartForTest replaces the process start for tests in other packages and returns the restore func.
func SetStartForTest(start func(ctx context.Context, tabId, blockId string) error) (restore func()) {
	prev := startAgentTab
	startAgentTab = start
	return func() { startAgentTab = prev }
}

// resumeMu serializes resumes: a forced start replaces a running process, so two messages reaching one stopped
// worker at once would start its session twice and kill the first.
var resumeMu sync.Mutex

// ResumeWorker starts a worker's process again in its own session with prompt as the turn's message, after the
// memory gate admits it. On a refusal or a failed start the worker stays stopped.
func ResumeWorker(ctx context.Context, tabId, prompt string) error {
	return resume(ctx, tabId, prompt, true)
}

// ResumeSession resumes a session StartSession opened, as ResumeWorker resumes a worker.
func ResumeSession(ctx context.Context, tabId, prompt string) error {
	return resume(ctx, tabId, prompt, false)
}

func resume(ctx context.Context, tabId, prompt string, worker bool) error {
	resumeMu.Lock()
	defer resumeMu.Unlock()
	tab, block, err := loadAgent(ctx, tabId)
	if err != nil {
		return err
	}
	if worker && ParentOf(tab) == "" {
		return fmt.Errorf("tab %s is not a worker an agent started", tabId)
	}
	if rs := blockcontroller.GetBlockControllerRuntimeStatus(block.OID); rs != nil && rs.ShellProcStatus == blockcontroller.Status_Running {
		return fmt.Errorf("worker %s is already running; send the message again", tabId)
	}
	args, err := resumeArgs(tab, block, prompt)
	if err != nil {
		return err
	}
	var env waveobj.MetaMapType
	if !worker {
		// a session started before sessions got the long cache gets it here
		env = waveobj.MetaMapType{waveobj.MetaKey_CmdEnv: longCacheEnv(block.Meta)}
	}
	return admitAndStart(ctx, tabId, block, args, env)
}

// RestartSession ends the process of a session StartSession opened, if one runs, and starts a new session in the same
// tab and block with prompt as its first message: a new session id, the first start's launch flags, through the
// memory gate. On a refusal or a failed start the tab is left stopped.
func RestartSession(ctx context.Context, tabId, prompt string) error {
	resumeMu.Lock()
	defer resumeMu.Unlock()
	tab, block, err := loadAgent(ctx, tabId)
	if err != nil {
		return err
	}
	sessionId := uuid.NewString()
	args, err := freshArgs(tab, block, sessionId, prompt)
	if err != nil {
		return err
	}
	// held from the stop through the re-arm, so the replaced process's exit is heard only after it
	lifeMu.Lock()
	defer lifeMu.Unlock()
	if shellRunning(block.OID) {
		// before the stop: the replaced session's end can be reported while the stop waits on its process
		if transcript := block.Meta.GetString(waveobj.MetaKey_AgentTranscriptPath, ""); transcript != "" {
			replacedTranscripts.Store(block.OID, transcript)
		}
		// the stop marks the replaced process's exit to be absorbed
		if err := stopLocked(ctx, tabId, false); err != nil {
			return err
		}
	}
	env := waveobj.MetaMapType{waveobj.MetaKey_CmdEnv: longCacheEnv(block.Meta)}
	if err := admitAndStart(ctx, tabId, block, args, env); err != nil {
		return err
	}
	// recorded once it runs, so a failed start leaves a resume reopening the session that exists
	if err := setBlockMeta(ctx, block.OID, MetaSessionId, sessionId); err != nil {
		logErr("recording the new session %s of %s (a resume would reopen the old one): %v", sessionId, tabId, err)
	}
	return nil
}

// replacedTranscripts holds, per block, the transcript of the running session RestartSession replaced.
var replacedTranscripts sync.Map

// ReplacedSessionEnd reports a session end from a session RestartSession replaced while it ran. Its SessionEnd hook
// can land after the new session started, and taken as the block's end it would read the running session as ended.
func ReplacedSessionEnd(data *baseds.AgentStatusData) bool {
	if !data.Ended || data.TranscriptPath == "" {
		return false
	}
	oref, err := waveobj.ParseORef(data.ORef)
	if err != nil || oref.OType != waveobj.OType_Block {
		return false
	}
	replaced, ok := replacedTranscripts.Load(oref.OID)
	return ok && replaced == data.TranscriptPath
}

// loadAgent is an agent tab and its block, refused when the block may not start where it runs.
func loadAgent(ctx context.Context, tabId string) (*waveobj.Tab, *waveobj.Block, error) {
	tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		return nil, nil, fmt.Errorf("loading worker tab %s: %w", tabId, err)
	}
	if len(tab.BlockIds) == 0 {
		return nil, nil, fmt.Errorf("worker tab %s has no block", tabId)
	}
	block, err := wstore.DBMustGet[*waveobj.Block](ctx, tab.BlockIds[0])
	if err != nil {
		return nil, nil, fmt.Errorf("loading worker block %s: %w", tab.BlockIds[0], err)
	}
	cwd := block.Meta.GetString(waveobj.MetaKey_CmdCwd, "")
	if !wavebase.SnapshotMayStart(cwd) {
		return nil, nil, fmt.Errorf("snapshot store: not resuming the worker in %q, only workers inside %s", cwd, wavebase.SnapshotScratchDir())
	}
	return tab, block, nil
}

// admitAndStart asks the memory gate for the block and starts it with args and the extra meta, releasing the claim
// when the start fails.
func admitAndStart(ctx context.Context, tabId string, block *waveobj.Block, args []string, extra waveobj.MetaMapType) error {
	claim, err := Admit(block.Meta.GetString(waveobj.MetaKey_CmdCwd, ""), tabId, memgate.RoleWorker)
	if err != nil {
		return err
	}
	if err := armAndStart(ctx, tabId, block.OID, args, extra); err != nil {
		claim.Release()
		return err
	}
	Bind(claim, block.OID)
	if err := PublishStatus(ctx, block.OID, baseds.AgentState_Working, time.Now()); err != nil {
		// the worker runs, and its own hooks report its status soon after
		log.Printf("agentworker: publishing worker %s working: %v", tabId, err)
	}
	return nil
}

// freshArgs is the command line that starts the new session sessionId with the first start's launch flags.
func freshArgs(tab *waveobj.Tab, block *waveobj.Block, sessionId, prompt string) ([]string, error) {
	// function-scoped: the start defines the package's own name for this key
	const metaBaseArgs = "agent:baseargs"
	if !block.Meta.HasKey(metaBaseArgs) {
		return nil, fmt.Errorf("session %s has no launch flags to start again with", tab.OID)
	}
	prompt, err := jarvis.LaunchPrompt(prompt, sessionId)
	if err != nil {
		return nil, err
	}
	return FirstStartArgs(Launch{BaseArgs: block.Meta.GetStringList(metaBaseArgs)}, sessionId, prompt), nil
}

// resumeArgs is the command line that reopens the worker's session with its first start's launch flags, so the
// prompt cache prefix still matches. A message too long for a command line moves to a file.
func resumeArgs(tab *waveobj.Tab, block *waveobj.Block, prompt string) ([]string, error) {
	// function-scoped: the start defines the package's own name for this key
	const metaBaseArgs = "agent:baseargs"
	sessionId := block.Meta.GetString(MetaSessionId, "")
	if sessionId == "" || !block.Meta.HasKey(metaBaseArgs) {
		return nil, fmt.Errorf("worker %s has no session to resume", tab.OID)
	}
	harness := tab.Meta.GetString(metaTabHarness, "")
	// ResumeWorkerArgs reads an empty harness as a legacy run's claude, and a worker always names its own
	if harness == "" {
		return nil, fmt.Errorf("worker %s names no harness", tab.OID)
	}
	prompt, err := jarvis.LaunchPrompt(prompt, "")
	if err != nil {
		return nil, err
	}
	args, ok := jarvis.ResumeWorkerArgs(harness, sessionId, block.Meta.GetStringList(metaBaseArgs), prompt)
	if !ok {
		return nil, fmt.Errorf("harness %q cannot resume a session", harness)
	}
	return args, nil
}

// armAndStart gives the block its controller back with the command line and the extra meta, and starts it. A failed
// start disarms the block again. Either reaches the frontend at once, so the worker's stopped mark follows it.
func armAndStart(ctx context.Context, tabId, blockId string, args []string, extra waveobj.MetaMapType) error {
	ctx, flush := jarvis.CollectUpdates(ctx)
	defer flush()
	oref := waveobj.MakeORef(waveobj.OType_Block, blockId)
	arm := waveobj.MetaMapType{waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd, waveobj.MetaKey_CmdArgs: args}
	maps.Copy(arm, extra)
	if _, err := wstore.UpdateObjectMeta(ctx, oref, arm, false); err != nil {
		return fmt.Errorf("arming worker block %s: %w", blockId, err)
	}
	startErr := startAgentTab(ctx, tabId, blockId)
	if startErr == nil {
		return nil
	}
	disarm := waveobj.MetaMapType{waveobj.MetaKey_Controller: ""}
	if _, err := wstore.UpdateObjectMeta(context.WithoutCancel(ctx), oref, disarm, false); err != nil {
		log.Printf("agentworker: disarming worker block %s after a failed start: %v", blockId, err)
	}
	return fmt.Errorf("starting worker %s: %w", tabId, startErr)
}
