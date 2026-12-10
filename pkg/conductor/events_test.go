// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

type postedLine struct{ effort, line string }

// capturePosts replaces Post for the test and returns the lines it is handed.
func capturePosts(t *testing.T) chan postedLine {
	t.Helper()
	posted := make(chan postedLine, 16)
	prev := Post
	Post = func(ctx context.Context, effortOID, line string) { posted <- postedLine{effortOID, line} }
	t.Cleanup(func() { Post = prev })
	return posted
}

// expectPosts reads want lines in any order, then fails on any further line.
func expectPosts(t *testing.T, posted chan postedLine, want ...postedLine) {
	t.Helper()
	missing := map[postedLine]int{}
	for _, w := range want {
		missing[w]++
	}
	for range want {
		select {
		case got := <-posted:
			if missing[got] == 0 {
				t.Fatalf("unexpected post %+v; want %+v", got, want)
			}
			missing[got]--
		case <-time.After(5 * time.Second):
			t.Fatalf("missing posts; want %+v", want)
		}
	}
	select {
	case got := <-posted:
		t.Fatalf("unexpected extra post %+v", got)
	case <-time.After(200 * time.Millisecond):
	}
}

func seedEffort(t *testing.T, autonomy *waveobj.EffortAutonomy) string {
	t.Helper()
	e := &waveobj.Effort{Title: "init", Autonomy: autonomy}
	if err := effortstore.Create(context.Background(), e); err != nil {
		t.Fatal(err)
	}
	return e.OID
}

func seedRun(t *testing.T, channelId, mode string, ref *waveobj.RunEffortRef, land *waveobj.RunLand) string {
	t.Helper()
	runId := uuid.NewString()
	if err := wstore.AppendRun(context.Background(), channelId, waveobj.Run{ID: runId, Mode: mode, EffortRef: ref, Land: land}); err != nil {
		t.Fatal(err)
	}
	return runId
}

func publishRunEvent(t *testing.T, channelId, runId, kind string, detail map[string]any) {
	t.Helper()
	raw, err := json.Marshal(detail)
	if err != nil {
		t.Fatal(err)
	}
	wps.Broker.Publish(wps.WaveEvent{
		Event: wps.Event_RunEvent,
		Data: wshrpc.RunEventData{ChannelId: channelId, RunId: runId,
			Event: waveobj.RunEvent{RunID: runId, ChannelID: channelId, Kind: kind, Detail: raw}},
	})
}

