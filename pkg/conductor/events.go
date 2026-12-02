// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"sync"

	"github.com/wavetermdev/waveterm/pkg/effortstore"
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
	if outcome == "" {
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

// runOutcome is the line's outcome for a run event the conductor is woken for, "" for any other.
func runOutcome(ev waveobj.RunEvent) string {
	switch {
	case ev.Kind == waveobj.RunEventKindLanded:
		return "landed"
	case ev.Kind == waveobj.RunEventKindLandHeld:
		var detail struct {
			Reason string `json:"reason"`
		}
		if len(ev.Detail) > 0 {
			if err := json.Unmarshal(ev.Detail, &detail); err != nil {
				log.Printf("conductor: land-held detail of run %s: %v", ev.RunID, err)
			}
		}
		if detail.Reason == "" {
			return "held"
		}
		return "held: " + detail.Reason
	case isCancel(ev.Kind):
		return "cancelled"
	}
	return ""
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
