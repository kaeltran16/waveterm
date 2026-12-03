// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package remotemode

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/wps"
)

const liveTestTs = int64(1_700_000_000_000)

// liveTestRoster is the scripted roster AgentsHook reads; a test edits it to make an agent exit.
type liveTestRoster struct {
	mu     sync.Mutex
	agents []Agent
}

func (r *liveTestRoster) set(agents ...Agent) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.agents = slices.Clone(agents)
}

func (r *liveTestRoster) edit(tab string, fn func(*Agent)) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.agents {
		if r.agents[i].TabId == tab {
			fn(&r.agents[i])
		}
	}
}

// liveTestScript scripts AgentsHook with a roster whose agents all run, and empties what remote mode and the
// permission and ask registries remember, restoring all of it when the test ends.
func liveTestScript(t *testing.T, agents ...Agent) *liveTestRoster {
	t.Helper()
	roster := &liveTestRoster{}
	roster.set(agents...)
	prevHook, prevNow, prevRuns := AgentsHook, liveNow, remoteRunsProgram
	prevPerms, prevAsks := agentask.GlobalPermissions, agentask.GlobalRegistry
	AgentsHook = func(context.Context) ([]Agent, error) {
		roster.mu.Lock()
		defer roster.mu.Unlock()
		return slices.Clone(roster.agents), nil
	}
	remoteRunsProgram = func(string) bool { return true }
	agentask.GlobalPermissions, agentask.GlobalRegistry = agentask.MakePermissionRegistry(), agentask.MakeRegistry()
	liveReset()
	t.Cleanup(func() {
		AgentsHook, liveNow, remoteRunsProgram = prevHook, prevNow, prevRuns
		agentask.GlobalPermissions, agentask.GlobalRegistry = prevPerms, prevAsks
		liveReset()
	})
	return roster
}

// liveTestClock pins liveNow at liveTestTs and returns a function that moves it by ms.
func liveTestClock(t *testing.T) func(ms int64) {
	t.Helper()
	now := liveTestTs
	liveNow = func() int64 { return now }
	return func(ms int64) { now += ms }
}

func liveTestORef(tab string) string { return "block:blk-" + tab }

func liveTestClaude(tab string) Agent {
	return Agent{
		TabId: tab, BlockId: "blk-" + tab, Name: "agent " + tab, Harness: "claude", HasStream: true,
		Status: baseds.AgentStatusData{ORef: liveTestORef(tab), State: baseds.AgentState_Idle, Agent: "claude", Ts: liveTestTs},
	}
}

func liveTestPi(tab string) Agent {
	a := liveTestClaude(tab)
	a.Harness, a.HasStream, a.Status.Agent = "pi", false, "pi"
	return a
}

func liveTestWith(a Agent, change func(*Agent)) Agent {
	change(&a)
	return a
}

func liveTestList(t *testing.T) []PhoneAgent {
	t.Helper()
	list, err := remoteAgents(context.Background())
	if err != nil {
		t.Fatalf("remoteAgents: %v", err)
	}
	return list
}

func liveTestTabs(t *testing.T) []string {
	t.Helper()
	tabs := []string{}
	for _, a := range liveTestList(t) {
		tabs = append(tabs, a.Tab)
	}
	return tabs
}

func TestListHoldsEveryLiveAgent(t *testing.T) {
	liveTestScript(t,
		liveTestClaude("a-plain"),
		liveTestPi("b-pi"),
		liveTestWith(liveTestClaude("c-lead"), func(a *Agent) { a.Lead = true }),
		liveTestWith(liveTestClaude("d-conductor"), func(a *Agent) { a.Initiative = &PhoneInitiative{Id: "e1", Title: "Phone app"} }),
		liveTestWith(liveTestClaude("x-run-worker"), func(a *Agent) { a.RunWorker = true }),
		liveTestWith(liveTestPi("x-stopped"), func(a *Agent) { a.Stopped = true }),
		liveTestWith(liveTestClaude("x-exited"), func(a *Agent) { a.HasStream = false }),
		liveTestWith(liveTestPi("x-ended"), func(a *Agent) { a.Status.Ended = true }),
		liveTestWith(liveTestClaude("x-codex"), func(a *Agent) { a.Harness = "codex" }),
		liveTestWith(liveTestClaude("x-no-terminal"), func(a *Agent) { a.BlockId = "" }),
	)
	if got, want := liveTestTabs(t), []string{"a-plain", "b-pi", "c-lead", "d-conductor"}; !slices.Equal(got, want) {
		t.Fatalf("listed %v, want %v", got, want)
	}
	list := liveTestList(t)
	if !list[2].Lead || list[0].Lead {
		t.Errorf("lead: plain %v, lead %v", list[0].Lead, list[2].Lead)
	}
	if got := list[3].Initiative; got == nil || *got != (PhoneInitiative{Id: "e1", Title: "Phone app"}) {
		t.Errorf("the conductor's initiative = %+v", got)
	}
}

