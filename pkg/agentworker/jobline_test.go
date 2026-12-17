// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// endedJob stores a plain job started in tabId (parentTabId its parent's tab) that has just exited, its line owed.
func endedJob(t *testing.T, tabId, parentTabId string) *waveobj.Job {
	t.Helper()
	job := &waveobj.Job{
		Command:     "make bench",
		TabId:       tabId,
		ParentTabId: parentTabId,
		StartedTs:   time.Now().Add(-time.Hour).UnixMilli(),
		EndedTs:     time.Now().UnixMilli(),
		End:         jobs.EndExited,
		Line:        "job " + uuid.NewString()[:8] + " exited 0 after 1h00m: make bench\nok",
		LineState:   jobs.LineOwed,
	}
	if err := jobs.Insert(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { jobs.Delete(context.Background(), job.OID) })
	return job
}

func lineState(t *testing.T, oid string) string {
	t.Helper()
	job, err := jobs.Get(context.Background(), oid)
	if err != nil {
		t.Fatal(err)
	}
	return job.LineState
}

// notifies records the Arc notifications published while the test runs.
type notifies struct {
	mu  sync.Mutex
	got []wshrpc.NotifyCommandData
}

func (r *notifies) SendEvent(_ string, ev wps.WaveEvent) {
	if d, ok := ev.Data.(wshrpc.NotifyCommandData); ok {
		r.mu.Lock()
		defer r.mu.Unlock()
		r.got = append(r.got, d)
	}
}

func (r *notifies) count() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.got)
}

func recordNotifies(t *testing.T) *notifies {
	t.Helper()
	const route = "agentworker-notify-test"
	rec := &notifies{}
	prev := wps.Broker.GetClient()
	wps.Broker.SetClient(rec)
	wps.Broker.Subscribe(route, wps.SubscriptionRequest{Event: wps.Event_Notify, AllScopes: true})
	t.Cleanup(func() {
		wps.Broker.UnsubscribeAll(route)
		wps.Broker.SetClient(prev)
	})
	return rec
}

func TestJobLineReachesAnIdleRunningAgentOnce(t *testing.T) {
	f := fakeLife(t)
	tabId, blockId := f.agent(t, "", false)
	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)
	job := endedJob(t, tabId, "")

	jobs.Ended(context.Background(), job)
	jobs.Ended(context.Background(), job)

	if got := f.deliveredTo(blockId); !slices.Equal(got, []string{job.Line}) {
		t.Fatalf("delivered %q, want the line once", got)
	}
	if got := lineState(t, job.OID); got != jobs.LineDelivered {
		t.Errorf("line state %q, want delivered", got)
	}
}

func TestJobLineResumesAStoppedWorkerWithTheLine(t *testing.T) {
	fakeLife(t)
	isolateGate(t)
	starts := stubStart(t, nil)
	tabId, blockId := seedStoppedWorker(t, t.TempDir())
	t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: blockId}) })
	job := endedJob(t, tabId, "parent-tab")

	jobs.Ended(context.Background(), job)

	if want := (startCall{tabId, blockId}); len(*starts) != 1 || (*starts)[0] != want {
		t.Fatalf("starts = %+v, want the worker started once in its own tab %+v", *starts, want)
	}
	args := blockMeta(t, blockId).GetStringList(waveobj.MetaKey_CmdArgs)
	if len(args) == 0 || args[len(args)-1] != job.Line || !slices.Contains(args, "--resume") {
		t.Errorf("args = %q, want its session resumed with the line as the prompt", args)
	}
	if got := lineState(t, job.OID); got != jobs.LineDelivered {
		t.Errorf("line state %q, want delivered", got)
	}
}

