// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

func autonomyOf(t *testing.T, oid string) *waveobj.EffortAutonomy {
	t.Helper()
	e, err := effortstore.Get(context.Background(), oid)
	if err != nil {
		t.Fatal(err)
	}
	return e.Autonomy
}

// localConductor is a conductor ref whose tab this Arc's store holds
func localConductor(t *testing.T) string {
	tabId, _ := seedTab(t, nil)
	return "tab:" + tabId
}

func limitStatus(fivePct, weekPct float64, fiveReset, weekReset int64) *baseds.AgentStatusData {
	return &baseds.AgentStatusData{
		ORef:  "block:" + uuid.NewString(),
		Agent: "claude",
		Usage: &baseds.AgentUsage{FiveHourPct: &fivePct, FiveHourReset: &fiveReset, WeekPct: &weekPct, WeekReset: &weekReset},
	}
}

func TestUsageLimitHoldsAutoInitiatives(t *testing.T) {
	t.Cleanup(effortstore.UseRootForTest(t.TempDir()))
	posted := capturePosts(t)
	ctx := context.Background()
	now := time.Now().Unix()
	fiveReset, weekReset := now+3600, now+5*24*3600

	cases := []struct {
		name, state, harness, want string
		elsewhere                  bool
	}{
		{"auto on claude", waveobj.EffortAuto_Auto, "claude", waveobj.EffortAuto_Usage, false},
		{"auto on the default harness", waveobj.EffortAuto_Auto, "", waveobj.EffortAuto_Usage, false},
		{"auto on pi", waveobj.EffortAuto_Auto, "pi", waveobj.EffortAuto_Auto, false},
		{"paused", waveobj.EffortAuto_Paused, "claude", waveobj.EffortAuto_Paused, false},
		{"check-in", waveobj.EffortAuto_CheckIn, "claude", waveobj.EffortAuto_CheckIn, false},
		{"auto on another machine", waveobj.EffortAuto_Auto, "claude", waveobj.EffortAuto_Auto, true},
	}
	oids := make([]string, len(cases))
	for i, c := range cases {
		conductor := "tab:" + uuid.NewString()
		if !c.elsewhere {
			conductor = localConductor(t)
		}
		oids[i] = seedEffort(t, &waveobj.EffortAutonomy{State: c.state, Harness: c.harness, Conductor: conductor})
	}
	// a stale status line still at the limit of a window that already reset holds nothing
	NoteStatus(ctx, limitStatus(100, 40, now-3600, weekReset))
	if a := autonomyOf(t, oids[0]); a.State != waveobj.EffortAuto_Auto {
		t.Fatalf("a window past its reset moved the initiative to %q", a.State)
	}
	NoteStatus(ctx, limitStatus(100, 40, fiveReset, weekReset))
	for i, c := range cases {
		a := autonomyOf(t, oids[i])
		if a.State != c.want {
			t.Errorf("%s: state %q, want %q", c.name, a.State, c.want)
		}
		wantReset := int64(0)
		if c.want == waveobj.EffortAuto_Usage {
			wantReset = fiveReset * 1000
		}
		if a.UsageResetTs != wantReset {
			t.Errorf("%s: UsageResetTs %d, want %d", c.name, a.UsageResetTs, wantReset)
		}
	}

	// the weekly window reaching 100 too moves the wait to its later reset
	NoteStatus(ctx, limitStatus(100, 100, fiveReset, weekReset))
	if got := autonomyOf(t, oids[0]).UsageResetTs; got != weekReset*1000 {
		t.Fatalf("after the weekly limit: UsageResetTs %d, want %d", got, weekReset*1000)
	}

	usageTick(ctx)
	if got := autonomyOf(t, oids[0]).State; got != waveobj.EffortAuto_Usage {
		t.Fatalf("a tick before the reset moved the initiative to %q", got)
	}
	expectPosts(t, posted)
}

func TestUsageTickReturnsAfterReset(t *testing.T) {
	t.Cleanup(effortstore.UseRootForTest(t.TempDir()))
	posted := capturePosts(t)
	now := time.Now().UnixMilli()
	reset := seedEffort(t, &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Usage, UsageResetTs: now - 1000, Conductor: localConductor(t)})
	waiting := seedEffort(t, &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Usage, UsageResetTs: now + 3600_000, Conductor: localConductor(t)})

	usageTick(context.Background())

	if a := autonomyOf(t, reset); a.State != waveobj.EffortAuto_Auto || a.UsageResetTs != 0 {
		t.Fatalf("after its reset: state %q, UsageResetTs %d; want auto, 0", a.State, a.UsageResetTs)
	}
	if got := autonomyOf(t, waiting).State; got != waveobj.EffortAuto_Usage {
		t.Fatalf("before its reset: state %q, want usage", got)
	}
	expectPosts(t, posted, postedLine{reset, "initiative: usage limit reset"})
}
