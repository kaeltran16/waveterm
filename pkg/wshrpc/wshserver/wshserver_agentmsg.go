// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"
	"log"
	"os"
	"path"
	"slices"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentctl"
	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/agentsessions"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/brainstormcheck"
	"github.com/wavetermdev/waveterm/pkg/conductor"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// the harnesses whose sessions are agents here; a codex session cannot be messaged.
var agentHarnesses = map[string]bool{"claude": true, "pi": true}

// agentTabFacts is what the roster reads about one tab before deciding whether it is a live agent.
type agentTabFacts struct {
	Tab          *waveobj.Tab
	BlockId      string // the tab's first block, where its agent runs
	ProjectPath  string // the session's directory, as its repository's main checkout
	ShellRunning bool
	Status       baseds.AgentStatusData
	OpenAsk      bool
	HasStream    bool
	ParentTab    string // the parent's tab id, for a worker an agent started
}

// agentRosterFacts holds tabs, runs and channels shared with every other reader (wstore's Shared readers): never
// modify one.
type agentRosterFacts struct {
	Tabs     []agentTabFacts
	Runs     []*waveobj.Run
	Channels []*waveobj.Channel
}

// agentRow is a roster row with what the handlers need beyond what they return.
type agentRow struct {
	wshrpc.AgentInfo
	blockId   string
	parentTab string
	status    baseds.AgentStatusData
	hasStream bool
	openAsk   bool
}

// loadAgentRosterFacts gathers every tab and what the roster needs to judge it. A var so tests script it
// without a store or a block controller.
var loadAgentRosterFacts = readAgentRosterFacts

// deliverAgentMessage hands a message to a session. A var so tests need no live session.
var deliverAgentMessage = orchestrate.SendToSession

// typeAgentMessage types the person's message from its box into a session. A var so tests need no live session.
var typeAgentMessage = orchestrate.TypeToSession

// blockTranscriptMeta is the transcript path a block's agent hook recorded on it. A var so tests need no block.
var blockTranscriptMeta = readBlockTranscriptMeta

// resumeWorker starts a stopped worker with a message as its turn's prompt. A var so tests need no process.
var resumeWorker = agentworker.ResumeWorker

// messageConductor offers a conductor a message typing could lose. A var so tests need no process.
var messageConductor = conductor.Message

// setNoticeOwed records that a worker owes its parent a notice. A var so tests need no store.
var setNoticeOwed = agentworker.SetNoticeOwed

// noteWorkerAnswered records a conductor's line to its worker on its initiative. A var so tests need no store.
var noteWorkerAnswered = conductor.WorkerAnswered

// tabAgentBlock is the block a tab's agent runs in, "" for a tab that is gone. A var so tests need no store.
var tabAgentBlock = readTabAgentBlock

// promptBlock is what decides whether a prompt can reach a block: delivery goes over a mod stream or is typed
// into a running controller, and nothing else.
type promptBlock struct {
	Stored       bool
	ShellRunning bool
	HasStream    bool
	WorkerTab    string // the block's tab, when it is a worker an agent started
	ConductorTab string // the block's tab, when it is an initiative's conductor
	// how far its claude is into its start (jarvis.ClaudeStart_*), and the folder its trust prompt asks about
	Start    string
	TrustDir string
}

// readPromptBlock reads a block's promptBlock facts. A var so tests need no store or controller.
var readPromptBlock = loadPromptBlock

func loadPromptBlock(ctx context.Context, blockId string) (promptBlock, error) {
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		return promptBlock{}, fmt.Errorf("loading block %s: %w", blockId, err)
	}
	if block == nil {
		return promptBlock{}, nil
	}
	rs := blockcontroller.GetBlockControllerRuntimeStatus(blockId)
	pb := promptBlock{
		Stored:       true,
		ShellRunning: rs != nil && rs.ShellProcStatus == blockcontroller.Status_Running,
		HasStream:    agentctl.Has(blockId),
	}
	// a worker's or conductor's agent block sits directly in its tab
	parent, err := waveobj.ParseORef(block.ParentORef)
	if err != nil || parent.OType != waveobj.OType_Tab {
		return pb, nil
	}
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, parent.OID)
	if err != nil {
		return promptBlock{}, fmt.Errorf("loading tab %s: %w", parent.OID, err)
	}
	if agentworker.ParentOf(tab) != "" {
		pb.WorkerTab = parent.OID
	}
	if tab != nil && tab.Meta.GetString(waveobj.MetaKey_SessionConductor, "") != "" {
		pb.ConductorTab = parent.OID
	}
	pb.Start, pb.TrustDir, err = jarvis.ClaudeStartOf(ctx, tab, blockId, pb.HasStream, time.Now().UnixMilli())
	if err != nil {
		return promptBlock{}, fmt.Errorf("reading how far block %s's claude is into its start: %w", blockId, err)
	}
	return pb, nil
}

