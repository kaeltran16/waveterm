// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"cmp"
	"context"
	"encoding/base64"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// capturePermissionEvents subscribes to oref's agent:permission events with a fresh registry, and returns
// what was published.
func capturePermissionEvents(t *testing.T, oref string) func() []baseds.AgentPermissionData {
	t.Helper()
	agentask.GlobalPermissions = agentask.MakePermissionRegistry()
	var lock sync.Mutex
	var got []baseds.AgentPermissionData
	originalClient := wps.Broker.GetClient()
	wps.Broker.SetClient(&askResolveClient{onEvent: func(event wps.WaveEvent) {
		if data, ok := event.Data.(baseds.AgentPermissionData); ok {
			lock.Lock()
			got = append(got, data)
			lock.Unlock()
		}
	}})
	const route = "permission-test"
	wps.Broker.Subscribe(route, wps.SubscriptionRequest{Event: wps.Event_AgentPermission, Scopes: []string{oref}})
	t.Cleanup(func() {
		wps.Broker.UnsubscribeAll(route)
		wps.Broker.SetClient(originalClient)
	})
	return func() []baseds.AgentPermissionData {
		lock.Lock()
		defer lock.Unlock()
		return slices.Clone(got)
	}
}

func raisePermission(t *testing.T, oref, toolKey string) agentask.PendingPermission {
	t.Helper()
	permid, err := (&WshServer{}).AgentPermissionCommand(context.Background(), wshrpc.CommandAgentPermissionData{
		ORef:           oref,
		ToolName:       "Edit",
		ToolInput:      `{"file_path":"a.go"}`,
		ToolKey:        toolKey,
		HasSuggestions: true,
	})
	if err != nil {
		t.Fatalf("raise: %v", err)
	}
	for _, p := range agentask.GlobalPermissions.List(oref) {
		if p.PermId == permid {
			return p
		}
	}
	t.Fatalf("raised permission %s is not in the registry", permid)
	return agentask.PendingPermission{}
}

func publishPermStatus(oref, state, hook, toolKey string, ts int64) {
	publishEvent(context.Background(), wps.WaveEvent{
		Event:   wps.Event_AgentStatus,
		Scopes:  []string{oref},
		Persist: 1,
		Data:    baseds.AgentStatusData{ORef: oref, State: state, Hook: hook, Agent: "claude", ToolKey: toolKey, Ts: ts},
	})
}

func TestAgentPermissionCommandPublishes(t *testing.T) {
	oref := waveobj.MakeORef(waveobj.OType_Block, uuid.NewString()).String()
	events := capturePermissionEvents(t, oref)
	p := raisePermission(t, oref, "k1")
	got := events()
	if len(got) != 1 {
		t.Fatalf("want one raise event, got %v", got)
	}
	ev := got[0]
	if ev.Cleared || ev.ORef != oref || ev.PermId != p.PermId || ev.ToolName != "Edit" || ev.ToolInput != `{"file_path":"a.go"}` || ev.Ts != p.Ts {
		t.Fatalf("raise event = %#v, want the registry entry %#v", ev, p)
	}
	if want := agentask.PermissionChoices("Edit", true); !slices.Equal(ev.Choices, want) {
		t.Fatalf("event choices = %q, want %q", ev.Choices, want)
	}

	ws := &WshServer{}
	for _, bad := range []wshrpc.CommandAgentPermissionData{{ORef: "", ToolName: "Edit"}, {ORef: "nope", ToolName: "Edit"}, {ORef: oref}} {
		if _, err := ws.AgentPermissionCommand(context.Background(), bad); err == nil {
			t.Fatalf("raise %#v: want a validation error", bad)
		}
	}
}

func TestAnswerAgentPermissionPublishesCleared(t *testing.T) {
	oref := waveobj.MakeORef(waveobj.OType_Block, uuid.NewString()).String()
	events := capturePermissionEvents(t, oref)
	t.Cleanup(agentask.SetSendInputForTest(func(string, []byte) error { return nil }))
	p := raisePermission(t, oref, "k1")
	err := (&WshServer{}).AnswerAgentPermissionCommand(context.Background(), wshrpc.CommandAnswerAgentPermissionData{ORef: oref, PermId: p.PermId, Choice: 0})
	if err != nil {
		t.Fatalf("answer: %v", err)
	}
	got := events()
	if last := got[len(got)-1]; !last.Cleared || last.PermId != p.PermId {
		t.Fatalf("want a cleared event for %s last, got %v", p.PermId, got)
	}
}

