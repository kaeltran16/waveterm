// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/runroute"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// A run that was created but could not be read back has still launched, so the reply must name it rather
// than report a failure: the launcher treats a CreateRun error as "nothing started" and leaves its modal
// open over a run that is already running. Neither {run: null} nor an error is an acceptable answer here.
func TestCreateRunRepliesWithTheRunWhenTheReadBackFails(t *testing.T) {
	ctx := context.Background()
	ch, err := wstore.CreateChannel(ctx, "createrun-readback", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	stubRunServer(t, "pi", nil)
	var createdID string
	old := readCreatedRun
	readCreatedRun = func(_ context.Context, _ string, runID string) (*waveobj.Run, error) {
		createdID = runID
		return nil, errors.New("sql: transaction has already been committed or rolled back")
	}
	t.Cleanup(func() { readCreatedRun = old })

	rtn, err := (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
		ChannelId: ch.OID, WorkspaceId: "ws", Goal: "test", Runtime: "pi",
		Mode: jarvis.RunMode_Orchestrator, DeferStart: true,
	})
	if err != nil {
		t.Fatalf("a created run must not be reported as a failed launch: %v", err)
	}
	if rtn == nil || rtn.Run == nil {
		t.Fatalf("want the created run, got %+v", rtn)
	}
	// the identity the launcher opens the run on, which AppendRun stamped on its own copy
	if rtn.Run.OID != createdID || rtn.Run.ID != createdID {
		t.Fatalf("want the reply to name run %s, got oid=%s id=%s", createdID, rtn.Run.OID, rtn.Run.ID)
	}
	if rtn.Run.ChannelOID != ch.OID {
		t.Fatalf("want channeloid %s, got %s", ch.OID, rtn.Run.ChannelOID)
	}
	if _, gerr := wstore.GetRun(ctx, ch.OID, createdID); gerr != nil {
		t.Fatalf("the run itself must still exist: %v", gerr)
	}
}

// A run whose read-back failed only because the handler's own budget expired is still durable: an engine
// launch builds a worktree and a worker per lane before the read, so it can outlast the budget. Retrying
// off that dead ctx must return the run rather than report a working launch as a failure.
func TestCreateRunRetriesTheReadBackAfterABudgetExpiry(t *testing.T) {
	ctx := context.Background()
	ch, err := wstore.CreateChannel(ctx, "createrun-budget", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	stubRunServer(t, "pi", nil)
	calls := 0
	old := readCreatedRun
	readCreatedRun = func(rctx context.Context, chID string, runID string) (*waveobj.Run, error) {
		calls++
		if calls == 1 {
			return nil, context.DeadlineExceeded
		}
		return old(rctx, chID, runID)
	}
	t.Cleanup(func() { readCreatedRun = old })

	rtn, err := (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
		ChannelId: ch.OID, WorkspaceId: "ws", Goal: "test", Runtime: "pi",
		Mode: jarvis.RunMode_Orchestrator, DeferStart: true,
	})
	if err != nil {
		t.Fatalf("a read-back that succeeds on the retry must not fail the RPC: %v", err)
	}
	if rtn == nil || rtn.Run == nil {
		t.Fatalf("want the created run, got %+v", rtn)
	}
	if calls != 2 {
		t.Fatalf("want exactly two read attempts, got %d", calls)
	}
}

func TestCreateRunStoresSpec(t *testing.T) {
	ctx := context.Background()
	stubRunServer(t, "pi", nil)
	ch := designChannel(t, "createrun-spec")
	spec := writeDesignFile(t, "spec.md")
	rtn, err := (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
		ChannelId: ch.OID, WorkspaceId: "ws", Goal: "g", Runtime: "pi", Mode: jarvis.RunMode_Orchestrator, DeferStart: true, Spec: spec,
	})
	if err != nil {
		t.Fatal(err)
	}
	if got, err := wstore.GetRun(ctx, ch.OID, rtn.Run.ID); err != nil || got.Spec != spec {
		t.Fatalf("stored run = %+v, %v; want spec %q", got, err, spec)
	}
	for name, path := range map[string]string{"relative": "spec.md", "missing": filepath.Join(t.TempDir(), "gone.md")} {
		if _, err := (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
			ChannelId: ch.OID, WorkspaceId: "ws", Goal: "g", Runtime: "pi", Mode: jarvis.RunMode_Orchestrator, DeferStart: true, Spec: path,
		}); err == nil {
			t.Fatalf("a %s spec was accepted", name)
		}
	}
}

