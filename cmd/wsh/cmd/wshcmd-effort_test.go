package cmd

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/spf13/cobra"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func hasSub(cmd *cobra.Command, name string) bool {
	for _, c := range cmd.Commands() {
		if c.Name() == name {
			return true
		}
	}
	return false
}

func TestEffortSubcommandsRegistered(t *testing.T) {
	for _, want := range []string{"create", "list", "show", "rename", "project", "ticket", "status", "unarchive", "link", "unlink", "delete", "advance", "reopen", "chunk"} {
		if !hasSub(effortCmd, want) {
			t.Fatalf("`effort %s` subcommand is not registered", want)
		}
	}
	for _, want := range []string{"add", "rename", "move", "remove", "status", "note", "owner", "stage", "wake"} {
		if !hasSub(effortChunkCmd, want) {
			t.Fatalf("`effort chunk %s` subcommand is not registered", want)
		}
	}
}

func TestEffortCreateFlags(t *testing.T) {
	f := effortCreateCmd.Flags()
	for _, want := range []string{"project", "ticket", "chunk", "parent", "json"} {
		if f.Lookup(want) == nil {
			t.Fatalf("missing --%s flag", want)
		}
	}
}

func TestEffortListFlags(t *testing.T) {
	f := effortListCmd.Flags()
	// without --archived there is no way to learn an archived effort's oid, and `effort unarchive`
	// needs one.
	for _, want := range []string{"project", "archived", "json"} {
		if f.Lookup(want) == nil {
			t.Fatalf("missing --%s flag", want)
		}
	}
}

func TestEffortChunkAttachDetachRegistered(t *testing.T) {
	for _, want := range []string{"attach", "detach"} {
		if !hasSub(effortChunkCmd, want) {
			t.Fatalf("`effort chunk %s` subcommand is not registered", want)
		}
	}
}

func TestEffortChunkAttachFlags(t *testing.T) {
	f := effortChunkAttachCmd.Flags()
	for _, want := range []string{"run", "agent"} {
		if f.Lookup(want) == nil {
			t.Fatalf("missing --%s flag", want)
		}
	}
}

func TestEffortChunkAddStageFlag(t *testing.T) {
	if effortChunkAddCmd.Flags().Lookup("stage") == nil {
		t.Fatal("missing --stage flag on `effort chunk add`")
	}
}

func TestFormatEffortShowGroupsConsecutiveStages(t *testing.T) {
	e := &waveobj.Effort{Title: "T", Status: "active", Chunks: []waveobj.EffortChunk{
		{Label: "a", Status: "done", Stage: "Evidence"},
		{Label: "b", Status: "active", Stage: "Evidence"},
		{Label: "c", Status: "pending", Stage: "Rollout"},
		{Label: "d", Status: "pending"},
		{Label: "e", Status: "pending", Stage: "Evidence"},
	}}
	got := formatEffortShow(e)
	want := "# T (active) — 1/5\n" +
		"  -- Evidence --\n" +
		"  1. [done] a\n" +
		"  2. [active] b\n" +
		"  -- Rollout --\n" +
		"  3. [pending] c\n" +
		"  4. [pending] d\n" + // unstaged: no header, and it does not inherit Rollout
		"  -- Evidence --\n" + // a stage that reappears prints again rather than gathering chunks
		"  5. [pending] e\n"
	if got != want {
		t.Fatalf("got:\n%s\nwant:\n%s", got, want)
	}
}

func TestParseWakeAt(t *testing.T) {
	local := func(y int, mo time.Month, d, h, mi int) int64 {
		return time.Date(y, mo, d, h, mi, 0, 0, time.Local).UnixMilli()
	}
	cases := []struct {
		in   string
		want int64 // 0: refused
	}{
		{"2026-12-10", local(2026, 12, 10, 0, 0)},
		{"2026-12-10 09:30", local(2026, 12, 10, 9, 30)},
		{"2026-12-10T09:30", local(2026, 12, 10, 9, 30)},
		{"2026-12-10T09:30:00Z", time.Date(2026, 12, 10, 9, 30, 0, 0, time.UTC).UnixMilli()},
		{"1765359000000", 1765359000000},
		{"next tuesday", 0},
		{"0", 0},
	}
	for _, tc := range cases {
		got, err := parseWakeAt(tc.in)
		if tc.want == 0 {
			if err == nil {
				t.Errorf("%q: got %d, want a refusal", tc.in, got)
			}
			continue
		}
		if err != nil || got != tc.want {
			t.Errorf("%q: got %d, %v; want %d", tc.in, got, err, tc.want)
		}
	}
}

