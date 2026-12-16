// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package effortauto

import (
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

const now = int64(1_000)

var allStates = []string{
	waveobj.EffortAuto_Kickoff, waveobj.EffortAuto_Auto, waveobj.EffortAuto_Paused, waveobj.EffortAuto_CheckIn,
	waveobj.EffortAuto_Usage, waveobj.EffortAuto_Stopped, waveobj.EffortAuto_Review, waveobj.EffortAuto_Done,
}

func gateWait() *waveobj.EffortGateWait {
	return &waveobj.EffortGateWait{Resource: "cpu", Project: "c:\\proj", Role: "worker", Ts: 5}
}

// finished is a stopped, reported or merged initiative with every field an end writes.
func finished(state string) waveobj.EffortAutonomy {
	return waveobj.EffortAutonomy{State: state, Landing: Landing_Branch, Branch: "wave/x", Worktree: "c:/wt/x", Kickoff: "k.md", Done: "it ships",
		Baseline: 6, HandoffTs: 3, CheckInTs: 4, StoppedTs: 5, NoCommits: true, Report: "r.md", Summary: "half of it", ReportData: &waveobj.EffortReport{Ts: 6},
		Merge: &waveobj.RunLand{State: "landed"}, Acked: true, GateWait: gateWait()}
}

// continued is finished back at work: what the kickoff settled, and nothing of the end.
func continued(baseline int) waveobj.EffortAutonomy {
	return waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Landing: Landing_Branch, Branch: "wave/x", Worktree: "c:/wt/x", Kickoff: "k.md", Done: "it ships",
		Baseline: baseline, HandoffTs: 3}
}

func TestApplyAllowedTransitions(t *testing.T) {
	handoff := Facts{Chunks: 6, Landing: Landing_Branch, Done: "it ships", Now: now}
	cases := []struct {
		name   string
		from   waveobj.EffortAutonomy
		action string
		facts  Facts
		want   waveobj.EffortAutonomy
		owe    string
	}{
		{"hand off", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff}, Action_Handoff, handoff,
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Landing: Landing_Branch, Baseline: 6, HandoffTs: now}, "brainstorm: approved"},
		{"pause the kickoff", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff}, Action_Pause, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Kickoff, PausedTs: now}, ""},
		{"pause auto", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, Action_Pause, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto, PausedTs: now}, ""},
		{"pause a usage wait", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Usage, UsageResetTs: 9}, Action_Pause, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Usage, PausedTs: now, UsageResetTs: 9}, ""},
		// a conductor closed mid-turn before its report
		{"pause a stop", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, StoppedTs: 7}, Action_Pause, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Stopped, PausedTs: now, StoppedTs: 7}, ""},
		{"resume", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto, PausedTs: 5}, Action_Resume, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, "initiative: resumed"},
		{"resume to a stop", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Stopped, PausedTs: 5, StoppedTs: 7}, Action_Resume, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, StoppedTs: 7}, "initiative: resumed"},
		{"keep going", waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn, Baseline: 6, CheckInTs: 5}, Action_KeepGoing, Facts{Chunks: 12, Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Baseline: 12}, "initiative: check-in: keep going"},
		{"stop", waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn, Baseline: 6, CheckInTs: 5}, Action_Stop, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, Baseline: 6, CheckInTs: 5, StoppedTs: now}, "initiative: check-in: stop"},
		{"finish on the branch", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Landing: Landing_Branch}, Action_Finish, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Review, Landing: Landing_Branch}, ""},
		{"finish on main", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Landing: Landing_Main}, Action_Finish, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Landing: Landing_Main}, ""},
		{"finish on the branch after a stop", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, Landing: Landing_Branch, StoppedTs: 7}, Action_Finish, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Review, Landing: Landing_Branch, StoppedTs: 7}, ""},
		{"finish on main after a stop", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, Landing: Landing_Main, StoppedTs: 7}, Action_Finish, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Landing: Landing_Main, StoppedTs: 7}, ""},
		// what waits for room waits through a pause, and nothing waits once the initiative ends
		{"pause keeps the gate wait", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, GateWait: gateWait()}, Action_Pause, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto, PausedTs: now, GateWait: gateWait()}, ""},
		{"resume keeps the gate wait", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto, GateWait: gateWait()}, Action_Resume, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, GateWait: gateWait()}, "initiative: resumed"},
		{"stop drops the gate wait", waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn, GateWait: gateWait()}, Action_Stop, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, StoppedTs: now}, "initiative: check-in: stop"},
		{"finish drops the gate wait", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Landing: Landing_Main, GateWait: gateWait()}, Action_Finish, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Landing: Landing_Main}, ""},
		{"stop from auto", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Baseline: 6, GateWait: gateWait()}, Action_Stop, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, Baseline: 6, StoppedTs: now}, "initiative: stop"},
		{"stop while paused", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto, PausedTs: 5, GateWait: gateWait()}, Action_Stop, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, StoppedTs: now}, "initiative: stop"},
		{"stop while paused from a stop", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Stopped, PausedTs: 5, StoppedTs: 4}, Action_Stop, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, StoppedTs: now}, "initiative: stop"},
		{"stop while paused from a usage wait", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Usage, PausedTs: 5, UsageResetTs: 9}, Action_Stop, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, StoppedTs: now}, "initiative: stop"},
		{"continue a stop", finished(waveobj.EffortAuto_Stopped), Action_Continue, Facts{Chunks: 12, Now: now}, continued(12), "initiative: continue"},
		{"continue a review", finished(waveobj.EffortAuto_Review), Action_Continue, Facts{Chunks: 12, Now: now, Next: " \n "}, continued(12), "initiative: continue"},
		{"continue what is done, with what to do next", finished(waveobj.EffortAuto_Done), Action_Continue,
			Facts{Chunks: 12, Now: now, Next: " add the \"fr\"\n\nlocale,  then stop "}, continued(12), `initiative: continue: add the "fr" locale, then stop`},
		{"ack", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done}, Action_Ack, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Acked: true}, ""},
		// the whole status is replaced: the old point and risk go, the server's time is stamped over the sent one
		{"standing replaces the status", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, Standing: &waveobj.EffortStanding{
			Headline: "old", Points: []waveobj.EffortStandingPoint{{Label: "a", Text: "b"}}, Risk: "old risk", Ts: 5}},
			Action_Standing, Facts{Now: now, Standing: &waveobj.EffortStanding{Headline: " close ", Ts: 99}},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, Standing: &waveobj.EffortStanding{Headline: "close", Ts: now}}, ""},
		{"standing with points and a risk", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Review}, Action_Standing,
			Facts{Now: now, Standing: &waveobj.EffortStanding{Headline: "close", Points: []waveobj.EffortStandingPoint{
				{Label: "tests", Text: "two left"}, {Label: "docs", Text: "done"}, {Label: "perf", Text: "ok"}}, Risk: "the merge"}},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Review, Standing: &waveobj.EffortStanding{Headline: "close", Points: []waveobj.EffortStandingPoint{
				{Label: "tests", Text: "two left"}, {Label: "docs", Text: "done"}, {Label: "perf", Text: "ok"}}, Risk: "the merge", Ts: now}}, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := c.from
			owe, err := Apply(&a, c.action, c.facts)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(a, c.want) || owe != c.owe {
				t.Fatalf("got %+v owing %q, want %+v owing %q", a, owe, c.want, c.owe)
			}
		})
	}
}

