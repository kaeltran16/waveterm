// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package brainstormcheck

import (
	"encoding/json"
	"fmt"
	"strings"
)

// LineApproved is the line that tells a brainstorm's agent its design is approved.
const LineApproved = "brainstorm: approved"

// approveDoc is what ApproveBlocker reads from brainstorm.json. A null field reads as absent, as the pane reads it.
type approveDoc struct {
	Question *struct {
		N    int    `json:"n"`
		Part string `json:"part"`
	} `json:"question"`
	Working *string `json:"working"`
	Run     *string `json:"run"`
	Kickoff *struct {
		Landing *string `json:"landing"`
	} `json:"kickoff"`
	Check *struct {
		Yours []struct {
			A *string `json:"a"`
		} `json:"yours"`
	} `json:"check"`
	Parts []struct {
		ID    string  `json:"id"`
		State string  `json:"state"`
		Kind  string  `json:"kind"`
		Was   *string `json:"was"`
	} `json:"parts"`
}

// ApproveBlocker says what keeps a brainstorm's design from approval, naming the parts and the lines that settle
// them; "" when it may be approved. The rule is the pane's approveBlocker (frontend/app/view/agents/brainstormmodel.ts),
// which keeps its Approve off for the same reasons: an agent typing the line must meet the bar a person's press does.
func ApproveBlocker(raw []byte) (string, error) {
	var f approveDoc
	if err := json.Unmarshal(raw, &f); err != nil {
		return "", fmt.Errorf("brainstorm.json is not valid JSON: %w", err)
	}
	if f.Run != nil {
		return "", nil
	}
	if f.Working != nil {
		return "the agent is still writing; send it once its turn ends", nil
	}
	if f.Kickoff != nil && f.Kickoff.Landing == nil {
		return "the landing question is unanswered", nil
	}
	var items []string
	if f.Question != nil {
		items = append(items, fmt.Sprintf("question %d is open: answer it", f.Question.N))
	}
	unanswered := 0
	if f.Check != nil {
		for _, y := range f.Check.Yours {
			if y.A == nil {
				unanswered++
			}
		}
	}
	if unanswered > 0 {
		items = append(items, fmt.Sprintf("%d builder question(s) unanswered: send `brainstorm: builder answer: <text>` or `brainstorm: builder decide` for each", unanswered))
	}
	var changed, guesses, open []string
	for _, p := range f.Parts {
		switch {
		case p.Kind == "note":
		case p.State == "guess" && p.Was != nil:
			changed = append(changed, p.ID)
		case p.State == "guess":
			guesses = append(guesses, p.ID)
		case (p.State == "asked" || p.State == "open") && (f.Question == nil || p.ID != f.Question.Part):
			open = append(open, p.ID)
		}
	}
	if len(changed) > 0 {
		items = append(items, fmt.Sprintf("parts %s changed after they were confirmed: send `brainstorm: keep every change`, or `brainstorm: settle keep <ids>; restore <ids>`", strings.Join(changed, ", ")))
	}
	if len(guesses) > 0 {
		items = append(items, fmt.Sprintf("parts %s are guesses: send `brainstorm: confirm every guess`", strings.Join(guesses, ", ")))
	}
	if len(open) > 0 {
		items = append(items, fmt.Sprintf("parts %s are still open", strings.Join(open, ", ")))
	}
	return strings.Join(items, "; "), nil
}
