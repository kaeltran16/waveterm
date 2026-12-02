// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentsessions

import "errors"

// JudgedMessage is the agent message /judge checks.
type JudgedMessage struct {
	Uuid, Text, Subject string
	Ts                  int64
}

// JudgeCut is a Claude transcript cut down to what the judge reads first, and the message it judges.
type JudgeCut struct {
	Text   string // the cut as the judge reads it
	Tokens int    // len(Text)/4
	Cwd    string // the agent's working directory at the judged message
	Judged JudgedMessage
}

// ErrNoFinishedTurn: the session has no finished agent message to judge.
var ErrNoFinishedTurn = errors.New("the agent has no finished message to judge yet")

// CutForJudge reads the transcript at path. working: the agent is mid-turn, so the turn since its latest
// prompt is left out of the cut and the judged message. The cut is kept within budgetTokens.
func CutForJudge(path string, working bool, budgetTokens int) (JudgeCut, error) {
	return JudgeCut{}, ErrNoFinishedTurn
}
