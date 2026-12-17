// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jobs

import (
	"context"
	"os"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func TestMain(m *testing.M) {
	dir, err := os.MkdirTemp("", "jobs-test-*")
	if err != nil {
		panic(err)
	}
	wavebase.DataHome_VarCache = dir
	if err := wavebase.EnsureWaveDBDir(); err != nil {
		panic(err)
	}
	if err := wstore.InitWStore(); err != nil {
		panic(err)
	}
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

type jobEvents struct {
	mu   sync.Mutex
	jobs []*waveobj.Job
}

func (r *jobEvents) SendEvent(_ string, event wps.WaveEvent) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.jobs = append(r.jobs, event.Data.(*waveobj.Job))
}

func (r *jobEvents) take() []*waveobj.Job {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := r.jobs
	r.jobs = nil
	return out
}

func recordJobEvents(t *testing.T) *jobEvents {
	t.Helper()
	const route = "jobs-test"
	rec := &jobEvents{}
	prev := wps.Broker.GetClient()
	wps.Broker.SetClient(rec)
	wps.Broker.Subscribe(route, wps.SubscriptionRequest{Event: wps.Event_JobUpdate, AllScopes: true})
	t.Cleanup(func() {
		wps.Broker.UnsubscribeAll(route)
		wps.Broker.SetClient(prev)
	})
	return rec
}

// seed stores a job with the given line state and end, and returns it.
func seed(t *testing.T, mutate func(*waveobj.Job)) *waveobj.Job {
	t.Helper()
	job := &waveobj.Job{Command: "sleep 1", Cwd: "/w", TabId: "tab-a", StartedTs: 1000}
	if mutate != nil {
		mutate(job)
	}
	if err := Insert(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	return job
}

func TestInsertUpdateRoundTripAndPublish(t *testing.T) {
	ctx := context.Background()
	rec := recordJobEvents(t)
	job := seed(t, func(j *waveobj.Job) {
		j.OutputPath = "/data/jobs/x.log"
		j.ParentTabId = "tab-parent"
		j.EffortOID = "eff-1"
		j.Chunk = "c1"
		j.Total = 400
		j.Count = "done:"
	})
	if got := rec.take(); len(got) != 1 || got[0].OID != job.OID {
		t.Fatalf("insert published %d events, want one for %s", len(got), job.OID)
	}

	updated, err := Update(ctx, job.OID, func(j *waveobj.Job) error {
		j.Done = 120
		j.LastLine = "item 120"
		j.EndedTs = 2000
		j.End = EndExited
		j.ExitCode = 3
		j.Line = "job exited 3"
		j.LineState = LineOwed
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	events := rec.take()
	if len(events) != 1 || !reflect.DeepEqual(events[0], updated) {
		t.Fatalf("update published %+v, want exactly the updated record %+v", events, updated)
	}

	want := &waveobj.Job{
		OID: job.OID, Version: 2, Meta: waveobj.MetaMapType{},
		Command: "sleep 1", Cwd: "/w", OutputPath: "/data/jobs/x.log",
		TabId: "tab-a", ParentTabId: "tab-parent", EffortOID: "eff-1", Chunk: "c1", Total: 400, Count: "done:",
		Done: 120, LastLine: "item 120", StartedTs: 1000, EndedTs: 2000,
		End: "exited", ExitCode: 3, Line: "job exited 3", LineState: "owed",
	}
	got, err := Get(ctx, job.OID)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("read back %+v, want %+v", got, want)
	}
}

func TestUpdateErrorLeavesJobAndPublishesNothing(t *testing.T) {
	ctx := context.Background()
	job := seed(t, nil)
	rec := recordJobEvents(t)
	_, err := Update(ctx, job.OID, func(j *waveobj.Job) error {
		j.Done = 9
		return os.ErrInvalid
	})
	if err == nil {
		t.Fatal("update returned no error")
	}
	got, _ := Get(ctx, job.OID)
	if got.Done != 0 || len(rec.take()) != 0 {
		t.Fatalf("a failed update changed the job (done %d) or published", got.Done)
	}
}

func TestTakeLine(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct {
		name      string
		state     string
		to        string
		wantTook  bool
		wantState string
		wantErr   bool
	}{
		{"owed to delivered", LineOwed, LineDelivered, true, LineDelivered, false},
		{"owed to held", LineOwed, LineHeld, true, LineHeld, false},
		{"owed to notified", LineOwed, LineNotified, true, LineNotified, false},
		{"already delivered", LineDelivered, LineHeld, false, LineDelivered, false},
		{"held is not owed", LineHeld, LineDelivered, false, LineHeld, false},
		{"still running", "", LineDelivered, false, "", false},
		{"not a taking state", LineOwed, LineOwed, false, LineOwed, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			job := seed(t, func(j *waveobj.Job) { j.LineState = tc.state })
			rec := recordJobEvents(t)
			took, err := TakeLine(ctx, job.OID, tc.to)
			if (err != nil) != tc.wantErr || took != tc.wantTook {
				t.Fatalf("took %v, err %v; want took %v, err %v", took, err, tc.wantTook, tc.wantErr)
			}
			got, _ := Get(ctx, job.OID)
			if got.LineState != tc.wantState {
				t.Fatalf("line state %q, want %q", got.LineState, tc.wantState)
			}
			if wantEvents := map[bool]int{true: 1, false: 0}[tc.wantTook]; len(rec.take()) != wantEvents {
				t.Fatalf("published a different number of events than %d", wantEvents)
			}
		})
	}
}

func TestTakeLineGoesToOneCaller(t *testing.T) {
	job := seed(t, func(j *waveobj.Job) { j.LineState = LineOwed })
	var won atomic.Int32
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if took, err := TakeLine(context.Background(), job.OID, LineDelivered); err == nil && took {
				won.Add(1)
			}
		}()
	}
	wg.Wait()
	if won.Load() != 1 {
		t.Fatalf("%d callers took the line, want exactly 1", won.Load())
	}
}

