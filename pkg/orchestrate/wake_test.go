// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"bytes"
	"context"
	"errors"
	"log"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentctl"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/runroute"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	wakeChannel   = "ch-1"
	wakeRun       = "run-1"
	wakeLeadBlock = "5b1e0a52-2d5c-4c3b-9d8e-0f3b7c1a9e01"
	wakeLeadTab   = "7c2f1b63-3e6d-4d4c-8e9f-1a4c8d2b0f12"
	finishedLine  = "wake: run finished. wsh jarvis dag status"
)

// the engine and merge fixtures build store-backed runs with a dag and no lead worker; each of their
// judgment events would otherwise start a real launch goroutine that outlives its test
func init() {
	launchLeadFn = func(context.Context, string, string, string) {}
}

// stubLaunch records the wakes each started lead was launched with. The launch stays open until the test
// settles it with leadLaunched.
func stubLaunch(t *testing.T) *[]string {
	t.Helper()
	var launched []string
	old := launchLeadFn
	launchLeadFn = func(_ context.Context, _, _, wake string) { launched = append(launched, wake) }
	restoreAfterStages(t, func() { launchLeadFn = old })
	return &launched
}

const failedLine = "wake: task t-1 failed (tests), retry spent. wsh jarvis dag status"

// fakeLead scripts the lead's block and records what the adapter typed and appended.
type fakeLead struct {
	state leadState
	sends []string // "" is Enter alone
	rows  []map[string]any
	now   int64
}

func newFakeLead(t *testing.T) *fakeLead {
	t.Helper()
	f := &fakeLead{
		state: leadState{BlockId: wakeLeadBlock, TabId: wakeLeadTab, Alive: true, State: baseds.AgentState_Idle},
		now:   1_000_000,
	}
	origWakes, origState, origSend, origType, origNow, origAppend, origReg := wakes, leadStateFn, sendWakeFn, typeWakeFn, wakeNow, appendRunEvent, agentask.GlobalRegistry
	origSettle := leadExitSettle
	leadExitSettle = time.Millisecond
	wakes = newWaker()
	agentask.GlobalRegistry = agentask.MakeRegistry()
	leadStateFn = func(context.Context, string, string) leadState { return f.state }
	sendWakeFn = func(_ string, text string) { f.sends = append(f.sends, text) }
	typeWakeFn = sendWakeFn
	wakeNow = func() int64 { return f.now }
	appendRunEvent = func(_ context.Context, _, _, kind string, _ *int, detail any) {
		row := map[string]any{"eventkind": kind}
		if d, ok := detail.(map[string]any); ok {
			for k, v := range d {
				row[k] = v
			}
		}
		f.rows = append(f.rows, row)
	}
	restoreAfterStages(t, func() {
		wakes, leadStateFn, sendWakeFn, typeWakeFn, wakeNow, appendRunEvent, agentask.GlobalRegistry = origWakes, origState, origSend, origType, origNow, origAppend, origReg
		leadExitSettle = origSettle
	})
	return f
}

// status moves the scripted lead to state and returns the event its hook would publish.
func (f *fakeLead) status(state string) *wps.WaveEvent {
	f.state.State = state
	oref := waveobj.MakeORef(waveobj.OType_Block, wakeLeadBlock).String()
	return &wps.WaveEvent{Event: wps.Event_AgentStatus, Data: baseds.AgentStatusData{ORef: oref, State: state}}
}

func (f *fakeLead) countKind(kind string) int {
	n := 0
	for _, r := range f.rows {
		if r["eventkind"] == kind {
			n++
		}
	}
	return n
}

func seedLeadAsk(oref, askId string, questions int) {
	qs := make([]baseds.AgentAskQuestion, questions)
	for i := range qs {
		qs[i] = baseds.AgentAskQuestion{Question: "which way?", Options: []baseds.AgentAskOption{{Label: "A"}, {Label: "B"}}}
	}
	agentask.GlobalRegistry.Set(oref, agentask.PendingAsk{
		AskId: askId, BlockId: "child", Questions: qs,
		Owner: agentask.AskOwner_Lead, ChannelId: wakeChannel, RunId: wakeRun, TaskId: "t-0", DagOID: "dag-1",
	})
}

func TestWakeSendsToIdleLead(t *testing.T) {
	f := newFakeLead(t)
	PostWake(context.Background(), wakeChannel, wakeRun, finishedLine)
	if len(f.sends) != 1 || f.sends[0] != finishedLine {
		t.Fatalf("an idle lead gets the wake at once, got %q", f.sends)
	}
	if f.countKind(waveobj.RunEventKindLeadWoken) != 1 {
		t.Fatalf("a sent wake records one lead-woken row, got %+v", f.rows)
	}
}

func TestWakeTreatsWaitingAsAtPrompt(t *testing.T) {
	f := newFakeLead(t)
	f.state.State = baseds.AgentState_Waiting
	PostWake(context.Background(), wakeChannel, wakeRun, finishedLine)
	if len(f.sends) != 1 {
		t.Fatalf("a Claude lead idle past a minute reports waiting and must still be woken, got %q", f.sends)
	}
}

// run dca34385: a lead read working after its turn ended held the run-finished wake for 15 minutes, and
// waveapp.log said nothing of what the engine saw
func TestHeldWakeLogsWhatHoldsItOnce(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	var logged bytes.Buffer
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	f.state.State, f.state.Hook = baseds.AgentState_Working, baseds.AgentHook_PostToolUse
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)
	tickWakes(ctx)
	tickWakes(ctx)
	if len(f.sends) != 0 {
		t.Fatalf("a lead reading working is not at its prompt, got %q", f.sends)
	}
	if n := strings.Count(logged.String(), "holds its lead's wake"); n != 1 {
		t.Fatalf("held-wake lines = %d, want 1:\n%s", n, logged.String())
	}
	if !strings.Contains(logged.String(), `state "working" from PostToolUse, asking false`) {
		t.Fatalf("the line must name the state, the hook that reported it and the ask, got:\n%s", logged.String())
	}
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Idle))
	if len(f.sends) != 1 || f.sends[0] != finishedLine {
		t.Fatalf("the held wake goes out at the idle, got %q", f.sends)
	}
	// a later hold is a new case, and is logged again
	f.state.State, f.state.Hook = baseds.AgentState_Working, baseds.AgentHook_PreToolUse
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Working))
	PostWake(ctx, wakeChannel, wakeRun, failedLine)
	if n := strings.Count(logged.String(), "holds its lead's wake"); n != 2 {
		t.Fatalf("held-wake lines = %d after a second hold, want 2:\n%s", n, logged.String())
	}
}

func TestWakeHeldWhileLeadsOwnQuestionIsOpen(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	leadOref := waveobj.MakeORef(waveobj.OType_Block, wakeLeadBlock).String()
	agentask.GlobalRegistry.Set(leadOref, agentask.PendingAsk{AskId: "lead-ask", BlockId: wakeLeadBlock})
	f.state.State = baseds.AgentState_Asking
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Waiting))
	tickWakes(ctx)
	if len(f.sends) != 0 {
		t.Fatalf("a Notification's waiting must not open the lead's question to typed input, got %q", f.sends)
	}
	agentask.GlobalRegistry.Drop(leadOref)
	tickWakes(ctx)
	if len(f.sends) != 1 || f.sends[0] != finishedLine {
		t.Fatalf("the held wake goes out once the question is answered, got %q", f.sends)
	}
}

