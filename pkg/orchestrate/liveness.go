// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"log"
	"os"
	"strings"
	"time"

	"github.com/shirou/gopsutil/v4/process"
	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentsessions"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/runroute"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// StallThreshold is how long a running child may go without a transcript write before the engine flags
// it stalled. A headless worker writes its session on every token, so silence this long means the
// child is not progressing (provider hang, dead process) — and nothing else ever notices.
const StallThreshold = 15 * time.Minute

// TurnEndedGrace is how long a worker may sit idle after its turn ends, with its run still open, before the
// engine stops counting it as working. Its `wsh jarvis complete` lands before the Stop hook fires, so this only
// covers an auto-compaction's brief idle inside a turn and hook delivery lag.
const TurnEndedGrace = 3 * time.Minute

// IdleCPUShare is the share of one core a worker's process tree must use between two samples to count as
// working. An idle claude at its prompt still ticks (about 0.5% of a core, measured 2026-09-24), so counting
// any change kept a finished worker "working" forever; a build or a test run is far above this.
const IdleCPUShare = 0.05

// FirstTokenDeadline is how long a running child may go having written NOTHING before the engine
// treats it as dead. It is separate from StallThreshold because the two measure different things:
// StallThreshold ages a transcript that stopped growing, and a child that never wrote one has no
// such clock. Shorter, because "no first token yet" resolves within seconds in the healthy case —
// the pathological one is a provider hang, where every extra minute is wasted wall time. Armed only
// for the runtimes in firstTokenRuntimes.
const FirstTokenDeadline = 5 * time.Minute

// spawnTs is when a child run started working: the earliest StartedTs across its phases. It is the
// only clock available for a child that has produced no transcript at all.
func spawnTs(run *waveobj.Run) int64 {
	if run == nil {
		return 0
	}
	var earliest int64
	for _, p := range run.Phases {
		if p.StartedTs > 0 && (earliest == 0 || p.StartedTs < earliest) {
			earliest = p.StartedTs
		}
	}
	return earliest
}

// sessionsRootFor resolves a worker runtime's transcript root (a var so tests can point the lookup at a
// temp dir). agentsessions owns where every runtime writes, so liveness asks it rather than keeping a
// second copy of those paths.
var sessionsRootFor = agentsessions.SessionRoot

// livenessRuntimes are the worker runtimes whose transcript reads as a heartbeat: an append-only JSONL
// named by the session id the worker was launched with, so the file's mtime is progress.
var livenessRuntimes = map[string]bool{"claude": true, "pi": true}

// firstTokenRuntimes are the runtimes whose transcript is written per event, which is the only thing
// that makes "has written nothing yet" mean hung. claude is deliberately absent: in the 2026-09-05
// live run all four children wrote no transcript at all for their entire successful lifetime, two of
// them past this deadline while committing correct work, so arming it there is a per-task coin flip
// that retries and discards a finished worktree. Re-measured 2026-10-06 over the packaged app's 618
// claude children: 611 wrote one within 15 seconds of spawn and none later, so that run is the
// exception, not the rule. It is still a real one: a claude that inherits CLAUDE_CODE_CHILD_SESSION
// (a dev app started from an agent's shell) persists nothing. So a claude that never starts is caught
// by its process instead: workerStuckStarting and workerControllerGone.
// The StallThreshold path is unaffected — it needs a transcript to exist before it can age one.
var firstTokenRuntimes = map[string]bool{"pi": true}

// firstTokenArmed reports whether a child may be judged by the first-token deadline, resolving an
// empty runtime the same way lastActivityForRun does.
func firstTokenArmed(run *waveobj.Run) bool {
	if run == nil {
		return false
	}
	runtime := run.Runtime
	if runtime == "" {
		runtime = defaultWorkerRuntime
	}
	return firstTokenRuntimes[runtime]
}

// defaultWorkerRuntime mirrors runroute.DefaultRuntime: a child run persisted before the
// route carried a runtime ran claude.
const defaultWorkerRuntime = "claude"