func TestPublishEventRetiresPermission(t *testing.T) {
	oref := waveobj.MakeORef(waveobj.OType_Block, uuid.NewString()).String()
	events := capturePermissionEvents(t, oref)
	p := raisePermission(t, oref, "k1")
	publishPermStatus(oref, baseds.AgentState_Working, baseds.AgentHook_PostToolUse, "other", p.Ts+10)
	if got := agentask.GlobalPermissions.List(oref); len(got) != 1 {
		t.Fatalf("a PostToolUse for another tool retired the request: %v", got)
	}
	publishPermStatus(oref, baseds.AgentState_Idle, baseds.AgentHook_Stop, "", p.Ts+20)
	if got := agentask.GlobalPermissions.List(oref); len(got) != 0 {
		t.Fatalf("a Stop did not retire the request: %v", got)
	}
	got := events()
	if last := got[len(got)-1]; !last.Cleared || last.PermId != p.PermId {
		t.Fatalf("want a cleared event for %s last, got %v", p.PermId, got)
	}
}

// a late async PostToolUse lands after the turn's Stop, and outOfTurnStatus drops it; it still proves its
// tool ran, so its request must not stay on the band
func TestPublishEventRetiresBeforeStaleDrop(t *testing.T) {
	oref := waveobj.MakeORef(waveobj.OType_Block, uuid.NewString()).String()
	events := capturePermissionEvents(t, oref)
	publishPermStatus(oref, baseds.AgentState_Idle, baseds.AgentHook_Stop, "", time.Now().UnixMilli()-1000)
	p := raisePermission(t, oref, "k1")
	publishPermStatus(oref, baseds.AgentState_Working, baseds.AgentHook_PostToolUse, "k1", p.Ts+10)
	if !outOfTurnStatus(&wps.WaveEvent{
		Event:  wps.Event_AgentStatus,
		Scopes: []string{oref},
		Data:   baseds.AgentStatusData{ORef: oref, State: baseds.AgentState_Working, Hook: baseds.AgentHook_PostToolUse, Ts: p.Ts + 10},
	}) {
		t.Fatal("precondition: the PostToolUse after the Stop should be out of turn")
	}
	if got := agentask.GlobalPermissions.List(oref); len(got) != 0 {
		t.Fatalf("a dropped PostToolUse with the matching key did not retire the request: %v", got)
	}
	got := events()
	if last := got[len(got)-1]; !last.Cleared || last.PermId != p.PermId {
		t.Fatalf("want a cleared event for %s last, got %v", p.PermId, got)
	}
}

func TestAgentPermissionListReturnsOpenRequests(t *testing.T) {
	agentask.GlobalPermissions = agentask.MakePermissionRegistry()
	orefA := "block:" + uuid.New().String()
	orefB := "block:" + uuid.New().String()
	answered := raisePermission(t, orefA, "key-answered")
	openA := raisePermission(t, orefA, "key-open-a")
	openB := raisePermission(t, orefB, "key-open-b")
	agentask.GlobalPermissions.RetireKey(orefA, "key-answered", answered.Ts)

	list, err := (&WshServer{}).AgentPermissionListCommand(context.Background())
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	got := map[string]baseds.AgentPermissionData{}
	for _, p := range list {
		got[p.PermId] = p
	}
	if len(got) != 2 {
		t.Fatalf("listed %v, want only the two open requests", list)
	}
	for oref, want := range map[string]agentask.PendingPermission{orefA: openA, orefB: openB} {
		p, ok := got[want.PermId]
		if !ok || p.ORef != oref || p.ToolName != "Edit" || p.ToolInput != want.ToolInput || !slices.Equal(p.Choices, want.Choices) || p.Ts != want.Ts || p.Cleared {
			t.Errorf("listed %+v for %s, want %+v", p, oref, want)
		}
	}
}

