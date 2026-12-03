// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

func TestRegroundNamesTheInitiativeForAHandedOffClaudeConductor(t *testing.T) {
	for _, harness := range []string{"", "claude"} {
		t.Run("harness "+harness, func(t *testing.T) {
			ctx := context.Background()
			oid := uuid.NewString()
			tabId, block := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid})
			kickoff := "C:/vault/efforts/" + oid + "/kickoff.md"
			if err := effortstore.Create(ctx, &waveobj.Effort{OID: oid, Title: "Ship the widget", Autonomy: &waveobj.EffortAutonomy{
				State: waveobj.EffortAuto_Auto, Conductor: "tab:" + tabId, Harness: harness, Kickoff: kickoff,
			}}); err != nil {
				t.Fatal(err)
			}
			got := Reground(ctx, block)
			for _, want := range []string{"Ship the widget", oid, kickoff, conductorSkill, "wsh effort show " + oid + " --brief"} {
				if !strings.Contains(got, want) {
					t.Errorf("reground text lacks %q:\n%s", want, got)
				}
			}
		})
	}
}

func TestRegroundIsEmptyOutsideAHandedOffClaudeConductor(t *testing.T) {
	handedOff := func(conductorTab string) *waveobj.EffortAutonomy {
		return &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Conductor: "tab:" + conductorTab, Kickoff: "C:/k.md"}
	}
	cases := []struct {
		name string
		// seed makes the case's tabs and initiative and returns the block asking
		seed func(t *testing.T, oid string) string
	}{
		{"an ordinary agent's block", func(t *testing.T, oid string) string {
			_, block := seedTab(t, waveobj.MetaMapType{})
			return block
		}},
		{"a worker of a conductor", func(t *testing.T, oid string) string {
			tabId, _ := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid})
			createEffort(t, oid, handedOff(tabId))
			_, block := seedTab(t, waveobj.MetaMapType{agentworker.MetaParentTab: tabId})
			return block
		}},
		{"a stale tab of a replaced conductor", func(t *testing.T, oid string) string {
			_, block := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid})
			createEffort(t, oid, handedOff(uuid.NewString()))
			return block
		}},
		{"a conductor still in the kickoff", func(t *testing.T, oid string) string {
			tabId, block := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid})
			createEffort(t, oid, &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff, Conductor: "tab:" + tabId})
			return block
		}},
		{"a pi conductor", func(t *testing.T, oid string) string {
			tabId, block := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid})
			a := handedOff(tabId)
			a.Harness = "pi"
			createEffort(t, oid, a)
			return block
		}},
		{"an initiative that is gone", func(t *testing.T, oid string) string {
			_, block := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid})
			return block
		}},
		{"an initiative that left the mode", func(t *testing.T, oid string) string {
			_, block := seedTab(t, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid})
			createEffort(t, oid, nil)
			return block
		}},
		{"not a block", func(t *testing.T, oid string) string { return "tab:" + uuid.NewString() }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			block := c.seed(t, uuid.NewString())
			if got := Reground(context.Background(), block); got != "" {
				t.Fatalf("reground text = %q, want empty", got)
			}
		})
	}
}

func createEffort(t *testing.T, oid string, a *waveobj.EffortAutonomy) {
	t.Helper()
	if err := effortstore.Create(context.Background(), &waveobj.Effort{OID: oid, Title: "x", Autonomy: a}); err != nil {
		t.Fatal(err)
	}
}
