// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/wps"
)

func TestPublishEventKeepsPermissionMode(t *testing.T) {
	const bypass = "bypassPermissions"
	stop := baseds.AgentStatusData{Agent: "claude", State: baseds.AgentState_Idle, Hook: baseds.AgentHook_Stop, PermissionMode: bypass}
	notification := baseds.AgentStatusData{Agent: "claude", State: baseds.AgentState_Idle, Hook: baseds.AgentHook_Notification,
		NotificationType: "idle_prompt", Cwd: "/repo", Title: "a title"}
	with := func(d baseds.AgentStatusData, edit func(*baseds.AgentStatusData)) baseds.AgentStatusData {
		edit(&d)
		return d
	}
	tests := []struct {
		name     string
		earlier  []baseds.AgentStatusData
		report   baseds.AgentStatusData
		wantMode string
	}{
		{"a notification takes the mode of the stop before it", []baseds.AgentStatusData{stop}, notification, bypass},
		{"a mode kept once is kept by the next report too", []baseds.AgentStatusData{stop, notification}, notification, bypass},
		{"a report with its own mode keeps it",
			[]baseds.AgentStatusData{stop}, with(notification, func(d *baseds.AgentStatusData) { d.PermissionMode = "plan" }), "plan"},
		{"nothing from a status that ended its session",
			[]baseds.AgentStatusData{with(stop, func(d *baseds.AgentStatusData) { d.Ended = true })}, notification, ""},
		{"nothing from another harness",
			[]baseds.AgentStatusData{with(stop, func(d *baseds.AgentStatusData) { d.Agent = "pi" })}, notification, ""},
		{"nothing when no mode was known",
			[]baseds.AgentStatusData{with(stop, func(d *baseds.AgentStatusData) { d.PermissionMode = "" })}, notification, ""},
		{"nothing when the session reported before", nil, notification, ""},
		{"the mod's idle after an interrupt takes the mode of the stop before it",
			[]baseds.AgentStatusData{stop}, baseds.AgentStatusData{Agent: "claude", State: baseds.AgentState_Idle}, bypass},
		{"a notification after the mod's idle still has the mode",
			[]baseds.AgentStatusData{stop, {Agent: "claude", State: baseds.AgentState_Idle}}, notification, bypass},
		{"a usage-only event is left alone",
			[]baseds.AgentStatusData{stop}, baseds.AgentStatusData{Usage: &baseds.AgentUsage{ContextPct: 12}}, ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			blockId := uuid.NewString()
			oref := blockORef(blockId)
			ts := int64(1_000_000)
			publish := func(d baseds.AgentStatusData) {
				ts += 120_000
				d.ORef, d.Ts = oref, ts
				publishEvent(ctx, wps.WaveEvent{Event: wps.Event_AgentStatus, Scopes: []string{oref}, Persist: 1, Data: d})
			}
			for _, d := range tc.earlier {
				publish(d)
			}
			publish(tc.report)

			history := wps.Broker.ReadEventHistory(wps.Event_AgentStatus, oref, 1)
			if len(history) != 1 {
				t.Fatalf("retained %d statuses, want 1", len(history))
			}
			var got baseds.AgentStatusData
			if err := utilfn.ReUnmarshal(&got, history[0].Data); err != nil {
				t.Fatalf("decoding the retained status: %v", err)
			}
			want := tc.report
			want.ORef, want.Ts, want.PermissionMode = oref, ts, tc.wantMode
			if got.Usage != nil {
				if got.Usage.ContextPct != want.Usage.ContextPct {
					t.Fatalf("usage = %+v, want %+v", got.Usage, want.Usage)
				}
				got.Usage, want.Usage = nil, nil
			}
			if got != want {
				t.Fatalf("published %+v, want %+v", got, want)
			}
			if tc.report.State == "" {
				return
			}
			if latest := orchestrate.LatestAgentStatus(blockId, uuid.NewString()); latest.PermissionMode != tc.wantMode {
				t.Fatalf("LatestAgentStatus mode = %q, want %q", latest.PermissionMode, tc.wantMode)
			}
		})
	}
}

// arc's own start-of-process status goes straight to the broker, never through publishEvent, so it carries no mode
func TestStartOfProcessStatusCarriesNoMode(t *testing.T) {
	blockId := uuid.NewString()
	oref := blockORef(blockId)
	publishEvent(context.Background(), wps.WaveEvent{Event: wps.Event_AgentStatus, Scopes: []string{oref}, Persist: 1,
		Data: baseds.AgentStatusData{ORef: oref, Ts: 1_000_000, Agent: "claude", State: baseds.AgentState_Idle,
			Hook: baseds.AgentHook_Stop, PermissionMode: "bypassPermissions"}})
	wps.Broker.Publish(blockcontroller.AgentStatusEvent(blockId, baseds.AgentState_Working, "claude", 1_200_000))

	if latest := orchestrate.LatestAgentStatus(blockId, uuid.NewString()); latest.PermissionMode != "" {
		t.Fatalf("LatestAgentStatus mode = %q, want none", latest.PermissionMode)
	}
}