func TestApplyRefusesFromOtherStates(t *testing.T) {
	allowed := map[string][]string{
		Action_Handoff:   {waveobj.EffortAuto_Kickoff},
		Action_Pause:     {waveobj.EffortAuto_Kickoff, waveobj.EffortAuto_Auto, waveobj.EffortAuto_Usage, waveobj.EffortAuto_Stopped},
		Action_Resume:    {waveobj.EffortAuto_Paused},
		Action_KeepGoing: {waveobj.EffortAuto_CheckIn},
		Action_Stop:      {waveobj.EffortAuto_Auto, waveobj.EffortAuto_Paused, waveobj.EffortAuto_CheckIn},
		Action_Continue:  {waveobj.EffortAuto_Stopped, waveobj.EffortAuto_Review, waveobj.EffortAuto_Done},
		Action_Finish:    {waveobj.EffortAuto_Auto, waveobj.EffortAuto_Stopped},
		Action_Ack:       {waveobj.EffortAuto_Done},
		Action_Standing: {waveobj.EffortAuto_Auto, waveobj.EffortAuto_Paused, waveobj.EffortAuto_CheckIn, waveobj.EffortAuto_Usage,
			waveobj.EffortAuto_Stopped, waveobj.EffortAuto_Review},
	}
	for action, ok := range allowed {
		for _, state := range allStates {
			if slices.Contains(ok, state) {
				continue
			}
			t.Run(action+" from "+state, func(t *testing.T) {
				a := waveobj.EffortAutonomy{State: state}
				_, err := Apply(&a, action, Facts{Chunks: 3, Landing: Landing_Main, Done: "d", Now: now})
				want := "EC-AUTO-STATE: cannot " + action + " an initiative that is " + state
				if !errors.Is(err, ErrState) || err.Error() != want {
					t.Fatalf("err = %v, want ErrState reading %q", err, want)
				}
				if a.State != state {
					t.Fatalf("a refused %s moved the state to %q", action, a.State)
				}
			})
		}
	}
	a := waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}
	if _, err := Apply(&a, "explode", Facts{}); err == nil {
		t.Fatal("an unknown action was accepted")
	}
}