func TestFormatEffortShowPrintsAChunkWake(t *testing.T) {
	wake := time.Date(2026, 12, 10, 9, 30, 0, 0, time.Local).UnixMilli()
	e := &waveobj.Effort{Title: "T", Status: "active", Chunks: []waveobj.EffortChunk{
		{Label: "gpu bench", Status: "pending", WakeTs: wake},
		{Label: "rollout", Status: "pending"},
	}}
	want := "# T (active) — 0/2\n" +
		"  1. [pending] gpu bench (wake 2026-12-10 09:30)\n" +
		"  2. [pending] rollout\n"
	if got := formatEffortShow(e); got != want {
		t.Fatalf("got:\n%s\nwant:\n%s", got, want)
	}
}

func ticketedEffort() *waveobj.Effort {
	seen := time.Date(2026, 11, 3, 14, 2, 0, 0, time.Local).UnixMilli()
	return &waveobj.Effort{
		Title: "Retry webhook delivery", Status: "active", Project: "payments-api", Ticket: "PAY-318",
		Jira: &waveobj.EffortJira{Type: "Story", Status: "In Review", SeenTs: seen},
		Chunks: []waveobj.EffortChunk{
			{Label: "Retry with backoff", Status: "done"},
			{Label: "Give up after 6 attempts", Status: "active"},
		},
	}
}

func TestFormatEffortShowTicket(t *testing.T) {
	want := "# Retry webhook delivery (active) — 1/2\n" +
		"project  payments-api\n" +
		"ticket   PAY-318  Story · In Review (seen 11-03 14:02)\n" +
		"         read it: wsh jira show PAY-318\n" +
		"  1. [done] Retry with backoff\n" +
		"  2. [active] Give up after 6 attempts\n"
	if got := formatEffortShow(ticketedEffort()); got != want {
		t.Fatalf("got:\n%s\nwant:\n%s", got, want)
	}
}

func TestFormatEffortShowTicketBeforeAnyCopy(t *testing.T) {
	e := ticketedEffort()
	e.Jira = nil
	want := "# Retry webhook delivery (active) — 1/2\n" +
		"project  payments-api\n" +
		"ticket   PAY-318\n" +
		"         read it: wsh jira show PAY-318\n" +
		"  1. [done] Retry with backoff\n" +
		"  2. [active] Give up after 6 attempts\n"
	if got := formatEffortShow(e); got != want {
		t.Fatalf("got:\n%s\nwant:\n%s", got, want)
	}
}

func TestFormatEffortShowNoTicket(t *testing.T) {
	e := &waveobj.Effort{Title: "T", Status: "active", Project: "payments-api", Chunks: []waveobj.EffortChunk{{Label: "a", Status: "done"}}}
	want := "# T (active) — 1/1\n" +
		"project  payments-api\n" +
		"  1. [done] a\n"
	if got := formatEffortShow(e); got != want {
		t.Fatalf("got:\n%s\nwant:\n%s", got, want)
	}
	e.Project = ""
	if got, want := formatEffortShow(e), "# T (active) — 1/1\n  1. [done] a\n"; got != want {
		t.Fatalf("no project: got:\n%s\nwant:\n%s", got, want)
	}
}