// claudeStartHold is how long a message waits for a starting claude to come up before it is typed anyway, inside the
// 5 s rpc budget: a claude that reports nothing may be idle at a prompt nobody has typed into. Vars so tests need not wait.
var (
	claudeStartHold = 3 * time.Second
	claudeStartPoll = 200 * time.Millisecond
)

// awaitClaudeUp holds a message for a block whose claude is still starting, which loses text typed before its prompt is
// up, and refuses one at its folder-trust prompt, where the text would answer the prompt and Claude exit.
func awaitClaudeUp(ctx context.Context, blockId string) error {
	pb, err := readPromptBlock(ctx, blockId)
	deadline := time.Now().Add(claudeStartHold)
	for err == nil && pb.Start == jarvis.ClaudeStart_Starting && time.Now().Before(deadline) {
		select {
		case <-ctx.Done():
			return fmt.Errorf("waiting for block %s's claude to start: %w: nothing was sent", blockId, ctx.Err())
		case <-time.After(claudeStartPoll):
		}
		pb, err = readPromptBlock(ctx, blockId)
	}
	if err != nil {
		return fmt.Errorf("%w: nothing was sent", err)
	}
	if pb.Start == jarvis.ClaudeStart_Trust {
		return fmt.Errorf("EC-TRUST: Claude asks whether you trust this folder (%s): answer it in its terminal, then send again: nothing was sent", pb.TrustDir)
	}
	return nil
}

func readAgentRosterFacts(ctx context.Context) (*agentRosterFacts, error) {
	tabs, err := wstore.GetAllTabsShared(ctx)
	if err != nil {
		return nil, fmt.Errorf("loading tabs: %w", err)
	}
	runs, err := wstore.GetAllRunsShared(ctx)
	if err != nil {
		return nil, fmt.Errorf("loading runs: %w", err)
	}
	chans, err := wstore.GetChannelsShared(ctx)
	if err != nil {
		return nil, fmt.Errorf("loading channels: %w", err)
	}
	facts := &agentRosterFacts{Runs: runs, Channels: chans}
	for _, tab := range tabs {
		tf, err := readTabFacts(ctx, tab)
		if err != nil {
			return nil, err
		}
		if tf != nil {
			facts.Tabs = append(facts.Tabs, *tf)
		}
	}
	return facts, nil
}

// loadAgentTabFacts reads one tab's facts, nil for a tab that is gone. A var so tests script it as they do the roster.
var loadAgentTabFacts = readAgentTabFacts

func readAgentTabFacts(ctx context.Context, tabId string) (*agentTabFacts, error) {
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		return nil, fmt.Errorf("loading tab %s: %w", tabId, err)
	}
	if tab == nil {
		return nil, nil
	}
	return readTabFacts(ctx, tab)
}

