// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package memgate

import (
	"context"
	"log"
	"math"
	"slices"
	"time"

	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
)

const (
	loopTick = 2 * time.Second
	// below lowWater the loop pauses a spiking worker per tick; above highWater it resumes one
	lowWater  = 1536 * mib
	highWater = 3 * gib
	// an idle claude sits at 0.35-0.7 GB and a typecheck adds ~2.8 GB: a GiB over its own floor is a command's spike
	spikeRise = 1 * gib
	// covers the gap between the request that refreshed the cache and its transcript write, plus resume and the
	// next request
	pauseMargin = 30 * time.Second
	// a shorter pause stops too little of a spike to be worth a suspend
	minPause = 15 * time.Second
	// a rise this large since the last room call may admit a held tree, so the room hook runs
	roomRise = 512 * mib
	// a free-cores rise this large since the last room call may admit a held tree: a worker's default estimate
	roomRiseMillicores = 1000
	// outside load is averaged over this long, so one busy tick outside Arc does not hold a start
	outsideWindow = 30 * time.Second
	// claude's API timeout is 10 min and the stall threshold 15: a 3 min pause risks neither
	pauseLimit    = 3 * time.Minute
	pauseCooldown = 10 * time.Minute
	// a bound job registers within the engine's workerJobWait (30 s); one not seen by then never will be
	bindStale = 60 * time.Second
)

const (
	ReasonMemory = "memory"
	ReasonLimit  = "limit"
	ReasonExited = "exited"
	ReasonDone   = "done" // the tree finished its work and its claim was released while it lives on
)

// the jobobject calls the loop makes; vars so tests run on any OS without real processes
var (
	liveUsage    = jobobject.LiveUsage
	suspendJob   = jobobject.Suspend
	resumeJob    = jobobject.Resume
	setCloseHook = jobobject.SetCloseHook
)

// loopState is what the loop carries between ticks; guarded by book.mu.
type loopState struct {
	haveBase bool
	base     uint64 // the lowest Available since the loop last called the room hook

	haveCPUBase bool
	cpuBase     uint64 // the lowest free cores, in millicores, since the last room call

	cpuAt    time.Time                         // when the last CPU reading was taken; zero before the first
	jobCPU   map[jobobject.Owner]time.Duration // each live job's cumulative CPU time at cpuAt
	busy     time.Duration                     // the machine's cumulative busy CPU time at cpuAt, if haveBusy
	haveBusy bool
	outside  []cpuSample // the CPU used outside Arc's jobs over the last outsideWindow
	// busyFailing is whether the last busy-CPU read failed: free cores read as unlimited until it reads again
	busyFailing bool
}

type cpuSample struct {
	at         time.Time
	millicores uint64
}

var loop loopState

// StartLoop installs the jobobject close hook and reconciles the book every 2 s until ctx ends.
func StartLoop(ctx context.Context) {
	setCloseHook(func(o jobobject.Owner, _ int, s jobobject.JobStats) { onJobClosed(o, s) })
	go func() {
		ticker := time.NewTicker(loopTick)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				setCloseHook(nil)
				return
			case <-ticker.C:
				tick()
			}
		}
	}()
}

func tick() {
	use := make(map[jobobject.Owner]uint64)
	jobCPU := make(map[jobobject.Owner]time.Duration)
	// an owned job runs its worker's command outside the worker's job: it counts as the worker's
	for _, u := range liveUsage() {
		use[u.Owner.Base()] += u.Current
		jobCPU[u.Owner.Base()] += u.CPU
	}
	t := now()
	if cands, avail, low := reconcile(use, jobCPU, t); low {
		pauseOne(cands, avail, t)
	}
}

