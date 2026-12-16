// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// helper is a worker tab, as a start leaves it: owing its notice, and stamped with the initiative when it is a
// conductor's.
type helper struct{ tabId, blockId string }

func seedHelper(t *testing.T, parentTab, initiative string) helper {
	t.Helper()
	meta := waveobj.MetaMapType{agentworker.MetaParentTab: parentTab, waveobj.MetaKey_SessionAgent: "claude"}
	if initiative != "" {
		meta[agentworker.MetaWorkerInitiative] = "effort:" + initiative
	}
	tabId, blockORef := seedTab(t, meta)
	h := helper{tabId, strings.TrimPrefix(blockORef, "block:")}
	owed := waveobj.MetaMapType{waveobj.MetaKey_Controller: "cmd", agentworker.MetaNoticeOwed: true}
	if _, err := wstore.UpdateObjectMeta(context.Background(), waveobj.MakeORef(waveobj.OType_Block, h.blockId), owed, false); err != nil {
		t.Fatal(err)
	}
	return h
}

func (h helper) tab(t *testing.T) *waveobj.Tab {
	t.Helper()
	tab, err := wstore.DBMustGet[*waveobj.Tab](context.Background(), h.tabId)
	if err != nil {
		t.Fatal(err)
	}
	return tab
}

func (h helper) opensTurn() {
	agentworker.NoteStatus(context.Background(), &baseds.AgentStatusData{ORef: "block:" + h.blockId, State: baseds.AgentState_Working, Ts: nowMs()})
}

// endsTurn ends the worker's turn, or its process in the turn, and waits for the settle, which runs apart.
func (h helper) endsTurn(t *testing.T, exits bool) {
	t.Helper()
	if exits {
		jarvis.AgentExitHook(context.Background(), h.tabId, h.blockId)
	} else {
		agentworker.NoteStatus(context.Background(), &baseds.AgentStatusData{ORef: "block:" + h.blockId, State: baseds.AgentState_Idle,
			Hook: baseds.AgentHook_Stop, Ts: nowMs()})
	}
	waitFor(t, "the worker to settle", func() bool { return !armed(t, h.blockId) })
}

func waitFor(t *testing.T, what string, done func() bool) {
	t.Helper()
	for deadline := time.Now().Add(10 * time.Second); !done(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
	}
}

// parentsTold records the parent each update of the worker's tab told the frontend.
type parentsTold struct {
	tabId string
	ch    chan string
}

func (r parentsTold) SendEvent(_ string, ev wps.WaveEvent) {
	if u, ok := ev.Data.(waveobj.WaveObjUpdate); ok && u.OID == r.tabId && u.Obj != nil {
		r.ch <- u.Obj.(*waveobj.Tab).Meta.GetString(agentworker.MetaParentTab, "")
	}
}

func (h helper) recordParents(t *testing.T) parentsTold {
	t.Helper()
	const route = "workers-test"
	rec := parentsTold{h.tabId, make(chan string, 16)}
	prev := wps.Broker.GetClient()
	wps.Broker.SetClient(rec)
	wps.Broker.Subscribe(route, wps.SubscriptionRequest{Event: wps.Event_WaveObjUpdate, AllScopes: true})
	t.Cleanup(func() {
		wps.Broker.UnsubscribeAll(route)
		wps.Broker.SetClient(prev)
	})
	return rec
}