// DeliverAnswer claims the ask before its first key, so a wake held for the question must keep waiting
// through the typing and on until the lead clears the ask, or it is typed into the open picker.
func TestWakeHeldWhileAnswerIsTypedUntilClear(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	leadOref := waveobj.MakeORef(waveobj.OType_Block, wakeLeadBlock).String()
	agentask.GlobalRegistry.Set(leadOref, agentask.PendingAsk{AskId: "lead-ask", BlockId: wakeLeadBlock, Questions: []baseds.AgentAskQuestion{singleSelect()}})
	f.state.State = baseds.AgentState_Waiting
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)

	typing, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	t.Cleanup(agentask.SetSendInputForTest(func(string, []byte) error {
		once.Do(func() { close(typing); <-release })
		return nil
	}))
	delivered := make(chan error, 1)
	go func() {
		_, err := agentask.DeliverAnswer(leadOref, "lead-ask", []baseds.AgentAnswerItem{{SelectedIndexes: []int{1}}})
		delivered <- err
	}()
	<-typing
	tickWakes(ctx)
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Waiting))
	if len(f.sends) != 0 {
		t.Fatalf("a wake typed while the answer is typed corrupts it, got %q", f.sends)
	}
	close(release)
	if err := <-delivered; err != nil {
		t.Fatalf("deliver: %v", err)
	}
	tickWakes(ctx)
	if len(f.sends) != 0 {
		t.Fatalf("the picker is open until the lead clears the ask, got %q", f.sends)
	}
	agentask.GlobalRegistry.ConfirmClear(leadOref)
	tickWakes(ctx)
	if len(f.sends) != 1 || f.sends[0] != finishedLine {
		t.Fatalf("the held wake goes out once the lead clears the ask, got %q", f.sends)
	}
}

func TestWakeJoinsEventsHeldForBusyLead(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	for _, state := range []string{baseds.AgentState_Working, baseds.AgentState_Asking} {
		f.state.State = state
		PostWake(ctx, wakeChannel, wakeRun, "wake: task t-1 failed (tests), retry spent. wsh jarvis dag status")
		if len(f.sends) != 0 {
			t.Fatalf("a %s lead gets nothing yet, got %q", state, f.sends)
		}
	}
	PostWake(ctx, wakeChannel, wakeRun, "wake: merge conflict landing task t-2. git status")
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Idle))
	want := "wake: task t-1 failed (tests), retry spent. wsh jarvis dag status\n" +
		"wake: task t-1 failed (tests), retry spent. wsh jarvis dag status\n" +
		"wake: merge conflict landing task t-2. git status"
	if len(f.sends) != 1 || f.sends[0] != want {
		t.Fatalf("held events go out as one message when the lead goes idle, got %q", f.sends)
	}
}

func TestWakeConfirmedByWorkingIsNotRetried(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)
	PostWake(ctx, wakeChannel, wakeRun, "wake: second")
	if len(f.sends) != 1 {
		t.Fatalf("no second wake while one is outstanding, got %q", f.sends)
	}
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Working))
	f.now += 3 * WakeConfirmTimeout.Milliseconds()
	tickWakes(ctx)
	if len(f.sends) != 1 {
		t.Fatalf("a confirmed wake is never retried, got %q", f.sends)
	}
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Idle))
	if len(f.sends) != 2 || f.sends[1] != "wake: second" {
		t.Fatalf("the held event goes out when the lead is idle again, got %q", f.sends)
	}
}

func TestWakeRetriesOnceThenLeadIsDead(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)

	f.now += WakeConfirmTimeout.Milliseconds()
	tickWakes(ctx)
	if len(f.sends) != 2 || f.sends[1] != "" {
		t.Fatalf("the single retry presses Enter alone, got %q", f.sends)
	}
	if LeadDead(wakeRun) {
		t.Fatal("one unconfirmed wake is not a dead lead")
	}

	f.now += WakeConfirmTimeout.Milliseconds()
	tickWakes(ctx)
	if !LeadDead(wakeRun) || len(f.sends) != 2 {
		t.Fatalf("an unconfirmed retry makes the lead dead with no further sends, dead=%v sends=%q", LeadDead(wakeRun), f.sends)
	}
	if f.countKind(waveobj.RunEventKindLeadWakeFailed) != 1 {
		t.Fatalf("want one lead-wake-failed row, got %+v", f.rows)
	}

	PostWake(ctx, wakeChannel, wakeRun, "wake: merge conflict landing task t-2. git status")
	if len(f.sends) != 2 || f.countKind(waveobj.RunEventKindLeadWakeFailed) != 2 {
		t.Fatalf("a dead lead's events go on the timeline, not into its terminal: sends=%q rows=%+v", f.sends, f.rows)
	}

	NoteLeadStatus(ctx, f.status(baseds.AgentState_Working))
	if LeadDead(wakeRun) {
		t.Fatal("a lead that reports working is taking wakes again")
	}
}

func TestWakeToExitedLeadMovesQuestionsToUser(t *testing.T) {
	f := newFakeLead(t)
	f.state.Alive = false
	seedLeadAsk("block:child-1", "a1", 1)

	PokeWake(context.Background(), wakeChannel, wakeRun)

	if len(f.sends) != 0 || !LeadDead(wakeRun) {
		t.Fatalf("an exited lead is dead and gets nothing typed, dead=%v sends=%q", LeadDead(wakeRun), f.sends)
	}
	p, _ := agentask.GlobalRegistry.Get("block:child-1")
	if p.Owner != agentask.AskOwner_User || p.Note != leadNotRunningNote {
		t.Fatalf("a dead lead's questions move to the user with the reason, got %+v", p)
	}
	if f.countKind(waveobj.RunEventKindTaskForwarded) != 1 {
		t.Fatalf("want one task-forwarded row, got %+v", f.rows)
	}
}

func TestWakeAnnouncesEachQuestionOnce(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	seedLeadAsk("block:child-1", "a1", 1)
	PokeWake(ctx, wakeChannel, wakeRun)
	if len(f.sends) != 1 || f.sends[0] != "wake: 1 question waiting. wsh jarvis dag asks" {
		t.Fatalf("want the one-question line, got %q", f.sends)
	}

	NoteLeadStatus(ctx, f.status(baseds.AgentState_Working))
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Idle))
	if len(f.sends) != 1 {
		t.Fatalf("an announced question does not wake the lead again, got %q", f.sends)
	}

	seedLeadAsk("block:child-2", "a2", 2)
	PokeWake(ctx, wakeChannel, wakeRun)
	if len(f.sends) != 2 || f.sends[1] != "wake: 3 questions waiting. wsh jarvis dag asks" {
		t.Fatalf("a new ask wakes the lead with the queue's question count, got %q", f.sends)
	}
}

func TestWakeReannouncesRestoredQuestion(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	seedLeadAsk("block:child-1", "a1", 1)
	PokeWake(ctx, wakeChannel, wakeRun)
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Working))
	agentask.GlobalRegistry.Update("block:child-1", "a1", func(p *agentask.PendingAsk) { p.Misses = 1 })

	NoteLeadStatus(ctx, f.status(baseds.AgentState_Idle))

	if len(f.sends) != 2 {
		t.Fatalf("a question back after a failed delivery is announced again, got %q", f.sends)
	}
}

func TestHandoffTypedAloneOnceTheLeadIsAtItsPrompt(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	// the lead is still in the turn that ran `dag submit`
	f.state.State = baseds.AgentState_Working
	PostHandoff(ctx, wakeChannel, wakeRun)
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)
	if len(f.sends) != 0 {
		t.Fatalf("a working lead gets nothing yet, got %q", f.sends)
	}

	NoteLeadStatus(ctx, f.status(baseds.AgentState_Idle))
	if len(f.sends) != 1 || f.sends[0] != HandoffCompact {
		t.Fatalf("the handoff compaction goes out first and alone, got %q", f.sends)
	}
	if f.countKind(waveobj.RunEventKindLeadWoken) != 1 {
		t.Fatalf("the handoff records one lead-woken row, got %+v", f.rows)
	}

	// PreCompact reports working, and the SessionStart after the compaction reports idle
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Working))
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Idle))
	if len(f.sends) != 2 || f.sends[1] != finishedLine {
		t.Fatalf("the held wake follows once the compaction is over, got %q", f.sends)
	}
}