// readTabFacts is what the roster judges tab by, nil for a tab with no block.
func readTabFacts(ctx context.Context, tab *waveobj.Tab) (*agentTabFacts, error) {
	if len(tab.BlockIds) == 0 {
		return nil, nil
	}
	blockId := tab.BlockIds[0]
	rs := blockcontroller.GetBlockControllerRuntimeStatus(blockId)
	shellRunning := rs != nil && rs.ShellProcStatus == blockcontroller.Status_Running
	status := orchestrate.LatestAgentStatus(blockId, tab.OID)
	parentTab := agentworker.ParentOf(tab)
	if parentTab != "" && !shellRunning {
		if err := stoppedWorkerStatus(ctx, tab, blockId, &status); err != nil {
			return nil, err
		}
	}
	_, openAsk := agentask.GlobalRegistry.Get(waveobj.MakeORef(waveobj.OType_Block, blockId).String())
	return &agentTabFacts{
		Tab:          tab,
		BlockId:      blockId,
		ShellRunning: shellRunning,
		ProjectPath:  jarvis.MainCheckout(status.Cwd),
		Status:       status,
		OpenAsk:      openAsk,
		HasStream:    agentctl.Has(blockId),
		ParentTab:    parentTab,
	}, nil
}

// stoppedWorkerStatus takes a stopped worker's harness, cwd and transcript from its tab and block, which outlive
// its process and an app restart, where its status events do not.
func stoppedWorkerStatus(ctx context.Context, tab *waveobj.Tab, blockId string, status *baseds.AgentStatusData) error {
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		return fmt.Errorf("loading block %s: %w", blockId, err)
	}
	if block == nil {
		return nil
	}
	if harness := tab.Meta.GetString(waveobj.MetaKey_SessionAgent, ""); harness != "" {
		status.Agent = harness
	}
	if cwd := block.Meta.GetString(waveobj.MetaKey_CmdCwd, ""); cwd != "" {
		status.Cwd = cwd
	}
	if tpath := block.Meta.GetString(waveobj.MetaKey_AgentTranscriptPath, ""); tpath != "" {
		status.TranscriptPath = tpath
	}
	return nil
}

func readTabAgentBlock(ctx context.Context, tabId string) string {
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
	if err != nil || tab == nil || len(tab.BlockIds) == 0 {
		return ""
	}
	return tab.BlockIds[0]
}

func readBlockTranscriptMeta(ctx context.Context, blockId string) (string, error) {
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		return "", fmt.Errorf("loading block %s: %w", blockId, err)
	}
	if block == nil {
		return "", nil
	}
	return block.Meta.GetString(waveobj.MetaKey_AgentTranscriptPath, ""), nil
}

// agentsState folds a session's latest status and its open ask into the three states a caller acts on. The
// ask counts on its own: a Notification a few seconds into a question reports the session as waiting. Waiting
// is a permission prompt or another dialog, which waits on the user as a question does and would take a
// typed message as its answer.
func agentsState(status string, openAsk bool) string {
	switch {
	case openAsk || status == baseds.AgentState_Asking || status == baseds.AgentState_Waiting:
		return wshrpc.AgentsState_Asking
	case status == baseds.AgentState_Idle:
		return wshrpc.AgentsState_Idle
	}
	return wshrpc.AgentsState_Working
}

// stoppedWorker is a worker an agent started whose process has stopped: a message resumes it.
func stoppedWorker(tf agentTabFacts) bool {
	return tf.ParentTab != "" && !tf.ShellRunning
}

// tabState is the state a caller acts on for a live tab.
func tabState(tf agentTabFacts) string {
	if stoppedWorker(tf) {
		return wshrpc.AgentsState_Stopped
	}
	return agentsState(tf.Status.State, tf.OpenAsk)
}

// agentNotLive is why the roster leaves a tab out, "" for a live agent. A session that reported its end
// exited back to its shell, where a typed send would land. A killed agent reports no end and still reads live.
// A stopped worker stays listed, since a message resumes it.
func agentNotLive(tf agentTabFacts) string {
	switch {
	case !tf.ShellRunning && !stoppedWorker(tf):
		return "its terminal has no running shell"
	case tf.Status.Agent == "":
		return "no claude or pi status has reached it since wavesrv started"
	case !agentHarnesses[tf.Status.Agent]:
		return fmt.Sprintf("it runs %s, and only claude and pi sessions can be messaged", tf.Status.Agent)
	case tf.Status.Ended && tf.ShellRunning:
		return "the session reported its end and its shell kept running"
	}
	return ""
}