// reconcile brings the book up to date with the live jobs, their CPU and free memory, resuming a pause that is due.
// When free memory is under the low watermark it returns the pause candidates for pauseOne, which must run without
// the lock.
func reconcile(use map[jobobject.Owner]uint64, jobCPU map[jobobject.Owner]time.Duration, t time.Time) ([]pauseCand, uint64, bool) {
	book.mu.Lock()
	defer book.mu.Unlock()
	rates := measureCPULocked(jobCPU, t)
	correctClaimsLocked(use, rates, t)
	settleLocked(t)
	checkCPURiseLocked(t)
	// the pause limit needs no reading, so a failing read never lets a pause outlive it
	resumeLimitedLocked(t)
	avail, err := readFreeLocked()
	if err != nil {
		return nil, 0, false
	}
	checkRiseLocked(avail)
	switch {
	case avail < lowWater:
		return pauseCandsLocked(t), avail, true
	case avail > highWater:
		resumeOldestLocked(avail, t)
	}
	return nil, 0, false
}

// measureCPULocked returns each live job's CPU rate over the tick, in millicores, and samples the CPU used outside
// Arc's jobs: the machine's busy cores less the jobs' rates. A job first read this tick has no rate yet.
func measureCPULocked(jobCPU map[jobobject.Owner]time.Duration, t time.Time) map[jobobject.Owner]uint64 {
	rates := make(map[jobobject.Owner]uint64, len(jobCPU))
	busy, err := busyCPU()
	switch {
	case err != nil && !loop.busyFailing:
		log.Printf("memgate: reading busy cpu, admitting on memory only until it reads again: %v", err)
	case err == nil && loop.busyFailing:
		log.Printf("memgate: reading busy cpu again")
	}
	loop.busyFailing = err != nil
	elapsed := t.Sub(loop.cpuAt)
	if !loop.cpuAt.IsZero() && elapsed > 0 {
		var jobs uint64
		for o, cpuTime := range jobCPU {
			if prev, ok := loop.jobCPU[o]; ok && cpuTime > prev {
				rates[o] = perMillicore(cpuTime-prev, elapsed)
				jobs += rates[o]
			}
		}
		if err == nil && loop.haveBusy && busy > loop.busy {
			machine := perMillicore(busy-loop.busy, elapsed)
			loop.outside = append(loop.outside, cpuSample{t, machine - min(machine, jobs)})
		}
	}
	loop.outside = slices.DeleteFunc(loop.outside, func(s cpuSample) bool { return t.Sub(s.at) >= outsideWindow })
	// a failed read leaves no baseline: the next delta would span more than one tick
	loop.cpuAt, loop.jobCPU, loop.busy, loop.haveBusy = t, jobCPU, busy, err == nil
	return rates
}

// perMillicore is cpuTime spent over elapsed as cores, in millicores.
func perMillicore(cpuTime, elapsed time.Duration) uint64 {
	return uint64(math.Round(float64(cpuTime) / float64(elapsed) * 1000))
}

// outsideLocked is the CPU used outside Arc's jobs, in millicores, averaged over the samples of the last
// outsideWindow; 0 with none.
func outsideLocked(t time.Time) uint64 {
	var sum, n uint64
	for _, s := range loop.outside {
		if t.Sub(s.at) < outsideWindow {
			sum, n = sum+s.millicores, n+1
		}
	}
	if n == 0 {
		return 0
	}
	return sum / n
}

// checkCPURiseLocked calls the room hook when free cores have risen roomRiseMillicores above their lowest since the
// last room call: a tree's rate dropping frees cores no release announces.
func checkCPURiseLocked(t time.Time) {
	free, ok := freeCoresLocked(t)
	if !ok {
		return
	}
	if !loop.haveCPUBase || free < loop.cpuBase {
		loop.haveCPUBase, loop.cpuBase = true, free
		return
	}
	if free-loop.cpuBase >= roomRiseMillicores {
		roomFreedLocked()
		loop.haveCPUBase, loop.cpuBase = true, free
	}
}

