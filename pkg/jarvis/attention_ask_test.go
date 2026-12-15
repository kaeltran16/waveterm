// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jarvis

import (
	"maps"
	"os"
	"regexp"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

func askRowText(qs []baseds.AgentAskQuestion) string {
	in := AttentionInput{
		PendingAsks: map[string]agentask.PendingAsk{"block:a": {AskId: "1", Ts: 10, Questions: qs}},
	}
	for _, it := range BuildAttention(in) {
		if it.Kind == AttentionAsk {
			return it.Text
		}
	}
	return ""
}

func question(q string) []baseds.AgentAskQuestion {
	return []baseds.AgentAskQuestion{{Question: q}}
}

// the registry has carried the question all along; the row used to print a fixed literal, so a queue
// of three asks said the same thing three times.
func TestAskRowCarriesTheAgentsQuestion(t *testing.T) {
	got := askRowText(question("Drop the legacy column or keep a shim?"))
	if got != "Drop the legacy column or keep a shim?" {
		t.Fatalf("ask row does not carry the question: %q", got)
	}
}

func TestAskRowCollapsesAMultiLineQuestion(t *testing.T) {
	got := askRowText(question("Which branch?\n\n  - main\n  - release\t\t"))
	if got != "Which branch? - main - release" {
		t.Fatalf("question not collapsed to one line: %q", got)
	}
}

func TestAskRowTruncatesOnARuneBoundary(t *testing.T) {
	// every rune here is multi-byte, so a byte slice would cut one in half and emit invalid UTF-8.
	long := strings.Repeat("é", askQuestionMax+40)
	got := askRowText(question(long))
	if !strings.HasSuffix(got, "…") {
		t.Fatalf("long question was not truncated: %q", got)
	}
	if !utf8.ValidString(got) {
		t.Fatalf("truncation cut a multi-byte rune in half: %q", got)
	}
	if n := len([]rune(got)); n != askQuestionMax+1 {
		t.Fatalf("want %d runes plus the ellipsis, got %d", askQuestionMax, n)
	}
}

// a multi-question ask is one picker sequence; the row understates what answering costs if it shows
// only the first.
func TestAskRowSaysWhenThereIsMoreThanOneQuestion(t *testing.T) {
	got := askRowText([]baseds.AgentAskQuestion{
		{Question: "Runtime?"},
		{Question: "Tier?"},
		{Question: "Model?"},
	})
	if got != "Runtime? (+2 more)" {
		t.Fatalf("multi-question ask does not say so: %q", got)
	}
}

func reviewAsk(header, text string) []baseds.AgentAskQuestion {
	return []baseds.AgentAskQuestion{{Header: header, Question: text}}
}

// which asks read by the dialog's title is docreview.ts's parseDocReview, case for case
func TestDocReviewAskReadsByTheDialogsTitle(t *testing.T) {
	const review, approval = "The plan review failed twice. Proceed as the lead proposes?", "Approve this plan?"
	for _, c := range []struct {
		name, want string
		qs         []baseds.AgentAskQuestion
	}{
		{"plan review", review, reviewAsk("Plan review", "C:\\p\\plan.md\nI propose to go on.\n- t-1 has no test")},
		{"plan approval", approval, reviewAsk("Plan approval", "/p/plan.md\n- one table")},
		{"header case and padding", approval, reviewAsk(" plan APPROVAL ", "/p/plan.md")},
		{"a quoted path below a blank line", review, reviewAsk("Plan review", "\r\n  `/p/Plan.MD`  \r\n- x")},
		{"another header", "/p/plan.md - x", reviewAsk("Spec review", "/p/plan.md\n- x")},
		{"no document on the first line", "Proceed? /p/plan.md", reviewAsk("Plan review", "Proceed?\n/p/plan.md")},
		{"two questions", "/p/plan.md (+1 more)", append(reviewAsk("Plan review", "/p/plan.md"), question("And this?")...)},
	} {
		if got := askRowText(c.qs); got != c.want {
			t.Errorf("%s: text = %q, want %q", c.name, got, c.want)
		}
	}
}

// the title reaches an ask the Gatekeeper escalated too: its card holds the question as the agent wrote it
func TestAnEscalatedPlanApprovalReadsByTheDialogsTitle(t *testing.T) {
	const text = "/p/plan.md\n- one table"
	items := BuildAttention(AttentionInput{
		Channels:    []AttentionChannel{{OID: "c1", Messages: []*waveobj.ChannelMessage{escalationMsg("m1", "block:a", "tab:w", text, 900)}}},
		PendingAsks: map[string]agentask.PendingAsk{"block:a": {AskId: "1", Ts: 900, Questions: reviewAsk("Plan approval", text)}},
	})
	if len(items) != 1 || items[0].Kind != AttentionEscalation || items[0].Text != "Approve this plan?" {
		t.Fatalf("items = %+v, want the escalation by its title", items)
	}
}

func TestDocReviewTitlesMatchTheDialogs(t *testing.T) {
	src, err := os.ReadFile("../../frontend/app/view/agents/docreview.ts")
	if err != nil {
		t.Fatal(err)
	}
	dialog := map[string]string{}
	for _, m := range regexp.MustCompile(`header: "([^"]+)",\s*eyebrow: "[^"]+",\s*title: "([^"]+)"`).FindAllStringSubmatch(string(src), -1) {
		dialog[strings.ToLower(m[1])] = m[2]
	}
	if !maps.Equal(dialog, docReviewTitles) {
		t.Fatalf("DOC_REVIEW_COPY's titles by header = %v, docReviewTitles = %v", dialog, docReviewTitles)
	}
}

// a plan task's question goes to its lead first; it is the human's only once the lead forwards it or its
// deadline passes. Acceptance 4 listed a question the lead still held as waiting on the human.
func TestAQuestionTheLeadHoldsIsNotWaitingOnYou(t *testing.T) {
	in := AttentionInput{PendingAsks: map[string]agentask.PendingAsk{
		"block:held":      {AskId: "1", Ts: 10, Questions: question("held by the lead?"), Owner: agentask.AskOwner_Lead},
		"block:forwarded": {AskId: "2", Ts: 20, Questions: question("forwarded to you?"), Owner: agentask.AskOwner_User},
		"block:plain":     {AskId: "3", Ts: 30, Questions: question("a session's own question?")},
	}}
	var keys []string
	for _, it := range BuildAttention(in) {
		keys = append(keys, it.Key)
	}
	if strings.Join(keys, ",") != "ask:block:forwarded,ask:block:plain" {
		t.Fatalf("attention keys = %v, want the forwarded and the plain ask only", keys)
	}
}

func TestAskRowFallsBackWhenThereIsNoQuestionText(t *testing.T) {
	for name, qs := range map[string][]baseds.AgentAskQuestion{
		"no questions at all": nil,
		"empty question":      question(""),
		"whitespace only":     question("   \n\t "),
	} {
		if got := askRowText(qs); got != askFallbackText {
			t.Fatalf("%s: want the degraded reading %q, got %q", name, askFallbackText, got)
		}
	}
}

// the phone answers a question through its ask, which an escalation card's key does not name
func TestAskItemsNameTheirAsk(t *testing.T) {
	in := AttentionInput{
		Channels: []AttentionChannel{{OID: "ch-1", Name: "arc", Messages: []*waveobj.ChannelMessage{escalationMsg("m1", "block:escalated", "tab:w", "Which order?", 900)}}},
		PendingAsks: map[string]agentask.PendingAsk{
			"block:escalated": {AskId: "1", Ts: 10, Questions: question("Which order?")},
			"block:plain":     {AskId: "2", Ts: 20, Questions: question("Which host?")},
		},
	}
	got := map[string]string{}
	for _, it := range BuildAttention(in) {
		got[it.Kind] = it.AskORef
	}
	if got[AttentionEscalation] != "block:escalated" || got[AttentionAsk] != "block:plain" || len(got) != 2 {
		t.Fatalf("ask orefs by kind = %v", got)
	}
}