// buildAgentRoster is the live claude and pi agent tabs, ordered by tab id.
func buildAgentRoster(facts *agentRosterFacts) []agentRow {
	var rows []agentRow
	for _, tf := range facts.Tabs {
		if agentNotLive(tf) != "" {
			continue
		}
		row := agentRow{
			AgentInfo: wshrpc.AgentInfo{
				TabId:       tf.Tab.OID,
				Name:        tf.Tab.Name,
				ProjectPath: tf.ProjectPath,
				Harness:     tf.Status.Agent,
				State:       tabState(tf),
				Cwd:         tf.Status.Cwd,
				Title:       tf.Status.Title,
			},
			blockId:   tf.BlockId,
			parentTab: tf.ParentTab,
			status:    tf.Status,
			hasStream: tf.HasStream,
			openAsk:   tf.OpenAsk,
		}
		if run := ownerRun(facts.Runs, tf.Tab.OID); run != nil {
			row.RunId = run.OID
			if run.ProjectPath != "" {
				row.ProjectPath = run.ProjectPath
			}
		}
		if ch := wstore.MatchChannelAtPath(facts.Channels, row.ProjectPath); ch != nil {
			row.Project = ch.Name
		} else if row.ProjectPath != "" {
			row.Project = path.Base(strings.TrimRight(strings.ReplaceAll(row.ProjectPath, "\\", "/"), "/"))
		}
		rows = append(rows, row)
	}
	slices.SortFunc(rows, func(a, b agentRow) int { return strings.Compare(a.TabId, b.TabId) })
	return rows
}

// ownerRun is the newest run that lists tabId as a phase worker, nil for a session no run started.
func ownerRun(runs []*waveobj.Run, tabId string) *waveobj.Run {
	var owner *waveobj.Run
	for _, run := range runs {
		if runHasWorkerTab(run, tabId) && (owner == nil || run.CreatedTs > owner.CreatedTs) {
			owner = run
		}
	}
	return owner
}

// resolveAgentTab finds the row a caller named by its tab id or a unique prefix of one.
func resolveAgentTab(rows []agentRow, tab string) (*agentRow, error) {
	tab = strings.TrimSpace(tab)
	if tab == "" {
		return nil, fmt.Errorf("a tab id is required; wsh agents list shows the live agents")
	}
	var matches []*agentRow
	for i := range rows {
		if rows[i].TabId == tab {
			return &rows[i], nil
		}
		if strings.HasPrefix(rows[i].TabId, tab) {
			matches = append(matches, &rows[i])
		}
	}
	switch len(matches) {
	case 0:
		return nil, fmt.Errorf("tab %q is not a live agent session; wsh agents list shows the live agents", tab)
	case 1:
		return matches[0], nil
	}
	names := make([]string, len(matches))
	for i, m := range matches {
		names[i] = fmt.Sprintf("%s (%s)", m.TabId, m.Name)
	}
	return nil, fmt.Errorf("tab %q matches several live agents: %s; use more of the id", tab, strings.Join(names, ", "))
}

// senderTab resolves who is sending from the block wsh runs in, so the caller cannot name itself. The block
// it returns is the tab's agent block, the one the send-back lock knows a target by.
func senderTab(facts *agentRosterFacts, fromORef string) (blockId string, tab *waveobj.Tab, err error) {
	oref, err := waveobj.ParseORef(fromORef)
	if err != nil || oref.OType != waveobj.OType_Block {
		return "", nil, fmt.Errorf("cannot tell who is sending: %q is not a block; wsh agents send runs inside an agent's terminal", fromORef)
	}
	for _, tf := range facts.Tabs {
		if slices.Contains(tf.Tab.BlockIds, oref.OID) {
			return tf.BlockId, tf.Tab, nil
		}
	}
	return "", nil, fmt.Errorf("cannot tell who is sending: block %s is in no tab", oref.OID)
}

func (ws *WshServer) AgentsListCommand(ctx context.Context) (*wshrpc.CommandAgentsListRtnData, error) {
	facts, err := loadAgentRosterFacts(ctx)
	if err != nil {
		return nil, err
	}
	rtn := &wshrpc.CommandAgentsListRtnData{Agents: []wshrpc.AgentInfo{}}
	for _, row := range buildAgentRoster(facts) {
		rtn.Agents = append(rtn.Agents, row.AgentInfo)
	}
	return rtn, nil
}

