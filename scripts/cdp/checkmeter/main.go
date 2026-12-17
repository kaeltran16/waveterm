//go:build windows

// The check meter that final-verify.mjs starts: it puts final-verify's node process in a job object with no limits
// (closing it kills nothing), so every process the check starts afterwards is a member and the job's accounting holds
// their CPU, exited compilers included. Every 5 s it sums the members' memory, splits off the agents' share and reads
// the machine's free memory and the other checks running.
//
//	checkmeter <pid> <live dir>
//
// Prints "ready" once the job holds pid, or "error <reason>" and exits 1. Then reads lines on stdin: "mark <phase>"
// ends the current phase and starts the next, "end" ends the last and prints one JSON line {phases, meterCpuSec}. It
// exits after "end" or when stdin closes, removing its <live dir>/<pid> marker.
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/shirou/gopsutil/v4/mem"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/resmon"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
)

const (
	sampleInterval = 5 * time.Second
	markCmd        = "mark "
	endCmd         = "end"
)

// procKey names a process across pid reuse.
type procKey struct {
	pid      int
	createTs int64
}

type meter struct {
	job     uintptr
	cores   int
	liveDir string
	self    string // this check's marker name in liveDir
	cur     *phase
	done    []phaseReport
	// a process's parent, image and command line never change, so each is read once; agentMarks hold each agent
	// process's CPU at the last sample
	known      map[procKey]member
	agentMarks map[procKey]time.Duration
	agentCPU   time.Duration
}

func main() {
	if len(os.Args) != 3 {
		fail("usage: checkmeter <pid> <live dir>")
	}
	pid, err := strconv.Atoi(os.Args[1])
	if err != nil {
		fail(fmt.Sprintf("pid %q: %v", os.Args[1], err))
	}
	job, err := jobobject.AttachForAccounting(pid)
	if err != nil {
		fail(err.Error())
	}
	m := &meter{
		job: job, cores: runtime.NumCPU(), liveDir: os.Args[2], self: strconv.Itoa(pid),
		known: map[procKey]member{}, agentMarks: map[procKey]time.Duration{},
	}
	if err := m.writeMarker(pid); err != nil {
		fail(err.Error())
	}
	defer os.Remove(filepath.Join(m.liveDir, m.self))
	fmt.Println("ready")

	lines := make(chan string)
	go func() {
		sc := bufio.NewScanner(os.Stdin)
		for sc.Scan() {
			lines <- strings.TrimSpace(sc.Text())
		}
		if err := sc.Err(); err != nil {
			fmt.Fprintf(os.Stderr, "reading stdin: %v\n", err)
		}
		close(lines)
	}()
	tick := time.NewTicker(sampleInterval)
	for {
		select {
		case <-tick.C:
			s := m.take()
			if m.cur != nil {
				m.cur.add(s)
			}
		case line, ok := <-lines:
			if !ok {
				return
			}
			if name, isMark := strings.CutPrefix(line, markCmd); isMark {
				m.mark(name)
			} else if line == endCmd {
				m.mark("")
				out, err := json.Marshal(map[string]any{"phases": m.done, "meterCpuSec": resmon.ReadProcUsage(os.Getpid()).CPU.Seconds()})
				if err != nil {
					fail(err.Error())
				}
				fmt.Println(string(out))
				return
			}
		}
	}
}

func fail(reason string) {
	fmt.Println("error " + reason)
	os.Exit(1)
}

// writeMarker leaves <live dir>/<pid> holding pid's create time, so another check tells a live marker from one whose
// meter was killed (its pid gone or reused). Renamed into place, so no reader sees it half-written.
func (m *meter) writeMarker(pid int) error {
	u := resmon.ReadProcUsage(pid)
	if !u.Ok {
		return fmt.Errorf("could not open pid %d", pid)
	}
	if err := os.MkdirAll(m.liveDir, 0o755); err != nil {
		return err
	}
	tmp := filepath.Join(m.liveDir, m.self+".tmp")
	if err := os.WriteFile(tmp, []byte(strconv.FormatInt(u.CreateTs, 10)), 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(m.liveDir, m.self))
}

// countOthers is how many other checks hold a live marker; it drops the stale ones.
func (m *meter) countOthers() int {
	entries, err := os.ReadDir(m.liveDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "reading %s: %v\n", m.liveDir, err)
		return 0
	}
	n := 0
	for _, e := range entries {
		pid, err := strconv.Atoi(e.Name())
		if err != nil || e.Name() == m.self {
			continue
		}
		path := filepath.Join(m.liveDir, e.Name())
		ts, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		if u := resmon.ReadProcUsage(pid); !u.Ok || strconv.FormatInt(u.CreateTs, 10) != string(ts) {
			os.Remove(path)
			continue
		}
		n++
	}
	return n
}

func (m *meter) counters() counters {
	c := counters{at: time.Now(), agentCPU: m.agentCPU}
	cpu, err := jobobject.JobCPU(m.job)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
	}
	c.jobCPU = cpu
	c.busy, err = memgate.ReadBusyCPU()
	c.busyOk = err == nil
	return c
}

// mark samples, ends the current phase and starts name's; "" only ends it.
func (m *meter) mark(name string) {
	s := m.take()
	c := m.counters()
	if m.cur != nil {
		m.cur.add(s)
		m.done = append(m.done, m.cur.close(c, m.cores))
		m.cur = nil
	}
	if name != "" {
		m.cur = newPhase(name, c)
		m.cur.add(s)
	}
}

func (m *meter) take() sample {
	s := sample{overlap: m.countOthers()}
	if vm, err := mem.VirtualMemory(); err == nil {
		s.freeMem = vm.Available
	}
	pids, err := jobobject.Members(m.job)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return s
	}
	members := make(map[int]member, len(pids))
	usage := make(map[int]resmon.ProcUsage, len(pids))
	known := make(map[procKey]member, len(pids))
	for _, pid := range pids {
		u := resmon.ReadProcUsage(pid)
		if !u.Ok {
			continue // exited since the member list
		}
		key := procKey{pid, u.CreateTs}
		mb, cached := m.known[key]
		if !cached {
			e, ok := resmon.ReadProcEntry(pid)
			if !ok {
				continue
			}
			mb = member{Ppid: e.Ppid, Name: e.Name, Cmdline: resmon.ReadCmdline(pid), CreateTs: u.CreateTs}
		}
		known[key] = mb
		members[pid] = mb
		usage[pid] = u
	}
	m.known = known
	agents := agentPids(members, resmon.IsAgentCtl)
	marks := make(map[procKey]time.Duration, len(agents))
	for pid, u := range usage {
		ws, priv := max(u.WorkingSet, 0), max(u.Private, 0)
		s.workingSet += ws
		s.private += priv
		if !agents[pid] {
			continue
		}
		s.agentWorkingSet += ws
		s.agentPrivate += priv
		key := procKey{pid, u.CreateTs}
		// first seen: all of its CPU so far is the agent's, since it started inside the check
		prev := m.agentMarks[key]
		if u.CPU >= prev {
			s.agentCPU += u.CPU - prev
		}
		marks[key] = u.CPU
	}
	m.agentMarks = marks
	m.agentCPU += s.agentCPU
	s.ok = true
	return s
}
