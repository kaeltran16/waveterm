// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

type askResolveClient struct {
	onEvent func(wps.WaveEvent)
}

func (c *askResolveClient) SendEvent(_ string, event wps.WaveEvent) {
	c.onEvent(event)
}

func askData(oref string, wait bool) wshrpc.CommandAskData {
	return wshrpc.CommandAskData{
		ORef: oref,
		Questions: []baseds.AgentAskQuestion{{
			Question: "A or B?",
			Options:  []baseds.AgentAskOption{{Label: "A"}, {Label: "B"}},
		}},
		Wait: wait,
	}
}

func TestAskCommandRegistersWaiterBeforePublishing(t *testing.T) {
	ws := &WshServer{}
	oref := waveobj.MakeORef(waveobj.OType_Block, uuid.NewString()).String()
	agentask.GlobalRegistry = agentask.MakeRegistry()
	originalClient := wps.Broker.GetClient()
	wps.Broker.SetClient(&askResolveClient{onEvent: func(event wps.WaveEvent) {
		data, ok := event.Data.(baseds.AgentAskData)
		if !ok || data.Cleared {
			return
		}
		pending, ok := agentask.GlobalRegistry.Claim(data.ORef, data.AskId)
		if ok {
			agentask.GlobalRegistry.ResolveWaiter(pending.AskId, agentask.WaitResult{Cancelled: true})
		}
	}})
	wps.Broker.Subscribe("ask-wait-order", wps.SubscriptionRequest{Event: wps.Event_AgentAsk, Scopes: []string{oref}})
	t.Cleanup(func() {
		wps.Broker.UnsubscribeAll("ask-wait-order")
		wps.Broker.SetClient(originalClient)
	})

	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	rtn, err := ws.AskCommand(ctx, askData(oref, true))
	if err != nil {
		t.Fatalf("ask must resolve during publish: %v", err)
	}
	if !rtn.Cancelled {
		t.Fatalf("publish-time clear must cancel the waiter: %#v", rtn)
	}
}

func TestAskCommandWaitResolvesViaAnswer(t *testing.T) {
	ws := &WshServer{}
	// ParseORef requires a UUID oid, so fixtures use real UUIDs, not "w1".
	oref := waveobj.MakeORef("block", uuid.NewString()).String()
	agentask.GlobalRegistry = agentask.MakeRegistry()
	rtnCh := make(chan wshrpc.AskRtnData, 1)
	errCh := make(chan error, 1)
	go func() {
		rtn, err := ws.AskCommand(context.Background(), askData(oref, true))
		rtnCh <- rtn
		if err != nil {
			errCh <- err
		}
	}()
	// wait until the pending ask is registered, then answer it
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, ok := agentask.GlobalRegistry.Get(oref); ok {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("pending ask never registered")
		}
		time.Sleep(5 * time.Millisecond)
	}
	if err := ws.AnswerAgentCommand(context.Background(), wshrpc.CommandAnswerAgentData{
		ORef:    oref,
		Answers: []baseds.AgentAnswerItem{{SelectedIndexes: []int{1}}},
	}); err != nil {
		t.Fatalf("answer: %v", err)
	}
	select {
	case rtn := <-rtnCh:
		if rtn.Cancelled || len(rtn.Answers) != 1 || rtn.Answers[0].SelectedIndexes[0] != 1 {
			t.Fatalf("bad wait result: %#v", rtn)
		}
	case err := <-errCh:
		t.Fatalf("ask wait errored: %v", err)
	case <-time.After(2 * time.Second):
		t.Fatal("wait RPC never returned")
	}
	if _, ok := agentask.GlobalRegistry.Get(oref); ok {
		t.Fatal("pending ask must be claimed after delivery")
	}
}

func TestAnswerAgentCommandPublishesClearedEvent(t *testing.T) {
	ws := &WshServer{}
	oref := waveobj.MakeORef("block", uuid.NewString()).String()
	agentask.GlobalRegistry = agentask.MakeRegistry()
	agentask.GlobalRegistry.Set(oref, agentask.PendingAsk{
		AskId:     "ask-answer-clear",
		BlockId:   uuid.NewString(),
		Questions: askData(oref, false).Questions,
	})
	agentask.GlobalRegistry.RegisterWaiter("ask-answer-clear")
	originalAnswerHook := agentask.AnswerHook
	agentask.AnswerHook = RecordAskAnswered
	t.Cleanup(func() { agentask.AnswerHook = originalAnswerHook })

	if err := ws.AnswerAgentCommand(context.Background(), wshrpc.CommandAnswerAgentData{
		ORef:    oref,
		Answers: []baseds.AgentAnswerItem{{SelectedIndexes: []int{1}}},
	}); err != nil {
		t.Fatalf("answer: %v", err)
	}

	events := wps.Broker.ReadEventHistory(wps.Event_AgentAsk, oref, 1)
	if len(events) != 1 {
		t.Fatalf("successful answer must publish one clear event, got %d", len(events))
	}
	got, ok := events[0].Data.(baseds.AgentAskData)
	if !ok || !got.Cleared || got.ORef != oref || got.AskId != "ask-answer-clear" {
		t.Fatalf("clear event = %#v", events[0].Data)
	}
}

