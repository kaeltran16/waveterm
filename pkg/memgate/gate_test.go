// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package memgate

import (
	"bytes"
	"errors"
	"log"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
)

type recorder struct {
	mu     sync.Mutex
	events []Event
	rooms  [][]string
}

// newGate gives a test an empty book, free memory of free bytes and a recorder of events and room calls.
func newGate(t *testing.T, free uint64) *recorder {
	t.Helper()
	book.mu.Lock()
	book.claims = make(map[*Claim]struct{})
	book.held = make(map[Tag]time.Time)
	book.ownerKeys = make(map[jobobject.Owner]*ownerKey)
	book.freeFailing = false
	loop = loopState{}
	book.mu.Unlock()
	t.Cleanup(SetStoreDirForTest(t.TempDir()))
	t.Cleanup(SetFreeForTest(func() (uint64, error) { return free, nil }))
	// events still queued by an earlier test would land in this test's recorder
	flush()
	rec := &recorder{}
	SetEventSink(func(ev Event) {
		rec.mu.Lock()
		defer rec.mu.Unlock()
		rec.events = append(rec.events, ev)
	})
	SetRoomHook(func(runIds []string) {
		rec.mu.Lock()
		defer rec.mu.Unlock()
		rec.rooms = append(rec.rooms, runIds)
	})
	t.Cleanup(func() {
		flush()
		SetEventSink(nil)
		SetRoomHook(nil)
	})
	return rec
}

// flush waits until everything enqueued so far has been delivered.
func flush() {
	done := make(chan struct{})
	enqueue(func() { close(done) })
	<-done
}

func (r *recorder) kinds() []EventKind {
	flush()
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []EventKind
	for _, ev := range r.events {
		out = append(out, ev.Kind)
	}
	return out
}

func (r *recorder) roomCalls() [][]string {
	flush()
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.rooms)
}

func setFree(t *testing.T, free uint64) {
	t.Cleanup(SetFreeForTest(func() (uint64, error) { return free, nil }))
}

func req(runId, taskId string) Request {
	return Request{Key: Key{Role: RoleWorker}, Tag: Tag{RunId: runId, TaskId: taskId, Role: RoleWorker}}
}

func mustAdmit(t *testing.T, r Request) *Claim {
	t.Helper()
	c, ok := TryAdmit(r)
	if !ok {
		t.Fatalf("TryAdmit(%v) refused", r.Tag)
	}
	return c
}

// markSeen marks c as seen by the loop, so it no longer counts its estimate against available memory.
func markSeen(c *Claim) {
	book.mu.Lock()
	defer book.mu.Unlock()
	c.seen = true
}

// a burst of admissions in one tick must not all count on the same free memory: each starting tree owes its own
// median until the loop sees its job
func TestStartingClaimCountsItsMedian(t *testing.T) {
	newGate(t, 5*gib)
	k := Key{"c:\\proj", RoleWorker}
	for range 3 {
		Record(k, 2*gib)
	}
	var admitted []*Claim
	defer func() {
		for _, c := range admitted {
			c.Release()
		}
	}()
	for _, id := range []string{"a", "b", "c", "d"} {
		if c, ok := TryAdmit(Request{Key: k, Tag: Tag{"", id, RoleWorker, "", ""}}); ok {
			admitted = append(admitted, c)
		}
	}
	// 5 GiB: the first starts (5 free), the second fits beside one 2 GiB median (3 free), the third would not (1 free)
	if len(admitted) != 2 {
		t.Fatalf("one tick admitted %d trees on 5 GiB free with a 2 GiB median, want 2", len(admitted))
	}
	for _, c := range admitted {
		markSeen(c)
	}
	c, ok := TryAdmit(Request{Key: k, Tag: Tag{"", "c", RoleWorker, "", ""}})
	if !ok {
		t.Fatal("a seen tree still counted its median against the next admission")
	}
	admitted = append(admitted, c)
}

