// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"errors"
	"fmt"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentctl"
	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/agentsessions"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/brainstormcheck"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	// idleSweepEvery is how often the sweep looks for workers idle past their prompt cache's lifetime.
	idleSweepEvery = time.Minute
	// stoppedTabTTL is how long a stopped worker's tab stays after its last transcript write: long enough for the
	// parent's read and a follow-up, short enough that finished workers do not pile up in the tree.
	stoppedTabTTL = time.Hour
	// answerWait bounds the wait for a worker's answer to reach its transcript before its notice and stop: claude
	// writes it after its Stop hooks, so a stop on the Stop hook's idle lost it (live check 2026-11-23), and a turn
	// that ended without text never writes one.
	answerWait = 30 * time.Second
	answerPoll = 250 * time.Millisecond
	// metaNoticeExited is block meta written with MetaNoticeHeld: the held notice is for a worker whose process exited.
	metaNoticeExited = "agent:noticeexited"
	// metaAdoptedTs is tab meta: when a new conductor took the worker over (AdoptWorkers), in UnixMilli. It hears of the
	// worker's answer only then, so its time to read it counts from there.
	metaAdoptedTs = "agent:adoptedts"
)

func init() {
	jarvis.AgentExitHook = onAgentExit
}

var (
	// lifeMu serializes every decision below: an idle report, a stop's re-check and an exit can race over the same
	// owed notice, which must go out once.
	lifeMu sync.Mutex
	// openTurns holds, per worker block that reported working since its last turn end, when that turn opened. A launch
	// reports idle before its first turn opens (claude's SessionStart, pi's session_start), and that idle is not an
	// answer.
	openTurns = map[string]int64{}
	// endedTurns holds, per worker block waiting for its answer, when its latest ended turn opened, so a wait for an
	// older turn's answer leaves the settle to the newer one.
	endedTurns = map[string]int64{}
	// lastTurns holds, per worker block, when its latest ended turn opened. It outlives the settle, since a held
	// notice raises as an orphan only at its parent's close, and an answer older than that turn is not its answer.
	lastTurns = map[string]int64{}
	// standingBy holds, per worker block whose settle waits on a background task it started, when the settle found it
	// running. The task's finish opens the turn that answers, and that turn may report no working status of its own,
	// so the worker's next idle ends a turn too.
	standingBy = map[string]int64{}
	// standByTold marks a worker block standing by whose parent was sent its stand-by notice for the current turn, so
	// it is sent once, and the parent may close the worker while its task runs.
	standByTold = map[string]bool{}
	// absorbExit marks a block whose running process a stop ended: that process's exit can be heard after a resume or
	// a restart re-armed the block, and must not disarm the new session. Taken by that one exit.
	absorbExit = map[string]bool{}
)

// seams for tests, which run no processes
var (
	shellRunning = func(blockId string) bool {
		rs := blockcontroller.GetBlockControllerRuntimeStatus(blockId)
		return rs != nil && rs.ShellProcStatus == blockcontroller.Status_Running
	}
	deliverNotice = orchestrate.SendToSession
	now           = time.Now
	sleep         = time.Sleep
	goSettle      = func(settle func()) { go settle() }
)

// ConductorNotice, when set (by pkg/conductor, which imports this package), is offered every worker's notice before
// it is typed or held: true means the parent is a conductor that took it as owed, to restart for it or type it once
// its session takes text, which a booting one does not. Called under lifeMu, so it must not resume the parent itself.
var ConductorNotice func(ctx context.Context, parentTabId, notice string) bool

// InitiativeTakes and InitiativeNotice, when set (by pkg/conductor), stand in for the parent of a conductor's worker (one
// stamped MetaWorkerInitiative) whose conductor's tab is gone: whether its initiative still takes its notices, and the
// hand-over of one, true when the initiative owes it to its next conductor. Called under lifeMu.
var (
	InitiativeTakes  func(ctx context.Context, worker *waveobj.Tab) bool
	InitiativeNotice func(ctx context.Context, worker *waveobj.Tab, notice string) bool
)

// InitiativeOwes, when set (by pkg/conductor), reports a worker whose notice its initiative still owes to its next
// conductor. The notice only names the tab to read the answer in, so no sweep closes that tab. Called under lifeMu.
var InitiativeOwes func(ctx context.Context, worker *waveobj.Tab) bool

