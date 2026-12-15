// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentctl"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	// LeadAskDeadline is how long the lead owns a child's question before it moves to the human: above
	// the 155s worst compaction plus a Read/Grep answer, below the 15m stall threshold.
	LeadAskDeadline = 10 * time.Minute
	// WakeConfirmTimeout is how long a typed wake may go without the lead turning working.
	WakeConfirmTimeout = 30 * time.Second
	// MaxAutoRelaunches is how many times the engine brings back an autonomous run's dead lead by itself before
	// its questions go to the human: a lead that keeps dying is not a flake.
	MaxAutoRelaunches = 3
)

// leadExitSettle is how long after a lead's exit it is judged. The exit hook runs before the block reads exited, and a
// restart from the agent's page is an exit and, within about 100 ms, a new process: the wait is well past both. A var
// for tests.
var leadExitSettle = 2 * time.Second

// why a lead stopped getting wakes; each lands on the lead-wake-failed row and on every ask it hands over.
const (
	leadNotRunningNote   = "lead process is not running"
	wakeUnconfirmedNote  = "lead did not respond to a wake"
	leadDeadNote         = "lead is not taking wakes"
	leadLaunchFailedNote = "lead could not be started"
)

// handoffInstructions is what a lead's compaction keeps once its plan is handed over (spec decision 5): the
// lead planned from an approved design, so what it must carry is its own planning, not the design's reasoning.
const handoffInstructions = "Keep: the interfaces and files each task relies on, why the plan is split as it is, and the human's answers to your own asks. Drop: tool output, plan drafts, code bodies."

// HandoffCompact is the handoff as typed into a lead: the compaction lands at the natural boundary
// instead of mid-wake. A session with a stream is asked to compact instead (streamMsg).
const HandoffCompact = "/compact " + handoffInstructions

type leadState struct {
	BlockId string
	TabId   string
	Alive   bool
	State   string
	// Hook is the Claude Code hook behind State, for the held-wake log line
	Hook string
	// NoLead is a dag-holding run that has never had a lead worker, as opposed to one whose lead exited.
	NoLead bool
	// Starting is a lead whose process has not run yet: its controller is absent or still initializing.
	Starting bool
	// NoController is a block nothing runs or starts in, which Starting alone cannot tell from one initializing.
	NoController bool
	// NeverRan is a start that ended with no process.
	NeverRan bool
}

// leadStateFn reads the lead's block, whether its process runs and its latest agent state. A var so
// tests can script the lead without a live block.
var leadStateFn = readLeadState

// sendWakeFn hands a wake to the lead's block; text "" presses Enter alone. A var for tests.
var sendWakeFn = sendWake

// typeWakeFn types into the lead's terminal whether or not its mod holds a stream. A var for tests.
var typeWakeFn = typeWake

var wakeNow = func() int64 { return time.Now().UnixMilli() }

// LaunchLeadHook spawns runId's lead with prompt. Wired to wshserver at startup; the default refuses,
// because wsh and the tests link this package without the server.
var LaunchLeadHook = func(ctx context.Context, channelId, runId, prompt string) error {
	return fmt.Errorf("no lead launcher in this process")
}

// launchLeadFn starts runId's first lead with wake as its first message. The spawn creates a tab and starts
// a process, so it runs off the waker lock and settles through leadLaunched. A var for tests.
var launchLeadFn = func(ctx context.Context, channelId, runId, wake string) {
	go func() {
		lctx := context.WithoutCancel(ctx)
		leadLaunched(lctx, channelId, runId, startLead(lctx, channelId, runId, wake))
	}()
}

// relaunchLeadFn brings back an autonomous run's dead lead. A var for tests, set in init: RelaunchLead reaches
// leadDiedLocked, which calls it, and a package-level initializer may not refer back to itself.
var relaunchLeadFn func(ctx context.Context, channelId, runId string) error

func init() {
	relaunchLeadFn = RelaunchLead
}

// SetLaunchLeadForTest replaces the lead launch for tests in other packages and returns the restore.
func SetLaunchLeadForTest(fn func(ctx context.Context, channelId, runId, wake string)) func() {
	old := launchLeadFn
	launchLeadFn = fn
	return func() { launchLeadFn = old }
}

type runWake struct {
	channelId string
	lines     []string
	// quiet is what the lead should read that needs no judgment (a task passed review); it rides on the next
	// wake, after its own lines, and never starts one
	quiet []string
	// caveats is what a passed review could not verify; it rides like quiet but reads ahead of the recaps.
	caveats []string
	blockId string
	tabId   string
	// sentAt is the UnixMilli of the unconfirmed wake, 0 when none is outstanding.
	sentAt int64
	// sent is the unconfirmed wake's text, kept for its retry.
	sent string
	// streamed is whether sent went to the lead's mod rather than into its terminal.
	streamed bool
	retried  bool
	// down is set while the lead is given up on: it takes no wakes, and its judgment is the human's or a relaunched
	// lead's. Run.LeadDown mirrors it (markDownLocked, reviveLocked), so every surface reads what the waker decided.
	down *waveobj.RunLeadDown
	// exits counts the lead's exits not judged yet (noteLeadExit). The block reads stopped meanwhile, whether or not the
	// lead is being restarted, so no wake is sent and nobody else judges it.
	exits int
	told  map[string]bool
	// handoff is a handoff compaction not yet typed.
	handoff bool
	// launching is a first lead still starting; launchLines are the events it was started with.
	launching   bool
	launchLines []string
	// launchedAt is the UnixMilli its first lead's spawn returned, 0 for a lead the run started with.
	launchedAt int64
	// missed is the judgment a dead lead left unread, kept so a relaunched lead can be told what it missed.
	missed []string
	// autoRelaunches counts the engine's own relaunches of an autonomous run's lead; autoRelaunching is one in flight.
	autoRelaunches  int
	autoRelaunching bool
	// relaunchFailed is the last automatic relaunch's failure; a run whose lead is then still gone is failed.
	relaunchFailed bool
	// held is why a wake is held for a lead not at its prompt, as last logged; "" once the lead can take one.
	held string
}

