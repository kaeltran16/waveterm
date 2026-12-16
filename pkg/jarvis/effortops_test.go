package jarvis

import (
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

const effortNow = 1_700_000_000_000

func mkEffort() *waveobj.Effort {
	return &waveobj.Effort{
		Title: "t", Status: "active",
		Chunks: []waveobj.EffortChunk{
			{Label: "Phase 1", Status: "done", UpdatedTs: effortNow},
			{Label: "Phase 2", Status: "active", UpdatedTs: effortNow},
			{Label: "Phase 3", Status: "pending", UpdatedTs: effortNow},
		},
	}
}

func expectErrCode(t *testing.T, err error, code string) {
	t.Helper()
	if err == nil || !strings.Contains(err.Error(), code) {
		t.Fatalf("want error containing %q, got %v", code, err)
	}
}

func TestApplyOpsRename(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "rename", Title: "new title"}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if e.Title != "new title" {
		t.Fatalf("title: %q", e.Title)
	}
}

func TestApplyOpsAddChunkInsertAt(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "addChunk", Label: "Phase 0", At: intPtr(1)}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if len(e.Chunks) != 4 || e.Chunks[0].Label != "Phase 0" {
		t.Fatalf("chunks: %+v", e.Chunks)
	}
}

// at = len+1 is the end of the list, and a new chunk is a feed event
func TestApplyOpsAddChunkAtEndEmitsEvent(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "addChunk", Label: "Phase 4", At: intPtr(4)}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if got := chunkLabels(e); got != "Phase 1, Phase 2, Phase 3, Phase 4" {
		t.Fatalf("chunks: %v", got)
	}
	want := []waveobj.EffortEvent{{Ts: effortNow, Kind: "chunk-added", Label: "Phase 4"}}
	if !reflect.DeepEqual(e.Events, want) {
		t.Fatalf("events: %+v, want %+v", e.Events, want)
	}
}

func TestApplyOpsMoveChunkDown(t *testing.T) {
	e := mkEffort()
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "moveChunk", Chunk: "Phase 2", At: intPtr(3)}}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	if got := chunkLabels(e); got != "Phase 1, Phase 3, Phase 2" {
		t.Fatalf("chunks: %v", got)
	}
}

func TestApplyOpsMoveChunkIndexBounds(t *testing.T) {
	for _, at := range []*int{nil, intPtr(0), intPtr(4)} {
		e := mkEffort()
		err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "moveChunk", Chunk: "Phase 2", At: at}}, "", effortNow)
		expectErrCode(t, err, "EC-INVALID-INDEX")
	}
}

func TestApplyOpsAddChunkDuplicateLabel(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "addChunk", Label: "Phase 2"}}, "", effortNow)
	expectErrCode(t, err, "EC-DUPLICATE-LABEL")
}

func TestApplyOpsRemoveLastChunkGuard(t *testing.T) {
	e := mkEffort()
	e.Chunks = []waveobj.EffortChunk{{Label: "only", Status: "pending"}}
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "removeChunk", Chunk: "only"}}, "", effortNow)
	expectErrCode(t, err, "EC-LAST-CHUNK")
}