func TestAgentPermissionListEmptyIsNotNil(t *testing.T) {
	agentask.GlobalPermissions = agentask.MakePermissionRegistry()
	list, err := (&WshServer{}).AgentPermissionListCommand(context.Background())
	if err != nil || list == nil || len(list) != 0 {
		t.Fatalf("list = %v, %v; want an empty, non-nil list", list, err)
	}
}

// a session that exits, or a request rejected in the terminal (no Post hook, no Stop), must not leave its card
// live: the next idle retires it once the transcript shows no tool call still waiting on its dialog
func TestPublishEventRetiresPermissionOnEndOrSettledIdle(t *testing.T) {
	const (
		recEditUse      = `{"type":"assistant","message":{"content":[{"type":"tool_use","id":"e1","name":"Edit"}]}}`
		recEditRejected = `{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"e1","is_error":true}]}}`
	)
	settled := writeTranscript(t, recEditUse, recEditRejected)
	open := writeTranscript(t, recEditUse)
	cases := []struct {
		name       string
		status     baseds.AgentStatusData
		afterMs    int64
		wantRetire bool
	}{
		{"session end", baseds.AgentStatusData{State: baseds.AgentState_Idle, Hook: "SessionEnd", Ended: true}, 10, true},
		{"session end before the request", baseds.AgentStatusData{State: baseds.AgentState_Idle, Hook: "SessionEnd", Ended: true}, -10, false},
		{"idle after a terminal rejection", baseds.AgentStatusData{State: baseds.AgentState_Idle, Hook: baseds.AgentHook_Notification, NotificationType: "idle_prompt", TranscriptPath: settled}, 60_000, true},
		{"idle while the dialog is open", baseds.AgentStatusData{State: baseds.AgentState_Idle, Hook: baseds.AgentHook_Notification, NotificationType: "idle_prompt", TranscriptPath: open}, 60_000, false},
		{"idle with no transcript", baseds.AgentStatusData{State: baseds.AgentState_Idle, Hook: baseds.AgentHook_Notification, NotificationType: "idle_prompt"}, 60_000, false},
		{"idle with an unreadable transcript", baseds.AgentStatusData{State: baseds.AgentState_Idle, Hook: baseds.AgentHook_Notification, NotificationType: "idle_prompt", TranscriptPath: settled + ".missing"}, 60_000, false},
		{"working after a terminal rejection", baseds.AgentStatusData{State: baseds.AgentState_Working, Hook: baseds.AgentHook_PreToolUse, TranscriptPath: settled}, 60_000, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			oref := waveobj.MakeORef(waveobj.OType_Block, uuid.NewString()).String()
			events := capturePermissionEvents(t, oref)
			p := raisePermission(t, oref, "k1")
			status := tc.status
			status.ORef, status.Agent, status.Ts = oref, "claude", p.Ts+tc.afterMs
			publishEvent(context.Background(), wps.WaveEvent{Event: wps.Event_AgentStatus, Scopes: []string{oref}, Persist: 1, Data: status})
			left := agentask.GlobalPermissions.List(oref)
			if tc.wantRetire {
				got := events()
				if len(left) != 0 || !got[len(got)-1].Cleared || got[len(got)-1].PermId != p.PermId {
					t.Fatalf("want the request retired with a cleared event, left %v, events %v", left, got)
				}
				return
			}
			if len(left) != 1 {
				t.Fatalf("the request must stay pending, left %v", left)
			}
		})
	}
}