type waker struct {
	lock sync.Mutex
	// runs is keyed by the dag's owning run id.
	runs map[string]*runWake
}

func newWaker() *waker {
	return &waker{runs: make(map[string]*runWake)}
}

var wakes = newWaker()

func (w *waker) runLocked(channelId, runId string) *runWake {
	rw := w.runs[runId]
	if rw == nil {
		rw = &runWake{channelId: channelId, told: make(map[string]bool)}
		w.runs[runId] = rw
	}
	return rw
}

// PostWake hands a judgment event to runId's lead: typed now if the lead can take it, held and joined
// with later events if it is busy.
func PostWake(ctx context.Context, channelId, runId, line string) {
	// a done run's lead completed: nobody reads the wake, and a dead or absent lead would be relaunched for it
	if run, err := wstore.GetRun(ctx, channelId, runId); err == nil && run.Status == jarvis.RunStatus_Done {
		return
	}
	wakes.lock.Lock()
	defer wakes.lock.Unlock()
	rw := wakes.runLocked(channelId, runId)
	if rw.down != nil {
		rw.missed = append(rw.missed, line)
		appendRunEvent(ctx, channelId, runId, waveobj.RunEventKindLeadWakeFailed, nil, map[string]any{"reason": leadDeadNote, "lines": []string{line}})
		return
	}
	rw.lines = append(rw.lines, line)
	wakes.flushLocked(ctx, runId, rw)
}

// PostQuiet queues a line the lead should read but that needs no judgment: it rides on the next wake instead of
// costing the lead a turn of its own. A dead lead's are dropped; its replacement reads `dag status`.
func PostQuiet(ctx context.Context, channelId, runId, line string) {
	wakes.lock.Lock()
	defer wakes.lock.Unlock()
	rw := wakes.runLocked(channelId, runId)
	if rw.down != nil {
		return
	}
	rw.quiet = append(rw.quiet, line)
}

// PostCaveat queues what a passed review could not verify. Like a quiet line it never starts a wake, and a dead
// lead's are dropped.
func PostCaveat(ctx context.Context, channelId, runId, line string) {
	wakes.lock.Lock()
	defer wakes.lock.Unlock()
	rw := wakes.runLocked(channelId, runId)
	if rw.down != nil {
		return
	}
	rw.caveats = append(rw.caveats, line)
}

// composeWake orders a wake by what the lead must act on: its own lines, then the questions, then what passed
// unverified, and the recaps last, where a long run of them cannot push the action out of sight.
func composeWake(lines []string, questions string, caveats, quiet []string) string {
	out := append([]string{}, lines...)
	if questions != "" {
		out = append(out, questions)
	}
	if len(caveats) > 0 {
		out = append(append(out, "Unverified:"), caveats...)
	}
	if len(quiet) > 0 {
		out = append(append(out, "Since your last wake:"), quiet...)
	}
	return strings.Join(out, "\n")
}

// PokeWake re-checks runId's question queue after an ask was raised or came back. A lead given up on
// cannot own a new question, so it goes to the human (G8).
func PokeWake(ctx context.Context, channelId, runId string) {
	wakes.lock.Lock()
	defer wakes.lock.Unlock()
	rw := wakes.runLocked(channelId, runId)
	if rw.down != nil {
		if wakes.relaunchDownLocked(ctx, runId, rw) {
			return
		}
		for oref, p := range leadAsks(runId) {
			forwardAskToUser(ctx, oref, p, leadDeadNote)
		}
		return
	}
	wakes.flushLocked(ctx, runId, rw)
}

// reannounceAsk makes a question the lead was already told about news again, so the next flush wakes the lead for it.
func reannounceAsk(p agentask.PendingAsk) {
	wakes.lock.Lock()
	defer wakes.lock.Unlock()
	delete(wakes.runLocked(p.ChannelId, p.RunId).told, askTold(p))
}

// PostHandoff queues runId's handoff compaction, typed the next time the lead is at its prompt. It is
// delivered like a wake: the compaction's working report confirms it on both harnesses.
func PostHandoff(ctx context.Context, channelId, runId string) {
	wakes.lock.Lock()
	defer wakes.lock.Unlock()
	rw := wakes.runLocked(channelId, runId)
	if rw.down != nil {
		return
	}
	rw.handoff = true
	wakes.flushLocked(ctx, runId, rw)
}

// NoteLeadStatus feeds agent status events to the adapter. working confirms the outstanding wake; a lead back at
// its prompt gets what was held while it was busy. Either takes back a lead that was down (leadBack).
func NoteLeadStatus(ctx context.Context, ev *wps.WaveEvent) {
	var data baseds.AgentStatusData
	if ev == nil || utilfn.ReUnmarshal(&data, ev.Data) != nil || data.ORef == "" {
		return
	}
	oref, err := waveobj.ParseORef(data.ORef)
	if err != nil {
		return
	}
	wakes.lock.Lock()
	defer wakes.lock.Unlock()
	for runId, rw := range wakes.runs {
		if oref.OID != rw.blockId && oref.OID != rw.tabId {
			continue
		}
		if rw.down != nil && leadBack(ctx, runId, rw, oref.OID, data.State) {
			wakes.reviveLocked(ctx, runId, rw)
		}
		if data.State == baseds.AgentState_Working {
			rw.sentAt, rw.retried = 0, false
			continue
		}
		if atPrompt(data.State) {
			wakes.flushLocked(ctx, runId, rw)
		}
	}
}

