// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const typedCompact = "compact"

// fakes stands in for the processes: a block runs while the test says so and its block is armed, so a stop the code
// makes reads as stopped and a resume as running. typed is what reached the session, in order; keyed what was typed
// into its terminal as the person's own; started the prompt each process start (a first start or a resume) ran with.
type fakes struct {
	mu       sync.Mutex
	running  map[string]bool
	typed    []string
	keyed    []string
	started  []string
	root     string
	resumeCh chan string
}

func fake(t *testing.T) *fakes {
	t.Helper()
	f := &fakes{running: map[string]bool{}, root: t.TempDir(), resumeCh: make(chan string, 8)}
	t.Cleanup(effortstore.UseRootForTest(f.root))
	t.Cleanup(memgate.SetStoreDirForTest(t.TempDir()))
	t.Cleanup(memgate.SetFreeForTest(func() (uint64, error) { return ^uint64(0), nil }))
	prevRunning, prevLine, prevType, prevCompact := sessionRunning, sendLine, typeLine, sendCompact
	sessionRunning = func(blockId string) bool {
		f.mu.Lock()
		defer f.mu.Unlock()
		return f.running[blockId] && armed(t, blockId)
	}
	sendLine = func(_ string, text string) { f.record(text) }
	typeLine = func(_ string, text string) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.keyed = append(f.keyed, text)
	}
	sendCompact = func(string) { f.record(typedCompact) }
	t.Cleanup(agentworker.SetStartForTest(func(_ context.Context, _, blockId string) error {
		prompt := blockMeta(t, blockId).GetStringList(waveobj.MetaKey_CmdArgs)
		f.mu.Lock()
		f.running[blockId] = true
		f.started = append(f.started, prompt[len(prompt)-1])
		f.mu.Unlock()
		f.resumeCh <- prompt[len(prompt)-1]
		return nil
	}))
	t.Cleanup(func() {
		sessionRunning, sendLine, typeLine, sendCompact = prevRunning, prevLine, prevType, prevCompact
		mu.Lock()
		clear(sessions)
		mu.Unlock()
	})
	return f
}

func (f *fakes) record(text string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.typed = append(f.typed, text)
}

func (f *fakes) typedLines() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.typed)
}

func (f *fakes) keyedLines() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.keyed)
}

func (f *fakes) startPrompts() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.started)
}

type seeded struct {
	oid, tabId, blockId string
}

// conductor seeds an auto initiative past its kickoff and its conductor's tab, stored as a start leaves it, running
// when running is set.
func (f *fakes) conductor(t *testing.T, running bool) seeded {
	t.Helper()
	ctx := context.Background()
	oid := uuid.NewString()
	tabId, blockORef := seedTab(t, waveobj.MetaMapType{
		waveobj.MetaKey_SessionConductor: "effort:" + oid,
		waveobj.MetaKey_SessionAgent:     "claude",
	})
	blockId := blockORef[len("block:"):]
	meta := waveobj.MetaMapType{
		waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd,
		waveobj.MetaKey_CmdCwd:     t.TempDir(),
		agentworker.MetaSessionId:  "sess-" + oid[:8],
		"agent:baseargs":           []string{"--permission-mode", "bypassPermissions"},
	}
	if _, err := wstore.UpdateObjectMeta(ctx, waveobj.MakeORef(waveobj.OType_Block, blockId), meta, false); err != nil {
		t.Fatal(err)
	}
	e := &waveobj.Effort{OID: oid, Title: "parser", Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Conductor: "tab:" + tabId, Kickoff: "kickoff.md"}}
	if err := effortstore.Create(ctx, e); err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	f.running[blockId] = running
	f.mu.Unlock()
	t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: blockId}) })
	return seeded{oid, tabId, blockId}
}

// status publishes the conductor's status as of at and hands it to NoteStatus, as publishEvent does.
func (s seeded) status(t *testing.T, state, hook string, at time.Time) {
	t.Helper()
	ev := blockcontroller.AgentStatusEvent(s.blockId, state, "claude", at.UnixMilli())
	data := ev.Data.(baseds.AgentStatusData)
	data.Hook = hook
	ev.Data = data
	wps.Broker.Publish(ev)
	NoteStatus(context.Background(), &data)
}