func TestHandoffUnconfirmedIsRetriedLikeAWake(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	PostHandoff(ctx, wakeChannel, wakeRun)
	if len(f.sends) != 1 || f.sends[0] != HandoffCompact {
		t.Fatalf("an idle lead gets the handoff at once, got %q", f.sends)
	}
	f.now += WakeConfirmTimeout.Milliseconds()
	tickWakes(ctx)
	if len(f.sends) != 2 || f.sends[1] != "" {
		t.Fatalf("an unconfirmed handoff is retried with Enter alone, got %q", f.sends)
	}
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Working))
	f.now += 3 * WakeConfirmTimeout.Milliseconds()
	tickWakes(ctx)
	if len(f.sends) != 2 || LeadDead(wakeRun) {
		t.Fatalf("a confirmed handoff is done, sends=%q dead=%v", f.sends, LeadDead(wakeRun))
	}
}

func TestNoLeadRunLaunchesItsLeadAtTheFirstJudgmentEvent(t *testing.T) {
	f := newFakeLead(t)
	f.state = leadState{NoLead: true}
	launched := stubLaunch(t)

	PostWake(context.Background(), wakeChannel, wakeRun, failedLine)

	if len(*launched) != 1 || (*launched)[0] != failedLine {
		t.Fatalf("the first judgment event launches the lead with the wake as its first message, got %q", *launched)
	}
	if len(f.sends) != 0 || LeadDead(wakeRun) {
		t.Fatalf("a lead never launched is not dead and gets nothing typed, dead=%v sends=%q", LeadDead(wakeRun), f.sends)
	}
	if f.countKind(waveobj.RunEventKindLeadLaunched) != 1 || f.countKind(waveobj.RunEventKindLeadWakeFailed) != 0 {
		t.Fatalf("want one lead-launched row and no lead-wake-failed row, got %+v", f.rows)
	}
}

func TestNoLeadQuestionLaunchesTheLeadAndStaysItsQuestion(t *testing.T) {
	f := newFakeLead(t)
	f.state = leadState{NoLead: true}
	launched := stubLaunch(t)
	seedLeadAsk("block:child-1", "a1", 1)

	PokeWake(context.Background(), wakeChannel, wakeRun)

	if len(*launched) != 1 || (*launched)[0] != "wake: 1 question waiting. wsh jarvis dag asks" {
		t.Fatalf("a question launches the lead with the question line, got %q", *launched)
	}
	if p, _ := agentask.GlobalRegistry.Get("block:child-1"); p.Owner != agentask.AskOwner_Lead {
		t.Fatalf("a question raised before the lead exists is still the lead's, got %+v", p)
	}
}

// decision 1: nobody has a judgment to make about a clean finish, and the engine closes the run itself
func TestCleanFinishWithNoLeadLaunchesNothing(t *testing.T) {
	f := newFakeLead(t)
	f.state = leadState{NoLead: true}
	launched := stubLaunch(t)

	PostWake(context.Background(), wakeChannel, wakeRun, finishedLine)

	if len(*launched) != 0 || len(f.rows) != 0 || LeadDead(wakeRun) {
		t.Fatalf("a clean finish starts no lead and records nothing: launched=%q rows=%+v dead=%v", *launched, f.rows, LeadDead(wakeRun))
	}
}

func TestEventsDuringALaunchWaitForTheLead(t *testing.T) {
	f := newFakeLead(t)
	f.state = leadState{NoLead: true}
	launched := stubLaunch(t)
	ctx := context.Background()

	PostWake(ctx, wakeChannel, wakeRun, failedLine)
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)
	tickWakes(ctx)
	if len(*launched) != 1 {
		t.Fatalf("one launch per lead while it starts, got %q", *launched)
	}

	f.state = leadState{BlockId: wakeLeadBlock, TabId: wakeLeadTab, Alive: true, State: baseds.AgentState_Idle}
	leadLaunched(ctx, wakeChannel, wakeRun, nil)
	tickWakes(ctx)

	if len(f.sends) != 1 || f.sends[0] != finishedLine {
		t.Fatalf("an event held while the lead started is typed once it is at its prompt, got %q", f.sends)
	}
}

// the spawn returns with the lead's tab in place before its process is running. Acceptance 4's second
// question arrived in that gap, the lead was judged dead three seconds after its launch, and every question
// went to the human.
func TestAQuestionWhileTheLaunchedLeadStartsWaitsForIt(t *testing.T) {
	f := newFakeLead(t)
	f.state = leadState{NoLead: true}
	stubLaunch(t)
	ctx := context.Background()
	seedLeadAsk("block:child-1", "a1", 1)
	PokeWake(ctx, wakeChannel, wakeRun)

	f.state = leadState{BlockId: wakeLeadBlock, TabId: wakeLeadTab, Starting: true}
	leadLaunched(ctx, wakeChannel, wakeRun, nil)
	seedLeadAsk("block:child-2", "a2", 2)
	PokeWake(ctx, wakeChannel, wakeRun)
	tickWakes(ctx)

	if LeadDead(wakeRun) {
		t.Fatal("a lead whose process is still starting is not dead")
	}
	if p, _ := agentask.GlobalRegistry.Get("block:child-2"); p.Owner == agentask.AskOwner_User {
		t.Fatalf("the question stays with the starting lead, got %+v", p)
	}
	f.state = leadState{BlockId: wakeLeadBlock, TabId: wakeLeadTab, Alive: true, State: baseds.AgentState_Idle}
	tickWakes(ctx)
	if len(f.sends) != 1 {
		t.Fatalf("the waiting question is typed once the lead is at its prompt, got %q", f.sends)
	}
}

func TestALaunchedLeadThatNeverStartsIsDead(t *testing.T) {
	f := newFakeLead(t)
	f.state = leadState{NoLead: true}
	stubLaunch(t)
	ctx := context.Background()
	PostWake(ctx, wakeChannel, wakeRun, failedLine)

	f.state = leadState{BlockId: wakeLeadBlock, TabId: wakeLeadTab, Starting: true}
	leadLaunched(ctx, wakeChannel, wakeRun, nil)
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)
	f.now += WakeConfirmTimeout.Milliseconds()
	tickWakes(ctx)

	if !LeadDead(wakeRun) {
		t.Fatal("a lead still not running a wake-confirm timeout after its launch takes no wakes")
	}
}

func TestFailedLaunchHandsJudgmentToTheUser(t *testing.T) {
	f := newFakeLead(t)
	f.state = leadState{NoLead: true}
	stubLaunch(t)
	ctx := context.Background()
	seedLeadAsk("block:child-1", "a1", 1)
	PokeWake(ctx, wakeChannel, wakeRun)

	leadLaunched(ctx, wakeChannel, wakeRun, errors.New("no route for pi"))

	if !LeadDead(wakeRun) {
		t.Fatal("a lead that could not be started takes no wakes")
	}
	p, _ := agentask.GlobalRegistry.Get("block:child-1")
	if p.Owner != agentask.AskOwner_User || !strings.Contains(p.Note, leadLaunchFailedNote) || !strings.Contains(p.Note, "no route for pi") {
		t.Fatalf("its questions go to the user with why, got %+v", p)
	}
	if f.countKind(waveobj.RunEventKindLeadWakeFailed) != 1 {
		t.Fatalf("want one lead-wake-failed row, got %+v", f.rows)
	}
}