func (ws *WshServer) AgentsSendCommand(ctx context.Context, data wshrpc.CommandAgentsSendData) (*wshrpc.CommandAgentsSendRtnData, error) {
	facts, err := loadAgentRosterFacts(ctx)
	if err != nil {
		return nil, err
	}
	target, err := resolveAgentTab(buildAgentRoster(facts), data.Tab)
	if err != nil {
		return nil, err
	}
	senderBlock, sender, err := senderTab(facts, data.FromORef)
	if err != nil {
		return nil, err
	}
	if sender.OID == target.TabId {
		return nil, fmt.Errorf("tab %s is your own session; an agent cannot message itself", target.TabId)
	}
	if agentmsg.SendBackLocked(senderBlock, target.blockId) {
		return nil, fmt.Errorf("agent %q messaged you this turn and reads your reply with wsh agents read, so answer in this turn instead of sending one back", target.Name)
	}
	text := strings.TrimSpace(data.Text)
	if text == "" {
		return nil, fmt.Errorf("the message is empty")
	}
	if text == brainstormcheck.LineApproved {
		if err := refuseUnsettledApproval(facts, target); err != nil {
			return nil, err
		}
	}
	if target.State == wshrpc.AgentsState_Asking && !target.hasStream {
		return nil, fmt.Errorf("agent %q has a %s open in its terminal, and a typed message would answer it; send again once it is answered", target.Name, agentOpenPrompt(target))
	}
	// the envelope's header is one line, and a tab name is whatever the user typed
	senderName := strings.Join(strings.Fields(sender.Name), " ")
	msg := agentmsg.Envelope(senderName, sender.OID, text)
	stopped := target.State == wshrpc.AgentsState_Stopped
	err = sendToAgent(ctx, target, sender.OID, msg)
	if stopped && sentFromParent(target, sender.OID) {
		noteConductorResume(ctx, data.FromORef, target, err)
	}
	if err != nil {
		return nil, err
	}
	agentmsg.NoteSent(senderBlock, target.blockId)
	if sentFromParent(target, sender.OID) {
		noteWorkerAnswered(ctx, target.TabId, text)
	}
	return &wshrpc.CommandAgentsSendRtnData{
		TabId:   target.TabId,
		SentTs:  time.Now().UnixMilli(),
		MidTurn: !stopped && target.State != wshrpc.AgentsState_Idle,
	}, nil
}

// refuseUnsettledApproval refuses an agent's `brainstorm: approved` to a brainstorm the pane's Approve would still hold
// back. The brainstorm's agent stops on the line whatever its design holds, and what was left unsettled then waits on
// the user: initiative 6d175339's conductor approved parts its builder answers had changed. A tab with no brainstorm
// attached is no design Arc can check, so the line passes.
func refuseUnsettledApproval(facts *agentRosterFacts, target *agentRow) error {
	file := ""
	for _, tf := range facts.Tabs {
		if tf.Tab.OID == target.TabId {
			file = tf.Tab.Meta.GetString(waveobj.MetaKey_SessionBrainstorm, "")
		}
	}
	if file == "" {
		return nil
	}
	raw, err := os.ReadFile(file)
	if err != nil {
		return fmt.Errorf("reading agent %q's brainstorm to check it is settled: %w: nothing was sent", target.Name, err)
	}
	blocker, err := brainstormcheck.ApproveBlocker(raw)
	if err != nil {
		return fmt.Errorf("checking agent %q's brainstorm %s: %w: nothing was sent", target.Name, file, err)
	}
	if blocker != "" {
		return fmt.Errorf("EC-NOT-SETTLED: agent %q's design (%s) is not ready to approve: %s. Settle it, then send %q again; nothing was sent",
			target.Name, file, blocker, brainstormcheck.LineApproved)
	}
	return nil
}

// sentFromParent reports whether the sender is the tab that started the worker target.
func sentFromParent(target *agentRow, senderTabId string) bool {
	return target.parentTab != "" && target.parentTab == senderTabId
}

