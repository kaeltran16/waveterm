// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jarvis

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

const initNow = int64(10_000_000)

func initEffort(auto *waveobj.EffortAutonomy, chunks ...waveobj.EffortChunk) *waveobj.Effort {
	return &waveobj.Effort{OID: "e1", Title: "Ship billing", Chunks: chunks, Autonomy: auto, UpdatedTs: 900}
}

func chunkOf(label, status string) waveobj.EffortChunk {
	return waveobj.EffortChunk{Label: label, Status: status}
}

func TestBuildAttentionInitiativeCards(t *testing.T) {
	added := func(ts int64, label string) waveobj.EffortEvent {
		return waveobj.EffortEvent{Ts: ts, Kind: "chunk-added", Label: label}
	}
	cases := []struct {
		name   string
		effort *waveobj.Effort
		git    InitiativeGit
		want   *wshrpc.AttentionItem // nil: no card
	}{
		{
			name: "check-in counts landed, live and what was taken in since kickoff",
			effort: func() *waveobj.Effort {
				e := initEffort(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn, Baseline: 2, HandoffTs: 100, CheckInTs: 700},
					chunkOf("a", "done"), chunkOf("b", "done"), chunkOf("c", "active"), chunkOf("d", "pending"))
				e.Events = []waveobj.EffortEvent{added(50, "a"), added(150, "c"), added(250, "d")}
				return e
			}(),
			want: &wshrpc.AttentionItem{
				Kind: AttentionInitiativeCheckIn, Text: "grew from 2 to 4 chunks. Keep going?",
				Why:    "2 landed · 1 live · 2 taken in since kickoff · newest: d",
				Reason: "nothing new starts", WaitingSince: 700,
			},
		},
		{
			name: "check-in with nothing taken in since kickoff drops the newest clause",
			effort: initEffort(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn, Baseline: 1, HandoffTs: 100, CheckInTs: 700},
				chunkOf("a", "pending"), chunkOf("b", "pending")),
			want: &wshrpc.AttentionItem{
				Kind: AttentionInitiativeCheckIn, Text: "grew from 1 to 2 chunks. Keep going?",
				Why:    "0 landed · 0 live · 0 taken in since kickoff",
				Reason: "nothing new starts", WaitingSince: 700,
			},
		},
		{
			name: "review reads the branch facts and the last sync with main",
			effort: initEffort(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_Review, Branch: "wave/init-e1", HandoffTs: 100},
				chunkOf("a", "done"), chunkOf("b", "done"), chunkOf("c", "deferred")),
			git: InitiativeGit{Add: 120, Del: 30, Files: 7, SyncedTs: initNow - 3*60*60*1000},
			want: &wshrpc.AttentionItem{
				Kind: AttentionInitiativeReview, Text: "finished. Review the branch and merge.",
				Why:    "wave/init-e1 · 2 chunks landed · +120 −30 in 7 files · 1 went to follow-ups",
				Reason: "synced with main 3h ago", WaitingSince: 900,
			},
		},
		{
			name: "review with no merge of main falls back to the hand-off time",
			effort: initEffort(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_Review, Branch: "wave/init-e1", HandoffTs: initNow - 2*24*60*60*1000},
				chunkOf("a", "done")),
			want: &wshrpc.AttentionItem{
				Kind: AttentionInitiativeReview, Text: "finished. Review the branch and merge.",
				Why:    "wave/init-e1 · 1 chunks landed · +0 −0 in 0 files · 0 went to follow-ups",
				Reason: "synced with main 2d ago", WaitingSince: 900,
			},
		},
		{
			name: "a held merge replaces the review card",
			effort: initEffort(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_Review, Branch: "wave/init-e1",
				Merge: &waveobj.RunLand{State: "held", Reason: "verify failed: TestX\nsecond line"}},
				chunkOf("a", "done")),
			want: &wshrpc.AttentionItem{
				Kind: AttentionInitiativeHeld, Text: "merge held: verify failed: TestX",
				Why:    "verify failed: TestX\nsecond line",
				Reason: "branch kept as it was", WaitingSince: 900,
			},
		},
		{
			name: "done on main shows the summary",
			effort: initEffort(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Landing: "main", Summary: "billing shipped"},
				chunkOf("a", "done"), chunkOf("b", "done"), chunkOf("c", "skipped")),
			want: &wshrpc.AttentionItem{
				Kind: AttentionInitiativeDone, Text: "finished, 2 chunks on main",
				Why: "billing shipped", Reason: "lands on main", WaitingSince: 900,
			},
		},
		{
			name: "an acked done initiative yields none",
			effort: initEffort(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Landing: "main", Acked: true},
				chunkOf("a", "done")),
		},
		{
			name: "done on a branch landing yields none",
			effort: initEffort(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Landing: "branch"},
				chunkOf("a", "done")),
		},
		{
			name:   "an ordinary initiative yields none",
			effort: initEffort(nil, chunkOf("a", "done")),
		},
		{
			name: "a running initiative yields none",
			effort: initEffort(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Baseline: 1},
				chunkOf("a", "active")),
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			items := BuildAttention(AttentionInput{
				NowMs:       initNow,
				Initiatives: []AttentionInitiative{{Effort: c.effort, Git: c.git}},
			})
			if c.want == nil {
				if len(items) != 0 {
					t.Fatalf("want no card, got %+v", items)
				}
				return
			}
			if len(items) != 1 {
				t.Fatalf("want exactly one card, got %+v", items)
			}
			got := items[0]
			c.want.Key = got.Kind + ":e1"
			c.want.EffortOID = "e1"
			c.want.Source = "Ship billing"
			c.want.Action = got.Action
			if !reflect.DeepEqual(got, *c.want) {
				t.Fatalf("card mismatch\n got %+v\nwant %+v", got, *c.want)
			}
			if got.Action == "" {
				t.Fatal("a card needs an action label")
			}
		})
	}
}