// correctClaimsLocked marks each bound claim whose job is live as seen and records its use, and drops a bound claim
// whose job was seen and is gone or never appeared. A never-seen job gets no close, so its owner's key goes with its
// claim; a seen one's close follows its unregister and still needs the key. An unbound claim is its caller's: a
// serial batch of Setups can hold one for many minutes.
func correctClaimsLocked(use map[jobobject.Owner]uint64, rates map[jobobject.Owner]uint64, t time.Time) {
	for c := range book.claims {
		if !c.bound {
			continue
		}
		if u, ok := use[c.owner]; ok {
			if !c.seen {
				c.seen, c.use, c.floor = true, u, u
			}
			c.prevUse, c.use = c.use, u
			c.floor = min(c.floor, u)
			c.rate = rates[c.owner]
			continue
		}
		if c.seen {
			dropLocked(c, t)
		} else if t.Sub(c.boundAt) >= bindStale {
			if c.key != (Key{}) {
				takeKeyLocked(c.owner)
			}
			dropLocked(c, t)
		}
	}
}

// settleLocked calls the room hook once claims have stopped counting their startup allowance: held trees may fit now,
// and nothing else would tick their runs.
func settleLocked(t time.Time) {
	var settled bool
	for c := range book.claims {
		if !c.settled && !c.startingLocked(t) {
			c.settled, settled = true, true
		}
	}
	if settled {
		roomFreedLocked()
	}
}

// dropLocked releases c, ending its pause first so no row stays paused.
func dropLocked(c *Claim, t time.Time) {
	if c.paused {
		endPauseLocked(c, ReasonExited, 0, t)
	}
	releaseLocked(c)
}

// checkRiseLocked calls the room hook when Available has risen roomRise above its lowest since the last call.
func checkRiseLocked(avail uint64) {
	if !loop.haveBase || avail < loop.base {
		loop.haveBase, loop.base = true, avail
		return
	}
	if avail-loop.base >= roomRise {
		loop.base = avail
		roomFreedLocked()
	}
}

// spikingLocked is whether c's use is well above its own floor and still rising: an idle tree frees nothing by
// pausing, and a pause stops a spike from growing but frees nothing already held.
func (c *Claim) spikingLocked() bool {
	return c.use >= c.floor+spikeRise && c.use > c.prevUse
}

// pausable is whether the loop may pause c: only a worker, since a reviewer's verdict is what lands work.
func pausable(c *Claim, t time.Time) bool {
	return c.bound && c.seen && c.tag.Role == RoleWorker && !t.Before(c.noPauseBefore) && c.spikingLocked()
}

type pauseCand struct {
	c           *Claim
	cacheExpiry func() (time.Time, bool)
}

// pauseCandsLocked lists the pausable claims, youngest admitted first, the oldest being likely near its end. None
// when pausing would leave no claim running: something must finish to free memory.
func pauseCandsLocked(t time.Time) []pauseCand {
	if unpausedLocked() <= 1 {
		return nil
	}
	var cands []pauseCand
	for c := range book.claims {
		if !c.paused && pausable(c, t) {
			cands = append(cands, pauseCand{c, c.cacheExpiry})
		}
	}
	slices.SortFunc(cands, func(a, b pauseCand) int { return b.c.admitted.Compare(a.c.admitted) })
	return cands
}

func unpausedLocked() int {
	var n int
	for c := range book.claims {
		if !c.paused {
			n++
		}
	}
	return n
}

// pauseOne pauses the first candidate whose pause can last minPause before its prompt cache would expire. It reads
// each expiry without book.mu, since that stats the sessions dir.
func pauseOne(cands []pauseCand, avail uint64, t time.Time) {
	for _, cand := range cands {
		if until, ok := pauseBound(cand.cacheExpiry, t); ok {
			pause(cand.c, until, avail, t)
			return
		}
	}
}

// pauseBound is when a pause from t must end: at pauseLimit, or pauseMargin before the prompt cache expires if that
// is sooner. Not ok when the expiry is unknown or the pause could not last minPause.
func pauseBound(cacheExpiry func() (time.Time, bool), t time.Time) (time.Time, bool) {
	if cacheExpiry == nil {
		return time.Time{}, false
	}
	exp, ok := cacheExpiry()
	if !ok {
		return time.Time{}, false
	}
	until := t.Add(pauseLimit)
	if beforeExp := exp.Add(-pauseMargin); beforeExp.Before(until) {
		until = beforeExp
	}
	return until, until.Sub(t) >= minPause
}