// isUnder checks that the worker's parent is tabId and that the frontend was told so.
func (h helper) isUnder(t *testing.T, tabId string, told parentsTold) {
	t.Helper()
	if got := agentworker.ParentOf(h.tab(t)); got != tabId {
		t.Fatalf("the worker's parent is %s, want the recorded conductor %s", got, tabId)
	}
	select {
	case got := <-told.ch:
		if got != tabId {
			t.Fatalf("published under %s, want %s", got, tabId)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the moved worker's tab was not published")
	}
}

// closable puts the conductor of an initiative in state at its prompt in a workspace, and returns its close.
func (s seeded) closable(t *testing.T, state string) (closeTab func()) {
	t.Helper()
	ctx := context.Background()
	wsId := seedWorkspace(t, s.tabId)
	if err := effortstore.Update(ctx, s.oid, func(e *waveobj.Effort) error {
		e.Project, e.Status, e.Autonomy.State = "proj", effortActive, state
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	s.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())
	return func() {
		t.Helper()
		if _, err := wcore.DeleteTab(ctx, wsId, s.tabId, false); err != nil {
			t.Fatal(err)
		}
	}
}

func TestWorkerAnswersAfterItsConductorsClose(t *testing.T) {
	ctx := context.Background()
	back := func(t *testing.T, s seeded) {
		s.inState(t, waveobj.EffortAuto_Auto)
		tick(ctx)
	}
	const orphaned = "orphaned"
	cases := []struct {
		name, state string
		unstamped   bool
		manual      bool // the user made the initiative manual
		exits       bool // its process exits instead of its turn ending
		// back brings the initiative back, or is the next tick; nil when the notice itself opens the conductor
		back func(t *testing.T, s seeded)
		// early ends the turn before the close, which then finds the notice owed
		early bool
		want  string // how the worker's end is recorded
	}{
		{name: "in auto", state: waveobj.EffortAuto_Auto, want: "done"},
		{name: "in auto, its process exiting", state: waveobj.EffortAuto_Auto, exits: true, want: "exited"},
		{name: "after a stop", state: waveobj.EffortAuto_Stopped, want: "done"},
		{name: "its notice owed at the close", state: waveobj.EffortAuto_Auto, early: true, want: "done"},
		{name: "paused", state: waveobj.EffortAuto_Paused, back: back, want: "done"},
		{name: "at the usage limit", state: waveobj.EffortAuto_Usage, back: func(*testing.T, seeded) { tick(ctx) }, want: "done"},
		{name: "at the check-in", state: waveobj.EffortAuto_CheckIn, back: back, want: "done"},
		{name: "in review", state: waveobj.EffortAuto_Review, want: orphaned},
		{name: "done", state: waveobj.EffortAuto_Done, want: orphaned},
		{name: "made manual", state: waveobj.EffortAuto_Auto, manual: true, want: orphaned},
		{name: "not stamped with the initiative", state: waveobj.EffortAuto_Auto, unstamped: true, want: orphaned},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := fake(t)
			canStart(t)
			s := f.conductor(t, true)
			closeTab := s.closable(t, c.state)
			stamp := s.oid
			if c.unstamped {
				stamp = ""
			}
			h := seedHelper(t, s.tabId, stamp)
			if c.manual {
				if err := effortstore.Update(ctx, s.oid, func(e *waveobj.Effort) error { e.Autonomy = nil; return nil }); err != nil {
					t.Fatal(err)
				}
			}
			if !c.early {
				h.opensTurn()
			}
			closeTab()
			if !c.early {
				h.endsTurn(t, c.exits)
			}

			notice := agentmsg.WorkerNotice("", h.tabId, nil)
			if c.exits {
				notice = agentmsg.WorkerExitNotice("", h.tabId, nil)
			}
			if c.back != nil {
				if got := s.pending(t); !slices.Equal(got, []string{notice}) || len(f.startPrompts()) != 0 {
					t.Fatalf("owed %q with %q started, want the notice kept once and nothing started", got, f.startPrompts())
				}
				c.back(t, s)
			}
			if c.want != orphaned {
				waitFor(t, "a new conductor", func() bool {
					a := mustGet(t, s.oid).Autonomy
					return a.Conductor != "" && len(a.Pending) == 0
				})
				s.releaseAtEnd(t)
				if got := f.startPrompts(); len(got) != 1 || strings.Count(got[0], notice) != 1 {
					t.Fatalf("started %q, want one conductor told %q once", got, notice)
				}
			} else if got := f.startPrompts(); len(got) != 0 {
				t.Fatalf("started %q for an orphan", got)
			}
			if got := f.typedLines(); len(got) != 0 {
				t.Errorf("typed %q into the closing session", got)
			}
			if wsId, err := wstore.DBFindWorkspaceForTabId(ctx, s.tabId); err != nil || wsId != "" {
				t.Errorf("the closed tab is in workspace %q (%v), want it in none", wsId, err)
			}
			if got := h.tab(t).Meta.HasKey(jarvis.MetaWorkerOrphaned); got != (c.want == orphaned) {
				t.Errorf("marked orphaned = %v, want %v", got, c.want == orphaned)
			}
			var ends, want []string
			for _, ev := range mustGet(t, s.oid).Events {
				if ev.Kind == jarvis.EffortEvent_WorkerEnded {
					ends = append(ends, ev.Text)
				}
			}
			if !c.unstamped {
				want = []string{jarvis.WorkerEndedText(h.tabId, c.want, "")}
			}
			if !slices.Equal(ends, want) {
				t.Errorf("recorded ends %q, want %q", ends, want)
			}
		})
	}
}

