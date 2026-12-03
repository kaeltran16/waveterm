// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package minijudge is /judge: a fresh Opus session that reads an agent's session cut down to the user's turns and
// the tool output, writes its own pick, and only then is given the agent's proposal to check. This package is the
// pure part (prompts, the record store, the verdict check, a watcher tick, the verdict as the agent's message);
// pkg/wshrpc/wshserver/wshserver_judge.go wires it to the session's lifecycle.
package minijudge

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

const (
	// BudgetTokens bounds the cut, leaving the judge room to read the repo.
	BudgetTokens = 100000

	// Model is the judge's model, whatever the agent runs on.
	Model = "opus"

	EndedWithoutPickReason    = "The judge ended without its pick."
	EndedWithoutVerdictReason = "The judge ended without its verdict."
	// LostHead heads JudgingSessionLost's verdict, a lowercase clause such as "it gave no verdict within 20m0s".
	LostHead     = "The judge was lost: "
	UnusableHead = "The judge's verdict is not usable: "

	completeCommand = "wsh jarvis complete --report"
	clockLayout     = "15:04"
)

//go:embed pick-prompt.md
var pickTemplate string

//go:embed check-prompt.md
var checkTemplate string

// Active reports a judge still reading: one at a time per session.
func Active(state string) bool {
	return state == wshrpc.JudgeState_Picking || state == wshrpc.JudgeState_Checking
}

type ActionKind int

const (
	Wait ActionKind = iota
	SendCheck
	Land
	Fail
)

// Action is what one watcher tick does: Reason is set for Fail, Verdict for Land.
type Action struct {
	Kind    ActionKind
	Reason  string
	Verdict *wshrpc.JudgeVerdict
}

// Step decides a tick of an active judge. pick is the pick file's content, "" while none landed; run is the judge's
// run, nil when unreadable. lost is JudgingSessionLost's verdict, asked only when the tick turns on it: a judge that
// wrote its pick and ended its turn is idle at its prompt by design, and a finished run is judged on its report.
func Step(rec *wshrpc.JudgeRecord, pick string, run *waveobj.Run, lost func() string) Action {
	finished := run != nil && run.Status == jarvis.RunStatus_Done
	if rec.State == wshrpc.JudgeState_Picking {
		switch {
		case strings.TrimSpace(pick) != "":
			return Action{Kind: SendCheck}
		case finished:
			return Action{Kind: Fail, Reason: EndedWithoutPickReason}
		}
		return lostOrWait(lost)
	}
	if !finished {
		return lostOrWait(lost)
	}
	if strings.TrimSpace(run.Report) == "" {
		return Action{Kind: Fail, Reason: EndedWithoutVerdictReason}
	}
	v, err := ParseVerdict(run.Report, pick)
	if err != nil {
		return Action{Kind: Fail, Reason: sentence(UnusableHead + err.Error())}
	}
	return Action{Kind: Land, Verdict: v}
}

func lostOrWait(lost func() string) Action {
	if reason := lost(); reason != "" {
		return Action{Kind: Fail, Reason: sentence(LostHead + reason)}
	}
	return Action{Kind: Wait}
}

// sentence ends reason with a period: the tab and card print a failure as a sentence.
func sentence(reason string) string {
	reason = strings.TrimSpace(reason)
	if reason == "" || strings.HasSuffix(reason, ".") {
		return reason
	}
	return reason + "."
}

var claimOrder = []string{wshrpc.JudgeClaim_Wrong, wshrpc.JudgeClaim_Unverified, wshrpc.JudgeClaim_Held}

var editKinds = []string{wshrpc.JudgeEdit_Keep, wshrpc.JudgeEdit_Change, wshrpc.JudgeEdit_Drop, wshrpc.JudgeEdit_Add}