// pause suspends c's job until the bound, unless the book moved while its expiry was read.
func pause(c *Claim, until time.Time, avail uint64, t time.Time) {
	book.mu.Lock()
	defer book.mu.Unlock()
	if _, live := book.claims[c]; !live || c.paused || unpausedLocked() <= 1 {
		return
	}
	n, err := suspendJob(c.owner)
	if err != nil {
		log.Printf("memgate: pausing %s %s (%d suspended): %v", c.owner.Kind, c.owner.Id, n, err)
		if n == 0 {
			return
		}
	}
	c.paused, c.pausedAt, c.pauseUntil = true, t, until
	emitLocked(Event{Kind: EventPaused, Tag: c.tag, Free: avail, Need: highWater})
}

// resumeLimitedLocked resumes every pause that has reached its bound and keeps it from pausing again for a while.
func resumeLimitedLocked(t time.Time) {
	for c := range book.claims {
		if c.paused && !t.Before(c.pauseUntil) {
			resumeLocked(c, ReasonLimit, 0, t)
			c.noPauseBefore = t.Add(pauseCooldown)
		}
	}
}

func resumeOldestLocked(avail uint64, t time.Time) {
	var oldest *Claim
	for c := range book.claims {
		if c.paused && (oldest == nil || c.pausedAt.Before(oldest.pausedAt)) {
			oldest = c
		}
	}
	if oldest != nil {
		resumeLocked(oldest, ReasonMemory, avail, t)
	}
}

// withJobs is a worker's stats with its owned jobs': their largest peak on top of its own, their CPU over its wall.
// A stat the worker's own read failed stays 0, since the jobs alone would understate it.
func withJobs(s jobobject.JobStats, ref *ownerKey) jobobject.JobStats {
	if s.Peak > 0 {
		s.Peak += ref.jobPeak
	}
	if s.CPU > 0 {
		s.CPU += ref.jobCPU
	}
	return s
}

// millicores is the average cores the closed job used, 0 when either time is unknown.
func millicores(s jobobject.JobStats) uint64 {
	if s.CPU <= 0 || s.Wall <= 0 {
		return 0
	}
	return uint64(math.Round(float64(s.CPU) / float64(s.Wall) * 1000))
}

func resumeLocked(c *Claim, reason string, avail uint64, t time.Time) {
	if err := resumeJob(c.owner); err != nil {
		// Resume closes every kept handle whatever fails, so the tree is no longer held paused by us
		log.Printf("memgate: resuming %s %s: %v", c.owner.Kind, c.owner.Id, err)
	}
	endPauseLocked(c, reason, avail, t)
}

func endPauseLocked(c *Claim, reason string, avail uint64, t time.Time) {
	c.paused = false
	emitLocked(Event{Kind: EventResumed, Tag: c.tag, Free: avail, Reason: reason, Ms: t.Sub(c.pausedAt).Milliseconds()})
}

// onJobClosed records the closed job's peak and average cores under its owner's key, releases a block-owned claim and ends its pause.
// Close has already released the suspended handles; a plan command's claim is its caller's to release. A worker's
// owned job only folds its stats into the worker's next record.
func onJobClosed(o jobobject.Owner, s jobobject.JobStats) {
	book.mu.Lock()
	defer book.mu.Unlock()
	if o.Job != "" {
		// a job closing after its worker has no record to join
		if ref := book.ownerKeys[o.Base()]; ref != nil {
			ref.jobPeak = max(ref.jobPeak, s.Peak)
			ref.jobCPU += s.CPU
		}
		return
	}
	if ref := book.ownerKeys[o]; ref != nil {
		s = withJobs(s, ref)
		ref.jobPeak, ref.jobCPU = 0, 0
	}
	if k, ok := takeKeyLocked(o); ok {
		// Close runs on a block's exit path or plancmd's cleanup: never hold it on the file write
		enqueue(func() { record(k, s.Peak, millicores(s)) })
	}
	for c := range book.claims {
		if !c.bound || c.owner != o {
			continue
		}
		if c.paused {
			endPauseLocked(c, ReasonExited, 0, now())
		}
		if o.Kind == jobobject.OwnerKind_Block {
			releaseLocked(c)
		}
	}
}