func TestEndedRouting(t *testing.T) {
	ctx := context.Background()
	prevC, prevA := ToConductor, ToAgent
	t.Cleanup(func() { ToConductor, ToAgent = prevC, prevA })

	for _, tc := range []struct {
		name          string
		chunk         bool
		conductorTook bool
		wantOffered   bool
		wantAgent     bool
	}{
		{"chunk job the conductor takes", true, true, true, false},
		{"chunk job the conductor declines", true, false, true, true},
		{"plain job", false, true, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var offered, agent bool
			ToConductor = func(context.Context, *waveobj.Job) bool { offered = true; return tc.conductorTook }
			ToAgent = func(context.Context, *waveobj.Job) { agent = true }
			job := &waveobj.Job{}
			if tc.chunk {
				job.EffortOID = "eff-1"
			}
			Ended(ctx, job)
			if offered != tc.wantOffered || agent != tc.wantAgent {
				t.Fatalf("conductor offered %v, agent called %v; want %v, %v", offered, agent, tc.wantOffered, tc.wantAgent)
			}
		})
	}

	t.Run("unset seams leave the line owed", func(t *testing.T) {
		ToConductor, ToAgent = nil, nil
		chunk := seed(t, func(j *waveobj.Job) { j.EffortOID = "eff-1"; j.End = EndExited; j.LineState = LineOwed })
		plain := seed(t, func(j *waveobj.Job) { j.End = EndExited; j.LineState = LineOwed })
		Ended(ctx, chunk)
		Ended(ctx, plain)
		for _, j := range []*waveobj.Job{chunk, plain} {
			if got, _ := Get(ctx, j.OID); got.LineState != LineOwed {
				t.Fatalf("line state %q, want owed", got.LineState)
			}
		}
	})
}