// each op is checked against the effort as the batch's earlier ops left it, not as it was before the batch
func TestApplyOpsBatchSeesEarlierOps(t *testing.T) {
	cases := []struct {
		name    string
		ops     []wshrpc.EffortOp
		wantErr string
		want    string // chunk labels after a batch that succeeds
	}{
		{name: "removing every chunk", wantErr: "EC-LAST-CHUNK", ops: []wshrpc.EffortOp{
			{Op: "removeChunk", Chunk: "Phase 3"}, {Op: "removeChunk", Chunk: "Phase 2"}, {Op: "removeChunk", Chunk: "Phase 1"},
		}},
		{name: "adding one label twice", wantErr: "EC-DUPLICATE-LABEL", ops: []wshrpc.EffortOp{
			{Op: "addChunk", Label: "Phase 4"}, {Op: "addChunk", Label: "Phase 4"},
		}},
		{name: "naming a chunk an earlier op removed", wantErr: "EC-UNKNOWN-CHUNK", ops: []wshrpc.EffortOp{
			{Op: "removeChunk", Chunk: "Phase 1"}, {Op: "setChunkStatus", Chunk: "Phase 1", Status: "done"},
		}},
		{name: "naming a chunk by its old label", wantErr: "EC-UNKNOWN-CHUNK", ops: []wshrpc.EffortOp{
			{Op: "renameChunk", Chunk: "Phase 1", Label: "Intro"}, {Op: "appendNote", Chunk: "Phase 1", Note: "x"},
		}},
		{name: "naming a chunk by its new label", want: "Intro, Phase 2, Phase 3", ops: []wshrpc.EffortOp{
			{Op: "renameChunk", Chunk: "Phase 1", Label: "Intro"}, {Op: "appendNote", Chunk: "Intro", Note: "x"},
		}},
		{name: "moving a chunk an earlier op added", want: "Phase 4, Phase 1, Phase 2, Phase 3", ops: []wshrpc.EffortOp{
			{Op: "addChunk", Label: "Phase 4"}, {Op: "moveChunk", Chunk: "Phase 4", At: intPtr(1)},
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := mkEffort()
			err := ApplyEffortOps(e, tc.ops, "", effortNow)
			if tc.wantErr != "" {
				expectErrCode(t, err, tc.wantErr)
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if got := chunkLabels(e); got != tc.want {
				t.Fatalf("chunks: %v, want %v", got, tc.want)
			}
		})
	}
}

// the note names the removed chunk by its label however the op referred to it
func TestApplyOpsRemoveChunkNotesLabel(t *testing.T) {
	for _, ref := range []string{"Phase 2", "2"} {
		e := mkEffort()
		if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "removeChunk", Chunk: ref}}, "", effortNow); err != nil {
			t.Fatal(err)
		}
		if len(e.Notes) != 1 || e.Notes[0].Text != "chunk removed: Phase 2" {
			t.Fatalf("ref %q: notes %+v", ref, e.Notes)
		}
	}
}

func TestApplyOpsResolveChunkRefs(t *testing.T) {
	e := mkEffort()
	// label ref
	idx, err := ResolveChunkIndex(e, "Phase 3")
	if err != nil || idx != 2 {
		t.Fatalf("label ref: idx=%d err=%v", idx, err)
	}
	// 1-based index ref
	idx, err = ResolveChunkIndex(e, "2")
	if err != nil || idx != 1 {
		t.Fatalf("index ref: idx=%d err=%v", idx, err)
	}
	// ambiguous: "Phase" matches nothing exactly; "Phase 1" is exact — try a substring that is not a label
	_, err = ResolveChunkIndex(e, "nope")
	expectErrCode(t, err, "EC-UNKNOWN-CHUNK")
}

func TestApplyOpsSetChunkStatusEmitsEvents(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setChunkStatus", Chunk: "Phase 3", Status: "blocked", Note: "waiting on substrate"}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if e.Chunks[2].Status != "blocked" {
		t.Fatalf("status: %s", e.Chunks[2].Status)
	}
	if len(e.Chunks[2].Notes) != 1 || !strings.Contains(e.Chunks[2].Notes[0].Text, "blocked") {
		t.Fatalf("auto-stamp missing: %+v", e.Chunks[2].Notes)
	}
	if len(e.Events) != 1 || e.Events[0].Kind != "chunk-status" || e.Events[0].Label != "Phase 3" {
		t.Fatalf("events: %+v", e.Events)
	}
}

// the trail note carries the status, and the op's note after a separator only when there is one
func TestApplyOpsSetChunkStatusNoteText(t *testing.T) {
	e := mkEffort()
	ops := []wshrpc.EffortOp{
		{Op: "setChunkStatus", Chunk: "Phase 3", Status: "blocked", Note: "waiting on substrate"},
		{Op: "setChunkStatus", Chunk: "Phase 2", Status: "done"},
	}
	if err := ApplyEffortOps(e, ops, "", effortNow); err != nil {
		t.Fatal(err)
	}
	if got := e.Chunks[2].Notes; len(got) != 1 || got[0].Text != "marked blocked · waiting on substrate" {
		t.Fatalf("Phase 3 notes: %+v", got)
	}
	if got := e.Chunks[1].Notes; len(got) != 1 || got[0].Text != "marked done" {
		t.Fatalf("Phase 2 notes: %+v", got)
	}
}