func TestBriefAbsenceKeepsTheAgentListed(t *testing.T) {
	cases := []struct {
		name string
		away func(*liveTestRoster)
	}{
		{"stream gap", func(r *liveTestRoster) { r.edit("tab-a", func(a *Agent) { a.HasStream = false }) }},
		{"roster miss", func(r *liveTestRoster) { r.set() }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			roster := liveTestScript(t, liveTestClaude("tab-a"))
			step := liveTestClock(t)
			rec := agentsTestRecordInput(t)
			send := func() error {
				return remoteAct(context.Background(), "tab-a", AgentAction{Kind: ActionSend, Text: "ls"})
			}
			liveTestTabs(t)

			c.away(roster)
			step(liveAwayGraceMs - 1)
			if got := liveTestTabs(t); !slices.Equal(got, []string{"tab-a"}) {
				t.Fatalf("away a moment: listed %v, want tab-a still there", got)
			}
			if err := send(); !errors.Is(err, ErrWrongState) {
				t.Errorf("a send while away = %v, want ErrWrongState", err)
			}
			if _, typed := rec.get(); len(typed) != 0 {
				t.Errorf("a send while away typed %q", typed)
			}

			roster.set(liveTestClaude("tab-a"))
			step(liveAwayGraceMs)
			if err := send(); err != nil {
				t.Errorf("a send once back = %v, want nil", err)
			}

			c.away(roster)
			liveTestTabs(t)
			step(liveAwayGraceMs)
			if got := liveTestTabs(t); len(got) != 0 {
				t.Errorf("away past the grace: listed %v, want none", got)
			}
			if err := send(); !errors.Is(err, ErrExited) {
				t.Errorf("a send past the grace = %v, want ErrExited", err)
			}
		})
	}
}

// the phone was closed for hours: nothing looked, so nothing says the agent exited only a moment ago
func TestAgentThatExitedUnseenIsNotListed(t *testing.T) {
	roster := liveTestScript(t, liveTestClaude("tab-a"))
	step := liveTestClock(t)
	liveTestTabs(t)
	step(3 * time.Hour.Milliseconds())
	roster.edit("tab-a", func(a *Agent) { a.HasStream = false })
	if got := liveTestTabs(t); len(got) != 0 {
		t.Errorf("listed %v, want none", got)
	}
}

func TestPhoneState(t *testing.T) {
	status := func(state, hook, ntype string) baseds.AgentStatusData {
		return baseds.AgentStatusData{State: state, Hook: hook, NotificationType: ntype}
	}
	cases := []struct {
		name string
		a    Agent
		want string
	}{
		{"open ask wins over working", Agent{OpenAsk: true, Status: status(baseds.AgentState_Working, "", "")}, PhoneAsking},
		{"asking status", Agent{Status: status(baseds.AgentState_Asking, "", "")}, PhoneAsking},
		{"permission prompt", Agent{Status: status(baseds.AgentState_Waiting, baseds.AgentHook_Notification, "permission_prompt")}, PhonePermission},
		{"permission type from another hook", Agent{Status: status(baseds.AgentState_Waiting, baseds.AgentHook_PreToolUse, "permission_prompt")}, PhoneInput},
		{"elicitation dialog", Agent{Status: status(baseds.AgentState_Waiting, baseds.AgentHook_Notification, "elicitation_dialog")}, PhoneInput},
		{"waiting with no type", Agent{Status: status(baseds.AgentState_Waiting, baseds.AgentHook_Notification, "")}, PhoneInput},
		{"working", Agent{Status: status(baseds.AgentState_Working, baseds.AgentHook_PreToolUse, "")}, PhoneWorking},
		{"idle", Agent{Status: status(baseds.AgentState_Idle, baseds.AgentHook_Stop, "")}, PhoneIdle},
	}
	liveTestScript(t)
	for _, c := range cases {
		if got := phoneAgent(c.a).State; got != c.want {
			t.Errorf("%s: state %q, want %q", c.name, got, c.want)
		}
	}
}

// since is when the state began, not the latest report in it: claude repeats an idle a minute after the turn, and a
// working agent reports every tool call
func TestSinceIsWhenTheStateBegan(t *testing.T) {
	const minute = int64(60_000)
	at := func(m int64) int64 { return liveTestTs - 60*minute + m*minute }
	type report struct {
		state, hook string
		min         int64
	}
	turn := report{baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, 0}
	tool := report{baseds.AgentState_Working, baseds.AgentHook_PostToolUse, 12}
	stop := report{baseds.AgentState_Idle, baseds.AgentHook_Stop, 20}
	repeat := report{baseds.AgentState_Idle, baseds.AgentHook_Notification, 21}
	cases := []struct {
		name    string
		reports []report
		want    int64
	}{
		{"idle for 40 minutes, its idle repeated", []report{turn, tool, stop, repeat}, at(20)},
		{"working through tool calls", []report{turn, tool}, at(0)},
		{"a late report of an older state", []report{turn, stop, tool}, at(20)},
	}
	for _, c := range cases {
		a := liveTestClaude("tab-a")
		a.Status = baseds.AgentStatusData{}
		roster := liveTestScript(t)
		for _, r := range c.reports {
			d := baseds.AgentStatusData{ORef: liveTestORef("tab-a"), State: r.state, Hook: r.hook, Agent: "claude", Ts: at(r.min)}
			NoteStatus(wps.WaveEvent{Event: wps.Event_AgentStatus, Data: d})
			if d.Ts > a.Status.Ts {
				a.Status = d
			}
		}
		roster.set(a)
		if got := liveTestList(t)[0].Since; got != c.want {
			t.Errorf("%s: since is minute %d, want %d", c.name, (got-at(0))/minute, (c.want-at(0))/minute)
		}
	}
}
