// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wavevault

import (
	"reflect"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

func chunk(label string, ts int64, notes ...waveobj.EffortNote) waveobj.EffortChunk {
	return waveobj.EffortChunk{Label: label, Status: "pending", UpdatedTs: ts, Notes: notes}
}

func note(ts int64, text string) waveobj.EffortNote {
	return waveobj.EffortNote{Ts: ts, Text: text}
}

func effort(ts int64, chunks ...waveobj.EffortChunk) *waveobj.Effort {
	return &waveobj.Effort{OID: "e1", Version: 1, Title: "t", Status: "active", Chunks: chunks, CreatedTs: 1, UpdatedTs: ts}
}

func labels(e *waveobj.Effort) []string {
	var out []string
	for _, c := range e.Chunks {
		out = append(out, c.Label)
	}
	return out
}

func findChunk(e *waveobj.Effort, label string) *waveobj.EffortChunk {
	for i := range e.Chunks {
		if e.Chunks[i].Label == label {
			return &e.Chunks[i]
		}
	}
	return nil
}

func TestMergeEffort(t *testing.T) {
	edited := chunk("b", 20)
	edited.Status = "done"

	cases := []struct {
		name               string
		base, ours, theirs *waveobj.Effort
		check              func(t *testing.T, got *waveobj.Effort)
	}{
		{
			name:   "chunk added ours",
			base:   effort(10, chunk("a", 10)),
			ours:   effort(20, chunk("a", 10), chunk("b", 20)),
			theirs: effort(15, chunk("a", 10)),
			check: func(t *testing.T, got *waveobj.Effort) {
				wantLabels(t, got, "a", "b")
			},
		},
		{
			name:   "chunk added theirs",
			base:   effort(10, chunk("a", 10)),
			ours:   effort(20, chunk("a", 10)),
			theirs: effort(15, chunk("a", 10), chunk("c", 15)),
			check: func(t *testing.T, got *waveobj.Effort) {
				wantLabels(t, got, "a", "c")
			},
		},
		{
			name:   "removed ours, unchanged theirs is gone",
			base:   effort(10, chunk("a", 10), chunk("b", 10)),
			ours:   effort(20, chunk("a", 10)),
			theirs: effort(15, chunk("a", 10), chunk("b", 10)),
			check: func(t *testing.T, got *waveobj.Effort) {
				wantLabels(t, got, "a")
			},
		},
		{
			name:   "removed ours, edited theirs is kept edited",
			base:   effort(10, chunk("a", 10), chunk("b", 10)),
			ours:   effort(30, chunk("a", 10)),
			theirs: effort(20, chunk("a", 10), edited),
			check: func(t *testing.T, got *waveobj.Effort) {
				wantLabels(t, got, "a", "b")
				if c := findChunk(got, "b"); c.Status != "done" {
					t.Fatalf("chunk b status = %q, want the edited \"done\"", c.Status)
				}
			},
		},
		{
			name: "both edited: newer chunk wins, notes and workrefs unioned",
			base: effort(10, chunk("a", 10, note(1, "base"))),
			ours: func() *waveobj.Effort {
				c := chunk("a", 20, note(1, "base"), note(5, "ours"))
				c.Status = "active"
				c.WorkRefs = []waveobj.ChunkWorkRef{{Kind: "run", ORef: "run:1", Ts: 5}}
				return effort(20, c)
			}(),
			theirs: func() *waveobj.Effort {
				c := chunk("a", 30, note(1, "base"), note(3, "theirs"))
				c.Status = "done"
				c.WorkRefs = []waveobj.ChunkWorkRef{{Kind: "agent", ORef: "agent:x", Ts: 2}}
				return effort(30, c)
			}(),
			check: func(t *testing.T, got *waveobj.Effort) {
				c := findChunk(got, "a")
				if c.Status != "done" || c.UpdatedTs != 30 {
					t.Fatalf("chunk = %+v, want theirs (newer)", c)
				}
				wantNotes(t, c.Notes, "base", "theirs", "ours")
				want := []waveobj.ChunkWorkRef{{Kind: "agent", ORef: "agent:x", Ts: 2}, {Kind: "run", ORef: "run:1", Ts: 5}}
				if !reflect.DeepEqual(c.WorkRefs, want) {
					t.Fatalf("workrefs = %+v, want %+v", c.WorkRefs, want)
				}
			},
		},
		{
			name: "note union de-dups identical notes and sorts by ts",
			base: &waveobj.Effort{OID: "e1", Notes: []waveobj.EffortNote{note(1, "a")}},
			ours: &waveobj.Effort{OID: "e1", UpdatedTs: 5, Notes: []waveobj.EffortNote{note(1, "a"), note(4, "c")}},
			theirs: &waveobj.Effort{OID: "e1", UpdatedTs: 6,
				Notes: []waveobj.EffortNote{note(1, "a"), note(2, "b"), note(4, "c")}},
			check: func(t *testing.T, got *waveobj.Effort) {
				wantNotes(t, got.Notes, "a", "b", "c")
			},
		},
		{
			name: "a note removed on one side stays removed, the other side's addition is kept",
			base: &waveobj.Effort{OID: "e1", Notes: []waveobj.EffortNote{note(1, "a"), note(2, "gone")}},
			ours: &waveobj.Effort{OID: "e1", UpdatedTs: 5, Notes: []waveobj.EffortNote{note(1, "a")}},
			theirs: &waveobj.Effort{OID: "e1", UpdatedTs: 6,
				Notes: []waveobj.EffortNote{note(1, "a"), note(2, "gone"), note(3, "new")}},
			check: func(t *testing.T, got *waveobj.Effort) {
				wantNotes(t, got.Notes, "a", "new")
			},
		},
		{
			name:   "an edited note replaces the original",
			base:   &waveobj.Effort{OID: "e1", Notes: []waveobj.EffortNote{note(1, "draft")}},
			ours:   &waveobj.Effort{OID: "e1", UpdatedTs: 5, Notes: []waveobj.EffortNote{note(1, "draft"), note(4, "b")}},
			theirs: &waveobj.Effort{OID: "e1", UpdatedTs: 6, Notes: []waveobj.EffortNote{note(1, "final")}},
			check: func(t *testing.T, got *waveobj.Effort) {
				wantNotes(t, got.Notes, "final", "b")
			},
		},
		{
			name: "a detached workref and a removed chunk note stay gone on a chunk both sides changed",
			base: func() *waveobj.Effort {
				c := chunk("a", 10, note(1, "old"))
				c.WorkRefs = []waveobj.ChunkWorkRef{{Kind: "run", ORef: "run:1", Ts: 1}}
				return effort(10, c)
			}(),
			ours: effort(20, chunk("a", 20, note(1, "old"), note(5, "ours"))),
			theirs: func() *waveobj.Effort {
				c := chunk("a", 30)
				c.WorkRefs = []waveobj.ChunkWorkRef{{Kind: "run", ORef: "run:1", Ts: 1}, {Kind: "run", ORef: "run:2", Ts: 6}}
				return effort(30, c)
			}(),
			check: func(t *testing.T, got *waveobj.Effort) {
				c := findChunk(got, "a")
				wantNotes(t, c.Notes, "ours")
				want := []waveobj.ChunkWorkRef{{Kind: "run", ORef: "run:2", Ts: 6}}
				if !reflect.DeepEqual(c.WorkRefs, want) {
					t.Fatalf("workrefs = %+v, want %+v", c.WorkRefs, want)
				}
			},
		},
		{
			name: "events union",
			base: &waveobj.Effort{OID: "e1", Events: []waveobj.EffortEvent{{Ts: 1, Kind: "effort-created"}}},
			ours: &waveobj.Effort{OID: "e1", UpdatedTs: 5, Events: []waveobj.EffortEvent{
				{Ts: 1, Kind: "effort-created"}, {Ts: 3, Kind: "chunk-added", Label: "x"}}},
			theirs: &waveobj.Effort{OID: "e1", UpdatedTs: 6, Events: []waveobj.EffortEvent{
				{Ts: 1, Kind: "effort-created"}, {Ts: 2, Kind: "effort-note", Text: "hi"}}},
			check: func(t *testing.T, got *waveobj.Effort) {
				want := []waveobj.EffortEvent{
					{Ts: 1, Kind: "effort-created"}, {Ts: 2, Kind: "effort-note", Text: "hi"}, {Ts: 3, Kind: "chunk-added", Label: "x"}}
				if !reflect.DeepEqual(got.Events, want) {
					t.Fatalf("events = %+v, want %+v", got.Events, want)
				}
			},
		},
		{
			name: "scalars merge per field: changed on one side takes it, changed on both takes the newer",
			base: &waveobj.Effort{OID: "e1", Title: "base", Status: "active"},
			ours: &waveobj.Effort{OID: "e1", Title: "ours", Status: "active", Project: "p1", UpdatedTs: 5},
			theirs: &waveobj.Effort{OID: "e1", Title: "theirs", Status: "done", Ticket: "T-1", ParentOID: "p",
				Meta: waveobj.MetaMapType{"k": "v"}, UpdatedTs: 9},
			check: func(t *testing.T, got *waveobj.Effort) {
				if got.Title != "theirs" || got.Status != "done" || got.Project != "p1" || got.Ticket != "T-1" ||
					got.ParentOID != "p" || got.Meta["k"] != "v" {
					t.Fatalf("scalars = %+v, want title from theirs (newer), project from ours (only change), rest theirs", got)
				}
			},
		},
		{
			name:   "an effort field only the older side changed is kept",
			base:   &waveobj.Effort{OID: "e1", Title: "t", Status: "active", Meta: waveobj.MetaMapType{"k": "base"}},
			ours:   &waveobj.Effort{OID: "e1", Title: "t", Status: "done", Meta: waveobj.MetaMapType{"k": "ours"}, UpdatedTs: 5},
			theirs: &waveobj.Effort{OID: "e1", Title: "renamed", Status: "active", Meta: waveobj.MetaMapType{"k": "base"}, UpdatedTs: 9},
			check: func(t *testing.T, got *waveobj.Effort) {
				if got.Status != "done" || got.Meta["k"] != "ours" || got.Title != "renamed" {
					t.Fatalf("got status=%q meta=%v title=%q, want ours' status and meta, theirs' title", got.Status, got.Meta, got.Title)
				}
			},
		},
		{
			name: "a chunk field only the older side changed is kept",
			base: effort(10, chunk("a", 10)),
			ours: func() *waveobj.Effort {
				c := chunk("a", 20)
				c.Status, c.WakeTs = "done", 99
				return effort(20, c)
			}(),
			theirs: func() *waveobj.Effort {
				c := chunk("a", 30)
				c.Owner, c.Stage = "x", "s1"
				return effort(30, c)
			}(),
			check: func(t *testing.T, got *waveobj.Effort) {
				c := findChunk(got, "a")
				if c.Status != "done" || c.WakeTs != 99 || c.Owner != "x" || c.Stage != "s1" || c.UpdatedTs != 30 {
					t.Fatalf("chunk = %+v, want ours' status and wake, theirs' owner and stage, updatedts 30", c)
				}
			},
		},
		{
			name:   "nil base: every scalar from the newer side, even an empty one",
			base:   nil,
			ours:   &waveobj.Effort{OID: "e1", Title: "t", Project: "p1", Meta: waveobj.MetaMapType{"k": "v"}, UpdatedTs: 5},
			theirs: &waveobj.Effort{OID: "e1", Title: "t2", UpdatedTs: 9},
			check: func(t *testing.T, got *waveobj.Effort) {
				if got.Title != "t2" || got.Project != "" || got.Meta != nil {
					t.Fatalf("got title=%q project=%q meta=%v, want theirs' (newer) values", got.Title, got.Project, got.Meta)
				}
			},
		},
		{
			name: "a chunk new on both sides takes the newer chunk whole",
			base: effort(1),
			ours: func() *waveobj.Effort {
				c := chunk("a", 5)
				c.Owner = "o"
				return effort(5, c)
			}(),
			theirs: effort(9, chunk("a", 9)),
			check: func(t *testing.T, got *waveobj.Effort) {
				if c := findChunk(got, "a"); c.Owner != "" {
					t.Fatalf("owner = %q, want theirs' empty owner (newer chunk)", c.Owner)
				}
			},
		},
		{
			name: "the jira copy follows the merged ticket's side, never the other side's ticket",
			base: &waveobj.Effort{OID: "e1", Ticket: "T-1", Jira: &waveobj.EffortJira{Summary: "one"}},
			ours: &waveobj.Effort{OID: "e1", Ticket: "T-2", Jira: &waveobj.EffortJira{Summary: "two"}, UpdatedTs: 5},
			theirs: &waveobj.Effort{OID: "e1", Ticket: "T-1", Jira: &waveobj.EffortJira{Summary: "one refreshed"},
				UpdatedTs: 9},
			check: func(t *testing.T, got *waveobj.Effort) {
				if got.Ticket != "T-2" || got.Jira == nil || got.Jira.Summary != "two" {
					t.Fatalf("got ticket=%q jira=%+v, want T-2 with its own copy \"two\"", got.Ticket, got.Jira)
				}
			},
		},
		{
			// 12-05: a merge like this one dropped the record, and the conductor got no line after it
			name: "the conductor record survives a merge: the side that changed it wins",
			base: &waveobj.Effort{OID: "e1", Autonomy: &waveobj.EffortAutonomy{State: "auto", Conductor: "tab:c"}},
			ours: &waveobj.Effort{OID: "e1", Title: "noted", Autonomy: &waveobj.EffortAutonomy{State: "auto", Conductor: "tab:c"},
				UpdatedTs: 9},
			theirs: &waveobj.Effort{OID: "e1", UpdatedTs: 5,
				Autonomy: &waveobj.EffortAutonomy{State: "auto", Conductor: "tab:c", Pending: []string{"initiative: chunk due: a"}}},
			check: func(t *testing.T, got *waveobj.Effort) {
				if got.Autonomy == nil || got.Autonomy.Conductor != "tab:c" ||
					!reflect.DeepEqual(got.Autonomy.Pending, []string{"initiative: chunk due: a"}) {
					t.Fatalf("autonomy = %+v, want the record with theirs' owed line", got.Autonomy)
				}
			},
		},
		{
			name:   "a conductor record one side left stays left",
			base:   &waveobj.Effort{OID: "e1", Autonomy: &waveobj.EffortAutonomy{State: "auto"}},
			ours:   &waveobj.Effort{OID: "e1", UpdatedTs: 5},
			theirs: &waveobj.Effort{OID: "e1", Autonomy: &waveobj.EffortAutonomy{State: "auto"}, UpdatedTs: 9},
			check: func(t *testing.T, got *waveobj.Effort) {
				if got.Autonomy != nil {
					t.Fatalf("autonomy = %+v, want nil: ours left the mode", got.Autonomy)
				}
			},
		},
		{
			name: "a kept branch one side recorded survives, as the conductor record does",
			base: &waveobj.Effort{OID: "e1"},
			ours: &waveobj.Effort{OID: "e1", Title: "noted", UpdatedTs: 9},
			theirs: &waveobj.Effort{OID: "e1", UpdatedTs: 5,
				KeptBranch: &waveobj.EffortKeptBranch{Branch: "wave/x", KeptTs: 4, Merge: &waveobj.RunLand{State: "held"}}},
			check: func(t *testing.T, got *waveobj.Effort) {
				if got.KeptBranch == nil || got.KeptBranch.Branch != "wave/x" || got.KeptBranch.Merge == nil {
					t.Fatalf("kept branch = %+v, want theirs' record", got.KeptBranch)
				}
			},
		},
		{
			name: "a kept branch both sides changed goes to the newer side",
			base: &waveobj.Effort{OID: "e1", KeptBranch: &waveobj.EffortKeptBranch{Branch: "wave/x", KeptTs: 1}},
			ours: &waveobj.Effort{OID: "e1", UpdatedTs: 9,
				KeptBranch: &waveobj.EffortKeptBranch{Branch: "wave/x", KeptTs: 1, Worktree: "C:/wt"}},
			theirs: &waveobj.Effort{OID: "e1", UpdatedTs: 5, KeptBranch: &waveobj.EffortKeptBranch{Branch: "wave/y", KeptTs: 2}},
			check: func(t *testing.T, got *waveobj.Effort) {
				if got.KeptBranch == nil || got.KeptBranch.Worktree != "C:/wt" {
					t.Fatalf("kept branch = %+v, want ours' (the newer side)", got.KeptBranch)
				}
			},
		},
		{
			name:   "scalar tie goes to ours",
			base:   &waveobj.Effort{OID: "e1", Title: "base"},
			ours:   &waveobj.Effort{OID: "e1", Title: "ours", UpdatedTs: 5},
			theirs: &waveobj.Effort{OID: "e1", Title: "theirs", UpdatedTs: 5},
			check: func(t *testing.T, got *waveobj.Effort) {
				if got.Title != "ours" {
					t.Fatalf("title = %q, want ours on a tie", got.Title)
				}
			},
		},
		{
			name:   "order is the newer side's plus the other side's extras",
			base:   effort(1, chunk("a", 1), chunk("b", 1), chunk("c", 1)),
			ours:   effort(5, chunk("a", 1), chunk("b", 1), chunk("c", 1), chunk("x", 5), chunk("y", 5)),
			theirs: effort(9, chunk("c", 1), chunk("b", 1), chunk("a", 1), chunk("z", 9)),
			check: func(t *testing.T, got *waveobj.Effort) {
				wantLabels(t, got, "c", "b", "a", "z", "x", "y")
			},
		},
		{
			name:   "version max+1, updatedts max, createdts min non-zero, oid from ours",
			base:   &waveobj.Effort{OID: "e1", Version: 3, CreatedTs: 2},
			ours:   &waveobj.Effort{OID: "e1", Version: 4, CreatedTs: 0, UpdatedTs: 50},
			theirs: &waveobj.Effort{OID: "other", Version: 7, CreatedTs: 2, UpdatedTs: 40},
			check: func(t *testing.T, got *waveobj.Effort) {
				if got.Version != 8 || got.UpdatedTs != 50 || got.CreatedTs != 2 || got.OID != "e1" {
					t.Fatalf("got version=%d updatedts=%d createdts=%d oid=%q", got.Version, got.UpdatedTs, got.CreatedTs, got.OID)
				}
			},
		},
		{
			name:   "nil base: both add the same label, newer wins",
			base:   nil,
			ours:   effort(5, func() waveobj.EffortChunk { c := chunk("a", 5); c.Owner = "ours"; return c }()),
			theirs: effort(9, func() waveobj.EffortChunk { c := chunk("a", 9); c.Owner = "theirs"; return c }()),
			check: func(t *testing.T, got *waveobj.Effort) {
				wantLabels(t, got, "a")
				if c := findChunk(got, "a"); c.Owner != "theirs" {
					t.Fatalf("owner = %q, want theirs (newer)", c.Owner)
				}
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tc.check(t, MergeEffort(tc.base, tc.ours, tc.theirs))
		})
	}
}

func wantLabels(t *testing.T, e *waveobj.Effort, want ...string) {
	t.Helper()
	if got := labels(e); !reflect.DeepEqual(got, want) {
		t.Fatalf("chunk labels = %v, want %v", got, want)
	}
}

func wantNotes(t *testing.T, notes []waveobj.EffortNote, want ...string) {
	t.Helper()
	var got []string
	for _, n := range notes {
		got = append(got, n.Text)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("notes = %v, want %v", got, want)
	}
}

// the last-seen Jira copy is one value, taken whole from the newer side like the other scalars
func TestMergeEffortKeepsNewerJiraCopy(t *testing.T) {
	ours, theirs := effort(5), effort(9)
	ours.Jira = &waveobj.EffortJira{Summary: "ours", Status: "To Do"}
	theirs.Jira = &waveobj.EffortJira{Summary: "theirs", Status: "In Progress", LastPost: &waveobj.EffortJiraPost{CommentURL: "u"}}
	got := MergeEffort(nil, ours, theirs)
	if got.Jira == nil || got.Jira.Summary != "theirs" || got.Jira.LastPost == nil || got.Jira.LastPost.CommentURL != "u" {
		t.Fatalf("want theirs' copy, got %+v", got.Jira)
	}
	theirs.Jira = nil
	if got := MergeEffort(nil, ours, theirs); got.Jira != nil {
		t.Fatalf("newer side has no copy (ticket changed or cleared), want nil, got %+v", got.Jira)
	}
}

func TestMergeEffortDoesNotMutateInputs(t *testing.T) {
	mk := func(ts int64, text string) *waveobj.Effort {
		c := chunk("a", ts, note(ts, text))
		c.WorkRefs = []waveobj.ChunkWorkRef{{Kind: "run", ORef: "run:" + text, Ts: ts}}
		e := effort(ts, c, chunk(text, ts))
		e.Notes = []waveobj.EffortNote{note(ts, text)}
		e.Events = []waveobj.EffortEvent{{Ts: ts, Kind: "effort-note", Text: text}}
		e.Meta = waveobj.MetaMapType{"nested": map[string]any{"k": text}}
		e.Jira = &waveobj.EffortJira{Summary: text, Acceptance: []string{text}, LastPost: &waveobj.EffortJiraPost{From: text}}
		return e
	}
	base, ours, theirs := mk(1, "base"), mk(5, "ours"), mk(9, "theirs")
	wantBase, wantOurs, wantTheirs := mk(1, "base"), mk(5, "ours"), mk(9, "theirs")

	got := MergeEffort(base, ours, theirs)
	got.Chunks[0].Notes[0].Text = "mutated"
	got.Notes[0].Text = "mutated"
	got.Meta["nested"].(map[string]any)["k"] = "mutated"
	got.Jira.Acceptance[0] = "mutated"
	got.Jira.LastPost.From = "mutated"

	for _, c := range []struct {
		name      string
		got, want *waveobj.Effort
	}{{"base", base, wantBase}, {"ours", ours, wantOurs}, {"theirs", theirs, wantTheirs}} {
		if !reflect.DeepEqual(c.got, c.want) {
			t.Fatalf("%s was mutated:\n got %+v\nwant %+v", c.name, c.got, c.want)
		}
	}
}

func TestParseEffortRejectsMalformed(t *testing.T) {
	for name, in := range map[string]string{
		"bad json":       `{"oid": "e1",`,
		"missing oid":    `{"title": "t"}`,
		"empty oid":      `{"oid": ""}`,
		"not an object":  `[1, 2]`,
		"trailing value": `{"oid": "e1"} {"oid": "e2"}`,
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := ParseEffort([]byte(in)); err == nil {
				t.Fatalf("ParseEffort(%q) = nil error, want an error", in)
			}
		})
	}
}

func TestMarshalEffortRoundTrip(t *testing.T) {
	in := effort(9, chunk("a", 5, note(3, "n")))
	in.Notes = []waveobj.EffortNote{{Ts: 4, Text: "x", Author: "you"}}
	in.Events = []waveobj.EffortEvent{{Ts: 1, Kind: "effort-created"}}
	in.Meta = waveobj.MetaMapType{"k": "v"}

	b, err := MarshalEffort(in)
	if err != nil {
		t.Fatalf("MarshalEffort: %v", err)
	}
	if !strings.HasSuffix(string(b), "}\n") || !strings.Contains(string(b), "\n  \"oid\": \"e1\"") {
		t.Fatalf("MarshalEffort output not two-space indented with a trailing newline:\n%s", b)
	}
	out, err := ParseEffort(b)
	if err != nil {
		t.Fatalf("ParseEffort: %v", err)
	}
	if !reflect.DeepEqual(in, out) {
		t.Fatalf("round trip:\n got %+v\nwant %+v", out, in)
	}
}
