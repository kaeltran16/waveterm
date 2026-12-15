// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
)

const (
	cpuRoomLine    = "initiative: room to start: CPU is free"
	memoryRoomLine = "initiative: room to start: memory is free"
)

// gate is the memory gate with one claim in its book, since an empty one always admits; full refuses every start.
type gate struct{ full bool }

func shortGate(t *testing.T) *gate {
	t.Helper()
	g := &gate{full: true}
	held, ok := memgate.TryAdmit(memgate.Request{Tag: memgate.Tag{RunId: "run-1", TaskId: "t-1", Role: memgate.RoleWorker}})
	if !ok {
		t.Fatal("an empty book must admit")
	}
	t.Cleanup(held.Release)
	t.Cleanup(memgate.SetFreeForTest(func() (uint64, error) {
		if g.full {
			return 0, nil
		}
		return ^uint64(0), nil
	}))
	return g
}

func waitingFor(resource string) *waveobj.EffortGateWait {
	return &waveobj.EffortGateWait{Resource: resource, Project: `c:\proj`, Role: memgate.RoleWorker, Ts: 1}
}

func (s seeded) gateWait(t *testing.T) *waveobj.EffortGateWait {
	t.Helper()
	return mustGet(t, s.oid).Autonomy.GateWait
}

func TestRoomLineIsOwedOnceWhenTheRefusedStartWouldFit(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct {
		name     string
		resource string
		// between runs after the first tick, with the gate still full, and before the two ticks with room
		between func(t *testing.T, f *fakes, c seeded)
		want    []string
		kept    bool
	}{
		{name: "cpu", resource: memgate.ResourceCPU, want: []string{cpuRoomLine}},
		{name: "memory", resource: memgate.ResourceMemory, want: []string{memoryRoomLine}},
		{name: "after a restart of Arc", resource: memgate.ResourceCPU, between: func(t *testing.T, f *fakes, c seeded) {
			mu.Lock()
			clear(sessions)
			mu.Unlock()
			effortstore.UseRootForTest(f.root)
		}, want: []string{cpuRoomLine}},
		{name: "paused", resource: memgate.ResourceCPU, between: func(t *testing.T, _ *fakes, c seeded) {
			c.apply(t, effortauto.Action_Pause)
		}, kept: true},
		{name: "paused, then resumed", resource: memgate.ResourceCPU, between: func(t *testing.T, _ *fakes, c seeded) {
			c.apply(t, effortauto.Action_Pause)
			sessionTick(ctx)
			c.apply(t, effortauto.Action_Resume)
		}, want: []string{cpuRoomLine}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			g := shortGate(t)
			c := f.conductor(t, true)
			c.edit(t, func(a *waveobj.EffortAutonomy) { a.GateWait = waitingFor(tc.resource) })
			c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())
			claims := memgate.LiveClaimsForTest()

			// with no room nothing is said, the idle line included: its sweep could only be refused again
			sessionTick(ctx)
			if got := f.typedLines(); len(got) != 0 {
				t.Fatalf("typed %q with no room", got)
			}
			if tc.between != nil {
				tc.between(t, f, c)
			}
			g.full = false
			sessionTick(ctx)
			if got := f.typedLines(); !slices.Equal(got, tc.want) {
				t.Fatalf("typed %q, want %q", got, tc.want)
			}
			if w := c.gateWait(t); (w != nil) != tc.kept {
				t.Fatalf("wait %+v after the tick, want kept %v", w, tc.kept)
			}
			if n := memgate.LiveClaimsForTest(); n != claims {
				t.Errorf("asking the gate took the book from %d claims to %d", claims, n)
			}
			// the wait is over, so a conductor still idle is owed its sweep, and the line never comes twice
			if tc.want != nil {
				sessionTick(ctx)
				if got, want := f.typedLines(), append(slices.Clone(tc.want), lineIdle); !slices.Equal(got, want) {
					t.Fatalf("typed %q after another tick, want %q", got, want)
				}
			}
		})
	}
}

func (s seeded) apply(t *testing.T, action string) {
	t.Helper()
	s.edit(t, func(a *waveobj.EffortAutonomy) {
		if _, err := effortauto.Apply(a, action, effortauto.Facts{Now: nowMs()}); err != nil {
			t.Fatal(err)
		}
	})
}

