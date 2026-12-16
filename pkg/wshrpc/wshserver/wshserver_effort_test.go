package wshserver

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func cleanupEffort(t *testing.T, oid string) {
	t.Helper()
	t.Cleanup(func() {
		if err := effortstore.Delete(context.Background(), oid); err != nil {
			t.Errorf("cleanup effort: %v", err)
		}
	})
}

func TestEffortCreateAndMutateRoundTrip(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	rtn, err := ws.EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{
		Title: "Scenario gate clearance", Ticket: "SIEM-1662",
		Chunks: []wshrpc.CommandEffortChunkSeed{{Label: "Phase 1"}, {Label: "Phase 2", Owner: "soc"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, rtn.EffortOID)

	got, err := ws.EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{
		EffortOID: rtn.EffortOID,
		Ops: []wshrpc.EffortOp{
			{Op: "setChunkStatus", Chunk: "Phase 1", Status: "done"},
			{Op: "addChunk", Label: "Phase 3"},
			{Op: "advance"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got.Effort.Chunks[0].Status != "done" || got.Effort.Chunks[1].Status != "active" || len(got.Effort.Chunks) != 3 {
		t.Fatalf("mutate result: %+v", got.Effort.Chunks)
	}
}

func TestEffortCreateValidation(t *testing.T) {
	ws := &WshServer{}
	_, err := ws.EffortCreateCommand(context.Background(), wshrpc.CommandEffortCreateData{
		Title:  "",
		Chunks: []wshrpc.CommandEffortChunkSeed{{Label: "x"}},
	})
	if err == nil || !strings.Contains(err.Error(), "EC-INVALID-TITLE") {
		t.Fatalf("want EC-INVALID-TITLE, got %v", err)
	}
	_, err = ws.EffortCreateCommand(context.Background(), wshrpc.CommandEffortCreateData{
		Title:  "dup",
		Chunks: []wshrpc.CommandEffortChunkSeed{{Label: "a"}, {Label: "a"}},
	})
	if err == nil || !strings.Contains(err.Error(), "EC-DUPLICATE-LABEL") {
		t.Fatalf("want EC-DUPLICATE-LABEL, got %v", err)
	}
}

func TestEffortMutateAtomicBatchRejected(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	rtn, err := ws.EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{Title: "atomic"})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, rtn.EffortOID)
	_, err = ws.EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{
		EffortOID: rtn.EffortOID,
		Ops: []wshrpc.EffortOp{
			{Op: "rename", Title: "should-not-stick"},
			{Op: "setChunkStatus", Chunk: "nope", Status: "done"},
		},
	})
	if err == nil || !strings.Contains(err.Error(), "EC-UNKNOWN-CHUNK") {
		t.Fatalf("want EC-UNKNOWN-CHUNK, got %v", err)
	}
	got, gerr := effortstore.Get(ctx, rtn.EffortOID)
	if gerr != nil {
		t.Fatal(gerr)
	}
	if got.Title != "atomic" {
		t.Fatalf("batch not atomic: %+v", got)
	}
}

func TestEffortMutateUnknownEffort(t *testing.T) {
	ws := &WshServer{}
	_, err := ws.EffortMutateCommand(context.Background(), wshrpc.CommandEffortMutateData{
		EffortOID: "00000000-0000-0000-0000-000000000000",
		Ops:       []wshrpc.EffortOp{{Op: "rename", Title: "x"}},
	})
	if err == nil || !strings.Contains(err.Error(), "not found") {
		t.Fatalf("want not-found error, got %v", err)
	}
}

func TestEffortLinkParentValidation(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	parent, err := ws.EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{Title: "parent"})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, parent.EffortOID)
	child, err := ws.EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{Title: "child"})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, child.EffortOID)
	// self-link rejected
	_, err = ws.EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{
		EffortOID: parent.EffortOID,
		Ops:       []wshrpc.EffortOp{{Op: "link", ParentOID: parent.EffortOID}},
	})
	if err == nil || !strings.Contains(err.Error(), "EC-BAD-PARENT") {
		t.Fatalf("want EC-BAD-PARENT, got %v", err)
	}
	// unknown parent rejected
	_, err = ws.EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{
		EffortOID: child.EffortOID,
		Ops:       []wshrpc.EffortOp{{Op: "link", ParentOID: "00000000-0000-0000-0000-000000000000"}},
	})
	if err == nil || !strings.Contains(err.Error(), "EC-BAD-PARENT") {
		t.Fatalf("want EC-BAD-PARENT, got %v", err)
	}
	// valid link
	_, err = ws.EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{
		EffortOID: child.EffortOID,
		Ops:       []wshrpc.EffortOp{{Op: "link", ParentOID: parent.EffortOID}},
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestEffortListAndGet(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	rtn, err := ws.EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{Title: "listed", Project: "proj-a"})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, rtn.EffortOID)
	archived, err := ws.EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{Title: "archived"})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, archived.EffortOID)
	if _, err := ws.EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{
		EffortOID: archived.EffortOID,
		Ops:       []wshrpc.EffortOp{{Op: "setStatus", Status: "archived"}},
	}); err != nil {
		t.Fatal(err)
	}
	list, err := ws.EffortListCommand(ctx, wshrpc.CommandEffortListData{})
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range list.Efforts {
		if s.ORef == "effort:"+archived.EffortOID {
			t.Fatalf("archived effort leaked into list: %+v", list.Efforts)
		}
	}
	// get works for archived
	got, err := ws.EffortGetCommand(ctx, wshrpc.CommandEffortGetData{EffortOID: archived.EffortOID})
	if err != nil {
		t.Fatal(err)
	}
	if got.Effort.Status != "archived" {
		t.Fatalf("get: %+v", got.Effort)
	}
}