func TestRowsAndDismiss(t *testing.T) {
	ctx := context.Background()
	running := seed(t, nil)
	ownedRunning := seed(t, func(j *waveobj.Job) { j.Owned = true; j.Attached = true })
	held := seed(t, func(j *waveobj.Job) { j.End = EndExited; j.LineState = LineHeld })
	notified := seed(t, func(j *waveobj.Job) { j.End = EndKilled; j.LineState = LineNotified })
	owed := seed(t, func(j *waveobj.Job) { j.End = EndExited; j.LineState = LineOwed })
	delivered := seed(t, func(j *waveobj.Job) { j.End = EndExited; j.LineState = LineDelivered })

	oids := func() map[string]bool {
		rows, err := Rows(ctx)
		if err != nil {
			t.Fatal(err)
		}
		out := map[string]bool{}
		for _, r := range rows {
			out[r.OID] = true
		}
		return out
	}
	got := oids()
	for _, j := range []*waveobj.Job{running, ownedRunning, held, notified} {
		if !got[j.OID] {
			t.Errorf("job %s (state %q) is not listed", j.OID, j.LineState)
		}
	}
	for _, j := range []*waveobj.Job{owed, delivered} {
		if got[j.OID] {
			t.Errorf("job %s (state %q) is listed", j.OID, j.LineState)
		}
	}

	rec := recordJobEvents(t)
	for _, j := range []*waveobj.Job{held, notified} {
		if err := Dismiss(ctx, j.OID); err != nil {
			t.Fatal(err)
		}
		if after, _ := Get(ctx, j.OID); after.LineState != LineDelivered {
			t.Fatalf("dismissed line state %q, want delivered", after.LineState)
		}
	}
	if n := len(rec.take()); n != 2 {
		t.Fatalf("two dismissals published %d events", n)
	}
	got = oids()
	if got[held.OID] || got[notified.OID] || !got[running.OID] {
		t.Fatalf("after dismissing, listed %v", got)
	}

	// a running job's dismissal is a no-op: it is not an unread line
	if err := Dismiss(ctx, running.OID); err != nil {
		t.Fatal(err)
	}
	if after, _ := Get(ctx, running.OID); after.LineState != "" || len(rec.take()) != 0 {
		t.Fatal("dismissing a running job changed it or published")
	}
}

func oidSet(js []*waveobj.Job) map[string]bool {
	out := map[string]bool{}
	for _, j := range js {
		out[j.OID] = true
	}
	return out
}

func TestRunningStartedByAndOwnedBy(t *testing.T) {
	ctx := context.Background()
	tab := uuid.NewString()
	plain := seed(t, func(j *waveobj.Job) { j.TabId = tab })
	owned := seed(t, func(j *waveobj.Job) { j.TabId = tab; j.Owned = true; j.Attached = true })
	seed(t, func(j *waveobj.Job) { j.TabId = tab; j.End = EndExited; j.LineState = LineDelivered })
	seed(t, func(j *waveobj.Job) {
		j.TabId = tab
		j.Owned = true
		j.End = EndExited
		j.EndedTs = 5000
		j.LineState = LineAwaited
	})
	seed(t, func(j *waveobj.Job) { j.TabId = tab; j.Owned = true; j.End = EndStopped; j.EndedTs = 3000 })
	seed(t, func(j *waveobj.Job) { j.TabId = tab; j.End = EndExited; j.EndedTs = 9000 })
	seed(t, func(j *waveobj.Job) { j.TabId = tab; j.EffortOID = "eff-1"; j.Chunk = "c1" })
	seed(t, func(j *waveobj.Job) { j.TabId = "tab-other"; j.Owned = true })
	seed(t, func(j *waveobj.Job) { j.TabId = "tab-other"; j.Owned = true; j.End = EndExited; j.EndedTs = 9000 })

	if got, want := oidSet(RunningStartedBy(ctx, tab)), map[string]bool{plain.OID: true, owned.OID: true}; !reflect.DeepEqual(got, want) {
		t.Fatalf("running non-chunk jobs of the tab: %v, want %v", got, want)
	}
	if got, want := oidSet(OwnedBy(ctx, tab)), map[string]bool{owned.OID: true}; !reflect.DeepEqual(got, want) {
		t.Fatalf("running owned jobs of the tab: %v, want %v", got, want)
	}
	if got := OwnedEndedAt(ctx, tab); got != 5000 {
		t.Fatalf("latest end of the tab's owned jobs: %d, want 5000", got)
	}
	if got := OwnedEndedAt(ctx, uuid.NewString()); got != 0 {
		t.Fatalf("a tab with no ended owned job: %d, want 0", got)
	}
}