// WorkFinished, when set (by pkg/conductor), reports a worker whose parent has settled the work it was started for,
// so the stopped sweep closes its tab without waiting out stoppedTabTTL. Called under lifeMu.
var WorkFinished func(ctx context.Context, tab *waveobj.Tab) bool

// WorkerEnded, when set (by pkg/conductor), hears a conductor's worker (one stamped MetaWorkerInitiative) settle:
// outcome jarvis.WorkerEnd_Done when its notice was delivered, held or owed to its initiative, jarvis.WorkerEnd_Exited
// when its process exited on its own first, jarvis.WorkerEnd_Orphaned when neither its parent nor its initiative was left
// to hear it, and answer its turn's answer, "" when none was
// readable. Called under lifeMu.
var WorkerEnded func(ctx context.Context, tab *waveobj.Tab, outcome, answer string)

// NoteStatus applies an agent's status report to the workers: a worker idle after its parent's turn notifies the
// parent and stops once its answer is written, and a parent whose agent runs receives the notices held for it.
func NoteStatus(ctx context.Context, data *baseds.AgentStatusData) {
	if data == nil || data.ORef == "" {
		return
	}
	tab, blockId := resolveAgent(ctx, data.ORef)
	if tab == nil {
		return
	}
	lifeMu.Lock()
	noteJobWaitLocked(blockId, data)
	if !data.Ended && shellRunning(blockId) {
		deliverHeldLocked(ctx, tab.OID, blockId)
		jobLinesOnRunLocked(ctx, tab, blockId)
	}
	opened, ended := int64(0), false
	if ParentOf(tab) != "" {
		opened, ended = turnEnded(blockId, data)
	}
	lifeMu.Unlock()
	if endsTurn(data) {
		jobs.Detach(ctx, tab.OID)
	}
	if ended {
		tabId, transcript, harness := tab.OID, data.TranscriptPath, tab.Meta.GetString(metaTabHarness, data.Agent)
		goSettle(func() { settleAfterAnswer(tabId, blockId, transcript, harness, opened) })
	}
}

// endsTurn reports a status that ends any agent's turn, open or not: its attached jobs then go background, since a
// worker that ends its turn has stopped waiting on them. The idle rule is turnEnded's.
func endsTurn(data *baseds.AgentStatusData) bool {
	return data.Ended || (data.State == baseds.AgentState_Idle && data.Hook != baseds.AgentHook_SessionStart)
}

// turnEnded reports whether the status ends the worker's open turn, and when that turn opened.
func turnEnded(blockId string, data *baseds.AgentStatusData) (opened int64, ended bool) {
	switch data.State {
	case baseds.AgentState_Working:
		if _, open := openTurns[blockId]; !open {
			openTurns[blockId] = data.Ts
			delete(standByTold, blockId)
		}
	case baseds.AgentState_Idle:
		// a mid-turn compaction's SessionStart does not end the turn
		if data.Hook == baseds.AgentHook_SessionStart {
			return 0, false
		}
		opened, open := openTurns[blockId]
		if !open {
			since, standing := standingBy[blockId]
			if !standing {
				return 0, false
			}
			delete(standingBy, blockId)
			delete(standByTold, blockId)
			opened = since
		}
		delete(openTurns, blockId)
		endedTurns[blockId] = opened
		lastTurns[blockId] = opened
		return opened, true
	}
	return 0, false
}

// settleAfterAnswer settles a worker whose turn opened at opened has ended, once its answer is in its transcript, so
// the parent's `wsh agents read` finds it. A turn the worker opened meanwhile settles at its own end.
func settleAfterAnswer(tabId, blockId, transcript, harness string, opened int64) {
	if transcript == "" {
		transcript = blockTranscript(blockId)
	}
	awaitAnswer(transcript, harness, opened)
	ctx, cancel := context.WithTimeout(context.Background(), dbTimeout)
	defer cancel()
	lifeMu.Lock()
	defer lifeMu.Unlock()
	if _, open := openTurns[blockId]; open || endedTurns[blockId] != opened {
		return
	}
	delete(endedTurns, blockId)
	tab, _ := loadTab(ctx, tabId)
	if tab == nil {
		return
	}
	settleLocked(ctx, tab, blockId)
}