func TestJobLineGoesToTheParentOrBecomesANotification(t *testing.T) {
	for _, tc := range []struct {
		name       string
		parentOpen bool
		wantState  string
	}{
		{"starting tab closed, parent open", true, jobs.LineDelivered},
		{"neither open", false, jobs.LineNotified},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fakeLife(t)
			rec := recordNotifies(t)
			parentTab, parentBlock := uuid.NewString(), ""
			if tc.parentOpen {
				parentTab, parentBlock = f.agent(t, "", false)
				f.report(t, parentBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)
			}
			job := endedJob(t, uuid.NewString(), parentTab)

			jobs.Ended(context.Background(), job)

			if got := lineState(t, job.OID); got != tc.wantState {
				t.Errorf("line state %q, want %q", got, tc.wantState)
			}
			if tc.parentOpen {
				if got := f.deliveredTo(parentBlock); !slices.Equal(got, []string{job.Line}) {
					t.Errorf("the parent got %q, want the line once", got)
				}
				if rec.count() != 0 {
					t.Errorf("published %d notifications for a line the parent heard", rec.count())
				}
				return
			}
			if len(f.delivered) != 0 {
				t.Errorf("delivered %+v with no agent to hear it", f.delivered)
			}
			if rec.count() != 1 {
				t.Errorf("published %d notifications, want 1", rec.count())
			}
		})
	}
}

func TestJobLineWaitsOutAnOpenQuestion(t *testing.T) {
	f := fakeLife(t)
	tabId, blockId := f.agent(t, "", false)
	f.report(t, blockId, baseds.AgentState_Asking, "")
	job := endedJob(t, tabId, "")

	jobs.Ended(context.Background(), job)

	if got := f.deliveredTo(blockId); len(got) != 0 {
		t.Fatalf("typed %q into an agent with a question open", got)
	}
	if got := lineState(t, job.OID); got != jobs.LineOwed {
		t.Fatalf("line state %q, want still owed", got)
	}

	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)
	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)

	if got := f.deliveredTo(blockId); !slices.Equal(got, []string{job.Line}) {
		t.Errorf("delivered %q at its idle, want the line once", got)
	}
	if got := lineState(t, job.OID); got != jobs.LineDelivered {
		t.Errorf("line state %q, want delivered", got)
	}
}

func TestTabCloseReroutesALineWaitingOnItsPrompt(t *testing.T) {
	for _, tc := range []struct {
		name       string
		parentOpen bool
		wantState  string
	}{
		{"parent open", true, jobs.LineDelivered},
		{"no open parent", false, jobs.LineNotified},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fakeLife(t)
			rec := recordNotifies(t)
			parentTab, parentBlock := uuid.NewString(), ""
			if tc.parentOpen {
				parentTab, parentBlock = f.agent(t, "", false)
				f.report(t, parentBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)
			}
			workerTab, workerBlock := f.agent(t, parentTab, false)
			f.report(t, workerBlock, baseds.AgentState_Asking, "")
			job := endedJob(t, workerTab, parentTab)
			jobs.Ended(context.Background(), job)
			if got := lineState(t, job.OID); got != jobs.LineOwed {
				t.Fatalf("line state %q before the close, want owed", got)
			}

			f.closeTab(t, workerTab)

			if got := lineState(t, job.OID); got != tc.wantState {
				t.Errorf("line state %q, want %q", got, tc.wantState)
			}
			if tc.parentOpen {
				if got := f.deliveredTo(parentBlock); !slices.Equal(got, []string{job.Line}) {
					t.Errorf("the parent got %q, want the line once", got)
				}
				if rec.count() != 0 {
					t.Errorf("published %d notifications for a line the parent heard", rec.count())
				}
				return
			}
			if len(f.delivered) != 0 {
				t.Errorf("delivered %+v with no agent to hear it", f.delivered)
			}
			if rec.count() != 1 {
				t.Errorf("published %d notifications, want 1", rec.count())
			}
		})
	}
}

func TestTabCloseLeavesLinesWaitingOnOtherTabs(t *testing.T) {
	f := fakeLife(t)
	tabId, blockId := f.agent(t, "", false)
	f.report(t, blockId, baseds.AgentState_Asking, "")
	job := endedJob(t, tabId, "")
	jobs.Ended(context.Background(), job)
	otherTab, _ := f.agent(t, "", false)

	f.closeTab(t, otherTab)

	if got := lineState(t, job.OID); got != jobs.LineOwed {
		t.Errorf("line state %q, want still owed", got)
	}
	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)
	if got := f.deliveredTo(blockId); !slices.Equal(got, []string{job.Line}) {
		t.Errorf("delivered %q at its idle, want the line once", got)
	}
}

