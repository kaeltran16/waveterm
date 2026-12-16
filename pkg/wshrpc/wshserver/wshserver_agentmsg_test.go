// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/brainstormcheck"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	agentsBlockA = "a0000000-0000-4000-8000-000000000001"
	agentsBlockB = "b0000000-0000-4000-8000-000000000002"
	agentsBlockC = "c0000000-0000-4000-8000-000000000003"
	agentsTabA   = "aaaa1111-tab"
	agentsTabB   = "bbbb2222-tab"
	agentsTabC   = "bbbb3333-tab"
)

type agentsDelivery struct{ blockId, text string }

// agentFacts is a live agent tab as the loader would report it.
func agentFacts(tabId, name, blockId, harness, state string) agentTabFacts {
	return agentTabFacts{
		Tab:          &waveobj.Tab{OID: tabId, Name: name, BlockIds: []string{blockId}},
		BlockId:      blockId,
		ShellRunning: true,
		ProjectPath:  "/work/" + name,
		Status:       baseds.AgentStatusData{Agent: harness, State: state, Cwd: "/work/" + name},
	}
}

// scriptAgents scripts the roster, with each roster block stored and as live as its facts say, and returns
// what the delivery seam was handed.
func scriptAgents(t *testing.T, facts *agentRosterFacts) *[]agentsDelivery {
	t.Helper()
	oldLoad, oldTab, oldDeliver, oldMeta, oldTabBlock, oldPrompt := loadAgentRosterFacts, loadAgentTabFacts, deliverAgentMessage, blockTranscriptMeta, tabAgentBlock, readPromptBlock
	sent := &[]agentsDelivery{}
	loadAgentRosterFacts = func(context.Context) (*agentRosterFacts, error) { return facts, nil }
	loadAgentTabFacts = func(_ context.Context, tabId string) (*agentTabFacts, error) {
		for _, tf := range facts.Tabs {
			if tf.Tab.OID == tabId {
				return &tf, nil
			}
		}
		return nil, nil
	}
	deliverAgentMessage = func(blockId, text string) { *sent = append(*sent, agentsDelivery{blockId, text}) }
	blockTranscriptMeta = func(context.Context, string) (string, error) { return "", nil }
	tabAgentBlock = func(_ context.Context, tabId string) string {
		for _, tf := range facts.Tabs {
			if tf.Tab.OID == tabId {
				return tf.BlockId
			}
		}
		return ""
	}
	readPromptBlock = func(_ context.Context, blockId string) (promptBlock, error) {
		for _, tf := range facts.Tabs {
			if tf.BlockId == blockId {
				pb := promptBlock{Stored: true, ShellRunning: tf.ShellRunning, HasStream: tf.HasStream}
				if tf.ParentTab != "" {
					pb.WorkerTab = tf.Tab.OID
				}
				if tf.Tab.Meta.GetString(waveobj.MetaKey_SessionConductor, "") != "" {
					pb.ConductorTab = tf.Tab.OID
				}
				return pb, nil
			}
		}
		return promptBlock{}, nil
	}
	t.Cleanup(func() {
		loadAgentRosterFacts, loadAgentTabFacts, deliverAgentMessage, blockTranscriptMeta, tabAgentBlock, readPromptBlock = oldLoad, oldTab, oldDeliver, oldMeta, oldTabBlock, oldPrompt
		for _, b := range []string{agentsBlockA, agentsBlockB, agentsBlockC} {
			agentmsg.TurnEnded(b)
		}
	})
	return sent
}

// workerCalls is what the worker seams were handed: each resume as a tab id and its prompt, and each block whose
// notice was set owed.
type workerCalls struct {
	resumed  []agentsDelivery
	owed     []string
	answered []agentsDelivery // each answer recorded on an initiative, as a tab id and the sent text
}

// scriptWorkers records resumes and owed notices in place of a process and the store; a resume fails with resumeErr.
func scriptWorkers(t *testing.T, resumeErr error) *workerCalls {
	t.Helper()
	oldResume, oldOwed, oldAnswered := resumeWorker, setNoticeOwed, noteWorkerAnswered
	calls := &workerCalls{}
	noteWorkerAnswered = func(_ context.Context, tabId, text string) {
		calls.answered = append(calls.answered, agentsDelivery{tabId, text})
	}
	resumeWorker = func(_ context.Context, tabId, prompt string) error {
		calls.resumed = append(calls.resumed, agentsDelivery{tabId, prompt})
		return resumeErr
	}
	setNoticeOwed = func(_ context.Context, blockId string, owed bool) error {
		if owed {
			calls.owed = append(calls.owed, blockId)
		}
		return nil
	}
	t.Cleanup(func() { resumeWorker, setNoticeOwed, noteWorkerAnswered = oldResume, oldOwed, oldAnswered })
	return calls
}

// workerOfA makes design a worker review lead started, stopped unless running.
func workerOfA(running bool) *agentRosterFacts {
	facts := threeAgents()
	facts.Tabs[1].ParentTab = agentsTabA
	facts.Tabs[1].ShellRunning = running
	return facts
}

func threeAgents() *agentRosterFacts {
	return &agentRosterFacts{Tabs: []agentTabFacts{
		agentFacts(agentsTabA, "review lead", agentsBlockA, "claude", baseds.AgentState_Working),
		agentFacts(agentsTabB, "design", agentsBlockB, "claude", baseds.AgentState_Idle),
		agentFacts(agentsTabC, "scout", agentsBlockC, "pi", baseds.AgentState_Idle),
	}}
}

func blockORef(blockId string) string {
	return waveobj.MakeORef(waveobj.OType_Block, blockId).String()
}

