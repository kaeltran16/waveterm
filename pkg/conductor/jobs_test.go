// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

const (
	testJobChunk = "gpu bench"
	testJobLine  = "job abcd1234 exited 1 after 2m: make bench\nFAIL bench"
	// testJobOwed is testJobLine as the conductor reads it
	testJobOwed = "initiative: job abcd1234 on gpu bench exited 1 after 2m: make bench\nFAIL bench"
)

// seedJob stores a job of the conductor's initiative: running, or ended with its line owed when ended is set, as the
// runner leaves it before routing it.
func seedJob(t *testing.T, edit func(j *waveobj.Job)) *waveobj.Job {
	t.Helper()
	j := &waveobj.Job{OID: uuid.NewString(), Command: "make bench", TabId: uuid.NewString(), StartedTs: time.Now().UnixMilli()}
	edit(j)
	if err := jobs.Insert(context.Background(), j); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { jobs.Delete(context.Background(), j.OID) })
	return j
}

func endedChunkJob(c seeded) func(j *waveobj.Job) {
	return func(j *waveobj.Job) {
		j.EffortOID, j.Chunk = c.oid, testJobChunk
		j.End, j.EndedTs, j.ExitCode, j.Line, j.LineState = jobs.EndExited, time.Now().UnixMilli(), 1, testJobLine, jobs.LineOwed
	}
}

func lineState(t *testing.T, oid string) string {
	t.Helper()
	j, err := jobs.Get(context.Background(), oid)
	if err != nil {
		t.Fatal(err)
	}
	return j.LineState
}

// agentChain records the jobs the plain chain hears, in place of agentworker's.
func agentChain(t *testing.T) func() []string {
	t.Helper()
	var mu sync.Mutex
	var heard []string
	prev := jobs.ToAgent
	jobs.ToAgent = func(_ context.Context, j *waveobj.Job) {
		mu.Lock()
		defer mu.Unlock()
		heard = append(heard, j.OID)
	}
	t.Cleanup(func() { jobs.ToAgent = prev })
	return func() []string {
		mu.Lock()
		defer mu.Unlock()
		return slices.Clone(heard)
	}
}

func TestChunkJobLineReachesItsConductorInAuto(t *testing.T) {
	cases := []struct {
		name           string
		running        bool
		typed, started []string
	}{
		{"at its prompt", true, []string{testJobOwed}, nil},
		{"stopped", false, nil, []string{testJobOwed}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			heard := agentChain(t)
			c := f.conductor(t, tc.running)
			if tc.running {
				c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())
			}
			j := seedJob(t, endedChunkJob(c))

			jobs.Ended(context.Background(), j)
			if tc.running {
				// the line opens a turn
				c.status(t, baseds.AgentState_Working, "", time.Now())
			}
			sessionTick(context.Background())
			if got := f.typedLines(); !slices.Equal(got, tc.typed) {
				t.Fatalf("typed %q, want %q", got, tc.typed)
			}
			if got := f.startPrompts(); !slices.Equal(got, tc.started) {
				t.Fatalf("started with %q, want %q", got, tc.started)
			}
			if got := lineState(t, j.OID); got != jobs.LineDelivered {
				t.Fatalf("line %q, want delivered", got)
			}
			if len(c.pending(t)) != 0 || len(heard()) != 0 {
				t.Fatalf("still owed %q, plain chain heard %q", c.pending(t), heard())
			}
		})
	}
}

// a job never restarts a conductor the user paused: its line waits as a wake does
func TestChunkJobLineWaitsForAuto(t *testing.T) {
	for _, state := range []string{waveobj.EffortAuto_Paused, waveobj.EffortAuto_CheckIn} {
		t.Run(state, func(t *testing.T) {
			f := fake(t)
			heard := agentChain(t)
			c := f.conductor(t, false)
			c.edit(t, func(a *waveobj.EffortAutonomy) { a.State = state })
			j := seedJob(t, endedChunkJob(c))

			jobs.Ended(context.Background(), j)
			sessionTick(context.Background())
			if len(c.pending(t)) != 0 || len(f.startPrompts()) != 0 || lineState(t, j.OID) != jobs.LineOwed {
				t.Fatalf("while %s: owed %q, started %q, line %q; want nothing until auto", state, c.pending(t), f.startPrompts(), lineState(t, j.OID))
			}

			c.edit(t, func(a *waveobj.EffortAutonomy) { a.State = waveobj.EffortAuto_Auto })
			sessionTick(context.Background())
			sessionTick(context.Background())
			if got, want := f.startPrompts(), []string{testJobOwed}; !slices.Equal(got, want) {
				t.Fatalf("started with %q, want %q once", got, want)
			}
			if lineState(t, j.OID) != jobs.LineDelivered || len(heard()) != 0 {
				t.Fatalf("line %q, plain chain heard %q", lineState(t, j.OID), heard())
			}
		})
	}
}

func TestChunkJobOfASettledInitiativeGoesDownThePlainChain(t *testing.T) {
	done := func(t *testing.T, c seeded) {
		c.edit(t, func(a *waveobj.EffortAutonomy) { a.State = waveobj.EffortAuto_Done })
	}
	archived := func(t *testing.T, c seeded) {
		if err := effortstore.Update(context.Background(), c.oid, func(e *waveobj.Effort) error {
			e.Status = effortArchived
			return nil
		}); err != nil {
			t.Fatal(err)
		}
	}
	deleted := func(t *testing.T, c seeded) {
		if err := effortstore.Delete(context.Background(), c.oid); err != nil {
			t.Fatal(err)
		}
	}
	review := func(t *testing.T, c seeded) {
		c.edit(t, func(a *waveobj.EffortAutonomy) { a.State = waveobj.EffortAuto_Review })
	}
	paused := func(t *testing.T, c seeded) {
		c.edit(t, func(a *waveobj.EffortAutonomy) { a.State = waveobj.EffortAuto_Paused })
	}
	cases := []struct {
		name string
		// atEnd settles the initiative before the job ends, later after it ended and before the next tick
		atEnd, later func(*testing.T, seeded)
	}{
		{name: "done", atEnd: done},
		{name: "finished on a branch (review)", atEnd: review},
		{name: "archived", atEnd: archived},
		{name: "deleted", atEnd: deleted},
		{name: "done while its line waited", atEnd: paused, later: done},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			heard := agentChain(t)
			c := f.conductor(t, false)
			tc.atEnd(t, c)
			j := seedJob(t, endedChunkJob(c))

			jobs.Ended(context.Background(), j)
			if tc.later != nil {
				if len(heard()) != 0 {
					t.Fatalf("plain chain heard %q while the initiative waited", heard())
				}
				tc.later(t, c)
				sessionTick(context.Background())
			}
			if got := heard(); !slices.Equal(got, []string{j.OID}) {
				t.Fatalf("plain chain heard %q, want %q once", got, j.OID)
			}
			if len(f.startPrompts()) != 0 || len(f.typedLines()) != 0 {
				t.Fatalf("conductor got %q / %q, want nothing", f.startPrompts(), f.typedLines())
			}
		})
	}
}