// the conductor recorded outside this package (a Reopen, a user's action) takes the closed one's workers over at its
// next turn's open or end, or at the tick, and is then their parent in every way
func TestRecordedConductorTakesOverTheClosedOnesWorkers(t *testing.T) {
	ctx := context.Background()
	cases := []struct {
		name string
		when func(t *testing.T, s seeded)
	}{
		{"its turn opens", func(t *testing.T, s seeded) { s.status(t, baseds.AgentState_Working, "", time.Now()) }},
		{"its turn ends", func(t *testing.T, s seeded) {
			s.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())
		}},
		{"the minute tick", func(t *testing.T, s seeded) {
			s.publish(t, baseds.AgentState_Idle)
			tick(ctx)
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := fake(t)
			s := f.conductor(t, true)
			s.edit(t, func(a *waveobj.EffortAutonomy) { a.Workspace = seedWorkspace(t, s.tabId) })
			h := seedHelper(t, uuid.NewString(), s.oid)
			f.setRunning(h.blockId, true)
			otherTab, _ := seedTab(t, waveobj.MetaMapType{})
			otherGone := uuid.NewString()
			stay := []struct {
				what, parent string
				tab          helper
			}{
				{"a worker whose parent's tab is open", otherTab, seedHelper(t, otherTab, s.oid)},
				{"another agent's worker", otherGone, seedHelper(t, otherGone, "")},
				{"another initiative's worker", otherGone, seedHelper(t, otherGone, uuid.NewString())},
			}
			runTab, _ := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionEffort: "effort:" + s.oid, waveobj.MetaKey_SessionAgent: "claude"})
			told := h.recordParents(t)

			c.when(t, s)

			h.isUnder(t, s.tabId, told)
			for _, o := range stay {
				if got := agentworker.ParentOf(o.tab.tab(t)); got != o.parent {
					t.Errorf("%s moved to %s", o.what, got)
				}
			}
			if got := agentworker.ParentOf((helper{tabId: runTab}).tab(t)); got != "" {
				t.Errorf("a run's agent was put under %s", got)
			}
			// the idle line would say nothing of its own is live
			if got := f.typedLines(); len(got) != 0 {
				t.Fatalf("typed %q with its worker running", got)
			}

			s.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())
			h.opensTurn()
			h.endsTurn(t, false)
			want := []string{agentmsg.WorkerNotice("", h.tabId, nil)}
			waitFor(t, "the worker's notice", func() bool { return slices.Equal(f.typedLines(), want) })
		})
	}
}

func TestReplacementTakesOverTheClosedConductorsWorkersOnceRecorded(t *testing.T) {
	ctx := context.Background()

	t.Run("recorded", func(t *testing.T) {
		f := fake(t)
		s := closedConductor(t, f)
		h := seedHelper(t, uuid.NewString(), s.oid)
		told := h.recordParents(t)

		Post(ctx, s.oid, landedLine)

		s.releaseAtEnd(t)
		a := mustGet(t, s.oid).Autonomy
		if a.Conductor == "" {
			t.Fatal("the line opened no conductor")
		}
		h.isUnder(t, strings.TrimPrefix(a.Conductor, "tab:"), told)
	})

	t.Run("refused", func(t *testing.T) {
		f := fake(t)
		s := closedConductor(t, f)
		projectDir = func(string) string { return "" } // closedConductor restores it
		gone := uuid.NewString()
		h := seedHelper(t, gone, s.oid)

		Post(ctx, s.oid, landedLine)
		tick(ctx)

		if got := agentworker.ParentOf(h.tab(t)); got != gone || len(s.pending(t)) != 1 {
			t.Fatalf("the refused start left the worker under %s and %q owed, want it unmoved and the line kept", got, s.pending(t))
		}
	})

	t.Run("another recorded first", func(t *testing.T) {
		f := fake(t)
		s := closedConductor(t, f)
		gone := uuid.NewString()
		h := seedHelper(t, gone, s.oid)
		winner, _ := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + s.oid, waveobj.MetaKey_SessionAgent: "claude"})
		var loser string
		t.Cleanup(agentworker.SetStartForTest(func(_ context.Context, tabId, _ string) error {
			loser = tabId
			s.edit(t, func(a *waveobj.EffortAutonomy) { a.Conductor = "tab:" + winner })
			return nil
		}))

		Post(ctx, s.oid, landedLine)

		if tab, err := wstore.DBGet[*waveobj.Tab](ctx, loser); err != nil || loser == "" || tab != nil {
			t.Fatalf("the unrecorded conductor %q is still open (%v)", loser, err)
		}
		if got := agentworker.ParentOf(h.tab(t)); got != gone {
			t.Fatalf("the start that lost moved the worker to %s", got)
		}
		tick(ctx)
		if got := agentworker.ParentOf(h.tab(t)); got != winner {
			t.Fatalf("the worker is under %s, want the recorded conductor %s", got, winner)
		}
	})
}

// a line owed while the conductor's tab closes is not typed into the session about to end
func TestLineOwedWhileTheConductorClosesWaitsForTheNextOne(t *testing.T) {
	ctx := context.Background()
	f := fake(t)
	canStart(t)
	s := f.conductor(t, true)
	closeTab := s.closable(t, waveobj.EffortAuto_Auto)
	closed := agentworker.ConductorTabClosed
	agentworker.ConductorTabClosed = func(ctx context.Context, tabId string) {
		Post(ctx, s.oid, landedLine)
		closed(ctx, tabId)
	}
	t.Cleanup(func() { agentworker.ConductorTabClosed = closed })

	closeTab()

	if got := f.typedLines(); len(got) != 0 || !slices.Equal(s.pending(t), []string{landedLine}) {
		t.Fatalf("typed %q with %q owed, want nothing typed and the line kept", got, s.pending(t))
	}
	tick(ctx)
	s.releaseAtEnd(t)
	if got := f.startPrompts(); len(got) != 1 || !strings.Contains(got[0], landedLine) {
		t.Fatalf("started %q, want one conductor told of the landing", got)
	}
}