func TestStopRefusals(t *testing.T) {
	cases := []struct {
		name  string
		a     waveobj.EffortAutonomy
		facts Facts
	}{
		// no kickoff file to report against yet
		{"paused in the kickoff", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Kickoff, PausedTs: 5}, Facts{Now: now}},
		{"a check-in's answer once it was answered", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, Facts{Now: now, CheckInOnly: true}},
		{"a check-in's answer while paused", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto}, Facts{Now: now, CheckInOnly: true}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := c.a
			if _, err := Apply(&a, Action_Stop, c.facts); !errors.Is(err, ErrState) || !reflect.DeepEqual(a, c.a) {
				t.Fatalf("err = %v leaving %+v, want ErrState and nothing changed", err, a)
			}
		})
	}
}

// the conductor may still be writing its report when the user continues
func TestFinishWaitsForTheContinueLine(t *testing.T) {
	a := &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, Landing: Landing_Main, StoppedTs: 5}
	for _, next := range []string{"", "the docs"} {
		a.State, a.StoppedTs = waveobj.EffortAuto_Stopped, 5
		line, err := Apply(a, Action_Continue, Facts{Chunks: 2, Now: now, Next: next})
		if err != nil {
			t.Fatal(err)
		}
		a.Pending = []string{Line("run r1 landed"), line}
		before := a.Clone()
		if _, err := Apply(a, Action_Finish, Facts{Chunks: 2, Now: now}); err == nil || !strings.HasPrefix(err.Error(), "EC-AUTO-CONTINUED: ") || !reflect.DeepEqual(a, before) {
			t.Fatalf("err = %v leaving %+v, want a refusal that changes nothing", err, a)
		}
		// delivered
		a.Pending = []string{Line("run r1 landed")}
		if _, err := Apply(a, Action_Finish, Facts{Chunks: 2, Now: now}); err != nil {
			t.Fatal(err)
		}
		if a.State != waveobj.EffortAuto_Done || a.StoppedTs != 0 {
			t.Fatalf("finished after a continue = %+v, want done and not stopped", a)
		}
	}
}

func TestHandoffRefusals(t *testing.T) {
	cases := map[string]Facts{
		"zero chunks":   {Chunks: 0, Landing: Landing_Main, Done: "d"},
		"a bad landing": {Chunks: 2, Landing: "sideways", Done: "d"},
		"no landing":    {Chunks: 2, Done: "d"},
		"no done line":  {Chunks: 2, Landing: Landing_Branch, Done: "  "},
	}
	for name, f := range cases {
		t.Run(name, func(t *testing.T) {
			a := waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff}
			if _, err := Apply(&a, Action_Handoff, f); err == nil || a.State != waveobj.EffortAuto_Kickoff {
				t.Fatalf("err = %v, state %q; want a refusal that stays in kickoff", err, a.State)
			}
		})
	}
}

func TestStandingRefusals(t *testing.T) {
	long := func(n int) string { return strings.Repeat("é", n) } // runes, not bytes
	point := func(label, text string) waveobj.EffortStandingPoint {
		return waveobj.EffortStandingPoint{Label: label, Text: text}
	}
	cases := []struct {
		name  string
		s     waveobj.EffortStanding
		field string
	}{
		{"empty headline", waveobj.EffortStanding{Headline: "  "}, "headline"},
		{"headline over 200", waveobj.EffortStanding{Headline: long(201)}, "headline"},
		{"headline newline", waveobj.EffortStanding{Headline: "a\nb"}, "headline"},
		{"trailing newline", waveobj.EffortStanding{Headline: "a\n"}, "headline"},
		{"four points", waveobj.EffortStanding{Headline: "h", Points: []waveobj.EffortStandingPoint{
			point("a", "b"), point("a", "b"), point("a", "b"), point("a", "b")}}, "points"},
		{"empty label", waveobj.EffortStanding{Headline: "h", Points: []waveobj.EffortStandingPoint{point(" ", "b")}}, "points[1]"},
		{"empty point text", waveobj.EffortStanding{Headline: "h", Points: []waveobj.EffortStandingPoint{point("a", "b"), point("a", "")}}, "points[2]"},
		{"label over 12", waveobj.EffortStanding{Headline: "h", Points: []waveobj.EffortStandingPoint{point(long(13), "b")}}, "points[1]"},
		{"point text over 200", waveobj.EffortStanding{Headline: "h", Points: []waveobj.EffortStandingPoint{point("a", long(201))}}, "points[1]"},
		{"label newline", waveobj.EffortStanding{Headline: "h", Points: []waveobj.EffortStandingPoint{point("a\nb", "c")}}, "points[1]"},
		{"point text newline", waveobj.EffortStanding{Headline: "h", Points: []waveobj.EffortStandingPoint{point("a", "b\r\nc")}}, "points[1]"},
		{"risk over 200", waveobj.EffortStanding{Headline: "h", Risk: long(201)}, "risk"},
		{"risk newline", waveobj.EffortStanding{Headline: "h", Risk: "a\nb"}, "risk"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			old := &waveobj.EffortStanding{Headline: "kept", Ts: 7}
			a := waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Standing: old}
			_, err := Apply(&a, Action_Standing, Facts{Now: now, Standing: &c.s})
			if err == nil || !strings.HasPrefix(err.Error(), "EC-AUTO-STANDING: ") || !strings.Contains(err.Error(), c.field) {
				t.Fatalf("err = %v, want EC-AUTO-STANDING naming %q", err, c.field)
			}
			if a.Standing != old || old.Headline != "kept" {
				t.Fatalf("a refused status replaced the old one: %+v", a.Standing)
			}
		})
	}
	// the limits themselves are allowed
	ok := waveobj.EffortStanding{Headline: long(200), Risk: long(200), Points: []waveobj.EffortStandingPoint{point(long(12), long(200))}}
	if _, err := Apply(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, Action_Standing, Facts{Now: now, Standing: &ok}); err != nil {
		t.Fatalf("a status at every limit was refused: %v", err)
	}
	if _, err := Apply(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, Action_Standing, Facts{Now: now}); err == nil {
		t.Fatal("a standing action with no status was accepted")
	}
}