// the engine ticks a chunk when its run lands and the conductor ticks it on the landed line: one finish, two notes
func TestApplyOpsDoneTwiceIsOneDoneEvent(t *testing.T) {
	e := mkEffort()
	done := func(note string) wshrpc.EffortOp {
		return wshrpc.EffortOp{Op: "setChunkStatus", Chunk: "Phase 2", Status: "done", Note: note}
	}
	events := func() string {
		var kinds []string
		for _, ev := range e.Events {
			kinds = append(kinds, ev.Kind+" "+ev.Text)
		}
		return strings.Join(kinds, ", ")
	}
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{done("landed"), done("checked")}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	if got := events(); got != "chunk-done landed" {
		t.Fatalf("events: %q", got)
	}
	if got := e.Chunks[1].Notes; len(got) != 2 || got[1].Text != "marked done · checked" {
		t.Fatalf("the second tick keeps its note: %+v", got)
	}
	// a chunk taken up again finishes again
	again := []wshrpc.EffortOp{{Op: "setChunkStatus", Chunk: "Phase 2", Status: "active"}, done("fixed")}
	if err := ApplyEffortOps(e, again, "", effortNow); err != nil {
		t.Fatal(err)
	}
	if got := events(); got != "chunk-done landed, chunk-status , chunk-done fixed" {
		t.Fatalf("events: %q", got)
	}
}

func TestApplyOpsAdvanceSemantics(t *testing.T) {
	cases := []struct {
		name     string
		statuses []string
		want     []string
	}{
		{"the active chunk is done and the next one active", []string{"done", "active", "pending"}, []string{"done", "done", "active"}},
		{"no active chunk: the first open one activates", []string{"done", "pending", "pending"}, []string{"done", "active", "pending"}},
		{"a pending chunk before a deferred one", []string{"active", "deferred", "pending"}, []string{"done", "deferred", "active"}},
		{"a blocked chunk before a deferred one", []string{"active", "deferred", "blocked"}, []string{"done", "deferred", "active"}},
		{"a deferred chunk when nothing else is open", []string{"active", "skipped", "deferred"}, []string{"done", "skipped", "active"}},
		{"another chunk still active: nothing activates", []string{"active", "pending", "active"}, []string{"done", "pending", "active"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := &waveobj.Effort{Title: "t", Status: "active"}
			for i, s := range tc.statuses {
				e.Chunks = append(e.Chunks, waveobj.EffortChunk{Label: fmt.Sprintf("Phase %d", i+1), Status: s})
			}
			if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "advance"}}, "", effortNow); err != nil {
				t.Fatal(err)
			}
			var got []string
			for _, c := range e.Chunks {
				got = append(got, c.Status)
			}
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("statuses = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestApplyOpsReopenUndoesAdvance(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "reopen", Chunk: "Phase 1"}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if e.Chunks[0].Status != "active" || e.Chunks[1].Status != "pending" {
		t.Fatalf("reopen: %+v", e.Chunks)
	}
}

func TestApplyOpsReopenNonDoneRejected(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "reopen", Chunk: "Phase 3"}}, "", effortNow)
	expectErrCode(t, err, "EC-INVALID-STATUS")
}

func TestApplyOpsAppendNoteToChunk(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "appendNote", Chunk: "Phase 1", Note: "soak accepted"}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if len(e.Chunks[0].Notes) != 1 || e.Chunks[0].Notes[0].Text != "soak accepted" {
		t.Fatalf("notes: %+v", e.Chunks[0].Notes)
	}
	if len(e.Events) != 1 || e.Events[0].Kind != "effort-note" {
		t.Fatalf("events: %+v", e.Events)
	}
}

// an index ref names a position, and positions shift when the plan is reordered
func TestApplyOpsEventsNameTheResolvedChunk(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{
		{Op: "setChunkStatus", Chunk: "3", Status: "blocked"},
		{Op: "appendNote", Chunk: "1", Note: "soak accepted"},
	}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if len(e.Events) != 2 || e.Events[0].Label != "Phase 3" || e.Events[1].Label != "Phase 1" {
		t.Fatalf("events: %+v", e.Events)
	}
}

func TestApplyOpsAdvanceEventCarriesNote(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "advance", Note: "plan written"}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if len(e.Events) != 1 || e.Events[0].Kind != "chunk-done" || e.Events[0].Text != "plan written" {
		t.Fatalf("events: %+v", e.Events)
	}
}

func TestApplyOpsAtomicBatchRollback(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{
		{Op: "rename", Title: "half-applied"},
		{Op: "addChunk", Label: "Phase 2"}, // duplicate — must abort the batch
	}, "", effortNow)
	expectErrCode(t, err, "EC-DUPLICATE-LABEL")
	if e.Title != "t" {
		t.Fatalf("batch not atomic: title=%q", e.Title)
	}
}