// lastActivityForRun returns the newest write time of the child's own worker transcript (the heartbeat a
// headless agent actually emits) and whether the child is observable at all. A false second return means
// there is no activity source: the caller must report freshness unknown rather than age a frozen
// timestamp into a stall, because a wrong stall verdict costs the lead a retry that kills live work while
// a missed one only costs a timeout. The transcript is the one named by the session id the child was
// launched with, so siblings sharing a cwd never refresh each other's heartbeat, and a child spawned
// before workers carried a session id is unobservable. A dag child runs in its ProjectPath.
func lastActivityForRun(run *waveobj.Run) (int64, bool) {
	path, _, tracked := transcriptForRun(run)
	if !tracked {
		return 0, false
	}
	if path == "" {
		return 0, true
	}
	info, err := os.Stat(path)
	if err != nil {
		return 0, true
	}
	return info.ModTime().UnixMilli(), true
}

// transcriptForRun is the child's own worker transcript and the runtime that wrote it. tracked is false for a child
// with no readable transcript at all; path is "" while a tracked child has written none yet.
func transcriptForRun(run *waveobj.Run) (path, runtime string, tracked bool) {
	if run == nil || run.SessionId == "" {
		return "", "", false
	}
	runtime = run.Runtime
	if runtime == "" {
		runtime = defaultWorkerRuntime
	}
	if !livenessRuntimes[runtime] {
		return "", "", false
	}
	root := sessionsRootFor(runtime)
	if root == "" {
		return "", "", false
	}
	return agentsessions.TranscriptForSession(root, runtime, run.ProjectPath, run.SessionId), runtime, true
}

// RefusedQuiet is how long a child's transcript must sit still after a refused turn before the engine gives up on
// it: pi retries a failed turn about four times in twenty seconds, and a refusal is settled only once it stops.
const RefusedQuiet = time.Minute

// sessionFailure is the provider error the child's last turn ended on, zero when it did not end on one. A child on
// a dead route (a lapsed subscription, a model the account cannot run) sits idle at its prompt, so without this
// every reason given for it reads as a timeout or an idle worker and hides that a retry on the route cannot help.
func sessionFailure(run *waveobj.Run) agentsessions.Failure {
	path, runtime, _ := transcriptForRun(run)
	if path == "" {
		return agentsessions.Failure{}
	}
	return agentsessions.LastError(path, runtime)
}

// routeRefused reports a child whose provider refused its last turn (agentsessions.Failure.Refused) and which has
// stopped retrying. A new session on the same route would be refused too, so the caller gives up on it at once
// instead of waiting out its timeout and respawning. The transcript is read only once it has gone quiet.
func routeRefused(run *waveobj.Run, now int64) (agentsessions.Failure, bool) {
	last, _ := lastActivityForRun(run)
	if !refusalSettled(last, now) {
		return agentsessions.Failure{}, false
	}
	failure := sessionFailure(run)
	return failure, failure.Refused()
}

// refusalSettled reports a transcript last written at last that has sat still for RefusedQuiet.
func refusalSettled(last, now int64) bool {
	return last != 0 && now-last >= RefusedQuiet.Milliseconds()
}

// recordRefusedRoute marks refused the route the child was launched on, and the model that refused it when the
// transcript names another (a runtime default that resolved to a model), so the route picker warns before the next
// run is sent down it.
func recordRefusedRoute(run *waveobj.Run, failure agentsessions.Failure, now int64) {
	runtime := run.Runtime
	if runtime == "" {
		runtime = defaultWorkerRuntime
	}
	marks := []runroute.RefusedRoute{{Runtime: runtime, Model: run.Model, Text: failure.Text, Ts: now}}
	if failure.Model != "" && failure.Model != run.Model {
		marks = append(marks, runroute.RefusedRoute{Runtime: runtime, Model: failure.Model, Text: failure.Text, Ts: now})
	}
	if err := runroute.RecordRefused(now, marks...); err != nil {
		log.Printf("recording refused route %s %q: %v", runtime, run.Model, err)
	}
}

// withSessionFailure adds the child's sessionFailure to why the child is done for.
func withSessionFailure(reason string, run *waveobj.Run) string {
	if reason == "" {
		return ""
	}
	if failure := sessionFailure(run); failure.Text != "" {
		return reason + "; its last turn failed: " + failure.Text
	}
	return reason
}

// workerBlockFn reads a child's worker block and whether its process runs. A var so tests can script the
// worker without a live block.
var workerBlockFn = readWorkerBlock