func TestEffortListIncludeArchived(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	active, err := ws.EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{Title: "still going"})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, active.EffortOID)
	archived, err := ws.EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{Title: "put away"})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, archived.EffortOID)
	if _, err := ws.EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{
		EffortOID: archived.EffortOID,
		Ops:       []wshrpc.EffortOp{{Op: "setStatus", Status: "archived"}},
	}); err != nil {
		t.Fatal(err)
	}
	list, err := ws.EffortListCommand(ctx, wshrpc.CommandEffortListData{IncludeArchived: true})
	if err != nil {
		t.Fatal(err)
	}
	var sawActive, sawArchived bool
	for _, s := range list.Efforts {
		switch s.ORef {
		case "effort:" + active.EffortOID:
			sawActive = true
		case "effort:" + archived.EffortOID:
			sawArchived = true
		}
	}
	if !sawArchived {
		t.Fatalf("includearchived did not return the archived effort: %+v", list.Efforts)
	}
	if !sawActive {
		t.Fatalf("includearchived dropped the active effort: %+v", list.Efforts)
	}
}

// `wsh effort list` prints ids as effort:<oid>, so that form arrives wherever an id does; it must be
// stored bare, since every reader rebuilds the oref by prefixing
func TestEffortParentInORefFormIsStoredBare(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	parent, err := ws.EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{Title: "parent"})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, parent.EffortOID)
	prefixed := "effort:" + parent.EffortOID

	created, err := ws.EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{Title: "created child", ParentOID: prefixed})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, created.EffortOID)
	got, err := effortstore.Get(ctx, created.EffortOID)
	if err != nil {
		t.Fatal(err)
	}
	if got.ParentOID != parent.EffortOID {
		t.Fatalf("create: ParentOID = %q, want %q", got.ParentOID, parent.EffortOID)
	}

	linked, err := ws.EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{Title: "linked child"})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, linked.EffortOID)
	rtn, err := ws.EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{
		EffortOID: linked.EffortOID,
		Ops:       []wshrpc.EffortOp{{Op: "link", ParentOID: prefixed}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if rtn.Effort.ParentOID != parent.EffortOID {
		t.Fatalf("link: ParentOID = %q, want %q", rtn.Effort.ParentOID, parent.EffortOID)
	}
}

func TestEffortSelfLinkRejectedAcrossIDForms(t *testing.T) {
	ctx := context.Background()
	ws := &WshServer{}
	e, err := ws.EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{Title: "self"})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, e.EffortOID)
	prefixed := "effort:" + e.EffortOID
	for _, c := range [][2]string{{prefixed, e.EffortOID}, {e.EffortOID, prefixed}} {
		_, err := ws.EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{
			EffortOID: c[0],
			Ops:       []wshrpc.EffortOp{{Op: "link", ParentOID: c[1]}},
		})
		if err == nil || !strings.Contains(err.Error(), "EC-BAD-PARENT") {
			t.Fatalf("link %s --parent %s: want EC-BAD-PARENT, got %v", c[0], c[1], err)
		}
	}
}