func TestRunOutcomesPostToTheConductor(t *testing.T) {
	t.Cleanup(effortstore.UseRootForTest(t.TempDir()))
	registerOnce.Do(registerEvents)
	ch, err := wstore.CreateChannel(context.Background(), "events", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	auto := seedEffort(t, &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto})
	done := seedEffort(t, &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done})
	ordinary := seedEffort(t, nil)

	type ev struct {
		kind   string
		detail map[string]any
	}
	orch, quick := jarvis.RunMode_Orchestrator, jarvis.RunMode_Quick
	cases := []struct {
		name   string
		effort string
		mode   string
		chunk  string
		land   *waveobj.RunLand
		events []ev
		want   string // after "initiative: run <id8> "; "" posts nothing
	}{
		{"landed", auto, orch, "Parser", nil, []ev{{waveobj.RunEventKindLanded, map[string]any{"commit": "abc"}}}, `landed (chunk "Parser")`},
		{"held", auto, orch, "Parser", &waveobj.RunLand{State: "held", Reason: "final stage failed"}, []ev{{waveobj.RunEventKindLandHeld, map[string]any{"reason": "final stage failed"}}}, `held: final stage failed (chunk "Parser")`},
		// arc lands these by itself once the checkout frees, so a retry from the conductor would run the chunk twice
		{"held on a busy checkout", auto, orch, "Parser", &waveobj.RunLand{State: "held", Busy: true}, []ev{{waveobj.RunEventKindLandHeld, map[string]any{"reason": "project checkout is busy", "busy": true}}}, ""},
		{"held on a dirty checkout", auto, orch, "Parser", &waveobj.RunLand{State: "held", Dirty: true}, []ev{{waveobj.RunEventKindLandHeld, map[string]any{"reason": "checkout is dirty", "dirty": true}}}, ""},
		// a land retry under way has already cleared the run's flags, so the hold is read from its event
		{"busy hold read after its retry started", auto, orch, "Parser", &waveobj.RunLand{State: "pending"}, []ev{{waveobj.RunEventKindLandHeld, map[string]any{"reason": "project checkout is busy", "busy": true}}}, ""},
		{"run without a chunk", auto, orch, "", nil, []ev{{waveobj.RunEventKindLanded, nil}}, `landed`},
		{"cancelled dag run says it once", auto, orch, "Lexer", nil, []ev{
			{waveobj.RunEventKindDagCancelled, map[string]any{"source": "cancel"}},
			{waveobj.RunEventKindRunCancelled, nil},
		}, `cancelled (chunk "Lexer")`},
		{"quick run completed", auto, quick, "Docs", nil, []ev{{waveobj.RunEventKindPhaseComplete, map[string]any{"commit": "abc"}}}, `done (chunk "Docs")`},
		{"quick worker exited", auto, quick, "Docs", nil, []ev{{waveobj.RunEventKindWorkerExited, map[string]any{"reason": "worker exited before completing its phase"}}}, `failed: worker exited before completing its phase (chunk "Docs")`},
		{"orchestrator phase completes", auto, orch, "Parser", nil, []ev{{waveobj.RunEventKindPhaseComplete, nil}}, ""},
		{"orchestrator worker exit", auto, orch, "Parser", nil, []ev{{waveobj.RunEventKindWorkerExited, nil}}, ""},
		{"orchestrator lead exited", auto, orch, "Parser", nil, []ev{{waveobj.RunEventKindLeadExited, map[string]any{"reason": "lead exited before submitting a plan"}}}, `failed: lead exited before submitting a plan (chunk "Parser")`},
		{"an event the conductor is not woken for", auto, orch, "Parser", nil, []ev{{waveobj.RunEventKindTaskDone, nil}}, ""},
		{"ordinary initiative", ordinary, orch, "Parser", nil, []ev{{waveobj.RunEventKindLanded, nil}}, ""},
		{"finished initiative", done, orch, "Parser", nil, []ev{{waveobj.RunEventKindLanded, nil}}, ""},
	}
	// every case runs on its own run, and a post names its run, so one quiet window at the end catches a
	// stray or doubled post from any case
	posted := capturePosts(t)
	var want []postedLine
	for _, c := range cases {
		runId := seedRun(t, ch.OID, c.mode, &waveobj.RunEffortRef{EffortOID: c.effort, ChunkLabel: c.chunk}, c.land)
		for _, e := range c.events {
			publishRunEvent(t, ch.OID, runId, e.kind, e.detail)
		}
		if c.want != "" {
			want = append(want, postedLine{c.effort, "initiative: run " + runId[:8] + " " + c.want})
		}
	}
	// a run with no initiative posts nothing
	noInitiative := seedRun(t, ch.OID, jarvis.RunMode_Orchestrator, nil, nil)
	publishRunEvent(t, ch.OID, noInitiative, waveobj.RunEventKindLanded, nil)
	// a quick run on its own branch is told by its land, not by its worker's complete as well
	onBranch := uuid.NewString()
	if err := wstore.AppendRun(context.Background(), ch.OID, waveobj.Run{ID: onBranch, Mode: quick, LandPath: t.TempDir(),
		EffortRef: &waveobj.RunEffortRef{EffortOID: auto, ChunkLabel: "Docs"}}); err != nil {
		t.Fatal(err)
	}
	publishRunEvent(t, ch.OID, onBranch, waveobj.RunEventKindPhaseComplete, nil)
	publishRunEvent(t, ch.OID, onBranch, waveobj.RunEventKindLanded, nil)
	want = append(want, postedLine{auto, "initiative: run " + onBranch[:8] + ` landed (chunk "Docs")`})
	expectPosts(t, posted, want...)
}