// leadBack reports that a state reported by block or tab id means runId's down lead is back: working, or at its prompt
// unless being there without answering is what it was given up for. Whether its process runs decides, not which report
// came last: a hook of a process that has gone can arrive after its exit.
func leadBack(ctx context.Context, runId string, rw *runWake, id, state string) bool {
	if state != baseds.AgentState_Working && (!atPrompt(state) || rw.down.State == jarvis.LeadDown_Silent) {
		return false
	}
	st := leadStateFn(ctx, rw.channelId, runId)
	return st.Alive && (id == st.BlockId || id == st.TabId)
}

// tickWakes retries an unconfirmed wake once and then gives up on the lead. It also flushes anything
// held, which covers an idle status that arrived before the adapter knew the lead's block.
func tickWakes(ctx context.Context) {
	now := wakeNow()
	wakes.lock.Lock()
	defer wakes.lock.Unlock()
	for runId, rw := range wakes.runs {
		if rw.exits > 0 {
			continue
		}
		if rw.sentAt == 0 {
			wakes.flushLocked(ctx, runId, rw)
			continue
		}
		if now-rw.sentAt < WakeConfirmTimeout.Milliseconds() {
			continue
		}
		if rw.retried {
			if rw.sent == HandoffCompact {
				// the compaction is housekeeping: a lead that never ran it still takes its wakes
				log.Printf("wake: run %s's lead never ran its handoff compaction; dropped", runId)
				rw.sentAt, rw.retried = 0, false
				wakes.flushLocked(ctx, runId, rw)
				continue
			}
			wakes.leadDiedLocked(ctx, runId, rw, jarvis.LeadDown_Silent, wakeUnconfirmedNote)
			continue
		}
		rw.retried, rw.sentAt = true, now
		typeWakeFn(rw.blockId, retryText(rw.sent, rw.streamed))
	}
}

// retryText is what an unconfirmed wake's retry types. Typed text is still in the lead's input, so only
// Enter is repeated. A wake the lead's mod was handed left nothing there and may never have run, so it is
// typed whole: a wake read twice beats one never read. How it was sent decides, not whether a stream is open
// now: a session restarted since took the wake down with it, and one whose stream opened since has it typed.
func retryText(sent string, streamed bool) string {
	if streamed {
		return sent
	}
	return ""
}

// atPrompt reports a lead that can take typed input. A Claude lead left at its prompt reports waiting
// through the idle Notification hook, and run workers skip permission prompts. asking is the lead's own
// question to the human, which typed text would answer; the status alone cannot be trusted to still say
// so, which is why flushLocked also checks leadAsking.
func atPrompt(state string) bool {
	return state == baseds.AgentState_Idle || state == baseds.AgentState_Waiting
}

// leadAsking reports the lead's own question still open in its terminal. Claude Code fires a Notification
// a few seconds into the dialog, and agent-hook reports it as waiting over asking; a wake typed then has
// its Enter pick the dialog's preselected option. The registry entry lasts until the ask is cleared or the
// lead resumes work, whatever order the hook statuses arrive in. An answer claimed for the question is still
// asking: it is typed key by key into the open picker, which stays open until the lead clears the ask.
func leadAsking(blockId string) bool {
	oref := waveobj.MakeORef(waveobj.OType_Block, blockId).String()
	_, asking := agentask.GlobalRegistry.Get(oref)
	return asking || agentask.GlobalRegistry.AnswerInFlight(oref)
}

func (w *waker) flushLocked(ctx context.Context, runId string, rw *runWake) {
	if rw.sentAt != 0 || rw.down != nil || rw.launching || rw.exits > 0 {
		return
	}
	asks := leadAsks(runId)
	untold := false
	for _, p := range asks {
		if !rw.told[askTold(p)] {
			untold = true
		}
	}
	if len(rw.lines) == 0 && !untold && !rw.handoff {
		return
	}
	st := leadStateFn(ctx, rw.channelId, runId)
	rw.blockId, rw.tabId = st.BlockId, st.TabId
	if st.NoLead {
		w.launchLocked(ctx, runId, rw, asks, untold)
		return
	}
	if !st.Alive {
		// the spawn returns before the process runs, so a just-launched lead gets a wake-confirm timeout
		// to start; the next tick looks again
		if st.Starting && wakeNow()-rw.launchedAt < WakeConfirmTimeout.Milliseconds() {
			return
		}
		w.leadDiedLocked(ctx, runId, rw, jarvis.LeadDown_Exited, leadNotRunningNote)
		return
	}
	asking := leadAsking(st.BlockId)
	if !atPrompt(st.State) || asking {
		rw.logHeld(runId, st, asking)
		return
	}
	rw.held = ""
	if rw.handoff {
		// alone and first: a wake joined to it would be summarized away before the lead read it, so held
		// lines wait for the idle report that ends the compaction
		rw.streamed = agentctl.Has(st.BlockId)
		sendWakeFn(st.BlockId, HandoffCompact)
		rw.handoff, rw.sentAt, rw.sent, rw.retried = false, wakeNow(), HandoffCompact, false
		appendRunEvent(ctx, rw.channelId, runId, waveobj.RunEventKindLeadWoken, nil, map[string]any{"text": HandoffCompact})
		return
	}
	questions := ""
	if untold {
		questions = questionsLine(asks)
	}
	text := composeWake(rw.lines, questions, rw.caveats, rw.quiet)
	rw.streamed = agentctl.Has(st.BlockId)
	sendWakeFn(st.BlockId, text)
	rw.lines, rw.quiet, rw.caveats, rw.sentAt, rw.sent, rw.retried = nil, nil, nil, wakeNow(), text, false
	for _, p := range asks {
		rw.told[askTold(p)] = true
	}
	appendRunEvent(ctx, rw.channelId, runId, waveobj.RunEventKindLeadWoken, nil, map[string]any{"text": text})
}