// sendToAgent hands msg to the target's session, resuming a stopped worker with it as the turn's prompt. A message
// from a worker's parent makes the worker owe its parent a notice when the turn ends.
func sendToAgent(ctx context.Context, target *agentRow, senderTabId, msg string) error {
	fromParent := sentFromParent(target, senderTabId)
	if target.State != wshrpc.AgentsState_Stopped {
		if err := awaitClaudeUp(ctx, target.blockId); err != nil {
			return err
		}
		if fromParent {
			if err := setNoticeOwed(ctx, target.blockId, true); err != nil {
				return fmt.Errorf("recording the notice worker %s owes: %w: nothing was sent", target.TabId, err)
			}
		}
		deliverAgentMessage(target.blockId, msg)
		return nil
	}
	if err := resumeWorker(ctx, target.TabId, msg); err != nil {
		return fmt.Errorf("resuming worker %s: %w: nothing was sent", target.TabId, err)
	}
	if fromParent {
		// the worker already runs the message, so failing the send now would have the parent send it twice
		if err := setNoticeOwed(ctx, target.blockId, true); err != nil {
			log.Printf("agents send: worker %s runs the parent's message, but its notice was not recorded as owed: %v", target.TabId, err)
		}
	}
	return nil
}

// noteConductorResume records what became of the start a conductor's message asked for its own stopped worker, as
// AgentsStartCommand does for a new one; a message from any other block records nothing. A failure is logged: the send
// went its own way already.
func noteConductorResume(ctx context.Context, fromORef string, target *agentRow, sendErr error) {
	effortOID, autonomy, err := conductorInitiative(ctx, fromORef)
	if err != nil {
		log.Printf("agents send: recording what resuming worker %s came to at the gate: %v", target.TabId, err)
		return
	}
	if !isConductorBlock(ctx, autonomy, fromORef) {
		return
	}
	switch autonomy.State {
	case waveobj.EffortAuto_Stopped, waveobj.EffortAuto_Review, waveobj.EffortAuto_Done:
		// stop and finish cleared the wait; unlike a start, a message is not refused after them, so it could set one again
		return
	}
	conductor.NoteStart(ctx, effortOID, agentworker.StartKey(target.Cwd, memgate.RoleWorker), sendErr)
}

// Claude Code's notification_type for a tool permission menu
const notificationPermissionPrompt = "permission_prompt"

// agentOpenPrompt names what an asking agent waits on the user for
func agentOpenPrompt(row *agentRow) string {
	if !row.openAsk && row.status.State == baseds.AgentState_Waiting {
		if row.status.NotificationType == notificationPermissionPrompt {
			return "permission prompt"
		}
		return "dialog"
	}
	return "question"
}

// AgentPromptCommand hands the cockpit's own prompt to a block's session. A session whose mod holds a
// control stream runs it as a prompt, leaving the composer and the human's draft alone; any other is typed.
// Queue sends it as the person's own message, which the mod holds until the turn's next step.
func (ws *WshServer) AgentPromptCommand(ctx context.Context, data wshrpc.CommandAgentPromptData) error {
	text := strings.TrimSpace(data.Text)
	if data.BlockId == "" || text == "" {
		return fmt.Errorf("a block id and a prompt are required")
	}
	if err := snapshotRefusesPrompt(ctx, data.BlockId); err != nil {
		return err
	}
	pb, err := readPromptBlock(ctx, data.BlockId)
	if err != nil {
		return fmt.Errorf("%w: nothing was sent", err)
	}
	// the session's own mod was refused it: routed again it would reach the same refusal, and typing is the input
	// that lifts it
	if data.Dropped {
		if !pb.ShellRunning {
			return fmt.Errorf("block %s has no live terminal: nothing was sent", data.BlockId)
		}
		typeAgentMessage(data.BlockId, text)
		return nil
	}
	// a stopped worker's process is gone, so its resume carries the text as the person's message
	if pb.WorkerTab != "" && !pb.ShellRunning {
		if err := resumeWorker(ctx, pb.WorkerTab, text); err != nil {
			return fmt.Errorf("resuming worker %s: %w: nothing was sent", pb.WorkerTab, err)
		}
		return nil
	}
	if pb.ConductorTab != "" {
		taken, err := messageConductor(ctx, pb.ConductorTab, text, data.Person)
		if err != nil {
			return fmt.Errorf("messaging conductor %s: %w: nothing was sent", pb.ConductorTab, err)
		}
		if taken {
			return nil
		}
		// a line may have started it since pb was read
		pb.ShellRunning = true
	}
	if err := unreachablePrompt(pb, data.BlockId); err != nil {
		return err
	}
	if err := awaitClaudeUp(ctx, data.BlockId); err != nil {
		return err
	}
	if data.Person {
		typeAgentMessage(data.BlockId, text)
		return nil
	}
	deliverAgentMessage(data.BlockId, text)
	return nil
}

