//go:build windows

package main

import (
	"strings"
	"time"
)

const imageClaude = "claude.exe"

// member is one process of the check's job as a sample saw it.
type member struct {
	Ppid     int
	Name     string // image name
	Cmdline  string
	CreateTs int64 // epoch ms; 0 when unknown
}

// agentPids is every member in an agent's subtree. An agent is the parent of a `wsh agentctl` (claude's arc mod and
// pi's extension each hold one) or an outermost claude.exe, which covers a claude without the mod and the stub.
func agentPids(members map[int]member, isAgentCtl func(name, cmdline string) bool) map[int]bool {
	children := map[int][]int{}
	for pid, m := range members {
		parent, ok := members[m.Ppid]
		// a create time older than the parent's is a reused ppid, not a child
		if ok && m.Ppid != pid && (m.CreateTs == 0 || parent.CreateTs == 0 || m.CreateTs >= parent.CreateTs) {
			children[m.Ppid] = append(children[m.Ppid], pid)
		}
	}
	var roots []int
	for pid, m := range members {
		parent, hasParent := members[m.Ppid]
		if isAgentCtl(m.Name, m.Cmdline) && hasParent {
			roots = append(roots, m.Ppid)
		}
		if strings.EqualFold(m.Name, imageClaude) && !(hasParent && strings.EqualFold(parent.Name, imageClaude)) {
			roots = append(roots, pid)
		}
	}
	agents := map[int]bool{}
	for len(roots) > 0 {
		pid := roots[len(roots)-1]
		roots = roots[:len(roots)-1]
		if agents[pid] {
			continue
		}
		agents[pid] = true
		roots = append(roots, children[pid]...)
	}
	return agents
}

// sample is one 5 s reading. Memory is summed over the job's live processes; the agent figures are the part of it in
// agent subtrees, and agentCPU the CPU those used since the last sample (polled, so a process that exited between two
// samples loses its last interval).
type sample struct {
	workingSet, private           int64
	agentWorkingSet, agentPrivate int64
	agentCPU                      time.Duration
	freeMem                       uint64
	overlap                       int
	ok                            bool // false when the job's members could not be read: only the machine figures count
}

// phaseReport is one phase of the log line. The app figures are the job's less its agents'.
type phaseReport struct {
	Phase               string  `json:"phase"`
	Ms                  int64   `json:"ms"`
	CpuSec              float64 `json:"cpuSec"`
	PeakWorkingSet      int64   `json:"peakWorkingSet"`
	PeakPrivate         int64   `json:"peakPrivate"`
	AgentCpuSec         float64 `json:"agentCpuSec"`
	AgentPeakWorkingSet int64   `json:"agentPeakWorkingSet"`
	AgentPeakPrivate    int64   `json:"agentPeakPrivate"`
	// the machine's busy share of all cores, and its busy core-seconds; -1 when its busy time could not be read at both
	// ends
	MachineCpuAvg     float64 `json:"machineCpuAvg"`
	MachineCpuSec     float64 `json:"machineCpuSec"`
	MachineFreeMemMin uint64  `json:"machineFreeMemMin"`
	OverlapMax        int     `json:"overlapMax"`
	OverlapMean       float64 `json:"overlapMean"`
	Samples           int     `json:"samples"`
}

// counters are the cumulative readings a phase takes the difference of.
type counters struct {
	at       time.Time
	jobCPU   time.Duration
	busy     time.Duration
	busyOk   bool
	agentCPU time.Duration // the polled agent CPU summed since the meter started
}

type phase struct {
	name       string
	start      counters
	rep        phaseReport
	overlapSum int
}

func newPhase(name string, start counters) *phase {
	return &phase{name: name, start: start, rep: phaseReport{Phase: name}}
}

func (p *phase) add(s sample) {
	r := &p.rep
	r.Samples++
	p.overlapSum += s.overlap
	r.OverlapMax = max(r.OverlapMax, s.overlap)
	if r.MachineFreeMemMin == 0 || (s.freeMem != 0 && s.freeMem < r.MachineFreeMemMin) {
		r.MachineFreeMemMin = s.freeMem
	}
	if !s.ok {
		return
	}
	r.PeakWorkingSet = max(r.PeakWorkingSet, s.workingSet-s.agentWorkingSet)
	r.PeakPrivate = max(r.PeakPrivate, s.private-s.agentPrivate)
	r.AgentPeakWorkingSet = max(r.AgentPeakWorkingSet, s.agentWorkingSet)
	r.AgentPeakPrivate = max(r.AgentPeakPrivate, s.agentPrivate)
}

// close ends the phase at end and returns its report.
func (p *phase) close(end counters, cores int) phaseReport {
	r := p.rep
	wall := end.at.Sub(p.start.at)
	r.Ms = wall.Milliseconds()
	agentCPU := end.agentCPU - p.start.agentCPU
	r.AgentCpuSec = agentCPU.Seconds()
	// polling can miss an agent's exit but never overcounts, so the job's exact total bounds the difference below
	r.CpuSec = max(0, (end.jobCPU - p.start.jobCPU - agentCPU).Seconds())
	r.MachineCpuAvg, r.MachineCpuSec = -1, -1
	if p.start.busyOk && end.busyOk && wall > 0 && cores > 0 {
		busy := end.busy - p.start.busy
		r.MachineCpuSec = busy.Seconds()
		// the two clocks are read apart, so a full machine can come out just past 100
		r.MachineCpuAvg = min(100, float64(busy)*100/float64(wall)/float64(cores))
	}
	if r.Samples > 0 {
		r.OverlapMean = float64(p.overlapSum) / float64(r.Samples)
	}
	return r
}
