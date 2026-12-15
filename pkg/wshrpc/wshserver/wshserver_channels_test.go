// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"
	"slices"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wconfig"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func TestGetChannelRunChangesAndMessagesCommands(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	ch, err := wstore.CreateChannel(ctx, "rpc", "/p")
	if err != nil {
		t.Fatalf("create channel: %v", err)
	}
	if err := wstore.AppendRun(ctx, ch.OID, waveobj.Run{ID: "r1", Goal: "g", Status: "planning", CreatedTs: 1}); err != nil {
		t.Fatalf("append run: %v", err)
	}
	if _, err := wstore.PostChannelMessage(ctx, ch.OID, wstore.NewChannelMessage("human", "you", "hi", "", 5)); err != nil {
		t.Fatalf("post msg: %v", err)
	}
	chgRtn, err := ws.GetChannelRunChangesCommand(ctx, wshrpc.CommandGetChannelRunChangesData{ChannelId: ch.OID})
	if err != nil || len(chgRtn.Runs) != 1 || chgRtn.Runs[0].ID != "r1" {
		t.Fatalf("GetChannelRunChanges from nothing wrong: %+v err=%v", chgRtn, err)
	}
	held := map[string]int{"r1": chgRtn.Runs[0].Version}
	chgRtn, err = ws.GetChannelRunChangesCommand(ctx, wshrpc.CommandGetChannelRunChangesData{ChannelId: ch.OID, Known: held})
	if err != nil || len(chgRtn.RunIds) != 1 || chgRtn.RunIds[0] != "r1" || len(chgRtn.Runs) != 0 {
		t.Fatalf("GetChannelRunChanges with the run held wrong: %+v err=%v", chgRtn, err)
	}
	msgRtn, err := ws.GetChannelMessagesCommand(ctx, wshrpc.CommandGetChannelMessagesData{ChannelId: ch.OID})
	if err != nil || len(msgRtn.Messages) != 1 || msgRtn.Messages[0].Text != "hi" {
		t.Fatalf("GetChannelMessages wrong: %+v err=%v", msgRtn, err)
	}
}

func TestGetChannelRunChangesLeavesOutABuilderCheck(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	ch, err := wstore.CreateChannel(ctx, "rpc-check", "/p")
	if err != nil {
		t.Fatalf("create channel: %v", err)
	}
	for _, run := range []waveobj.Run{
		{ID: "quick", Goal: "g", Status: "done", CreatedTs: 1},
		{ID: "plan-rev", Goal: "g", Status: "done", CreatedTs: 2, DagORef: "dag-1", StageRole: jarvis.UsageRole_PlanReviewer},
		{ID: "check", Goal: "g", Status: "done", CreatedTs: 3, StageRole: jarvis.UsageRole_BuilderCheck},
		{ID: "judge", Goal: "g", Status: "done", CreatedTs: 4, StageRole: jarvis.UsageRole_BrainstormJudge},
	} {
		if err := wstore.AppendRun(ctx, ch.OID, run); err != nil {
			t.Fatalf("append %s: %v", run.ID, err)
		}
	}
	idsOf := func(runs []*waveobj.Run) []string {
		var out []string
		for _, r := range runs {
			out = append(out, r.ID)
		}
		return out
	}
	want := []string{"quick", "plan-rev"}

	chgRtn, err := ws.GetChannelRunChangesCommand(ctx, wshrpc.CommandGetChannelRunChangesData{ChannelId: ch.OID})
	if err != nil || !slices.Equal(chgRtn.RunIds, want) || !slices.Equal(idsOf(chgRtn.Runs), want) {
		t.Fatalf("GetChannelRunChanges from nothing = ids %v rows %v err=%v, want both %v", chgRtn.RunIds, idsOf(chgRtn.Runs), err, want)
	}
	held := map[string]int{}
	for _, r := range chgRtn.Runs {
		held[r.ID] = r.Version
	}
	chgRtn, err = ws.GetChannelRunChangesCommand(ctx, wshrpc.CommandGetChannelRunChangesData{ChannelId: ch.OID, Known: held})
	if err != nil || !slices.Equal(chgRtn.RunIds, want) || len(chgRtn.Runs) != 0 {
		t.Fatalf("GetChannelRunChanges with the rest held = ids %v rows %v err=%v, want ids %v and no rows", chgRtn.RunIds, idsOf(chgRtn.Runs), err, want)
	}
}