// a refusal names who holds the memory by what each holds now: a starting tree its estimate, a seen one its reading
func TestTryAdmitOrWhyNamesHoldersLargestFirst(t *testing.T) {
	newGate(t, 4*gib)
	ka, kb := Key{"c:\\a", RoleWorker}, Key{"c:\\b", RoleWorker}
	for range 3 {
		Record(ka, 2*gib)
		Record(kb, gib)
	}
	a := Admit(Request{Key: ka, Tag: Tag{TabId: "tab-a", Role: RoleWorker}})
	b := Admit(Request{Key: kb, Tag: Tag{TabId: "tab-b", Role: RoleWorker}})
	defer a.Release()
	defer b.Release()
	markSeen(b)
	book.mu.Lock()
	b.use = 3 * gib
	book.mu.Unlock()

	c, why := TryAdmitOrWhy(Request{Key: Key{"c:\\c", RoleWorker}, Tag: Tag{TabId: "tab-c", Role: RoleWorker}})
	if c != nil || why == nil {
		t.Fatalf("admitted onto 2 GiB free with a 3.5 GiB default: claim %v shortfall %v", c, why)
	}
	want := Shortfall{
		Free: 2 * gib,
		Need: defaultPeak(RoleWorker),
		Holders: []Holder{
			{Tag: Tag{TabId: "tab-b", Role: RoleWorker}, Use: 3 * gib},
			{Tag: Tag{TabId: "tab-a", Role: RoleWorker}, Use: 2 * gib},
		},
	}
	if !slices.Equal(why.Holders, want.Holders) || why.Free != want.Free || why.Need != want.Need {
		t.Fatalf("shortfall %+v, want %+v", *why, want)
	}
}

// a tree the loop never read has no reading, so past its startup allowance a refusal still names it by its estimate,
// not as holding nothing: on a slow machine a lead's claim outlived startupGrace and was listed at 0 GB
func TestRefusalNamesAnUnreadHolderByItsEstimate(t *testing.T) {
	newGate(t, 0)
	k := Key{"c:\\a", RoleLead}
	for range 3 {
		Record(k, 2*gib)
	}
	start := time.Unix(1_000_000_000, 0)
	clock := start
	oldNow := now
	now = func() time.Time { return clock }
	t.Cleanup(func() { now = oldNow })
	a := Admit(Request{Key: k, Tag: Tag{RunId: "run-a", Role: RoleLead}})
	defer a.Release()
	clock = start.Add(startupGrace + time.Second)

	c, why := TryAdmitOrWhy(Request{Key: Key{"c:\\b", RoleWorker}, Tag: Tag{TabId: "tab-b", Role: RoleWorker}})
	if c != nil || why == nil {
		t.Fatalf("admitted onto no free memory: claim %v shortfall %v", c, why)
	}
	want := []Holder{{Tag: Tag{RunId: "run-a", Role: RoleLead}, Use: 2 * gib}}
	if !slices.Equal(why.Holders, want) {
		t.Fatalf("holders %+v, want %+v", why.Holders, want)
	}
}

func TestTryAdmitOrWhyAdmitsOrNamesTheShortResource(t *testing.T) {
	tests := []struct {
		name    string
		role    string
		free    uint64
		cores   int // 0 = unlimited
		holders int
		short   string // "" = admitted
	}{
		{"room beside a claim", RoleWorker, 20 * gib, 0, 1, ""},
		{"empty book on little memory", RoleWorker, mib, 0, 0, ""},
		{"worker on short cores", RoleWorker, 64 * gib, 1, 1, ResourceCPU},
		{"lead on short cores", RoleLead, 64 * gib, 1, 1, ""},
		{"lead on short cores and memory", RoleLead, 4 * gib, 1, 1, ResourceMemory},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			newGate(t, tt.free)
			if tt.cores > 0 {
				readCores(t, tt.cores)
			}
			for i := range tt.holders {
				defer Admit(req("", string(rune('a'+i)))).Release()
			}
			// asking first answers the same and takes no place in the book
			if got := WouldAdmit(Key{Role: tt.role}); got != (tt.short == "") || LiveClaimsForTest() != tt.holders {
				t.Fatalf("WouldAdmit = %v with %d claims after it, want %v and %d", got, LiveClaimsForTest(), tt.short == "", tt.holders)
			}
			c, why := TryAdmitOrWhy(Request{Key: Key{Role: tt.role}, Tag: Tag{TaskId: "z", Role: tt.role}})
			defer c.Release()
			if tt.short == "" {
				if c == nil || why != nil {
					t.Fatalf("claim %v shortfall %+v, want admitted", c, why)
				}
				return
			}
			if c != nil || why == nil || why.Resource != tt.short {
				t.Fatalf("claim %v shortfall %+v, want refused on %s", c, why, tt.short)
			}
		})
	}
}