// The report's first answer draws the same cases (conductorreportmodel.test.ts) and must agree on the counts.
func TestInitiativeCardsSayHowItEnded(t *testing.T) {
	const met = ""
	cases := []struct {
		name      string
		readings  []string // one per done clause; nil: no report data was filed
		stopped   bool
		noCommits bool
		review    string
		done      string
	}{
		{"all met", []string{met, met}, false, false,
			"done line met. Review the branch and merge.", "done line met, 1 chunk on main"},
		{"a reading that is not \"not met\"", []string{met, "noted, met on staging"}, false, false,
			"done line met. Review the branch and merge.", "done line met, 1 chunk on main"},
		{"some met", []string{met, "not met: no time", met}, false, false,
			"finished, 2 of 3 done clauses met. Review the branch and merge.", "finished, 2 of 3 done clauses met, 1 chunk on main"},
		{"none met, in another case", []string{"Not met: no time"}, false, false,
			"finished, 0 of 1 done clause met. Review the branch and merge.", "finished, 0 of 1 done clause met, 1 chunk on main"},
		{"stopped with all met", []string{met}, true, false,
			"stopped, 1 of 1 done clause met. Review the branch and merge.", "stopped, 1 of 1 done clause met, 1 chunk on main"},
		{"stopped with some met", []string{"not met", met}, true, false,
			"stopped, 1 of 2 done clauses met. Review the branch and merge.", "stopped, 1 of 2 done clauses met, 1 chunk on main"},
		{"stopped with none met and nothing to merge", []string{"not met", "NOT MET: cut", "not met"}, true, true,
			"stopped, 0 of 3 done clauses met. Nothing to merge.", "stopped, 0 of 3 done clauses met, 1 chunk on main"},
		{"no report data", nil, false, false,
			"finished. Review the branch and merge.", "finished, 1 chunk on main"},
		{"stopped with no report data", nil, true, false,
			"stopped. Review the branch and merge.", "stopped, 1 chunk on main"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := waveobj.EffortAutonomy{NoCommits: c.noCommits}
			if c.stopped {
				a.StoppedTs = 500
			}
			if c.readings != nil {
				a.ReportData = &waveobj.EffortReport{}
				for _, r := range c.readings {
					a.ReportData.Done = append(a.ReportData.Done, waveobj.EffortReportClause{Text: "clause", Reading: r})
				}
			}
			for state, want := range map[string]string{waveobj.EffortAuto_Review: c.review, waveobj.EffortAuto_Done: c.done} {
				in := a
				in.State, in.Landing = state, "main"
				items := BuildAttention(AttentionInput{NowMs: initNow, Initiatives: []AttentionInitiative{{Effort: initEffort(&in, chunkOf("a", "done"))}}})
				if len(items) != 1 || items[0].Text != want {
					t.Errorf("%s: got %+v, want one card reading %q", state, items, want)
				}
			}
		})
	}
}