func readWorkerBlock(ctx context.Context, run *waveobj.Run) (string, bool) {
	if run == nil {
		return "", false
	}
	tabId := RunTabID(run)
	if tabId == "" {
		return "", false
	}
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
	if err != nil || tab == nil || len(tab.BlockIds) == 0 {
		return "", false
	}
	blockId := tab.BlockIds[0]
	return blockId, blockRunning(blockId)
}

// blockShellStatus is a block's shell process status, "" when it has no controller. Var so tests need no
// real block controller.
var blockShellStatus = func(blockId string) string {
	if rs := blockcontroller.GetBlockControllerRuntimeStatus(blockId); rs != nil {
		return rs.ShellProcStatus
	}
	return ""
}

// blockRunning reports whether the block's shell process is running. A block still starting is not.
func blockRunning(blockId string) bool {
	return blockShellStatus(blockId) == blockcontroller.Status_Running
}

// childCPUTime reads the CPU time (ms) used so far by a block's whole process tree, and whether a reading
// exists. A var so tests can script it.
var childCPUTime = sampleChildCPUTime

func sampleChildCPUTime(blockId string) (int64, bool) {
	pid := blockcontroller.GetBlockControllerPid(blockId)
	if pid <= 0 {
		return 0, false
	}
	root, err := process.NewProcess(int32(pid))
	if err != nil {
		return 0, false
	}
	var totalSec float64
	for _, p := range processTree(root) {
		if times, err := p.Times(); err == nil {
			totalSec += times.User + times.System
		}
	}
	return int64(totalSec * 1000), true
}

// processTree is root and every descendant. gopsutil lists only direct children, and a test run is a
// shell, then go, then the compiled test binary.
func processTree(root *process.Process) []*process.Process {
	tree := []*process.Process{root}
	for i := 0; i < len(tree); i++ {
		children, err := tree[i].Children()
		if err != nil {
			continue
		}
		tree = append(tree, children...)
	}
	return tree
}

// blockShellPid is the pid of a block's root process, 0 when it has no local one: its shell, or on Windows the .exe it
// started without one (a claude agent). A var so tests can name a process of their own.
var blockShellPid = blockcontroller.GetBlockControllerPid

// the processes that only hold a terminal: pi's own launcher runs in one, and Git Bash is two
var shellNames = map[string]bool{"bash": true, "cmd": true, "conhost": true, "fish": true, "powershell": true, "pwsh": true, "sh": true, "zsh": true}

// BlockRunsProgram reports whether anything but a shell runs in a block, its root process included. A killed agent
// reports no end, so its status still reads live while its terminal is back at the prompt.
func BlockRunsProgram(blockId string) bool {
	pid := blockShellPid(blockId)
	if pid <= 0 {
		return false
	}
	root, err := process.NewProcess(int32(pid))
	if err != nil {
		return false
	}
	for _, p := range processTree(root) {
		name, err := p.Name()
		if err == nil && !shellNames[strings.TrimSuffix(strings.ToLower(name), ".exe")] {
			return true
		}
	}
	return false
}

// cpuSampleEvery is the least time between two CPU readings of a worker: event-driven Schedule calls land
// seconds apart, and a delta over a few seconds says little. A var so tests that tick back to back can zero it.
var cpuSampleEvery = 20 * time.Second

// BusyWindow is how recent a busy CPU sample must be for status to call a worker busy: two sample intervals,
// so one skipped sample doesn't flip a busy worker to idle. Set once at init, so a test that zeroes cpuSampleEvery
// keeps the production window.
var BusyWindow = 2 * cpuSampleEvery

// MaxLatestToolLen bounds the in-progress tool call a task carries.
const MaxLatestToolLen = 80

// cpuVerdict is what one sampleWorkerCPU call showed.
type cpuVerdict int

const (
	cpuNone cpuVerdict = iota
	cpuSkipped
	cpuBaseline
	cpuBusy
	cpuIdle
)

// cpuDue reports whether a worker's CPU may be read at ts: at most once per cpuSampleEvery, because a delta over a few
// seconds says little. A reading older than the task's last one is never due.
func cpuDue(t *waveobj.TaskNode, ts int64) bool {
	return t.CPUSampleTs == 0 || ts-t.CPUSampleTs >= cpuSampleEvery.Milliseconds()
}

