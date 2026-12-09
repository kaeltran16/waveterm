// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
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