func TestEffortListTicketColumn(t *testing.T) {
	base := wshrpc.EffortSummary{ORef: "effort:3f81", Title: "Retry", Status: "active", Done: 1, Total: 3, ActiveChunk: "Give up"}
	if got, want := effortListLine(base), "effort:3f81\tRetry\tactive\t1/3\tGive up"; got != want {
		t.Fatalf("no ticket: got %q want %q", got, want)
	}
	base.Ticket = "PAY-318"
	if got, want := effortListLine(base), "effort:3f81\tRetry\tactive\t1/3\tGive up\tPAY-318"; got != want {
		t.Fatalf("before any copy: got %q want %q", got, want)
	}
	base.TicketSeen = &wshrpc.EffortTicketSeen{Type: "Story", Status: "In Review"}
	if got, want := effortListLine(base), "effort:3f81\tRetry\tactive\t1/3\tGive up\tPAY-318 Story · In Review"; got != want {
		t.Fatalf("with copy: got %q want %q", got, want)
	}
}

func TestEffortFinishData(t *testing.T) {
	if !hasSub(effortCmd, "finish") {
		t.Fatal("`effort finish` subcommand is not registered")
	}
	dir := t.TempDir()
	file := func(name, body string) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	data := file("data.json", `{"done":[{"text":"it ships","refs":["#1"]}],"jobs":2}`)
	got, err := effortFinishData("effort:3f81", "report.md", " all landed ", data, "blk-1")
	if err != nil {
		t.Fatal(err)
	}
	wantData := &waveobj.EffortReport{Done: []waveobj.EffortReportClause{{Text: "it ships", Refs: []string{"#1"}}}, Jobs: 2}
	if !reflect.DeepEqual(got.ReportData, wantData) {
		t.Fatalf("report data = %+v, want %+v", got.ReportData, wantData)
	}
	if got.Action != "finish" || got.EffortOID != "effort:3f81" || got.Summary != "all landed" || got.SourceBlock != "block:blk-1" {
		t.Fatalf("data = %+v", got)
	}
	if !filepath.IsAbs(got.Report) || filepath.Base(got.Report) != "report.md" {
		t.Fatalf("report = %q, want the absolute path of report.md", got.Report)
	}
	refused := []struct {
		name, report, summary, data, block, says string
	}{
		{"no report", "", "s", data, "blk-1", "--report"},
		{"no summary", "r.md", " ", data, "blk-1", "--summary"},
		{"no terminal", "r.md", "s", data, "", "terminal"},
		{"no data", "r.md", "s", "", "blk-1", "--data"},
		{"unreadable data", "r.md", "s", filepath.Join(dir, "missing.json"), "blk-1", "missing.json"},
		{"unknown field", "r.md", "s", file("unknown.json", `{"done":[{"text":"t","note":"x"}]}`), "blk-1", `"note"`},
		{"two objects", "r.md", "s", file("two.json", `{"done":[]} {"jobs":1}`), "blk-1", "two.json"},
		{"not JSON", "r.md", "s", file("bad.json", `done: yes`), "blk-1", "bad.json"},
	}
	for _, c := range refused {
		if _, err := effortFinishData("effort:3f81", c.report, c.summary, c.data, c.block); err == nil || !strings.Contains(err.Error(), c.says) {
			t.Errorf("%s: err = %v, want a refusal naming %s", c.name, err, c.says)
		}
	}
}

