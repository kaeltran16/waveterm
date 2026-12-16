// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// seedWindows is a client with a window on each workspace, in order.
func seedWindows(t *testing.T, workspaceIds ...string) {
	t.Helper()
	ctx := context.Background()
	client := &waveobj.Client{OID: uuid.NewString()}
	insert := func(obj waveobj.WaveObj) {
		t.Helper()
		if err := wstore.DBInsert(ctx, obj); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { wstore.DBDelete(ctx, obj.GetOType(), waveobj.GetOID(obj)) })
	}
	for _, ws := range workspaceIds {
		win := &waveobj.Window{OID: uuid.NewString(), WorkspaceId: ws}
		insert(win)
		client.WindowIds = append(client.WindowIds, win.OID)
	}
	insert(client)
}

func TestRemoteInitiativeWithTheConductorClosed(t *testing.T) {
	cases := []struct {
		action, from, to string
		wantLine         string // "" when no new conductor starts
	}{
		{"keepgoing", waveobj.EffortAuto_CheckIn, waveobj.EffortAuto_Auto, "initiative: check-in: keep going"},
		{"stop", waveobj.EffortAuto_CheckIn, waveobj.EffortAuto_Stopped, "initiative: check-in: stop"},
		{"ack", waveobj.EffortAuto_Done, waveobj.EffortAuto_Done, ""},
	}
	for _, c := range cases {
		t.Run(c.action, func(t *testing.T) {
			starts, posted := stubConductor(t, nil)
			if c.wantLine != "" {
				// ack is left without a window: it opens nothing, so it needs none
				seedWindows(t, "ws-first", "ws-second")
			}
			closed := "tab:" + uuid.NewString()
			e := autoEffort(t, waveobj.EffortAutonomy{State: c.from, Conductor: closed, Harness: "pi"}, 1)
			if err := RemoteInitiative(context.Background(), "effort:"+e.OID, c.action); err != nil {
				t.Fatal(err)
			}
			a := mustEffort(t, e.OID).Autonomy
			if a.State != c.to || a.Acked != (c.action == "ack") {
				t.Fatalf("autonomy = %+v, want state %s", a, c.to)
			}
			if c.wantLine == "" {
				if len(*starts) != 0 || len(*posted) != 0 || a.Conductor != closed {
					t.Fatalf("starts %+v, posted %q, conductor %q", *starts, *posted, a.Conductor)
				}
				return
			}
			if !slices.Equal(*starts, []conductorStart{{e.OID, "ws-first", "pi"}}) || a.Conductor == closed {
				t.Fatalf("starts %+v, conductor %q", *starts, a.Conductor)
			}
			if !slices.Equal(*posted, []string{c.wantLine}) {
				t.Fatalf("posted %q", *posted)
			}
		})
	}
}

func TestRemoteInitiativeRefusals(t *testing.T) {
	starts, posted := stubConductor(t, nil)
	ordinary := &waveobj.Effort{Title: "Ordinary"}
	if err := effortstore.Create(context.Background(), ordinary); err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, ordinary.OID)
	auto := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, 1).OID
	paused := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto}, 1).OID
	gone := uuid.NewString()
	cases := []struct {
		name, oid, action string
		wantState         bool
	}{
		{"answered at the desk meanwhile", auto, "keepgoing", true},
		{"not finished", auto, "ack", true},
		// the desk's Stop takes both; the phone's only answers a check-in
		{"a stop once the check-in was answered", auto, "stop", true},
		{"a stop while paused", paused, "stop", true},
		{"continue", gone, "continue", false},
		{"no longer autonomous", ordinary.OID, "stop", true},
		{"gone", gone, "stop", true},
		// a missing initiative would read as ErrState, so these show the action is refused before it is read
		{"pause", gone, "pause", false},
		{"start", gone, "start", false},
		{"no action", gone, "", false},
		{"an action its state takes", auto, "pause", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := RemoteInitiative(context.Background(), c.oid, c.action)
			if err == nil || errors.Is(err, effortauto.ErrState) != c.wantState {
				t.Fatalf("err = %v, want ErrState %v", err, c.wantState)
			}
		})
	}
	if a := mustEffort(t, auto).Autonomy; a.State != waveobj.EffortAuto_Auto || len(*starts) != 0 || len(*posted) != 0 {
		t.Fatalf("refusals left state %s, starts %+v, posted %q", a.State, *starts, *posted)
	}
	if a := mustEffort(t, paused).Autonomy; a.State != waveobj.EffortAuto_Paused {
		t.Fatalf("a refused stop left state %s", a.State)
	}
}
