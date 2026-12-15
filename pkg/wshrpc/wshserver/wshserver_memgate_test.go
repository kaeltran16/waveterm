// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// the submit RPC runs the landing tree's Setup inline, so a gate that refuses every tree must not hold it: the
// caller would wait with no way to learn why
func TestSubmitSetupNeverWaits(t *testing.T) {
	ctx := context.Background()
	// a failing Setup is handed to the lead with its output, which shows it ran
	ch, _, plan, _ := newSetupPlanRun(t, "echo setup-ran && exit 3")
	prompt := stubLeadSpawn(t, nil)
	blocker, ok := memgate.TryAdmit(memgate.Request{Tag: memgate.Tag{Role: "test"}})
	if !ok {
		t.Fatal("an empty book must admit")
	}
	restoreFree := memgate.SetFreeForTest(func() (uint64, error) { return 0, nil })
	t.Cleanup(func() {
		restoreFree()
		blocker.Release()
	})

	done := make(chan error, 1)
	go func() {
		_, err := startPlanRun(ctx, ch, plan)
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("a submit with a Setup must complete while the gate refuses everything: %v", err)
		}
		if !strings.Contains(*prompt, "setup-ran") {
			t.Fatalf("the Setup did not run: the lead's prompt is:\n%s", *prompt)
		}
	case <-time.After(30 * time.Second):
		t.Fatal("the submit's Setup waited at the memory gate")
	}
}

// shortOn makes the gate refuse a worker on resource, and a lead on memory only.
func shortOn(t *testing.T, resource string) {
	t.Helper()
	if resource == memgate.ResourceMemory {
		refuseAtTheGate(t)
		return
	}
	// an empty book always admits; this claim holds the machine's one core
	held, ok := memgate.TryAdmit(memgate.Request{Key: memgate.Key{Role: memgate.RoleWorker}, Tag: memgate.Tag{Role: memgate.RoleWorker}})
	if !ok {
		t.Fatal("an empty book must admit")
	}
	restoreCores := memgate.SetCoresForTest(1)
	t.Cleanup(func() {
		restoreCores()
		held.Release()
	})
}

// a conductor whose start the gate refused waits for the room; nobody else's refusal is recorded, since a worker tells
// its conductor and the user sees the refusal
func TestARefusedStartIsRecordedForTheConductorAlone(t *testing.T) {
	const (
		byConductor, byWorker, byAgent, byUser = "the conductor", "its worker", "an ordinary agent", "the user"
		aWorker, aQuickRun, aGoalRun           = "a worker", "a quick run", "a goal run"
		cpu, memory                            = memgate.ResourceCPU, memgate.ResourceMemory
		worker, lead                           = memgate.RoleWorker, memgate.RoleLead
	)
	for _, tc := range []struct {
		by, start string
		short     string // "" = the gate admits it
		had       string // the role an earlier refusal waits for
		want      string // the role waited for after, "" = no wait
	}{
		{byConductor, aWorker, cpu, "", worker},
		{byConductor, aWorker, memory, "", worker},
		{byConductor, aQuickRun, cpu, "", worker},
		{byConductor, aQuickRun, memory, "", worker},
		{byConductor, aGoalRun, memory, "", lead},
		{byWorker, aQuickRun, memory, "", ""},
		{byWorker, aWorker, cpu, "", ""},
		{byAgent, aWorker, memory, "", ""},
		{byAgent, aQuickRun, cpu, "", ""},
		{byUser, aQuickRun, memory, "", ""},
		{byConductor, aWorker, "", worker, ""},
		{byConductor, aQuickRun, "", worker, ""},
		{byConductor, aGoalRun, "", worker, worker},
		{byWorker, aQuickRun, "", worker, worker},
	} {
		name := strings.Join([]string{tc.by, "starts", tc.start, "short on", tc.short, "waiting for", tc.had}, " ")
		t.Run(name, func(t *testing.T) {
			ctx := context.Background()
			t.Cleanup(memgate.SetStoreDirForTest(t.TempDir()))
			t.Cleanup(agentworker.SetStartForTest(func(context.Context, string, string) error { return nil }))
			stubRunServer(t, "pi", nil)
			ws := newLaunchWorkspace(t)
			ch := designChannel(t, "gate-wait")
			project := orchestrate.MemProjectKey(ch.ProjectPath)
			e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, 1)
			tab := func(meta waveobj.MetaMapType) (tabId, blockId string) {
				meta["session:agent"] = "pi"
				tabId, blockId, err := jarvis.OpenAgentTab(ctx, jarvis.AgentTabSpec{WorkspaceId: ws.OID, TabName: "agent", TabMeta: meta,
					BlockMeta: waveobj.MetaMapType{waveobj.MetaKey_View: "term", waveobj.MetaKey_Controller: "cmd", waveobj.MetaKey_CmdCwd: ch.ProjectPath}})
				if err != nil {
					t.Fatal(err)
				}
				return tabId, blockId
			}
			conductorTab, block := tab(waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + e.OID})
			if err := effortstore.Update(ctx, e.OID, func(s *waveobj.Effort) error {
				s.Autonomy.Conductor = "tab:" + conductorTab
				if tc.had != "" {
					s.Autonomy.GateWait = &waveobj.EffortGateWait{Resource: cpu, Project: project, Role: tc.had, Ts: 1}
				}
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			switch tc.by {
			case byWorker:
				_, block = tab(waveobj.MetaMapType{agentworker.MetaParentTab: conductorTab})
			case byAgent:
				_, block = tab(waveobj.MetaMapType{})
			case byUser:
				block = ""
			}
			if tc.short != "" {
				shortOn(t, tc.short)
			}

			var err error
			if tc.start == aWorker {
				_, err = (&WshServer{}).AgentsStartCommand(ctx, wshrpc.CommandAgentsStartData{FromORef: "block:" + block, Prompt: "task"})
			} else {
				data := wshrpc.CommandCreateRunData{ChannelId: ch.OID, WorkspaceId: ws.OID, Goal: "a chunk", Runtime: "pi", Mode: jarvis.RunMode_Quick, OriginBlockId: block}
				if tc.start == aGoalRun {
					data.Mode = jarvis.RunMode_Orchestrator
				}
				if tc.by == byConductor || tc.by == byWorker {
					data.ChunkLabel = "c1"
				}
				_, err = (&WshServer{}).CreateRunCommand(ctx, data)
			}
			refusal := map[string]string{cpu: "cpu is busy", memory: "memory is short"}[tc.short]
			if (err != nil) != (tc.short != "") || (err != nil && !strings.Contains(err.Error(), refusal)) {
				t.Fatalf("err = %v, want %q", err, refusal)
			}
			w := mustEffort(t, e.OID).Autonomy.GateWait
			if tc.want == "" {
				if w != nil {
					t.Fatalf("wait %+v, want none", w)
				}
				return
			}
			resource := tc.short
			if resource == "" {
				resource = cpu
			}
			if w == nil || w.Resource != resource || w.Project != project || w.Role != tc.want || w.Own {
				t.Fatalf("wait %+v, want %s for a %s in %s", w, resource, tc.want, project)
			}
		})
	}
}