// claude fires PostToolUseFailure, not PostToolUse, for a call that ran and failed; it proves the request
// was answered as well, and a late one after the Stop is out of turn like a PostToolUse
func TestPublishEventRetiresPermissionOnToolFailure(t *testing.T) {
	oref := waveobj.MakeORef(waveobj.OType_Block, uuid.NewString()).String()
	events := capturePermissionEvents(t, oref)
	p := raisePermission(t, oref, "k1")
	publishPermStatus(oref, baseds.AgentState_Working, baseds.AgentHook_PostToolUseFailure, "k1", p.Ts+10)
	if got := agentask.GlobalPermissions.List(oref); len(got) != 0 {
		t.Fatalf("a PostToolUseFailure with the matching key did not retire the request: %v", got)
	}
	got := events()
	if last := got[len(got)-1]; !last.Cleared || last.PermId != p.PermId {
		t.Fatalf("want a cleared event for %s last, got %v", p.PermId, got)
	}
	publishPermStatus(oref, baseds.AgentState_Idle, baseds.AgentHook_Stop, "", p.Ts+20)
	if !outOfTurnStatus(&wps.WaveEvent{
		Event:  wps.Event_AgentStatus,
		Scopes: []string{oref},
		Data:   baseds.AgentStatusData{ORef: oref, State: baseds.AgentState_Working, Hook: baseds.AgentHook_PostToolUseFailure, Ts: p.Ts + 30},
	}) {
		t.Fatal("a PostToolUseFailure's working after the Stop must be out of turn")
	}
}

// fakeTerminal is a block's running process: it keeps what was typed into it.
type fakeTerminal struct {
	lock    sync.Mutex
	typed   []string
	stopped bool
}

func (f *fakeTerminal) Start(context.Context, waveobj.MetaMapType, *waveobj.RuntimeOpts, bool) error {
	return nil
}

func (f *fakeTerminal) Stop(bool, string, bool) {
	f.lock.Lock()
	defer f.lock.Unlock()
	f.stopped = true
}

func (f *fakeTerminal) GetRuntimeStatus() *blockcontroller.BlockControllerRuntimeStatus {
	f.lock.Lock()
	defer f.lock.Unlock()
	if f.stopped {
		return &blockcontroller.BlockControllerRuntimeStatus{ShellProcStatus: blockcontroller.Status_Done}
	}
	return &blockcontroller.BlockControllerRuntimeStatus{ShellProcStatus: blockcontroller.Status_Running}
}

func (f *fakeTerminal) GetConnName() string { return "" }

func (f *fakeTerminal) SendInput(input *blockcontroller.BlockInputUnion) error {
	f.lock.Lock()
	defer f.lock.Unlock()
	if f.stopped {
		return errors.New("process ended")
	}
	f.typed = append(f.typed, string(input.InputData))
	return nil
}

func (f *fakeTerminal) text() []string {
	f.lock.Lock()
	defer f.lock.Unlock()
	return slices.Clone(f.typed)
}

func openTerminal(t *testing.T, blockId string) *fakeTerminal {
	t.Helper()
	term := &fakeTerminal{}
	t.Cleanup(blockcontroller.SetControllerForTest(blockId, term))
	return term
}

// captureStatuses gives a fresh permission registry and returns the statuses published for oref from here on.
func captureStatuses(t *testing.T, oref string) func() []baseds.AgentStatusData {
	t.Helper()
	agentask.GlobalPermissions = agentask.MakePermissionRegistry()
	var lock sync.Mutex
	var got []baseds.AgentStatusData
	originalClient := wps.Broker.GetClient()
	wps.Broker.SetClient(&askResolveClient{onEvent: func(event wps.WaveEvent) {
		if data, ok := event.Data.(baseds.AgentStatusData); ok {
			lock.Lock()
			got = append(got, data)
			lock.Unlock()
		}
	}})
	route := "permission-status-" + oref
	wps.Broker.Subscribe(route, wps.SubscriptionRequest{Event: wps.Event_AgentStatus, Scopes: []string{oref}})
	t.Cleanup(func() {
		wps.Broker.UnsubscribeAll(route)
		wps.Broker.SetClient(originalClient)
	})
	return func() []baseds.AgentStatusData {
		lock.Lock()
		defer lock.Unlock()
		return slices.Clone(got)
	}
}

func typeKeysInto(blockId, keys string) error {
	return (&WshServer{}).ControllerInputCommand(context.Background(), wshrpc.CommandBlockInputData{
		BlockId:     blockId,
		InputData64: base64.StdEncoding.EncodeToString([]byte(keys)),
	})
}