func TestUserKilledAgentHoldsItsLineUntilItRunsAgain(t *testing.T) {
	f := fakeLife(t)
	isolateGate(t)
	starts := stubStart(t, nil)
	rec := recordNotifies(t)
	tabId, blockId := f.agent(t, "", false)
	if err := setBlockMeta(context.Background(), blockId, MetaSessionId, "sess-1"); err != nil {
		t.Fatal(err)
	}
	if err := setBlockMeta(context.Background(), blockId, "agent:baseargs", []string{"--model", "opus"}); err != nil {
		t.Fatal(err)
	}
	NoteUserKill(blockId)
	f.running[blockId] = false
	onAgentExit(context.Background(), tabId, blockId)
	if err := setBlockMeta(context.Background(), blockId, waveobj.MetaKey_Controller, ""); err != nil {
		t.Fatal(err)
	}
	job := endedJob(t, tabId, "")

	jobs.Ended(context.Background(), job)

	if len(*starts) != 0 {
		t.Fatalf("starts = %+v, want a user-killed agent left stopped", *starts)
	}
	if got := lineState(t, job.OID); got != jobs.LineHeld {
		t.Fatalf("line state %q, want held", got)
	}
	if rec.count() != 1 {
		t.Errorf("published %d notifications, want 1", rec.count())
	}

	// the user brings it back
	if err := setBlockMeta(context.Background(), blockId, waveobj.MetaKey_Controller, blockcontroller.BlockController_Cmd); err != nil {
		t.Fatal(err)
	}
	f.running[blockId] = true
	f.report(t, blockId, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)

	if got := f.deliveredTo(blockId); !slices.Equal(got, []string{job.Line}) {
		t.Errorf("delivered %q once it ran again, want the line once", got)
	}
	if got := lineState(t, job.OID); got != jobs.LineDelivered {
		t.Errorf("line state %q, want delivered", got)
	}
}

func TestRacingDeliveriesDeliverALineOnce(t *testing.T) {
	f := fakeLife(t)
	tabId, blockId := f.agent(t, "", false)
	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)
	job := endedJob(t, tabId, "")

	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() { jobs.Ended(context.Background(), job) })
	}
	wg.Wait()

	if got := f.deliveredTo(blockId); len(got) != 1 {
		t.Errorf("delivered %d times, want once", len(got))
	}
}

func TestResourceManagerKillMarksTheAgentItEnded(t *testing.T) {
	for _, tc := range []struct {
		name     string
		killed   bool          // the kill noted before the exit
		forget   bool          // the kill terminated nothing
		exitedIn time.Duration // how long after the kill its process exited
		want     bool
	}{
		{"kill ends the agent", true, false, time.Second, true},
		{"kill of its children only; it exits later on its own", true, false, time.Hour, false},
		{"kill that terminated nothing", true, true, time.Second, false},
		{"exit with no kill", false, false, time.Second, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fakeLife(t)
			tabId, blockId := f.agent(t, "", false)
			oid, release := ownedJob(t, tabId, false)
			if tc.killed {
				forget := NoteUserKill(blockId)
				if tc.forget {
					forget()
				}
			}
			f.now = f.now.Add(tc.exitedIn)
			f.running[blockId] = false
			onAgentExit(context.Background(), tabId, blockId)

			if got := blockMeta(t, blockId).GetBool(MetaUserKilled, false); got != tc.want {
				t.Errorf("%s = %v, want %v", MetaUserKilled, got, tc.want)
			}
			// the kill that ended the agent stops its owned jobs too
			release()
			if got := settledJob(t, oid).End == jobs.EndStopped; got != tc.want {
				t.Errorf("owned job stopped %v, want %v", got, tc.want)
			}
		})
	}
}

func TestUserKilledMarkClearsWhenTheAgentRunsAgain(t *testing.T) {
	f := fakeLife(t)
	tabId, blockId := f.agent(t, "", false)
	NoteUserKill(blockId)
	f.running[blockId] = false
	onAgentExit(context.Background(), tabId, blockId)
	if !blockMeta(t, blockId).GetBool(MetaUserKilled, false) {
		t.Fatal("the kill did not mark the agent")
	}

	f.running[blockId] = true
	f.report(t, blockId, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)

	if blockMeta(t, blockId).GetBool(MetaUserKilled, false) {
		t.Error("the mark stayed after the agent ran again")
	}
}