func TestAnswerAgentCommandRefusesAnswerForAnotherAsk(t *testing.T) {
	ws := &WshServer{}
	oref := waveobj.MakeORef("block", uuid.NewString()).String()
	agentask.GlobalRegistry = agentask.MakeRegistry()
	agentask.GlobalRegistry.Set(oref, agentask.PendingAsk{
		AskId:     "ask-newer",
		BlockId:   uuid.NewString(),
		Questions: askData(oref, false).Questions,
	})
	agentask.GlobalRegistry.RegisterWaiter("ask-newer")

	err := ws.AnswerAgentCommand(context.Background(), wshrpc.CommandAnswerAgentData{
		ORef:    oref,
		AskId:   "ask-older",
		Answers: []baseds.AgentAnswerItem{{SelectedIndexes: []int{1}}},
	})
	if err == nil {
		t.Fatal("an answer naming a retired ask must be refused")
	}
	if pending, ok := agentask.GlobalRegistry.Get(oref); !ok || pending.AskId != "ask-newer" {
		t.Fatalf("the newer ask must stay pending, got %#v ok=%v", pending, ok)
	}
}

func TestAskCommandWaitCancelCleansUp(t *testing.T) {
	ws := &WshServer{}
	oref := waveobj.MakeORef("block", uuid.NewString()).String()
	agentask.GlobalRegistry = agentask.MakeRegistry()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := ws.AskCommand(ctx, askData(oref, true))
		done <- err
	}()
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, ok := agentask.GlobalRegistry.Get(oref); ok {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("pending ask never registered")
		}
		time.Sleep(5 * time.Millisecond)
	}
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("cancel must return an error")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("wait RPC never returned after cancel")
	}
	if _, ok := agentask.GlobalRegistry.Get(oref); ok {
		t.Fatal("cancel must drop the pending ask")
	}
}

// a waiter whose ask was replaced (a new session in the same block raised another) must leave the newer
// ask alone when its wait ends: dropping by block took the live ask out from under its caller, so no
// answer could be delivered to it
func TestAskCommandWaitEndKeepsANewerAsk(t *testing.T) {
	ws := &WshServer{}
	oref := waveobj.MakeORef("block", uuid.NewString()).String()
	agentask.GlobalRegistry = agentask.MakeRegistry()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := ws.AskCommand(ctx, askData(oref, true))
		done <- err
	}()
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, ok := agentask.GlobalRegistry.Get(oref); ok {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("pending ask never registered")
		}
		time.Sleep(5 * time.Millisecond)
	}
	newer, err := ws.AskCommand(context.Background(), askData(oref, false))
	if err != nil {
		t.Fatal(err)
	}

	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("wait RPC never returned after cancel")
	}
	pending, ok := agentask.GlobalRegistry.Get(oref)
	if !ok || pending.AskId != newer.AskId {
		t.Fatalf("pending ask after the old wait ended = %+v (found %v), want the newer ask %s", pending, ok, newer.AskId)
	}
}

func TestAskCommandClearCancelsWaiter(t *testing.T) {
	ws := &WshServer{}
	oref := waveobj.MakeORef("block", uuid.NewString()).String()
	agentask.GlobalRegistry = agentask.MakeRegistry()
	rtnCh := make(chan wshrpc.AskRtnData, 1)
	go func() {
		rtn, _ := ws.AskCommand(context.Background(), askData(oref, true))
		rtnCh <- rtn
	}()
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, ok := agentask.GlobalRegistry.Get(oref); ok {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("pending ask never registered")
		}
		time.Sleep(5 * time.Millisecond)
	}
	if err := ws.AgentAskClearCommand(context.Background(), oref); err != nil {
		t.Fatalf("clear: %v", err)
	}
	select {
	case rtn := <-rtnCh:
		if !rtn.Cancelled || len(rtn.Answers) != 0 {
			t.Fatalf("clear must resolve the waiter cancelled: %#v", rtn)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("wait RPC never returned after clear")
	}
}