// publish publishes the conductor's status alone, so only the tick acts on it.
func (s seeded) publish(t *testing.T, state string) {
	t.Helper()
	wps.Broker.Publish(blockcontroller.AgentStatusEvent(s.blockId, state, "claude", time.Now().UnixMilli()))
}

func (s seeded) ended(t *testing.T) {
	t.Helper()
	ev := blockcontroller.AgentStatusEvent(s.blockId, baseds.AgentState_Idle, "claude", time.Now().UnixMilli())
	data := ev.Data.(baseds.AgentStatusData)
	data.Ended = true
	ev.Data = data
	wps.Broker.Publish(ev)
	NoteStatus(context.Background(), &data)
}

// contextAt reports the conductor's context share of a 1M window, as its status line does.
func (s seeded) contextAt(pct float64) {
	NoteStatus(context.Background(), &baseds.AgentStatusData{ORef: "block:" + s.blockId, Usage: &baseds.AgentUsage{ContextPct: pct, ContextMax: 1_000_000}})
}

func (s seeded) pending(t *testing.T) []string {
	t.Helper()
	e, err := effortstore.Get(context.Background(), s.oid)
	if err != nil {
		t.Fatal(err)
	}
	return e.Autonomy.Pending
}

func armed(t *testing.T, blockId string) bool {
	t.Helper()
	return blockMeta(t, blockId).GetString(waveobj.MetaKey_Controller, "") != ""
}

func blockMeta(t *testing.T, blockId string) waveobj.MetaMapType {
	t.Helper()
	b, err := wstore.DBMustGet[*waveobj.Block](context.Background(), blockId)
	if err != nil {
		t.Fatal(err)
	}
	return b.Meta
}

func TestLinePostedWhileWorkingIsTypedJoinedOnceIdle(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, true)
	ctx := context.Background()
	c.status(t, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, time.Now())

	Post(ctx, c.oid, "initiative: run aaaa1111 landed (chunk parser)")
	Post(ctx, c.oid, "initiative: chunk unblocked: lexer")
	if got := f.typedLines(); len(got) != 0 {
		t.Fatalf("typed %q into a conductor at work", got)
	}
	// the record on disk, not a cached copy, holds what is owed
	effortstore.UseRootForTest(f.root)
	if got := c.pending(t); len(got) != 2 {
		t.Fatalf("pending after a reload %q, want both lines owed", got)
	}

	c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())
	want := []string{"initiative: run aaaa1111 landed (chunk parser)\ninitiative: chunk unblocked: lexer"}
	if got := f.typedLines(); !slices.Equal(got, want) {
		t.Fatalf("typed %q, want the queue joined once: %q", got, want)
	}
	if got := c.pending(t); len(got) != 0 {
		t.Errorf("pending %q after delivery, want none", got)
	}
	c.status(t, baseds.AgentState_Waiting, baseds.AgentHook_Notification, time.Now())
	if got := f.typedLines(); len(got) != 1 {
		t.Errorf("typed %q: a delivered line went twice", got)
	}
}

