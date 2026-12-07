// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package effortauto

import (
	"errors"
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
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Landing: Landing_Branch, Baseline: 6, HandoffTs: now}, ""},
		{"pause the kickoff", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff}, Action_Pause, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Kickoff, PausedTs: now}, ""},
		{"pause auto", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, Action_Pause, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto, PausedTs: now}, ""},
		{"pause a usage wait", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Usage, UsageResetTs: 9}, Action_Pause, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Usage, PausedTs: now, UsageResetTs: 9}, ""},
		{"resume", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto, PausedTs: 5}, Action_Resume, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, "initiative: resumed"},
		{"keep going", waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn, Baseline: 6, CheckInTs: 5}, Action_KeepGoing, Facts{Chunks: 12, Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Baseline: 12}, "initiative: check-in: keep going"},
		{"stop", waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn, Baseline: 6, CheckInTs: 5}, Action_Stop, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, Baseline: 6, CheckInTs: 5}, "initiative: check-in: stop"},
		{"finish on the branch", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Landing: Landing_Branch}, Action_Finish, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Review, Landing: Landing_Branch}, ""},
		{"finish on main", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Landing: Landing_Main}, Action_Finish, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Landing: Landing_Main}, ""},
		{"finish after stop", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, Landing: Landing_Branch}, Action_Finish, Facts{Now: now},
			waveobj.EffortAutonomy{State: waveobj.EffortAuto_Review, Landing: Landing_Branch}, ""},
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
		Action_Pause:     {waveobj.EffortAuto_Kickoff, waveobj.EffortAuto_Auto, waveobj.EffortAuto_Usage},
		Action_Resume:    {waveobj.EffortAuto_Paused},
		Action_KeepGoing: {waveobj.EffortAuto_CheckIn},
		Action_Stop:      {waveobj.EffortAuto_CheckIn},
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
}

// the actions the timeline tells record one event each; a refused one records none
func TestApplyToRecordsTheActionsEvent(t *testing.T) {
	cases := []struct {
		action, from string
		want         []waveobj.EffortEvent
	}{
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
			_, err := ApplyTo(e, c.action, Facts{Now: now})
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

func TestGateTreeKeepsAQuickRunAlone(t *testing.T) {
	quickRun := &waveobj.Run{ID: "q1", Mode: jarvis.RunMode_Quick}
	engineRun := &waveobj.Run{ID: "o1", Mode: jarvis.RunMode_Orchestrator}
	for _, c := range []struct {
		name    string
		quick   bool
		live    []*waveobj.Run
		refused string // the live run the refusal names; "" starts
	}{
		{"quick with nothing live", true, nil, ""},
		{"quick beside an orchestrator run", true, []*waveobj.Run{engineRun}, "o1"},
		{"orchestrator beside a quick run", false, []*waveobj.Run{engineRun, quickRun}, "q1"},
		{"orchestrator beside orchestrator runs", false, []*waveobj.Run{engineRun}, ""},
	} {
		err := GateTree(c.quick, c.live)
		if c.refused == "" {
			if err != nil {
				t.Fatalf("%s: refused: %v", c.name, err)
			}
			continue
		}
		if err == nil || !strings.Contains(err.Error(), "EC-TREE-BUSY") || !strings.Contains(err.Error(), c.refused) {
			t.Fatalf("%s: err = %v, want EC-TREE-BUSY naming %s", c.name, err, c.refused)
		}
	}
}

func TestUnblockedLines(t *testing.T) {
	before := []waveobj.EffortChunk{{Label: "a", Status: "blocked"}, {Label: "b", Status: "blocked"}, {Label: "c", Status: "active"}}
	after := []waveobj.EffortChunk{{Label: "a", Status: "active"}, {Label: "b", Status: "blocked"}, {Label: "c", Status: "blocked"}}
	got := Unblocked(before, after)
	if want := []string{"initiative: chunk unblocked: a"}; !slices.Equal(got, want) {
		t.Fatalf("got %q, want %q", got, want)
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

func TestKickoffFileHasEverySection(t *testing.T) {
	got := KickoffFile("Ship it", Kickoff{Done: "the done line", NotDoing: "no rewrite", FailedIf: "it is slow", Landing: Landing_Branch})
	for _, want := range []string{"the done line", "no rewrite", "it is slow", Landing_Branch, "Ship it"} {
		if !strings.Contains(got, want) {
			t.Errorf("kickoff file lacks %q:\n%s", want, got)
		}
	}
}