// a channel whose newest rows are all task runs still lists the limit's worth of top-level runs, newest first:
// the filters apply before the limit
func TestListChannelRunsCommandFiltersBeforeTheLimit(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	ch, err := wstore.CreateChannel(ctx, "rpc-list", "/p")
	if err != nil {
		t.Fatalf("create channel: %v", err)
	}
	other, err := wstore.CreateChannel(ctx, "rpc-list-other", "/q")
	if err != nil {
		t.Fatalf("create channel: %v", err)
	}
	seed := func(channelId string, run waveobj.Run) {
		t.Helper()
		run.Goal, run.Status = "g", "done"
		if err := wstore.AppendRun(ctx, channelId, run); err != nil {
			t.Fatalf("append %s: %v", run.ID, err)
		}
	}
	seed(ch.OID, waveobj.Run{ID: "quick", Mode: jarvis.RunMode_Quick, CreatedTs: 1})
	seed(ch.OID, waveobj.Run{ID: "legacy", CreatedTs: 2})
	seed(ch.OID, waveobj.Run{ID: "orch", Mode: jarvis.RunMode_Orchestrator, DagORef: "dag-1", CreatedTs: 3})
	seed(ch.OID, waveobj.Run{ID: "plan-rev", Mode: jarvis.RunMode_Quick, StageRole: jarvis.UsageRole_PlanReviewer, CreatedTs: 4})
	seed(other.OID, waveobj.Run{ID: "elsewhere", Mode: jarvis.RunMode_Quick, CreatedTs: 50})
	const taskRuns = 6
	for i := range taskRuns {
		ts := int64(10 + i*10)
		seed(ch.OID, waveobj.Run{ID: fmt.Sprintf("worker-%d", i), Mode: jarvis.RunMode_Quick, DagORef: "dag-1", TaskId: "t-1", CreatedTs: ts})
		seed(ch.OID, waveobj.Run{ID: fmt.Sprintf("child-%d", i), Mode: jarvis.RunMode_Quick, ParentLeadORef: "tab:lead", CreatedTs: ts + 1})
		seed(ch.OID, waveobj.Run{ID: fmt.Sprintf("check-%d", i), Mode: jarvis.RunMode_Quick, StageRole: jarvis.UsageRole_BuilderCheck, CreatedTs: ts + 2})
		seed(ch.OID, waveobj.Run{ID: fmt.Sprintf("judge-%d", i), Mode: jarvis.RunMode_Quick, StageRole: jarvis.UsageRole_BrainstormJudge, CreatedTs: ts + 3})
		seed(ch.OID, waveobj.Run{ID: fmt.Sprintf("mini-%d", i), Mode: jarvis.RunMode_Quick, StageRole: jarvis.UsageRole_MiniJudge, CreatedTs: ts + 4})
	}
	idsOf := func(runs []*waveobj.Run) []string {
		var out []string
		for _, r := range runs {
			out = append(out, r.ID)
		}
		return out
	}
	cases := []struct {
		name string
		data wshrpc.CommandListChannelRunsData
		want []string
	}{
		{"top-level runs under the limit", wshrpc.CommandListChannelRunsData{Limit: 3}, []string{"plan-rev", "orch", "legacy"}},
		{"every top-level run", wshrpc.CommandListChannelRunsData{Limit: 0}, []string{"plan-rev", "orch", "legacy", "quick"}},
		{"with tasks, still no brainstorm session", wshrpc.CommandListChannelRunsData{Limit: 3, Tasks: true}, []string{"child-5", "worker-5", "child-4"}},
		{"from a time, its own moment included", wshrpc.CommandListChannelRunsData{From: 3}, []string{"plan-rev", "orch"}},
		{"to a time, its own moment included", wshrpc.CommandListChannelRunsData{To: 2}, []string{"legacy", "quick"}},
		{"between two times", wshrpc.CommandListChannelRunsData{From: 2, To: 3}, []string{"orch", "legacy"}},
		{"between two times, under the limit", wshrpc.CommandListChannelRunsData{From: 1, To: 3, Limit: 2}, []string{"orch", "legacy"}},
		{"between two times, with tasks", wshrpc.CommandListChannelRunsData{From: 4, To: 11, Tasks: true}, []string{"child-0", "worker-0", "plan-rev"}},
		{"between two times, with tasks, under the limit", wshrpc.CommandListChannelRunsData{From: 10, To: 31, Tasks: true, Limit: 3}, []string{"child-2", "worker-2", "child-1"}},
		{"between two times that hold only task runs", wshrpc.CommandListChannelRunsData{From: 10, To: 31}, nil},
	}
	for _, tt := range cases {
		tt.data.ChannelId = ch.OID
		rtn, err := ws.ListChannelRunsCommand(ctx, tt.data)
		if err != nil || !slices.Equal(idsOf(rtn.Runs), tt.want) {
			t.Errorf("%s: ListChannelRuns = %v err=%v, want %v", tt.name, idsOf(rtn.Runs), err, tt.want)
		}
	}
}

