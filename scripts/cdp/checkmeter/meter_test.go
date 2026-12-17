//go:build windows

package main

import (
	"maps"
	"slices"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/resmon"
)

func TestAgentPids(t *testing.T) {
	// 1 node (final-verify) > 2 wavesrv > 3 cmd (launcher) > 4 claude > 5 bash > 6 git; 4 > 7 claude (nested); 2 > 8
	// pwsh (a terminal block); 2 > 9 node (pi) > 10 wsh agentctl, 9 > 11 rg; 2 > 12 msedgewebview2
	base := map[int]member{
		1:  {Ppid: 0, Name: "node.exe", CreateTs: 100},
		2:  {Ppid: 1, Name: "wavesrv.x64.exe", CreateTs: 110},
		3:  {Ppid: 2, Name: "cmd.exe", CreateTs: 120},
		4:  {Ppid: 3, Name: "claude.exe", CreateTs: 130},
		5:  {Ppid: 4, Name: "bash.exe", CreateTs: 140},
		6:  {Ppid: 5, Name: "git.exe", CreateTs: 150},
		7:  {Ppid: 4, Name: "claude.exe", CreateTs: 160},
		8:  {Ppid: 2, Name: "pwsh.exe", CreateTs: 170},
		9:  {Ppid: 2, Name: "node.exe", CreateTs: 180},
		10: {Ppid: 9, Name: "wsh.exe", Cmdline: "wsh agentctl", CreateTs: 190},
		11: {Ppid: 9, Name: "rg.exe", CreateTs: 200},
		12: {Ppid: 2, Name: "msedgewebview2.exe", CreateTs: 210},
	}
	with := func(pid int, m member) map[int]member {
		c := maps.Clone(base)
		c[pid] = m
		return c
	}
	tests := []struct {
		name    string
		members map[int]member
		want    []int
	}{
		{"claude and pi subtrees, not the app's", base, []int{4, 5, 6, 7, 9, 10, 11}},
		// a pid whose parent was reused after the child started is no child of the newcomer
		{"a reused ppid does not link", with(6, member{Ppid: 5, Name: "git.exe", CreateTs: 135}), []int{4, 5, 7, 9, 10, 11}},
		{"a wsh that is not agentctl marks nothing", with(10, member{Ppid: 9, Name: "wsh.exe", Cmdline: "wsh view x", CreateTs: 190}), []int{4, 5, 6, 7}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := slices.Sorted(maps.Keys(agentPids(tt.members, resmon.IsAgentCtl)))
			if !slices.Equal(got, tt.want) {
				t.Fatalf("agentPids = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestPhaseReport(t *testing.T) {
	t0 := time.Unix(1000, 0)
	const gb = int64(1) << 30
	p := newPhase("verify", counters{at: t0, jobCPU: 10 * time.Second, busy: 100 * time.Second, busyOk: true, agentCPU: 2 * time.Second})
	p.add(sample{ok: true, workingSet: 3 * gb, private: 2 * gb, agentWorkingSet: gb, agentPrivate: gb / 2, freeMem: 8 << 30, overlap: 1})
	p.add(sample{ok: true, workingSet: 4 * gb, private: 2 * gb, agentWorkingSet: 3 * gb, agentPrivate: gb, freeMem: 6 << 30, overlap: 2})
	// a sample whose members could not be read still has the machine's figures
	p.add(sample{freeMem: 5 << 30, overlap: 0})
	// 20 s on 4 cores: 40 core-seconds busy is 50%. the job used 30 cpu-s, its agents 12 of them
	got := p.close(counters{at: t0.Add(20 * time.Second), jobCPU: 40 * time.Second, busy: 140 * time.Second, busyOk: true, agentCPU: 14 * time.Second}, 4)
	want := phaseReport{
		Phase: "verify", Ms: 20_000, CpuSec: 18, PeakWorkingSet: 2 * gb, PeakPrivate: 3 * gb / 2,
		AgentCpuSec: 12, AgentPeakWorkingSet: 3 * gb, AgentPeakPrivate: gb,
		MachineCpuAvg: 50, MachineCpuSec: 40, MachineFreeMemMin: 5 << 30, OverlapMax: 2, OverlapMean: 1, Samples: 3,
	}
	if got != want {
		t.Fatalf("report = %+v\nwant %+v", got, want)
	}

	unread := newPhase("prep", counters{at: t0, busyOk: false})
	if r := unread.close(counters{at: t0.Add(time.Second), busy: time.Second, busyOk: true}, 4); r.MachineCpuAvg != -1 {
		t.Fatalf("machine cpu with an unread start = %v, want -1", r.MachineCpuAvg)
	}
}