func TestNoteStartRecordsARefusalAndClearsOnTheSameStart(t *testing.T) {
	key := memgate.Key{Project: `c:\proj`, Role: memgate.RoleWorker}
	refused := func(k memgate.Key, resource string) error {
		return fmt.Errorf("starting: %w", &agentworker.GateRefusal{Resource: resource, Key: k})
	}
	waits := waitingFor(memgate.ResourceCPU)
	for _, tc := range []struct {
		name string
		had  *waveobj.EffortGateWait
		key  memgate.Key
		err  error
		want *waveobj.EffortGateWait // Ts 0: any time
	}{
		{"refused on cpu", nil, key, refused(key, memgate.ResourceCPU), &waveobj.EffortGateWait{Resource: "cpu", Project: key.Project, Role: "worker"}},
		{"a lead refused on memory replaces the last wait", waits, memgate.Key{}, refused(memgate.Key{Project: key.Project, Role: memgate.RoleLead}, memgate.ResourceMemory),
			&waveobj.EffortGateWait{Resource: "memory", Project: key.Project, Role: "lead"}},
		{"the same start refused again keeps its time", waits, key, refused(key, memgate.ResourceCPU), waits},
		{"refused for another reason", nil, key, errors.New("no such harness"), nil},
		{"failed for another reason while waiting", waits, key, errors.New("no such harness"), waits},
		{"the same start admitted", waits, key, nil, nil},
		{"another role admitted", waits, memgate.Key{Project: key.Project, Role: memgate.RoleLead}, nil, waits},
		{"another project admitted", waits, memgate.Key{Project: `c:\other`, Role: memgate.RoleWorker}, nil, waits},
		{"admitted with nothing waiting", nil, key, nil, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, true)
			c.edit(t, func(a *waveobj.EffortAutonomy) {
				if tc.had != nil {
					w := *tc.had
					a.GateWait = &w
				}
			})

			NoteStart(context.Background(), c.oid, tc.key, tc.err)
			got := c.gateWait(t)
			if (got == nil) != (tc.want == nil) {
				t.Fatalf("wait %+v, want %+v", got, tc.want)
			}
			if got == nil {
				return
			}
			want := *tc.want
			if want.Ts == 0 {
				if got.Ts == 0 {
					t.Error("the wait names no time")
				}
				want.Ts = got.Ts
			}
			if *got != want {
				t.Fatalf("wait %+v, want %+v", *got, want)
			}
			if p := c.pending(t); len(p) != 0 {
				t.Errorf("owed %q, want no line", p)
			}
		})
	}
}

// a conductor whose own session the gate refuses waits as its own, which the tick's retry ends: no room line comes
func TestConductorsOwnRefusedStartWaitsAsItsOwn(t *testing.T) {
	ctx := context.Background()
	stopped := func(t *testing.T, f *fakes) seeded { return f.conductor(t, false) }
	// a conductor whose compaction stopped freeing room: its next line starts a fresh session
	fresh := func(t *testing.T, f *fakes) seeded {
		c := f.conductor(t, true)
		c.compactedTo(t, 35)
		f.setRunning(c.blockId, false)
		return c
	}
	post := func(t *testing.T, c seeded) { Post(ctx, c.oid, unblockedLine) }
	for _, tc := range []struct {
		name  string
		seed  func(t *testing.T, f *fakes) seeded
		owing func(t *testing.T, c seeded)
		line  string // in the prompt the retry starts with
	}{
		{"a resume with a line", stopped, post, unblockedLine},
		{"a resume with the person's held line", stopped, func(t *testing.T, c seeded) {
			c.edit(t, func(a *waveobj.EffortAutonomy) { a.PersonHeld = []string{"try the other parser"} })
			sessionTick(ctx)
		}, "try the other parser"},
		{"a fresh session", fresh, post, unblockedLine},
		{"a replacement", closedConductor, post, unblockedLine},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			g := shortGate(t)
			c := tc.seed(t, f)
			tc.owing(t, c)

			w := c.gateWait(t)
			if w == nil || !w.Own || w.Resource != memgate.ResourceMemory || w.Role != memgate.RoleWorker || w.Project == "" || w.Ts == 0 {
				t.Fatalf("wait %+v, want its own on memory", w)
			}
			if sessionTick(ctx); !sameWait(c.gateWait(t), w) {
				t.Fatalf("wait %+v after a refused retry, want %+v kept as it was", c.gateWait(t), w)
			}
			g.full = false
			sessionTick(ctx)
			c.releaseAtEnd(t)
			if got := f.startPrompts(); len(got) != 1 || !strings.Contains(got[0], tc.line) || strings.Contains(got[0], "room to start") {
				t.Fatalf("started %q, want once, with %q and no room line", got, tc.line)
			}
			if w := c.gateWait(t); w != nil {
				t.Errorf("wait %+v after the start, want none", w)
			}
			if p := c.pending(t); len(p) != 0 {
				t.Errorf("owed %q, want none", p)
			}
		})
	}
}