const reportChunks = 3

func finishFacts(r *waveobj.EffortReport) Facts {
	return Facts{Chunks: reportChunks, Now: now, ReportData: r}
}

// fullReport fills every field of the filed data, each at a value the check allows.
func fullReport() *waveobj.EffortReport {
	return &waveobj.EffortReport{
		Done:    []waveobj.EffortReportClause{{Text: "it ships", Refs: []string{"#1", "#3", "run:9c1e-42", "abc1234"}, Reading: "on main"}},
		Calls:   []waveobj.EffortReportCall{{Text: "cut the cache", Why: "measured", Refs: []string{strings.Repeat("A1", 20)}}},
		Guards:  []waveobj.EffortReportGuard{{Clause: "no new pages", Guard: "a test", Status: "ok"}, {Clause: "c", Guard: "g", Status: "caught"}},
		Metrics: []waveobj.EffortReportMetric{{Label: "Final", Before: 10, After: 8, Unit: "s"}},
		Spend:   &waveobj.EffortReportSpend{USD: 12.5, Budget: 20},
		Jobs:    2,
		Chunks:  []waveobj.EffortReportChunk{{N: 1, Name: "types", USD: 1}, {N: 3, Name: "views"}},
		Left:    []waveobj.EffortReportNote{{Text: "rebuild", Warn: true}},
	}
}

func TestFinishStoresATrimmedReport(t *testing.T) {
	filed := &waveobj.EffortReport{Ts: 99, Done: []waveobj.EffortReportClause{{Text: " it ships ", Refs: []string{" #1 "}, Reading: " "}}}
	a := waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Landing: Landing_Main}
	if _, err := Apply(&a, Action_Finish, finishFacts(filed)); err != nil {
		t.Fatal(err)
	}
	want := &waveobj.EffortReport{Ts: now, Done: []waveobj.EffortReportClause{{Text: "it ships", Refs: []string{"#1"}}}}
	if !reflect.DeepEqual(a.ReportData, want) {
		t.Fatalf("stored %+v, want %+v", a.ReportData, want)
	}
	if filed.Ts != 99 || filed.Done[0].Text != " it ships " || filed.Done[0].Refs[0] != " #1 " {
		t.Fatalf("the caller's report was changed: %+v", filed)
	}
}