// sampleWorkerCPU applies the worker's process-tree CPU reading and says what it showed. cpuSkipped means too soon
// since the last reading (the probe read none, or another tick applied a newer one); cpuBaseline, a first reading with
// nothing to compare; cpuNone, no worker or no reading. A worker sitting in a foreground test run writes no transcript
// for as long as the run lasts, so the mtime cannot see it; this can. A first reading defers the stall verdict a tick
// rather than guessing it: a wrong stall costs a retry that kills live work, a late one costs a tick. A total that fell
// counts as busy, because a child that finished and exited lowers the tree's sum; a rise counts only above
// IdleCPUShare, because an idle harness at its prompt still ticks. The rate runs over the readings' own times, not the
// tick's, which can wait long on the lock after the probe.
func sampleWorkerCPU(t *waveobj.TaskNode, r workerReading) cpuVerdict {
	if r.cpuTs == 0 || !cpuDue(t, r.cpuTs) {
		return cpuSkipped
	}
	if !r.cpuOK {
		return cpuNone
	}
	prev, prevTs := t.CPUSample, t.CPUSampleTs
	t.CPUSample, t.CPUSampleTs = r.cpu, r.cpuTs
	if prevTs == 0 {
		return cpuBaseline
	}
	if delta := r.cpu - prev; delta < 0 || (delta > 0 && float64(delta) >= IdleCPUShare*float64(r.cpuTs-prevTs)) {
		t.BusyTs = r.cpuTs
		return cpuBusy
	}
	return cpuIdle
}

// workerReading is one task's worker as read before the tick takes the dag lock: every process, block, transcript and
// file read observeWorkers judges by, so the lock holds none of them. runID is the attempt it was read for; live says
// the task was running or stalled then, the only states whose worker is read beyond its transcript's mtime.
type workerReading struct {
	runID          string
	readTs         int64 // when the reading began: the clocks run to it, not to the tick's, which can wait long on the lock
	live           bool
	activity       int64
	tracked        bool
	controllerGone bool
	stillOpen      bool
	cpuTs          int64 // when the CPU was read, 0 when it was not due
	cpu            int64
	cpuOK          bool
	latestTool     string
	turnEndedAt    int64
	stuckStarting  bool
	asking         bool
	ownedJob       bool
	failure        agentsessions.Failure
	told           []agentsessions.HumanPrompt
	progress       *progressProbe
}

// probeWorkers reads the worker of every task with a run, before the tick takes the dag lock: a process tree, a
// transcript or the store can take seconds each under load, and the lock holds the dag's exits and rpcs meanwhile. It
// reads the dag unlocked, so a reading may be stale when it applies; observeWorkers drops one whose task moved on.
func probeWorkers(ctx context.Context, dagID string) map[string]workerReading {
	g, err := wstore.GetDag(ctx, dagID)
	if err != nil || g.Status == DagStatus_Cancelled {
		return nil
	}
	readings := map[string]workerReading{}
	for i := range g.Tasks {
		t := &g.Tasks[i]
		if t.RunID == "" {
			continue
		}
		// a run that cannot be loaded reads as untracked, as the tick's own nil run does
		run, err := wstore.GetRun(ctx, g.ChannelId, t.RunID)
		if err != nil {
			run = nil
		}
		readings[t.ID] = readWorker(ctx, g.ChannelId, t, run)
	}
	return readings
}