func sameWait(a, b *waveobj.EffortGateWait) bool { return a != nil && b != nil && *a == *b }

// closedConductor is an initiative running on with its conductor's tab closed, which the next line owed replaces
func closedConductor(t *testing.T, f *fakes) seeded {
	t.Helper()
	ctx := context.Background()
	// the launch registers the folder's trust under the home it finds
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	dir := t.TempDir()
	prev := projectDir
	projectDir = func(string) string { return dir }
	t.Cleanup(func() { projectDir = prev })
	ws, err := wcore.CreateWorkspace(ctx, "", "", "", false, false)
	if err != nil {
		t.Fatal(err)
	}
	oid := uuid.NewString()
	if err := effortstore.Create(ctx, &waveobj.Effort{OID: oid, Title: "parser", Project: "proj", Status: effortActive,
		Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Workspace: ws.OID, Kickoff: "kickoff.md"}}); err != nil {
		t.Fatal(err)
	}
	return seeded{oid: oid}
}

// releaseAtEnd frees the claim of the conductor the initiative has now.
func (s seeded) releaseAtEnd(t *testing.T) {
	t.Helper()
	if cur := sessionOf(context.Background(), mustGet(t, s.oid).Autonomy.Conductor); cur != nil {
		t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: cur.blockId}) })
	}
}

func TestOwnWaitIsNotSetWhereNothingRetriesOrNothingWasShort(t *testing.T) {
	ctx := context.Background()
	t.Run("the user's message", func(t *testing.T) {
		f := fake(t)
		shortGate(t)
		c := f.conductor(t, false)
		if _, err := Message(ctx, c.tabId, "try the other parser", true); err == nil {
			t.Fatal("want the refusal")
		}
		if w := c.gateWait(t); w != nil {
			t.Fatalf("wait %+v, want none: the user was told and nothing is queued", w)
		}
	})
	t.Run("a start that fails after the gate admits it", func(t *testing.T) {
		f := fake(t)
		c := f.conductor(t, false)
		t.Cleanup(agentworker.SetStartForTest(func(context.Context, string, string) error { return errors.New("no terminal") }))
		Post(ctx, c.oid, unblockedLine)
		if w := c.gateWait(t); w != nil {
			t.Fatalf("wait %+v, want none", w)
		}
		if p := c.pending(t); !slices.Equal(p, []string{unblockedLine}) {
			t.Fatalf("owed %q, want the line still owed", p)
		}
	})
}

// an own wait cannot outlast what it waits for: left behind, it would hold the idle line back for good
func TestOwnWaitEndsWithItsReason(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct {
		name    string
		running bool
		owed    []string
		kept    bool
		typed   []string
	}{
		{"the user reopened the conductor", true, []string{unblockedLine}, false, []string{unblockedLine, lineIdle}},
		{"it runs and is owed nothing", true, nil, false, []string{lineIdle}},
		{"stopped and owed nothing", false, nil, false, nil},
		{"stopped and still owed", false, []string{unblockedLine}, true, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			shortGate(t)
			c := f.conductor(t, tc.running)
			c.edit(t, func(a *waveobj.EffortAutonomy) {
				a.Pending = tc.owed
				a.GateWait = waitingFor(memgate.ResourceMemory)
				a.GateWait.Own = true
			})
			if tc.running {
				// a person's reopened session reports its prompt; the status is published alone so the tick finds it there
				c.publish(t, baseds.AgentState_Idle)
			}

			sessionTick(ctx)
			if w := c.gateWait(t); (w != nil) != tc.kept {
				t.Fatalf("wait %+v after a tick, want kept %v", w, tc.kept)
			}
			sessionTick(ctx)
			if got := f.typedLines(); !slices.Equal(got, tc.typed) {
				t.Fatalf("typed %q, want %q", got, tc.typed)
			}
		})
	}
}