// seedDeadLeadRun is a stored owner run with a submitted dag, its lead not running, and one question its lead owns.
func seedDeadLeadRun(t *testing.T, autonomous bool) (*fakeLead, context.Context, *waveobj.TaskGroup) {
	t.Helper()
	f := newFakeLead(t)
	f.state.Alive = false
	ctx, dag := seedPendingDag(t)
	if err := wstore.UpdateRun(ctx, dag.ChannelId, dag.RunID, func(r *waveobj.Run) error {
		r.DagORef = dag.OID
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := wstore.UpdateDag(ctx, dag.OID, func(g *waveobj.TaskGroup) error {
		g.Autonomous = autonomous
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	seedRunAsk(dag, "block:child-1", "a1")
	return f, ctx, dag
}

func seedRunAsk(dag *waveobj.TaskGroup, oref, askId string) {
	agentask.GlobalRegistry.Set(oref, agentask.PendingAsk{
		AskId: askId, BlockId: "child", Questions: []baseds.AgentAskQuestion{{Question: "which way?"}},
		Owner: agentask.AskOwner_Lead, ChannelId: dag.ChannelId, RunId: dag.RunID, TaskId: "t-0", DagOID: dag.OID,
	})
}

// stubRelaunch records the engine's automatic relaunches and answers each with fn's error.
func stubRelaunch(t *testing.T, fn func() error) *int {
	t.Helper()
	calls := 0
	old := relaunchLeadFn
	relaunchLeadFn = func(context.Context, string, string) error {
		calls++
		return fn()
	}
	restoreAfterStages(t, func() { relaunchLeadFn = old })
	return &calls
}

func killLead(ctx context.Context, dag *waveobj.TaskGroup) {
	wakes.lock.Lock()
	defer wakes.lock.Unlock()
	wakes.leadDiedLocked(ctx, dag.RunID, wakes.runLocked(dag.ChannelId, dag.RunID), jarvis.LeadDown_Exited, leadNotRunningNote)
}

func TestLeadDiedRelaunchesAnAutonomousLead(t *testing.T) {
	_, ctx, dag := seedDeadLeadRun(t, true)
	calls := stubRelaunch(t, func() error { return nil })

	PokeWake(ctx, dag.ChannelId, dag.RunID)
	waitStages(t)

	if *calls != 1 {
		t.Fatalf("a dead autonomous lead is relaunched once, got %d", *calls)
	}
	if p, _ := agentask.GlobalRegistry.Get("block:child-1"); p.Owner != agentask.AskOwner_Lead {
		t.Fatalf("its question stays with the lead, got %+v", p)
	}
}

func TestLeadDiedAutonomousRelaunchFailureMovesQuestionsToTheHuman(t *testing.T) {
	f, ctx, dag := seedDeadLeadRun(t, true)
	release := make(chan struct{})
	calls := stubRelaunch(t, func() error {
		<-release
		return errors.New("no route for pi")
	})

	killLead(ctx, dag)
	seedRunAsk(dag, "block:child-2", "a2")
	PokeWake(ctx, dag.ChannelId, dag.RunID)
	for _, oref := range []string{"block:child-1", "block:child-2"} {
		if p, _ := agentask.GlobalRegistry.Get(oref); p.Owner != agentask.AskOwner_Lead {
			t.Fatalf("while the relaunch runs, questions stay with the lead, got %+v", p)
		}
	}
	close(release)
	waitStages(t)

	if *calls != 1 {
		t.Fatalf("want one relaunch, got %d", *calls)
	}
	for _, oref := range []string{"block:child-1", "block:child-2"} {
		p, _ := agentask.GlobalRegistry.Get(oref)
		if p.Owner != agentask.AskOwner_User || !strings.Contains(p.Note, leadLaunchFailedNote) || !strings.Contains(p.Note, "no route for pi") {
			t.Fatalf("a failed relaunch moves the questions to the human with why, got %+v", p)
		}
	}
	if n := f.countKind(waveobj.RunEventKindTaskForwarded); n != 2 {
		t.Fatalf("want two task-forwarded rows, got %d", n)
	}
}

func TestLeadDiedPastTheRelaunchCapAutonomous(t *testing.T) {
	_, ctx, dag := seedDeadLeadRun(t, true)
	calls := stubRelaunch(t, func() error { return nil })

	for i := 1; i <= MaxAutoRelaunches; i++ {
		killLead(ctx, dag)
		waitStages(t)
		if p, _ := agentask.GlobalRegistry.Get("block:child-1"); *calls != i || p.Owner != agentask.AskOwner_Lead {
			t.Fatalf("death %d: want %d relaunches and the question with the lead, got %d, %+v", i, i, *calls, p)
		}
	}
	killLead(ctx, dag)
	waitStages(t)

	if *calls != MaxAutoRelaunches {
		t.Fatalf("a death past the cap relaunches nothing, got %d relaunches", *calls)
	}
	if p, _ := agentask.GlobalRegistry.Get("block:child-1"); p.Owner != agentask.AskOwner_User || p.Note != leadNotRunningNote {
		t.Fatalf("past the cap the question goes to the human as before, got %+v", p)
	}
}

func TestLeadDiedNonAutonomousIsUnchanged(t *testing.T) {
	f, ctx, dag := seedDeadLeadRun(t, false)
	calls := stubRelaunch(t, func() error { return nil })

	PokeWake(ctx, dag.ChannelId, dag.RunID)
	waitStages(t)

	if *calls != 0 {
		t.Fatalf("a run that asks the human is never relaunched by the engine, got %d", *calls)
	}
	if p, _ := agentask.GlobalRegistry.Get("block:child-1"); p.Owner != agentask.AskOwner_User || p.Note != leadNotRunningNote {
		t.Fatalf("its question goes to the human as before, got %+v", p)
	}
	if f.countKind(waveobj.RunEventKindTaskForwarded) != 1 || f.countKind(waveobj.RunEventKindLeadWakeFailed) != 1 {
		t.Fatalf("want one task-forwarded and one lead-wake-failed row, got %+v", f.rows)
	}
}

// relaunchFixture is an owner run whose lead tab is stale, with the lead's spawn stubbed the way
// spawnRunWorkersWithPrompt does it: EnsureWorkers over jarvis.SpawnRunWorker, then the new oref persisted.
type relaunchFixture struct {
	*mergeFixture
	fake    *fakeLead
	spawns  int
	prompts []string
	stopped []string
}

func newRelaunchFixture(t *testing.T) *relaunchFixture {
	t.Helper()
	f := &relaunchFixture{mergeFixture: newMergeFixture(t, []waveobj.TaskNode{{ID: "t-0", Label: "only"}}), fake: newFakeLead(t)}
	stampLeadTab(t, f.mergeFixture)
	f.fake.state = leadState{BlockId: wakeLeadBlock, TabId: "lead-tab"}
	oldSpawn, oldHook := jarvis.SpawnRunWorker, LaunchLeadHook
	jarvis.SpawnRunWorker = func(_ context.Context, _ runroute.Capability, _, _, _, prompt string, _ jarvis.RunWorkerOptions) (string, error) {
		f.spawns++
		f.prompts = append(f.prompts, prompt)
		return "tab:new-tab", nil
	}
	LaunchLeadHook = func(ctx context.Context, channelId, runId, prompt string) error {
		run, err := wstore.GetRun(ctx, channelId, runId)
		if err != nil {
			return err
		}
		spawned, err := jarvis.EnsureWorkers(ctx, run, runroute.Capability{}, "proj", prompt)
		if err != nil {
			return err
		}
		return wstore.UpdateRun(ctx, channelId, runId, func(r *waveobj.Run) error {
			for i, w := range spawned {
				r.Phases[i].WorkerOrefs = append(r.Phases[i].WorkerOrefs, w.ORef)
			}
			return nil
		})
	}
	oldStop := stopWorkerTab
	stopWorkerTab = func(_ context.Context, oref string) error { f.stopped = append(f.stopped, oref); return nil }
	restoreAfterStages(t, func() { jarvis.SpawnRunWorker, LaunchLeadHook, stopWorkerTab = oldSpawn, oldHook, oldStop })
	return f
}

func TestRelaunchLeadRefusesWhileTheLeadIsAlive(t *testing.T) {
	f := newRelaunchFixture(t)
	f.fake.state.Alive = true
	err := RelaunchLead(f.ctx, f.channel, f.ownerID)
	if err == nil || !strings.Contains(err.Error(), "still running") {
		t.Fatalf("a live lead must not be replaced, got %v", err)
	}
	if f.spawns != 0 || RunTabID(f.owner(t)) != "lead-tab" {
		t.Fatalf("a refused relaunch changes nothing, got %d spawns, tab %q", f.spawns, RunTabID(f.owner(t)))
	}
}

func TestRelaunchLeadReplacesTheStaleTabOref(t *testing.T) {
	f := newRelaunchFixture(t)
	if err := RelaunchLead(f.ctx, f.channel, f.ownerID); err != nil {
		t.Fatal(err)
	}
	if f.spawns != 1 {
		t.Fatalf("want one replacement lead spawned, got %d", f.spawns)
	}
	if got := f.owner(t).Phases[0].WorkerOrefs; len(got) != 1 || got[0] != "tab:new-tab" {
		t.Fatalf("the phase must name only the new tab, got %v", got)
	}
}

// a replaced lead's tab stays for reading, but an armed block would start the dead session again when the
// human opens it: the terminal's resync recreates any engine block whose run is still going.
func TestRelaunchLeadDisarmsTheReplacedLeadTab(t *testing.T) {
	f := newRelaunchFixture(t)
	if err := RelaunchLead(f.ctx, f.channel, f.ownerID); err != nil {
		t.Fatal(err)
	}
	if len(f.stopped) != 1 || f.stopped[0] != "tab:lead-tab" {
		t.Fatalf("want only the dead lead's tab disarmed, got %v", f.stopped)
	}
}

// failLeadGoneRun fails the run's one phase, and nothing but a new lead can finish it
func TestRelaunchLeadTakesUpARunFailedForItsGoneLead(t *testing.T) {
	f := newRelaunchFixture(t)
	if err := failLeadGoneRun(f.ctx, f.channel, f.ownerID, "lead-tab"); err != nil {
		t.Fatal(err)
	}
	if jarvis.RunningPhaseIndex(*f.owner(t)) >= 0 {
		t.Fatal("the fixture's run must be failed")
	}
	if err := RelaunchLead(f.ctx, f.channel, f.ownerID); err != nil {
		t.Fatal(err)
	}
	if run := f.owner(t); run.Status != jarvis.RunStatus_Executing || jarvis.RunningPhaseIndex(*run) != 0 || RunTabID(run) != "new-tab" {
		t.Fatalf("want the run executing under the new lead, got %s %+v", run.Status, run.Phases)
	}
}

func TestRelaunchLeadResumesWakes(t *testing.T) {
	f := newRelaunchFixture(t)
	wakes.lock.Lock()
	wakes.leadDiedLocked(f.ctx, f.ownerID, wakes.runLocked(f.channel, f.ownerID), jarvis.LeadDown_Exited, leadNotRunningNote)
	wakes.lock.Unlock()
	PostWake(f.ctx, f.channel, f.ownerID, failedLine)
	if len(f.fake.sends) != 0 || f.fake.countKind(waveobj.RunEventKindLeadWakeFailed) != 2 {
		t.Fatalf("a dead lead records the wake as failed, got sends %q rows %+v", f.fake.sends, f.fake.rows)
	}
	if err := RelaunchLead(f.ctx, f.channel, f.ownerID); err != nil {
		t.Fatal(err)
	}
	f.fake.state = leadState{BlockId: wakeLeadBlock, TabId: "new-tab", Alive: true, State: baseds.AgentState_Idle}
	PostWake(f.ctx, f.channel, f.ownerID, finishedLine)
	if len(f.fake.sends) != 1 || f.fake.sends[0] != finishedLine {
		t.Fatalf("a wake after the relaunch is delivered, got %q", f.fake.sends)
	}
	if f.fake.countKind(waveobj.RunEventKindLeadWakeFailed) != 2 {
		t.Fatalf("the wake must not be recorded as failed, got %+v", f.fake.rows)
	}
}

func TestRelaunchLeadCarriesTheHeldLines(t *testing.T) {
	f := newRelaunchFixture(t)
	wakes.lock.Lock()
	rw := wakes.runLocked(f.channel, f.ownerID)
	rw.lines = []string{failedLine}
	wakes.leadDiedLocked(f.ctx, f.ownerID, rw, jarvis.LeadDown_Exited, leadNotRunningNote)
	wakes.lock.Unlock()
	PostWake(f.ctx, f.channel, f.ownerID, finishedLine)
	if err := RelaunchLead(f.ctx, f.channel, f.ownerID); err != nil {
		t.Fatal(err)
	}
	if len(f.prompts) != 1 {
		t.Fatalf("want one prompt, got %q", f.prompts)
	}
	p := f.prompts[0]
	for _, want := range []string{failedLine, finishedLine} {
		if !strings.Contains(p, want) {
			t.Errorf("prompt lacks %q:\n%s", want, p)
		}
	}
}

func TestQuietLinesWaitForAWake(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	PostQuiet(ctx, wakeChannel, wakeRun, "t-1 passed review: adds fmtDate")
	if len(f.sends) != 0 {
		t.Fatalf("a quiet line must not wake the lead: %q", f.sends)
	}
	PostWake(ctx, wakeChannel, wakeRun, failedLine)
	want := failedLine + "\nSince your last wake:\nt-1 passed review: adds fmtDate"
	if len(f.sends) != 1 || f.sends[0] != want {
		t.Fatalf("the wake must carry the quiet lines last, got %q", f.sends)
	}
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Working))
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Idle))
	if len(f.sends) != 2 || f.sends[1] != finishedLine {
		t.Fatalf("delivered quiet lines must not repeat, got %q", f.sends)
	}
}