// logHeld says once what holds runId's wakes, again only when that changes: the state is in-memory only,
// so this line is all waveapp.log keeps of why a wake waited.
func (rw *runWake) logHeld(runId string, st leadState, asking bool) {
	hook := st.Hook
	if hook == "" {
		hook = "no hook"
	}
	why := fmt.Sprintf("state %q from %s, asking %v", st.State, hook, asking)
	if why == rw.held {
		return
	}
	rw.held = why
	log.Printf("wake: run %s holds its lead's wake: %s", runId, why)
}

// reviveLocked takes back a lead given up on: what it missed is its next wake, and the row tells the
// cockpit it is no longer down. Questions already moved to the human stay with the human.
func (w *waker) reviveLocked(ctx context.Context, runId string, rw *runWake) {
	rw.lines = append(rw.missed, rw.lines...)
	rw.missed, rw.sentAt, rw.retried, rw.down = nil, 0, false, nil
	storeLeadDown(ctx, rw.channelId, runId, nil)
	appendRunEvent(ctx, rw.channelId, runId, waveobj.RunEventKindLeadRevived, nil, map[string]any{})
}

// reviveLive takes back runId's lead if it was given up on, wakes it with what it missed, and reports
// whether it did.
func (w *waker) reviveLive(ctx context.Context, channelId, runId string) bool {
	w.lock.Lock()
	defer w.lock.Unlock()
	rw := w.runLocked(channelId, runId)
	if rw.down == nil {
		return false
	}
	w.reviveLocked(ctx, runId, rw)
	w.flushLocked(ctx, runId, rw)
	return true
}

// launchLocked starts the first lead of a run submitted with no lead, with the pending events as its first
// message (spec §1, G5). A clean finish is not a judgment: the engine closes a run nobody has to judge
// (MaybeCompleteLeadFreeRun), so run finished alone starts nothing.
func (w *waker) launchLocked(ctx context.Context, runId string, rw *runWake, asks map[string]agentask.PendingAsk, untold bool) {
	if !untold && nothingToLaunchFor(rw.lines) {
		rw.lines, rw.quiet, rw.caveats, rw.handoff = nil, nil, nil, false
		return
	}
	questions := ""
	if untold {
		questions = questionsLine(asks)
	}
	text := composeWake(rw.lines, questions, rw.caveats, rw.quiet)
	rw.quiet, rw.caveats = nil, nil
	rw.launching, rw.launchLines, rw.lines = true, rw.lines, nil
	for _, p := range asks {
		rw.told[askTold(p)] = true
	}
	appendRunEvent(ctx, rw.channelId, runId, waveobj.RunEventKindLeadLaunched, nil, map[string]any{"text": text})
	launchLeadFn(ctx, rw.channelId, runId, text)
}

// nothingToLaunchFor reports held lines that say nothing but that the run finished, whatever outcome follows on
// the finished line's later lines, or that the human reran the final stage. A failed final stage is its own wake,
// so it still launches a lead.
func nothingToLaunchFor(lines []string) bool {
	for _, l := range lines {
		if first, _, _ := strings.Cut(l, "\n"); first != runFinishedWake && !strings.HasPrefix(first, finalRerunWakeHead) {
			return false
		}
	}
	return true
}

// leadLaunched settles a launch. A started lead took its first wake as its launch prompt, and events held
// meanwhile are typed once it reports it is at its prompt. A lead that could not be started hands its
// judgment to the human (G8).
func leadLaunched(ctx context.Context, channelId, runId string, err error) {
	wakes.lock.Lock()
	defer wakes.lock.Unlock()
	rw := wakes.runLocked(channelId, runId)
	rw.launching = false
	if err != nil {
		rw.lines = append(rw.launchLines, rw.lines...)
		wakes.leadDiedLocked(ctx, runId, rw, jarvis.LeadDown_NotStarted, leadLaunchFailedNote+": "+err.Error())
	} else {
		rw.launchedAt = wakeNow()
	}
	rw.launchLines = nil
}

// startLead builds a plan-input lead's launch prompt from its run and dag and hands it to the spawner.
func startLead(ctx context.Context, channelId, runId, wake string) error {
	run, err := wstore.GetRun(ctx, channelId, runId)
	if err != nil {
		return fmt.Errorf("loading run: %w", err)
	}
	g, err := wstore.GetDag(ctx, run.DagORef)
	if err != nil {
		return fmt.Errorf("loading dag: %w", err)
	}
	// the lead reads its own live copy in the landing tree, not a snapshot in some lane
	land := jarvis.LandPath(run)
	return LaunchLeadHook(ctx, channelId, runId, jarvis.PlanLeadPrompt(run.Principles, runId, DocPath(g, land, g.SpecPath), DocPath(g, land, g.PlanPath), g.EffortOID, g.Autonomous, wake))
}

// RelaunchLead brings back a lead that died after its plan was submitted. The replacement is told the
// dag is mid-flight and given what the dead lead missed, not the run's first prompt: a lead that thinks it
// is starting over re-dispatches work. A lead whose process still runs is not replaced: one given up on
// is taken back and woken with what it missed, and any other is refused. A failed spawn leaves the lead
// down, so its judgment keeps going to the human. A run failed because its lead was gone (failLeadGoneRun) goes
// back to running with the new lead: nothing else can finish it.
func RelaunchLead(ctx context.Context, channelId, runId string) error {
	run, err := wstore.GetRun(ctx, channelId, runId)
	if err != nil {
		return fmt.Errorf("loading run: %w", err)
	}
	if run.DagORef == "" || (jarvis.RunningPhaseIndex(*run) < 0 && leadGonePhase(run) < 0) {
		return fmt.Errorf("run %s has no running plan to hand to a lead", runId)
	}
	if leadStateFn(ctx, channelId, runId).Alive {
		if wakes.reviveLive(ctx, channelId, runId) {
			return nil
		}
		return fmt.Errorf("run %s's lead is still running", runId)
	}
	missed, err := wakes.beginRelaunch(channelId, runId)
	if err != nil {
		return err
	}
	wake := replacementLeadWake(missed)
	// a phase that still names the dead lead's tab is skipped by EnsureWorkers, which is what spawns the new one
	err = clearLeadTab(ctx, run, channelId, runId)
	if err == nil {
		err = startLead(ctx, channelId, runId, wake)
	}
	wakes.endRelaunch(ctx, channelId, runId, wake, err)
	return err
}

