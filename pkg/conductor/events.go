// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"sync"

	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const runIdLen = 8

// cancelPosted holds the runs already told cancelled: cancelling a dag run records both dag-cancelled and
// run-cancelled, and the conductor is owed one line.
var cancelPosted sync.Map

// registerEvents subscribes to the run outcomes the conductor is woken for.
func registerEvents() {
	wps.Broker.AddListener(wps.Event_RunEvent, func(ev wps.WaveEvent) {
		noteRunEvent(context.Background(), ev)
	})
}

// noteRunEvent posts a run's landing, hold or cancel to the conductor of the autonomous initiative it works for.
func noteRunEvent(ctx context.Context, ev wps.WaveEvent) {
	var data wshrpc.RunEventData
	if err := utilfn.ReUnmarshal(&data, ev.Data); err != nil {
		log.Printf("conductor: reading run event: %v", err)
		return
	}
	outcome := runOutcome(data.Event)
	if outcome == "" && !tickedChunks(data.Event.Kind) {
		return
	}
	run, err := wstore.GetRun(ctx, data.ChannelId, data.RunId)
	if err != nil {
		log.Printf("conductor: run event %s: %v", data.Event.Kind, err)
		return
	}
	if run.EffortRef == nil || run.EffortRef.EffortOID == "" {
		return
	}
	effortOID := effortstore.BareOID(run.EffortRef.EffortOID)
	e, err := effortstore.Get(ctx, effortOID)
	if err != nil {
		log.Printf("conductor: run %s event %s: %v", run.ID, data.Event.Kind, err)
		return
	}
	if e.Autonomy == nil || e.Autonomy.State == waveobj.EffortAuto_Done {
		return
	}
	// before the run's own line, so the conductor reads the land in a state that lets it go on
	if tickedChunks(data.Event.Kind) {
		clearCheckIn(ctx, effortOID)
	}
	if outcome == "" {
		return
	}
	if quickOnly(data.Event.Kind) && run.Mode != jarvis.RunMode_Quick {
		return
	}
	// arc lands a run held only by a busy or dirty checkout by itself, so the conductor's retry would run the chunk
	// twice; its landed line comes when the checkout frees
	if data.Event.Kind == waveobj.RunEventKindLandHeld && heldByCheckout(data.Event) {
		return
	}
	// a quick run on its own branch lands as any run does, and its land is its outcome
	if data.Event.Kind == waveobj.RunEventKindPhaseComplete && run.LandPath != "" {
		return
	}
	if isCancel(data.Event.Kind) {
		if _, told := cancelPosted.LoadOrStore(run.ID, struct{}{}); told {
			return
		}
	}
	line := fmt.Sprintf("initiative: run %s %s", shortRunId(run.ID), outcome)
	if run.EffortRef.ChunkLabel != "" {
		line += fmt.Sprintf(" (chunk %q)", run.EffortRef.ChunkLabel)
	}
	Post(ctx, effortOID, line)
}

// runOutcome is the line's outcome for a run event the conductor is woken for, "" for any other. A quick run with
// no branch of its own has no land: its worker's complete is its end, and its worker's exit its failure. A lead that
// exited ends any run: nothing else lands or fails it.
func runOutcome(ev waveobj.RunEvent) string {
	switch {
	case ev.Kind == waveobj.RunEventKindLanded:
		return "landed"
	case ev.Kind == waveobj.RunEventKindLandHeld:
		return withReason("held", ev)
	case ev.Kind == waveobj.RunEventKindPhaseComplete:
		return "done"
	case ev.Kind == waveobj.RunEventKindWorkerExited || ev.Kind == waveobj.RunEventKindLeadExited:
		return withReason("failed", ev)
	case isCancel(ev.Kind):
		return "cancelled"
	}
	return ""
}

// tickedChunks reports an event that follows the engine's ticks of the chunks a run built: its land, or the end of its
// final stage for a run with no tree to land.
func tickedChunks(kind string) bool {
	return kind == waveobj.RunEventKindLanded || kind == waveobj.RunEventKindFinalEnded
}

// errCheckInStays abandons an initiative update that clears no check-in, so its file is not rewritten.
var errCheckInStays = errors.New("no check-in to clear")

// clearCheckIn clears the initiative's check-in when the chunks no longer hold it up, and tells its conductor.
func clearCheckIn(ctx context.Context, effortOID string) {
	var line string
	err := effortstore.Update(ctx, effortOID, func(e *waveobj.Effort) error {
		if line = effortauto.ClearCheckIn(e, nowMs()); line == "" {
			return errCheckInStays
		}
		return nil
	})
	if errors.Is(err, errCheckInStays) {
		return
	}
	if err != nil {
		log.Printf("conductor: clearing the check-in of initiative %s: %v", effortOID, err)
		return
	}
	Post(ctx, effortOID, line)
}

// quickOnly is an outcome only a quick run is woken for: an orchestrator run completes phases too, and its land is
// its outcome.
func quickOnly(kind string) bool {
	return kind == waveobj.RunEventKindPhaseComplete || kind == waveobj.RunEventKindWorkerExited
}

// withReason appends the event's reason detail to the outcome, when it has one.
func withReason(outcome string, ev waveobj.RunEvent) string {
	var detail struct {
		Reason string `json:"reason"`
	}
	if len(ev.Detail) > 0 {
		if err := json.Unmarshal(ev.Detail, &detail); err != nil {
			log.Printf("conductor: %s detail of run %s: %v", ev.Kind, ev.RunID, err)
		}
	}
	if detail.Reason == "" {
		return outcome
	}
	return outcome + ": " + detail.Reason
}

// heldByCheckout reports a land hold made only by a busy or dirty checkout. It reads the event, not the run's
// current land: a retry that starts before the event is handled has already cleared the run's flags.
func heldByCheckout(ev waveobj.RunEvent) bool {
	var detail struct {
		Busy  bool `json:"busy"`
		Dirty bool `json:"dirty"`
	}
	if len(ev.Detail) > 0 {
		if err := json.Unmarshal(ev.Detail, &detail); err != nil {
			log.Printf("conductor: %s detail of run %s: %v", ev.Kind, ev.RunID, err)
		}
	}
	return detail.Busy || detail.Dirty
}

func isCancel(kind string) bool {
	return kind == waveobj.RunEventKindRunCancelled || kind == waveobj.RunEventKindDagCancelled
}

func shortRunId(id string) string {
	if len(id) > runIdLen {
		return id[:runIdLen]
	}
	return id
}