// awaitAnswer returns once the transcript holds an answer written at or after opened that ended its turn, or
// answerWait has passed: a line said before a tool call is written long before the turn's answer.
func awaitAnswer(transcript, harness string, opened int64) {
	if transcript == "" {
		return
	}
	for deadline := now().Add(answerWait); now().Before(deadline); sleep(answerPoll) {
		if ts, ended := agentsessions.LastAnswerEnded(transcript, harness); ended && ts >= opened {
			return
		}
	}
}

func blockTranscript(blockId string) string {
	ctx, cancel := context.WithTimeout(context.Background(), dbTimeout)
	defer cancel()
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil {
		return ""
	}
	return block.Meta.GetString(waveobj.MetaKey_AgentTranscriptPath, "")
}

// settleLocked sends an idle worker's owed notice (notifyParentLocked) and stops it, once no worker of its own and no
// background task it started still runs: a stopped worker would have no process to receive their notices, and a stop
// kills its tasks. A worker with a plain job of its own running is parked: its notice stays owed for the turn the job's
// line opens. A conductor's worker owes one for a turn the user opened too.
func settleLocked(ctx context.Context, tab *waveobj.Tab, blockId string) {
	delete(standingBy, blockId)
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil {
		logErr("loading worker block %s: %v", blockId, err)
		return
	}
	if !noticeOwedLocked(ctx, tab, block) || hasRunningChild(ctx, tab.OID) || jobRunning(ctx, tab.OID) {
		return
	}
	if backgroundTasksRunning(tab, block) {
		standingBy[blockId] = now().UnixMilli()
		return
	}
	notifyParentLocked(ctx, tab, block, false)
}

// notifyParentLocked clears a worker's owed notice and sends it to its parent, a conductor's through ConductorNotice, or
// holds it for a parent with no process or with a prompt open. With the parent gone it owes the notice to the worker's
// initiative, or raises the worker as an orphan when none takes it. Then it stops the worker; a held one stays until its
// notice goes out, unless its process exited, which exited says. The exited notice tells the parent the turn never ended.
func notifyParentLocked(ctx context.Context, tab *waveobj.Tab, block *waveobj.Block, exited bool) {
	if err := SetNoticeOwed(ctx, block.OID, false); err != nil {
		logErr("clearing the owed notice of worker %s: %v", tab.OID, err)
		return
	}
	parentId := ParentOf(tab)
	parentTab, parentBlock := loadTab(ctx, parentId)
	if parentGone(parentTab, parentId) {
		settleParentlessLocked(ctx, tab, block, exited)
		if err := stopLocked(ctx, tab.OID, false); err != nil {
			logErr("stopping worker %s, whose parent is gone: %v", tab.OID, err)
		}
		return
	}
	endedLocked(ctx, tab, block, endOutcome(exited))
	canType := agentLive(parentTab.OID, parentBlock) && !promptOpen(parentTab.OID, parentBlock)
	if !sendNoticeLocked(ctx, tab, block, parentTab.OID, parentBlock, workerNotice(exited), canType) {
		held := waveobj.MetaMapType{MetaNoticeHeld: true, metaNoticeExited: exited}
		if _, err := wstore.UpdateObjectMeta(ctx, waveobj.MakeORef(waveobj.OType_Block, block.OID), held, false); err != nil {
			logErr("holding the notice of worker %s: %v", tab.OID, err)
		}
		if !exited {
			return
		}
	}
	// a parent just handed a turn re-checks at that turn's end
	if err := stopLocked(ctx, tab.OID, false); err != nil {
		logErr("stopping worker %s after its notice: %v", tab.OID, err)
	}
}

// noticeText words a notice: agentmsg.WorkerNotice, WorkerExitNotice or WorkerStandingByNotice.
type noticeText = func(workerName, workerTabId string, said []string) string

func workerNotice(exited bool) noticeText {
	if exited {
		return agentmsg.WorkerExitNotice
	}
	return agentmsg.WorkerNotice
}

func endOutcome(exited bool) string {
	if exited {
		return jarvis.WorkerEnd_Exited
	}
	return jarvis.WorkerEnd_Done
}

// endedLocked tells WorkerEnded that a conductor's worker settled with outcome; its answer is read only for one.
func endedLocked(ctx context.Context, tab *waveobj.Tab, block *waveobj.Block, outcome string) {
	if WorkerEnded == nil || !tab.Meta.HasKey(MetaWorkerInitiative) {
		return
	}
	WorkerEnded(ctx, tab, outcome, turnAnswer(tab, block))
}