func TestQuietLinesAloneLaunchNoLead(t *testing.T) {
	f := newFakeLead(t)
	f.state = leadState{NoLead: true}
	launched := stubLaunch(t)
	ctx := context.Background()
	PostQuiet(ctx, wakeChannel, wakeRun, "t-1 passed review: adds fmtDate")
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)
	if len(*launched) != 0 {
		t.Fatalf("a clean finish with only quiet lines needs no lead, launched %q", *launched)
	}
}

func TestLaunchedLeadGetsTheQuietLines(t *testing.T) {
	f := newFakeLead(t)
	f.state = leadState{NoLead: true}
	launched := stubLaunch(t)
	ctx := context.Background()
	PostQuiet(ctx, wakeChannel, wakeRun, "t-1 passed review: adds fmtDate")
	PostWake(ctx, wakeChannel, wakeRun, failedLine)
	want := failedLine + "\nSince your last wake:\nt-1 passed review: adds fmtDate"
	if len(*launched) != 1 || (*launched)[0] != want {
		t.Fatalf("the first lead must learn what landed before it, got %q", *launched)
	}
}

func TestWakeLeadsWithTheActionThenCaveatsThenRecaps(t *testing.T) {
	f := newFakeLead(t)
	f.state.State = baseds.AgentState_Working // hold everything until the lead is back at its prompt
	ctx := context.Background()
	PostQuiet(ctx, wakeChannel, wakeRun, "t-1 passed review: recap one")
	PostCaveat(ctx, wakeChannel, wakeRun, "t-2: the CDP screenshot was not taken")
	PostQuiet(ctx, wakeChannel, wakeRun, "t-2 passed review: recap two")
	PostWake(ctx, wakeChannel, wakeRun, "wake: merge conflict in t-3")
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Idle))
	if len(f.sends) != 1 {
		t.Fatalf("want one wake, got %q", f.sends)
	}
	want := strings.Join([]string{
		"wake: merge conflict in t-3",
		"Unverified:",
		"t-2: the CDP screenshot was not taken",
		"Since your last wake:",
		"t-1 passed review: recap one",
		"t-2 passed review: recap two",
	}, "\n")
	if f.sends[0] != want {
		t.Fatalf("wake order:\n%s\nwant:\n%s", f.sends[0], want)
	}
}

func TestWakePutsTheQuestionsLineRightAfterTheAction(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	PostQuiet(ctx, wakeChannel, wakeRun, "t-1 passed review: recap")
	seedLeadAsk("block:child", "ask-1", 1)
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)
	want := finishedLine + "\nwake: 1 question waiting. wsh jarvis dag asks\nSince your last wake:\nt-1 passed review: recap"
	if len(f.sends) != 1 || f.sends[0] != want {
		t.Fatalf("action first, then questions, recaps last: %q", f.sends)
	}
}