// a refusal is left out of the held set silently for a tree an agent started outside any run, which has no run to
// tell, and for a run's start that is never retried, whose run is not created
func TestRefusalWithNothingToTellIsSilent(t *testing.T) {
	for _, tc := range []struct {
		name  string
		admit func(Request) (*Claim, *Shortfall)
		tag   Tag
	}{
		{"no run id", TryAdmitOrWhy, Tag{TabId: "tab", Role: RoleWorker}},
		{"once", TryAdmitOnce, Tag{RunId: "run1", Role: RoleLead}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := newGate(t, gib)
			live := Admit(req("", "a"))
			defer live.Release()
			if c, why := tc.admit(Request{Key: Key{Role: RoleWorker}, Tag: tc.tag}); c != nil || why == nil {
				t.Fatalf("admitted beside a starting tree with 1 GiB free: claim %v shortfall %v", c, why)
			}
			book.mu.Lock()
			held := len(book.held)
			book.mu.Unlock()
			if held != 0 || len(rec.kinds()) != 0 {
				t.Fatalf("refusal held %d tags and emitted %v, want none", held, rec.kinds())
			}
		})
	}
}

func TestOneTreeAlwaysStarts(t *testing.T) {
	newGate(t, gib)
	c := mustAdmit(t, req("", "a"))
	defer c.Release()
	if _, ok := TryAdmit(req("", "b")); ok {
		t.Fatal("second tree admitted with 1 GiB free and one claim live")
	}
}

func TestHeldOncePerTransition(t *testing.T) {
	rec := newGate(t, 4*gib)
	live := mustAdmit(t, req("", "a"))
	r := req("run1", "t1")
	for range 3 {
		if _, ok := TryAdmit(r); ok {
			t.Fatal("admitted beside a starting tree with 4 GiB free")
		}
	}
	live.Release()
	c := mustAdmit(t, r)
	defer c.Release()
	if got := rec.kinds(); !slices.Equal(got, []EventKind{EventHeld, EventAdmitted}) {
		t.Fatalf("events = %v, want [held admitted]", got)
	}
	held := rec.events[0]
	need := Estimate(r.Key)
	if held.Tag != r.Tag || held.Free != 4*gib-need || held.Need != need {
		t.Fatalf("held event = %+v, want tag %v, free 4 GiB less a starting worker, need the estimate %d", held, r.Tag, need)
	}
}

func TestUnreadableFreeLogsOncePerTransition(t *testing.T) {
	newGate(t, 8*gib)
	var buf bytes.Buffer
	log.SetOutput(&buf)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	var failing atomic.Bool
	readFree := func() (uint64, error) {
		if failing.Load() {
			return 0, errors.New("unreadable")
		}
		return 8 * gib, nil
	}
	t.Cleanup(SetFreeForTest(readFree))
	check := func() {
		c := mustAdmit(t, req("r1", "a"))
		c.Release()
	}

	failing.Store(true)
	check()
	check()
	check()
	failing.Store(false)
	check()
	check()
	failing.Store(true)
	check()

	got := strings.Count(buf.String(), "memgate: reading free memory")
	if got != 3 {
		t.Fatalf("logged %d free-memory lines, want 3 (fail, recover, fail):\n%s", got, buf.String())
	}
}

func TestHoldMarksWithoutAdmitting(t *testing.T) {
	rec := newGate(t, 64*gib)
	r := req("run1", "t2")
	Hold(r)
	Hold(r)
	if got := rec.kinds(); !slices.Equal(got, []EventKind{EventHeld}) {
		t.Fatalf("events = %v, want [held]", got)
	}
	if n := LiveClaimsForTest(); n != 0 {
		t.Fatalf("book holds %d claims, want 0", n)
	}
}

func TestRoomHookOnRelease(t *testing.T) {
	rec := newGate(t, 4*gib)
	a := mustAdmit(t, req("", "a"))
	r := req("run1", "t1")
	if _, ok := TryAdmit(r); ok {
		t.Fatal("admitted beside a starting tree with 4 GiB free")
	}
	a.Release()
	if got := rec.roomCalls(); len(got) != 1 || !slices.Equal(got[0], []string{"run1"}) {
		t.Fatalf("room calls = %v, want [[run1]]", got)
	}

	c := mustAdmit(t, r) // no longer held
	c.Release()
	if got := rec.roomCalls(); len(got) != 1 {
		t.Fatalf("room calls = %v, want none after the first with nothing held", got)
	}
}