// deliverHeldLocked hands a parent whose agent runs every notice held for it, unless a prompt is open in it, and stops
// each of those workers that still runs and is idle.
func deliverHeldLocked(ctx context.Context, parentTabId, parentBlock string) {
	if promptOpen(parentTabId, parentBlock) {
		return
	}
	for _, child := range childTabs(ctx, parentTabId) {
		blockId := child.BlockIds[0]
		block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
		if err != nil || block == nil || !block.Meta.GetBool(MetaNoticeHeld, false) {
			continue
		}
		if err := setBlockMeta(ctx, blockId, MetaNoticeHeld, false); err != nil {
			logErr("clearing the held notice of worker %s: %v", child.OID, err)
			continue
		}
		handHeldLocked(ctx, child, block, func(notice noticeText) bool {
			return sendNoticeLocked(ctx, child, block, parentTabId, parentBlock, notice, true)
		})
		if idleAndStoppable(child, block) {
			if err := stopLocked(ctx, child.OID, false); err != nil {
				logErr("stopping worker %s after its held notice: %v", child.OID, err)
			}
		}
	}
}

// handHeldLocked hands a worker's held notice over through send, and reports whether send took it.
func handHeldLocked(ctx context.Context, tab *waveobj.Tab, block *waveobj.Block, send func(notice noticeText) bool) bool {
	// the words this notice quotes may have opened the turn now running, whose end is still to tell of
	userMidTurn := turnUnsettled(tab.OID, block.OID) && owesForUser(ctx, tab, block)
	if !send(workerNotice(block.Meta.GetBool(metaNoticeExited, false))) {
		return false
	}
	if userMidTurn {
		if err := SetNoticeOwed(ctx, block.OID, true); err != nil {
			logErr("recording the notice worker %s owes for the user's running turn: %v", tab.OID, err)
		}
	}
	return true
}

// StopWorker disarms a worker's block and ends its process; its tab stays (cmd:keeponexit) and its claim is released
// when the job closes. A parent worker left idle with no worker of its own running then settles.
func StopWorker(ctx context.Context, tabId string) error {
	lifeMu.Lock()
	defer lifeMu.Unlock()
	return stopLocked(ctx, tabId, true)
}

func stopLocked(ctx context.Context, tabId string, recheckParent bool) error {
	_, blockId := loadTab(ctx, tabId)
	running := blockId != "" && shellRunning(blockId)
	// a disarm, not a stop: a parked worker's owned job runs on, and its line resumes the worker
	if err := jarvis.DisarmRunWorker(ctx, waveobj.MakeORef(waveobj.OType_Tab, tabId).String()); err != nil {
		return fmt.Errorf("stopping worker %s: %w", tabId, err)
	}
	if running {
		absorbExit[blockId] = true
	}
	// a turn cut off here never ends, so a resume's first working report must open a fresh one, or its settle takes
	// the dead turn's text as its answer; endedTurns stays, so a settle already waiting on an answer still delivers.
	// the stop kills its tasks too, and its exit is absorbed before onAgentExit would drop the stand-by
	if blockId != "" {
		delete(openTurns, blockId)
		delete(standingBy, blockId)
		delete(standByTold, blockId)
	}
	if recheckParent {
		recheckParentLocked(ctx, tabId)
	}
	return nil
}

// recheckParentLocked settles a stopped worker's parent as if it had just gone idle, when it is an idle worker whose
// turn is settled: one mid-turn behind a SessionStart idle, or waiting on its answer, settles at that turn's end.
func recheckParentLocked(ctx context.Context, childTabId string) {
	child, _ := loadTab(ctx, childTabId)
	if child == nil {
		return
	}
	parent, parentBlock := loadTab(ctx, ParentOf(child))
	if parent == nil || ParentOf(parent) == "" {
		return
	}
	if orchestrate.LatestAgentStatus(parentBlock, parent.OID).State != baseds.AgentState_Idle || turnUnsettled(parent.OID, parentBlock) {
		return
	}
	settleLocked(ctx, parent, parentBlock)
}

// BackgroundEndedSilently settles a worker standing by on background work that ended without sending it a line (a
// failed builder check): no turn will come to end its stand-by. One whose turn is open settles at that turn's end.
func BackgroundEndedSilently(ctx context.Context, tabId string) {
	lifeMu.Lock()
	defer lifeMu.Unlock()
	tab, blockId := loadTab(ctx, tabId)
	if tab == nil {
		return
	}
	if _, standing := standingBy[blockId]; !standing {
		return
	}
	if _, open := openTurns[blockId]; open {
		return
	}
	settleLocked(ctx, tab, blockId)
}