func TestRunFinishedUnverifiedBlockComesBeforeTheRecaps(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	PostQuiet(ctx, wakeChannel, wakeRun, "t-1 passed review: recap")
	finished := RunFinishedWake(&waveobj.FinalStage{State: FinalState_Unverified, Unverified: []string{"no screenshot: port taken"}})
	PostWake(ctx, wakeChannel, wakeRun, finished)
	if len(f.sends) != 1 || !strings.HasPrefix(f.sends[0], finished+"\n") {
		t.Fatalf("the finished block, with its unverified list, leads the wake: %q", f.sends)
	}
	if !strings.HasSuffix(f.sends[0], "Since your last wake:\nt-1 passed review: recap") {
		t.Fatalf("recaps come last: %q", f.sends[0])
	}
}

func TestACaveatAloneStartsNoWake(t *testing.T) {
	f := newFakeLead(t)
	PostCaveat(context.Background(), wakeChannel, wakeRun, "t-1: not verified")
	tickWakes(context.Background())
	if len(f.sends) != 0 {
		t.Fatalf("a caveat rides on the next wake, got %q", f.sends)
	}
}

func TestLaunchedLeadGetsTheActionFirst(t *testing.T) {
	f := newFakeLead(t)
	f.state = leadState{NoLead: true}
	launched := stubLaunch(t)
	ctx := context.Background()
	PostQuiet(ctx, wakeChannel, wakeRun, "t-1 passed review: adds fmtDate")
	PostCaveat(ctx, wakeChannel, wakeRun, "t-1: the CDP screenshot was not taken")
	PostWake(ctx, wakeChannel, wakeRun, failedLine)
	want := failedLine + "\nUnverified:\nt-1: the CDP screenshot was not taken\nSince your last wake:\nt-1 passed review: adds fmtDate"
	if len(*launched) != 1 || (*launched)[0] != want {
		t.Fatalf("the launch prompt leads with the action, got %q", *launched)
	}
}

func TestCaveatsAloneLaunchNoLead(t *testing.T) {
	f := newFakeLead(t)
	f.state = leadState{NoLead: true}
	launched := stubLaunch(t)
	ctx := context.Background()
	PostCaveat(ctx, wakeChannel, wakeRun, "t-1: not verified")
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)
	PostWake(ctx, wakeChannel, wakeRun, failedLine)
	want := failedLine
	if len(*launched) != 1 || (*launched)[0] != want {
		t.Fatalf("a clean finish drops its caveats with it, got %q", *launched)
	}
}

// LeadDead reports that runId's lead stopped taking wakes, so its judgment belongs to the human (G8).
func LeadDead(runId string) bool {
	wakes.lock.Lock()
	defer wakes.lock.Unlock()
	rw := wakes.runs[runId]
	return rw != nil && rw.down != nil
}

func TestWakeGoesOverAnIdleSessionsStream(t *testing.T) {
	msgs, done := agentctl.Register("stream-idle")
	defer done()
	if !overStream("stream-idle", "wake: task 1 done", baseds.AgentState_Idle) {
		t.Fatalf("an idle session with a stream was left to be typed into")
	}
	if got := <-msgs; got.Text != "wake: task 1 done" || got.Compact != "" || got.MidTurn {
		t.Fatalf("stream got %+v", got)
	}
}

// typed, the handoff is the slash command; over a stream the mod is asked for the compaction itself.
func TestHandoffGoesOverAStreamAsACompaction(t *testing.T) {
	msgs, done := agentctl.Register("stream-handoff")
	defer done()
	if !overStream("stream-handoff", HandoffCompact, baseds.AgentState_Idle) {
		t.Fatalf("an idle session with a stream was left to be typed into")
	}
	if got := <-msgs; got.Text != HandoffCompact || got.Compact != handoffInstructions {
		t.Fatalf("stream got %+v", got)
	}
}

// a prompt would wait for the running turn to end; a tell is for the turn itself.
func TestTextForABusySessionJoinsItsTurnOverTheStream(t *testing.T) {
	msgs, done := agentctl.Register("stream-busy")
	defer done()
	if !overStream("stream-busy", "stop and rebase", baseds.AgentState_Working) {
		t.Fatalf("a working session with a stream was left to be typed into")
	}
	if got := <-msgs; got.Text != "stop and rebase" || !got.MidTurn {
		t.Fatalf("stream got %+v", got)
	}
}

// Enter alone would submit whatever the human is typing in the composer.
func TestRetryEnterIsNotTypedIntoASessionWithAStream(t *testing.T) {
	msgs, done := agentctl.Register("stream-retry")
	defer done()
	if !overStream("stream-retry", "", baseds.AgentState_Working) {
		t.Fatalf("the retry's Enter was left to be typed")
	}
	if len(msgs) != 0 {
		t.Fatalf("the retry sent %d messages over the stream", len(msgs))
	}
}

// a mod's text reaches the model as a note from the plugin, "not from the user", and after the person's Stop Claude
// Code refuses a mod's prompts until the person types: every box message sent over the stream to an idle session
// bounced back to the box, and the person could send nothing
func TestPersonsTextIsTypedEvenWithAStream(t *testing.T) {
	const working, idle = "6a1e0a52-2d5c-4c3b-9d8e-0f3b7c1a9e01", "6a1e0a52-2d5c-4c3b-9d8e-0f3b7c1a9e02"
	orig := typeWakeFn
	t.Cleanup(func() { typeWakeFn = orig })
	for _, tc := range []struct{ block, state string }{{working, baseds.AgentState_Working}, {idle, baseds.AgentState_Idle}} {
		oref := waveobj.MakeORef(waveobj.OType_Block, tc.block).String()
		wps.Broker.Publish(wps.WaveEvent{Event: wps.Event_AgentStatus, Scopes: []string{oref}, Persist: 1,
			Data: baseds.AgentStatusData{ORef: oref, State: tc.state, Ts: 1}})
		var typed []string
		typeWakeFn = func(_, text string) { typed = append(typed, text) }
		msgs, done := agentctl.Register(tc.block)
		TypeToSession(tc.block, "and the tests")
		done()
		if len(msgs) != 0 {
			t.Fatalf("%s session's stream got %d messages, want none", tc.state, len(msgs))
		}
		if len(typed) != 1 || typed[0] != "and the tests" {
			t.Fatalf("%s session: typed %q, want the text once", tc.state, typed)
		}
	}
}

func TestSessionWithNoStreamIsTyped(t *testing.T) {
	if overStream("no-stream", "wake", baseds.AgentState_Idle) || overStream("no-stream", "", baseds.AgentState_Idle) {
		t.Fatalf("a session with no stream was not left to be typed into")
	}
}

// a wake handed to a mod left nothing in the composer for Enter to submit, so its retry types it whole; a typed one
// is still there, so its retry is Enter alone. how it was sent decides, whatever the stream is by the retry
func TestUnconfirmedWakeRetryFollowsHowItWasSent(t *testing.T) {
	for _, tc := range []struct {
		name            string
		atSend, atRetry bool
		want            string
	}{
		{"streamed, stream still open", true, true, finishedLine},
		{"streamed, session restarted since", true, false, finishedLine},
		{"typed, stream opened since", false, true, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFakeLead(t)
			ctx := context.Background()
			stream := func(open bool) func() {
				if !open {
					return func() {}
				}
				_, done := agentctl.Register(wakeLeadBlock)
				return done
			}
			closeSend := stream(tc.atSend)
			PostWake(ctx, wakeChannel, wakeRun, finishedLine)
			closeSend()
			defer stream(tc.atRetry)()

			f.now += WakeConfirmTimeout.Milliseconds()
			tickWakes(ctx)

			if len(f.sends) != 2 || f.sends[1] != tc.want {
				t.Fatalf("retry typed %q, want %q", f.sends, tc.want)
			}
		})
	}
}