func TestAskCommandThreadsProse(t *testing.T) {
	ws := &WshServer{}
	oref := waveobj.MakeORef("block", uuid.NewString()).String()
	agentask.GlobalRegistry = agentask.MakeRegistry()
	data := askData(oref, false)
	data.Prose = true
	if _, err := ws.AskCommand(context.Background(), data); err != nil {
		t.Fatalf("ask: %v", err)
	}
	pending, ok := agentask.GlobalRegistry.Get(oref)
	if !ok || !pending.Prose {
		t.Fatalf("want prose pending ask, got %+v (ok=%v)", pending, ok)
	}
}

// statusEvent builds an agent:status event the way it arrives over the RPC wire: Data is a raw JSON
// map, not a typed struct, so the retire path has to decode rather than type-assert.
func statusEvent(oref, state string, ts int64) *wps.WaveEvent {
	return &wps.WaveEvent{
		Event:  wps.Event_AgentStatus,
		Scopes: []string{oref},
		Data:   map[string]any{"oref": oref, "state": state, "ts": float64(ts)},
	}
}

func setPendingAsk(t *testing.T, oref, askId string, ts int64) {
	t.Helper()
	agentask.GlobalRegistry = agentask.MakeRegistry()
	agentask.GlobalRegistry.Set(oref, agentask.PendingAsk{
		AskId:     askId,
		BlockId:   uuid.NewString(),
		Questions: askData(oref, false).Questions,
		Ts:        ts,
	})
}

func TestRetireAskOnResumeRetiresAfterWorking(t *testing.T) {
	oref := waveobj.MakeORef("block", uuid.NewString()).String()
	askTs := time.Now().UnixMilli()
	setPendingAsk(t, oref, "ask-resumed", askTs)
	waiter := agentask.GlobalRegistry.RegisterWaiter("ask-resumed")

	retireAskOnResume(statusEvent(oref, baseds.AgentState_Working, askTs+askResumeGraceMs+1))

	if _, ok := agentask.GlobalRegistry.Get(oref); ok {
		t.Fatal("a resumed agent's ask must be claimed out of the registry")
	}
	select {
	case res := <-waiter:
		if !res.Cancelled {
			t.Fatalf("waiter must be cancelled, got %#v", res)
		}
	default:
		t.Fatal("blocked --wait caller was left hanging")
	}
	events := wps.Broker.ReadEventHistory(wps.Event_AgentAsk, oref, 1)
	if len(events) != 1 {
		t.Fatalf("want one cleared event, got %d", len(events))
	}
	got, ok := events[0].Data.(baseds.AgentAskData)
	if !ok || !got.Cleared || got.AskId != "ask-resumed" {
		t.Fatalf("clear event = %#v", events[0].Data)
	}
}

func TestRetireAskOnResumeKeepsAsk(t *testing.T) {
	askTs := time.Now().UnixMilli()
	cases := []struct {
		name  string
		state string
		ts    int64
	}{
		// a reporter's own working event can land beside the ask that follows it
		{"working inside the grace window", baseds.AgentState_Working, askTs + askResumeGraceMs},
		// a prose ask is raised at settle, so idle is its normal state, not proof of resuming
		{"idle after the ask", baseds.AgentState_Idle, askTs + 60_000},
		{"waiting after the ask", baseds.AgentState_Waiting, askTs + 60_000},
		{"asking after the ask", baseds.AgentState_Asking, askTs + 60_000},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			oref := waveobj.MakeORef("block", uuid.NewString()).String()
			setPendingAsk(t, oref, "ask-live", askTs)
			retireAskOnResume(statusEvent(oref, tc.state, tc.ts))
			if _, ok := agentask.GlobalRegistry.Get(oref); !ok {
				t.Fatal("ask must stay pending")
			}
		})
	}
}

func TestRetireAskOnResumeIgnoresOtherEvents(t *testing.T) {
	oref := waveobj.MakeORef("block", uuid.NewString()).String()
	askTs := time.Now().UnixMilli()
	setPendingAsk(t, oref, "ask-live", askTs)
	ev := statusEvent(oref, baseds.AgentState_Working, askTs+60_000)
	ev.Event = wps.Event_BlockClose
	retireAskOnResume(ev)
	retireAskOnResume(nil)
	if _, ok := agentask.GlobalRegistry.Get(oref); !ok {
		t.Fatal("only agent:status events may retire an ask")
	}
}

