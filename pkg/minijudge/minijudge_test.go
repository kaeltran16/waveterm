// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package minijudge

import (
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

const testPick = "Index the lookup table on tenant id; the slow path is the full scan in ingest/lookup.go."

const goodReport = `{"stance":"partly","headline":"Agrees with one doubt","why":"The fix is right but one claim is unchecked.",
"pick":{"text":"a reworded pick","direction":"same"},
"claims":[
 {"status":"held","claim":"the scan is the hot path","evidence":"profile shows 80% in scan"},
 {"status":"unverified","claim":"tenants never exceed 10k rows","evidence":"no data on it"},
 {"status":"wrong","claim":"the cache is cold on start","evidence":"cache.go warms it"},
 {"status":"held","claim":"the index fits in memory","evidence":"2 MB"}
],
"alternative":{"name":"Partition by tenant","argument":"it bounds every scan, not only this one"}}`

func TestParseVerdictTakesThePickFromThePickFileAndSortsClaims(t *testing.T) {
	v, err := ParseVerdict(goodReport, "\n"+testPick+"\n")
	if err != nil {
		t.Fatalf("ParseVerdict: %v", err)
	}
	if v.Pick.Text != testPick || v.Pick.Direction != wshrpc.JudgeDirection_Same {
		t.Fatalf("pick = %+v, want the pick file's text with the report's direction", v.Pick)
	}
	var order []string
	for _, c := range v.Claims {
		order = append(order, c.Status+":"+c.Claim)
	}
	want := []string{
		"wrong:the cache is cold on start",
		"unverified:tenants never exceed 10k rows",
		"held:the scan is the hot path",
		"held:the index fits in memory",
	}
	if strings.Join(order, "|") != strings.Join(want, "|") {
		t.Fatalf("claims = %v, want %v", order, want)
	}
	if v.Stance != wshrpc.JudgeStance_Partly || v.Headline != "Agrees with one doubt" || v.Alternative.Name != "Partition by tenant" {
		t.Fatalf("verdict = %+v", v)
	}
}

func TestParseVerdictRefusesAnUnusableReport(t *testing.T) {
	swap := func(old, new string) string {
		if !strings.Contains(goodReport, old) {
			t.Fatalf("the good report has no %q", old)
		}
		return strings.Replace(goodReport, old, new, 1)
	}
	for _, tc := range []struct{ name, report string }{
		{"prose before the object", "Here is my verdict:\n" + goodReport},
		{"a code fence", "```json\n" + goodReport + "\n```"},
		{"two objects", goodReport + "\n" + goodReport},
		{"a stance outside its enum", swap(`"stance":"partly"`, `"stance":"mostly"`)},
		{"a direction outside its enum", swap(`"direction":"same"`, `"direction":"opposite"`)},
		{"a claim status outside its enum", swap(`"status":"wrong"`, `"status":"false"`)},
		{"an empty headline", swap(`"headline":"Agrees with one doubt"`, `"headline":" "`)},
		{"an empty why", swap(`"why":"The fix is right but one claim is unchecked."`, `"why":""`)},
		{"an empty claim", swap(`"claim":"the scan is the hot path"`, `"claim":""`)},
		{"an empty argument", swap(`"argument":"it bounds every scan, not only this one"`, `"argument":""`)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if v, err := ParseVerdict(tc.report, testPick); err == nil {
				t.Fatalf("ParseVerdict took it: %+v", v)
			}
		})
	}
}