func TestGetRunCommandReadsOneRunInAnyChannel(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	ch, err := wstore.CreateChannel(ctx, "rpc-getrun", "/p")
	if err != nil {
		t.Fatalf("create channel: %v", err)
	}
	if err := wstore.AppendRun(ctx, ch.OID, waveobj.Run{ID: "r-one", Goal: "g", Status: "done", CreatedTs: 1}); err != nil {
		t.Fatalf("append run: %v", err)
	}
	run, err := ws.GetRunCommand(ctx, wshrpc.CommandGetRunData{RunId: "r-one"})
	if err != nil || run.ID != "r-one" || run.ChannelOID != ch.OID {
		t.Fatalf("GetRun = %+v err=%v, want r-one in %s", run, err, ch.OID)
	}
	if _, err := ws.GetRunCommand(ctx, wshrpc.CommandGetRunData{RunId: "r-missing"}); err == nil {
		t.Fatal("GetRun of an unknown id must fail")
	}
}

func TestGetAttentionCommandSeesAHeldLandInAnyChannel(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	ch, err := wstore.CreateChannel(ctx, "attn", "/p")
	if err != nil {
		t.Fatalf("create channel: %v", err)
	}
	run := waveobj.Run{
		ID: "r-held", Goal: "refactor auth", Status: "done", CreatedTs: 1, CompletedTs: 700,
		Land: &waveobj.RunLand{State: "held", Reason: "dirty"},
	}
	if err := wstore.AppendRun(ctx, ch.OID, run); err != nil {
		t.Fatalf("append run: %v", err)
	}

	rtn, err := ws.GetAttentionCommand(ctx)
	if err != nil {
		t.Fatalf("GetAttention: %v", err)
	}
	var found *wshrpc.AttentionItem
	for i := range rtn.Items {
		if rtn.Items[i].RunId == "r-held" && rtn.Items[i].Kind == "run-land-held" {
			found = &rtn.Items[i]
		}
	}
	if found == nil {
		t.Fatalf("held land not reported: %+v", rtn.Items)
	}
	if found.ChannelId != ch.OID || found.WaitingSince != 700 {
		t.Fatalf("wrong held-land item: %+v", *found)
	}
}

func TestCreateChannelCommandIsIdempotentPerProject(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	first, err := ws.CreateChannelCommand(ctx, wshrpc.CommandCreateChannelData{Name: "wave", ProjectPath: "/repo/wave"})
	if err != nil {
		t.Fatalf("first CreateChannelCommand: %v", err)
	}
	second, err := ws.CreateChannelCommand(ctx, wshrpc.CommandCreateChannelData{Name: "wave again", ProjectPath: "/repo/wave/"})
	if err != nil {
		t.Fatalf("second CreateChannelCommand: %v", err)
	}
	if second.OID != first.OID {
		t.Fatalf("second create made a new channel %s, want the existing %s", second.OID, first.OID)
	}
	// the existing channel is returned as it stands: a second create does not rename it
	if second.Name != "wave" {
		t.Fatalf("second create renamed the channel to %q, want %q", second.Name, "wave")
	}
}

