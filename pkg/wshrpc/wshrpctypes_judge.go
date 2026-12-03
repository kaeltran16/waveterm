// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshrpc

import "context"

// JudgeCommands is /judge: a quick check of an agent's reasoning. A fresh opus session reads the
// transcript cut, forms its own pick, then checks the agent's proposal against it (pkg/minijudge).
// JudgeRecord is also the stored shape of a judge (one JSON file per judge, keyed by Claude session).
type JudgeCommands interface {
	// starts /judge or /judge again and returns at once; the error is the line the session shows
	JudgeStartCommand(ctx context.Context, data CommandJudgeStartData) (*JudgeRecord, error)
	// the block's session's judges, oldest first
	JudgeListCommand(ctx context.Context, data CommandJudgeListData) ([]*JudgeRecord, error)
	// types the verdict into the agent's session and stamps sentts
	JudgeSendCommand(ctx context.Context, data CommandJudgeSendData) error
}

type CommandJudgeStartData struct {
	BlockId string `json:"blockid"`
	Line    string `json:"line,omitempty"`
	Again   bool   `json:"again,omitempty"`
	Earlier string `json:"earlier,omitempty"` // with Again: the verdict re-judged; empty is the newest
}

type CommandJudgeListData struct {
	BlockId string `json:"blockid"`
}

type CommandJudgeSendData struct {
	BlockId string `json:"blockid"`
	Id      string `json:"id"`
	Text    string `json:"text,omitempty"` // the person's composed message, sent first with the verdict after it
}

const (
	JudgeState_Picking  = "picking"
	JudgeState_Checking = "checking"
	JudgeState_Done     = "done"
	JudgeState_Failed   = "failed"
)

const (
	JudgeStance_Agrees    = "agrees"
	JudgeStance_Partly    = "partly"
	JudgeStance_Disagrees = "disagrees"
)

const (
	JudgeClaim_Wrong      = "wrong"
	JudgeClaim_Unverified = "unverified"
	JudgeClaim_Held       = "held"
)

const (
	JudgeDirection_Same      = "same"
	JudgeDirection_Different = "different"
)

type JudgeRecord struct {
	Id         string        `json:"id"`
	Session    string        `json:"session"`
	BlockId    string        `json:"blockid"`
	AskedTs    int64         `json:"askedts"` // when /judge ran: where its card sits in the transcript
	Line       string        `json:"line,omitempty"`
	Earlier    string        `json:"earlier,omitempty"`
	AgainLine  string        `json:"againline,omitempty"`
	JudgedTs   int64         `json:"judgedts"` // transcript time of the judged message
	JudgedUuid string        `json:"judgeduuid"`
	JudgedText string        `json:"judgedtext"`
	Subject    string        `json:"subject"`
	CutTokens  int           `json:"cuttokens"`
	State      string        `json:"state"` // picking | checking | done | failed
	StartedTs  int64         `json:"startedts"`
	PickTs     int64         `json:"pickts,omitempty"`
	EndTs      int64         `json:"endts,omitempty"`
	Model      string        `json:"model"`
	RunId      string        `json:"runid,omitempty"`
	ChannelId  string        `json:"channelid,omitempty"`
	Reason     string        `json:"reason,omitempty"`
	Verdict    *JudgeVerdict `json:"verdict,omitempty"`
	SentTs     int64         `json:"sentts,omitempty"`
}

type JudgeVerdict struct {
	Stance      string           `json:"stance"`   // agrees | partly | disagrees
	Headline    string           `json:"headline"` // the chip's words
	Why         string           `json:"why"`
	Pick        JudgePick        `json:"pick"`
	Edits       []JudgeEdit      `json:"edits,omitempty"` // the proposal's steps in its own order, then the judge's additions
	Claims      []JudgeClaim     `json:"claims"`          // claims under the whole proposal: wrong, then unverified, then held
	Alternative JudgeAlternative `json:"alternative"`
}

const (
	JudgeEdit_Keep   = "keep"
	JudgeEdit_Change = "change"
	JudgeEdit_Drop   = "drop"
	JudgeEdit_Add    = "add"
)

// JudgeEdit is one step of the proposal as the judge would have it. A claim here may have empty
// Claim text: the step itself is the claim and only its evidence shows.
type JudgeEdit struct {
	Kind   string       `json:"kind"` // keep | change | drop | add
	Text   string       `json:"text"`
	Note   string       `json:"note,omitempty"`
	Claims []JudgeClaim `json:"claims,omitempty"`
}

type JudgePick struct {
	Text      string `json:"text"`
	Direction string `json:"direction"` // same | different
}

type JudgeClaim struct {
	Status   string `json:"status"` // wrong | unverified | held
	Claim    string `json:"claim"`
	Evidence string `json:"evidence"`
}

type JudgeAlternative struct {
	Name     string `json:"name"`
	Argument string `json:"argument"`
}