func readWorker(ctx context.Context, channelId string, t *waveobj.TaskNode, run *waveobj.Run) workerReading {
	r := workerReading{runID: t.RunID, readTs: time.Now().UnixMilli()}
	r.activity, r.tracked = lastActivityForRun(run)
	if t.State != TaskState_Running && t.State != TaskState_Stalled {
		return r
	}
	r.live = true
	// the run is re-read because a worker that just completed is gone too
	r.controllerGone = workerControllerGone(ctx, run)
	r.stillOpen = r.controllerGone && childStillOpen(ctx, channelId, t.RunID)
	now := time.Now().UnixMilli()
	if cpuDue(t, now) {
		r.cpuTs = now
		if blockId, alive := workerBlockFn(ctx, run); alive {
			r.cpu, r.cpuOK = childCPUTime(blockId)
		}
	}
	r.latestTool = workerLatestTool(ctx, run)
	r.turnEndedAt = workerTurnEndedAt(ctx, run)
	r.stuckStarting = workerStuckStarting(ctx, run)
	r.asking = workerAsking(ctx, run)
	r.ownedJob = workerOwnedJob(ctx, run)
	// a stalled worker's refusal keeps it from reviving; a running one's is read only once it has stopped retrying
	if t.State == TaskState_Stalled || refusalSettled(r.activity, now) {
		r.failure = sessionFailure(run)
	}
	if r.tracked {
		r.told = toldSince(run, t.ToldTs)
	}
	if t.State == TaskState_Running {
		r.progress = probeTreeProgress(ctx, t, run, r.asking || r.ownedJob, now)
	}
	return r
}

// refused reports a reading whose route refused the worker's last turn once the worker stopped retrying, as
// routeRefused does.
func (r workerReading) refused(now int64) bool {
	return refusalSettled(r.activity, now) && r.failure.Refused()
}

// workerLatestTool is the tool call a worker has in progress, from its latest status: the PreToolUse hook (claude)
// and the status extension (pi) report working with a detail, and PostToolUse reports working without one.
var workerLatestTool = func(ctx context.Context, run *waveobj.Run) string {
	blockId, alive := workerBlockFn(ctx, run)
	if blockId == "" || !alive {
		return ""
	}
	st := LatestAgentStatus(blockId, RunTabID(run))
	if st.State != baseds.AgentState_Working {
		return ""
	}
	// a byte cut can split a rune
	return strings.ToValidUTF8(truncateText(st.Detail, MaxLatestToolLen), "")
}

// workerControllerGone is readWorkerGone, a var so tests can script it.
var workerControllerGone = readWorkerGone

// SetWorkerGoneForTest stubs the worker-gone check for tests whose fixture workers have no tab.
func SetWorkerGoneForTest(fn func(context.Context, *waveobj.Run) bool) func() {
	old := workerControllerGone
	workerControllerGone = fn
	return func() { workerControllerGone = old }
}

// readWorkerGone reports whether a child's worker can no longer be running: its tab is deleted, or its
// block is in the store with no controller. A machine restart leaves the second. An exit nothing heard
// leaves the first, because an exited worker's tab closes itself: run d8fe96ab's t-2 died a second after
// its spawn and its exit failed nothing (most likely it beat the tick's owner stamp on its tab, so the exit
// hook resolved no run), and the task read running for 15 minutes. A run records its worker's tab only once
// the tab exists, so a missing one was deleted. An unresolvable worker (a run without a tab, an unreadable store) is
// not gone, only unknown.
func readWorkerGone(ctx context.Context, run *waveobj.Run) bool {
	if run == nil {
		return false
	}
	tabId := RunTabID(run)
	if tabId == "" {
		return false
	}
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		return false
	}
	if tab == nil {
		return true
	}
	if len(tab.BlockIds) == 0 {
		return false
	}
	return blockcontroller.GetBlockControllerRuntimeStatus(tab.BlockIds[0]) == nil
}

// childStillOpen re-reads a child run and reports whether it is still working. Its `wsh jarvis complete`
// lands just before its process exits, so the snapshot a tick loaded can be older than the exit it judges.
func childStillOpen(ctx context.Context, channelId, runID string) bool {
	fresh, err := wstore.GetRun(ctx, channelId, runID)
	return err == nil && (fresh.Status == jarvis.RunStatus_Executing || fresh.Status == jarvis.RunStatus_Planning)
}

// workerTurnEndedAt is when a worker last reported its turn over (the Stop hook's idle), 0 while its latest
// report is anything else, it has none, or its process is gone: the exit path publishes idle too, and a dead
// worker is not sitting at a prompt with finished work. A var so tests can script it.
var workerTurnEndedAt = func(ctx context.Context, run *waveobj.Run) int64 {
	blockId, alive := workerBlockFn(ctx, run)
	if blockId == "" || !alive {
		return 0
	}
	st := LatestAgentStatus(blockId, RunTabID(run))
	if st.State != baseds.AgentState_Idle {
		return 0
	}
	return st.Ts
}