// leadGonePhase is the orchestrate phase a lead that was gone left failed, -1 when the run has none to take up again.
func leadGonePhase(run *waveobj.Run) int {
	if run.Status == jarvis.RunStatus_Cancelled {
		return -1
	}
	return slices.IndexFunc(run.Phases, func(p waveobj.RunPhase) bool {
		return p.Kind == jarvis.PhaseKind_Orchestrate && p.State == jarvis.PhaseState_Failed
	})
}

func (w *waker) beginRelaunch(channelId, runId string) ([]string, error) {
	w.lock.Lock()
	defer w.lock.Unlock()
	rw := w.runLocked(channelId, runId)
	if rw.launching {
		return nil, fmt.Errorf("run %s's lead is already being started", runId)
	}
	rw.launching = true
	return append([]string{}, rw.missed...), nil
}

func (w *waker) endRelaunch(ctx context.Context, channelId, runId, wake string, err error) {
	w.lock.Lock()
	defer w.lock.Unlock()
	rw := w.runLocked(channelId, runId)
	rw.launching = false
	if err != nil {
		reason := leadLaunchFailedNote + ": " + err.Error()
		if rw.down == nil {
			w.leadDiedLocked(ctx, runId, rw, jarvis.LeadDown_NotStarted, reason)
			return
		}
		w.markDownLocked(ctx, runId, rw, jarvis.LeadDown_NotStarted, reason, false)
		return
	}
	rw.down, rw.relaunchFailed, rw.missed, rw.sentAt, rw.retried, rw.launchedAt = nil, false, nil, 0, false, wakeNow()
	storeLeadDown(ctx, channelId, runId, nil)
	appendRunEvent(ctx, channelId, runId, waveobj.RunEventKindLeadLaunched, nil, map[string]any{"text": wake})
}

// leadRestarted takes back a lead the engine just restarted at boot, and gives it a wake-confirm timeout to come up, as
// a launched one gets: the restart returns before the process runs.
func (w *waker) leadRestarted(ctx context.Context, channelId, runId string) {
	w.lock.Lock()
	defer w.lock.Unlock()
	rw := w.runLocked(channelId, runId)
	rw.down, rw.launchedAt = nil, wakeNow()
	storeLeadDown(ctx, channelId, runId, nil)
}

// leadLost takes up, at boot, a run whose lead nothing restarted. A run that already said so keeps when and why, since
// its hand-over was made then, but a relaunch under way died with the app: it is made again, or the run stops saying
// the lead is coming back. A run already failed for its gone lead is the human's, not relaunched at every boot.
func (w *waker) leadLost(ctx context.Context, run *waveobj.Run, reason string) {
	w.lock.Lock()
	defer w.lock.Unlock()
	rw := w.runLocked(run.ChannelOID, run.ID)
	st := leadStateFn(ctx, run.ChannelOID, run.ID)
	rw.blockId, rw.tabId = st.BlockId, st.TabId
	if run.LeadDown == nil {
		w.leadDiedLocked(ctx, run.ID, rw, jarvis.LeadDown_Exited, reason)
		return
	}
	down := *run.LeadDown
	rw.down = &down
	state, why := down.State, down.Reason
	if state == jarvis.LeadDown_Silent {
		state, why = jarvis.LeadDown_Exited, reason
	}
	returning := jarvis.RunningPhaseIndex(*run) >= 0 && w.autoRelaunchLocked(ctx, run.ID, rw)
	w.markDownLocked(ctx, run.ID, rw, state, why, returning)
}

// noteLeadExit judges the exit of the lead in workerORef once its block has settled. Nothing else may judge it before:
// a wake flushed meanwhile would find a lead being restarted not running, and start a second one.
func noteLeadExit(ctx context.Context, channelId, runId, workerORef, reason string) {
	ctx = context.WithoutCancel(ctx)
	wakes.lock.Lock()
	wakes.runLocked(channelId, runId).exits++
	wakes.lock.Unlock()
	goStage("lead exit "+runId, func() {
		for {
			time.Sleep(leadExitSettle)
			if wakes.judgeLeadExit(ctx, channelId, runId, workerORef, reason) {
				return
			}
		}
	})
}

// judgeLeadExit marks the lead that ran in workerORef down, unless a process is back in its block, it was replaced or
// its run is over. It reports false while a relaunch is under way, whose end settles which lead the run has. A lead
// already given up on was handed over then: its exit only corrects what the run says of it.
func (w *waker) judgeLeadExit(ctx context.Context, channelId, runId, workerORef, reason string) bool {
	w.lock.Lock()
	defer w.lock.Unlock()
	rw := w.runLocked(channelId, runId)
	if rw.launching || rw.autoRelaunching {
		return false
	}
	rw.exits--
	run, err := wstore.GetRun(ctx, channelId, runId)
	if err != nil {
		log.Printf("run %s: judging its lead's exit: %v", runId, err)
		return true
	}
	st := leadStateFn(ctx, channelId, runId)
	// a block still initializing is a restart: if it fails, that is an exit of its own
	if jarvis.RunOver(run.Status) || "tab:"+RunTabID(run) != workerORef || st.Alive || (st.Starting && !st.NoController) {
		return true
	}
	rw.blockId, rw.tabId = st.BlockId, st.TabId
	state := jarvis.LeadDown_Exited
	if st.NeverRan {
		state, reason = jarvis.LeadDown_NotStarted, leadLaunchFailedNote
	}
	if rw.down == nil {
		w.leadDiedLocked(ctx, runId, rw, state, reason)
	} else if rw.down.State == jarvis.LeadDown_Silent {
		w.markDownLocked(ctx, runId, rw, state, reason, w.autoRelaunchLocked(ctx, runId, rw))
	}
	return true
}