func TestReportRefusals(t *testing.T) {
	long := func(n int) string { return strings.Repeat("é", n) }
	cases := []struct {
		name  string
		spoil func(r *waveobj.EffortReport)
		field string
	}{
		{"no done clause", func(r *waveobj.EffortReport) { r.Done = nil }, "done "},
		{"empty clause", func(r *waveobj.EffortReport) { r.Done[0].Text = " " }, "done[1] text"},
		{"clause over 200", func(r *waveobj.EffortReport) { r.Done[0].Text = long(201) }, "done[1] text"},
		{"clause newline", func(r *waveobj.EffortReport) { r.Done[0].Text = "a\nb" }, "done[1] text"},
		{"reading over 200", func(r *waveobj.EffortReport) { r.Done[0].Reading = long(201) }, "done[1] reading"},
		{"empty call", func(r *waveobj.EffortReport) { r.Calls[0].Text = "" }, "calls[1] text"},
		{"why over 200", func(r *waveobj.EffortReport) { r.Calls[0].Why = long(201) }, "calls[1] why"},
		{"empty guard clause", func(r *waveobj.EffortReport) { r.Guards[1].Clause = "" }, "guards[2] clause"},
		{"empty guard", func(r *waveobj.EffortReport) { r.Guards[0].Guard = "" }, "guards[1] guard"},
		{"unknown guard status", func(r *waveobj.EffortReport) { r.Guards[0].Status = "fine" }, "guards[1] status"},
		{"empty metric label", func(r *waveobj.EffortReport) { r.Metrics[0].Label = "" }, "metrics[1] label"},
		{"unit over 8", func(r *waveobj.EffortReport) { r.Metrics[0].Unit = long(9) }, "metrics[1] unit"},
		{"negative spend", func(r *waveobj.EffortReport) { r.Spend.USD = -1 }, "spend usd"},
		{"negative budget", func(r *waveobj.EffortReport) { r.Spend.Budget = -1 }, "spend budget"},
		{"negative jobs", func(r *waveobj.EffortReport) { r.Jobs = -1 }, "jobs"},
		{"chunk 0", func(r *waveobj.EffortReport) { r.Chunks[0].N = 0 }, "chunks[1] n"},
		{"chunk past the total", func(r *waveobj.EffortReport) { r.Chunks[1].N = reportChunks + 1 }, "chunks[2] n"},
		{"chunk named twice", func(r *waveobj.EffortReport) { r.Chunks[1].N = 1 }, "chunks[2] n"},
		{"empty chunk name", func(r *waveobj.EffortReport) { r.Chunks[0].Name = "" }, "chunks[1] name"},
		{"negative chunk usd", func(r *waveobj.EffortReport) { r.Chunks[0].USD = -0.5 }, "chunks[1] usd"},
		{"empty note", func(r *waveobj.EffortReport) { r.Left[0].Text = "" }, "left[1] text"},
		{"21 done clauses", func(r *waveobj.EffortReport) { r.Done = slices.Repeat(r.Done, 21) }, "done "},
		{"21 calls", func(r *waveobj.EffortReport) { r.Calls = slices.Repeat(r.Calls, 21) }, "calls "},
		{"21 guards", func(r *waveobj.EffortReport) { r.Guards = slices.Repeat(r.Guards[:1], 21) }, "guards "},
		{"21 metrics", func(r *waveobj.EffortReport) { r.Metrics = slices.Repeat(r.Metrics, 21) }, "metrics "},
		{"21 chunks", func(r *waveobj.EffortReport) { r.Chunks = slices.Repeat(r.Chunks[:1], 21) }, "chunks "},
		{"21 notes", func(r *waveobj.EffortReport) { r.Left = slices.Repeat(r.Left, 21) }, "left "},
		{"7 refs", func(r *waveobj.EffortReport) { r.Done[0].Refs = slices.Repeat([]string{"#1"}, 7) }, "done[1] refs"},
		{"empty ref", func(r *waveobj.EffortReport) { r.Done[0].Refs = []string{""} }, "done[1] refs[1]"},
		{"chunk ref 0", func(r *waveobj.EffortReport) { r.Done[0].Refs = []string{"#0"} }, "done[1] refs[1]"},
		{"chunk ref past the total", func(r *waveobj.EffortReport) { r.Calls[0].Refs = []string{"#4"} }, "calls[1] refs[1]"},
		{"signed chunk ref", func(r *waveobj.EffortReport) { r.Calls[0].Refs = []string{"#+1"} }, "calls[1] refs[1]"},
		{"run ref with no id", func(r *waveobj.EffortReport) { r.Guards[0].Refs = []string{"run:"} }, "guards[1] refs[1]"},
		{"sha of 6", func(r *waveobj.EffortReport) { r.Metrics[0].Refs = []string{"abc123"} }, "metrics[1] refs[1]"},
		{"sha of 41", func(r *waveobj.EffortReport) { r.Chunks[0].Refs = []string{strings.Repeat("a", 41)} }, "chunks[1] refs[1]"},
		{"not hex", func(r *waveobj.EffortReport) { r.Left[0].Refs = []string{"abc1234", "report.md"} }, "left[1] refs[2]"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := fullReport()
			c.spoil(r)
			a := waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Landing: Landing_Main}
			_, err := Apply(&a, Action_Finish, finishFacts(r))
			if err == nil || !strings.HasPrefix(err.Error(), "EC-AUTO-REPORT: "+c.field) {
				t.Fatalf("err = %v, want EC-AUTO-REPORT naming %q", err, c.field)
			}
			if a.State != waveobj.EffortAuto_Auto || a.ReportData != nil {
				t.Fatalf("a refused finish left state %s data %+v", a.State, a.ReportData)
			}
		})
	}
	// everything the grammar and the limits allow passes
	atLimits := fullReport()
	atLimits.Done = slices.Repeat([]waveobj.EffortReportClause{{Text: long(200), Reading: long(200), Refs: slices.Repeat([]string{"#3"}, 6)}}, 20)
	atLimits.Metrics[0].Unit = long(8)
	for name, r := range map[string]*waveobj.EffortReport{"every field": fullReport(), "at the limits": atLimits} {
		if _, err := Apply(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, Action_Finish, finishFacts(r)); err != nil {
			t.Fatalf("%s was refused: %v", name, err)
		}
	}
}