// an exited session sends no working status, answer or clear, so its end must drop the block's pending ask
// itself; an ask raised after that end belongs to the next session in the block
func TestPublishEventDropsAskOnSessionEnd(t *testing.T) {
	askTs := time.Now().UnixMilli()
	cases := []struct {
		name     string
		endTs    int64
		wantDrop bool
	}{
		{"end after the ask", askTs + 10, true},
		{"end before the ask", askTs - 10, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			oref := waveobj.MakeORef("block", uuid.NewString()).String()
			setPendingAsk(t, oref, "ask-ended", askTs)
			waiter := agentask.GlobalRegistry.RegisterWaiter("ask-ended")
			publishEvent(context.Background(), wps.WaveEvent{
				Event:  wps.Event_AgentStatus,
				Scopes: []string{oref},
				Data:   baseds.AgentStatusData{ORef: oref, State: baseds.AgentState_Idle, Hook: "SessionEnd", Ended: true, Agent: "claude", Ts: tc.endTs},
			})
			_, pending := agentask.GlobalRegistry.Get(oref)
			if !tc.wantDrop {
				if !pending {
					t.Fatal("an ask raised after the end must stay pending")
				}
				return
			}
			if pending {
				t.Fatal("an ended session's ask must be claimed out of the registry")
			}
			select {
			case res := <-waiter:
				if !res.Cancelled {
					t.Fatalf("waiter must be cancelled, got %#v", res)
				}
			default:
				t.Fatal("blocked --wait caller was left hanging")
			}
			events := wps.Broker.ReadEventHistory(wps.Event_AgentAsk, oref, 1)
			if len(events) != 1 {
				t.Fatalf("want one cleared event, got %d", len(events))
			}
			if got, ok := events[0].Data.(baseds.AgentAskData); !ok || !got.Cleared || got.AskId != "ask-ended" {
				t.Fatalf("clear event = %#v", events[0].Data)
			}
		})
	}
}

// the tail of run 24de67e0's t-3 worker: one assistant turn that asks and reads at once. The read gets its
// result while the question dialog stays open.
const (
	recAskUse        = `{"type":"assistant","message":{"content":[{"type":"tool_use","id":"ask1","name":"AskUserQuestion"}]}}`
	recSiblingRead   = `{"type":"assistant","message":{"content":[{"type":"tool_use","id":"read1","name":"Read"}]}}`
	recSiblingResult = `{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"read1"}]}}`
	recAskRejected   = `{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"ask1","is_error":true}]}}`
)

func writeTranscript(t *testing.T, records ...string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "session.jsonl")
	if err := os.WriteFile(path, []byte(strings.Join(records, "\n")+"\n"), 0o644); err != nil {
		t.Fatalf("writing transcript: %v", err)
	}
	return path
}

func workingWithTranscript(oref string, ts int64, transcript string) *wps.WaveEvent {
	ev := statusEvent(oref, baseds.AgentState_Working, ts)
	ev.Data.(map[string]any)["transcriptpath"] = transcript
	return ev
}

func TestRetireAskOnResumeKeepsAskWhileSiblingToolsRun(t *testing.T) {
	oref := waveobj.MakeORef("block", uuid.NewString()).String()
	askTs := time.Now().UnixMilli()
	setPendingAsk(t, oref, "ask-open", askTs)
	transcript := writeTranscript(t, recAskUse, recSiblingRead, recSiblingResult)

	retireAskOnResume(workingWithTranscript(oref, askTs+askResumeGraceMs+1, transcript))

	if _, ok := agentask.GlobalRegistry.Get(oref); !ok {
		t.Fatal("a tool running beside the question must not retire it: its dialog is still open")
	}
}

func TestRetireAskOnResumeRetiresAskTheTranscriptClosed(t *testing.T) {
	oref := waveobj.MakeORef("block", uuid.NewString()).String()
	askTs := time.Now().UnixMilli()
	setPendingAsk(t, oref, "ask-rejected", askTs)
	transcript := writeTranscript(t, recAskUse, recAskRejected, recSiblingRead)

	retireAskOnResume(workingWithTranscript(oref, askTs+askResumeGraceMs+1, transcript))

	if _, ok := agentask.GlobalRegistry.Get(oref); ok {
		t.Fatal("an ask rejected in the terminal must still retire on the next working status")
	}
}

func wantClearFor(t *testing.T, oref, askId string) {
	t.Helper()
	last := lastAskEvent(t, oref)
	if !last.Cleared || last.AskId != askId {
		t.Fatalf("last agent:ask = %+v, want a clear for %s", last, askId)
	}
}