// ParseVerdict checks the judge's report and returns its verdict, the claims in each edit and under the whole
// proposal sorted wrong first, then unverified, then held.
// The report is the JSON object alone: prose or a code fence around it fails. The pick's text is pick, the file the
// judge wrote before it saw the proposal, never the report's, so it cannot reword its pick after.
func ParseVerdict(report, pick string) (*wshrpc.JudgeVerdict, error) {
	var v wshrpc.JudgeVerdict
	if err := json.Unmarshal([]byte(strings.TrimSpace(report)), &v); err != nil {
		return nil, fmt.Errorf("it is not the one JSON object the prompt asks for (%v)", err)
	}
	if err := checkVerdict(&v); err != nil {
		return nil, err
	}
	v.Pick.Text = strings.TrimSpace(pick)
	if v.Claims == nil {
		v.Claims = []wshrpc.JudgeClaim{}
	}
	sortClaims(v.Claims)
	for _, e := range v.Edits {
		sortClaims(e.Claims)
	}
	return &v, nil
}

func checkVerdict(v *wshrpc.JudgeVerdict) error {
	stances := []string{wshrpc.JudgeStance_Agrees, wshrpc.JudgeStance_Partly, wshrpc.JudgeStance_Disagrees}
	directions := []string{wshrpc.JudgeDirection_Same, wshrpc.JudgeDirection_Different}
	var errs []error
	if !slices.Contains(stances, v.Stance) {
		errs = append(errs, fmt.Errorf("stance %q is not one of %s", v.Stance, strings.Join(stances, ", ")))
	}
	if !slices.Contains(directions, v.Pick.Direction) {
		errs = append(errs, fmt.Errorf("pick direction %q is not one of %s", v.Pick.Direction, strings.Join(directions, ", ")))
	}
	for field, val := range map[string]string{"headline": v.Headline, "why": v.Why, "alternative argument": v.Alternative.Argument} {
		if strings.TrimSpace(val) == "" {
			errs = append(errs, fmt.Errorf("its %s is empty", field))
		}
	}
	if len(v.Edits) == 0 {
		errs = append(errs, errors.New("it has no edits"))
	}
	for i, e := range v.Edits {
		label := fmt.Sprintf("edit %d", i+1)
		if !slices.Contains(editKinds, e.Kind) {
			errs = append(errs, fmt.Errorf("%s's kind %q is not one of %s", label, e.Kind, strings.Join(editKinds, ", ")))
		}
		if strings.TrimSpace(e.Text) == "" {
			errs = append(errs, fmt.Errorf("%s is empty", label))
		}
		for j, c := range e.Claims {
			// the step itself may be the claim, so its text may be empty here
			errs = append(errs, checkClaim(fmt.Sprintf("%s's claim %d", label, j+1), c, false)...)
		}
	}
	for i, c := range v.Claims {
		errs = append(errs, checkClaim(fmt.Sprintf("claim %d", i+1), c, true)...)
	}
	if len(errs) == 0 {
		return nil
	}
	return errors.New(errorsText(errs))
}

func checkClaim(label string, c wshrpc.JudgeClaim, needText bool) []error {
	var errs []error
	if !slices.Contains(claimOrder, c.Status) {
		errs = append(errs, fmt.Errorf("%s's status %q is not one of %s", label, c.Status, strings.Join(claimOrder, ", ")))
	}
	if needText && strings.TrimSpace(c.Claim) == "" {
		errs = append(errs, fmt.Errorf("%s is empty", label))
	}
	return errs
}

func sortClaims(claims []wshrpc.JudgeClaim) {
	slices.SortStableFunc(claims, func(a, b wshrpc.JudgeClaim) int {
		return slices.Index(claimOrder, a.Status) - slices.Index(claimOrder, b.Status)
	})
}

func errorsText(errs []error) string {
	parts := make([]string, len(errs))
	for i, e := range errs {
		parts[i] = e.Error()
	}
	slices.Sort(parts) // the map's order is random; the reason reads the same each time
	return strings.Join(parts, "; ")
}

// PickPrompt is phase one: the cut, the user's line, and where to write the pick before ending the turn.
func PickPrompt(cutPath, line, pickPath string) string {
	lineSection := ""
	if line = strings.TrimSpace(line); line != "" {
		lineSection = "\nWhen the user asked for this judge, they added:\n\n<user-line>\n" + line + "\n</user-line>\n"
	}
	return strings.NewReplacer("[CUT_PATH]", cutPath, "[LINE_SECTION]", lineSection, "[PICK_PATH]", pickPath).Replace(pickTemplate)
}