func TestCreateRunRefusesSpecOnQuick(t *testing.T) {
	ctx := context.Background()
	stubRunServer(t, "pi", nil)
	ch := designChannel(t, "createrun-spec-quick")
	_, err := (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
		ChannelId: ch.OID, WorkspaceId: "ws", Goal: "g", Runtime: "pi", Mode: jarvis.RunMode_Quick, DeferStart: true, Spec: writeDesignFile(t, "spec.md"),
	})
	if err == nil || !strings.Contains(err.Error(), "spec needs an orchestrator run") {
		t.Fatalf("error %v should refuse the spec", err)
	}
	if runs, _ := wstore.GetChannelRuns(ctx, ch.OID); len(runs) != 0 {
		t.Fatalf("a refused spec left runs behind: %+v", runs)
	}
}

func TestCreateRunDesignFirstStartsNoLead(t *testing.T) {
	ctx := context.Background()
	spawns := stubDesignSpawn(t)
	ch := designChannel(t, "createrun-design-first")
	run := createDesignFirstRun(t, ch, waveobj.RunDesignKind_Brainstorm)
	if len(*spawns) != 1 {
		t.Fatalf("want one spawn, the design session; got %d", len(*spawns))
	}
	s := (*spawns)[0]
	if !s.opts.DesignSession || s.opts.RunId != "" || s.prompt != jarvis.DesignSessionPrompt("Ship the auth flow", waveobj.RunDesignKind_Brainstorm) {
		t.Fatalf("spawned %+v, want the brainstorm design session", s)
	}
	got, err := wstore.GetRun(ctx, ch.OID, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != jarvis.RunStatus_Planning || got.Design == nil || got.Design.Kind != waveobj.RunDesignKind_Brainstorm || got.Design.BlockId != s.blockId {
		t.Fatalf("run status %q design %+v, want planning on the session's block %s", got.Status, got.Design, s.blockId)
	}
	if len(got.Phases[0].WorkerOrefs) != 0 {
		t.Fatalf("a designing run has no lead, got %v", got.Phases[0].WorkerOrefs)
	}
	if events, err := wstore.QueryRunEventsByKind(ctx, ch.OID, run.ID, []string{waveobj.RunEventKindDesignStarted}, 10); err != nil || len(events) != 1 {
		t.Fatalf("design-started events = %+v, %v; want one", events, err)
	}
	events, err := wstore.QueryRunEventsByKind(ctx, ch.OID, run.ID, []string{waveobj.RunEventKindPhaseStarted}, 10)
	if err != nil || len(events) != 1 || events[0].PhaseIdx == nil || *events[0].PhaseIdx != 0 {
		t.Fatalf("phase-started events = %+v, %v; want one for phase 0", events, err)
	}
}

func TestCreateRunRefusesDesignFirstOnAutonomous(t *testing.T) {
	ctx := context.Background()
	spawns := stubDesignSpawn(t)
	ch := designChannel(t, "createrun-design-first-autonomous")
	autonomous := true
	_, err := (&WshServer{}).CreateRunCommand(ctx, wshrpc.CommandCreateRunData{
		ChannelId: ch.OID, WorkspaceId: "ws", Goal: "g", Runtime: "pi", Mode: jarvis.RunMode_Orchestrator,
		DesignFirst: waveobj.RunDesignKind_Canvas, Autonomous: &autonomous,
	})
	if err == nil || !strings.Contains(err.Error(), "design first needs a human: this run's approvals are autonomous") {
		t.Fatalf("error %v should refuse design first", err)
	}
	if runs, _ := wstore.GetChannelRuns(ctx, ch.OID); len(runs) != 0 || len(*spawns) != 0 {
		t.Fatalf("a refused design first left %d runs and %d spawns", len(runs), len(*spawns))
	}
}

// refuseAtTheGate makes the gate refuse every session: nothing free, and a claim in the book so the
// one-tree-always-starts rule does not apply.
func refuseAtTheGate(t *testing.T) {
	t.Helper()
	blocker, ok := memgate.TryAdmit(memgate.Request{Tag: memgate.Tag{Role: "test"}})
	if !ok {
		t.Fatal("the gate must admit the blocker")
	}
	restoreFree := memgate.SetFreeForTest(func() (uint64, error) { return 0, nil })
	t.Cleanup(func() {
		restoreFree()
		blocker.Release()
	})
}

// 2026-12-09: a conductor's burst of 17 runs started every first session with no gate claim at all
func TestCreateRunAsksTheGateForItsFirstSession(t *testing.T) {
	asking := false
	for _, tc := range []struct {
		name string
		data wshrpc.CommandCreateRunData
		want string // the refusal's role; "" = created without asking
	}{
		{"quick", wshrpc.CommandCreateRunData{Mode: jarvis.RunMode_Quick}, "the worker needs"},
		{"goal", wshrpc.CommandCreateRunData{Mode: jarvis.RunMode_Orchestrator, Autonomous: &asking}, "the lead needs"},
		{"design first", wshrpc.CommandCreateRunData{Mode: jarvis.RunMode_Orchestrator, Autonomous: &asking, DesignFirst: waveobj.RunDesignKind_Brainstorm}, "the lead needs"},
		{"deferred", wshrpc.CommandCreateRunData{Mode: jarvis.RunMode_Orchestrator, Autonomous: &asking, DeferStart: true}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			stubRunServer(t, "pi", nil)
			ch := designChannel(t, "createrun-gate")
			refuseAtTheGate(t)
			data := tc.data
			data.ChannelId, data.WorkspaceId, data.Goal, data.Runtime = ch.OID, "ws", "g", "pi"
			_, err := (&WshServer{}).CreateRunCommand(ctx, data)
			runs, _ := wstore.GetChannelRuns(ctx, ch.OID)
			if tc.want == "" {
				if err != nil || len(runs) != 1 {
					t.Fatalf("a deferred start takes no claim: err %v, %d runs", err, len(runs))
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), "memory is short") || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error %v, want the gate's refusal naming %q", err, tc.want)
			}
			if len(runs) != 0 {
				t.Fatalf("a refused start left %d runs behind", len(runs))
			}
		})
	}
}