func TestUnconfirmedHandoffIsDroppedAndTheLeadKeepsItsWakes(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	PostHandoff(ctx, wakeChannel, wakeRun)
	PostWake(ctx, wakeChannel, wakeRun, failedLine)

	f.now += WakeConfirmTimeout.Milliseconds()
	tickWakes(ctx)
	f.now += WakeConfirmTimeout.Milliseconds()
	tickWakes(ctx)

	if LeadDead(wakeRun) || f.countKind(waveobj.RunEventKindLeadWakeFailed) != 0 {
		t.Fatalf("a compaction that never ran is not a dead lead, dead=%v rows=%+v", LeadDead(wakeRun), f.rows)
	}
	if got := f.sends[len(f.sends)-1]; got != failedLine {
		t.Fatalf("the held wake goes out once the handoff is given up on, got %q", f.sends)
	}
}

func TestLeadBackAtWorkGetsWhatItMissed(t *testing.T) {
	f := newFakeLead(t)
	ctx := context.Background()
	PostWake(ctx, wakeChannel, wakeRun, finishedLine)
	f.now += WakeConfirmTimeout.Milliseconds()
	tickWakes(ctx)
	f.now += WakeConfirmTimeout.Milliseconds()
	tickWakes(ctx)
	PostWake(ctx, wakeChannel, wakeRun, failedLine)
	sent := len(f.sends)

	// the human typed into the lead's terminal
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Working))
	if f.countKind(waveobj.RunEventKindLeadRevived) != 1 {
		t.Fatalf("a lead back at work records one lead-revived row, got %+v", f.rows)
	}
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Idle))

	if len(f.sends) != sent+1 || f.sends[sent] != failedLine {
		t.Fatalf("the event that arrived while the lead was given up on is its next wake, got %q", f.sends[sent:])
	}
}

func TestRelaunchRevivesALeadGivenUpOnWhoseProcessStillRuns(t *testing.T) {
	f := newRelaunchFixture(t)
	wakes.lock.Lock()
	wakes.leadDiedLocked(f.ctx, f.ownerID, wakes.runLocked(f.channel, f.ownerID), jarvis.LeadDown_Silent, wakeUnconfirmedNote)
	wakes.lock.Unlock()
	PostWake(f.ctx, f.channel, f.ownerID, failedLine)
	f.fake.state = leadState{BlockId: wakeLeadBlock, TabId: "lead-tab", Alive: true, State: baseds.AgentState_Idle}

	if err := RelaunchLead(f.ctx, f.channel, f.ownerID); err != nil {
		t.Fatalf("a live lead given up on is taken back, got %v", err)
	}

	if f.spawns != 0 || RunTabID(f.owner(t)) != "lead-tab" {
		t.Fatalf("a live lead is not replaced, got %d spawns, tab %q", f.spawns, RunTabID(f.owner(t)))
	}
	if len(f.fake.sends) != 1 || f.fake.sends[0] != failedLine {
		t.Fatalf("the lead is woken with what it missed, got %q", f.fake.sends)
	}
	if f.fake.countKind(waveobj.RunEventKindLeadRevived) != 1 {
		t.Fatalf("want one lead-revived row, got %+v", f.fake.rows)
	}
}

// seedLiveLeadRun is seedDeadLeadRun with its lead running at its prompt in wakeLeadTab, and that tab's exits and
// closes resolving to the run.
func seedLiveLeadRun(t *testing.T, autonomous bool) (*fakeLead, context.Context, *waveobj.TaskGroup) {
	t.Helper()
	f, ctx, dag := seedDeadLeadRun(t, autonomous)
	f.state.Alive = true
	if err := setLeadTab(ctx, dag.ChannelId, dag.RunID); err != nil {
		t.Fatal(err)
	}
	old := workerOwnerOf
	workerOwnerOf = func(context.Context, string) (string, string, error) {
		return waveobj.MakeORef(waveobj.OType_Run, dag.RunID).String(), waveobj.MakeORef(waveobj.OType_Channel, dag.ChannelId).String(), nil
	}
	restoreAfterStages(t, func() { workerOwnerOf = old })
	return f, ctx, dag
}

// leadExits is the lead's exit hook heard, with its block read as after by the time the engine judges it.
func (f *fakeLead) leadExits(t *testing.T, ctx context.Context, after leadState) {
	t.Helper()
	f.state = after
	if err := HandleRunWorkerExit(ctx, "tab:"+wakeLeadTab, jarvis.WorkerExit{}); err != nil {
		t.Fatal(err)
	}
	waitStages(t)
}

var exitedLead = leadState{BlockId: wakeLeadBlock, TabId: wakeLeadTab, State: baseds.AgentState_Idle}

func leadDownOf(t *testing.T, dag *waveobj.TaskGroup) *waveobj.RunLeadDown {
	t.Helper()
	run, err := wstore.GetRun(context.Background(), dag.ChannelId, dag.RunID)
	if err != nil {
		t.Fatal(err)
	}
	return run.LeadDown
}

func wantLeadDown(t *testing.T, dag *waveobj.TaskGroup, state string, returning bool) {
	t.Helper()
	if got := leadDownOf(t, dag); got == nil || got.State != state || got.Returning != returning || got.Ts == 0 || got.Reason == "" {
		t.Fatalf("leaddown = %+v, want %s with its time and reason, returning %v", got, state, returning)
	}
}

func wantAskOwner(t *testing.T, owner string) {
	t.Helper()
	if p, _ := agentask.GlobalRegistry.Get("block:child-1"); p.Owner != owner {
		t.Fatalf("the question's owner is %q, want %q", p.Owner, owner)
	}
}

// a lead's exit was noticed at the next wake, which could be hours away, and no surface could read it
func TestAnExitedLeadIsDownAtOnce(t *testing.T) {
	exits := func(f *fakeLead, t *testing.T, ctx context.Context) { f.leadExits(t, ctx, exitedLead) }
	closes := func(f *fakeLead, t *testing.T, ctx context.Context) {
		f.state = leadState{TabId: wakeLeadTab}
		HandleWorkerTabClose(ctx, wakeLeadTab)
		waitStages(t)
	}
	for _, tc := range []struct {
		name       string
		autonomous bool
		stop       func(*fakeLead, *testing.T, context.Context)
		spent      int   // automatic relaunches already used
		relaunch   error // what an automatic relaunch returns
		down       bool
		returning  bool
		relaunches int
		owner      string
	}{
		{"its process exits", false, exits, 0, nil, true, false, 0, agentask.AskOwner_User},
		{"its tab is closed", false, closes, 0, nil, true, false, 0, agentask.AskOwner_User},
		{"an autonomous one exits", true, exits, 0, nil, true, true, 1, agentask.AskOwner_Lead},
		{"an autonomous one exits with no relaunch left", true, exits, MaxAutoRelaunches, nil, true, false, 0, agentask.AskOwner_User},
		{"an autonomous one exits and its relaunch fails", true, exits, 0, errors.New("no route for pi"), true, false, 1, agentask.AskOwner_User},
		{"an autonomous one's tab is closed", true, closes, 0, nil, false, false, 0, agentask.AskOwner_Lead},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f, ctx, dag := seedLiveLeadRun(t, tc.autonomous)
			calls := stubRelaunch(t, func() error { return tc.relaunch })
			wakes.runLocked(dag.ChannelId, dag.RunID).autoRelaunches = tc.spent

			tc.stop(f, t, ctx)

			if *calls != tc.relaunches {
				t.Fatalf("relaunches = %d, want %d", *calls, tc.relaunches)
			}
			wantAskOwner(t, tc.owner)
			if !tc.down {
				if got := leadDownOf(t, dag); got != nil || len(f.rows) != 0 {
					t.Fatalf("leaddown %+v and rows %+v, want today's handling: the next wake's", got, f.rows)
				}
				return
			}
			wantLeadDown(t, dag, jarvis.LeadDown_Exited, tc.returning)
			if n := f.countKind(waveobj.RunEventKindLeadWakeFailed); n != 1 {
				t.Fatalf("want one lead-wake-failed row, got %+v", f.rows)
			}
		})
	}
}