// onAgentExit disarms a worker whose process exited on its own, so a terminal remount never replays its first prompt;
// one that owes its notice (a failed launch, a crash) tells its parent it exited, since no turn end will settle it.
// The exit of a process a stop here ended is absorbed: that stop settled its parent, and a resume may have re-armed
// the block since. Any exit, absorbed or not, ends the process's waits on its attached jobs.
func onAgentExit(ctx context.Context, tabId, blockId string) {
	// outside lifeMu, which routing an awaited line takes
	jobs.Detach(ctx, tabId)
	lifeMu.Lock()
	defer lifeMu.Unlock()
	if absorbExit[blockId] {
		delete(absorbExit, blockId)
		return
	}
	// this process has exited, so a stop below has no exit left to absorb
	defer delete(absorbExit, blockId)
	markUserKilledLocked(ctx, tabId, blockId)
	// its tasks died with it
	delete(standingBy, blockId)
	delete(standByTold, blockId)
	tab, _ := loadTab(ctx, tabId)
	// a conductor, the one session no agent starts, resumes like a worker and replays like one
	if tab == nil || (ParentOf(tab) == "" && !tab.Meta.HasKey(waveobj.MetaKey_SessionConductor)) {
		return
	}
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil || block.Meta.GetString(waveobj.MetaKey_Controller, "") == "" {
		return
	}
	if noticeOwedLocked(ctx, tab, block) {
		notifyParentLocked(ctx, tab, block, true)
		return
	}
	if err := stopLocked(ctx, tabId, true); err != nil {
		logErr("disarming exited worker %s: %v", tabId, err)
	}
}

// StartIdleSweep stops, each minute, every running worker idle for its prompt cache's lifetime with no notice owed
// (unless it is parked on its job) and no worker of its own running: past that a resume costs no more than staying
// alive. Before that, an agent waiting on a plain job is compacted (compactWaitingLocked), and one waiting on its
// background owned job hears its progress (sweepProgress, on its own shorter tick).
func StartIdleSweep(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(idleSweepEvery)
		defer ticker.Stop()
		progress := time.NewTicker(progressSweepEvery)
		defer progress.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				sweepIdle(ctx)
				sweepStopped(ctx)
			case <-progress.C:
				sweepProgress(ctx)
			}
		}
	}()
}

func sweepIdle(ctx context.Context) {
	lifeMu.Lock()
	defer lifeMu.Unlock()
	tabs, err := wstore.DBGetAllObjsByType[*waveobj.Tab](ctx, waveobj.OType_Tab)
	if err != nil {
		logErr("idle sweep: loading tabs: %v", err)
		return
	}
	for _, tab := range tabs {
		if len(tab.BlockIds) == 0 {
			continue
		}
		compactWaitingLocked(ctx, tab)
		if ParentOf(tab) == "" {
			continue
		}
		tellStandingByLocked(ctx, tab)
		if !idleTooLong(ctx, tab) {
			continue
		}
		if err := stopLocked(ctx, tab.OID, true); err != nil {
			logErr("idle sweep: %v", err)
		}
	}
}

// tellStandingByLocked sends the parent of a worker standing by past its prompt cache's lifetime, or its initiative once
// that conductor is gone, its stand-by notice, once per turn: the task may only poll a job that runs elsewhere for
// hours, which the parent judges, not Arc. The notice stays owed, so the task's finish still sends the usual one. A
// parent that cannot take it now is retried at the next sweep.
func tellStandingByLocked(ctx context.Context, tab *waveobj.Tab) {
	blockId := tab.BlockIds[0]
	since, standing := standingBy[blockId]
	if !standing || standByTold[blockId] || now().Sub(time.UnixMilli(since)) < orchestrate.WorkerCacheTTL {
		return
	}
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil || !backgroundTasksRunning(tab, block) {
		return
	}
	parentId := ParentOf(tab)
	parentTab, parentBlock := loadTab(ctx, parentId)
	if parentGone(parentTab, parentId) {
		standByTold[blockId] = oweInitiativeLocked(ctx, tab, block, agentmsg.WorkerStandingByNotice)
		return
	}
	canType := agentLive(parentTab.OID, parentBlock) && !promptOpen(parentTab.OID, parentBlock)
	if sendNoticeLocked(ctx, tab, block, parentTab.OID, parentBlock, agentmsg.WorkerStandingByNotice, canType) {
		standByTold[blockId] = true
	}
}

