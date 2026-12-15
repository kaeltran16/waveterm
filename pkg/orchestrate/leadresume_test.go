// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

type leadResume struct{ tab, runtime, sessionId, nudge string }

// interruptedLeadFixture is a dag's owner run whose lead tab has no controller, the way a restart leaves it.
type interruptedLeadFixture struct {
	fake      *fakeLead
	channelId string
	run       waveobj.Run
	resumes   []leadResume
}

// newInterruptedLead stores the run after mutate and scripts the lead's restart to return resumeErr.
func newInterruptedLead(t *testing.T, mutate func(*waveobj.Run), resumeErr error) *interruptedLeadFixture {
	t.Helper()
	f := &interruptedLeadFixture{fake: newFakeLead(t)}
	ch, err := wstore.CreateChannel(context.Background(), "leadresume", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	f.channelId = ch.OID
	f.run = jarvis.NewRun("goal", "ws-1", ch.ProjectPath, nil, jarvis.RunMode_Orchestrator, jarvis.DefaultOrchestratorPlaybook(), 1)
	f.run.Phases[0].WorkerOrefs = []string{"tab:lead"}
	f.run.DagORef, f.run.Runtime, f.run.SessionId = "dag-1", "claude", "sess-1"
	if mutate != nil {
		mutate(&f.run)
	}
	if err := wstore.AppendRun(context.Background(), ch.OID, f.run); err != nil {
		t.Fatal(err)
	}
	oldGone, oldResume := workerControllerGone, jarvis.ResumeRunWorker
	// the store is shared with every other test's runs, so only this one's lead reads as gone
	workerControllerGone = func(_ context.Context, r *waveobj.Run) bool { return r.ID == f.run.ID }
	jarvis.ResumeRunWorker = func(_ context.Context, tab, runtime, sessionId, nudge string) error {
		f.resumes = append(f.resumes, leadResume{tab, runtime, sessionId, nudge})
		return resumeErr
	}
	restoreAfterStages(t, func() { workerControllerGone, jarvis.ResumeRunWorker = oldGone, oldResume })
	return f
}

// The engine picks a dag's workers back up at boot, but nothing restarted its lead: the tab outlived the
// process, and the first wake found it dead and handed the run to the human (run 0354da6a).
func TestResumeInterruptedLeadsRestartsADagRunsLeadInItsOwnSession(t *testing.T) {
	f := newInterruptedLead(t, nil, nil)
	ResumeInterruptedLeads(context.Background())
	want := []leadResume{{"tab:lead", "claude", "sess-1", leadResumeNudge}}
	if !reflect.DeepEqual(f.resumes, want) {
		t.Fatalf("resumes = %+v, want %+v", f.resumes, want)
	}
	if n := f.fake.countKind(waveobj.RunEventKindLeadLaunched); n != 1 {
		t.Fatalf("want one lead-launched row, got %d in %v", n, f.fake.rows)
	}
}

func TestResumeInterruptedLeadsLeavesOtherRunsAlone(t *testing.T) {
	for name, mutate := range map[string]func(*waveobj.Run){
		// a lead that exits before submitting is MarkInterruptedRuns's to fail
		"no plan submitted": func(r *waveobj.Run) { r.DagORef = "" },
		"a dag's task run":  func(r *waveobj.Run) { r.Mode = jarvis.RunMode_Quick },
		"finished":          func(r *waveobj.Run) { r.Status = jarvis.RunStatus_Done },
	} {
		t.Run(name, func(t *testing.T) {
			f := newInterruptedLead(t, mutate, nil)
			ResumeInterruptedLeads(context.Background())
			if len(f.resumes) != 0 || len(f.fake.rows) != 0 {
				t.Fatalf("want nothing resumed or recorded, got %+v and %v", f.resumes, f.fake.rows)
			}
		})
	}
}

func TestResumeInterruptedLeadsLeavesALeadThatStillRuns(t *testing.T) {
	f := newInterruptedLead(t, nil, nil)
	workerControllerGone = func(context.Context, *waveobj.Run) bool { return false }
	ResumeInterruptedLeads(context.Background())
	if len(f.resumes) != 0 {
		t.Fatalf("a lead with a controller is not restarted, got %+v", f.resumes)
	}
}

// A boot ends with every lead either running or said to be down, and none said to be coming back that nothing is
// bringing back: the relaunch a down lead was waiting for died with the app.
func TestABootSettlesWhetherALeadIsDown(t *testing.T) {
	stored := func(state string, returning bool) *waveobj.RunLeadDown {
		return &waveobj.RunLeadDown{Ts: 5, State: state, Reason: "stopped", Returning: returning}
	}
	noTab := func(r *waveobj.Run) { r.Phases[0].WorkerOrefs = nil }
	for _, tc := range []struct {
		name       string
		autonomous bool
		mutate     func(*waveobj.Run)
		resumeErr  error
		down       *waveobj.RunLeadDown // Ts 0: the boot's own time
		relaunches int
		newRow     bool // its stop is news: the run did not say it was down before
	}{
		{"resumed", false, func(r *waveobj.Run) { r.LeadDown = stored(jarvis.LeadDown_Exited, true) }, nil, nil, 0, false},
		{"its resume fails", false, nil, errors.New("the worker's tab is gone"), &waveobj.RunLeadDown{State: jarvis.LeadDown_Exited}, 0, true},
		{"it has no session to resume", false, func(r *waveobj.Run) { r.SessionId = "" }, nil, &waveobj.RunLeadDown{State: jarvis.LeadDown_Exited}, 0, true},
		{"a silent one's resume fails", false, func(r *waveobj.Run) { r.LeadDown = stored(jarvis.LeadDown_Silent, false) }, errors.New("gone"), &waveobj.RunLeadDown{State: jarvis.LeadDown_Exited}, 0, false},
		{"its relaunch was cut off", false, func(r *waveobj.Run) { noTab(r); r.LeadDown = stored(jarvis.LeadDown_Exited, true) }, nil, stored(jarvis.LeadDown_Exited, false), 0, false},
		{"an autonomous one's relaunch was cut off", true, func(r *waveobj.Run) { noTab(r); r.LeadDown = stored(jarvis.LeadDown_Exited, true) }, nil, stored(jarvis.LeadDown_Exited, true), 1, false},
		{"its run already failed", true, func(r *waveobj.Run) {
			next, _ := jarvis.FailPhase(*r, 0, 2)
			*r = next
			r.LeadDown = stored(jarvis.LeadDown_Exited, true)
		}, nil, stored(jarvis.LeadDown_Exited, false), 0, false},
		{"no lead started yet", true, noTab, nil, nil, 0, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newInterruptedLead(t, nil, tc.resumeErr)
			ctx := context.Background()
			f.fake.state = exitedLead
			// the store is shared, and an earlier case's run is relaunched at this boot too
			stubRelaunch(t, func() error { return nil })
			relaunches := 0
			relaunchLeadFn = func(_ context.Context, _, runId string) error {
				if runId == f.run.ID {
					relaunches++
				}
				return nil
			}
			gone := workerControllerGone
			workerControllerGone = func(ctx context.Context, r *waveobj.Run) bool { return RunTabID(r) != "" && gone(ctx, r) }
			g, err := NewTaskGroup(f.run.ID, f.channelId, "g", 1, false, []waveobj.TaskNode{{ID: "t-0", Label: "a"}}, 1, nil)
			if err != nil {
				t.Fatal(err)
			}
			g.Autonomous = tc.autonomous
			if err := wstore.AppendDag(ctx, &g); err != nil {
				t.Fatal(err)
			}
			if err := wstore.UpdateRun(ctx, f.channelId, f.run.ID, func(r *waveobj.Run) error {
				r.DagORef = g.OID
				if tc.mutate != nil {
					tc.mutate(r)
				}
				return nil
			}); err != nil {
				t.Fatal(err)
			}

			ResumeInterruptedLeads(ctx)
			waitStages(t)

			got := leadDownOf(t, &g)
			if (got == nil) != (tc.down == nil) {
				t.Fatalf("leaddown = %+v, want %+v", got, tc.down)
			}
			if got != nil {
				wantTs := tc.down.Ts
				if wantTs == 0 {
					wantTs = f.fake.now
				}
				if got.State != tc.down.State || got.Returning != tc.down.Returning || got.Ts != wantTs {
					t.Fatalf("leaddown = %+v, want %+v at %d", got, tc.down, wantTs)
				}
			}
			if relaunches != tc.relaunches {
				t.Fatalf("relaunches = %d, want %d", relaunches, tc.relaunches)
			}
			if n := f.fake.countKind(waveobj.RunEventKindLeadWakeFailed); (n == 1) != tc.newRow {
				t.Fatalf("lead-wake-failed rows = %d, want one only for a stop the run had not recorded", n)
			}
		})
	}
}

// The restart returns before the process runs, and the watchdog's first tick follows at once: a wake in that
// window must wait for the lead, not give up on it.
func TestAWakeWhileTheResumedLeadStartsWaitsForIt(t *testing.T) {
	f := newInterruptedLead(t, nil, nil)
	ctx := context.Background()
	ResumeInterruptedLeads(ctx)
	f.fake.state = leadState{BlockId: wakeLeadBlock, TabId: wakeLeadTab, Starting: true}
	PostWake(ctx, f.channelId, f.run.ID, failedLine)
	if LeadDead(f.run.ID) {
		t.Fatal("a resumed lead whose process is still starting is not dead")
	}
}