func TestCreateChannelCommandStillCreatesWithoutAProject(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	a, err := ws.CreateChannelCommand(ctx, wshrpc.CommandCreateChannelData{Name: "scratch one"})
	if err != nil {
		t.Fatalf("first: %v", err)
	}
	b, err := ws.CreateChannelCommand(ctx, wshrpc.CommandCreateChannelData{Name: "scratch two"})
	if err != nil {
		t.Fatalf("second: %v", err)
	}
	if a.OID == b.OID {
		t.Fatalf("two pathless channels collapsed onto %s; a pathless channel is not a project", a.OID)
	}
}

func channelsAt(t *testing.T, path string) int {
	t.Helper()
	chans, err := wstore.GetChannels(context.Background())
	if err != nil {
		t.Fatalf("GetChannels: %v", err)
	}
	n := 0
	for _, ch := range chans {
		if wstore.MatchChannelAtPath([]*waveobj.Channel{ch}, path) != nil {
			n++
		}
	}
	return n
}

func TestSyncProjectChannelsGivesEachRegisteredProjectOneChannel(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	existing, err := ws.CreateChannelCommand(ctx, wshrpc.CommandCreateChannelData{Name: "ran-before", ProjectPath: "/sync/ran-before"})
	if err != nil {
		t.Fatalf("seed channel: %v", err)
	}
	projects := map[string]wconfig.ProjectKeywords{
		"ran-before": {Path: "/sync/ran-before"},
		"never-ran":  {Path: "/sync/never-ran"},
		"no-path":    {},
	}

	SyncProjectChannels(ctx, projects)
	SyncProjectChannels(ctx, projects) // the watcher fires on every config change, so it must be idempotent

	if n := channelsAt(t, "/sync/never-ran"); n != 1 {
		t.Fatalf("never-ran has %d channels, want 1", n)
	}
	if n := channelsAt(t, "/sync/ran-before"); n != 1 {
		t.Fatalf("ran-before has %d channels, want 1 (the existing one)", n)
	}
	got, err := wstore.ChannelAtPath(ctx, "/sync/ran-before")
	if err != nil || got == nil || got.OID != existing.OID {
		t.Fatalf("ran-before's channel = %v (err %v), want the existing %s", got, err, existing.OID)
	}
	created, err := wstore.ChannelAtPath(ctx, "/sync/never-ran")
	if err != nil || created == nil || created.Name != "never-ran" {
		t.Fatalf("never-ran's channel = %v (err %v), want one named after the project", created, err)
	}
}

// A run's update can follow the delete of its channel: there is no row left to send, and no panic.
func TestSendWaveObjUpdateForADeletedRowDoesNothing(t *testing.T) {
	ctx := context.Background()
	ch, err := wstore.CreateChannel(ctx, "deleted-before-update", t.TempDir())
	if err != nil {
		t.Fatalf("CreateChannel: %v", err)
	}
	if err := wstore.DeleteChannel(ctx, ch.OID); err != nil {
		t.Fatalf("DeleteChannel: %v", err)
	}
	wcore.SendWaveObjUpdate(waveobj.MakeORef(waveobj.OType_Channel, ch.OID))
}

func TestPostChannelMessageCommandStoresItsData(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	ch, err := wstore.CreateChannel(ctx, "post-data", "")
	if err != nil {
		t.Fatalf("create channel: %v", err)
	}
	const card = `{"askId":"ask-1"}`
	if _, err := ws.PostChannelMessageCommand(ctx, wshrpc.CommandPostChannelMessageData{
		ChannelId: ch.OID, Kind: "jarvis-answered", Author: "jarvis", Text: "Answered", Data: card,
	}); err != nil {
		t.Fatalf("post: %v", err)
	}
	msgs, err := wstore.GetChannelMessages(ctx, ch.OID, 0, 0)
	if err != nil {
		t.Fatalf("read back: %v", err)
	}
	if len(msgs) != 1 || msgs[0].Data != card {
		t.Fatalf("data not stored as given: %+v", msgs)
	}
	if _, err := ws.PostChannelMessageCommand(ctx, wshrpc.CommandPostChannelMessageData{
		ChannelId: ch.OID, Kind: "jarvis-answered", Author: "jarvis", Text: "Answered", Data: "{not json",
	}); err == nil {
		t.Fatal("data that is not JSON must be refused")
	}
}