func TestLinePostedToAStoppedConductorResumesItAfterAdmission(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, false)
	ctx := context.Background()
	// an empty book always admits, so another claim holds the memory
	held, ok := memgate.TryAdmit(memgate.Request{Tag: memgate.Tag{RunId: "run-1", TaskId: "t-1", Role: memgate.RoleWorker}})
	if !ok {
		t.Fatal("an empty book must admit")
	}
	t.Cleanup(held.Release)
	free := uint64(0)
	t.Cleanup(memgate.SetFreeForTest(func() (uint64, error) { return free, nil }))

	Post(ctx, c.oid, "initiative: resumed")
	if got := f.startPrompts(); len(got) != 0 {
		t.Fatalf("resumed %q past a refused admission", got)
	}
	if got := c.pending(t); !slices.Equal(got, []string{"initiative: resumed"}) {
		t.Fatalf("pending %q after a refused admission, want the line still owed", got)
	}

	Post(ctx, c.oid, "initiative: usage limit reset")
	free = ^uint64(0)
	sessionTick(ctx)
	want := []string{"initiative: resumed\ninitiative: usage limit reset"}
	if got := f.startPrompts(); !slices.Equal(got, want) {
		t.Fatalf("resumed with %q, want its own session resumed with the lines %q", got, want)
	}
	if got := blockMeta(t, c.blockId).GetStringList(waveobj.MetaKey_CmdArgs); got[0] != "--resume" || got[1] != "sess-"+c.oid[:8] {
		t.Errorf("args %q, want its own session resumed", got)
	}
	if got := c.pending(t); len(got) != 0 {
		t.Errorf("pending %q after the resume, want none", got)
	}
}

const (
	landedLine    = "initiative: run aaaa1111 landed (chunk parser)"
	unblockedLine = "initiative: chunk unblocked: lexer"
)

// inKickoff and onPi edit a seeded conductor into one Arc never compacts
func inKickoff(a *waveobj.EffortAutonomy) { a.Kickoff = "" }
func onPi(a *waveobj.EffortAutonomy)      { a.Harness = "pi" }

// edit changes the seeded initiative's autonomy; nil leaves it handed off on claude
func (s seeded) edit(t *testing.T, fn func(a *waveobj.EffortAutonomy)) {
	t.Helper()
	if fn == nil {
		return
	}
	err := effortstore.Update(context.Background(), s.oid, func(e *waveobj.Effort) error {
		fn(e.Autonomy)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestCompactionBeforeALineAtAChunkBoundary(t *testing.T) {
	cases := []struct {
		name string
		edit func(a *waveobj.EffortAutonomy)
		pct  float64
		line string // "" posts nothing
		want []string
	}{
		{"landed at 30%", nil, 30, landedLine, []string{typedCompact, landedLine}},
		{"held at 35%", nil, 35, "initiative: run aaaa1111 held: Final failed", []string{typedCompact, "initiative: run aaaa1111 held: Final failed"}},
		{"landed under 30%", nil, 29, landedLine, []string{landedLine}},
		{"not a chunk boundary under 40%", nil, 39, unblockedLine, []string{unblockedLine}},
		{"not a chunk boundary at 40%", nil, 40, unblockedLine, []string{typedCompact, unblockedLine}},
		{"any prompt at 40%", nil, 40, "", []string{typedCompact}},
		{"in the kickoff at 90%", inKickoff, 90, landedLine, []string{landedLine}},
		{"a pi conductor at 90%", onPi, 90, landedLine, []string{landedLine}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, true)
			c.edit(t, tc.edit)
			ctx := context.Background()
			c.status(t, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, time.Now())
			c.contextAt(tc.pct)
			if tc.line != "" {
				Post(ctx, c.oid, tc.line)
			}

			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())
			// the compaction's own turn: it works, then its session starts again at the prompt
			c.status(t, baseds.AgentState_Working, "", time.Now().Add(time.Millisecond))
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_SessionStart, time.Now().Add(2*time.Millisecond))
			if got := f.typedLines(); !slices.Equal(got, tc.want) {
				t.Fatalf("typed %q, want %q", got, tc.want)
			}
		})
	}
}