func TestApplyOpsSetChunkStatusInvalid(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setChunkStatus", Chunk: "Phase 3", Status: "banana"}}, "", effortNow)
	expectErrCode(t, err, "EC-INVALID-STATUS")
}

func TestApplyOpsCmdNoteAppendedToEffort(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setTicket", Ticket: "SIEM-1662"}}, "filed from briefing", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if len(e.Notes) != 1 || !strings.Contains(e.Notes[0].Text, "filed from briefing") {
		t.Fatalf("cmd note missing: %+v", e.Notes)
	}
}

func TestApplyOpsAttachWork(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "attachWork", Chunk: "Phase 2", Kind: "agent", ORef: "agent:tab-1"}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if len(e.Chunks[1].WorkRefs) != 1 || e.Chunks[1].WorkRefs[0].ORef != "agent:tab-1" || e.Chunks[1].WorkRefs[0].Kind != "agent" {
		t.Fatalf("workrefs: %+v", e.Chunks[1].WorkRefs)
	}
	if len(e.Chunks[1].Notes) != 1 {
		t.Fatalf("auto-stamp missing: %+v", e.Chunks[1].Notes)
	}
	if len(e.Events) != 0 {
		t.Fatalf("attach must not emit delta events: %+v", e.Events)
	}
}

func TestApplyOpsAttachWorkActivatesOnlyAPendingChunk(t *testing.T) {
	cases := []struct{ from, want string }{
		{"pending", "active"},
		{"active", "active"},
		{"done", "done"},
		{"blocked", "blocked"},
		{"deferred", "deferred"},
		{"skipped", "skipped"},
	}
	for _, tc := range cases {
		t.Run(tc.from, func(t *testing.T) {
			e := mkEffort()
			e.Chunks[2].Status = tc.from
			op := wshrpc.EffortOp{Op: "attachWork", Chunk: "Phase 3", Kind: "agent", ORef: "agent:tab-1"}
			if err := ApplyEffortOps(e, []wshrpc.EffortOp{op}, "", effortNow); err != nil {
				t.Fatal(err)
			}
			if got := e.Chunks[2].Status; got != tc.want {
				t.Fatalf("status after attach = %q, want %q", got, tc.want)
			}
			notes := e.Chunks[2].Notes
			activated := len(notes) == 2 && notes[0].Text == "activated"
			if activated != (tc.from == "pending") {
				t.Fatalf("notes = %+v, want the activated note only for a pending chunk", notes)
			}
		})
	}
}

func TestApplyOpsDetachWorkKeepsTheChunkStatus(t *testing.T) {
	e := mkEffort()
	e.Chunks[2].Status = "pending"
	attach := wshrpc.EffortOp{Op: "attachWork", Chunk: "Phase 3", Kind: "agent", ORef: "agent:tab-1"}
	detach := wshrpc.EffortOp{Op: "detachWork", Chunk: "Phase 3", ORef: "agent:tab-1"}
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{attach, detach}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	if got := e.Chunks[2].Status; got != "active" {
		t.Fatalf("status after attach then detach = %q, want active", got)
	}
}

func TestApplyOpsWorkNotesNameTheShortID(t *testing.T) {
	const runID = "5f2d916b-1111-2222-3333-444455556666"
	e := mkEffort()
	attach := wshrpc.EffortOp{Op: "attachWork", Chunk: "Phase 2", Kind: "run", ORef: "run:" + runID}
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{attach}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	notes := e.Chunks[1].Notes
	if got := notes[len(notes)-1].Text; got != "run 5f2d916b attached" {
		t.Fatalf("attach note = %q", got)
	}
	// with a chunk
	detach := wshrpc.EffortOp{Op: "detachWork", Chunk: "Phase 2", ORef: "run:" + runID}
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{detach}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	notes = e.Chunks[1].Notes
	if got := notes[len(notes)-1].Text; got != "run 5f2d916b detached" {
		t.Fatalf("detach note = %q", got)
	}
	// without one: removed from whichever chunk holds it
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{attach}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "detachWork", ORef: "run:" + runID}}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	notes = e.Chunks[1].Notes
	if got := notes[len(notes)-1].Text; got != "run 5f2d916b detached" {
		t.Fatalf("chunkless detach note = %q", got)
	}
}