func idleTooLong(ctx context.Context, tab *waveobj.Tab) bool {
	blockId := tab.BlockIds[0]
	if !shellRunning(blockId) {
		return false
	}
	st := orchestrate.LatestAgentStatus(blockId, tab.OID)
	if st.State != baseds.AgentState_Idle || now().Sub(time.UnixMilli(st.Ts)) < orchestrate.WorkerCacheTTL {
		return false
	}
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	// a worker waiting on its background owned job is kept while its progress lines run, then parked
	if err != nil || block == nil || backgroundTasksRunning(tab, block) || hasRunningChild(ctx, tab.OID) || lineDueLocked(ctx, tab.OID, block) {
		return false
	}
	// a parked worker's notice stays owed while its process stops
	return !block.Meta.GetBool(MetaNoticeOwed, false) || jobRunning(ctx, tab.OID)
}

// sweepStopped closes the tab of each stopped worker whose work is finished, or that stopped stoppedTabTTL ago, with
// nothing left to deliver or read. Each
// close runs under resumeMu, so a message resuming the worker cannot race it, and outside lifeMu, which the tab close
// hook takes.
func sweepStopped(ctx context.Context) {
	tabs, err := wstore.DBGetAllObjsByType[*waveobj.Tab](ctx, waveobj.OType_Tab)
	if err != nil {
		logErr("stopped sweep: loading tabs: %v", err)
		return
	}
	for _, tab := range tabs {
		if ParentOf(tab) == "" || len(tab.BlockIds) == 0 {
			continue
		}
		closeIfExpired(ctx, tab.OID)
	}
}

func closeIfExpired(ctx context.Context, tabId string) {
	resumeMu.Lock()
	defer resumeMu.Unlock()
	lifeMu.Lock()
	tab, blockId := loadTab(ctx, tabId)
	expired := tab != nil && closable(ctx, tab, blockId)
	lifeMu.Unlock()
	if !expired {
		return
	}
	if err := deleteWorkerTab(ctx, tabId); err != nil && !errors.Is(err, errTabViewed) {
		logErr("stopped sweep: %v", err)
	}
}

// CloseWorker closes a worker's tab for its parent, which is finished with it: the stopped sweep's checks without
// its wait. The error says why the tab stays.
func CloseWorker(ctx context.Context, tabId string) error {
	resumeMu.Lock()
	defer resumeMu.Unlock()
	lifeMu.Lock()
	err := stopToldStandByLocked(ctx, tabId)
	why := ""
	if err == nil {
		why = closeWorkerBlocker(ctx, tabId)
	}
	lifeMu.Unlock()
	if err != nil {
		return err
	}
	if why != "" {
		return fmt.Errorf("worker %s stays open: %s", tabId, why)
	}
	return deleteWorkerTab(ctx, tabId)
}

// stopToldStandByLocked ends a worker standing by whose parent had its stand-by notice, so its close goes ahead: its
// turn is recorded ended, its owed notice dropped, and the stop kills its background task. Any other worker is left
// to closeWorkerBlocker. A tab the user views is refused before the stop, which the close would refuse after it.
func stopToldStandByLocked(ctx context.Context, tabId string) error {
	tab, blockId := loadTab(ctx, tabId)
	if tab == nil || !standByTold[blockId] {
		return nil
	}
	if _, standing := standingBy[blockId]; !standing || len(childTabs(ctx, tabId)) > 0 {
		return nil
	}
	if ViewedTab() == tabId {
		return fmt.Errorf("worker %s stays open: %w", tabId, errTabViewed)
	}
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil {
		return fmt.Errorf("worker %s stays open: its block %s cannot be read: %v", tabId, blockId, err)
	}
	endedLocked(ctx, tab, block, jarvis.WorkerEnd_Done)
	if err := SetNoticeOwed(ctx, blockId, false); err != nil {
		return fmt.Errorf("clearing the owed notice of worker %s: %w", tabId, err)
	}
	return stopLocked(ctx, tabId, true)
}