// a stopped conductor is resumed into its compaction, and its lines follow once the compaction ends
func TestStoppedConductorResumesIntoACompaction(t *testing.T) {
	cases := []struct {
		name        string
		edit        func(a *waveobj.EffortAutonomy)
		pct         float64
		line        string
		wantResumed string
		wantTyped   []string
	}{
		{"landed at 30%", nil, 30, landedLine, compactCommand, []string{landedLine}},
		{"not a chunk boundary at 40%", nil, 40, unblockedLine, compactCommand, []string{unblockedLine}},
		{"landed under 30%", nil, 29, landedLine, landedLine, nil},
		{"not a chunk boundary under 40%", nil, 39, unblockedLine, unblockedLine, nil},
		{"in the kickoff at 90%", inKickoff, 90, landedLine, landedLine, nil},
		{"a pi conductor at 90%", onPi, 90, landedLine, landedLine, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, false)
			c.edit(t, tc.edit)
			ctx := context.Background()
			// the share its session last reported before Arc stopped it
			c.contextAt(tc.pct)

			Post(ctx, c.oid, tc.line)
			if got := f.startPrompts(); !slices.Equal(got, []string{tc.wantResumed}) {
				t.Fatalf("resumed with %q, want %q", got, tc.wantResumed)
			}
			// the resume's own reports: its session start at the prompt, and its status line still at the old share
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_SessionStart, time.Now())
			c.contextAt(tc.pct)
			if got := f.typedLines(); len(got) != 0 {
				t.Fatalf("typed %q before the compaction ended", got)
			}
			// the compaction's own turn
			c.status(t, baseds.AgentState_Working, "", time.Now().Add(time.Millisecond))
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_SessionStart, time.Now().Add(2*time.Millisecond))
			if got := f.typedLines(); !slices.Equal(got, tc.wantTyped) {
				t.Fatalf("typed %q after the compaction, want %q", got, tc.wantTyped)
			}
			if got := c.pending(t); len(got) != 0 {
				t.Errorf("pending %q, want every line delivered", got)
			}
		})
	}
}

func TestLineWaitsForTheCompactionToFinish(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, true)
	ctx := context.Background()
	c.contextAt(70)
	Post(ctx, c.oid, "initiative: run aaaa1111 landed")
	c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())
	// claude's idle notification lands while the compaction has not begun
	c.status(t, baseds.AgentState_Waiting, baseds.AgentHook_Notification, time.Now().Add(time.Millisecond))
	if got := f.typedLines(); !slices.Equal(got, []string{typedCompact}) {
		t.Fatalf("typed %q, want only the compaction until it finishes", got)
	}
}

// a worker's notice held for a stopped conductor is owed to it, and restarts it
func TestWorkerNoticeForAStoppedConductorResumesIt(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, false)
	plainTab, _ := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionAgent: "claude"})

	if agentworker.ConductorNotice(context.Background(), plainTab, "notice") {
		t.Fatal("a tab that is no conductor took a notice")
	}
	if !agentworker.ConductorNotice(context.Background(), c.tabId, "[worker notice]") {
		t.Fatal("the conductor did not take the notice")
	}
	select {
	case got := <-f.resumeCh:
		if got != "[worker notice]" {
			t.Fatalf("resumed with %q, want the notice", got)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the conductor was not resumed for the notice")
	}
}

// compactedTo runs a running conductor through a chunk boundary at 35%, Arc's compaction there, and the turn after it,
// whose status line reports pct
func (s seeded) compactedTo(t *testing.T, pct float64) {
	t.Helper()
	s.contextAt(35)
	Post(context.Background(), s.oid, landedLine)
	s.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())
	// the compaction's own turn, which ends with the landed line typed
	s.status(t, baseds.AgentState_Working, "", time.Now().Add(time.Millisecond))
	s.status(t, baseds.AgentState_Idle, baseds.AgentHook_SessionStart, time.Now().Add(2*time.Millisecond))
	// the turn the landed line opened
	s.status(t, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, time.Now().Add(3*time.Millisecond))
	s.contextAt(pct)
	s.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now().Add(4*time.Millisecond))
}