func replacementLeadWake(missed []string) string {
	var b strings.Builder
	b.WriteString("You are a replacement lead: the lead before you exited while the run was still going. The dag is already running, so do not resubmit the plan or redispatch tasks. Start with `wsh jarvis dag status`.")
	if len(missed) > 0 {
		b.WriteString("\nEvents that arrived while no lead was running:\n")
		b.WriteString(strings.Join(missed, "\n"))
	}
	return b.String()
}

// clearLeadTab drops the run's stale lead tab oref, leaving the tab itself for the human to read, and puts a phase its
// loss failed back to running. The tab's
// block is disarmed first: the terminal's resync recreates any engine block of a run that is still going, so
// opening the tab to read it would start the dead lead's session beside its replacement. A failed disarm
// changes nothing, so the relaunch can be retried.
func clearLeadTab(ctx context.Context, run *waveobj.Run, channelId, runId string) error {
	for i := range run.Phases {
		for _, oref := range run.Phases[i].WorkerOrefs {
			if !strings.HasPrefix(oref, "tab:") {
				continue
			}
			if err := stopWorkerTab(ctx, oref); err != nil {
				return fmt.Errorf("disarming the replaced lead's tab %s: %w", oref, err)
			}
		}
	}
	return wstore.UpdateRun(ctx, channelId, runId, func(r *waveobj.Run) error {
		for i := range r.Phases {
			kept := r.Phases[i].WorkerOrefs[:0]
			for _, oref := range r.Phases[i].WorkerOrefs {
				if !strings.HasPrefix(oref, "tab:") {
					kept = append(kept, oref)
				}
			}
			r.Phases[i].WorkerOrefs = kept
		}
		if i := leadGonePhase(r); i >= 0 && jarvis.RunningPhaseIndex(*r) < 0 {
			next, err := jarvis.ResumePhase(*r, i)
			if err != nil {
				return err
			}
			*r = next
		}
		return nil
	})
}

// leadDiedLocked gives up on the lead, as state (jarvis.LeadDown_*), and hands its judgment to the human (G8): held
// events go on the lead-wake-failed row, and every question the lead owns moves to the user.
func (w *waker) leadDiedLocked(ctx context.Context, runId string, rw *runWake, state, reason string) {
	lines := rw.lines
	rw.missed = append(rw.missed, lines...)
	rw.lines, rw.sentAt, rw.retried, rw.handoff = nil, 0, false, false
	appendRunEvent(ctx, rw.channelId, runId, waveobj.RunEventKindLeadWakeFailed, nil, map[string]any{"reason": reason, "lines": lines})
	// one write says both: a lead shown down and not coming back, even for a moment, is an item waiting on the human
	returning := w.autoRelaunchLocked(ctx, runId, rw)
	w.markDownLocked(ctx, runId, rw, state, reason, returning)
	if returning {
		return
	}
	for oref, p := range leadAsks(runId) {
		forwardAskToUser(ctx, oref, p, reason)
	}
}

// markDownLocked records that runId's lead is down, why, and whether the engine is bringing it back. The time is when the
// lead stopped, so only a first stop, or the exit of a silent lead, sets it.
func (w *waker) markDownLocked(ctx context.Context, runId string, rw *runWake, state, reason string, returning bool) {
	next := &waveobj.RunLeadDown{Ts: wakeNow(), State: state, Reason: reason, Returning: returning}
	if rw.down != nil {
		if rw.down.State != jarvis.LeadDown_Silent || state == jarvis.LeadDown_Silent {
			next.Ts = rw.down.Ts
		}
		if *rw.down == *next {
			return
		}
	}
	rw.down = next
	storeLeadDown(ctx, rw.channelId, runId, next)
}

// storeLeadDown writes the waker's decision about runId's lead to its run and publishes it. A run that is over keeps
// none: jarvis.SetRunStatus dropped it.
func storeLeadDown(ctx context.Context, channelId, runId string, down *waveobj.RunLeadDown) {
	changed := false
	err := wstore.UpdateRun(context.WithoutCancel(ctx), channelId, runId, func(r *waveobj.Run) error {
		changed = !jarvis.RunOver(r.Status) && (down != nil || r.LeadDown != nil)
		if changed {
			r.LeadDown = down
		}
		return nil
	})
	if err != nil {
		log.Printf("run %s: recording whether its lead is down: %v", runId, err)
		return
	}
	if changed {
		sendRunUpdates(channelId, runId)
	}
}

// relaunchDownLocked is autoRelaunchLocked for a lead already marked down: the run says it is coming back.
func (w *waker) relaunchDownLocked(ctx context.Context, runId string, rw *runWake) bool {
	if !w.autoRelaunchLocked(ctx, runId, rw) {
		return false
	}
	w.markDownLocked(ctx, runId, rw, rw.down.State, rw.down.Reason, true)
	return true
}

// autoRelaunchLocked brings back an autonomous run's dead lead on the engine's own call, since nobody is at the
// cockpit to relaunch it, and reports whether the lead keeps its questions meanwhile. A lead that dies before its
// plan is submitted, or past MaxAutoRelaunches, is the human's as before. The relaunch takes the waker lock, so it
// runs on its own goroutine.
func (w *waker) autoRelaunchLocked(ctx context.Context, runId string, rw *runWake) bool {
	if rw.autoRelaunching {
		return true
	}
	if rw.autoRelaunches >= MaxAutoRelaunches || !runAutonomousWithDag(ctx, rw.channelId, runId) {
		return false
	}
	rw.autoRelaunches++
	rw.autoRelaunching = true
	channelId := rw.channelId
	goStage("lead relaunch "+runId, func() {
		lctx := context.WithoutCancel(ctx)
		w.autoRelaunched(lctx, channelId, runId, relaunchLeadFn(lctx, channelId, runId))
	})
	return true
}