// a started first session's claim stays, bound to its block, holding as its run's role; one that could not spawn
// gives its claim back
func TestCreateRunBindsOrReleasesItsFirstSessionsClaim(t *testing.T) {
	asking := false
	goal := wshrpc.CommandCreateRunData{Mode: jarvis.RunMode_Orchestrator, Autonomous: &asking}
	design := wshrpc.CommandCreateRunData{Mode: jarvis.RunMode_Orchestrator, Autonomous: &asking, DesignFirst: waveobj.RunDesignKind_Brainstorm}
	for _, tc := range []struct {
		name     string
		data     wshrpc.CommandCreateRunData
		spawnErr error
		holder   string // how the kept claim reads in a refusal, after its run's id; "" = released
	}{
		{"quick", wshrpc.CommandCreateRunData{Mode: jarvis.RunMode_Quick}, nil, "worker (3.5 GB)"},
		{"goal", goal, nil, "lead (1.0 GB)"},
		{"design first", design, nil, "lead (1.0 GB)"},
		{"quick spawn fails", wshrpc.CommandCreateRunData{Mode: jarvis.RunMode_Quick}, errors.New("no terminal"), ""},
		{"design spawn fails", design, errors.New("no terminal"), ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			stubRunServer(t, "pi", nil)
			ch := designChannel(t, "createrun-gate-bind")
			before := memgate.LiveClaimsForTest()
			claimsAtSpawn := -1
			old := jarvis.SpawnRunWorker
			jarvis.SpawnRunWorker = func(ctx context.Context, _ runroute.Capability, _, _, _, _ string, _ jarvis.RunWorkerOptions) (string, error) {
				claimsAtSpawn = memgate.LiveClaimsForTest()
				if tc.spawnErr != nil {
					return "", tc.spawnErr
				}
				tab := &waveobj.Tab{OID: uuid.NewString(), BlockIds: []string{uuid.NewString()}}
				if err := wstore.DBInsert(ctx, tab); err != nil {
					return "", err
				}
				t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: tab.BlockIds[0]}) })
				return waveobj.MakeORef(waveobj.OType_Tab, tab.OID).String(), nil
			}
			t.Cleanup(func() { jarvis.SpawnRunWorker = old })
			data := tc.data
			data.ChannelId, data.WorkspaceId, data.Goal, data.Runtime = ch.OID, "ws", "g", "pi"
			rtn, err := (&WshServer{}).CreateRunCommand(ctx, data)
			if (err != nil) != (tc.spawnErr != nil) {
				t.Fatalf("create: %v", err)
			}
			if claimsAtSpawn != before+1 {
				t.Fatalf("the first session must spawn holding a gate claim: the book went from %d to %d", before, claimsAtSpawn)
			}
			if tc.holder == "" {
				if n := memgate.LiveClaimsForTest(); n != before {
					t.Fatalf("a failed spawn kept its claim: the book went from %d to %d", before, n)
				}
				return
			}
			if n := memgate.LiveClaimsForTest(); n != before+1 {
				t.Fatalf("a started session's claim must stay bound: the book went from %d to %d", before, n)
			}
			refuseAtTheGate(t)
			// holders are listed largest first, so the kept claim is matched wherever it falls in the list
			want := "run " + rtn.Run.ID + " " + tc.holder
			_, err = agentworker.Admit(t.TempDir(), "", memgate.RoleWorker)
			if err == nil || !strings.Contains(err.Error(), want) {
				t.Fatalf("refusal %v, want the kept claim %q", err, want)
			}
		})
	}
}
