// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/agentctl"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func TestClaudeLiveCommandsRoundTripPerBlock(t *testing.T) {
	ws := &WshServer{}
	ctx := context.Background()
	set := wshrpc.CommandSetClaudeLiveCommandsData{BlockId: "claudecmds-rt-a", Commands: []wshrpc.ClaudeCommandInfo{
		{Name: "clear", Description: "Clear", Source: "builtin"},
		{Name: "", Source: "user"},
		{Name: "skim", Source: "plugin", Plugin: "skim-mod"},
	}}
	if err := ws.SetClaudeLiveCommandsCommand(ctx, set); err != nil {
		t.Fatal(err)
	}
	got, err := ws.GetClaudeLiveCommandsCommand(ctx, wshrpc.CommandGetClaudeLiveCommandsData{BlockId: "claudecmds-rt-a"})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].Name != "clear" || got[1].Plugin != "skim-mod" {
		t.Fatalf("got %+v, want clear and skim", got)
	}
	other, err := ws.GetClaudeLiveCommandsCommand(ctx, wshrpc.CommandGetClaudeLiveCommandsData{BlockId: "claudecmds-rt-b"})
	if err != nil {
		t.Fatal(err)
	}
	// the frontend reads an empty list as "no live list", so the wire must carry [] and not null
	if raw, _ := json.Marshal(other); string(raw) != "[]" {
		t.Fatalf("a block with no list marshals as %s, want []", raw)
	}
}

func TestClaudeSessionRequestAsksTheBlocksStream(t *testing.T) {
	ws := &WshServer{}
	ctx := context.Background()
	msgs, done := agentctl.Register("claudesession-req-a")
	defer done()
	took, err := ws.RequestClaudeSessionCommand(ctx, wshrpc.CommandRequestClaudeSessionData{BlockId: "claudesession-req-a"})
	if err != nil || !took {
		t.Fatalf("request on a block with a stream = %v, %v; want true", took, err)
	}
	select {
	case msg := <-msgs:
		if msg != (agentctl.Msg{Measure: true}) {
			t.Fatalf("the stream got %+v, want a measure", msg)
		}
	default:
		t.Fatal("the stream got nothing")
	}
	took, err = ws.RequestClaudeSessionCommand(ctx, wshrpc.CommandRequestClaudeSessionData{BlockId: "claudesession-req-none"})
	if err != nil || took {
		t.Fatalf("request on a block with no stream = %v, %v; want false, no error", took, err)
	}
}

func TestClaudeSessionSetThenGetOverTheWire(t *testing.T) {
	ws := &WshServer{}
	ctx := context.Background()
	if err := ws.SetClaudeSessionCommand(ctx, wshrpc.CommandSetClaudeSessionData{BlockId: "claudesession-rt-a", Snapshot: `{"a":1}`}); err != nil {
		t.Fatal(err)
	}
	got, err := ws.GetClaudeSessionCommand(ctx, wshrpc.CommandGetClaudeSessionData{BlockId: "claudesession-rt-a"})
	if err != nil || got.Snapshot != `{"a":1}` || got.Ts <= 0 {
		t.Fatalf("get = %+v, %v; want the text with a stamp > 0", got, err)
	}
	if err := ws.SetClaudeSessionCommand(ctx, wshrpc.CommandSetClaudeSessionData{BlockId: "claudesession-rt-a", Snapshot: `[]`}); err == nil {
		t.Fatal("set of an array: want an error")
	}
	none, err := ws.GetClaudeSessionCommand(ctx, wshrpc.CommandGetClaudeSessionData{BlockId: "claudesession-rt-none"})
	if err != nil || none != (wshrpc.ClaudeSessionSnapshot{}) {
		t.Fatalf("get on a block with none = %+v, %v; want ts 0 and an empty snapshot", none, err)
	}
}