func closeWorkerBlocker(ctx context.Context, tabId string) string {
	tab, blockId := loadTab(ctx, tabId)
	if tab == nil {
		return "its tab is gone"
	}
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil {
		return fmt.Sprintf("its block %s cannot be read: %v", blockId, err)
	}
	if why := closeBlocker(tab, block); why != "" {
		return why
	}
	if jobRunning(ctx, tabId) {
		return jobKeepsTab
	}
	if len(childTabs(ctx, tabId)) > 0 {
		return "it has worker tabs of its own; close those first"
	}
	return ""
}

var errTabViewed = errors.New("the user is viewing its tab")

// jobKeepsTab is why a worker parked on a plain job of its own keeps its tab: the job's line resumes it there.
const jobKeepsTab = "a job it started still runs; its line resumes the worker in this tab"

// viewedTab is the tab the Agent surface shows. The cockpit shows agents in place and never moves the workspace's
// active tab, so it reports its focus here; memory only, since a restarted wavesrv hears it again on the next focus.
var viewedTab atomic.Value

// SetViewedTab records the tab the Agent surface shows, "" for none.
func SetViewedTab(tabId string) {
	viewedTab.Store(tabId)
}

// ViewedTab is the tab the Agent surface shows, "" until a frontend reports one.
func ViewedTab() string {
	viewed, _ := viewedTab.Load().(string)
	return viewed
}

// deleteWorkerTab closes a worker's tab, unless the user is looking at it.
// Called under resumeMu and outside lifeMu, which the tab close hook takes.
func deleteWorkerTab(ctx context.Context, tabId string) error {
	if ViewedTab() == tabId {
		return fmt.Errorf("worker %s stays open: %w", tabId, errTabViewed)
	}
	workspaceId, err := wstore.DBFindWorkspaceForTabId(ctx, tabId)
	if err != nil {
		return fmt.Errorf("finding the workspace of worker %s: %w", tabId, err)
	}
	if _, err := wcore.DeleteTab(ctx, workspaceId, tabId, false); err != nil {
		return fmt.Errorf("closing worker %s: %w", tabId, err)
	}
	return nil
}

// closable reports whether nothing keeps a worker's tab (closeBlocker, or a notice its initiative still owes), no job it
// started runs, no worker tab of its own needs it, and either its work is finished or it last wrote its transcript, and
// any new conductor took it over, stoppedTabTTL ago.
func closable(ctx context.Context, tab *waveobj.Tab, blockId string) bool {
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil || closeBlocker(tab, block) != "" || jobRunning(ctx, tab.OID) {
		return false
	}
	if InitiativeOwes != nil && InitiativeOwes(ctx, tab) {
		return false
	}
	if WorkFinished == nil || !WorkFinished(ctx, tab) {
		written, ok := lastTranscriptWrite(block)
		adopted := time.UnixMilli(int64(tab.Meta.GetFloat(metaAdoptedTs, 0)))
		if !ok || now().Sub(written) < stoppedTabTTL || now().Sub(adopted) < stoppedTabTTL {
			return false
		}
	}
	return len(childTabs(ctx, tab.OID)) == 0
}

// closeBlocker is why a worker's tab must stay, "" when nothing in its own state keeps it: it still runs (a stop
// also ends its background tasks), or its notice is owed or held, or its orphan answer is unacknowledged. Its worker
// tabs are left to the caller, since finding them is a query.
func closeBlocker(tab *waveobj.Tab, block *waveobj.Block) string {
	switch {
	case tab.Meta.HasKey(jarvis.MetaWorkerOrphaned):
		return "its answer was raised as an orphan and is not acknowledged"
	case block.Meta.GetString(waveobj.MetaKey_Controller, "") != "":
		return "it is still running; it stops once its notice reaches you"
	case block.Meta.GetBool(MetaNoticeOwed, false):
		return "its notice to you is still owed"
	case block.Meta.GetBool(MetaNoticeHeld, false):
		return "its notice to you is held for delivery"
	}
	return ""
}

// backgroundTasksRunning reports whether the worker started background work that is still running and will open a
// turn when it finishes: a builder check or judge Arc runs for it, or a background shell task or monitor its
// transcript shows. A worker whose transcript is unknown has no shell task to wait on.
func backgroundTasksRunning(tab *waveobj.Tab, block *waveobj.Block) bool {
	if brainstormcheck.SessionReading(tab.Meta) {
		return true
	}
	transcript := block.Meta.GetString(waveobj.MetaKey_AgentTranscriptPath, "")
	if transcript == "" {
		return false
	}
	return agentsessions.RunningBackgroundTasks(transcript, tab.Meta.GetString(metaTabHarness, ""), now()) > 0
}