// autoRelaunched settles an automatic relaunch. One that failed hands the lead's questions to the human (G8).
func (w *waker) autoRelaunched(ctx context.Context, channelId, runId string, err error) {
	w.lock.Lock()
	defer w.lock.Unlock()
	rw := w.runLocked(channelId, runId)
	rw.autoRelaunching = false
	// no longer down: the lead was restarted from its page meanwhile, which is why this relaunch was refused
	rw.relaunchFailed = err != nil && rw.down != nil
	if !rw.relaunchFailed {
		return
	}
	log.Printf("run %s: automatic lead relaunch failed: %v", runId, err)
	w.markDownLocked(ctx, runId, rw, rw.down.State, rw.down.Reason, false)
	for oref, p := range leadAsks(runId) {
		forwardAskToUser(ctx, oref, p, leadLaunchFailedNote+": "+err.Error())
	}
}

// leadGone handles an autonomous run whose lead's process is gone with nothing else left to move the run
// (failRunIfLeadGone): it relaunches the lead through the same path a failed wake takes, and fails the run once no
// relaunch is left or the last one failed. A lead being started, or just started and not yet up, is not gone. The
// waker lock is held through the fail, so no relaunch can start in between.
func (w *waker) leadGone(ctx context.Context, channelId, runId string) {
	w.lock.Lock()
	defer w.lock.Unlock()
	rw := w.runLocked(channelId, runId)
	if rw.launching || rw.autoRelaunching || rw.exits > 0 {
		return
	}
	st := leadStateFn(ctx, channelId, runId)
	// a lead marked down, or whose relaunch failed, has no tab once clearLeadTab ran: gone, not yet to launch. The
	// waker forgets both at a restart, so the run's own rows say whether it ever had a lead.
	noLeadYet := st.NoLead && rw.down == nil && !rw.relaunchFailed && !hadLead(ctx, channelId, runId)
	if st.Alive || noLeadYet || (st.Starting && wakeNow()-rw.launchedAt < WakeConfirmTimeout.Milliseconds()) {
		return
	}
	if !rw.relaunchFailed {
		if rw.down == nil {
			// noticed here rather than on a wake: marks the lead down and relaunches it when it can
			w.leadDiedLocked(ctx, runId, rw, jarvis.LeadDown_Exited, leadNotRunningNote)
		} else {
			w.relaunchDownLocked(ctx, runId, rw)
		}
		if rw.autoRelaunching {
			return
		}
	}
	if err := failLeadGoneRun(ctx, channelId, runId, st.TabId); err != nil {
		log.Printf("run %s: failing the run whose lead is gone: %v", runId, err)
	}
}

// leadHistoryKinds are the rows only a run that has had a lead holds: one started, woken or given up on.
var leadHistoryKinds = []string{waveobj.RunEventKindLeadLaunched, waveobj.RunEventKindLeadWoken, waveobj.RunEventKindLeadWakeFailed}

// hadLead reports a run that has started a lead, so a run naming no lead tab lost it rather than awaits its first.
// The run's LeadSessionIds is the record: it is never pruned and is filled before a relaunch can clear the tab.
// Lead rows are the fallback for runs stored before that field was filled. A failed read keeps the run waiting:
// failing it on a read error would end a run that may be fine.
func hadLead(ctx context.Context, channelId, runId string) bool {
	if run, err := wstore.GetRun(ctx, channelId, runId); err != nil {
		log.Printf("run %s: reading its lead sessions: %v", runId, err)
	} else if len(run.LeadSessionIds) > 0 {
		return true
	}
	rows, err := wstore.QueryRunEventsByKind(ctx, channelId, runId, leadHistoryKinds, 1)
	if err != nil {
		log.Printf("run %s: reading its lead rows: %v", runId, err)
		return false
	}
	return len(rows) > 0
}

// runAutonomousWithDag reports a run whose plan is submitted and whose Approvals are autonomous.
func runAutonomousWithDag(ctx context.Context, channelId, runId string) bool {
	run, err := wstore.GetRun(ctx, channelId, runId)
	if err != nil || run.DagORef == "" {
		return false
	}
	g, err := wstore.GetDag(ctx, run.DagORef)
	return err == nil && jarvis.EffectiveAutonomous(run, g)
}

// leadAsks is runId's lead-owned questions, keyed by the oref each child waits on.
func leadAsks(runId string) map[string]agentask.PendingAsk {
	out := make(map[string]agentask.PendingAsk)
	for oref, p := range agentask.GlobalRegistry.List() {
		if p.RunId == runId && p.Owner == agentask.AskOwner_Lead {
			out[oref] = p
		}
	}
	return out
}

// askTold keys an announcement by miss count too, so an ask back from a failed delivery is news again.
func askTold(p agentask.PendingAsk) string {
	return fmt.Sprintf("%s/%d", p.AskId, p.Misses)
}

func questionsLine(asks map[string]agentask.PendingAsk) string {
	n := 0
	for _, p := range asks {
		n += len(p.Questions)
	}
	noun := "questions"
	if n == 1 {
		noun = "question"
	}
	return fmt.Sprintf("wake: %d %s waiting. wsh jarvis dag asks", n, noun)
}

// forwardAskToUser moves a dag child's question to the human with why, and reports whether it moved.
// An ask answered or replaced in the meantime moves nothing. The identity is written too, because
// `dag forward` can move an ask that never went through the raise (one restored after a restart), and
// an answer that never lands needs its run to come back to.
func forwardAskToUser(ctx context.Context, oref string, p agentask.PendingAsk, note string) bool {
	return moveAskToUser(ctx, oref, p, note, "")
}