func TestEffortStandingData(t *testing.T) {
	if !hasSub(effortCmd, "standing") {
		t.Fatal("`effort standing` subcommand is not registered")
	}
	got, err := effortStandingData("effort:3f81", " two chunks out ", []string{"tests: one flaky", " docs :done: all"}, " the merge ", "blk-1")
	if err != nil {
		t.Fatal(err)
	}
	want := wshrpc.CommandEffortAutoData{EffortOID: "effort:3f81", Action: "standing", SourceBlock: "block:blk-1", Standing: &waveobj.EffortStanding{
		Headline: "two chunks out", Risk: "the merge",
		Points: []waveobj.EffortStandingPoint{{Label: "tests", Text: "one flaky"}, {Label: "docs", Text: "done: all"}}}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("data = %+v, want %+v", got, want)
	}
	for name, c := range map[string]struct {
		headline string
		points   []string
		blockId  string
	}{
		"no headline":    {"", nil, "blk-1"},
		"no label split": {"h", []string{"no split here"}, "blk-1"},
		"an empty label": {"h", []string{": text"}, "blk-1"},
		"an empty text":  {"h", []string{"label:  "}, "blk-1"},
		"no terminal":    {"h", nil, ""},
	} {
		if _, err := effortStandingData("effort:3f81", c.headline, c.points, "", c.blockId); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
}

func TestEffortShowBriefFlag(t *testing.T) {
	if effortShowCmd.Flags().Lookup("brief") == nil {
		t.Fatal("missing --brief flag on `effort show`")
	}
}

func TestFormatEffortBrief(t *testing.T) {
	note := func(min int, text string) waveobj.EffortNote {
		return waveobj.EffortNote{Ts: time.Date(2026, 12, 3, 9, min, 0, 0, time.Local).UnixMilli(), Text: text}
	}
	trail := []waveobj.EffortNote{note(1, "first"), note(2, "second")}
	e := &waveobj.Effort{Title: "T", Status: "active", Chunks: []waveobj.EffortChunk{
		{Label: "a", Status: "done", Notes: trail},
		{Label: "b", Status: "skipped", Notes: trail},
		{Label: "c", Status: "deferred", Notes: trail},
		{Label: "d", Status: "active", Stage: "Rollout", Notes: trail},
		{Label: "e", Status: "blocked", Stage: "Rollout", Notes: trail},
		{Label: "f", Status: "pending", Owner: "tab:1", Notes: trail},
		{Label: "g", Status: "pending"},
	}}
	body := "  1. [done] a\n" +
		"  2. [skipped] b\n" +
		"  3. [deferred] c\n" +
		"  -- Rollout --\n" +
		"  4. [active] d\n" +
		"      · 12-03 09:02: second\n" +
		"  5. [blocked] e\n" +
		"      · 12-03 09:02: second\n" +
		"  6. [pending] f (owner: tab:1)\n" +
		"      · 12-03 09:02: second\n" +
		"  7. [pending] g\n"
	if got, want := formatEffortBrief(e), "# T (active) — 1/7\n"+body; got != want {
		t.Fatalf("no autonomy: got:\n%s\nwant:\n%s", got, want)
	}
	e.Project = "payments-api"
	e.Autonomy = &waveobj.EffortAutonomy{State: "auto", Landing: "branch", Branch: "arc/retry",
		Worktree: "/wt/retry", Kickoff: "/vault/kickoff.md"}
	want := "# T (active) — 1/7\n" +
		"project  payments-api\n" +
		"autonomy auto\n" +
		"landing  branch\n" +
		"branch   arc/retry\n" +
		"worktree /wt/retry\n" +
		"kickoff  /vault/kickoff.md\n" + body
	if got := formatEffortBrief(e); got != want {
		t.Fatalf("autonomy: got:\n%s\nwant:\n%s", got, want)
	}
	// main landing: no branch or worktree to print
	e.Autonomy = &waveobj.EffortAutonomy{State: "paused", Landing: "main", Kickoff: "/vault/kickoff.md"}
	want = "# T (active) — 1/7\n" +
		"project  payments-api\n" +
		"autonomy paused\n" +
		"landing  main\n" +
		"kickoff  /vault/kickoff.md\n" + body
	if got := formatEffortBrief(e); got != want {
		t.Fatalf("main landing: got:\n%s\nwant:\n%s", got, want)
	}
}

func TestFormatEffortShowKeepsEveryNote(t *testing.T) {
	ts := time.Date(2026, 12, 3, 9, 1, 0, 0, time.Local).UnixMilli()
	e := &waveobj.Effort{Title: "T", Status: "active",
		Autonomy: &waveobj.EffortAutonomy{State: "auto", Kickoff: "/k.md"},
		Chunks:   []waveobj.EffortChunk{{Label: "a", Status: "done", Notes: []waveobj.EffortNote{{Ts: ts, Text: "x"}, {Ts: ts, Text: "y"}}}}}
	want := "# T (active) — 1/1\n" +
		"  1. [done] a\n" +
		"      · 12-03 09:01: x\n" +
		"      · 12-03 09:01: y\n"
	if got := formatEffortShow(e); got != want {
		t.Fatalf("got:\n%s\nwant:\n%s", got, want)
	}
}
