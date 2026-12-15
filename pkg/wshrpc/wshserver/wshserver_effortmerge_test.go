// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// mergeInitiative stores an autonomous initiative in state on the branch landing, and makes the land return
// land; the returned count is how many lands ran.
func mergeInitiative(t *testing.T, state string, land *waveobj.RunLand) (string, *int) {
	t.Helper()
	ctx := context.Background()
	e := &waveobj.Effort{Title: "Coupon codes", Status: "active", Autonomy: &waveobj.EffortAutonomy{
		State: state, Landing: "branch", Branch: "wave/init-abcd1234", Worktree: t.TempDir(),
	}}
	if err := effortstore.Create(ctx, e); err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, e.OID)
	calls := 0
	orig := landInitiative
	landInitiative = func(_ context.Context, title, branch string, save func(*waveobj.RunLand) error) (*waveobj.RunLand, error) {
		calls++
		if title != "Coupon codes" || branch != "wave/init-abcd1234" {
			t.Errorf("landed %q titled %q, want the initiative's branch and title", branch, title)
		}
		return land, save(land)
	}
	t.Cleanup(func() { landInitiative = orig })
	return e.OID, &calls
}

func TestEffortMergeLandsTheInitiative(t *testing.T) {
	ctx := context.Background()
	landed := &waveobj.RunLand{State: orchestrate.LandState_Landed, Commit: "abc"}
	oid, _ := mergeInitiative(t, waveobj.EffortAuto_Review, landed)

	got, err := (&WshServer{}).EffortMergeCommand(ctx, wshrpc.CommandEffortMergeData{EffortOID: oid})
	if err != nil || got.State != orchestrate.LandState_Landed {
		t.Fatalf("merge = %+v, %v; want landed", got, err)
	}
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		t.Fatal(err)
	}
	if e.Autonomy.State != waveobj.EffortAuto_Done || e.Status != "done" || e.Autonomy.Merge == nil || e.Autonomy.Merge.Commit != "abc" {
		t.Fatalf("after the merge: status %s, autonomy %+v; want done with the land saved", e.Status, e.Autonomy)
	}
}

// a held merge stays in review with its hold on the record, and Retry merges again from there
func TestEffortMergeKeepsAHoldInReview(t *testing.T) {
	ctx := context.Background()
	held := &waveobj.RunLand{State: orchestrate.LandState_Held, Reason: "Verify `exit 1` failed"}
	oid, calls := mergeInitiative(t, waveobj.EffortAuto_Review, held)

	for range 2 {
		got, err := (&WshServer{}).EffortMergeCommand(ctx, wshrpc.CommandEffortMergeData{EffortOID: oid})
		if err != nil || got.State != orchestrate.LandState_Held {
			t.Fatalf("merge = %+v, %v; want held", got, err)
		}
	}
	if *calls != 2 {
		t.Fatalf("%d lands, want the retry to land again", *calls)
	}
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		t.Fatal(err)
	}
	if e.Autonomy.State != waveobj.EffortAuto_Review || e.Status != "active" || e.Autonomy.Merge == nil || e.Autonomy.Merge.Reason != held.Reason {
		t.Fatalf("after a held merge: status %s, autonomy %+v; want review with the hold saved", e.Status, e.Autonomy)
	}
}

func TestEffortMergeRefusedOutsideReview(t *testing.T) {
	for _, state := range []string{waveobj.EffortAuto_Kickoff, waveobj.EffortAuto_Auto, waveobj.EffortAuto_Stopped, waveobj.EffortAuto_Done} {
		t.Run(state, func(t *testing.T) {
			oid, calls := mergeInitiative(t, state, &waveobj.RunLand{State: orchestrate.LandState_Landed})
			_, err := (&WshServer{}).EffortMergeCommand(context.Background(), wshrpc.CommandEffortMergeData{EffortOID: oid})
			if err == nil || !strings.Contains(err.Error(), state) {
				t.Fatalf("err = %v, want a refusal naming %s", err, state)
			}
			if *calls != 0 {
				t.Fatal("a refused merge ran the land")
			}
		})
	}
}
