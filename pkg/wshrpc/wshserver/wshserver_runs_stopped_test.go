// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// seedQuickRunTab stores a quick run whose worker's tab is open in its own workspace, with no process behind it.
func seedQuickRunTab(t *testing.T, stageRole string) (string, waveobj.Run, string) {
	t.Helper()
	ctx := context.Background()
	ch, err := wstore.CreateChannel(ctx, "quick-stopped", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	wsId, tabId, blockId := uuid.NewString(), uuid.NewString(), uuid.NewString()
	for _, obj := range []waveobj.WaveObj{
		&waveobj.Workspace{OID: wsId, TabIds: []string{tabId}, Meta: waveobj.MetaMapType{}},
		&waveobj.Tab{OID: tabId, BlockIds: []string{blockId}, Meta: waveobj.MetaMapType{}},
		&waveobj.Block{OID: blockId, ParentORef: "tab:" + tabId, Meta: waveobj.MetaMapType{}},
	} {
		if err := wstore.DBInsert(ctx, obj); err != nil {
			t.Fatal(err)
		}
	}
	run := jarvis.NewRun("fix it", wsId, ch.ProjectPath, nil, jarvis.RunMode_Quick, jarvis.QuickPlaybook(), 1)
	run.StageRole = stageRole
	run.Phases[0].WorkerOrefs = []string{"tab:" + tabId}
	if err := wstore.AppendRun(ctx, ch.OID, run); err != nil {
		t.Fatal(err)
	}
	return ch.OID, run, tabId
}

func tabOpen(t *testing.T, tabId string) bool {
	t.Helper()
	tab, err := wstore.DBGet[*waveobj.Tab](context.Background(), tabId)
	if err != nil {
		t.Fatal(err)
	}
	return tab != nil
}

func TestCancelledQuickRunsTabClosesAtOnce(t *testing.T) {
	for _, tc := range []struct {
		name, stageRole string
		stopped         bool // the worker had exited and its phase failed before the cancel
		open            bool
	}{
		{"its worker stopped unfinished", "", true, false},
		{"its worker still going", "", false, false},
		// a judge's block closes with its process
		{"a judge session", jarvis.UsageRole_MiniJudge, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			channelId, run, tabId := seedQuickRunTab(t, tc.stageRole)
			if tc.stopped {
				if err := wstore.UpdateRun(ctx, channelId, run.ID, func(r *waveobj.Run) error {
					next, err := jarvis.FailPhase(*r, 0, 2)
					*r = next
					return err
				}); err != nil {
					t.Fatal(err)
				}
			}
			if err := (&WshServer{}).CancelRunCommand(ctx, wshrpc.CommandCancelRunData{ChannelId: channelId, RunId: run.ID}); err != nil {
				t.Fatal(err)
			}
			if open := tabOpen(t, tabId); open != tc.open {
				t.Fatalf("tab open = %v after the cancel, want %v", open, tc.open)
			}
			if got, err := wstore.GetRun(ctx, channelId, run.ID); err != nil || got.Status != jarvis.RunStatus_Cancelled {
				t.Fatalf("run = %+v, %v, want cancelled", got, err)
			}
		})
	}
}

// the worker's exit closes a done run's tab; one that was gone before the completion has no exit left to do it
func TestCompleteClosesTheTabOfAQuickWorkerAlreadyGone(t *testing.T) {
	channelId, run, tabId := seedQuickRunTab(t, "")
	if err := (&WshServer{}).AdvanceRunCommand(context.Background(), wshrpc.CommandAdvanceRunData{
		ChannelId: channelId, RunId: run.ID, PhaseIdx: 0, Action: jarvis.RunAction_Complete,
	}); err != nil {
		t.Fatal(err)
	}
	if tabOpen(t, tabId) {
		t.Fatal("the tab of a done run whose worker is gone stays open")
	}
}