// the exit hook runs before the block reads exited, and a restart from the agent's page is an exit and then a new
// process: neither may start a second lead
func TestAnExitThatIsNoLossMarksNothing(t *testing.T) {
	running := leadState{BlockId: wakeLeadBlock, TabId: wakeLeadTab, Alive: true, State: baseds.AgentState_Working}
	for _, tc := range []struct {
		name   string
		mutate func(*waveobj.Run)
		after  leadState
	}{
		{"restarted from its page", nil, running},
		{"its restart is still starting", nil, leadState{BlockId: wakeLeadBlock, TabId: wakeLeadTab, Starting: true}},
		{"its run is done", func(r *waveobj.Run) { next, _ := jarvis.CompletePhase(*r, 0, nil, 2); *r = next }, exitedLead},
		{"its run is cancelled", func(r *waveobj.Run) { *r = jarvis.CancelRun(*r) }, exitedLead},
		{"it was replaced", func(r *waveobj.Run) { r.Phases[0].WorkerOrefs = []string{"tab:the-new-lead"} }, exitedLead},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f, ctx, dag := seedLiveLeadRun(t, true)
			stubLeadStops(t)
			stubTabDeletes(t, "")
			calls := stubRelaunch(t, func() error { return nil })
			if tc.mutate != nil {
				if err := wstore.UpdateRun(ctx, dag.ChannelId, dag.RunID, func(r *waveobj.Run) error { tc.mutate(r); return nil }); err != nil {
					t.Fatal(err)
				}
			}
			f.leadExits(t, ctx, tc.after)
			if got := leadDownOf(t, dag); got != nil || *calls != 0 || len(f.rows) != 0 {
				t.Fatalf("leaddown %+v, %d relaunches, rows %+v, want none", got, *calls, f.rows)
			}
		})
	}
}

// makeSilent takes dag's lead through a wake it never answers.
func (f *fakeLead) makeSilent(ctx context.Context, dag *waveobj.TaskGroup) {
	PostWake(ctx, dag.ChannelId, dag.RunID, failedLine)
	for range 2 {
		f.now += WakeConfirmTimeout.Milliseconds()
		tickWakes(ctx)
	}
}

func TestASilentLeadWhoseProcessExitsIsHandedOverOnce(t *testing.T) {
	f, ctx, dag := seedLiveLeadRun(t, false)
	f.makeSilent(ctx, dag)
	wantLeadDown(t, dag, jarvis.LeadDown_Silent, false)
	wantAskOwner(t, agentask.AskOwner_User)

	f.leadExits(t, ctx, exitedLead)

	wantLeadDown(t, dag, jarvis.LeadDown_Exited, false)
	if f.countKind(waveobj.RunEventKindLeadWakeFailed) != 1 || f.countKind(waveobj.RunEventKindTaskForwarded) != 1 {
		t.Fatalf("want one hand-over, got %+v", f.rows)
	}
}

func TestALeadThatCouldNotStartIsNotStarted(t *testing.T) {
	f, ctx, dag := seedLiveLeadRun(t, false)
	leadLaunched(ctx, dag.ChannelId, dag.RunID, errors.New("no route for pi"))
	wantLeadDown(t, dag, jarvis.LeadDown_NotStarted, false)

	// a spawn can return before its process fails to start, which only the exit hook then hears
	f, ctx, dag = seedLiveLeadRun(t, false)
	f.leadExits(t, ctx, leadState{BlockId: wakeLeadBlock, TabId: wakeLeadTab, NeverRan: true})
	wantLeadDown(t, dag, jarvis.LeadDown_NotStarted, false)
}

// whether the process runs decides, not which report came last: a hook of a lead that has gone can arrive after its exit
func TestAReportOfADownLeadClearsItOnlyWhenTheLeadIsBack(t *testing.T) {
	for _, tc := range []struct {
		name   string
		silent bool
		alive  bool
		state  string
		clears bool
	}{
		{"an exited one works", false, true, baseds.AgentState_Working, true},
		{"an exited one is at its prompt", false, true, baseds.AgentState_Idle, true},
		{"an exited one's last report", false, false, baseds.AgentState_Working, false},
		{"an exited one's last idle", false, false, baseds.AgentState_Idle, false},
		{"a silent one is still at its prompt", true, true, baseds.AgentState_Idle, false},
		{"a silent one works", true, true, baseds.AgentState_Working, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f, ctx, dag := seedLiveLeadRun(t, false)
			if tc.silent {
				f.makeSilent(ctx, dag)
			} else {
				f.leadExits(t, ctx, exitedLead)
			}
			f.state.Alive = tc.alive
			NoteLeadStatus(ctx, f.status(tc.state))
			if down := leadDownOf(t, dag); (down == nil) != tc.clears {
				t.Fatalf("leaddown = %+v, want cleared %v", down, tc.clears)
			}
			if n := f.countKind(waveobj.RunEventKindLeadRevived); (n == 1) != tc.clears {
				t.Fatalf("lead-revived rows = %d, want one only when it clears", n)
			}
		})
	}
}

func TestRelaunchLeadClearsLeadDown(t *testing.T) {
	seed := func(t *testing.T, state string) (*relaunchFixture, *waveobj.TaskGroup) {
		f := newRelaunchFixture(t)
		wakes.lock.Lock()
		wakes.leadDiedLocked(f.ctx, f.ownerID, wakes.runLocked(f.channel, f.ownerID), state, "stopped")
		wakes.lock.Unlock()
		dag := &waveobj.TaskGroup{ChannelId: f.channel, RunID: f.ownerID}
		wantLeadDown(t, dag, state, false)
		return f, dag
	}
	t.Run("exited", func(t *testing.T) {
		f, dag := seed(t, jarvis.LeadDown_Exited)
		if err := RelaunchLead(f.ctx, f.channel, f.ownerID); err != nil {
			t.Fatal(err)
		}
		if down := leadDownOf(t, dag); down != nil || f.fake.countKind(waveobj.RunEventKindLeadLaunched) != 1 {
			t.Fatalf("leaddown %+v, rows %+v, want it cleared with one lead-launched row", down, f.fake.rows)
		}
	})
	t.Run("silent with its process running", func(t *testing.T) {
		f, dag := seed(t, jarvis.LeadDown_Silent)
		f.fake.state.Alive = true
		if err := RelaunchLead(f.ctx, f.channel, f.ownerID); err != nil {
			t.Fatal(err)
		}
		if down := leadDownOf(t, dag); down != nil || f.fake.countKind(waveobj.RunEventKindLeadRevived) != 1 {
			t.Fatalf("leaddown %+v, rows %+v, want it cleared with one lead-revived row", down, f.fake.rows)
		}
	})
	t.Run("the spawn fails", func(t *testing.T) {
		f, dag := seed(t, jarvis.LeadDown_Exited)
		LaunchLeadHook = func(context.Context, string, string, string) error { return errors.New("no route for pi") }
		if err := RelaunchLead(f.ctx, f.channel, f.ownerID); err == nil {
			t.Fatal("want the spawn's error")
		}
		wantLeadDown(t, dag, jarvis.LeadDown_NotStarted, false)
	})
}

// the run's page reads run:, the run lists read channel:, and a frontend update is strictly per oref
func TestLeadDownChangesPublishBothORefs(t *testing.T) {
	f, ctx, dag := seedLiveLeadRun(t, false)
	sent := map[string]int{}
	old := sendRunUpdates
	sendRunUpdates = func(channelId, runId string) { sent[channelId+"/"+runId]++ }
	restoreAfterStages(t, func() { sendRunUpdates = old })

	f.leadExits(t, ctx, exitedLead)
	f.leadExits(t, ctx, exitedLead) // nothing new to say
	if n := sent[dag.ChannelId+"/"+dag.RunID]; n != 1 {
		t.Fatalf("published %d times for one change", n)
	}
	f.state.Alive = true
	NoteLeadStatus(ctx, f.status(baseds.AgentState_Working))
	if n := sent[dag.ChannelId+"/"+dag.RunID]; n != 2 {
		t.Fatalf("published %d times once it is back, want 2", n)
	}
}