func TestBuildAttentionInitiativeGatesSortAheadOfAsks(t *testing.T) {
	in := AttentionInput{
		NowMs: initNow,
		Channels: []AttentionChannel{
			{OID: "c1", Runs: []*waveobj.Run{heldRun("r1", "g", 500)}},
		},
		Initiatives: []AttentionInitiative{{Effort: initEffort(
			&waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn, Baseline: 1, CheckInTs: 900},
			chunkOf("a", "pending"), chunkOf("b", "pending"))}},
	}
	// a workflow scan is an ask-group item; any later group would do for the order
	in.Channels[0].Runs = append(in.Channels[0].Runs, &waveobj.Run{
		ID: "r2", Goal: "scan", CreatedTs: 1,
		WorkflowScan: &waveobj.WorkflowScan{State: waveobj.WorkflowScanState_Picking},
	})
	var kinds []string
	for _, it := range BuildAttention(in) {
		kinds = append(kinds, it.Kind)
	}
	want := []string{AttentionRunLandHeld, AttentionInitiativeCheckIn, AttentionWorkflowScan}
	if len(kinds) != len(want) {
		t.Fatalf("kinds %v, want %v", kinds, want)
	}
	for i := range want {
		if kinds[i] != want[i] {
			t.Fatalf("kinds %v, want %v", kinds, want)
		}
	}
}

func TestGatherAttentionListsBlockedChunksLast(t *testing.T) {
	ctx := context.Background()
	t.Cleanup(effortstore.UseRootForTest(t.TempDir()))
	blocked := func(label string, notes ...waveobj.EffortNote) waveobj.EffortChunk {
		return waveobj.EffortChunk{Label: label, Status: "blocked", UpdatedTs: 800, Notes: notes}
	}
	for _, e := range []*waveobj.Effort{
		{OID: "e-plain", Title: "Ship billing", Status: "active", Chunks: []waveobj.EffortChunk{
			// blocked twice, then a later note: the last mark says since when and what for
			blocked("invoices", waveobj.EffortNote{Ts: 300, Text: "marked blocked · an answer"}, waveobj.EffortNote{Ts: 400, Text: "marked active"},
				waveobj.EffortNote{Ts: 700, Text: "marked blocked · a test key\nfrom finance"}, waveobj.EffortNote{Ts: 750, Text: "asked again"}),
			blocked("old record"),
			{Label: "refunds", Status: "active"},
		}},
		{OID: "e-auto", Title: "Tidy docs", Status: "paused", Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto},
			Chunks: []waveobj.EffortChunk{blocked("links", waveobj.EffortNote{Ts: 600, Text: "marked blocked"})}},
		{OID: "e-done", Title: "Done", Status: "done", Chunks: []waveobj.EffortChunk{blocked("x")}},
		{OID: "e-archived", Title: "Archived", Status: "archived", Chunks: []waveobj.EffortChunk{blocked("x")}},
	} {
		if err := effortstore.Create(ctx, e); err != nil {
			t.Fatal(err)
		}
	}
	orphan := seedOrphanTab(t, "w", waveobj.MetaMapType{MetaWorkerOrphaned: int64(9000)})

	got := gatherItems(t)
	want := []wshrpc.AttentionItem{
		{Key: "chunk:effort:e-auto:links", Source: "Tidy docs", Text: "links", WaitingSince: 600, EffortOID: "e-auto", ChunkLabel: "links"},
		{Key: "chunk:effort:e-plain:invoices", Source: "Ship billing", Text: "invoices", WaitingSince: 700, EffortOID: "e-plain", ChunkLabel: "invoices", Why: "a test key"},
		{Key: "chunk:effort:e-plain:old record", Source: "Ship billing", Text: "old record", WaitingSince: 800, EffortOID: "e-plain", ChunkLabel: "old record"},
	}
	if len(got) != 1+len(want) || got[0].Key != "worker-orphan:"+orphan {
		t.Fatalf("items = %+v, want the orphan and then the blocked chunks", got)
	}
	for i, w := range want {
		w.Kind, w.Action = AttentionChunkBlocked, "Open"
		if !reflect.DeepEqual(got[i+1], w) {
			t.Errorf("chunk %d\n got %+v\nwant %+v", i, got[i+1], w)
		}
	}
}