func statesOf(statuses []baseds.AgentStatusData) []string {
	states := []string{}
	for _, s := range statuses {
		states = append(states, s.State)
	}
	return states
}

// keys typed in the agent's own terminal answer its permission prompt only when what they do there is certain
func TestTypedKeysAnswerAPermissionPrompt(t *testing.T) {
	const (
		esc, down, focusIn = "\x1b", "\x1b[B", "\x1b[I"
		working, idle      = baseds.AgentState_Working, baseds.AgentState_Idle
	)
	cases := []struct {
		name      string
		queued    int
		earlier   string // typed before the request was raised
		typed     []string
		published []string
		left      int
		last      *baseds.AgentStatusData // the last report, nil for a working one
		noStatus  bool
		tool      string
	}{
		{name: "1 allows", typed: []string{"1"}, published: []string{working}},
		{name: "1 allows after another key", typed: []string{down, "1"}, published: []string{working}},
		{name: "enter first allows", typed: []string{"\r"}, published: []string{working}},
		{name: "enter after a key from before the request allows", earlier: down, typed: []string{"\r"}, published: []string{working}},
		// xterm reports focus as input: clicking into the terminal is not a key
		{name: "enter after the terminal took focus allows", typed: []string{focusIn, "\r"}, published: []string{working}},
		{name: "enter after an arrow is unknown", typed: []string{down, "\r"}, left: 1},
		{name: "a lone escape refuses", typed: []string{esc}, published: []string{idle}},
		{name: "a lone escape refuses after another key", typed: []string{down, esc}, published: []string{idle}},
		{name: "another digit is unknown", typed: []string{"2"}, left: 1},
		{name: "an arrow is unknown", typed: []string{down}, left: 1},
		{name: "text is unknown", typed: []string{"1 more thing\r"}, left: 1},
		{name: "a paste is unknown", typed: []string{"\x1b[200~1\x1b[201~"}, left: 1},
		{name: "1 with two queued answers the oldest", queued: 2, typed: []string{"1"}, left: 1},
		{name: "escape with two queued refuses the oldest only", queued: 2, typed: []string{esc}, left: 1},
		{name: "the last of two answered publishes", queued: 2, typed: []string{esc, "1"}, published: []string{working}},
		{name: "enter after the first of two was answered is unknown", queued: 2, typed: []string{"1", "\r"}, left: 1},
		{name: "no earlier status leaves nothing to copy", noStatus: true, typed: []string{"1"}},
		{name: "a session that ended is not brought back", last: &baseds.AgentStatusData{State: idle, Ended: true}, typed: []string{"1"}},
		{name: "a question's request is its ask's", tool: "AskUserQuestion", typed: []string{"1"}, left: 1},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			blockId := uuid.NewString()
			oref := blockORef(blockId)
			term := openTerminal(t, blockId)
			statuses := captureStatuses(t, oref)
			now := time.Now().UnixMilli()
			var reported []string
			if !c.noStatus {
				last := baseds.AgentStatusData{State: working, Hook: baseds.AgentHook_PreToolUse}
				if c.last != nil {
					last = *c.last
				}
				last.ORef, last.Agent, last.Ts = oref, "claude", now-10
				publishEvent(context.Background(), wps.WaveEvent{Event: wps.Event_AgentStatus, Scopes: []string{oref}, Persist: 1, Data: last})
				reported = []string{last.State}
			}
			want := c.typed
			if c.earlier != "" {
				if err := typeKeysInto(blockId, c.earlier); err != nil {
					t.Fatal(err)
				}
				want = append([]string{c.earlier}, want...)
			}
			var newest string
			for range max(1, c.queued) {
				newest = uuid.NewString()
				agentask.GlobalPermissions.Raise(oref, agentask.PendingPermission{
					PermId: newest, BlockId: blockId, ToolName: cmp.Or(c.tool, "Bash"), Choices: agentask.PermissionChoices("Bash", true), Ts: now,
				})
			}
			for _, keys := range c.typed {
				if err := typeKeysInto(blockId, keys); err != nil {
					t.Fatal(err)
				}
			}
			if got, want := statesOf(statuses()), append(reported, c.published...); !slices.Equal(got, want) {
				t.Errorf("statuses = %v, want %v", got, want)
			}
			left := agentask.GlobalPermissions.List(oref)
			if len(left) != c.left || (c.left > 0 && left[len(left)-1].PermId != newest) {
				t.Errorf("left waiting = %v, want %d with %s the newest", left, c.left, newest)
			}
			if got := term.text(); !slices.Equal(got, want) {
				t.Errorf("the terminal got %q, want %q", got, want)
			}
		})
	}
}