func TestReleaseIfUnbound(t *testing.T) {
	newGate(t, 64*gib)
	unbound := mustAdmit(t, req("", "a"))
	bound := mustAdmit(t, req("", "b"))
	bound.Bind(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: "blk"})
	unbound.ReleaseIfUnbound()
	unbound.ReleaseIfUnbound()
	bound.ReleaseIfUnbound()
	var nilClaim *Claim
	nilClaim.ReleaseIfUnbound()
	if n := LiveClaimsForTest(); n != 1 {
		t.Fatalf("book holds %d claims, want the bound one only", n)
	}
	bound.Release()
	bound.Release()
	nilClaim.Release()
	if n := LiveClaimsForTest(); n != 0 {
		t.Fatalf("book holds %d claims after release, want 0", n)
	}
}

const gbDec = uint64(1_000_000_000)

func TestMedianAdmitsWithinFree(t *testing.T) {
	rec := newGate(t, 5*gbDec)
	k := Key{"c:\\waveterm", RoleWorker}
	for _, p := range []uint64{4600, 4800, 4200, 4100, 5300} {
		Record(k, p*gbDec/1000)
	}
	running := mustAdmit(t, req("", "running"))
	defer running.Release()
	markSeen(running)

	c, ok := TryAdmit(Request{Key: k, Tag: Tag{"run1", "t1", RoleWorker, "", ""}})
	if !ok {
		t.Fatal("a 4.6 GB median was refused with 5.0 GB free")
	}
	c.Release()

	setFree(t, 4500*gbDec/1000)
	r := Request{Key: k, Tag: Tag{"run1", "t2", RoleWorker, "", ""}}
	if _, ok := TryAdmit(r); ok {
		t.Fatal("a 4.6 GB median was admitted with 4.5 GB free")
	}
	held := rec.ofKind(EventHeld)
	if len(held) != 1 || held[0].Tag != r.Tag || held[0].Need != 4600*gbDec/1000 {
		t.Fatalf("held events %+v, want one for %v needing the 4.6 GB median", held, r.Tag)
	}
}

func TestAdmitNeverHolds(t *testing.T) {
	rec := newGate(t, 0)
	blocker := mustAdmit(t, req("", "blocker"))
	defer blocker.Release()
	verify := Admit(Request{Key: Key{"c:\\proj", "Verify"}, Tag: Tag{"run1", "", "Verify", "", ""}})
	if verify == nil {
		t.Fatal("Admit returned no claim")
	}
	defer verify.Release()
	if got := rec.kinds(); len(got) != 0 {
		t.Fatalf("Admit emitted %v, want nothing", got)
	}
	if n := LiveClaimsForTest(); n != 2 {
		t.Fatalf("book holds %d claims, want the blocker and the admitted command", n)
	}

	// room for one worker, but not beside the starting command's 3.5 GiB default
	markSeen(blocker)
	setFree(t, 5*gib)
	if _, ok := TryAdmit(req("", "w")); ok {
		t.Fatal("a worker was admitted onto memory a starting plan command is about to use")
	}
}

func TestSetCacheExpiryIsNilSafe(t *testing.T) {
	newGate(t, 64*gib)
	fn := func() (time.Time, bool) { return time.Time{}, false }
	var nilClaim *Claim
	nilClaim.SetCacheExpiry(fn)
	if HasCacheExpiryForTest(nilClaim) {
		t.Fatal("a nil claim reports a cache expiry")
	}
	c := mustAdmit(t, req("", "a"))
	defer c.Release()
	if HasCacheExpiryForTest(c) {
		t.Fatal("a fresh claim reports a cache expiry")
	}
	c.SetCacheExpiry(fn)
	if !HasCacheExpiryForTest(c) {
		t.Fatal("SetCacheExpiry did not store the function")
	}
}

func TestPeakRecordedOnClose(t *testing.T) {
	newGate(t, 64*gib)
	k := Key{"c:\\proj", RoleWorker}
	o := block("a")
	c := mustAdmit(t, Request{Key: k, Tag: Tag{"r1", "a", RoleWorker, "", ""}, Owner: o})
	onJobClosed(o, jobobject.JobStats{Peak: 5 * gib, CPU: 5 * time.Second, Wall: 10 * time.Second})
	flush()
	if got := Estimate(k); got != 5*gib {
		t.Fatalf("estimate after close = %d, want the 5 GiB peak", got)
	}
	if got := EstimateMillicores(k); got != 500 {
		t.Fatalf("cores after a close at 5 s CPU over 10 s wall = %d, want 500 millicores", got)
	}
	if !c.released {
		t.Fatal("a block claim stayed in the book after its job closed")
	}

	// two live jobs under one owner both record
	k2 := Key{"c:\\proj", RoleReviewer}
	o2 := block("twice")
	for range 2 {
		mustAdmit(t, Request{Key: k2, Tag: Tag{"r1", "b", RoleReviewer, "", ""}, Owner: o2})
	}
	onJobClosed(o2, jobobject.JobStats{Peak: 2 * gib})
	onJobClosed(o2, jobobject.JobStats{Peak: 4 * gib})
	onJobClosed(o2, jobobject.JobStats{Peak: 9 * gib}) // no bind left for it
	flush()
	if got := Estimate(k2); got != 3*gib {
		t.Fatalf("estimate after two closes = %d, want the median of 2 and 4 GiB", got)
	}

	var buf bytes.Buffer
	log.SetOutput(&buf)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	onJobClosed(block("never-bound"), jobobject.JobStats{Peak: 7 * gib, CPU: time.Second, Wall: time.Second})
	flush()
	if buf.Len() != 0 {
		t.Fatalf("a close for an owner no claim bound logged: %s", buf.String())
	}
	if got := Estimate(k); got != 5*gib {
		t.Fatalf("a close for an unbound owner changed the estimate to %d", got)
	}
	if got := EstimateMillicores(k); got != 500 {
		t.Fatalf("a close for an unbound owner changed the cores to %d", got)
	}
}