func TestApplyOpsAttachWorkIdempotentSameChunk(t *testing.T) {
	e := mkEffort()
	for i := 0; i < 2; i++ {
		err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "attachWork", Chunk: "Phase 2", Kind: "agent", ORef: "agent:tab-1"}}, "", effortNow)
		if err != nil {
			t.Fatal(err)
		}
	}
	if len(e.Chunks[1].WorkRefs) != 1 {
		t.Fatalf("duplicate refs: %+v", e.Chunks[1].WorkRefs)
	}
}

func TestApplyOpsAttachWorkConflictOtherChunk(t *testing.T) {
	e := mkEffort()
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "attachWork", Chunk: "Phase 2", Kind: "agent", ORef: "agent:tab-1"}}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "attachWork", Chunk: "Phase 3", Kind: "agent", ORef: "agent:tab-1"}}, "", effortNow)
	expectErrCode(t, err, "EC-REF-ALREADY-ATTACHED")
}

func TestApplyOpsAttachWorkInvalidKind(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "attachWork", Chunk: "Phase 2", Kind: "bogus", ORef: "run:x"}}, "", effortNow)
	expectErrCode(t, err, "EC-INVALID-KIND")
}

func TestApplyOpsDetachWork(t *testing.T) {
	e := mkEffort()
	op := wshrpc.EffortOp{Op: "attachWork", Chunk: "Phase 2", Kind: "agent", ORef: "agent:tab-1"}
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{op}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	// chunk-scoped detach
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "detachWork", Chunk: "Phase 2", ORef: "agent:tab-1"}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if len(e.Chunks[1].WorkRefs) != 0 {
		t.Fatalf("refs remain: %+v", e.Chunks[1].WorkRefs)
	}
	notes := e.Chunks[1].Notes
	if last := notes[len(notes)-1].Text; last != "agent tab-1 detached" {
		t.Fatalf("trail ends with %q, want the detach", last)
	}
}

func TestApplyOpsDetachWorkAnyChunk(t *testing.T) {
	e := mkEffort()
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "attachWork", Chunk: "Phase 3", Kind: "run", ORef: "run:r1"}}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	// chunk omitted -> removed from whichever chunk holds it
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "detachWork", ORef: "run:r1"}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range e.Chunks {
		if len(c.WorkRefs) != 0 {
			t.Fatalf("refs remain: %+v", c.WorkRefs)
		}
	}
}

func TestApplyOpsDetachWorkAbsentIsNoOp(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "detachWork", ORef: "run:never-was"}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
}

func TestApplyOpsUnarchiveRestoresPriorStatus(t *testing.T) {
	e := mkEffort()
	ops := []wshrpc.EffortOp{{Op: "setStatus", Status: "done"}, {Op: "setStatus", Status: "archived"}}
	if err := ApplyEffortOps(e, ops, "", effortNow); err != nil {
		t.Fatal(err)
	}
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "unarchive"}}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	if e.Status != "done" {
		t.Fatalf("status: %q, want done", e.Status)
	}
}

func TestApplyOpsUnarchiveDefaultsToActive(t *testing.T) {
	e := mkEffort()
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setStatus", Status: "archived"}}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "unarchive"}}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	if e.Status != "active" {
		t.Fatalf("status: %q, want active", e.Status)
	}
}

func TestApplyOpsUnarchiveRefusesUnarchived(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "unarchive"}}, "", effortNow)
	expectErrCode(t, err, "EC-NOT-ARCHIVED")
}

func TestApplyOpsUnarchiveSurvivesRepeatCycles(t *testing.T) {
	// paused -> archived -> unarchive -> archived -> unarchive must still land on paused: the second
	// cycle's own restore event must not be read as the status the archive replaced.
	e := mkEffort()
	for _, s := range []string{"paused", "archived"} {
		if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setStatus", Status: s}}, "", effortNow); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 2; i++ {
		if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "unarchive"}}, "", effortNow); err != nil {
			t.Fatal(err)
		}
		if e.Status != "paused" {
			t.Fatalf("cycle %d status: %q, want paused", i, e.Status)
		}
		if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setStatus", Status: "archived"}}, "", effortNow); err != nil {
			t.Fatal(err)
		}
	}
}