// what an answer publishes is the last report with the state the answer leaves and none of its hook
func TestPermissionAnswerPublishesTheAgentsState(t *testing.T) {
	cases := []struct {
		name   string
		choice int
		state  string
	}{
		{"allowed", 0, baseds.AgentState_Working},
		{"refused", 2, baseds.AgentState_Idle},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			blockId := uuid.NewString()
			oref := blockORef(blockId)
			openTerminal(t, blockId)
			events := capturePermissionEvents(t, oref)
			publishEvent(context.Background(), wps.WaveEvent{Event: wps.Event_AgentStatus, Scopes: []string{oref}, Persist: 1, Data: baseds.AgentStatusData{
				ORef: oref, State: baseds.AgentState_Waiting, Detail: "needs your permission", Agent: "claude", Cwd: "/work", SessionID: "s-1",
				TranscriptPath: "/t/s-1.jsonl", PermissionMode: "acceptEdits", Hook: baseds.AgentHook_Notification,
				NotificationType: "permission_prompt", Ts: time.Now().UnixMilli() - 10,
			}})
			p := raisePermission(t, oref, "k1")
			answer := wshrpc.CommandAnswerAgentPermissionData{ORef: oref, PermId: p.PermId, Choice: c.choice}
			if err := (&WshServer{}).AnswerAgentPermissionCommand(context.Background(), answer); err != nil {
				t.Fatal(err)
			}
			got := orchestrate.LatestAgentStatus(blockId, "")
			if got.Ts < p.Ts {
				t.Errorf("published at %d, before the request at %d", got.Ts, p.Ts)
			}
			got.Ts = 0
			want := baseds.AgentStatusData{ORef: oref, State: c.state, Agent: "claude", Cwd: "/work", SessionID: "s-1",
				TranscriptPath: "/t/s-1.jsonl", PermissionMode: "acceptEdits"}
			if got != want {
				t.Errorf("published %+v, want %+v", got, want)
			}
			if evs := events(); !evs[len(evs)-1].Cleared {
				t.Errorf("the card was not cleared: %v", evs)
			}
		})
	}
}

// the registry's removal decides who answered, so a card and a typed key at once publish one status
func TestPermissionCardRacingATypedKeyPublishesOnce(t *testing.T) {
	blockId := uuid.NewString()
	oref := blockORef(blockId)
	openTerminal(t, blockId)
	statuses := captureStatuses(t, oref)
	publishPermStatus(oref, baseds.AgentState_Working, baseds.AgentHook_PreToolUse, "", time.Now().UnixMilli()-10)
	for i := range 50 {
		before := len(statuses())
		p := raisePermission(t, oref, "k1")
		start := make(chan struct{})
		var wg sync.WaitGroup
		wg.Go(func() {
			<-start
			answer := wshrpc.CommandAnswerAgentPermissionData{ORef: oref, PermId: p.PermId, Choice: 0}
			if err := (&WshServer{}).AnswerAgentPermissionCommand(context.Background(), answer); err != nil && !errors.Is(err, agentask.ErrNoPendingPermission) {
				t.Error(err)
			}
		})
		wg.Go(func() {
			<-start
			if err := typeKeysInto(blockId, "1"); err != nil {
				t.Error(err)
			}
		})
		close(start)
		wg.Wait()
		if got := len(statuses()) - before; got != 1 {
			t.Fatalf("round %d published %d statuses, want 1", i, got)
		}
	}
}