func TestAgentsRosterRows(t *testing.T) {
	owned := agentFacts(agentsTabA, "worker", agentsBlockA, "claude", baseds.AgentState_Working)
	owned.ProjectPath = `C:\elsewhere\t-1`
	owned.Status.Title = "Build the shaper"
	loose := agentFacts(agentsTabB, "scout", agentsBlockB, "pi", baseds.AgentState_Idle)
	loose.ProjectPath = `C:\src\widgets\`
	codex := agentFacts("cccc-tab", "codex", agentsBlockC, "codex", baseds.AgentState_Idle)
	exited := agentFacts("dddd-tab", "exited", "d0000000-0000-4000-8000-000000000004", "claude", baseds.AgentState_Idle)
	exited.ShellRunning = false
	// a worker's process reported its end as it stopped, and a message resumes it
	stopped := agentFacts("eeee-tab", "helper", "e0000000-0000-4000-8000-000000000005", "claude", baseds.AgentState_Idle)
	stopped.ShellRunning, stopped.Status.Ended, stopped.ParentTab = false, true, agentsTabA
	scriptAgents(t, &agentRosterFacts{
		Tabs: []agentTabFacts{loose, codex, exited, owned, stopped},
		Runs: []*waveobj.Run{
			{OID: "run-other", ProjectPath: `C:\elsewhere`, Phases: []waveobj.RunPhase{{WorkerOrefs: []string{"tab:someone-else"}}}},
			{OID: "run-1", ProjectPath: `C:\proj\arc`, Phases: []waveobj.RunPhase{{WorkerOrefs: []string{"tab:" + agentsTabA}}}},
		},
		Channels: []*waveobj.Channel{{OID: "ch-1", Name: "Arc", ProjectPath: "C:/proj/arc"}},
	})
	rtn, err := (&WshServer{}).AgentsListCommand(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	want := []wshrpc.AgentInfo{
		{TabId: agentsTabA, Name: "worker", ProjectPath: `C:\proj\arc`, Project: "Arc", RunId: "run-1", Harness: "claude", State: wshrpc.AgentsState_Working, Cwd: "/work/worker", Title: "Build the shaper"},
		{TabId: agentsTabB, Name: "scout", ProjectPath: `C:\src\widgets\`, Project: "widgets", Harness: "pi", State: wshrpc.AgentsState_Idle, Cwd: "/work/scout"},
		{TabId: "eeee-tab", Name: "helper", ProjectPath: "/work/helper", Project: "helper", Harness: "claude", State: wshrpc.AgentsState_Stopped, Cwd: "/work/helper"},
	}
	if len(rtn.Agents) != len(want) {
		t.Fatalf("rows = %+v, want %+v", rtn.Agents, want)
	}
	for i := range want {
		if rtn.Agents[i] != want[i] {
			t.Errorf("row %d = %+v, want %+v", i, rtn.Agents[i], want[i])
		}
	}
}

func TestAgentsRosterStates(t *testing.T) {
	cases := []struct {
		status  string
		openAsk bool
		want    string
	}{
		{baseds.AgentState_Idle, false, wshrpc.AgentsState_Idle},
		// a permission prompt or another dialog: a typed message would land in it
		{baseds.AgentState_Waiting, false, wshrpc.AgentsState_Asking},
		{baseds.AgentState_Working, false, wshrpc.AgentsState_Working},
		{baseds.AgentState_Asking, false, wshrpc.AgentsState_Asking},
		// a Notification mid-question reports waiting, so the open ask alone has to say asking
		{baseds.AgentState_Waiting, true, wshrpc.AgentsState_Asking},
		{baseds.AgentState_Working, true, wshrpc.AgentsState_Asking},
	}
	for _, c := range cases {
		tf := agentFacts(agentsTabA, "a", agentsBlockA, "claude", c.status)
		tf.OpenAsk = c.openAsk
		rows := buildAgentRoster(&agentRosterFacts{Tabs: []agentTabFacts{tf}})
		if len(rows) != 1 || rows[0].State != c.want {
			t.Errorf("status %q, open ask %v: rows = %+v, want state %q", c.status, c.openAsk, rows, c.want)
		}
	}
}

// an agent that exited back to its shell reported ended, and still read as live: a send was typed into the shell
func TestAgentsRosterDropsAnEndedSession(t *testing.T) {
	facts := threeAgents()
	facts.Tabs[1].Status.Ended = true
	facts.Tabs[2].Status.Ended = true
	sent := scriptAgents(t, facts)
	rtn, err := (&WshServer{}).AgentsListCommand(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(rtn.Agents) != 1 || rtn.Agents[0].TabId != agentsTabA {
		t.Fatalf("rows = %+v, want only the session still running", rtn.Agents)
	}
	_, err = (&WshServer{}).AgentsSendCommand(context.Background(), wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: "hi", FromORef: blockORef(agentsBlockA)})
	if err == nil || !strings.Contains(err.Error(), "not a live agent session") {
		t.Fatalf("send to an ended session: err = %v", err)
	}
	if len(*sent) != 0 {
		t.Errorf("a send to an ended session delivered %+v", *sent)
	}
}

// why a tab reads as it does was log archaeology: the facts sat on the server with no way to ask for them
func TestAgentsExplain(t *testing.T) {
	facts := threeAgents()
	facts.Tabs[0].Status.Hook = baseds.AgentHook_PreToolUse
	facts.Tabs[0].Status.Ts = 1234
	facts.Tabs[0].HasStream = true
	facts.Tabs[0].OpenAsk = true
	facts.Tabs[1].Status.Ended = true
	facts.Tabs[2].ShellRunning = false
	silent := agentFacts("dddd-tab", "fresh", "d0000000-0000-4000-8000-000000000004", "", "")
	codex := agentFacts("eeee-tab", "codex", "e0000000-0000-4000-8000-000000000005", "codex", baseds.AgentState_Idle)
	facts.Tabs = append(facts.Tabs, silent, codex)
	scriptAgents(t, facts)
	ws := &WshServer{}

	live, err := ws.AgentsExplainCommand(context.Background(), wshrpc.CommandAgentsExplainData{Tab: "aaaa"})
	if err != nil {
		t.Fatal(err)
	}
	if !live.Live || live.NotLive != "" || live.State != wshrpc.AgentsState_Asking || live.TabId != agentsTabA || live.BlockId != agentsBlockA ||
		!live.ShellRunning || !live.HasStream || !live.OpenAsk || live.Status.Hook != baseds.AgentHook_PreToolUse || live.Status.Ts != 1234 {
		t.Errorf("live tab = %+v", live)
	}
	cases := []struct{ tab, want string }{
		{agentsTabB, "reported its end"},
		{agentsTabC, "no running shell"},
		{"dddd", "no claude or pi status"},
		{"eeee", "codex"},
	}
	for _, c := range cases {
		r, err := ws.AgentsExplainCommand(context.Background(), wshrpc.CommandAgentsExplainData{Tab: c.tab})
		if err != nil {
			t.Fatalf("%s: %v", c.tab, err)
		}
		if r.Live || r.State != "" || !strings.Contains(r.NotLive, c.want) {
			t.Errorf("%s: live = %v, state = %q, not live = %q; want it not live because %q", c.tab, r.Live, r.State, r.NotLive, c.want)
		}
	}
	for tab, want := range map[string]string{"zzzz": "no tab", "bbbb": "matches several", " ": "required"} {
		if _, err := ws.AgentsExplainCommand(context.Background(), wshrpc.CommandAgentsExplainData{Tab: tab}); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("tab %q: err = %v, want one containing %q", tab, err, want)
		}
	}
}

func TestAgentsResolve(t *testing.T) {
	facts := threeAgents()
	// an id that is also the prefix of another's: the exact one wins
	facts.Tabs = append(facts.Tabs, agentFacts(agentsTabA+"-2", "longer", "e0000000-0000-4000-8000-000000000005", "claude", baseds.AgentState_Idle))
	rows := buildAgentRoster(facts)

	for tab, want := range map[string]string{agentsTabA: agentsTabA, "bbbb2": agentsTabB, " bbbb3 ": agentsTabC} {
		row, err := resolveAgentTab(rows, tab)
		if err != nil || row.TabId != want {
			t.Errorf("resolve %q = %+v, %v; want %s", tab, row, err, want)
		}
	}

	_, err := resolveAgentTab(rows, "zzzz")
	if err == nil || !strings.Contains(err.Error(), "not a live agent session") || !strings.Contains(err.Error(), "wsh agents list") {
		t.Errorf("unknown tab: err = %v", err)
	}

	_, err = resolveAgentTab(rows, "bbbb")
	if err == nil {
		t.Fatal("ambiguous prefix resolved")
	}
	for _, part := range []string{agentsTabB, "design", agentsTabC, "scout"} {
		if !strings.Contains(err.Error(), part) {
			t.Errorf("ambiguous prefix: err %q does not name %q", err, part)
		}
	}
	if strings.Contains(err.Error(), agentsTabA) {
		t.Errorf("ambiguous prefix: err %q names a tab that does not match", err)
	}
}

func TestAgentsSendRefusals(t *testing.T) {
	asking := threeAgents()
	asking.Tabs[1].OpenAsk = true
	permission := threeAgents()
	permission.Tabs[1].Status.State = baseds.AgentState_Waiting
	permission.Tabs[1].Status.NotificationType = "permission_prompt"
	// a builder answer rewrote a confirmed part, which waits for keep or restore
	unsettled := brainstormAgents(t, `{"working":null,"question":null,"run":null,"check":{"yours":[{"a":"yes"}]},"parts":[{"id":"p1","state":"guess","was":"old"}]}`)
	cases := []struct {
		name    string
		facts   *agentRosterFacts
		data    wshrpc.CommandAgentsSendData
		arrange func()
		want    string
	}{
		{name: "unknown target", data: wshrpc.CommandAgentsSendData{Tab: "zzzz", Text: "hi", FromORef: blockORef(agentsBlockA)}, want: "not a live agent session"},
		{name: "ambiguous target", data: wshrpc.CommandAgentsSendData{Tab: "bbbb", Text: "hi", FromORef: blockORef(agentsBlockA)}, want: "matches several"},
		{name: "sender is not a block", data: wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: "hi", FromORef: "tab:" + agentsBlockA}, want: "is not a block"},
		{name: "sender block in no tab", data: wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: "hi", FromORef: blockORef("f0000000-0000-4000-8000-00000000000f")}, want: "is in no tab"},
		{name: "own tab", data: wshrpc.CommandAgentsSendData{Tab: agentsTabA, Text: "hi", FromORef: blockORef(agentsBlockA)}, want: "your own session"},
		{name: "send back in the same turn", data: wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: "hi", FromORef: blockORef(agentsBlockA)},
			arrange: func() { agentmsg.NoteSent(agentsBlockB, agentsBlockA) }, want: "wsh agents read"},
		{name: "empty text", data: wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: " \n\t", FromORef: blockORef(agentsBlockA)}, want: "message is empty"},
		{name: "asking with no stream", facts: asking, data: wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: "hi", FromORef: blockORef(agentsBlockA)}, want: "question open"},
		{name: "permission prompt with no stream", facts: permission, data: wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: "hi", FromORef: blockORef(agentsBlockA)}, want: "permission prompt open"},
		{name: "approving an unsettled design", facts: unsettled, data: wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: brainstormcheck.LineApproved, FromORef: blockORef(agentsBlockA)}, want: "EC-NOT-SETTLED"},
	}
	seen := map[string]string{}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			facts := c.facts
			if facts == nil {
				facts = threeAgents()
			}
			sent := scriptAgents(t, facts)
			if c.arrange != nil {
				c.arrange()
			}
			_, err := (&WshServer{}).AgentsSendCommand(context.Background(), c.data)
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("err = %v, want one containing %q", err, c.want)
			}
			if len(*sent) != 0 {
				t.Errorf("a refused send delivered %+v", *sent)
			}
			if other, dup := seen[err.Error()]; dup {
				t.Errorf("same error as %q: %v", other, err)
			}
			seen[err.Error()] = c.name
		})
	}
}

// brainstormAgents is threeAgents with the design agent's brainstorm attached, its file holding content.
func brainstormAgents(t *testing.T, content string) *agentRosterFacts {
	t.Helper()
	file := filepath.Join(t.TempDir(), "brainstorm.json")
	if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	facts := threeAgents()
	facts.Tabs[1].Tab.Meta = waveobj.MetaMapType{waveobj.MetaKey_SessionBrainstorm: file}
	return facts
}

func TestAgentsSendApprovesASettledDesign(t *testing.T) {
	sent := scriptAgents(t, brainstormAgents(t, `{"working":null,"question":null,"run":null,"check":{"yours":[{"a":"yes"}]},"parts":[{"id":"p1","state":"yours"}]}`))
	if _, err := (&WshServer{}).AgentsSendCommand(context.Background(), wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: brainstormcheck.LineApproved, FromORef: blockORef(agentsBlockA)}); err != nil {
		t.Fatal(err)
	}
	if len(*sent) != 1 {
		t.Fatalf("delivered %+v, want the approval", *sent)
	}
}

func TestAgentPromptDeliversTheTextBare(t *testing.T) {
	sent := scriptAgents(t, threeAgents())
	ws := &WshServer{}
	if err := ws.AgentPromptCommand(context.Background(), wshrpc.CommandAgentPromptData{BlockId: agentsBlockB, Text: "  look at x.png\r\n"}); err != nil {
		t.Fatal(err)
	}
	want := []agentsDelivery{{agentsBlockB, "look at x.png"}}
	if len(*sent) != 1 || (*sent)[0] != want[0] {
		t.Fatalf("delivered %+v, want %+v", *sent, want)
	}
	for _, data := range []wshrpc.CommandAgentPromptData{{BlockId: agentsBlockB, Text: " \n"}, {Text: "hi"}} {
		if err := ws.AgentPromptCommand(context.Background(), data); err == nil {
			t.Errorf("%+v: want a refusal", data)
		}
	}
	if len(*sent) != 1 {
		t.Errorf("a refused prompt delivered %+v", (*sent)[1:])
	}
}

// a prompt typed into the box is typed into the session; any other keeps the plain delivery
func TestAgentPromptFromThePersonIsTyped(t *testing.T) {
	sent := scriptAgents(t, threeAgents())
	oldType := typeAgentMessage
	typed := &[]agentsDelivery{}
	typeAgentMessage = func(blockId, text string) { *typed = append(*typed, agentsDelivery{blockId, text}) }
	t.Cleanup(func() { typeAgentMessage = oldType })
	ws := &WshServer{}
	if err := ws.AgentPromptCommand(context.Background(), wshrpc.CommandAgentPromptData{BlockId: agentsBlockA, Text: " and the tests\n", Person: true}); err != nil {
		t.Fatal(err)
	}
	if want := (agentsDelivery{agentsBlockA, "and the tests"}); len(*typed) != 1 || (*typed)[0] != want || len(*sent) != 0 {
		t.Fatalf("typed %+v and delivered %+v, want only %+v typed", *typed, *sent, want)
	}
	if err := ws.AgentPromptCommand(context.Background(), wshrpc.CommandAgentPromptData{BlockId: agentsBlockA, Text: "go on"}); err != nil {
		t.Fatal(err)
	}
	if want := (agentsDelivery{agentsBlockA, "go on"}); len(*typed) != 1 || len(*sent) != 1 || (*sent)[0] != want {
		t.Fatalf("a prompt not from the person: typed %+v, delivered %+v, want only %+v delivered", *typed, *sent, want)
	}
}

// a line the session's own mod was refused (after the person's Stop) is typed, never routed again: a conductor's mod
// offered it back would be refused the same way
func TestAgentPromptDroppedByTheModIsTyped(t *testing.T) {
	facts := threeAgents()
	facts.Tabs[1].Tab.Meta = waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:eff-1"}
	facts.Tabs[2].ShellRunning, facts.Tabs[2].HasStream = false, true
	sent := scriptAgents(t, facts)
	oldType, oldConductor := typeAgentMessage, messageConductor
	t.Cleanup(func() { typeAgentMessage, messageConductor = oldType, oldConductor })
	var typed []agentsDelivery
	typeAgentMessage = func(blockId, text string) { typed = append(typed, agentsDelivery{blockId, text}) }
	messageConductor = func(context.Context, string, string, bool) (bool, error) {
		t.Error("a dropped line was offered to the conductor")
		return false, nil
	}
	ws := &WshServer{}
	if err := ws.AgentPromptCommand(context.Background(), wshrpc.CommandAgentPromptData{BlockId: agentsBlockB, Text: " Bench grade only\n", Dropped: true}); err != nil {
		t.Fatal(err)
	}
	err := ws.AgentPromptCommand(context.Background(), wshrpc.CommandAgentPromptData{BlockId: agentsBlockC, Text: "go on", Dropped: true})
	if err == nil || !strings.Contains(err.Error(), "no live terminal") {
		t.Errorf("stream-only block: err = %v, want a no live terminal refusal", err)
	}
	if want := []agentsDelivery{{agentsBlockB, "Bench grade only"}}; !slices.Equal(typed, want) || len(*sent) != 0 {
		t.Fatalf("typed %+v and delivered %+v, want only %+v typed", typed, *sent, want)
	}
}

// text typed at Claude's folder-trust prompt answers it and Claude exits (W3-1), and text typed before its prompt is up
// can be lost (W1-66): a starting claude holds the message until it is up, one at the trust prompt refuses it
func TestAgentPromptWaitsForClaudesStart(t *testing.T) {
	oldHold, oldPoll, oldType, oldPrompt := claudeStartHold, claudeStartPoll, typeAgentMessage, readPromptBlock
	t.Cleanup(func() {
		claudeStartHold, claudeStartPoll, typeAgentMessage, readPromptBlock = oldHold, oldPoll, oldType, oldPrompt
	})
	claudeStartHold, claudeStartPoll = 50*time.Millisecond, time.Millisecond
	for _, tc := range []struct {
		name    string
		starts  []string // what each read of the block finds; the last one repeats
		typed   bool
		wantErr string
	}{
		{"up", []string{jarvis.ClaudeStart_Up}, true, ""},
		{"held until its prompt is up", []string{jarvis.ClaudeStart_Starting, jarvis.ClaudeStart_Starting, jarvis.ClaudeStart_Up}, true, ""},
		{"typed once the hold ends, as a claude idle at a prompt reports nothing", []string{jarvis.ClaudeStart_Starting}, true, ""},
		{"refused at the trust prompt", []string{jarvis.ClaudeStart_Trust}, false, "trust this folder (C:/x)"},
		{"refused when the trust prompt comes up while held", []string{jarvis.ClaudeStart_Starting, jarvis.ClaudeStart_Trust}, false, "nothing was sent"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			reads := 0
			readPromptBlock = func(context.Context, string) (promptBlock, error) {
				start := tc.starts[min(reads, len(tc.starts)-1)]
				reads++
				return promptBlock{Stored: true, ShellRunning: true, Start: start, TrustDir: "C:/x"}, nil
			}
			var typed []string
			typeAgentMessage = func(_, text string) { typed = append(typed, text) }
			err := (&WshServer{}).AgentPromptCommand(context.Background(), wshrpc.CommandAgentPromptData{BlockId: agentsBlockA, Text: "go on", Person: true})
			if tc.wantErr == "" && err != nil || tc.wantErr != "" && (err == nil || !strings.Contains(err.Error(), tc.wantErr)) {
				t.Fatalf("err = %v, want %q", err, tc.wantErr)
			}
			if (len(typed) == 1) != tc.typed {
				t.Fatalf("typed %q, want typed: %v", typed, tc.typed)
			}
		})
	}
}

func TestAgentPromptRefusesABlockNoTerminalCanTake(t *testing.T) {
	const missing = "d0000000-0000-4000-8000-000000000004"
	facts := threeAgents()
	facts.Tabs[1].ShellRunning = false // design: stored, no controller, no stream
	facts.Tabs[2].ShellRunning, facts.Tabs[2].HasStream = false, true
	sent := scriptAgents(t, facts)
	ws := &WshServer{}
	for _, tc := range []struct {
		blockId, want string
	}{
		{missing, "no longer exists"},
		{agentsBlockB, "no live terminal"},
	} {
		err := ws.AgentPromptCommand(context.Background(), wshrpc.CommandAgentPromptData{BlockId: tc.blockId, Text: "go on"})
		if err == nil || !strings.Contains(err.Error(), tc.blockId) || !strings.Contains(err.Error(), tc.want) || !strings.Contains(err.Error(), "nothing was sent") {
			t.Errorf("block %s: err = %v, want a %q refusal naming it and saying nothing was sent", tc.blockId, err, tc.want)
		}
	}
	if len(*sent) != 0 {
		t.Fatalf("a refused prompt delivered %+v", *sent)
	}
	for _, blockId := range []string{agentsBlockA, agentsBlockC} { // running controller; stream only
		if err := ws.AgentPromptCommand(context.Background(), wshrpc.CommandAgentPromptData{BlockId: blockId, Text: "go on"}); err != nil {
			t.Errorf("block %s: %v", blockId, err)
		}
	}
	want := []agentsDelivery{{agentsBlockA, "go on"}, {agentsBlockC, "go on"}}
	if len(*sent) != 2 || (*sent)[0] != want[0] || (*sent)[1] != want[1] {
		t.Errorf("delivered %+v, want %+v", *sent, want)
	}
}

func TestLoadPromptBlockReadsTheStore(t *testing.T) {
	ctx := context.Background()
	stored := insertCwdBlock(t, t.TempDir())
	if pb, err := loadPromptBlock(ctx, stored); err != nil || pb != (promptBlock{Stored: true}) {
		t.Errorf("stored block with no controller: %+v, %v; want stored and not live", pb, err)
	}
	if pb, err := loadPromptBlock(ctx, "d0000000-0000-4000-8000-000000000005"); err != nil || pb.Stored {
		t.Errorf("missing block: %+v, %v; want not stored", pb, err)
	}
	tabId, blockId := uuid.NewString(), uuid.NewString()
	tab := &waveobj.Tab{OID: tabId, BlockIds: []string{blockId}, Meta: waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:eff-1"}}
	if err := wstore.DBInsert(ctx, tab); err != nil {
		t.Fatal(err)
	}
	if err := wstore.DBInsert(ctx, &waveobj.Block{OID: blockId, ParentORef: "tab:" + tabId}); err != nil {
		t.Fatal(err)
	}
	if pb, err := loadPromptBlock(ctx, blockId); err != nil || pb != (promptBlock{Stored: true, ConductorTab: tabId}) {
		t.Errorf("conductor's block: %+v, %v; want its tab %s named", pb, err, tabId)
	}
}

func TestAgentsSendDeliversAndLocksSendBack(t *testing.T) {
	sent := scriptAgents(t, threeAgents())
	ws := &WshServer{}
	ctx := context.Background()
	before := time.Now().UnixMilli()

	rtn, err := ws.AgentsSendCommand(ctx, wshrpc.CommandAgentsSendData{Tab: "bbbb2", Text: "  /clear the stale cache  ", FromORef: blockORef(agentsBlockA)})
	if err != nil {
		t.Fatal(err)
	}
	if rtn.TabId != agentsTabB || rtn.SentTs < before {
		t.Errorf("reply = %+v", rtn)
	}
	if len(*sent) != 1 || (*sent)[0].blockId != agentsBlockB {
		t.Fatalf("deliveries = %+v, want one to block %s", *sent, agentsBlockB)
	}
	text := (*sent)[0].text
	if !agentmsg.IsAgentMessage(text) || strings.HasPrefix(text, "/") {
		t.Errorf("delivered text is not an enveloped agent message: %q", text)
	}
	for _, part := range []string{"review lead", agentsTabA, "/clear the stale cache"} {
		if !strings.Contains(text, part) {
			t.Errorf("delivered text %q lacks %q", text, part)
		}
	}

	back := wshrpc.CommandAgentsSendData{Tab: agentsTabA, Text: "thanks", FromORef: blockORef(agentsBlockB)}
	if _, err := ws.AgentsSendCommand(ctx, back); err == nil || !strings.Contains(err.Error(), "wsh agents read") {
		t.Fatalf("send back in the same turn: err = %v", err)
	}
	// a third agent is not locked out of either
	if _, err := ws.AgentsSendCommand(ctx, wshrpc.CommandAgentsSendData{Tab: agentsTabA, Text: "fyi", FromORef: blockORef(agentsBlockC)}); err != nil {
		t.Errorf("send from an uninvolved agent: %v", err)
	}
	if len(*sent) != 2 {
		t.Fatalf("deliveries = %d, want 2", len(*sent))
	}

	// a working report does not end the turn; the idle one does
	for _, state := range []string{baseds.AgentState_Working, baseds.AgentState_Idle} {
		oref := blockORef(agentsBlockB)
		publishEvent(ctx, wps.WaveEvent{
			Event:  wps.Event_AgentStatus,
			Scopes: []string{oref},
			Data:   baseds.AgentStatusData{ORef: oref, State: state, Agent: "claude", Ts: time.Now().UnixMilli()},
		})
		_, err := ws.AgentsSendCommand(ctx, back)
		if state == baseds.AgentState_Working && err == nil {
			t.Fatal("send back accepted while the turn is still running")
		}
		if state == baseds.AgentState_Idle && err != nil {
			t.Fatalf("send back after the turn ended: %v", err)
		}
	}
	if len(*sent) != 3 || (*sent)[2].blockId != agentsBlockA {
		t.Errorf("deliveries = %+v, want a third to block %s", *sent, agentsBlockA)
	}
}

func TestAgentsSendMidTurn(t *testing.T) {
	cases := []struct {
		name    string
		state   string
		openAsk bool
		midTurn bool
	}{
		{"idle", baseds.AgentState_Idle, false, false},
		{"working", baseds.AgentState_Working, false, true},
		// over the stream the message joins the turn and leaves the question's dialog alone
		{"asking with a stream", baseds.AgentState_Asking, true, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			facts := threeAgents()
			facts.Tabs[1].Status.State = c.state
			facts.Tabs[1].OpenAsk = c.openAsk
			facts.Tabs[1].HasStream = true
			sent := scriptAgents(t, facts)
			rtn, err := (&WshServer{}).AgentsSendCommand(context.Background(), wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: "hi", FromORef: blockORef(agentsBlockA)})
			if err != nil {
				t.Fatal(err)
			}
			if rtn.MidTurn != c.midTurn || len(*sent) != 1 {
				t.Errorf("midturn = %v, deliveries = %d; want %v and 1", rtn.MidTurn, len(*sent), c.midTurn)
			}
		})
	}
}

func TestAgentsRead(t *testing.T) {
	tpath := filepath.Join(t.TempDir(), "session.jsonl")
	lines := []string{
		`{"type":"user","timestamp":"2026-10-06T09:59:00.000Z","message":{"content":"do it"}}`,
		`{"type":"assistant","timestamp":"2026-10-06T10:00:00.000Z","message":{"content":[{"type":"text","text":"first"}]}}`,
		`{"type":"assistant","timestamp":"2026-10-06T10:05:00.000Z","message":{"content":[{"type":"text","text":"all done"}]}}`,
	}
	if err := os.WriteFile(tpath, []byte(strings.Join(lines, "\n")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	facts := threeAgents()
	facts.Tabs[0].Status.TranscriptPath = tpath
	// no status path and no session id: nothing says where this one's transcript is
	facts.Tabs[1].Status.State = baseds.AgentState_Working
	scriptAgents(t, facts)
	ws := &WshServer{}

	rtn, err := ws.AgentsReadCommand(context.Background(), wshrpc.CommandAgentsReadData{Tab: "aaaa"})
	if err != nil {
		t.Fatal(err)
	}
	wantTs := time.Date(2026, 10, 6, 10, 5, 0, 0, time.UTC).UnixMilli()
	if rtn.TabId != agentsTabA || rtn.State != wshrpc.AgentsState_Working || rtn.Answer != "all done" || rtn.AnswerTs != wantTs {
		t.Errorf("read = %+v, want the last answer at %d", rtn, wantTs)
	}

	rtn, err = ws.AgentsReadCommand(context.Background(), wshrpc.CommandAgentsReadData{Tab: agentsTabB})
	if err != nil {
		t.Fatalf("read with no transcript path: %v", err)
	}
	if rtn.TabId != agentsTabB || rtn.State != wshrpc.AgentsState_Working || rtn.Answer != "" || rtn.AnswerTs != 0 {
		t.Errorf("read with no transcript path = %+v, want an empty answer with the state", rtn)
	}

	// the block's recorded path is used when the status carries none
	blockTranscriptMeta = func(_ context.Context, blockId string) (string, error) {
		if blockId != agentsBlockB {
			t.Errorf("transcript meta read for block %s", blockId)
		}
		return tpath, nil
	}
	if rtn, err = ws.AgentsReadCommand(context.Background(), wshrpc.CommandAgentsReadData{Tab: agentsTabB}); err != nil || rtn.Answer != "all done" {
		t.Errorf("read through the block's meta = %+v, %v", rtn, err)
	}

	if _, err = ws.AgentsReadCommand(context.Background(), wshrpc.CommandAgentsReadData{Tab: "bbbb"}); err == nil || !strings.Contains(err.Error(), "matches several") {
		t.Errorf("ambiguous read: err = %v", err)
	}
}

// an agent's side pane is the same agent: wsh run there is locked as the tab's agent block is
func TestAgentsSendBackLockCoversEveryBlockOfTheTab(t *testing.T) {
	const sideBlock = "a0000000-0000-4000-8000-0000000000aa"
	facts := threeAgents()
	facts.Tabs[0].Tab.BlockIds = append(facts.Tabs[0].Tab.BlockIds, sideBlock)
	sent := scriptAgents(t, facts)
	ws := &WshServer{}
	ctx := context.Background()

	if _, err := ws.AgentsSendCommand(ctx, wshrpc.CommandAgentsSendData{Tab: agentsTabA, Text: "hi", FromORef: blockORef(agentsBlockB)}); err != nil {
		t.Fatal(err)
	}
	back := wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: "thanks", FromORef: blockORef(sideBlock)}
	if _, err := ws.AgentsSendCommand(ctx, back); err == nil || !strings.Contains(err.Error(), "wsh agents read") {
		t.Fatalf("send back from the tab's second block: err = %v", err)
	}
	// and a send from the side pane locks its target against the agent block
	agentmsg.TurnEnded(agentsBlockA)
	if _, err := ws.AgentsSendCommand(ctx, wshrpc.CommandAgentsSendData{Tab: agentsTabC, Text: "hi", FromORef: blockORef(sideBlock)}); err != nil {
		t.Fatal(err)
	}
	if !agentmsg.SendBackLocked(agentsBlockC, agentsBlockA) {
		t.Error("a send from the second block did not lock its target against the tab's agent block")
	}
	if len(*sent) != 2 {
		t.Errorf("deliveries = %d, want 2", len(*sent))
	}
}

// a reporter that scopes its status to the tab ends the turn as a block-scoped one does
func TestAgentsTabScopedStatusOpensSendBack(t *testing.T) {
	// an oref only parses with a uuid in it
	const piTab = "c0000000-0000-4000-8000-0000000000cc"
	facts := threeAgents()
	facts.Tabs[2].Tab.OID = piTab
	scriptAgents(t, facts)
	ws := &WshServer{}
	ctx := context.Background()
	if _, err := ws.AgentsSendCommand(ctx, wshrpc.CommandAgentsSendData{Tab: piTab, Text: "hi", FromORef: blockORef(agentsBlockA)}); err != nil {
		t.Fatal(err)
	}
	back := wshrpc.CommandAgentsSendData{Tab: agentsTabA, Text: "thanks", FromORef: blockORef(agentsBlockC)}
	if _, err := ws.AgentsSendCommand(ctx, back); err == nil {
		t.Fatal("send back accepted while the turn is still running")
	}
	oref := waveobj.MakeORef(waveobj.OType_Tab, piTab).String()
	publishEvent(ctx, wps.WaveEvent{
		Event:  wps.Event_AgentStatus,
		Scopes: []string{oref},
		Data:   baseds.AgentStatusData{ORef: oref, State: baseds.AgentState_Idle, Agent: "pi", Ts: time.Now().UnixMilli()},
	})
	if _, err := ws.AgentsSendCommand(ctx, back); err != nil {
		t.Fatalf("send back after a tab-scoped idle: %v", err)
	}
}

func TestPublishEventDropsAnOvertakenStatus(t *testing.T) {
	ctx := context.Background()
	oref := blockORef("b0000000-0000-4000-8000-00000000057a")
	publish := func(state string, ts int64) string {
		publishEvent(ctx, wps.WaveEvent{
			Event:   wps.Event_AgentStatus,
			Scopes:  []string{oref},
			Persist: 1,
			Data:    baseds.AgentStatusData{ORef: oref, State: state, Agent: "claude", Ts: ts},
		})
		var last baseds.AgentStatusData
		for _, ev := range wps.Broker.ReadEventHistory(wps.Event_AgentStatus, oref, 1) {
			if err := utilfn.ReUnmarshal(&last, ev.Data); err != nil {
				t.Fatal(err)
			}
		}
		return last.State
	}
	now := time.Now().UnixMilli()
	if got := publish(baseds.AgentState_Idle, now); got != baseds.AgentState_Idle {
		t.Fatalf("retained = %q, want idle", got)
	}
	// a background hook that started before the turn ended and got through after it
	if got := publish(baseds.AgentState_Working, now-500); got != baseds.AgentState_Idle {
		t.Fatalf("a late working replaced the idle after it: retained = %q", got)
	}
	// the same instant is not older: two reports in one millisecond both land
	if got := publish(baseds.AgentState_Waiting, now); got != baseds.AgentState_Waiting {
		t.Fatalf("retained = %q, want waiting", got)
	}
	// far older than any hook can lag is a clock that stepped back, and status must not freeze on it
	if got := publish(baseds.AgentState_Working, now-staleStatusWindowMs-1); got != baseds.AgentState_Working {
		t.Fatalf("a report after a clock step was dropped: retained = %q", got)
	}
}

// run dca34385: a tool hook that started after the lead's Stop reported working, and the engine held the
// run-finished wake for 15 minutes, until the human's next turn ended
func TestPublishEventDropsAToolReportAfterItsTurnEnded(t *testing.T) {
	ctx := context.Background()
	const block = "b0000000-0000-4000-8000-00000000057b"
	oref := blockORef(block)
	now := time.Now().UnixMilli()
	publish := func(state, hook string, ts int64) string {
		publishEvent(ctx, wps.WaveEvent{
			Event:   wps.Event_AgentStatus,
			Scopes:  []string{oref},
			Persist: 1,
			Data:    baseds.AgentStatusData{ORef: oref, State: state, Hook: hook, Agent: "claude", Ts: ts},
		})
		// what the wake adapter reads for the lead
		return orchestrate.LatestAgentStatus(block, "").State
	}
	publish(baseds.AgentState_Idle, baseds.AgentHook_Stop, now)
	if got := publish(baseds.AgentState_Working, baseds.AgentHook_PostToolUse, now+2500); got != baseds.AgentState_Idle {
		t.Fatalf("a tool report after the turn's Stop reopened it: state = %q, want idle", got)
	}
	if got := publish(baseds.AgentState_Working, baseds.AgentHook_PreToolUse, now+2600); got != baseds.AgentState_Idle {
		t.Fatalf("a tool report after the turn's Stop reopened it: state = %q, want idle", got)
	}
	// a prompt opens the next turn, and its tools report working again
	if got := publish(baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, now+3000); got != baseds.AgentState_Working {
		t.Fatalf("state = %q after a prompt, want working", got)
	}
	// an auto-compaction mid-turn reads idle, and the turn's next tool takes it back to working
	publish(baseds.AgentState_Idle, baseds.AgentHook_SessionStart, now+4000)
	if got := publish(baseds.AgentState_Working, baseds.AgentHook_PostToolUse, now+5000); got != baseds.AgentState_Working {
		t.Fatalf("a tool after a mid-turn compaction: state = %q, want working", got)
	}
	// a permission prompt is not the turn's end: the tool runs once it is granted
	publish(baseds.AgentState_Waiting, baseds.AgentHook_Notification, now+6000)
	if got := publish(baseds.AgentState_Working, baseds.AgentHook_PostToolUse, now+7000); got != baseds.AgentState_Working {
		t.Fatalf("a tool after a permission prompt: state = %q, want working", got)
	}
	// an idle from a reporter that names no hook (the mod's turn end, a process exit) ends the turn too
	publish(baseds.AgentState_Idle, "", now+8000)
	if got := publish(baseds.AgentState_Working, baseds.AgentHook_PreToolUse, now+9000); got != baseds.AgentState_Idle {
		t.Fatalf("a tool report after an unnamed idle: state = %q, want idle", got)
	}
	// a queued prompt (or an ask answered in the terminal) opens a turn with no UserPromptSubmit
	publish(baseds.AgentState_Idle, baseds.AgentHook_Stop, now+10_000)
	if got := publish(baseds.AgentState_Working, baseds.AgentHook_PostToolUse, now+20_000); got != baseds.AgentState_Working {
		t.Fatalf("a queued prompt's tool report 10 s after the Stop: state = %q, want working", got)
	}
}

// captureBashInput scripts the pty write seam and returns what was typed, in order.
func captureBashInput(t *testing.T) *[]string {
	t.Helper()
	typed := &[]string{}
	old := typeIntoBlock
	typeIntoBlock = func(_ string, s string) error {
		*typed = append(*typed, s)
		return nil
	}
	t.Cleanup(func() { typeIntoBlock = old })
	return typed
}

func TestAgentBashTypesBangPasteAndEnterInOrder(t *testing.T) {
	scriptAgents(t, threeAgents())
	typed := captureBashInput(t)
	err := (&WshServer{}).AgentBashCommand(context.Background(), wshrpc.CommandAgentBashData{BlockId: agentsBlockB, Command: "echo hi"})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"!", "\x1b[200~echo hi\x1b[201~", "\r"}
	if !slices.Equal(*typed, want) {
		t.Fatalf("typed %q, want %q", *typed, want)
	}
}

func TestAgentBashRefusesWhatCannotRunAShell(t *testing.T) {
	const missing = "d0000000-0000-4000-8000-000000000004"
	facts := threeAgents()
	facts.Tabs[1].ShellRunning = false // design: stored, no controller
	facts.Tabs[2].ShellRunning, facts.Tabs[2].HasStream = false, true
	scriptAgents(t, facts)
	typed := captureBashInput(t)
	ws := &WshServer{}
	for _, tc := range []struct {
		name string
		data wshrpc.CommandAgentBashData
	}{
		{"blank command", wshrpc.CommandAgentBashData{BlockId: agentsBlockA, Command: " \r\n"}},
		{"no block id", wshrpc.CommandAgentBashData{Command: "ls"}},
		{"block gone", wshrpc.CommandAgentBashData{BlockId: missing, Command: "ls"}},
		{"no running shell", wshrpc.CommandAgentBashData{BlockId: agentsBlockB, Command: "ls"}},
		{"a mod stream alone", wshrpc.CommandAgentBashData{BlockId: agentsBlockC, Command: "ls"}},
	} {
		if err := ws.AgentBashCommand(context.Background(), tc.data); err == nil {
			t.Errorf("%s: want a refusal", tc.name)
		}
	}
	if len(*typed) != 0 {
		t.Fatalf("a refused command typed %q", *typed)
	}
}

func TestAgentBashReturnsTheWriteFailure(t *testing.T) {
	scriptAgents(t, threeAgents())
	old := typeIntoBlock
	t.Cleanup(func() { typeIntoBlock = old })
	typeIntoBlock = func(string, string) error { return errors.New("pty closed") }
	err := (&WshServer{}).AgentBashCommand(context.Background(), wshrpc.CommandAgentBashData{BlockId: agentsBlockB, Command: "ls"})
	if err == nil || !strings.Contains(err.Error(), "pty closed") || !strings.Contains(err.Error(), agentsBlockB) {
		t.Fatalf("err = %v, want one naming the block and the cause", err)
	}
}

// a stopped worker's status events are gone after a restart, so the roster and a read go by its tab and block
func TestAgentsStoppedWorkerReadFromItsMeta(t *testing.T) {
	ctx := context.Background()
	tpath := filepath.Join(t.TempDir(), "session.jsonl")
	answer := `{"type":"assistant","timestamp":"2026-11-20T10:00:00.000Z","message":{"content":[{"type":"text","text":"the fix is in"}]}}` + "\n"
	if err := os.WriteFile(tpath, []byte(answer), 0o644); err != nil {
		t.Fatal(err)
	}
	cwd := t.TempDir()
	tab := &waveobj.Tab{OID: uuid.NewString(), Name: "helper", Meta: waveobj.MetaMapType{agentworker.MetaParentTab: uuid.NewString(), waveobj.MetaKey_SessionAgent: "claude"}}
	block := &waveobj.Block{OID: uuid.NewString(), ParentORef: waveobj.MakeORef(waveobj.OType_Tab, tab.OID).String(),
		Meta: waveobj.MetaMapType{waveobj.MetaKey_CmdCwd: cwd, waveobj.MetaKey_AgentTranscriptPath: tpath}}
	tab.BlockIds = []string{block.OID}
	for _, obj := range []waveobj.WaveObj{block, tab} {
		if err := wstore.DBInsert(ctx, obj); err != nil {
			t.Fatal(err)
		}
	}
	ws := &WshServer{}

	list, err := ws.AgentsListCommand(ctx)
	if err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(list.Agents, func(a wshrpc.AgentInfo) bool { return a.TabId == tab.OID })
	if i < 0 {
		t.Fatalf("the stopped worker is not in the roster: %+v", list.Agents)
	}
	if got := list.Agents[i]; got.State != wshrpc.AgentsState_Stopped || got.Harness != "claude" || got.Cwd != cwd || got.ProjectPath == "" {
		t.Errorf("row = %+v, want a stopped claude worker in %s with its project", got, cwd)
	}
	read, err := ws.AgentsReadCommand(ctx, wshrpc.CommandAgentsReadData{Tab: tab.OID})
	if err != nil {
		t.Fatal(err)
	}
	if read.State != wshrpc.AgentsState_Stopped || read.Answer != "the fix is in" {
		t.Errorf("read = %+v, want the stopped worker's last answer", read)
	}
}

// the roster and a channel's run list read through the shared cache: an unchanged row is the object already held, and a
// write or a delete shows on the very next read
func TestAgentRosterReadsThroughTheSharedCache(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	base := uuid.NewString()
	older := &waveobj.Channel{OID: base + "-older", Name: "older", ProjectPath: "/" + base + "/older", CreatedTs: 10}
	newer := &waveobj.Channel{OID: base + "-newer", Name: "newer", ProjectPath: "/" + base + "/newer", CreatedTs: 20}
	block := &waveobj.Block{OID: uuid.NewString()}
	tab := &waveobj.Tab{OID: uuid.NewString(), Name: "helper", BlockIds: []string{block.OID},
		Meta: waveobj.MetaMapType{agentworker.MetaParentTab: uuid.NewString(), waveobj.MetaKey_SessionAgent: "claude"}}
	for _, obj := range []waveobj.WaveObj{older, newer, block, tab} {
		must(wstore.DBInsert(ctx, obj))
	}
	// out of createdts order, with a tie
	runIds := []string{base + "-late", base + "-tie2", base + "-tie1"}
	for i, ts := range []int64{30, 20, 20} {
		run := waveobj.Run{ID: runIds[i], Status: "executing", CreatedTs: ts}
		if i == 0 {
			run.ProjectPath = older.ProjectPath
			run.Phases = []waveobj.RunPhase{{WorkerOrefs: []string{"tab:" + tab.OID}}}
		}
		must(wstore.AppendRun(ctx, older.OID, run))
	}

	type read struct {
		runs, listed []*waveobj.Run
		chans        []*waveobj.Channel
		tab          *waveobj.Tab
		row          *wshrpc.AgentInfo
	}
	// only this test's rows: the package's tests share one store
	readAll := func() read {
		t.Helper()
		facts, err := loadAgentRosterFacts(ctx)
		must(err)
		var r read
		for _, run := range facts.Runs {
			if strings.HasPrefix(run.OID, base) {
				r.runs = append(r.runs, run)
			}
		}
		for _, ch := range facts.Channels {
			if strings.HasPrefix(ch.OID, base) {
				r.chans = append(r.chans, ch)
			}
		}
		for _, tf := range facts.Tabs {
			if tf.Tab.OID == tab.OID {
				r.tab = tf.Tab
			}
		}
		r.listed, err = wstore.GetChannelRunsShared(ctx, older.OID)
		must(err)
		list, err := ws.AgentsListCommand(ctx)
		must(err)
		if i := slices.IndexFunc(list.Agents, func(a wshrpc.AgentInfo) bool { return a.TabId == tab.OID }); i >= 0 {
			r.row = &list.Agents[i]
		}
		return r
	}
	idsOf := func(runs []*waveobj.Run) []string {
		ids := []string{}
		for _, r := range runs {
			ids = append(ids, r.OID)
		}
		return ids
	}

	first := readAll()
	if got := idsOf(first.runs); !slices.Equal(got, runIds) {
		t.Errorf("roster runs = %v, want them as inserted: %v", got, runIds)
	}
	if got, want := idsOf(first.listed), []string{runIds[1], runIds[2], runIds[0]}; !slices.Equal(got, want) {
		t.Errorf("channel runs = %v, want oldest first with a tie as inserted: %v", got, want)
	}
	if len(first.chans) != 2 || first.chans[0].OID != newer.OID || first.chans[1].OID != older.OID {
		t.Fatalf("roster channels = %+v, want the newer one first", first.chans)
	}
	if first.row == nil || first.row.Name != "helper" || first.row.RunId != runIds[0] || first.row.Project != "older" {
		t.Fatalf("row = %+v, want helper on run %s in older", first.row, runIds[0])
	}

	again := readAll()
	if !slices.Equal(again.runs, first.runs) || !slices.Equal(again.listed, first.listed) ||
		!slices.Equal(again.chans, first.chans) || again.tab != first.tab {
		t.Error("a second read with no write between decoded unchanged rows again")
	}

	must(wstore.UpdateRun(ctx, older.OID, runIds[0], func(r *waveobj.Run) error { r.Status = "done"; return nil }))
	must(wstore.DBUpdateFn(ctx, tab.OID, func(tb *waveobj.Tab) { tb.Name = "renamed" }))
	must(wstore.DBUpdateFn(ctx, older.OID, func(ch *waveobj.Channel) { ch.Name = "moved" }))
	changed := readAll()
	if changed.runs[0].Status != "done" || changed.listed[2].Status != "done" {
		t.Errorf("run status = %q in the roster, %q in the list, want done", changed.runs[0].Status, changed.listed[2].Status)
	}
	if changed.row == nil || changed.row.Name != "renamed" || changed.row.Project != "moved" {
		t.Errorf("row = %+v, want renamed in moved", changed.row)
	}

	must(wstore.DeleteChannel(ctx, older.OID))
	gone := readAll()
	if len(gone.runs) != 0 || len(gone.listed) != 0 || len(gone.chans) != 1 || gone.row == nil || gone.row.RunId != "" {
		t.Errorf("after the channel's delete: runs %v, listed %v, channels %+v, row %+v", idsOf(gone.runs), idsOf(gone.listed), gone.chans, gone.row)
	}
	must(wstore.DBDelete(ctx, waveobj.OType_Tab, tab.OID))
	if left := readAll(); left.tab != nil || left.row != nil {
		t.Errorf("a deleted tab is still in the roster: %+v", left.row)
	}
}

func TestAgentsSendToAWorker(t *testing.T) {
	cases := []struct {
		name       string
		running    bool
		from       string
		wantResume bool
		wantOwed   bool
	}{
		{name: "parent to a stopped worker", from: agentsBlockA, wantResume: true, wantOwed: true},
		{name: "another agent to a stopped worker", from: agentsBlockC, wantResume: true},
		{name: "parent to a running worker", running: true, from: agentsBlockA, wantOwed: true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			sent := scriptAgents(t, workerOfA(c.running))
			calls := scriptWorkers(t, nil)
			rtn, err := (&WshServer{}).AgentsSendCommand(context.Background(), wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: "check the tests", FromORef: blockORef(c.from)})
			if err != nil {
				t.Fatal(err)
			}
			var text string
			if c.wantResume {
				if len(calls.resumed) != 1 || calls.resumed[0].blockId != agentsTabB || len(*sent) != 0 {
					t.Fatalf("resumed %+v and delivered %+v, want one resume of %s", calls.resumed, *sent, agentsTabB)
				}
				text = calls.resumed[0].text
				if rtn.MidTurn {
					t.Error("a resume starts a turn, so the send reports midturn false")
				}
			} else {
				if len(calls.resumed) != 0 || len(*sent) != 1 || (*sent)[0].blockId != agentsBlockB {
					t.Fatalf("resumed %+v and delivered %+v, want one delivery to %s", calls.resumed, *sent, agentsBlockB)
				}
				text = (*sent)[0].text
			}
			if !agentmsg.IsAgentMessage(text) || !strings.Contains(text, "check the tests") {
				t.Errorf("message %q is not the enveloped text", text)
			}
			wantOwed := []string(nil)
			wantAnswered := []agentsDelivery(nil)
			if c.wantOwed {
				wantOwed = []string{agentsBlockB}
				wantAnswered = []agentsDelivery{{agentsTabB, "check the tests"}}
			}
			if !slices.Equal(calls.owed, wantOwed) {
				t.Errorf("owed set on %v, want %v", calls.owed, wantOwed)
			}
			if !slices.Equal(calls.answered, wantAnswered) {
				t.Errorf("answers recorded %v, want %v: only the worker's parent answers it", calls.answered, wantAnswered)
			}
		})
	}
}

func TestAgentsSendFailsWithTheResumeRefusal(t *testing.T) {
	sent := scriptAgents(t, workerOfA(false))
	calls := scriptWorkers(t, errors.New("memory is short: 1.0 GB free, the worker needs 3.5 GB"))
	_, err := (&WshServer{}).AgentsSendCommand(context.Background(), wshrpc.CommandAgentsSendData{Tab: agentsTabB, Text: "go on", FromORef: blockORef(agentsBlockA)})
	if err == nil || !strings.Contains(err.Error(), "memory is short: 1.0 GB free") {
		t.Fatalf("err = %v, want the gate's shortfall", err)
	}
	if len(calls.owed) != 0 || len(*sent) != 0 || len(calls.answered) != 0 {
		t.Errorf("a refused resume set owed %v, recorded %v and delivered %+v", calls.owed, calls.answered, *sent)
	}
	if agentmsg.SendBackLocked(agentsBlockB, agentsBlockA) {
		t.Error("a refused send locked the worker's send-back")
	}
}

// the person's text resumes the stopped worker as is, where a live session would have it typed
func TestAgentPromptResumesAStoppedWorker(t *testing.T) {
	sent := scriptAgents(t, workerOfA(false))
	calls := scriptWorkers(t, nil)
	oldType := typeAgentMessage
	typed := 0
	typeAgentMessage = func(string, string) { typed++ }
	t.Cleanup(func() { typeAgentMessage = oldType })
	ws := &WshServer{}

	if err := ws.AgentPromptCommand(context.Background(), wshrpc.CommandAgentPromptData{BlockId: agentsBlockB, Text: " and the docs\n", Person: true}); err != nil {
		t.Fatal(err)
	}
	if want := (agentsDelivery{agentsTabB, "and the docs"}); len(calls.resumed) != 1 || calls.resumed[0] != want || typed != 0 || len(*sent) != 0 {
		t.Fatalf("resumed %+v, typed %d, delivered %+v; want only %+v resumed", calls.resumed, typed, *sent, want)
	}
	if len(calls.owed) != 0 {
		t.Errorf("the person's prompt set owed on %v", calls.owed)
	}

	scriptWorkers(t, errors.New("memory is short"))
	if err := ws.AgentPromptCommand(context.Background(), wshrpc.CommandAgentPromptData{BlockId: agentsBlockB, Text: "go"}); err == nil || !strings.Contains(err.Error(), "memory is short") {
		t.Errorf("err = %v, want the resume's refusal", err)
	}
}

// a conductor takes the text itself while stopped or booting; one at its prompt has it delivered as any session
func TestAgentPromptToAConductor(t *testing.T) {
	refused := errors.New("memory is short")
	cases := []struct {
		name      string
		person    bool
		taken     bool
		err       error
		delivered []agentsDelivery
	}{
		{name: "stopped or booting", taken: true},
		{name: "the person's line, stopped or booting", person: true, taken: true},
		{name: "refused start", err: refused},
		// its process started between the read that found it stopped and the conductor's answer
		{name: "running", delivered: []agentsDelivery{{agentsBlockB, "and the docs"}}},
	}
	type offer struct {
		tabId, text string
		person      bool
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			facts := threeAgents()
			facts.Tabs[1].Tab.Meta = waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:eff-1"}
			facts.Tabs[1].ShellRunning = false
			sent := scriptAgents(t, facts)
			old := messageConductor
			t.Cleanup(func() { messageConductor = old })
			var got []offer
			messageConductor = func(_ context.Context, tabId, text string, person bool) (bool, error) {
				got = append(got, offer{tabId, text, person})
				return c.taken, c.err
			}

			err := (&WshServer{}).AgentPromptCommand(context.Background(), wshrpc.CommandAgentPromptData{BlockId: agentsBlockB, Text: " and the docs\n", Person: c.person})
			if !errors.Is(err, c.err) {
				t.Errorf("err = %v, want %v", err, c.err)
			}
			if want := []offer{{agentsTabB, "and the docs", c.person}}; !slices.Equal(got, want) {
				t.Errorf("offered the conductor %+v, want %+v", got, want)
			}
			if !slices.Equal(*sent, c.delivered) {
				t.Errorf("delivered %+v, want %+v", *sent, c.delivered)
			}
		})
	}
}

func TestAgentsCloseOnlyTheCallersOwnWorker(t *testing.T) {
	cases := []struct {
		name   string
		from   string
		tab    string
		closed bool
	}{
		{name: "its parent", from: agentsBlockA, tab: agentsTabB, closed: true},
		{name: "another agent", from: agentsBlockC, tab: agentsTabB},
		{name: "a tab that is no worker", from: agentsBlockA, tab: agentsTabC},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			scriptAgents(t, workerOfA(false))
			var closed []string
			oldClose := closeWorker
			closeWorker = func(_ context.Context, tabId string) error { closed = append(closed, tabId); return nil }
			t.Cleanup(func() { closeWorker = oldClose })
			err := (&WshServer{}).AgentsCloseCommand(context.Background(), wshrpc.CommandAgentsCloseData{Tab: c.tab, FromORef: blockORef(c.from)})
			if c.closed {
				if err != nil || !slices.Equal(closed, []string{c.tab}) {
					t.Fatalf("err = %v, closed %v, want %s closed", err, closed, c.tab)
				}
				return
			}
			if err == nil || len(closed) != 0 {
				t.Fatalf("err = %v, closed %v, want a refusal", err, closed)
			}
		})
	}
}