// freshStarted reports a fresh session started in the conductor's tab with the line: a new session id, not a resume
func (s seeded) freshStarted(t *testing.T, f *fakes, n int, line string) {
	t.Helper()
	got := f.startPrompts()
	if len(got) != n {
		t.Fatalf("started %d processes (%q), want %d", len(got), got, n)
	}
	prompt := got[n-1]
	for _, want := range []string{s.oid, "kickoff.md", lineRestarted, line} {
		if !strings.Contains(prompt, want) {
			t.Errorf("fresh session's prompt %q does not name %q", prompt, want)
		}
	}
	m := blockMeta(t, s.blockId)
	if id := m.GetString(agentworker.MetaSessionId, ""); id == "" || id == "sess-"+s.oid[:8] {
		t.Errorf("session id %q, want a new session", id)
	}
	if args := m.GetStringList(waveobj.MetaKey_CmdArgs); slices.Contains(args, "--resume") {
		t.Errorf("args %q resume the old session", args)
	}
	if p := s.pending(t); len(p) != 0 {
		t.Errorf("pending %q, want the lines the fresh session carried dropped", p)
	}
}

func TestFreshSessionWhenACompactionLeavesTheShareHigh(t *testing.T) {
	cases := []struct {
		name    string
		edit    func(a *waveobj.EffortAutonomy)
		pct     float64
		stopped bool // Arc stops it before the next line
		fresh   bool
	}{
		{"still at 30% at its prompt", nil, 30, false, true},
		{"still at 30% once stopped", nil, 30, true, true},
		{"under 30%", nil, 29, false, false},
		{"in the kickoff at 90%", inKickoff, 90, false, false},
		{"a pi conductor at 90%", onPi, 90, false, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, true)
			c.edit(t, tc.edit)
			c.compactedTo(t, tc.pct)
			if tc.stopped {
				f.mu.Lock()
				f.running[c.blockId] = false
				f.mu.Unlock()
			}

			Post(context.Background(), c.oid, unblockedLine)
			switch {
			case tc.fresh:
				c.freshStarted(t, f, 1, unblockedLine)
			case len(f.startPrompts()) != 0:
				t.Fatalf("started %q, want the line typed into its session", f.startPrompts())
			case f.typedLines()[len(f.typedLines())-1] != unblockedLine:
				t.Fatalf("typed %q, want the line last", f.typedLines())
			}
		})
	}
}

// one fresh session in a row: the next starts only after a compaction brought the share under 30%
func TestFreshSessionHeldBackUntilACompactionFreesRoom(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, true)
	ctx := context.Background()
	c.compactedTo(t, 35)
	Post(ctx, c.oid, unblockedLine)
	c.freshStarted(t, f, 1, unblockedLine)

	c.compactedTo(t, 35)
	Post(ctx, c.oid, "initiative: chunk unblocked: printer")
	if got := f.startPrompts(); len(got) != 1 {
		t.Fatalf("started %q: a second fresh session in a row", got)
	}
	if got := f.typedLines(); got[len(got)-1] != "initiative: chunk unblocked: printer" {
		t.Fatalf("typed %q, want the held-back line typed", got)
	}

	c.compactedTo(t, 20)
	c.compactedTo(t, 35)
	Post(ctx, c.oid, "initiative: chunk unblocked: emitter")
	c.freshStarted(t, f, 2, "initiative: chunk unblocked: emitter")
}

func TestMessageToAStoppedConductorResumesItsSession(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, false)
	ctx := context.Background()
	// an empty book always admits, so another claim holds the memory
	held, ok := memgate.TryAdmit(memgate.Request{Tag: memgate.Tag{RunId: "run-1", TaskId: "t-1", Role: memgate.RoleWorker}})
	if !ok {
		t.Fatal("an empty book must admit")
	}
	t.Cleanup(held.Release)
	free := uint64(0)
	t.Cleanup(memgate.SetFreeForTest(func() (uint64, error) { return free, nil }))

	if _, err := Message(ctx, c.tabId, "try the other parser", true); err == nil || !strings.Contains(err.Error(), "memory is short") {
		t.Fatalf("err = %v, want the refused start's", err)
	}
	if got := c.pending(t); len(got) != 0 || len(f.startPrompts()) != 0 {
		t.Fatalf("a refused message left %q owed and started %q, want nothing sent", got, f.startPrompts())
	}

	free = ^uint64(0)
	if taken, err := Message(ctx, c.tabId, "try the other parser", true); err != nil || !taken {
		t.Fatalf("taken %v, %v; want the message resumed with", taken, err)
	}
	if got := f.startPrompts(); !slices.Equal(got, []string{"try the other parser"}) {
		t.Fatalf("resumed with %q, want the text alone", got)
	}
	if got := blockMeta(t, c.blockId).GetStringList(waveobj.MetaKey_CmdArgs); got[0] != "--resume" || got[1] != "sess-"+c.oid[:8] {
		t.Errorf("args %q, want its own session resumed", got)
	}
}