// BackgroundTasksRunning reports whether background work the agent started still runs, as backgroundTasksRunning.
func BackgroundTasksRunning(tab *waveobj.Tab, block *waveobj.Block) bool {
	return backgroundTasksRunning(tab, block)
}

// WorkerTabs are the worker tabs whose parent is tabId, each with a block.
func WorkerTabs(ctx context.Context, tabId string) []*waveobj.Tab {
	return childTabs(ctx, tabId)
}

func hasRunningChild(ctx context.Context, tabId string) bool {
	for _, child := range childTabs(ctx, tabId) {
		if shellRunning(child.BlockIds[0]) {
			return true
		}
	}
	return false
}

// childTabs are the worker tabs whose parent is tabId, each with a block. Found by query, not by loading every tab:
// each tab close runs this, and the boot sweep closes hundreds.
func childTabs(ctx context.Context, tabId string) []*waveobj.Tab {
	ids, err := wstore.WithReadTxRtn(ctx, func(tx *wstore.TxWrap) ([]string, error) {
		var ids []string
		tx.Select(&ids, `SELECT oid FROM db_tab WHERE json_extract(data, ?) = ?`, `$.meta."`+MetaParentTab+`"`, tabId)
		return ids, tx.Err
	})
	if err != nil {
		logErr("finding the workers of tab %s: %v", tabId, err)
		return nil
	}
	return loadWorkerTabs(ctx, ids)
}

// loadWorkerTabs loads the tabs of ids that still exist and have a block.
func loadWorkerTabs(ctx context.Context, ids []string) []*waveobj.Tab {
	var out []*waveobj.Tab
	for _, id := range ids {
		tab, err := wstore.DBGet[*waveobj.Tab](ctx, id)
		if err != nil {
			logErr("loading worker tab %s: %v", id, err)
			continue
		}
		if tab != nil && len(tab.BlockIds) > 0 {
			out = append(out, tab)
		}
	}
	return out
}

// agentLive reports whether a parent has an agent to receive a notice: its shell runs and its agent has not quit back
// to a shell, where a typed notice would run as a command.
func agentLive(tabId, blockId string) bool {
	return shellRunning(blockId) && !orchestrate.LatestAgentStatus(blockId, tabId).Ended
}

// promptOpen reports a permission prompt, dialog or question open in an agent with no mod stream to take text past
// it: a typed notice's Enter would answer it. The check `wsh agents send` makes (agentsState).
func promptOpen(tabId, blockId string) bool {
	if agentctl.Has(blockId) {
		return false
	}
	if _, asking := agentask.GlobalRegistry.Get(waveobj.MakeORef(waveobj.OType_Block, blockId).String()); asking {
		return true
	}
	state := orchestrate.LatestAgentStatus(blockId, tabId).State
	return state == baseds.AgentState_Asking || state == baseds.AgentState_Waiting
}

// resolveAgent is the tab and agent block a status names, by block or by tab; a nil tab when either is gone.
func resolveAgent(ctx context.Context, orefStr string) (*waveobj.Tab, string) {
	oref, err := waveobj.ParseORef(orefStr)
	if err != nil {
		return nil, ""
	}
	switch oref.OType {
	case waveobj.OType_Block:
		tabId, err := wstore.DBFindTabForBlockId(ctx, oref.OID)
		if err != nil {
			return nil, ""
		}
		tab, _ := loadTab(ctx, tabId)
		return tab, oref.OID
	case waveobj.OType_Tab:
		return loadTab(ctx, oref.OID)
	}
	return nil, ""
}

// loadTab is a tab and its agent block, a nil tab when it is gone or has no block.
func loadTab(ctx context.Context, tabId string) (*waveobj.Tab, string) {
	if tabId == "" {
		return nil, ""
	}
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		logErr("loading tab %s: %v", tabId, err)
		return nil, ""
	}
	if tab == nil || len(tab.BlockIds) == 0 {
		return nil, ""
	}
	return tab, tab.BlockIds[0]
}

func setBlockMeta(ctx context.Context, blockId, key string, val any) error {
	_, err := wstore.UpdateObjectMeta(ctx, waveobj.MakeORef(waveobj.OType_Block, blockId), waveobj.MetaMapType{key: val}, false)
	return err
}

func logErr(format string, args ...any) {
	log.Printf("agentworker: "+format+"\n", args...)
}