// turnEndedPast reports a worker whose turn ended at endedAt (workerTurnEndedAt) idle at its prompt for longer than
// TurnEndedGrace, and as long since it last waited on an ask or its owned job.
func turnEndedPast(t *waveobj.TaskNode, endedAt, now int64) bool {
	if now-t.AskTs <= TurnEndedGrace.Milliseconds() {
		return false
	}
	return endedPastGrace(endedAt, now)
}

// idlePastGrace reports a session idle at its prompt for longer than TurnEndedGrace, not counting one that waits on its
// owned job: it ended its turn to wait for the job's end line, not without its verdict. Sessions have no TaskNode to
// hold an AskTs, so once the job ends the clock runs from the later of the turn's end and the job's, giving the end
// line the grace a task worker's gets.
func idlePastGrace(ctx context.Context, run *waveobj.Run, now int64) bool {
	endedAt := workerTurnEndedAt(ctx, run)
	if endedAt == 0 || workerOwnedJob(ctx, run) {
		return false
	}
	return endedPastGrace(max(endedAt, workerOwnedJobEndedAt(ctx, run)), now)
}

func endedPastGrace(endedAt, now int64) bool {
	return endedAt > 0 && now-endedAt > TurnEndedGrace.Milliseconds()
}

// revived reports a stalled task whose worker is working again: its transcript moved since the last tick (a lead's
// `dag tell` lands there as typed input) or its process tree sampled busy. Only the stall's state is undone; every
// stall clock already runs from the newest activity, so a revived worker that goes quiet stalls and wakes the lead
// again. A worker that cannot be running, one whose route still refuses it, and one still idle at its prompt stay
// stalled; the last also keeps the turn-ended check from stalling a revived task again in the same tick. A worker with
// a running owned job is working through it, idle at its prompt or not.
func revived(t *waveobj.TaskNode, r workerReading, wrote bool, verdict cpuVerdict, now int64) bool {
	if t.State != TaskState_Stalled || (!wrote && verdict != cpuBusy && !r.ownedJob) {
		return false
	}
	if r.controllerGone || r.stuckStarting || r.failure.Refused() {
		return false
	}
	return r.ownedJob || !turnEndedPast(t, r.turnEndedAt, now)
}

// workerStuckStarting reports whether a child's worker block has a controller whose shell never came up.
// Nothing else catches it for claude: no process means no exit hook, no transcript means no stall clock,
// and the first-token deadline is off for claude. Run 700db496's t-5 sat like this for 45 minutes. A
// child doing real work has a process, so this cannot fire on the silent-but-working case that keeps the
// deadline off.
func workerStuckStarting(ctx context.Context, run *waveobj.Run) bool {
	blockId, _ := workerBlockFn(ctx, run)
	return shellStuckStarting(blockId)
}

func shellStuckStarting(blockId string) bool {
	return blockId != "" && blockShellStatus(blockId) == blockcontroller.Status_Init
}

// workerAsking reports a worker with a question open in the registry.
func workerAsking(ctx context.Context, run *waveobj.Run) bool {
	blockId, _ := workerBlockFn(ctx, run)
	if blockId == "" {
		return false
	}
	_, asking := agentask.GlobalRegistry.Get(waveobj.MakeORef(waveobj.OType_Block, blockId).String())
	return asking
}

// workerOwnedJob reports a worker whose tab has a running owned job, attached or in the background. A var so tests
// can script it.
var workerOwnedJob = func(ctx context.Context, run *waveobj.Run) bool {
	if run == nil {
		return false
	}
	tabId := RunTabID(run)
	return tabId != "" && len(jobs.OwnedBy(ctx, tabId)) > 0
}

// workerOwnedJobEndedAt is when the latest ended owned job of a worker's tab ended, 0 for none. A var so tests can
// script it.
var workerOwnedJobEndedAt = func(ctx context.Context, run *waveobj.Run) int64 {
	if run == nil {
		return 0
	}
	tabId := RunTabID(run)
	if tabId == "" {
		return 0
	}
	return jobs.OwnedEndedAt(ctx, tabId)
}