// a line that resumed the conductor first leaves it booting: the message waits for the prompt after that turn, then
// is typed as the person's own when it is theirs, and goes as Arc's lines do when not
func TestMessageToAConductorALineResumedWaitsForItsPrompt(t *testing.T) {
	const msg = "try the other parser"
	for _, tc := range []struct {
		name, startHook string // pi names no hook on its session start
		person          bool
		streamed, keyed []string
	}{
		{"claude", baseds.AgentHook_SessionStart, true, nil, []string{msg}},
		{"pi", "", true, nil, []string{msg}},
		{"not from the person", baseds.AgentHook_SessionStart, false, []string{msg}, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, false)
			ctx := context.Background()
			Post(ctx, c.oid, unblockedLine)

			if taken, err := Message(ctx, c.tabId, msg, tc.person); err != nil || !taken {
				t.Fatalf("taken %v, %v; want the message owed", taken, err)
			}
			c.status(t, baseds.AgentState_Idle, tc.startHook, time.Now())
			sessionTick(ctx)
			if got, keyed := f.typedLines(), f.keyedLines(); len(got) != 0 || len(keyed) != 0 {
				t.Fatalf("sent %q and typed %q into a session still booting", got, keyed)
			}
			c.status(t, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, time.Now().Add(time.Millisecond))
			if taken, err := Message(ctx, c.tabId, "and the docs", tc.person); err != nil || taken {
				t.Fatalf("taken %v, %v; want a message to a session at work left to the caller", taken, err)
			}
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now().Add(2*time.Millisecond))
			c.status(t, baseds.AgentState_Waiting, baseds.AgentHook_Notification, time.Now().Add(3*time.Millisecond))
			if got := f.startPrompts(); !slices.Equal(got, []string{unblockedLine}) {
				t.Errorf("started %q, want the session started once, for the line", got)
			}
			if got := f.typedLines(); !slices.Equal(got, tc.streamed) {
				t.Errorf("sent %q, want %q", got, tc.streamed)
			}
			if got := f.keyedLines(); !slices.Equal(got, tc.keyed) {
				t.Errorf("typed %q, want %q", got, tc.keyed)
			}
		})
	}
}

// a person's line held while the conductor boots survives an Arc restart in that window: with nothing else owed it
// resumes the stopped conductor, and with a line owed it waits for the prompt after that line's resume
func TestPersonLineHeldAcrossAnArcRestartIsDelivered(t *testing.T) {
	const msg = "try the other parser"
	for _, tc := range []struct {
		name           string
		owed           []string
		started, keyed []string
	}{
		{"nothing else owed", nil, []string{unblockedLine, msg}, nil},
		{"a line owed too", []string{landedLine}, []string{unblockedLine, landedLine}, []string{msg}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, false)
			ctx := context.Background()
			Post(ctx, c.oid, unblockedLine)
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_SessionStart, time.Now())
			if taken, err := Message(ctx, c.tabId, msg, true); err != nil || !taken {
				t.Fatalf("taken %v, %v; want the message held", taken, err)
			}
			for _, line := range tc.owed {
				Post(ctx, c.oid, line)
			}

			// the restart: no process and no memory survives, only the record on disk
			mu.Lock()
			clear(sessions)
			mu.Unlock()
			f.setRunning(c.blockId, false)
			effortstore.UseRootForTest(f.root)
			settleAtBoot(ctx)
			sessionTick(ctx)
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_SessionStart, time.Now().Add(time.Millisecond))
			c.status(t, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, time.Now().Add(2*time.Millisecond))
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now().Add(3*time.Millisecond))

			if got := f.startPrompts(); !slices.Equal(got, tc.started) {
				t.Errorf("started %q, want %q", got, tc.started)
			}
			if got := f.keyedLines(); !slices.Equal(got, tc.keyed) {
				t.Errorf("typed %q, want %q", got, tc.keyed)
			}
			if got := f.typedLines(); len(got) != 0 {
				t.Errorf("sent %q, want the person's line never streamed as Arc's", got)
			}
			e, err := effortstore.Get(ctx, c.oid)
			if err != nil {
				t.Fatal(err)
			}
			if len(e.Autonomy.PersonHeld) != 0 || len(e.Autonomy.Pending) != 0 {
				t.Errorf("held %q, owed %q after delivery, want none", e.Autonomy.PersonHeld, e.Autonomy.Pending)
			}
		})
	}
}