func TestPeakRecordedAfterEarlyRelease(t *testing.T) {
	newGate(t, 64*gib)
	k := Key{"c:\\proj", RoleWorker}
	o := block("done")
	c := mustAdmit(t, Request{Key: k, Tag: Tag{"r1", "a", RoleWorker, "", ""}})
	c.Bind(o)
	ReleaseOwner(o) // the run went done; its lane is reaped later
	if n := LiveClaimsForTest(); n != 0 {
		t.Fatalf("book holds %d claims after ReleaseOwner", n)
	}
	onJobClosed(o, jobobject.JobStats{Peak: 6 * gib})
	flush()
	if got := Estimate(k); got != 6*gib {
		t.Fatalf("estimate after a close past the release = %d, want the 6 GiB peak", got)
	}
}

// readCores makes the gate read cores logical cores and no outside load, and CPU through those seams.
func readCores(t *testing.T, cores int) {
	t.Helper()
	t.Cleanup(SetCoresForTest(cores))
	t.Cleanup(SetBusyCPUForTest(func() (time.Duration, error) { return 0, nil }))
}

// the 2026-12-09 burst: runs started within seconds all admit before any job shows a rate, unless each start
// reserves its cores from admission
func TestBurstAdmitsWhatCoresCover(t *testing.T) {
	rec := newGate(t, 64*gib)
	readCores(t, 4)
	for _, id := range []string{"a", "b", "c", "d"} {
		defer mustAdmit(t, req("", id)).Release()
	}
	r := req("run1", "e")
	c, why := TryAdmitOrWhy(r)
	if c != nil || why == nil {
		t.Fatalf("a fifth worker admitted on 4 cores each reserved by a 1-core estimate: claim %v", c)
	}
	if why.Resource != ResourceCPU || why.FreeMillicores != 0 || why.NeedMillicores != 1000 {
		t.Fatalf("shortfall %+v, want cpu with 0 free and 1000 needed", *why)
	}
	held := rec.ofKind(EventHeld)
	if len(held) != 1 || held[0].Resource != ResourceCPU || held[0].FreeMillicores != 0 || held[0].NeedMillicores != 1000 {
		t.Fatalf("held events %+v, want one on cpu with 0 free and 1000 needed", held)
	}
}

func TestShortOnMemoryAndCPUReportsMemory(t *testing.T) {
	rec := newGate(t, gib)
	readCores(t, 1)
	defer mustAdmit(t, req("", "a")).Release()
	_, why := TryAdmitOrWhy(req("run1", "b"))
	if why == nil || why.Resource != ResourceMemory {
		t.Fatalf("shortfall %+v, want memory", why)
	}
	if held := rec.ofKind(EventHeld); len(held) != 1 || held[0].Resource != ResourceMemory {
		t.Fatalf("held events %+v, want one on memory", held)
	}
}

// work that must progress is never held, but its cores count against the next request
func TestAdmitReservesCores(t *testing.T) {
	newGate(t, 64*gib)
	readCores(t, 4)
	defer Admit(Request{Key: Key{"c:\\proj", "Verify"}, Tag: Tag{"run1", "", "Verify", "", ""}}).Release()
	defer Admit(req("", "a")).Release()
	if _, why := TryAdmitOrWhy(req("", "b")); why == nil || why.Resource != ResourceCPU {
		t.Fatalf("shortfall %+v, want cpu: a 4-core Verify and a worker hold all 4 cores", why)
	}
}