// typeIntoBlock writes keystrokes to a block's pty. A var so tests need no controller.
var typeIntoBlock = func(blockId, s string) error {
	return blockcontroller.SendInput(blockId, &blockcontroller.BlockInputUnion{InputData: []byte(s)})
}

// bracketed paste markers: the TUI takes the command as one paste, not as keys
const (
	pasteStart = "\x1b[200~"
	pasteEnd   = "\x1b[201~"
)

// AgentBashCommand runs a shell command in a block's Claude session the way a person does: `!` switches its
// prompt to bash mode, the command is pasted, Enter runs it. The mod's prompt path cannot do it (it sends text to
// the model), so this needs a running shell, not a held mod stream. It returns after the writes, so a failure
// reaches the caller; Claude Code's bash mode only starts on an empty prompt, which the Rendered view leaves.
func (ws *WshServer) AgentBashCommand(ctx context.Context, data wshrpc.CommandAgentBashData) error {
	command := strings.TrimSpace(data.Command)
	if data.BlockId == "" || command == "" {
		return fmt.Errorf("a block id and a command are required")
	}
	if err := snapshotRefusesPrompt(ctx, data.BlockId); err != nil {
		return err
	}
	pb, err := readPromptBlock(ctx, data.BlockId)
	if err != nil {
		return fmt.Errorf("%w: nothing was run", err)
	}
	if !pb.Stored {
		return fmt.Errorf("block %s no longer exists: nothing was run", data.BlockId)
	}
	if !pb.ShellRunning {
		return fmt.Errorf("block %s has no running shell: nothing was run", data.BlockId)
	}
	steps := []string{"!", pasteStart + command + pasteEnd, "\r"}
	for i, s := range steps {
		if i > 0 {
			time.Sleep(agentask.KeystrokeDelay)
		}
		if err := typeIntoBlock(data.BlockId, s); err != nil {
			return fmt.Errorf("typing the command into block %s: %w", data.BlockId, err)
		}
	}
	return nil
}

// unreachablePrompt refuses a block delivery cannot reach, which would otherwise fail later in a goroutine
// that only logs: the caller would read the prompt as sent.
func unreachablePrompt(pb promptBlock, blockId string) error {
	if !pb.Stored {
		return fmt.Errorf("block %s no longer exists: nothing was sent", blockId)
	}
	if !pb.ShellRunning && !pb.HasStream {
		return fmt.Errorf("block %s has no live terminal: nothing was sent", blockId)
	}
	return nil
}

// snapshotRefusesPrompt keeps a snapshot app's prompts to agents it started in scratch: a copied agent's tab is
// a real session working in a real checkout.
func snapshotRefusesPrompt(ctx context.Context, blockId string) error {
	if !wavebase.IsSnapshot() {
		return nil
	}
	block, err := wstore.DBMustGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		return fmt.Errorf("snapshot store: not prompting block %s, its cwd is unknown: %w", blockId, err)
	}
	if cwd := block.Meta.GetString(waveobj.MetaKey_CmdCwd, ""); !wavebase.SnapshotMayStart(cwd) {
		return fmt.Errorf("snapshot store: not prompting the agent in %q, only agents inside %s", cwd, wavebase.SnapshotScratchDir())
	}
	return nil
}