func TestStartRefusesAnInitiativeAlreadyInTheMode(t *testing.T) {
	got, err := Start(nil, " the goal ", "", now)
	if err != nil {
		t.Fatal(err)
	}
	want := waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff, Goal: "the goal", Harness: "claude", StartedTs: now}
	if !reflect.DeepEqual(*got, want) {
		t.Fatalf("got %+v, want %+v", *got, want)
	}
	if _, err := Start(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_Review}, "", "pi", now); err == nil || !strings.Contains(err.Error(), "review") {
		t.Fatalf("err = %v, want a refusal naming review", err)
	}
}

// the doubling check-in, then keep going, then the next doubling, each recorded on the initiative
func TestNoteChunksRaisesTheCheckInAtEachDoubling(t *testing.T) {
	a := waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Baseline: 6}
	e := &waveobj.Effort{Autonomy: &a}
	noteChunks := func(total int) bool {
		e.Chunks = make([]waveobj.EffortChunk, total)
		return NoteChunks(e, now)
	}
	for total := 7; total <= 11; total++ {
		if noteChunks(total) || a.State != waveobj.EffortAuto_Auto {
			t.Fatalf("%d chunks raised the check-in", total)
		}
	}
	if !noteChunks(12) || a.State != waveobj.EffortAuto_CheckIn || a.CheckInTs != now {
		t.Fatalf("the 12th chunk left %+v", a)
	}
	if GateStart(&a) == nil {
		t.Fatal("a check-in allows starts")
	}
	if _, err := ApplyTo(e, Action_KeepGoing, Facts{Chunks: 12, Now: now}); err != nil {
		t.Fatal(err)
	}
	if err := GateStart(&a); err != nil {
		t.Fatalf("keep going still refuses starts: %v", err)
	}
	if noteChunks(23) {
		t.Fatal("the 23rd chunk raised the check-in")
	}
	if !noteChunks(24) || a.State != waveobj.EffortAuto_CheckIn {
		t.Fatalf("the 24th chunk left %+v", a)
	}
	want := []waveobj.EffortEvent{
		{Ts: now, Kind: "checkin-raised", Text: "6 12"},
		{Ts: now, Kind: "checkin-answered", Text: "keep going"},
		{Ts: now, Kind: "checkin-raised", Text: "12 24"},
	}
	if !reflect.DeepEqual(e.Events, want) {
		t.Fatalf("events %+v, want %+v", e.Events, want)
	}
	paused := &waveobj.Effort{Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, Baseline: 6}, Chunks: make([]waveobj.EffortChunk, 12)}
	if NoteChunks(paused, now) || len(paused.Events) != 0 {
		t.Fatal("a paused initiative raised the check-in")
	}
	closed := &waveobj.Effort{Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Baseline: 1},
		Chunks: []waveobj.EffortChunk{{Status: "done"}, {Status: "deferred"}}}
	if NoteChunks(closed, now) {
		t.Fatal("an initiative with nothing open raised the check-in")
	}
}

// the actions the timeline tells record one event each; a refused one records none
func TestApplyToRecordsTheActionsEvent(t *testing.T) {
	cases := []struct {
		action, from string
		want         []waveobj.EffortEvent
	}{
		{Action_Stop, waveobj.EffortAuto_Auto, []waveobj.EffortEvent{{Ts: now, Kind: "auto-stopped"}}},
		{Action_Stop, waveobj.EffortAuto_Paused, []waveobj.EffortEvent{{Ts: now, Kind: "auto-stopped"}}},
		{Action_Continue, waveobj.EffortAuto_Done, []waveobj.EffortEvent{{Ts: now, Kind: "auto-continued", Text: "the docs next"}}},
		{Action_Pause, waveobj.EffortAuto_Auto, []waveobj.EffortEvent{{Ts: now, Kind: "auto-paused"}}},
		{Action_Resume, waveobj.EffortAuto_Paused, []waveobj.EffortEvent{{Ts: now, Kind: "auto-resumed"}}},
		{Action_KeepGoing, waveobj.EffortAuto_CheckIn, []waveobj.EffortEvent{{Ts: now, Kind: "checkin-answered", Text: "keep going"}}},
		{Action_Stop, waveobj.EffortAuto_CheckIn, []waveobj.EffortEvent{{Ts: now, Kind: "checkin-answered", Text: "stop"}}},
		{Action_Finish, waveobj.EffortAuto_Auto, nil},
		{Action_Pause, waveobj.EffortAuto_Paused, nil},
		{Action_Resume, waveobj.EffortAuto_Auto, nil},
	}
	for _, c := range cases {
		t.Run(c.action+" from "+c.from, func(t *testing.T) {
			e := &waveobj.Effort{Autonomy: &waveobj.EffortAutonomy{State: c.from, PausedFrom: waveobj.EffortAuto_Auto}}
			_, err := ApplyTo(e, c.action, Facts{Now: now, Next: "the docs\nnext"})
			if refused := c.want == nil && c.action != Action_Finish; refused != (err != nil) {
				t.Fatalf("err = %v, want refused = %v", err, refused)
			}
			if !reflect.DeepEqual(e.Events, c.want) {
				t.Fatalf("events %+v, want %+v", e.Events, c.want)
			}
		})
	}
}