// deleting an autonomous initiative stops its conductor, which nothing would feed, gate or stop once the record went
func TestEffortDeleteClosesAnAutonomousInitiativesConductor(t *testing.T) {
	ctx := context.Background()
	stubConductor(t, nil)
	e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, 1)
	tabId := strings.TrimPrefix(e.Autonomy.Conductor, "tab:")
	seedWorkspace(t, tabId)

	if err := (&WshServer{}).EffortDeleteCommand(ctx, wshrpc.CommandEffortDeleteData{EffortOID: e.OID}); err != nil {
		t.Fatal(err)
	}
	if _, err := effortstore.Get(ctx, e.OID); !errors.Is(err, wstore.ErrNotFound) {
		t.Fatalf("after delete: get err = %v, want not found", err)
	}
	if tab, _ := wstore.DBGet[*waveobj.Tab](ctx, tabId); tab != nil {
		t.Fatalf("the conductor's tab %s stayed open", tabId)
	}
}

// the chunk changes that end a check-in raised at 4 of a baseline of 2, and those that leave it up
func TestChunkChangesClearTheCheckIn(t *testing.T) {
	const cleared = "initiative: check-in: cleared"
	set := func(chunk, status string) wshrpc.EffortOp {
		return wshrpc.EffortOp{Op: "setChunkStatus", Chunk: chunk, Status: status}
	}
	closeAllBut4 := []wshrpc.EffortOp{set("c1", "done"), set("c2", "skipped"), set("c3", "deferred")}
	remove := wshrpc.EffortOp{Op: "removeChunk", Chunk: "c4"}
	cases := []struct {
		name   string
		ops    []wshrpc.EffortOp
		posted []string
	}{
		{"a removed chunk", []wshrpc.EffortOp{remove}, []string{cleared}},
		{"the last open chunk done", append(slices.Clone(closeAllBut4), set("c4", "done")), []string{cleared}},
		{"the last open chunk skipped", append(slices.Clone(closeAllBut4), set("c4", "skipped")), []string{cleared}},
		{"the last open chunk deferred", append(slices.Clone(closeAllBut4), set("c4", "deferred")), []string{cleared}},
		{"one left pending", closeAllBut4, nil},
		{"one left parked", append(slices.Clone(closeAllBut4), set("c4", "blocked")), nil},
		{"one removed and one added", []wshrpc.EffortOp{remove, {Op: "addChunk", Label: "c5"}}, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, posted := stubConductor(t, nil)
			e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn, Baseline: 2, CheckInTs: 5}, 4)
			mutate := func(ops ...wshrpc.EffortOp) *waveobj.Effort {
				t.Helper()
				rtn, err := (&WshServer{}).EffortMutateCommand(context.Background(), wshrpc.CommandEffortMutateData{EffortOID: e.OID, Ops: ops})
				if err != nil {
					t.Fatal(err)
				}
				return rtn.Effort
			}
			state, events := waveobj.EffortAuto_CheckIn, []string(nil)
			if c.posted != nil {
				state, events = waveobj.EffortAuto_Auto, []string{"checkin-answered|cleared"}
			}
			// what the write itself returned
			if got := mutate(c.ops...).Autonomy.State; got != state {
				t.Fatalf("state %s, want %s", got, state)
			}
			mutate(wshrpc.EffortOp{Op: "appendNote", Chunk: "c1", Note: "a later change"})
			if !slices.Equal(*posted, c.posted) {
				t.Fatalf("posted %q, want %q once", *posted, c.posted)
			}
			if got := initiativeEvents(t, e.OID); !slices.Equal(got, events) {
				t.Fatalf("events %q, want %q", got, events)
			}
			if got := mutate(wshrpc.EffortOp{Op: "addChunk", Label: "c6"}, wshrpc.EffortOp{Op: "addChunk", Label: "c7"}).Autonomy.State; got != waveobj.EffortAuto_CheckIn {
				t.Fatalf("chunks added past the threshold left state %s, want the check-in", got)
			}
		})
	}
}