func (ws *WshServer) AgentsReadCommand(ctx context.Context, data wshrpc.CommandAgentsReadData) (*wshrpc.CommandAgentsReadRtnData, error) {
	facts, err := loadAgentRosterFacts(ctx)
	if err != nil {
		return nil, err
	}
	target, err := resolveAgentTab(buildAgentRoster(facts), data.Tab)
	if err != nil {
		return nil, err
	}
	tpath, err := agentTranscriptPath(ctx, target)
	if err != nil {
		return nil, err
	}
	rtn := &wshrpc.CommandAgentsReadRtnData{TabId: target.TabId, State: target.State}
	if tpath != "" {
		rtn.Answer, rtn.AnswerTs = agentsessions.LastAnswer(tpath, target.Harness)
	}
	return rtn, nil
}

// AgentsExplainCommand is what the roster reads about a tab, live agent or not, and what it makes of it.
func (ws *WshServer) AgentsExplainCommand(ctx context.Context, data wshrpc.CommandAgentsExplainData) (*wshrpc.CommandAgentsExplainRtnData, error) {
	facts, err := loadAgentRosterFacts(ctx)
	if err != nil {
		return nil, err
	}
	tf, err := resolveFactsTab(facts.Tabs, data.Tab)
	if err != nil {
		return nil, err
	}
	rtn := &wshrpc.CommandAgentsExplainRtnData{
		TabId:        tf.Tab.OID,
		Name:         tf.Tab.Name,
		BlockId:      tf.BlockId,
		ShellRunning: tf.ShellRunning,
		HasStream:    tf.HasStream,
		OpenAsk:      tf.OpenAsk,
		Status:       tf.Status,
		NotLive:      agentNotLive(*tf),
	}
	if rtn.Live = rtn.NotLive == ""; rtn.Live {
		rtn.State = tabState(*tf)
	}
	return rtn, nil
}

// resolveFactsTab finds any tab with a block by its id or a unique prefix of one: explain answers for a
// tab the roster leaves out too.
func resolveFactsTab(tabs []agentTabFacts, tab string) (*agentTabFacts, error) {
	tab = strings.TrimSpace(tab)
	if tab == "" {
		return nil, fmt.Errorf("a tab id is required; wsh agents list shows the live agents")
	}
	var matches []*agentTabFacts
	for i := range tabs {
		if tabs[i].Tab.OID == tab {
			return &tabs[i], nil
		}
		if strings.HasPrefix(tabs[i].Tab.OID, tab) {
			matches = append(matches, &tabs[i])
		}
	}
	switch len(matches) {
	case 0:
		return nil, fmt.Errorf("no tab %q with a terminal", tab)
	case 1:
		return matches[0], nil
	}
	return nil, fmt.Errorf("tab %q matches several tabs; use more of the id", tab)
}

// agentTranscriptPath is where a session's transcript is, "" when nothing says yet: what its status
// reported, else what its hook recorded on the block, else the file its harness names by session id.
func agentTranscriptPath(ctx context.Context, row *agentRow) (string, error) {
	if row.status.TranscriptPath != "" {
		return row.status.TranscriptPath, nil
	}
	tpath, err := blockTranscriptMeta(ctx, row.blockId)
	if err != nil || tpath != "" {
		return tpath, err
	}
	return agentsessions.TranscriptForSession(agentsessions.SessionRoot(row.Harness), row.Harness, row.status.Cwd, row.status.SessionID), nil
}

// noteAgentTurnEnded opens the send-back lock of an agent that is back at its prompt.
func noteAgentTurnEnded(ctx context.Context, ev *wps.WaveEvent) {
	// events arrive over the RPC wire with Data as a raw JSON map, so decode rather than assert.
	var data baseds.AgentStatusData
	if utilfn.ReUnmarshal(&data, ev.Data) != nil {
		return
	}
	if data.State != baseds.AgentState_Idle && data.State != baseds.AgentState_Waiting {
		return
	}
	oref, err := waveobj.ParseORef(data.ORef)
	if err != nil {
		return
	}
	switch oref.OType {
	case waveobj.OType_Block:
		agentmsg.TurnEnded(oref.OID)
	case waveobj.OType_Tab:
		// the lock knows an agent by its block, which a tab-scoped reporter never names
		if blockId := tabAgentBlock(ctx, oref.OID); blockId != "" {
			agentmsg.TurnEnded(blockId)
		}
	}
}