func TestGateStartAllowsOnlyAuto(t *testing.T) {
	if err := GateStart(nil); err != nil {
		t.Fatalf("an ordinary initiative is gated: %v", err)
	}
	for _, state := range allStates {
		err := GateStart(&waveobj.EffortAutonomy{State: state})
		if state == waveobj.EffortAuto_Auto {
			if err != nil {
				t.Fatalf("auto refused: %v", err)
			}
			continue
		}
		if err == nil || !strings.Contains(err.Error(), state) {
			t.Fatalf("%s: err = %v, want a refusal naming it", state, err)
		}
	}
}

func TestGateRunShapesEachMode(t *testing.T) {
	auto := &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}
	for _, c := range []struct {
		mode           string
		wantAutonomous bool
	}{
		{jarvis.RunMode_Orchestrator, true},
		{jarvis.RunMode_Quick, false},
		{"", false},
	} {
		data := wshrpc.CommandCreateRunData{Mode: c.mode}
		if err := GateRun("eff", auto, &data); err != nil {
			t.Fatalf("mode %q refused: %v", c.mode, err)
		}
		if got := data.Autonomous != nil && *data.Autonomous; got != c.wantAutonomous {
			t.Fatalf("mode %q: autonomous = %v, want %v", c.mode, got, c.wantAutonomous)
		}
		if data.EffortOID != "eff" {
			t.Fatalf("mode %q: effort = %q, want the initiative", c.mode, data.EffortOID)
		}
	}
}

func TestUnblockedLines(t *testing.T) {
	status := func(text string) waveobj.EffortNote { return waveobj.EffortNote{Text: text, Author: "you"} }
	parked := waveobj.EffortNote{Text: "marked blocked · amend the line, or drop the chunk?", Author: "agent"}
	long := strings.Repeat("é", 1001)
	cases := []struct {
		name, label, from, to string
		added                 []waveobj.EffortNote
		want                  []string
	}{
		{"no note", "a", "blocked", "pending", []waveobj.EffortNote{status("marked pending")}, []string{"initiative: chunk unblocked: a"}},
		{"a blank note", "a", "blocked", "pending", []waveobj.EffortNote{status("marked pending ·  \n ")}, []string{"initiative: chunk unblocked: a"}},
		{"an answer", "a", "blocked", "pending", []waveobj.EffortNote{status("marked pending · drop it")},
			[]string{`initiative: chunk unblocked: a (the user answered: "drop it")`}},
		{"an answer on several lines", "a", "blocked", "active", []waveobj.EffortNote{status("marked active · drop it,\n\nthen  go on")},
			[]string{`initiative: chunk unblocked: a (the user answered: "drop it, then go on")`}},
		{"an answer of 1001 characters", "a", "blocked", "pending", []waveobj.EffortNote{status("marked pending · " + long)},
			[]string{`initiative: chunk unblocked: a (the user answered: "` + strings.Repeat("é", 999) + `…")`}},
		{"an answer with a later note in its batch", "a", "blocked", "pending", []waveobj.EffortNote{status("marked pending · drop it"), status("owner set to soc")},
			[]string{`initiative: chunk unblocked: a (the user answered: "drop it")`}},
		// another agent's reason is not the user's word
		{"an agent's note", "a", "blocked", "active", []waveobj.EffortNote{{Text: "marked active · taking this", Author: "agent"}}, []string{"initiative: chunk unblocked: a"}},
		{"still blocked", "a", "blocked", "blocked", []waveobj.EffortNote{status("more detail")}, nil},
		{"was not blocked", "a", "active", "pending", []waveobj.EffortNote{status("marked pending · later")}, nil},
		{"now blocked", "a", "active", "blocked", []waveobj.EffortNote{status("marked blocked · which?")}, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			before := []waveobj.EffortChunk{{Label: "other", Status: "active"}, {Label: c.label, Status: c.from, Notes: []waveobj.EffortNote{parked}}}
			after := []waveobj.EffortChunk{{Label: "other", Status: "active"}, {Label: c.label, Status: c.to, Notes: append([]waveobj.EffortNote{parked}, c.added...)}}
			if got := Unblocked(before, after); !slices.Equal(got, c.want) {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}
}

// a check-in raised at 6 of a baseline of 3
func TestClearCheckIn(t *testing.T) {
	cases := []struct {
		name, state string
		statuses    []string
		want        bool
	}{
		{"under the threshold", waveobj.EffortAuto_CheckIn, []string{"done", "done", "done", "active", "pending"}, true},
		{"nothing open", waveobj.EffortAuto_CheckIn, []string{"done", "done", "skipped", "deferred", "done", "done"}, true},
		{"one pending", waveobj.EffortAuto_CheckIn, []string{"done", "done", "done", "done", "done", "pending"}, false},
		{"one parked", waveobj.EffortAuto_CheckIn, []string{"done", "done", "done", "done", "done", "blocked"}, false},
		{"not at a check-in", waveobj.EffortAuto_Paused, []string{"done"}, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e := &waveobj.Effort{Autonomy: &waveobj.EffortAutonomy{State: c.state, Baseline: 3, CheckInTs: 5}}
			for i, s := range c.statuses {
				e.Chunks = append(e.Chunks, waveobj.EffortChunk{Label: fmt.Sprint(i), Status: s})
			}
			line := ClearCheckIn(e, now)
			if !c.want {
				if line != "" || e.Autonomy.State != c.state || e.Autonomy.CheckInTs != 5 || len(e.Events) != 0 {
					t.Fatalf("owed %q leaving %+v with events %+v, want nothing changed", line, e.Autonomy, e.Events)
				}
				return
			}
			want := waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Baseline: 3}
			if line != "initiative: check-in: cleared" || !reflect.DeepEqual(*e.Autonomy, want) {
				t.Fatalf("owed %q leaving %+v, want %+v", line, e.Autonomy, want)
			}
			if events := []waveobj.EffortEvent{{Ts: now, Kind: "checkin-answered", Text: "cleared"}}; !reflect.DeepEqual(e.Events, events) {
				t.Fatalf("events %+v, want %+v", e.Events, events)
			}
			if again := ClearCheckIn(e, now); again != "" || len(e.Events) != 1 {
				t.Fatalf("cleared twice: %q", again)
			}
		})
	}
	if got := ClearCheckIn(&waveobj.Effort{}, now); got != "" {
		t.Fatalf("an ordinary initiative owed %q", got)
	}
}