func TestApplyOpsSetChunkStage(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setChunkStage", Chunk: "Phase 2", Stage: "  Evidence pipeline  "}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if e.Chunks[1].Stage != "Evidence pipeline" {
		t.Fatalf("stage: %q", e.Chunks[1].Stage)
	}
	if e.Chunks[0].Stage != "" || e.Chunks[2].Stage != "" {
		t.Fatalf("stage leaked to siblings: %+v", e.Chunks)
	}
	notes := e.Chunks[1].Notes
	if len(notes) != 1 || !strings.Contains(notes[0].Text, "Evidence pipeline") {
		t.Fatalf("trail: %+v", notes)
	}
	// a stage is a grouping label: it moves nothing and completes nothing, so it stays out of the delta.
	if len(e.Events) != 0 {
		t.Fatalf("expected no delta events, got %+v", e.Events)
	}
}

func TestApplyOpsSetChunkStageClears(t *testing.T) {
	e := mkEffort()
	e.Chunks[1].Stage = "Evidence pipeline"
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setChunkStage", Chunk: "2", Stage: ""}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if e.Chunks[1].Stage != "" {
		t.Fatalf("stage: %q", e.Chunks[1].Stage)
	}
}

func TestApplyOpsSetChunkStageUnknownChunk(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setChunkStage", Chunk: "nope", Stage: "s"}}, "", effortNow)
	expectErrCode(t, err, "EC-UNKNOWN-CHUNK")
}

func TestApplyOpsSetChunkWake(t *testing.T) {
	cases := []struct {
		name     string
		chunk    string
		wake     int64
		ordinary bool
		errCode  string
	}{
		{"sets it", "Phase 3", effortNow + 1000, false, ""},
		{"0 clears it", "Phase 3", 0, false, ""},
		{"a negative time is refused", "Phase 3", -1, false, "EC-INVALID-WAKE"},
		{"an unknown chunk is refused", "nope", effortNow, false, "EC-UNKNOWN-CHUNK"},
		{"a wake on an ordinary initiative is refused", "Phase 3", effortNow + 1000, true, "EC-AUTO-WAKE"},
		{"a wake on an ordinary initiative still clears", "Phase 3", 0, true, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := mkEffort()
			if !tc.ordinary {
				e.Autonomy = &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}
			}
			e.Chunks[2].WakeTs = 5
			err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setChunkWake", Chunk: tc.chunk, WakeTs: tc.wake}}, "", effortNow)
			if tc.errCode != "" {
				expectErrCode(t, err, tc.errCode)
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if e.Chunks[2].WakeTs != tc.wake || len(e.Chunks[2].Notes) != 1 {
				t.Fatalf("chunk = %+v, want wake %d and one trail note", e.Chunks[2], tc.wake)
			}
			if len(e.Events) != 0 {
				t.Fatalf("a wake is trail-only, got events %+v", e.Events)
			}
		})
	}
}

func TestApplyOpsAddChunkWithStage(t *testing.T) {
	e := mkEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "addChunk", Label: "Phase 4", Stage: " Rollout "}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if e.Chunks[3].Stage != "Rollout" {
		t.Fatalf("stage: %q", e.Chunks[3].Stage)
	}
}

// grouping is by consecutive run, so a reordered chunk must carry its stage to the new position —
// otherwise moving a chunk would silently re-file it under whatever stage it landed next to.
func TestApplyOpsMoveChunkCarriesStage(t *testing.T) {
	e := mkEffort()
	e.Chunks[2].Stage = "Rollout"
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "moveChunk", Chunk: "Phase 3", At: intPtr(1)}}, "", effortNow)
	if err != nil {
		t.Fatal(err)
	}
	if e.Chunks[0].Label != "Phase 3" || e.Chunks[0].Stage != "Rollout" {
		t.Fatalf("chunks: %+v", e.Chunks)
	}
}

func mkNotedEffort() *waveobj.Effort {
	e := mkEffort()
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "appendNote", Chunk: "Phase 2", Note: "first"}}, "", effortNow+1); err != nil {
		panic(err)
	}
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "appendNote", Chunk: "Phase 2", Note: "second"}}, "", effortNow+2); err != nil {
		panic(err)
	}
	return e
}