// CheckInput is phase two's input. Earlier and AgainLine are set on Judge again: the verdict pushed back on and the
// user's line, verbatim.
type CheckInput struct {
	Proposal, PickPath, ReportPath string
	Earlier                        *wshrpc.JudgeVerdict
	AgainLine                      string
}

// CheckPrompt is phase two: the proposal, on Judge again the earlier verdict and the user's line with the rerun
// rule, and the verdict's shape, ending with the complete command.
func CheckPrompt(in CheckInput) string {
	return strings.NewReplacer(
		"[PICK_PATH]", in.PickPath,
		"[PROPOSAL]", strings.TrimSpace(in.Proposal),
		"[RERUN_SECTION]", rerunSection(in.Earlier, in.AgainLine),
		"[REPORT_PATH]", in.ReportPath,
		"[COMPLETE_LINE]", completeCommand+" "+in.ReportPath,
	).Replace(checkTemplate)
}

func rerunSection(earlier *wshrpc.JudgeVerdict, line string) string {
	line = strings.TrimSpace(line)
	if earlier == nil && line == "" {
		return ""
	}
	var b strings.Builder
	b.WriteString("\nThis proposal was judged before, and the user asked for another look.\n")
	if earlier != nil {
		b.WriteString("\nThe earlier verdict:\n\n<earlier-verdict>\n")
		b.WriteString(verdictText(earlier))
		b.WriteString("</earlier-verdict>\n")
	}
	if line != "" {
		b.WriteString("\nThe user said, verbatim:\n\n<user-line>\n" + line + "\n</user-line>\n")
	}
	b.WriteString("\nA bare request for another look is no reason to change the verdict. Change it only for a fact you " +
		"find or a reason the user gives, and say which in `why`.\n")
	return b.String()
}

// AgentMessage is the verdict as the agent reads it when the user sends it: plain text, doubts first.
func AgentMessage(rec *wshrpc.JudgeRecord) string {
	var b strings.Builder
	fmt.Fprintf(&b, "A judge checked your proposal at %s (%s), on my request.\n\n",
		time.UnixMilli(rec.JudgedTs).Format(clockLayout), rec.Subject)
	if rec.Verdict != nil {
		b.WriteString(verdictText(rec.Verdict))
	}
	return strings.TrimRight(b.String(), "\n")
}

// claimLine is one claim as a list line; an empty claim (the step itself) shows only its evidence.
func claimLine(c wshrpc.JudgeClaim) string {
	if strings.TrimSpace(c.Claim) == "" {
		return fmt.Sprintf("- %s: %s\n", c.Status, c.Evidence)
	}
	return fmt.Sprintf("- %s: %s (%s)\n", c.Status, c.Claim, c.Evidence)
}

// verdictText is a verdict in plain text, as the agent and a later judge read it.
func verdictText(v *wshrpc.JudgeVerdict) string {
	var b strings.Builder
	fmt.Fprintf(&b, "%s: %s\n\n", v.Headline, v.Why)
	fmt.Fprintf(&b, "Its own pick (%s direction): %s\n\n", v.Pick.Direction, v.Pick.Text)
	if len(v.Edits) > 0 {
		b.WriteString("Its edits to your proposal, in your order, then what it adds:\n")
		for _, e := range v.Edits {
			fmt.Fprintf(&b, "- %s: %s", e.Kind, e.Text)
			if e.Note != "" {
				fmt.Fprintf(&b, " (%s)", e.Note)
			}
			b.WriteString("\n")
			for _, c := range e.Claims {
				b.WriteString("  ")
				b.WriteString(claimLine(c))
			}
		}
		b.WriteString("\n")
	}
	if len(v.Claims) > 0 {
		b.WriteString("Claims under the whole proposal:\n")
		for _, c := range v.Claims {
			b.WriteString(claimLine(c))
		}
		b.WriteString("\n")
	}
	fmt.Fprintf(&b, "Strongest rejected alternative, %s: %s\n", v.Alternative.Name, v.Alternative.Argument)
	return b.String()
}