func TestDueWakesFireOnceInAutoOnly(t *testing.T) {
	chunks := func() []waveobj.EffortChunk {
		return []waveobj.EffortChunk{
			{Label: "due", Status: "pending", WakeTs: now},
			{Label: "later", Status: "pending", WakeTs: now + 1},
			{Label: "finished", Status: "done", WakeTs: now - 1},
			{Label: "none", Status: "pending"},
		}
	}
	for _, state := range allStates {
		t.Run(state, func(t *testing.T) {
			cs := chunks()
			got := DueWakes(&waveobj.EffortAutonomy{State: state}, cs, now)
			if state != waveobj.EffortAuto_Auto {
				if got != nil || !reflect.DeepEqual(cs, chunks()) {
					t.Fatalf("a %s initiative fired %q and left %+v; its wakes must wait", state, got, cs)
				}
				return
			}
			if want := []string{"initiative: chunk due: due"}; !slices.Equal(got, want) {
				t.Fatalf("got %q, want %q", got, want)
			}
			if cs[0].WakeTs != 0 || cs[2].WakeTs != 0 || cs[1].WakeTs != now+1 {
				t.Fatalf("wakes after firing %+v: the due ones clear, the later one stays", cs)
			}
			if again := DueWakes(&waveobj.EffortAutonomy{State: state}, cs, now); again != nil {
				t.Fatalf("fired twice: %q", again)
			}
		})
	}
}

func TestDueRoomFiresInAutoOnlyAndNeverForTheConductorsOwnWait(t *testing.T) {
	for _, state := range allStates {
		for _, tc := range []struct{ fits, own bool }{{true, false}, {false, false}, {true, true}} {
			t.Run(fmt.Sprintf("%s fits=%v own=%v", state, tc.fits, tc.own), func(t *testing.T) {
				a := &waveobj.EffortAutonomy{State: state, GateWait: gateWait()}
				a.GateWait.Own = tc.own
				got := DueRoom(a, func(*waveobj.EffortGateWait) bool { return tc.fits })
				want := ""
				if state == waveobj.EffortAuto_Auto && tc.fits && !tc.own {
					want = "initiative: room to start: CPU is free"
				}
				if got != want || (a.GateWait == nil) != (want != "") {
					t.Fatalf("owed %q leaving %+v, want %q", got, a.GateWait, want)
				}
			})
		}
	}
	if got := DueRoom(&waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, func(*waveobj.EffortGateWait) bool { return true }); got != "" {
		t.Fatalf("owed %q with nothing waiting", got)
	}
}

func TestKickoffFileHasEverySection(t *testing.T) {
	got := KickoffFile("Ship it", Kickoff{Done: "the done line", NotDoing: "no rewrite", FailedIf: "it is slow", Landing: Landing_Branch})
	for _, want := range []string{"the done line", "no rewrite", "it is slow", Landing_Branch, "Ship it"} {
		if !strings.Contains(got, want) {
			t.Errorf("kickoff file lacks %q:\n%s", want, got)
		}
	}
}