// keys that reach no terminal answered nothing, even when they empty the queue
func TestPermissionsOfAClosedBlockPublishNothing(t *testing.T) {
	blockId := uuid.NewString()
	oref := blockORef(blockId)
	statuses := captureStatuses(t, oref)
	publishPermStatus(oref, baseds.AgentState_Working, baseds.AgentHook_PreToolUse, "", time.Now().UnixMilli()-10)
	raisePermission(t, oref, "k1")
	raisePermission(t, oref, "k2")
	for range 2 {
		if err := typeKeysInto(blockId, "1"); err == nil {
			t.Fatal("typing into a closed block succeeded")
		}
	}
	if got := statesOf(statuses()); len(got) != 1 {
		t.Fatalf("statuses = %v, want only the agent's own report", got)
	}
}

// waitForText waits for part in what was typed into term.
func waitForText(t *testing.T, term *fakeTerminal, part string) {
	t.Helper()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		if strings.Contains(strings.Join(term.text(), ""), part) {
			return
		}
	}
	t.Fatalf("the terminal never got %q, it has %q", part, term.text())
}

// a refusal ends the worker's turn, so its parent hears of it then, and claude's own idle about a minute later adds nothing
func TestRefusedPermissionOwesTheParentOneNotice(t *testing.T) {
	ctx := context.Background()
	parentTab, parentBlock := seedAgentTab(t, ctx, nil)
	workerTab, workerBlock := seedAgentTab(t, ctx, waveobj.MetaMapType{agentworker.MetaParentTab: parentTab, waveobj.MetaKey_SessionAgent: "claude"})
	if err := agentworker.SetNoticeOwed(ctx, workerBlock, true); err != nil {
		t.Fatal(err)
	}
	parentTerm := openTerminal(t, parentBlock)
	openTerminal(t, workerBlock)
	oref := blockORef(workerBlock)
	captureStatuses(t, oref)
	publishPermStatus(oref, baseds.AgentState_Working, baseds.AgentHook_PreToolUse, "", time.Now().UnixMilli()-10)
	raisePermission(t, oref, "k1")
	if err := typeKeysInto(workerBlock, "\x1b"); err != nil {
		t.Fatal(err)
	}
	waitForText(t, parentTerm, workerTab)
	publishPermStatus(oref, baseds.AgentState_Idle, baseds.AgentHook_Notification, "", time.Now().UnixMilli()+60_000)
	// a second notice would come from a goroutine of its own
	time.Sleep(200 * time.Millisecond)
	notices := 0
	for _, typed := range parentTerm.text() {
		if strings.Contains(typed, workerTab) {
			notices++
		}
	}
	if notices != 1 {
		t.Fatalf("the parent got %d notices: %q", notices, parentTerm.text())
	}
}

// a lead's wake is held through its turn, and a refusal ends that turn
func TestRefusedPermissionDeliversALeadsHeldWake(t *testing.T) {
	ctx := context.Background()
	leadTab, leadBlock := seedAgentTab(t, ctx, nil)
	term := openTerminal(t, leadBlock)
	ch, err := wstore.CreateChannel(ctx, "permission-wake", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	run := waveobj.Run{ID: uuid.NewString(), Mode: "orchestrator", Phases: []waveobj.RunPhase{{WorkerOrefs: []string{"tab:" + leadTab}}}}
	if err := wstore.AppendRun(ctx, ch.OID, run); err != nil {
		t.Fatal(err)
	}
	oref := blockORef(leadBlock)
	captureStatuses(t, oref)
	publishPermStatus(oref, baseds.AgentState_Working, baseds.AgentHook_PreToolUse, "", time.Now().UnixMilli()-10)
	const wake = "task t-1 failed"
	orchestrate.PostWake(ctx, ch.OID, run.ID, wake)
	p := raisePermission(t, oref, "k1")
	answer := wshrpc.CommandAnswerAgentPermissionData{ORef: oref, PermId: p.PermId, Choice: p.RejectChoice()}
	if err := (&WshServer{}).AnswerAgentPermissionCommand(ctx, answer); err != nil {
		t.Fatal(err)
	}
	waitForText(t, term, wake)
	if got := term.text(); got[0] != "\x1b" {
		t.Fatalf("the wake went in before the refusal: %q", got)
	}
}