func lastAskEvent(t *testing.T, oref string) baseds.AgentAskData {
	t.Helper()
	events := wps.Broker.ReadEventHistory(wps.Event_AgentAsk, oref, 1)
	if len(events) != 1 {
		t.Fatalf("want one retained agent:ask, got %d", len(events))
	}
	data, ok := events[0].Data.(baseds.AgentAskData)
	if !ok {
		t.Fatalf("agent:ask data = %#v", events[0].Data)
	}
	return data
}

// askAndAnswer raises an ask in the registry and in every window, then answers it through a pty that takes or
// refuses the keys.
func askAndAnswer(t *testing.T, oref string, sendErr error) string {
	t.Helper()
	agentask.GlobalRegistry = agentask.MakeRegistry()
	t.Cleanup(agentask.SetSendInputForTest(func(string, []byte) error { return sendErr }))
	originalAnswerHook := agentask.AnswerHook
	agentask.AnswerHook = RecordAskAnswered
	t.Cleanup(func() { agentask.AnswerHook = originalAnswerHook })
	ws := &WshServer{}
	asked, err := ws.AskCommand(context.Background(), askData(oref, false))
	if err != nil {
		t.Fatalf("ask: %v", err)
	}
	err = ws.AnswerAgentCommand(context.Background(), wshrpc.CommandAnswerAgentData{
		ORef:    oref,
		Answers: []baseds.AgentAnswerItem{{SelectedIndexes: []int{0}}},
	})
	if !errors.Is(err, sendErr) {
		t.Fatalf("answer error = %v, want %v", err, sendErr)
	}
	return asked.AskId
}

// an answer that failed while it was typed takes its ask out of the registry and leaves its card on screen: the
// question may still be open in the terminal, and once it is over nothing in the registry names the ask to clear
func TestFailedAnswerCardClearsOnceTheQuestionIsOver(t *testing.T) {
	later := func() int64 { return time.Now().UnixMilli() + askResumeGraceMs + 1 }
	cases := []struct {
		name      string
		over      func(t *testing.T, oref string)
		wantClear bool
	}{
		{"working with the question still open", func(t *testing.T, oref string) {
			retireAskOnResume(workingWithTranscript(oref, later(), writeTranscript(t, recAskUse, recSiblingRead, recSiblingResult)))
		}, false},
		{"working inside the grace window", func(t *testing.T, oref string) {
			retireAskOnResume(statusEvent(oref, baseds.AgentState_Working, time.Now().UnixMilli()))
		}, false},
		{"working with the question closed", func(t *testing.T, oref string) {
			retireAskOnResume(workingWithTranscript(oref, later(), writeTranscript(t, recAskUse, recAskRejected)))
		}, true},
		{"answered in the terminal", func(t *testing.T, oref string) {
			if err := (&WshServer{}).AgentAskClearCommand(context.Background(), oref); err != nil {
				t.Fatalf("clear: %v", err)
			}
		}, true},
		{"session ended", func(t *testing.T, oref string) {
			dropAskOnEnd(oref, later())
		}, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			oref := waveobj.MakeORef("block", uuid.NewString()).String()
			askId := askAndAnswer(t, oref, errors.New("pty is gone"))
			tc.over(t, oref)
			if tc.wantClear {
				wantClearFor(t, oref, askId)
				return
			}
			if last := lastAskEvent(t, oref); last.Cleared {
				t.Fatalf("the question is still open, got %+v", last)
			}
		})
	}
}

// an answered ask comes back when its agent never clears it. A working status whose transcript closed the question
// proves the answer landed, so a lost clear must not bring the question back
func TestWorkingConfirmsATypedAnswer(t *testing.T) {
	cases := []struct {
		name         string
		records      []string
		wantInFlight bool
	}{
		{"question closed", []string{recAskUse, recAskRejected}, false},
		{"question still open", []string{recAskUse, recSiblingRead, recSiblingResult}, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			oref := waveobj.MakeORef("block", uuid.NewString()).String()
			askAndAnswer(t, oref, nil)
			retireAskOnResume(workingWithTranscript(oref, time.Now().UnixMilli()+askResumeGraceMs+1, writeTranscript(t, tc.records...)))
			if got := agentask.GlobalRegistry.AnswerInFlight(oref); got != tc.wantInFlight {
				t.Fatalf("answer in flight = %v, want %v", got, tc.wantInFlight)
			}
		})
	}
}
