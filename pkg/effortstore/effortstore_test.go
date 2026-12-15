// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package effortstore

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wavevault"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func useTempRoot(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	t.Cleanup(UseRootForTest(root))
	return root
}

func effortFile(root, oid string) string {
	return filepath.Join(root, wavevault.EffortsDir, oid+".json")
}

func mustCreate(t *testing.T, e *waveobj.Effort) *waveobj.Effort {
	t.Helper()
	if err := Create(context.Background(), e); err != nil {
		t.Fatal(err)
	}
	return e
}

func TestCreateGetRoundTrip(t *testing.T) {
	root := useTempRoot(t)
	e := mustCreate(t, &waveobj.Effort{Title: "Scenario gate clearance", Ticket: "SIEM-1662",
		Chunks: []waveobj.EffortChunk{{Label: "Phase 1", Status: "pending"}, {Label: "Phase 2", Status: "done"}},
		Meta:   waveobj.MetaMapType{"k": "v"}})
	if _, err := os.Stat(effortFile(root, e.OID)); err != nil {
		t.Fatalf("effort file not written: %v", err)
	}
	got, err := Get(context.Background(), e.OID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != "Scenario gate clearance" || got.Ticket != "SIEM-1662" || len(got.Chunks) != 2 || got.Meta["k"] != "v" {
		t.Fatalf("round-trip mismatch: %+v", got)
	}
	b, err := os.ReadFile(effortFile(root, e.OID))
	if err != nil {
		t.Fatal(err)
	}
	want, _ := wavevault.MarshalEffort(got)
	if !bytes.Equal(b, want) {
		t.Fatalf("file is not MarshalEffort output:\n%s", b)
	}
}

// an effort file written before the kept-branch, gate-wait, stop and no-commit fields loads and saves back
// without any of them; the file is literal json so the types under test do not produce it
func TestOldShapeFileSavesWithoutNewFields(t *testing.T) {
	root := useTempRoot(t)
	const oid = "old-shape"
	path := effortFile(root, oid)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	old := `{"oid":"old-shape","version":1,"title":"old","status":"active","createdts":1,"updatedts":1,"chunks":[],` +
		`"autonomy":{"state":"auto","conductor":"tab:t1"}}`
	if err := os.WriteFile(path, []byte(old), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := Update(context.Background(), oid, func(x *waveobj.Effort) error {
		x.Title = "renamed"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(b, []byte(`"conductor": "tab:t1"`)) && !bytes.Contains(b, []byte(`"conductor":"tab:t1"`)) {
		t.Fatalf("autonomy record lost on save:\n%s", b)
	}
	for _, key := range []string{"keptbranch", "gatewait", "stoppedts", "nocommits"} {
		if bytes.Contains(b, []byte(`"`+key+`"`)) {
			t.Fatalf("an effort without %s saved one:\n%s", key, b)
		}
	}
}

func TestCreateDefaults(t *testing.T) {
	useTempRoot(t)
	e := mustCreate(t, &waveobj.Effort{Title: "t", Version: 7})
	if e.OID == "" || e.Status != "active" || e.Version != 1 || e.CreatedTs == 0 || e.UpdatedTs != e.CreatedTs {
		t.Fatalf("defaults not set: %+v", e)
	}
	kept := mustCreate(t, &waveobj.Effort{OID: "fixed-oid", Title: "t", Status: "paused"})
	if kept.OID != "fixed-oid" || kept.Status != "paused" {
		t.Fatalf("given oid/status overwritten: %+v", kept)
	}
	if err := Create(context.Background(), &waveobj.Effort{OID: "fixed-oid", Title: "dup"}); err == nil {
		t.Fatal("creating an existing oid succeeded")
	}
	// a plan not made yet reads as no chunks, never null: the frontend's Hub tab crashed reading null chunks
	if got, err := Get(context.Background(), e.OID); err != nil || got.Chunks == nil {
		t.Fatalf("Get of an effort created without chunks: chunks %v, err %v; want an empty list", got.Chunks, err)
	}
}

func TestUpdateBumpsVersionAndTs(t *testing.T) {
	useTempRoot(t)
	e := mustCreate(t, &waveobj.Effort{Title: "before"})
	time.Sleep(2 * time.Millisecond)
	if err := Update(context.Background(), e.OID, func(x *waveobj.Effort) error {
		x.Title = "after"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	got, err := Get(context.Background(), e.OID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != "after" || got.Version != 2 || got.UpdatedTs <= e.UpdatedTs || got.CreatedTs != e.CreatedTs {
		t.Fatalf("update not applied: %+v (created %+v)", got, e)
	}
}

func TestUpdateFnErrorLeavesFileUntouched(t *testing.T) {
	root := useTempRoot(t)
	e := mustCreate(t, &waveobj.Effort{Title: "keep"})
	before, err := os.ReadFile(effortFile(root, e.OID))
	if err != nil {
		t.Fatal(err)
	}
	boom := errors.New("boom")
	err = Update(context.Background(), e.OID, func(x *waveobj.Effort) error {
		x.Title = "changed"
		return boom
	})
	if !errors.Is(err, boom) {
		t.Fatalf("want fn error, got %v", err)
	}
	after, err := os.ReadFile(effortFile(root, e.OID))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(before, after) {
		t.Fatalf("file changed after fn error:\n%s", after)
	}
	got, _ := Get(context.Background(), e.OID)
	if got.Title != "keep" {
		t.Fatalf("cache changed after fn error: %+v", got)
	}
}

func TestUpdateMissingIsNotFound(t *testing.T) {
	useTempRoot(t)
	err := Update(context.Background(), "nope", func(*waveobj.Effort) error { return nil })
	if !errors.Is(err, wstore.ErrNotFound) {
		t.Fatalf("want ErrNotFound, got %v", err)
	}
	if _, err := Get(context.Background(), "nope"); !errors.Is(err, wstore.ErrNotFound) || !strings.Contains(err.Error(), "not found") {
		t.Fatalf("want not-found error, got %v", err)
	}
}

func TestGetAllSortedByUpdatedDesc(t *testing.T) {
	useTempRoot(t)
	old := mustCreate(t, &waveobj.Effort{Title: "older"})
	time.Sleep(2 * time.Millisecond)
	mid := mustCreate(t, &waveobj.Effort{Title: "mid"})
	time.Sleep(2 * time.Millisecond)
	if err := Update(context.Background(), old.OID, func(*waveobj.Effort) error { return nil }); err != nil {
		t.Fatal(err)
	}
	all, err := GetAll(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 2 || all[0].OID != old.OID || all[1].OID != mid.OID {
		t.Fatalf("want newest-updated first, got %+v", all)
	}
}

func TestGetAllWithGlobCharsInVaultPath(t *testing.T) {
	root := filepath.Join(t.TempDir(), "vault [work]")
	t.Cleanup(UseRootForTest(root))
	e := mustCreate(t, &waveobj.Effort{Title: "listed"})
	all, err := GetAll(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 1 || all[0].OID != e.OID {
		t.Fatalf("want the one effort, got %+v", all)
	}
}

func TestGetAllEmptyVault(t *testing.T) {
	useTempRoot(t)
	all, err := GetAll(context.Background())
	if err != nil || len(all) != 0 {
		t.Fatalf("want empty list, got %v %v", all, err)
	}
}

func TestGetAllRereadsChangedFile(t *testing.T) {
	root := useTempRoot(t)
	e := mustCreate(t, &waveobj.Effort{Title: "first"})
	if _, err := GetAll(context.Background()); err != nil { // warm the cache
		t.Fatal(err)
	}
	e.Title = "edited by hand"
	b, _ := wavevault.MarshalEffort(e)
	path := effortFile(root, e.OID)
	if err := os.WriteFile(path, b, 0o644); err != nil {
		t.Fatal(err)
	}
	later := time.Now().Add(time.Hour)
	if err := os.Chtimes(path, later, later); err != nil {
		t.Fatal(err)
	}
	all, err := GetAll(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 1 || all[0].Title != "edited by hand" {
		t.Fatalf("changed file not re-read: %+v", all)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if all, _ := GetAll(context.Background()); len(all) != 0 {
		t.Fatalf("removed file still listed: %+v", all)
	}
}

func TestGetAllSkipsMalformed(t *testing.T) {
	root := useTempRoot(t)
	good := mustCreate(t, &waveobj.Effort{Title: "good"})
	bad := effortFile(root, "broken")
	if err := os.WriteFile(bad, []byte("{not json"), 0o644); err != nil {
		t.Fatal(err)
	}
	all, err := GetAll(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 1 || all[0].OID != good.OID {
		t.Fatalf("want only the good effort, got %+v", all)
	}
	_, err = Get(context.Background(), "broken")
	if err == nil || !strings.Contains(err.Error(), "broken.json") {
		t.Fatalf("want an error naming the file, got %v", err)
	}
}

func TestGetReturnsIndependentCopy(t *testing.T) {
	useTempRoot(t)
	e := mustCreate(t, &waveobj.Effort{Title: "orig",
		Chunks: []waveobj.EffortChunk{{Label: "a", Notes: []waveobj.EffortNote{{Ts: 1, Text: "n"}},
			WorkRefs: []waveobj.ChunkWorkRef{{Kind: "run", ORef: "run:x"}}}},
		Notes:  []waveobj.EffortNote{{Ts: 1, Text: "n"}},
		Events: []waveobj.EffortEvent{{Ts: 1, Kind: "effort-created"}},
		Jira: &waveobj.EffortJira{Summary: "s", Acceptance: []string{"c"},
			LastPost: &waveobj.EffortJiraPost{From: "To Do"}},
		Meta: waveobj.MetaMapType{"nested": map[string]any{"k": "v"}, "list": []any{"x"}}})
	mutate := func(x *waveobj.Effort) {
		x.Title = "mutated"
		x.Chunks[0].Label = "mutated"
		x.Chunks[0].Notes[0].Text = "mutated"
		x.Chunks[0].WorkRefs[0].ORef = "mutated"
		x.Notes[0].Text = "mutated"
		x.Events[0].Kind = "mutated"
		x.Jira.Summary = "mutated"
		x.Jira.Acceptance[0] = "mutated"
		x.Jira.LastPost.From = "mutated"
		x.Meta["nested"].(map[string]any)["k"] = "mutated"
		x.Meta["list"].([]any)[0] = "mutated"
		x.Meta["added"] = true
	}
	got, err := Get(context.Background(), e.OID)
	if err != nil {
		t.Fatal(err)
	}
	mutate(got)
	all, err := GetAll(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	mutate(all[0])
	for _, read := range []func() (*waveobj.Effort, error){
		func() (*waveobj.Effort, error) { return Get(context.Background(), e.OID) },
		func() (*waveobj.Effort, error) {
			all, err := GetAll(context.Background())
			if err != nil {
				return nil, err
			}
			return all[0], nil
		},
	} {
		x, err := read()
		if err != nil {
			t.Fatal(err)
		}
		if x.Title != "orig" || x.Chunks[0].Label != "a" || x.Chunks[0].Notes[0].Text != "n" ||
			x.Chunks[0].WorkRefs[0].ORef != "run:x" || x.Notes[0].Text != "n" || x.Events[0].Kind != "effort-created" ||
			x.Jira.Summary != "s" || x.Jira.Acceptance[0] != "c" || x.Jira.LastPost.From != "To Do" ||
			x.Meta["nested"].(map[string]any)["k"] != "v" || x.Meta["list"].([]any)[0] != "x" || x.Meta.HasKey("added") {
			t.Fatalf("cache corrupted by a caller's mutation: %+v", x)
		}
	}
}

// `wsh effort list` prints each effort as an oref, and agents paste it straight into show/update/delete
func TestGetUpdateDeleteAcceptTheORef(t *testing.T) {
	root := useTempRoot(t)
	e := mustCreate(t, &waveobj.Effort{Title: "by oref"})
	oref := waveobj.OType_Effort + ":" + e.OID
	if got, err := Get(context.Background(), oref); err != nil || got.OID != e.OID {
		t.Fatalf("Get(%q) = %+v, %v", oref, got, err)
	}
	if err := Update(context.Background(), oref, func(x *waveobj.Effort) error { x.Title = "renamed"; return nil }); err != nil {
		t.Fatalf("Update(%q): %v", oref, err)
	}
	if got, _ := Get(context.Background(), e.OID); got == nil || got.Title != "renamed" {
		t.Fatalf("update by oref did not land: %+v", got)
	}
	if err := Delete(context.Background(), oref); err != nil {
		t.Fatalf("Delete(%q): %v", oref, err)
	}
	if _, err := os.Stat(effortFile(root, e.OID)); !os.IsNotExist(err) {
		t.Fatalf("file still present after delete by oref: %v", err)
	}
}

func TestDeleteRemovesFile(t *testing.T) {
	root := useTempRoot(t)
	e := mustCreate(t, &waveobj.Effort{Title: "gone"})
	if err := Delete(context.Background(), e.OID); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(effortFile(root, e.OID)); !os.IsNotExist(err) {
		t.Fatalf("file still present: %v", err)
	}
	if _, err := Get(context.Background(), e.OID); !errors.Is(err, wstore.ErrNotFound) {
		t.Fatalf("want not found after delete, got %v", err)
	}
	if all, _ := GetAll(context.Background()); len(all) != 0 {
		t.Fatalf("deleted effort still listed: %+v", all)
	}
}

func TestConcurrentUpdatesSameOID(t *testing.T) {
	useTempRoot(t)
	e := mustCreate(t, &waveobj.Effort{Title: "busy"})
	const n = 20
	var wg sync.WaitGroup
	errs := make(chan error, n)
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs <- Update(context.Background(), e.OID, func(x *waveobj.Effort) error {
				x.Notes = append(x.Notes, waveobj.EffortNote{Ts: int64(i), Text: fmt.Sprintf("note %d", i)})
				return nil
			})
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	got, err := Get(context.Background(), e.OID)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Notes) != n || got.Version != n+1 {
		t.Fatalf("want %d notes and version %d, got %d notes, version %d", n, n+1, len(got.Notes), got.Version)
	}
}

// a sync holds the vault lock while it merges the remote side into the file; an Update that arrives
// meanwhile must apply its change on top of the merged file, not over it
func TestUpdateWaitingOnSyncKeepsItsMerge(t *testing.T) {
	root := useTempRoot(t)
	e := mustCreate(t, &waveobj.Effort{Title: "synced"})
	path := effortFile(root, e.OID)

	unlockSync := wavevault.LockRoot(root)
	done := make(chan error, 1)
	go func() {
		done <- Update(context.Background(), e.OID, func(x *waveobj.Effort) error {
			x.Notes = append(x.Notes, waveobj.EffortNote{Ts: 2, Text: "local"})
			return nil
		})
	}()
	time.Sleep(100 * time.Millisecond) // let Update reach the vault lock
	// read the file as a sync does: Update holds the path lock, so Get would wait on it
	cur, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	merged, err := wavevault.ParseEffort(cur)
	if err != nil {
		t.Fatal(err)
	}
	merged.Notes = append(merged.Notes, waveobj.EffortNote{Ts: 1, Text: "from the other machine"})
	b, err := wavevault.MarshalEffort(merged)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o644); err != nil {
		t.Fatal(err)
	}
	unlockSync()
	if err := <-done; err != nil {
		t.Fatal(err)
	}

	got, err := Get(context.Background(), e.OID)
	if err != nil {
		t.Fatal(err)
	}
	texts := []string{}
	for _, n := range got.Notes {
		texts = append(texts, n.Text)
	}
	if !slices.Contains(texts, "from the other machine") || !slices.Contains(texts, "local") {
		t.Fatalf("want the merged note and the local note, got %v", texts)
	}
}

func TestWritesPokeSync(t *testing.T) {
	useTempRoot(t)
	wavevault.PokedForTest()
	e := mustCreate(t, &waveobj.Effort{Title: "poke"})
	if !wavevault.PokedForTest() {
		t.Fatal("Create did not poke sync")
	}
	if err := Update(context.Background(), e.OID, func(*waveobj.Effort) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if !wavevault.PokedForTest() {
		t.Fatal("Update did not poke sync")
	}
	if err := Delete(context.Background(), e.OID); err != nil {
		t.Fatal(err)
	}
	if !wavevault.PokedForTest() {
		t.Fatal("Delete did not poke sync")
	}
}

type eventRecorder struct {
	mu     sync.Mutex
	events []string
}

func (r *eventRecorder) SendEvent(_ string, event wps.WaveEvent) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.events = append(r.events, event.Event)
}

func (r *eventRecorder) take() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := r.events
	r.events = nil
	return out
}

func recordEffortEvents(t *testing.T) *eventRecorder {
	t.Helper()
	const route = "effortstore-test"
	rec := &eventRecorder{}
	prev := wps.Broker.GetClient()
	wps.Broker.SetClient(rec)
	wps.Broker.Subscribe(route, wps.SubscriptionRequest{Event: wps.Event_EffortUpdate, AllScopes: true})
	t.Cleanup(func() {
		wps.Broker.UnsubscribeAll(route)
		wps.Broker.SetClient(prev)
	})
	return rec
}

func TestWritesAndDeletePublishEffortUpdate(t *testing.T) {
	useTempRoot(t)
	rec := recordEffortEvents(t)
	ctx := context.Background()
	want := []string{wps.Event_EffortUpdate}

	e := mustCreate(t, &waveobj.Effort{Title: "published"})
	if got := rec.take(); !slices.Equal(got, want) {
		t.Fatalf("create published %v, want %v", got, want)
	}
	if err := Update(ctx, e.OID, func(e *waveobj.Effort) error { e.Title = "renamed"; return nil }); err != nil {
		t.Fatal(err)
	}
	if got := rec.take(); !slices.Equal(got, want) {
		t.Fatalf("update published %v, want %v", got, want)
	}
	if err := Delete(ctx, e.OID); err != nil {
		t.Fatal(err)
	}
	if got := rec.take(); !slices.Equal(got, want) {
		t.Fatalf("delete published %v, want %v", got, want)
	}
}

func TestFailedOrNoopChangesPublishNothing(t *testing.T) {
	useTempRoot(t)
	rec := recordEffortEvents(t)
	ctx := context.Background()
	e := mustCreate(t, &waveobj.Effort{Title: "quiet"})
	rec.take()

	if err := Update(ctx, e.OID, func(*waveobj.Effort) error { return errors.New("refused") }); err == nil {
		t.Fatal("update with a failing fn succeeded")
	}
	if err := Create(ctx, &waveobj.Effort{OID: e.OID, Title: "dup"}); err == nil {
		t.Fatal("duplicate create succeeded")
	}
	if err := Delete(ctx, "00000000-0000-0000-0000-000000000000"); err != nil {
		t.Fatal(err)
	}
	if got := rec.take(); len(got) != 0 {
		t.Fatalf("published %v for changes that wrote nothing", got)
	}
}

// every field set, so a slice or pointer Clone forgets shows up as a mutation reaching the cache
func fullReport() *waveobj.EffortReport {
	return &waveobj.EffortReport{
		Ts:      9,
		Done:    []waveobj.EffortReportClause{{Text: "parses", Refs: []string{"#1"}, Reading: "one pass"}},
		Calls:   []waveobj.EffortReportCall{{Text: "cut", Why: "slow", Refs: []string{"run:r1"}}},
		Guards:  []waveobj.EffortReportGuard{{Clause: "no loss", Guard: "test", Status: "ok", Refs: []string{"abcdef1"}}},
		Metrics: []waveobj.EffortReportMetric{{Label: "Final", Before: 10, After: 8, Unit: "s", Refs: []string{"#2"}}},
		Spend:   &waveobj.EffortReportSpend{USD: 1.5, Budget: 2},
		Jobs:    3,
		Chunks:  []waveobj.EffortReportChunk{{N: 1, Name: "parser", USD: 0.5, Refs: []string{"abcdef2"}}},
		Left:    []waveobj.EffortReportNote{{Text: "rebuild", Refs: []string{"#3"}, Warn: true}},
	}
}

func TestAutonomyRoundTripsAndCloneIsDeep(t *testing.T) {
	useTempRoot(t)
	e := mustCreate(t, &waveobj.Effort{Title: "Autonomous", Autonomy: &waveobj.EffortAutonomy{
		State: waveobj.EffortAuto_Auto, Conductor: "tab:t1", Baseline: 6, Pending: []string{"initiative: resumed"},
		PersonHeld: []string{"try the other parser"}, Merge: &waveobj.RunLand{State: "held", Reason: "dirty", Notes: []string{"n"}},
		Standing: &waveobj.EffortStanding{Headline: "on track", Ts: 5,
			Points: []waveobj.EffortStandingPoint{{Label: "next", Text: "chunk 3"}}},
		ReportData: fullReport(),
		GateWait:   &waveobj.EffortGateWait{Resource: "cpu", Project: "arc", Role: "worker", Ts: 7},
	}, KeptBranch: &waveobj.EffortKeptBranch{Branch: "wave/x", KeptTs: 3,
		Merge: &waveobj.RunLand{State: "held", Notes: []string{"n"}}}})
	got, err := Get(context.Background(), e.OID)
	if err != nil {
		t.Fatal(err)
	}
	a := got.Autonomy
	if a == nil || a.State != waveobj.EffortAuto_Auto || a.Conductor != "tab:t1" || a.Baseline != 6 ||
		!slices.Equal(a.Pending, []string{"initiative: resumed"}) || a.Merge == nil || a.Merge.Reason != "dirty" ||
		a.Standing == nil || a.Standing.Headline != "on track" || a.Standing.Ts != 5 ||
		len(a.Standing.Points) != 1 || a.Standing.Points[0].Text != "chunk 3" {
		t.Fatalf("autonomy lost in the round trip: %+v", a)
	}
	if !reflect.DeepEqual(a.ReportData, fullReport()) {
		t.Fatalf("report data lost in the round trip: %+v", a.ReportData)
	}
	a.Pending[0] = "mutated"
	a.PersonHeld[0] = "mutated"
	a.Merge.Notes[0] = "mutated"
	a.GateWait.Role = "mutated"
	got.KeptBranch.Branch = "mutated"
	got.KeptBranch.Merge.Notes[0] = "mutated"
	a.Standing.Points[0].Text = "mutated"
	r := a.ReportData
	r.Done[0].Text, r.Done[0].Refs[0] = "mutated", "mutated"
	r.Calls[0].Text, r.Calls[0].Refs[0] = "mutated", "mutated"
	r.Guards[0].Clause, r.Guards[0].Refs[0] = "mutated", "mutated"
	r.Metrics[0].Label, r.Metrics[0].Refs[0] = "mutated", "mutated"
	r.Spend.USD = 99
	r.Chunks[0].Name, r.Chunks[0].Refs[0] = "mutated", "mutated"
	r.Left[0].Text, r.Left[0].Refs[0] = "mutated", "mutated"
	again, err := Get(context.Background(), e.OID)
	if err != nil {
		t.Fatal(err)
	}
	if again.Autonomy.Standing.Points[0].Text != "chunk 3" {
		t.Fatalf("a caller's mutation reached the cache through standing: %+v", again.Autonomy.Standing)
	}
	if again.Autonomy.Pending[0] != "initiative: resumed" || again.Autonomy.PersonHeld[0] != "try the other parser" ||
		again.Autonomy.Merge.Notes[0] != "n" {
		t.Fatalf("a caller's mutation reached the cache: %+v", again.Autonomy)
	}
	if again.Autonomy.GateWait.Role != "worker" || again.KeptBranch.Branch != "wave/x" || again.KeptBranch.Merge.Notes[0] != "n" {
		t.Fatalf("a caller's mutation reached the cache through the gate wait or kept branch: %+v %+v",
			again.Autonomy.GateWait, again.KeptBranch)
	}
	if !reflect.DeepEqual(again.Autonomy.ReportData, fullReport()) {
		t.Fatalf("a caller's mutation reached the cache through report data: %+v", again.Autonomy.ReportData)
	}
}

// the kickoff and report files sit beside the effort and never read as efforts
func TestWriteFileBesideTheEffort(t *testing.T) {
	root := useTempRoot(t)
	e := mustCreate(t, &waveobj.Effort{Title: "With files"})
	path, err := WriteFile(context.Background(), "effort:"+e.OID, "kickoff", []byte("# Kickoff\n"))
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(root, wavevault.EffortsDir, e.OID+"-kickoff.md"); path != want {
		t.Fatalf("path = %s, want %s", path, want)
	}
	if b, err := os.ReadFile(path); err != nil || string(b) != "# Kickoff\n" {
		t.Fatalf("file = %q, %v", b, err)
	}
	all, err := GetAll(context.Background())
	if err != nil || len(all) != 1 {
		t.Fatalf("GetAll = %d efforts, %v; want the one effort", len(all), err)
	}
	if _, err := WriteFile(context.Background(), "../x", "kickoff", nil); err == nil {
		t.Fatal("an oid outside efforts/ was written")
	}
}