func TestStep(t *testing.T) {
	working := &waveobj.Run{Status: jarvis.RunStatus_Executing}
	done := func(report string) *waveobj.Run { return &waveobj.Run{Status: jarvis.RunStatus_Done, Report: report} }
	picking := &wshrpc.JudgeRecord{State: wshrpc.JudgeState_Picking}
	checking := &wshrpc.JudgeRecord{State: wshrpc.JudgeState_Checking}
	const lostWhy = "it ended its turn without a verdict"

	for _, tc := range []struct {
		name       string
		rec        *wshrpc.JudgeRecord
		pick       string
		run        *waveobj.Run
		lost       string
		want       ActionKind
		wantReason string // a part of the failure's reason
		askedLost  bool   // whether the step may ask the session's liveness
	}{
		{"picking, pick written, idle at its prompt", picking, testPick, working, lostWhy, SendCheck, "", false},
		{"picking, pick written, run unreadable", picking, testPick, nil, lostWhy, SendCheck, "", false},
		{"picking, no pick yet", picking, "", working, "", Wait, "", true},
		{"picking, a blank pick is not yet written", picking, "  \n", working, "", Wait, "", true},
		{"picking, lost", picking, "", working, lostWhy, Fail, lostWhy, true},
		{"picking, ended its session with no pick", picking, "", done("{}"), "", Fail, EndedWithoutPickReason, false},
		{"checking, still working", checking, testPick, working, "", Wait, "", true},
		{"checking, lost", checking, testPick, working, lostWhy, Fail, lostWhy, true},
		{"checking, ended with no report", checking, testPick, done(" "), "", Fail, EndedWithoutVerdictReason, false},
		{"checking, an unusable report", checking, testPick, done("not json"), "", Fail, UnusableHead, false},
		{"checking, a usable report", checking, testPick, done(goodReport), "", Land, "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			asked := false
			got := Step(tc.rec, tc.pick, tc.run, func() string { asked = true; return tc.lost })
			if got.Kind != tc.want {
				t.Fatalf("Step = %+v, want kind %d", got, tc.want)
			}
			if asked && !tc.askedLost {
				t.Fatal("the step asked whether the session is lost, where it must not")
			}
			if tc.wantReason != "" && !strings.Contains(got.Reason, tc.wantReason) {
				t.Fatalf("reason = %q, want one containing %q", got.Reason, tc.wantReason)
			}
			if got.Kind == Land && (got.Verdict == nil || got.Verdict.Pick.Text != testPick) {
				t.Fatalf("landed verdict = %+v, want one carrying the pick file's text", got.Verdict)
			}
		})
	}
}

func TestPickPromptInsertsItsInputs(t *testing.T) {
	p := PickPrompt(`C:\data\judges\s\a.cut.md`, "look at the bench numbers", `C:\data\judges\s\a.pick.md`)
	for _, want := range []string{`C:\data\judges\s\a.cut.md`, "look at the bench numbers", `C:\data\judges\s\a.pick.md`} {
		if !strings.Contains(p, want) {
			t.Errorf("the pick prompt lacks %q", want)
		}
	}
	// phase one ends with the turn, not the session: the proposal still has to come
	if strings.Contains(p, completeCommand) {
		t.Error("the pick prompt ends the session")
	}
}

func TestCheckPromptInsertsItsInputs(t *testing.T) {
	in := CheckInput{
		Proposal:   "PROPOSAL: three targeted fixes",
		PickPath:   `C:\data\judges\s\b.pick.md`,
		ReportPath: `C:\data\judges\s\b.verdict.json`,
	}
	first := CheckPrompt(in)
	for _, want := range []string{in.Proposal, in.PickPath, completeCommand + " " + in.ReportPath} {
		if !strings.Contains(first, want) {
			t.Errorf("the check prompt lacks %q", want)
		}
	}

	earlier, err := ParseVerdict(goodReport, testPick)
	if err != nil {
		t.Fatal(err)
	}
	earlier.Headline = "Disagrees on the cache" // the template's own headline examples must not pass for it
	in.Earlier, in.AgainLine = earlier, "it was 5 of 15, not 15 of 15"
	again := CheckPrompt(in)
	for _, want := range []string{earlier.Headline, earlier.Why, earlier.Claims[0].Claim, earlier.Alternative.Name, in.AgainLine} {
		if strings.Contains(first, want) {
			t.Errorf("the first check prompt already holds %q", want)
		}
		if !strings.Contains(again, want) {
			t.Errorf("the again check prompt lacks %q", want)
		}
	}
}

func TestAgentMessageCarriesTheVerdict(t *testing.T) {
	v, err := ParseVerdict(goodReport, testPick)
	if err != nil {
		t.Fatal(err)
	}
	rec := &wshrpc.JudgeRecord{Subject: "three targeted fixes", JudgedTs: 1, Verdict: v}
	msg := AgentMessage(rec)
	want := []string{rec.Subject, v.Headline, v.Why, testPick, v.Alternative.Name, v.Alternative.Argument}
	for _, c := range v.Claims {
		want = append(want, c.Claim, c.Evidence)
	}
	for _, w := range want {
		if !strings.Contains(msg, w) {
			t.Errorf("the agent's message lacks %q", w)
		}
	}
}