// moveAskToUser is forwardAskToUser with who moved it on the row: ForwardedByHuman for a take-over, empty
// when the lead or the engine handed it on, which the note already says.
func moveAskToUser(ctx context.Context, oref string, p agentask.PendingAsk, note, by string) bool {
	moved := agentask.GlobalRegistry.Update(oref, p.AskId, func(cur *agentask.PendingAsk) {
		cur.Owner, cur.Note = agentask.AskOwner_User, note
		cur.ChannelId, cur.RunId, cur.TaskId, cur.DagOID = p.ChannelId, p.RunId, p.TaskId, p.DagOID
	})
	if !moved {
		return false
	}
	publishChildAsk(p)
	detail := map[string]any{
		"taskid": p.TaskId,
		"askid":  p.AskId,
		"note":   truncateText(note, MaxAskSummaryLen),
	}
	if by != "" {
		detail["by"] = by
	}
	appendRunEvent(ctx, p.ChannelId, p.RunId, waveobj.RunEventKindTaskForwarded, nil, detail)
	return true
}

// publishChildAsk tells the run's cockpit that its question queue changed; the card re-reads `dag asks`.
func publishChildAsk(p agentask.PendingAsk) {
	detail, _ := json.Marshal(map[string]string{"taskid": p.TaskId, "askid": p.AskId})
	publishDagEvent(DagEventChildAsk, &waveobj.TaskGroup{OID: p.DagOID, RunID: p.RunId}, string(detail))
}

func readLeadState(ctx context.Context, channelId, runId string) leadState {
	run, err := wstore.GetRun(ctx, channelId, runId)
	if err != nil || run == nil {
		return leadState{}
	}
	tabId := RunTabID(run)
	if tabId == "" {
		// a run submitted with a plan and no lead has never had one: its first judgment event starts it
		return leadState{NoLead: run.DagORef != ""}
	}
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
	if err != nil || tab == nil || len(tab.BlockIds) == 0 {
		return leadState{TabId: tabId}
	}
	st := leadState{BlockId: tab.BlockIds[0], TabId: tabId}
	rs := blockcontroller.GetBlockControllerRuntimeStatus(st.BlockId)
	st.NoController = rs == nil
	st.Starting = rs == nil || rs.ShellProcStatus == blockcontroller.Status_Init
	st.NeverRan = rs != nil && rs.ShellProcStatus == blockcontroller.Status_Done && rs.ShellProcStartTs == 0
	st.Alive = blockRunning(st.BlockId)
	latest := LatestAgentStatus(st.BlockId, tabId)
	st.State, st.Hook = latest.State, latest.Hook
	return st
}

// latestAgentState is the newest state reported for the lead. Hooks report on the block, but a reporter
// may use the tab, so both scopes are read and the later report wins.
func latestAgentState(blockId, tabId string) string {
	return LatestAgentStatus(blockId, tabId).State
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

// SendToSession delivers text to an agent session the way a wake is: over its mod's stream when it holds
// one, typed and submitted otherwise.
func SendToSession(blockId, text string) {
	sendWakeFn(blockId, text)
}

// TypeToSession delivers a message the person typed into an agent's box by typing it into the session's
// terminal, stream or not, so the harness reads it as the person's own: mid-turn Claude Code joins it at the next
// tool call, as text typed into its own box. A mod's text reaches the model as a note from the plugin, "not from the
// user", and after the person's Stop Claude Code refuses a mod's prompts until the person types.
func TypeToSession(blockId, text string) {
	typeWakeFn(blockId, text)
}

// sendWake delivers a wake: a session whose mod holds a control stream is not typed into at all.
func sendWake(blockId, text string) {
	if overStream(blockId, text, latestAgentState(blockId, "")) {
		return
	}
	typeWake(blockId, text)
}

// typeWake pastes the wake and then presses Enter. Bracketed paste keeps a multi-line wake one message
// instead of relying on how each harness's editor treats a typed newline; the pause mirrors agentask's
// keystroke pacing, since one combined write races the editor. It runs async so the waker lock is
// never held across the pause.
func typeWake(blockId, text string) {
	go func() {
		if text != "" {
			if err := sendBlockInput(blockId, "\x1b[200~"+text+"\x1b[201~"); err != nil {
				log.Printf("wake: typing into block %s: %v", blockId, err)
				return
			}
			time.Sleep(agentask.KeystrokeDelay)
		}
		if err := sendBlockInput(blockId, "\r"); err != nil {
			log.Printf("wake: submitting in block %s: %v", blockId, err)
		}
	}()
}

// overStream hands text to a session whose mod takes it itself, leaving the composer and whatever the
// human is typing in it alone, and reports whether nothing is left to type. A session at its prompt runs
// it as a prompt of its own. One at work has it joined to the running turn, which is what a tell to a
// busy worker is for; a mod older than MidTurn runs it as a prompt once that turn ends.
func overStream(blockId, text, state string) bool {
	if !agentctl.Has(blockId) {
		return false
	}
	if text == "" {
		// the retry's Enter alone: a prompt sent over the stream left nothing in the composer to submit
		return true
	}
	msg := streamMsg(text)
	msg.MidTurn = !atPrompt(state)
	return agentctl.Send(blockId, msg)
}

// streamMsg is text as a session's mod is asked for it: the handoff is a compaction of the session's own,
// which echoes no command into its transcript, and anything else a prompt. The handoff keeps its typed
// text too: the mods are installed per machine, and one older than this message reads only that.
func streamMsg(text string) agentctl.Msg {
	if text == HandoffCompact {
		return agentctl.Msg{Text: text, Compact: handoffInstructions}
	}
	return agentctl.Msg{Text: text}
}

func sendBlockInput(blockId, s string) error {
	return blockcontroller.SendInput(blockId, &blockcontroller.BlockInputUnion{InputData: []byte(s)})
}
