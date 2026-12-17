// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jobs

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func TestCutOffAtBoot(t *testing.T) {
	ctx := context.Background()
	var routed []string
	prevC, prevA := ToConductor, ToAgent
	ToConductor = nil
	ToAgent = func(_ context.Context, j *waveobj.Job) { routed = append(routed, j.OID) }
	t.Cleanup(func() { ToConductor, ToAgent = prevC, prevA })

	out := filepath.Join(t.TempDir(), "out.log")
	if err := os.WriteFile(out, []byte("epoch 1\nepoch 2\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	startedTs := time.Now().Add(-(time.Hour + 2*time.Minute)).UnixMilli()
	running := seed(t, func(j *waveobj.Job) { j.Command = "python train.py"; j.OutputPath = out; j.StartedTs = startedTs })
	owed := seed(t, func(j *waveobj.Job) { j.End = EndExited; j.EndedTs = time.Now().UnixMilli(); j.LineState = LineOwed })
	delivered := seed(t, func(j *waveobj.Job) {
		j.End = EndExited
		j.EndedTs = time.Now().UnixMilli()
		j.LineState = LineDelivered
	})
	attached := seed(t, func(j *waveobj.Job) { j.Owned, j.Attached, j.TimeoutMs = true, true, 60000 })
	awaited := seed(t, func(j *waveobj.Job) {
		j.Owned, j.Attached, j.End, j.EndedTs, j.LineState = true, true, EndExited, time.Now().UnixMilli(), LineAwaited
	})

	cutOffAndRoute(ctx)

	got, err := Get(ctx, running.OID)
	if err != nil {
		t.Fatal(err)
	}
	head := regexp.QuoteMeta("job "+running.OID[:8]+" cut off by an Arc restart after 1h02m: python train.py") + "\nepoch 1\nepoch 2$"
	if got.End != EndCutoff || got.LineState != LineOwed || got.EndedTs == 0 || !regexp.MustCompile(head).MatchString(got.Line) {
		t.Fatalf("got End %q LineState %q EndedTs %d Line %q", got.End, got.LineState, got.EndedTs, got.Line)
	}
	for _, j := range []*waveobj.Job{attached, awaited} {
		got, _ := Get(ctx, j.OID)
		if got.Attached || got.LineState != LineOwed || got.End == "" {
			t.Fatalf("attached job %s at boot: Attached %v End %q LineState %q, want an ended background job owing its line", j.OID, got.Attached, got.End, got.LineState)
		}
	}
	want := map[string]int{running.OID: 1, owed.OID: 1, attached.OID: 1, awaited.OID: 1}
	counts := map[string]int{}
	for _, oid := range routed {
		counts[oid]++
	}
	for oid, n := range want {
		if counts[oid] != n {
			t.Fatalf("job %s routed %d times, want %d (routed %v)", oid, counts[oid], n, routed)
		}
	}
	if counts[delivered.OID] != 0 {
		t.Fatalf("a delivered line was routed again: %v", routed)
	}
}

func TestSweepDeletesOldRecordsAndOutput(t *testing.T) {
	ctx := context.Background()
	now := time.Now()
	dir := t.TempDir()
	withOutput := func(name string, endedAgo time.Duration) *waveobj.Job {
		path := filepath.Join(dir, name+".log")
		if err := os.WriteFile(path, []byte("x\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		return seed(t, func(j *waveobj.Job) {
			j.OutputPath = path
			if endedAgo > 0 {
				j.End, j.LineState, j.EndedTs = EndExited, LineDelivered, now.Add(-endedAgo).UnixMilli()
			}
		})
	}
	old := withOutput("old", 7*24*time.Hour+time.Minute)
	recent := withOutput("recent", 7*24*time.Hour-time.Minute)
	running := withOutput("running", 0)

	sweep(ctx, now)

	if _, err := Get(ctx, old.OID); !errors.Is(err, wstore.ErrNotFound) {
		t.Fatalf("old record: err %v, want not found", err)
	}
	if _, err := os.Stat(old.OutputPath); !os.IsNotExist(err) {
		t.Fatalf("old output file: err %v, want it gone", err)
	}
	for _, j := range []*waveobj.Job{recent, running} {
		if _, err := Get(ctx, j.OID); err != nil {
			t.Fatalf("job %s was deleted: %v", j.OID, err)
		}
		if _, err := os.Stat(j.OutputPath); err != nil {
			t.Fatalf("output of job %s was deleted: %v", j.OID, err)
		}
	}
}