func TestWait(t *testing.T) {
	ctx := context.Background()
	routed := routedToAgent(t)
	const tab = "tab-wait"
	owned := func(f func(*waveobj.Job)) func(*waveobj.Job) {
		return func(j *waveobj.Job) {
			j.TabId, j.Owned = tab, true
			f(j)
		}
	}
	for _, tc := range []struct {
		name      string
		mutate    func(*waveobj.Job)
		wantErr   string // "" when the job comes back
		wantEnd   string
		wantState string // the line state after the wait
	}{
		{"another tab's job", func(j *waveobj.Job) { j.TabId, j.Owned, j.Attached = "tab-other", true, true }, "tab", "", ""},
		{"a plain job", func(j *waveobj.Job) { j.TabId = tab }, "wsh job start", "", ""},
		{"a stopped job that had detached", owned(func(j *waveobj.Job) { j.End, j.LineState = EndStopped, LineDelivered }), "", EndStopped, LineDelivered},
		{"an ended job that went background", owned(func(j *waveobj.Job) { j.End, j.LineState = EndExited, LineOwed }), "went background", "", LineOwed},
		{"a running job that went background", owned(func(j *waveobj.Job) {}), "went background", "", ""},
		{"an awaited job", owned(func(j *waveobj.Job) { j.Attached, j.End, j.ExitCode, j.LineState = true, EndExited, 3, LineAwaited }), "", EndExited, LineDelivered},
		{"an attached job still running", owned(func(j *waveobj.Job) { j.Attached = true }), "", "", ""},
		{"an attached job already delivered", owned(func(j *waveobj.Job) { j.Attached, j.End, j.LineState = true, EndExited, LineDelivered }), "delivered", "", LineDelivered},
	} {
		t.Run(tc.name, func(t *testing.T) {
			job := seed(t, tc.mutate)
			const max = 200 * time.Millisecond
			start := time.Now()
			got, _, err := Wait(ctx, job.OID, tab, max)
			if took := time.Since(start); took > max+time.Second {
				t.Fatalf("the wait took %s, past its %s", took, max)
			}
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("err %v, want a refusal naming %q", err, tc.wantErr)
				}
			} else if err != nil || got.OID != job.OID || got.End != tc.wantEnd {
				t.Fatalf("got %+v, err %v; want the job with End %q", got, err, tc.wantEnd)
			}
			if after, _ := Get(ctx, job.OID); after.LineState != tc.wantState {
				t.Fatalf("line state %q, want %q", after.LineState, tc.wantState)
			}
		})
	}
	if routed.Load() != 0 {
		t.Fatalf("a wait routed %d lines", routed.Load())
	}
}

func TestDetach(t *testing.T) {
	ctx := context.Background()
	var routed []string
	prevC, prevA := ToConductor, ToAgent
	ToConductor = nil
	ToAgent = func(_ context.Context, j *waveobj.Job) { routed = append(routed, j.OID) }
	t.Cleanup(func() { ToConductor, ToAgent = prevC, prevA })
	tab := uuid.NewString()
	running := seed(t, func(j *waveobj.Job) { j.TabId, j.Owned, j.Attached = tab, true, true })
	awaited := seed(t, func(j *waveobj.Job) {
		j.TabId, j.Owned, j.Attached, j.End, j.LineState = tab, true, true, EndExited, LineAwaited
	})
	other := seed(t, func(j *waveobj.Job) { j.TabId, j.Owned, j.Attached = "tab-other", true, true })

	Detach(ctx, tab)

	if got, _ := Get(ctx, running.OID); got.Attached || got.End != "" || got.LineState != "" {
		t.Fatalf("running job after detach: Attached %v End %q LineState %q", got.Attached, got.End, got.LineState)
	}
	if got, _ := Get(ctx, awaited.OID); got.Attached || got.LineState != LineOwed {
		t.Fatalf("awaited job after detach: Attached %v LineState %q, want owed", got.Attached, got.LineState)
	}
	if !reflect.DeepEqual(routed, []string{awaited.OID}) {
		t.Fatalf("routed %v, want only the awaited job", routed)
	}
	if got, _ := Get(ctx, other.OID); !got.Attached {
		t.Fatal("detach reached another tab's job")
	}
}

func TestWaitAndDetachDeliverOnce(t *testing.T) {
	ctx := context.Background()
	routed := routedToAgent(t)
	for range 20 {
		routed.Store(0)
		tab := uuid.NewString()
		job := seed(t, func(j *waveobj.Job) {
			j.TabId, j.Owned, j.Attached, j.End, j.LineState = tab, true, true, EndExited, LineAwaited
		})
		var waited bool
		var wg sync.WaitGroup
		wg.Go(func() {
			_, _, err := Wait(ctx, job.OID, tab, 100*time.Millisecond)
			waited = err == nil
		})
		wg.Go(func() { Detach(ctx, tab) })
		wg.Wait()
		if waited == (routed.Load() == 1) || routed.Load() > 1 {
			t.Fatalf("wait returned it %v, routed %d: want exactly one of the two", waited, routed.Load())
		}
	}
}
