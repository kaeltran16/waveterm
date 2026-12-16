// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// what each close does is conductor.TestClosingTheConductorsTab's; this is what the window hears of it
func TestConductorCloseCheck(t *testing.T) {
	ctx := context.Background()
	check := func(t *testing.T, tabId string) wshrpc.CommandConductorCloseCheckRtnData {
		t.Helper()
		rtn, err := (&WshServer{}).ConductorCloseCheckCommand(ctx, wshrpc.CommandConductorCloseCheckData{TabId: tabId})
		if err != nil {
			t.Fatal(err)
		}
		return *rtn
	}
	states := []struct{ state, outcome, after string }{
		{waveobj.EffortAuto_Auto, "runs-on", waveobj.EffortAuto_Auto},
		{waveobj.EffortAuto_Kickoff, "pauses", waveobj.EffortAuto_Paused},
		{waveobj.EffortAuto_Review, "stays", waveobj.EffortAuto_Review},
	}
	for _, c := range states {
		t.Run(c.state, func(t *testing.T) {
			e := autoEffort(t, waveobj.EffortAutonomy{State: c.state}, 1)
			tabId := e.Autonomy.Conductor[len("tab:"):]
			wsId := seedWorkspace(t, tabId)
			if got, want := check(t, tabId), (wshrpc.CommandConductorCloseCheckRtnData{Outcome: c.outcome, State: c.state}); got != want {
				t.Fatalf("answered %+v, want %+v", got, want)
			}
			if a := mustEffort(t, e.OID).Autonomy; a.State != c.state || a.Conductor != e.Autonomy.Conductor {
				t.Fatalf("asking changed the initiative to %+v", a)
			}
			if _, err := wcore.DeleteTab(ctx, wsId, tabId, false); err != nil {
				t.Fatal(err)
			}
			if a := mustEffort(t, e.OID).Autonomy; a.State != c.after || a.Conductor != "" {
				t.Fatalf("the close left state %s, conductor %q; want %s and none", a.State, a.Conductor, c.after)
			}
		})
	}

	ordinary, _ := seedConductorTab(t, "", waveobj.MetaMapType{})
	deleted, _ := seedConductorTab(t, uuid.NewString(), nil)
	for name, tabId := range map[string]string{"an ordinary agent": ordinary, "a deleted initiative's conductor": deleted, "a tab already gone": uuid.NewString()} {
		t.Run(name, func(t *testing.T) {
			if got, want := check(t, tabId), (wshrpc.CommandConductorCloseCheckRtnData{Outcome: "none"}); got != want {
				t.Fatalf("answered %+v, want %+v", got, want)
			}
		})
	}
}