// failRunIfLeadGone ends an autonomous dag run that nothing can move any more: its lead's process is gone, no task
// worker is live, and the engine has nothing of its own to do. The lead is relaunched while an automatic relaunch is
// left, and the run fails once none is. Run 47ce2841's lead and workers all stopped while Arc stayed up, and the run
// read executing for 17 hours with nobody told. A run whose Approvals go to the human is left to the human, who can
// still relaunch its lead. A lead idle at its prompt is alive, so a run waiting on one is never touched.
func failRunIfLeadGone(ctx context.Context, dagID string) {
	// an action at work on a task has stopped its worker and not started the next: that reads as nothing running, and
	// the action ticks when it is done
	if !taskActions.TryLock(dagID) {
		return
	}
	defer taskActions.Unlock(dagID)
	g, err := wstore.GetDag(ctx, dagID)
	if err != nil || g.Status == DagStatus_Done || g.Status == DagStatus_Cancelled {
		return
	}
	run, err := wstore.GetRun(ctx, g.ChannelId, g.RunID)
	if err != nil || run.DagORef != g.OID || jarvis.RunningPhaseIndex(*run) < 0 || !jarvis.EffectiveAutonomous(run, g) {
		return
	}
	if !engineIdle(g) || anyWorkerLive(ctx, g) {
		return
	}
	wakes.leadGone(ctx, g.ChannelId, g.RunID)
}

// engineIdle reports a dag the engine has nothing to do for by itself: no tree being prepared, no review, merge,
// Verify, plan review, base Check or final stage under way, and no task it would dispatch next. A live worker is
// anyWorkerLive's.
func engineIdle(g *waveobj.TaskGroup) bool {
	for i := range g.Tasks {
		state := g.Tasks[i].State
		if (taskInFlight(state) && !taskActive(state)) || state == TaskState_Verifying {
			return false
		}
	}
	if len(mergeReadyIDs(g)) > 0 || dagLanding(g.OID) || len(NextToSpawn(g)) > 0 || planReviewOpen(g) {
		return false
	}
	if g.BaseCheck != nil && g.BaseCheck.State == BaseCheckState_Running {
		return false
	}
	return g.Status != DagStatus_Finalizing || (g.Final != nil && finalTerminal(g.Final.State))
}

// dagLanding reports a merge or Verify of the dag holding its project checkout.
func dagLanding(dagID string) bool {
	landings.Lock()
	defer landings.Unlock()
	for _, l := range landings.byProject {
		if l.dagID == dagID {
			return true
		}
	}
	return false
}

// anyWorkerLive reports a task whose worker's process runs or is still starting.
func anyWorkerLive(ctx context.Context, g *waveobj.TaskGroup) bool {
	for i := range g.Tasks {
		t := &g.Tasks[i]
		if !taskActive(t.State) {
			continue
		}
		run, err := wstore.GetRun(ctx, g.ChannelId, t.RunID)
		if err != nil {
			run = nil
		}
		if blockId, alive := workerBlockFn(ctx, run); alive || shellStuckStarting(blockId) {
			return true
		}
	}
	return false
}

// hungWake is the judgment line for a task that just stalled, or "" when its worker is waiting on an answer,
// which belongs to the question queue. Every other stalled worker is the lead's: one whose process never
// started, one whose process is gone while its task still runs (the exit path missed it), one idle at its
// prompt with its run still open, and one alive and silent.
func hungWake(ctx context.Context, taskID string, run *waveobj.Run, silentMs int64) string {
	blockId, alive := workerBlockFn(ctx, run)
	if !alive {
		if shellStuckStarting(blockId) {
			return taskNeverStartedWake(taskID, silentMs/time.Minute.Milliseconds())
		}
		return taskWorkerGoneWake(taskID)
	}
	if _, asking := agentask.GlobalRegistry.Get(waveobj.MakeORef(waveobj.OType_Block, blockId).String()); asking {
		return ""
	}
	if workerTurnEndedAt(ctx, run) > 0 {
		if failure := sessionFailure(run); failure.Text != "" {
			return taskTurnFailedWake(taskID, failure.Text)
		}
		return taskTurnEndedWake(taskID)
	}
	return taskHungWake(taskID, silentMs/time.Minute.Milliseconds())
}