// a person's line held for a conductor whose tab then closed at rest opens its replacement, which types it at its first
// prompt after the launch turn; until then it stays held
func TestPersonLineHeldForAClosedConductorOpensItsReplacement(t *testing.T) {
	const msg = "try the other parser"
	f := fake(t)
	dir := t.TempDir()
	prev := projectDir
	projectDir = func(string) string { return dir }
	t.Cleanup(func() { projectDir = prev })
	ctx := context.Background()
	ws, err := wcore.CreateWorkspace(ctx, "", "", "", false, false)
	if err != nil {
		t.Fatal(err)
	}
	oid := uuid.NewString()
	if err := effortstore.Create(ctx, &waveobj.Effort{OID: oid, Title: "parser", Project: "proj", Status: effortActive,
		Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Workspace: ws.OID, Kickoff: "kickoff.md", PersonHeld: []string{msg}}}); err != nil {
		t.Fatal(err)
	}

	sessionTick(ctx)
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		t.Fatal(err)
	}
	s := sessionOf(ctx, e.Autonomy.Conductor)
	if s == nil {
		t.Fatalf("conductor %q, want a replacement opened for the held line", e.Autonomy.Conductor)
	}
	t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: s.blockId}) })
	if got := f.startPrompts(); len(got) != 1 || strings.Contains(got[0], msg) {
		t.Fatalf("started %q, want one launch without the person's line", got)
	}
	if !slices.Equal(e.Autonomy.PersonHeld, []string{msg}) {
		t.Fatalf("held %q after the replacement started, want the line kept for its prompt", e.Autonomy.PersonHeld)
	}

	c := seeded{oid, s.tabId, s.blockId}
	c.status(t, baseds.AgentState_Idle, baseds.AgentHook_SessionStart, time.Now())
	c.status(t, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, time.Now().Add(time.Millisecond))
	if got := f.keyedLines(); len(got) != 0 {
		t.Fatalf("typed %q before the launch turn ended", got)
	}
	c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now().Add(2*time.Millisecond))
	if got := f.keyedLines(); !slices.Equal(got, []string{msg}) {
		t.Errorf("typed %q, want the person's line at the first prompt", got)
	}
	if e, err = effortstore.Get(ctx, oid); err != nil {
		t.Fatal(err)
	}
	if len(e.Autonomy.PersonHeld) != 0 {
		t.Errorf("held %q after delivery, want none", e.Autonomy.PersonHeld)
	}
}

// a message that resumes a conductor cut off mid-turn does not swallow the restart it is owed
func TestMessageToAConductorCutOffMidTurnKeepsItsRestartOwed(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, true)
	c.status(t, baseds.AgentState_Working, baseds.AgentHook_PreToolUse, time.Now())
	f.setRunning(c.blockId, false)

	if _, err := Message(context.Background(), c.tabId, "try the other parser", true); err != nil {
		t.Fatal(err)
	}
	if got := c.pending(t); !slices.Equal(got, []string{lineRestarted}) {
		t.Fatalf("owed %q, want its restart", got)
	}
}