func TestApplyOpsEditNoteRewritesNoteAndEvent(t *testing.T) {
	e := mkNotedEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "editNote", Chunk: "Phase 2", At: intPtr(1), NoteTs: effortNow + 1, Note: "first, fixed"}}, "", effortNow+3)
	if err != nil {
		t.Fatal(err)
	}
	n := e.Chunks[1].Notes[0]
	if n.Text != "first, fixed" || !n.Edited || n.Ts != effortNow+1 {
		t.Fatalf("note: %+v", n)
	}
	found := false
	for _, ev := range e.Events {
		if ev.Kind == "effort-note" && ev.Ts == effortNow+1 {
			found = ev.Text == "first, fixed"
		}
	}
	if !found {
		t.Fatalf("event not rewritten: %+v", e.Events)
	}
}

func TestApplyOpsRemoveNoteDropsNoteAndEvent(t *testing.T) {
	e := mkNotedEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "removeNote", Chunk: "Phase 2", At: intPtr(1), NoteTs: effortNow + 1}}, "", effortNow+3)
	if err != nil {
		t.Fatal(err)
	}
	if len(e.Chunks[1].Notes) != 1 || e.Chunks[1].Notes[0].Text != "second" {
		t.Fatalf("notes: %+v", e.Chunks[1].Notes)
	}
	for _, ev := range e.Events {
		if ev.Kind == "effort-note" && ev.Text == "first" {
			t.Fatalf("event kept: %+v", e.Events)
		}
	}
}

func TestApplyOpsNoteOpStaleTs(t *testing.T) {
	e := mkNotedEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "removeNote", Chunk: "Phase 2", At: intPtr(1), NoteTs: effortNow + 2}}, "", effortNow+3)
	expectErrCode(t, err, "EC-STALE-NOTE")
	if len(e.Chunks[1].Notes) != 2 {
		t.Fatalf("applied despite stale ts: %+v", e.Chunks[1].Notes)
	}
}

func TestApplyOpsNoteOpOutOfRange(t *testing.T) {
	e := mkNotedEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "editNote", Chunk: "Phase 2", At: intPtr(9), NoteTs: effortNow + 1, Note: "x"}}, "", effortNow+3)
	expectErrCode(t, err, "EC-INVALID-INDEX")
}

func TestApplyOpsEditNoteEmptyText(t *testing.T) {
	e := mkNotedEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "editNote", Chunk: "Phase 2", At: intPtr(1), NoteTs: effortNow + 1, Note: "   "}}, "", effortNow+3)
	expectErrCode(t, err, "EC-EMPTY-NOTE")
}

func TestApplyOpsEditStampNoteLeavesEvents(t *testing.T) {
	e := mkEffort()
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setChunkStage", Chunk: "Phase 3", Stage: "Later"}}, "", effortNow+1); err != nil {
		t.Fatal(err)
	}
	events := len(e.Events)
	err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "editNote", Chunk: "Phase 3", At: intPtr(1), NoteTs: effortNow + 1, Note: "stage fixed"}}, "", effortNow+2)
	if err != nil {
		t.Fatal(err)
	}
	if e.Chunks[2].Notes[0].Text != "stage fixed" || len(e.Events) != events {
		t.Fatalf("notes %+v events %+v", e.Chunks[2].Notes, e.Events)
	}
}

func TestApplyOpsNoteBatchAtomic(t *testing.T) {
	e := mkNotedEffort()
	err := ApplyEffortOps(e, []wshrpc.EffortOp{
		{Op: "editNote", Chunk: "Phase 2", At: intPtr(1), NoteTs: effortNow + 1, Note: "ok"},
		{Op: "removeNote", Chunk: "Phase 2", At: intPtr(2), NoteTs: 42},
	}, "", effortNow+3)
	expectErrCode(t, err, "EC-STALE-NOTE")
	if e.Chunks[1].Notes[0].Text != "first" {
		t.Fatalf("first op applied: %+v", e.Chunks[1].Notes)
	}
}

func TestApplyOpsAsStampsTheNoteAuthor(t *testing.T) {
	e := mkEffort()
	by := NoteAuthor{Who: "agent", Session: "agent:tab1", Run: "run:r1"}
	err := ApplyEffortOpsAs(e, []wshrpc.EffortOp{{Op: "appendNote", Chunk: "Phase 2", Note: "halfway"}}, "", effortNow, by)
	if err != nil {
		t.Fatal(err)
	}
	notes := e.Chunks[1].Notes
	n := notes[len(notes)-1]
	if n.Text != "halfway" || n.Author != "agent" || n.Session != "agent:tab1" || n.Run != "run:r1" {
		t.Fatalf("note = %+v, want the agent stamp", n)
	}
}