func TestUnblockCarriesTheUsersAnswer(t *testing.T) {
	ctx := context.Background()
	_, posted := stubConductor(t, nil)
	e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, 1)
	conductorTab, conductorBlock := seedConductorTab(t, e.OID, nil)
	_, workerBlock := seedConductorTab(t, e.OID, waveobj.MetaMapType{agentworker.MetaParentTab: conductorTab})
	_, otherBlock := sessionTerminal(t)
	const plain = "initiative: chunk unblocked: c1"
	cases := []struct {
		name, source, author, note string
		want                       []string
	}{
		{"the user, with an answer", "", "you", "drop it", []string{plain + ` (the user answered: "drop it")`}},
		{"the user, with none", "", "you", "", []string{plain}},
		{"the user, with a blank one", "", "you", "  \n", []string{plain}},
		{"another agent", otherBlock, "", "taking this", []string{plain}},
		{"the conductor", conductorBlock, "", "on my best call", nil},
		{"its worker", workerBlock, "", "on it", nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			*posted = nil
			var rtn *wshrpc.CommandEffortMutateRtnData
			for _, op := range []wshrpc.EffortOp{
				{Op: "setChunkStatus", Chunk: "c1", Status: "blocked", Note: "amend the line, or drop the chunk?"},
				{Op: "setChunkStatus", Chunk: "c1", Status: "pending", Note: c.note},
			} {
				var err error
				if rtn, err = (&WshServer{}).EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{
					EffortOID: e.OID, Ops: []wshrpc.EffortOp{op}, SourceBlock: c.source, Author: c.author,
				}); err != nil {
					t.Fatal(err)
				}
			}
			if !slices.Equal(*posted, c.want) {
				t.Fatalf("posted %q, want %q", *posted, c.want)
			}
			notes := rtn.Effort.Chunks[0].Notes
			if newest := notes[len(notes)-1].Text; !strings.Contains(newest, c.note) {
				t.Fatalf("the chunk's newest note is %q, want it to hold %q", newest, c.note)
			}
		})
	}
}

// a run's leftovers go in its report: none of its agents adds a chunk to an autonomous initiative
func TestARunAddsNoChunkToAnAutonomousInitiative(t *testing.T) {
	ctx := context.Background()
	stubConductor(t, nil)
	runTab, runBlock := sessionTerminal(t)
	if err := wstore.StampWorkerOwner(ctx, "tab:"+runTab, "run:"+uuid.NewString(), "channel:"+uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	_, helperBlock := seedConductorTab(t, "", waveobj.MetaMapType{agentworker.MetaParentTab: runTab})
	add := wshrpc.EffortOp{Op: "addChunk", Label: "leftover"}
	note := wshrpc.EffortOp{Op: "appendNote", Chunk: "c1", Note: "its report"}
	mutate := func(oid, source string, ops ...wshrpc.EffortOp) error {
		_, err := (&WshServer{}).EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{EffortOID: oid, SourceBlock: source, Ops: ops})
		return err
	}

	for _, state := range []string{waveobj.EffortAuto_Kickoff, waveobj.EffortAuto_Auto, waveobj.EffortAuto_Paused, waveobj.EffortAuto_CheckIn,
		waveobj.EffortAuto_Usage, waveobj.EffortAuto_Stopped, waveobj.EffortAuto_Review, waveobj.EffortAuto_Done} {
		t.Run("refused in "+state, func(t *testing.T) {
			e := autoEffort(t, waveobj.EffortAutonomy{State: state, Baseline: 5}, 1)
			for who, source := range map[string]string{"the run's agent": runBlock, "an agent it started": helperBlock} {
				if err := mutate(e.OID, source, note, add); err == nil || !strings.Contains(err.Error(), "report") {
					t.Fatalf("%s: err = %v, want a refusal naming the report", who, err)
				}
			}
			if c := mustEffort(t, e.OID).Chunks; len(c) != 1 || len(c[0].Notes) != 0 {
				t.Fatalf("a refused batch left %+v", c)
			}
			if err := mutate(e.OID, runBlock, note); err != nil {
				t.Fatalf("the run's note was refused: %v", err)
			}
		})
	}

	e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Baseline: 5}, 1)
	conductorTab, conductorBlock := seedConductorTab(t, e.OID, nil)
	_, workerBlock := seedConductorTab(t, e.OID, waveobj.MetaMapType{agentworker.MetaParentTab: conductorTab})
	ordinary := newLinkEffort(t, &WshServer{}, "ordinary")
	for _, c := range []struct{ name, oid, source string }{
		{"the conductor", e.OID, conductorBlock},
		{"its worker", e.OID, workerBlock},
		{"the user", e.OID, ""},
		{"a run on an ordinary initiative", ordinary, runBlock},
	} {
		t.Run(c.name+" adds one", func(t *testing.T) {
			if err := mutate(c.oid, c.source, wshrpc.EffortOp{Op: "addChunk", Label: c.name}); err != nil {
				t.Fatal(err)
			}
		})
	}
}
