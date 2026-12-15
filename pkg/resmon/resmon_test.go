// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package resmon

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
)

func TestTickMachineCpu(t *testing.T) {
	const cores = 4
	start := time.Unix(1_000_000_000, 0)
	at, busy, busyErr := start, time.Hour, error(nil)
	oldClock, oldBusy := clock, busyCPU
	t.Cleanup(func() { clock, busyCPU = oldClock, oldBusy })
	clock = func() time.Time { return at }
	busyCPU = func() (time.Duration, error) { return busy, busyErr }

	st := newTickState()
	st.cores = cores
	for _, tc := range []struct {
		name string
		busy time.Duration // the machine's busy time since the last tick, over 2 s of 4 cores
		err  error
		want float64
	}{
		{"first sample", 0, nil, -1},
		{"half busy", 4 * time.Second, nil, 50},
		{"idle is a real 0", 0, nil, 0},
		{"past the wall time by counter jitter", 8100 * time.Millisecond, nil, 100},
		{"unreadable", 0, errors.New("denied"), -1},
		{"first reading after a failure spans two ticks", 4 * time.Second, nil, -1},
		{"reads again", 2 * time.Second, nil, 25},
		{"counter went back", -time.Second, nil, -1},
	} {
		busy, busyErr = busy+tc.busy, tc.err
		if got := st.tick().machineCpu; got != tc.want {
			t.Fatalf("%s: machine cpu %v, want %v", tc.name, got, tc.want)
		}
		at = at.Add(sampleInterval)
	}
}

func TestSnapshotMachineCpu(t *testing.T) {
	if !supported {
		t.Skip("no snapshot on this OS")
	}
	sampler.mu.Lock()
	oldRunning, oldLatest := sampler.running, sampler.latest
	// marked running, so Snapshot reads the planted sample and starts no loop
	sampler.running = true
	sampler.mu.Unlock()
	t.Cleanup(func() {
		sampler.mu.Lock()
		defer sampler.mu.Unlock()
		sampler.running, sampler.latest = oldRunning, oldLatest
	})
	arcAt := func(cpu, machine float64) *sample {
		host := p(testHost, 1, "wave-tauri.exe", 10)
		host.Cpu = cpu
		all := table(host)
		return &sample{
			ready: true, procs: all, hostPid: testHost, selfPid: testSelf, machineCpu: machine,
			arcRows: arcTree(all, testHost, testSelf, nil, knownCreateTs(all)),
		}
	}
	for _, tc := range []struct {
		name   string
		latest *sample
		want   float64
	}{
		{"above Arc's", arcAt(20, 90), 90},
		{"read below Arc's", arcAt(20, 19.5), 20},
		{"unavailable beside Arc's", arcAt(20, -1), -1},
		{"before the first sample", nil, -1},
	} {
		sampler.mu.Lock()
		sampler.latest = tc.latest
		sampler.mu.Unlock()
		got := Snapshot(context.Background(), func(context.Context, jobobject.Owner) OwnerInfo { return OwnerInfo{} })
		if got.MachineCpu != tc.want {
			t.Errorf("%s: machine cpu %v, want %v (Arc's %v)", tc.name, got.MachineCpu, tc.want, got.Cpu)
		}
	}
}