func TestApplyOpsLeavesTheAuthorEmpty(t *testing.T) {
	e := mkEffort()
	if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "appendNote", Chunk: "Phase 2", Note: "x"}}, "", effortNow); err != nil {
		t.Fatal(err)
	}
	n := e.Chunks[1].Notes[len(e.Chunks[1].Notes)-1]
	if n.Author != "" || n.Session != "" || n.Run != "" {
		t.Fatalf("note = %+v, want no author", n)
	}
}

func TestSetTicketChangeClearsJira(t *testing.T) {
	copyOf := func() *waveobj.EffortJira { return &waveobj.EffortJira{Summary: "Refund flow", SeenTs: 1} }
	cases := []struct {
		name, to string
		kept     bool
	}{
		{"another key", "PAY-2", false},
		{"cleared", "", false},
		{"same key in another case", " pay-1 ", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := mkEffort()
			e.Ticket, e.Jira = "PAY-1", copyOf()
			if err := ApplyEffortOps(e, []wshrpc.EffortOp{{Op: "setTicket", Ticket: tc.to}}, "", effortNow); err != nil {
				t.Fatal(err)
			}
			if kept := e.Jira != nil; kept != tc.kept {
				t.Fatalf("setTicket %q: copy kept = %v, want %v", tc.to, kept, tc.kept)
			}
		})
	}
}

func TestWorkerEndedText(t *testing.T) {
	long := strings.Repeat("é", 250)
	cases := []struct {
		name, outcome, answer, want string
	}{
		{"no answer", WorkerEnd_Orphaned, "", "tab-1 orphaned"},
		{"a blank answer", WorkerEnd_Done, " \n\t", "tab-1 done"},
		{"the answer's first line", WorkerEnd_Done, "\n  Fixed the parser.  \nDetails follow.", "tab-1 done · Fixed the parser."},
		{"a long line capped", WorkerEnd_Done, long, "tab-1 done · " + strings.Repeat("é", 199) + "…"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := WorkerEndedText("tab-1", tc.outcome, tc.answer); got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestWorkerAnsweredText(t *testing.T) {
	long := strings.Repeat("é", 250)
	cases := []struct {
		name, answer, want string
	}{
		{"the answer's first non-empty line", "\n  Use the cache.  \nDetails follow.", "tab-1 Use the cache."},
		{"a long line capped", long, "tab-1 " + strings.Repeat("é", 199) + "…"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := WorkerAnsweredText("tab-1", tc.answer); got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestWorkerEndRecorded(t *testing.T) {
	cases := []struct {
		name   string
		events []waveobj.EffortEvent
		want   bool
	}{
		{"another tab's end, or a start", []waveobj.EffortEvent{
			{Kind: EffortEvent_WorkerStarted, Text: "tab-1 fix the parser"},
			{Kind: EffortEvent_WorkerEnded, Text: "tab-12 done"},
		}, false},
		{"its end", []waveobj.EffortEvent{{Kind: EffortEvent_WorkerEnded, Label: "Phase 2", Text: "tab-1 closed"}}, true},
		{"an end the conductor then answered", []waveobj.EffortEvent{
			{Kind: EffortEvent_WorkerEnded, Text: "tab-1 done · which cache?"},
			{Kind: EffortEvent_WorkerAnswered, Text: "tab-1 the shared one"},
		}, false},
		{"an answer, then its next end", []waveobj.EffortEvent{
			{Kind: EffortEvent_WorkerEnded, Text: "tab-1 done · which cache?"},
			{Kind: EffortEvent_WorkerAnswered, Text: "tab-1 the shared one"},
			{Kind: EffortEvent_WorkerEnded, Text: "tab-1 done · fixed"},
		}, true},
		{"another tab's answer after its end", []waveobj.EffortEvent{
			{Kind: EffortEvent_WorkerEnded, Text: "tab-1 done"},
			{Kind: EffortEvent_WorkerAnswered, Text: "tab-2 go on"},
		}, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := mkEffort()
			e.Events = tc.events
			if got := WorkerEndRecorded(e, "tab-1"); got != tc.want {
				t.Fatalf("WorkerEndRecorded = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestIsInitiativeEvent(t *testing.T) {
	if !IsInitiativeEvent(EffortEvent_WorkerAnswered) {
		t.Fatal("a worker-answered event reaches the briefing's Timeline and Delta")
	}
}