func TestInitiativeGitFacts(t *testing.T) {
	t.Parallel()
	main := t.TempDir()
	write := func(dir, name, body string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	gitCmd(t, main, "init", "-b", "main")
	write(main, "base.txt", "one\ntwo\n")
	gitCmd(t, main, "add", ".")
	gitCmd(t, main, "commit", "-m", "init")

	wt := filepath.Join(t.TempDir(), "init-e1")
	gitCmd(t, main, "worktree", "add", "-b", "wave/init-e1", wt)
	write(wt, "new.txt", "a\nb\nc\n")
	write(wt, "base.txt", "one\n")
	gitCmd(t, wt, "add", ".")
	gitCmd(t, wt, "commit", "-m", "chunk")

	// main moves on, and the branch takes it in: that merge is the sync
	write(main, "other.txt", "x\ny\n")
	gitCmd(t, main, "add", ".")
	gitCmd(t, main, "commit", "-m", "main moved")
	syncDate := []string{"GIT_COMMITTER_DATE=2026-03-01T10:00:00Z"}
	gitCmdEnv(t, wt, syncDate, "merge", "--no-ff", "-m", "sync", "main")

	// origin is behind the local main the branch lands into
	gitCmd(t, main, "update-ref", "refs/remotes/origin/main", "main~1")
	gitCmd(t, main, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main")

	// a --no-ff merge of a run's branch into the initiative branch is not a sync with main
	gitCmd(t, wt, "checkout", "-b", "wave/run1")
	write(wt, "run.txt", "r\n")
	gitCmd(t, wt, "add", ".")
	gitCmdEnv(t, wt, syncDate, "commit", "-m", "run work")
	gitCmd(t, wt, "checkout", "wave/init-e1")
	gitCmdEnv(t, wt, []string{"GIT_COMMITTER_DATE=2026-03-02T10:00:00Z"}, "merge", "--no-ff", "-m", "land run1", "wave/run1")

	got := initiativeGitFacts(context.Background(), &waveobj.EffortAutonomy{Worktree: wt, Branch: "wave/init-e1"})
	// the branch's own changes against main: new.txt +3, base.txt -1, run.txt +1; main's other.txt is not the branch's
	want := InitiativeGit{Add: 4, Del: 1, Files: 3, SyncedTs: time.Date(2026, 3, 1, 10, 0, 0, 0, time.UTC).UnixMilli()}
	if got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestInitiativeGitFactsOfAMissingTreeAreEmpty(t *testing.T) {
	got := initiativeGitFacts(context.Background(), &waveobj.EffortAutonomy{Worktree: filepath.Join(t.TempDir(), "gone"), Branch: "wave/init-e1"})
	if got != (InitiativeGit{}) {
		t.Fatalf("got %+v, want zero facts", got)
	}
}
