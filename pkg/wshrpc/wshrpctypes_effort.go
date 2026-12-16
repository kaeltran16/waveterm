// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshrpc

import (
	"context"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

// EffortCommands is the tracker surface: one atomic create, one atomic op-union mutate, plus
// lightweight list/get for the CLI (independent of the heavy WorkState ledger query).
type EffortCommands interface {
	EffortCreateCommand(ctx context.Context, data CommandEffortCreateData) (*CommandEffortCreateRtnData, error)
	EffortMutateCommand(ctx context.Context, data CommandEffortMutateData) (*CommandEffortMutateRtnData, error)
	EffortListCommand(ctx context.Context, data CommandEffortListData) (*CommandEffortListRtnData, error)
	EffortGetCommand(ctx context.Context, data CommandEffortGetData) (*CommandEffortGetRtnData, error)
	EffortDeleteCommand(ctx context.Context, data CommandEffortDeleteData) error
	EffortAutoCommand(ctx context.Context, data CommandEffortAutoData) (*CommandEffortMutateRtnData, error)
	EffortMergeCommand(ctx context.Context, data CommandEffortMergeData) (*waveobj.RunLand, error)
	EffortRegroundCommand(ctx context.Context, data CommandEffortRegroundData) (*CommandEffortRegroundRtnData, error)
	EffortChangeMapCommand(ctx context.Context, data CommandEffortChangeMapData) (*EffortChangeMap, error)
	ConductorCloseCheckCommand(ctx context.Context, data CommandConductorCloseCheckData) (*CommandConductorCloseCheckRtnData, error)
}

// CommandConductorCloseCheckData asks what closing a tab would do to the initiative it conducts.
type CommandConductorCloseCheckData struct {
	TabId string `json:"tabid"`
}

// CommandConductorCloseCheckRtnData: Outcome is "runs-on" (an event opens a conductor again), "pauses", "stays"
// (paused, at a check-in, in review or done: the close changes no state) or "none" (the tab is no initiative's
// current conductor). State is the initiative's state.
type CommandConductorCloseCheckRtnData struct {
	Outcome string `json:"outcome"`
	State   string `json:"state"`
}

type CommandEffortCreateData struct {
	Title     string                   `json:"title"`
	Project   string                   `json:"project,omitempty"`
	Ticket    string                   `json:"ticket,omitempty"`
	ParentOID string                   `json:"parentoid,omitempty"`
	Chunks    []CommandEffortChunkSeed `json:"chunks,omitempty"` // may be empty; chunks can be added later
	// Autonomous creates the initiative and starts its conductor in one call, with Goal as its brief.
	Autonomous  bool   `json:"autonomous,omitempty"`
	Goal        string `json:"goal,omitempty"`
	WorkspaceId string `json:"workspaceid,omitempty"` // Autonomous: the workspace the conductor's tab opens in
	Runtime     string `json:"runtime,omitempty"`     // Autonomous: the conductor's harness
}

// CommandEffortAutoData is one action on an initiative's Autonomy record.
type CommandEffortAutoData struct {
	EffortOID string `json:"effortoid"`
	Action    string `json:"action"` // start | handoff | pause | resume | keepgoing | stop | continue | finish | standing | ack | leave | reopen
	// continue: what to do next, one line; empty carries on from where it stopped
	Next string `json:"next,omitempty"`
	// start
	WorkspaceId string `json:"workspaceid,omitempty"`
	Runtime     string `json:"runtime,omitempty"`
	// handoff
	Landing  string `json:"landing,omitempty"`
	Done     string `json:"done,omitempty"`
	NotDoing string `json:"notdoing,omitempty"`
	FailedIf string `json:"failedif,omitempty"`
	// finish
	Report  string `json:"report,omitempty"`  // the conductor's report file
	Summary string `json:"summary,omitempty"` // one line for the done card
	// ReportData is the interactive report's data; the server stamps its time
	ReportData *waveobj.EffortReport `json:"reportdata,omitempty"`
	// standing: the conductor's status; the server stamps its time
	Standing *waveobj.EffortStanding `json:"standing,omitempty"`
	// SourceBlock is the calling terminal ("block:<id>"), sent by wsh.
	SourceBlock string `json:"sourceblock,omitempty"`
}

type CommandEffortMergeData struct {
	EffortOID string `json:"effortoid"`
}

type CommandEffortChangeMapData struct {
	EffortOID string `json:"effortoid"`
}

// EffortChangeMap is what an initiative changed, read from git.
type EffortChangeMap struct {
	Cwd     string              `json:"cwd"`  // the repo root; every path is relative to it
	Base    string              `json:"base"` // the range Open the diff opens
	Head    string              `json:"head"`
	Form    string              `json:"form"` // "mergebase" | "tips", the Diff surface's CompareForm
	Commits int                 `json:"commits"`
	Files   int                 `json:"files"`
	Add     int                 `json:"add"`
	Del     int                 `json:"del"`
	Groups  []EffortChangeGroup `json:"groups"`
}

type EffortChangeGroup struct {
	Name  string            `json:"name"` // "frontend/", or "(root)" for top-level files
	Code  int               `json:"code"`
	Test  int               `json:"test"`
	Add   int               `json:"add"`
	Del   int               `json:"del"`
	Top   []EffortChangeSub `json:"top"`   // at most 5, then a "+ n more" entry with Files 0
	Paths []string          `json:"paths"` // most-changed first
}

type EffortChangeSub struct {
	Name  string `json:"name"`
	Files int    `json:"files"`
}

// CommandEffortRegroundData asks for the opening a compaction dropped from a conductor's session.
type CommandEffortRegroundData struct {
	BlockORef string `json:"blockoref"` // "block:<id>" of the calling terminal
}

// CommandEffortRegroundRtnData is the conductor's opening, "" for any block but a handed-off claude conductor's.
type CommandEffortRegroundRtnData struct {
	Text string `json:"text"`
}

type CommandEffortChunkSeed struct {
	Label string `json:"label"`
	Owner string `json:"owner,omitempty"`
}

type CommandEffortCreateRtnData struct {
	EffortOID string `json:"effortoid"`
}

// CommandEffortMutateData carries one atomic batch: all ops validate, then all apply. A failing op
// aborts the whole command.
type CommandEffortMutateData struct {
	EffortOID string     `json:"effortoid"`
	Ops       []EffortOp `json:"ops"`
	Note      string     `json:"note,omitempty"` // appended to the affected trail as the batch's note
	// Author stamps the notes this batch writes; only "you" is accepted from a caller (the cockpit). A
	// terminal sends SourceBlock instead and the server derives "agent", its session and its run.
	Author      string `json:"author,omitempty"`
	SourceBlock string `json:"sourceblock,omitempty"` // "block:<id>" of the calling terminal
}

type CommandEffortMutateRtnData struct {
	Effort *waveobj.Effort `json:"effort"` // post-mutation object
}

type CommandEffortListData struct {
	Project         string `json:"project,omitempty"`         // "" = all non-archived efforts
	IncludeArchived bool   `json:"includearchived,omitempty"` // archived efforts are hidden unless asked for
}

type CommandEffortListRtnData struct {
	Efforts []EffortSummary `json:"efforts"`
}

type CommandEffortGetData struct {
	EffortOID string `json:"effortoid"`
	// SourceBlock is the calling terminal ("block:<id>"), sent by `wsh effort show`: an agent that reads an
	// initiative is working on it, so its session is linked to it. The cockpit's own reads send none.
	SourceBlock string `json:"sourceblock,omitempty"`
}

type CommandEffortGetRtnData struct {
	Effort *waveobj.Effort `json:"effort"`
}

type CommandEffortDeleteData struct {
	EffortOID string `json:"effortoid"`
}

// EffortOp is one typed mutation. Op selects the behavior; the remaining fields are the op's
// arguments (validation picks which are required per op).
type EffortOp struct {
	Op        string `json:"op"`                  // rename | setProject | setTicket | setStatus | unarchive | link | addChunk | removeChunk | renameChunk | moveChunk | setChunkStatus | setChunkStage | appendNote | editNote | removeNote | setOwner | setChunkWake | advance | reopen
	Title     string `json:"title,omitempty"`     // rename
	Project   string `json:"project,omitempty"`   // setProject ("" clears)
	Ticket    string `json:"ticket,omitempty"`    // setTicket ("" clears)
	Status    string `json:"status,omitempty"`    // setStatus (effort) | setChunkStatus (chunk)
	ParentOID string `json:"parentoid,omitempty"` // link ("" = unlink)
	Chunk     string `json:"chunk,omitempty"`     // chunk ref: exact label or 1-based index string
	Label     string `json:"label,omitempty"`     // addChunk label / renameChunk new label
	At        *int   `json:"at,omitempty"`        // addChunk insert position / moveChunk target / editNote,removeNote note index (1-based)
	Owner     string `json:"owner,omitempty"`     // addChunk / setOwner ("" clears)
	Stage     string `json:"stage,omitempty"`     // addChunk / setChunkStage ("" clears)
	Note      string `json:"note,omitempty"`      // appendNote text; also honored by setChunkStatus/advance/reopen as extra text; editNote new text
	NoteTs    int64  `json:"notets,omitempty"`    // editNote/removeNote: the note's ts, a stale guard beside At
	Kind      string `json:"kind,omitempty"`      // attachWork: "run" | "agent"
	ORef      string `json:"oref,omitempty"`      // attachWork/detachWork: "run:<oid>" | "agent:<tabid>"
	WakeTs    int64  `json:"wakets,omitempty"`    // setChunkWake: when the chunk falls due (ms; 0 clears)
}

// EffortSummary is the ledger-friendly projection of an effort (no note trails).
type EffortSummary struct {
	ORef        string                  `json:"oref"`
	Title       string                  `json:"title"`
	Project     string                  `json:"project,omitempty"`
	Ticket      string                  `json:"ticket,omitempty"`
	Status      string                  `json:"status"`
	ParentOID   string                  `json:"parentoid,omitempty"`
	Chunks      []EffortChunkSummary    `json:"chunks,omitempty"`
	Done        int                     `json:"done"`
	Total       int                     `json:"total"`
	ActiveChunk string                  `json:"activechunk,omitempty"` // first chunk with status active, else first non-done label
	UpdatedTs   int64                   `json:"updatedts"`
	LastNote    *EffortLastNote         `json:"lastnote,omitempty"`   // the newest note on the effort or any chunk
	TicketSeen  *EffortTicketSeen       `json:"ticketseen,omitempty"` // from Effort.Jira; nil before Arc has read the ticket
	Autonomy    *waveobj.EffortAutonomy `json:"autonomy,omitempty"`   // Pending left out
}

type EffortTicketSeen struct {
	Type   string `json:"type"`
	Status string `json:"status"`
	SeenTs int64  `json:"seents"`
}

// EffortLastNote is where an initiative was left: its newest note, cut to its first line so the ledger does
// not carry note trails.
type EffortLastNote struct {
	Ts      int64  `json:"ts"`
	Text    string `json:"text"`
	Chunk   string `json:"chunk,omitempty"` // the chunk the note is on; empty for an effort-level note
	Author  string `json:"author,omitempty"`
	Session string `json:"session,omitempty"` // "agent:<tabid>" when an agent wrote it
}

type EffortChunkSummary struct {
	Label    string                 `json:"label"`
	Status   string                 `json:"status"`
	Stage    string                 `json:"stage,omitempty"`
	Owner    string                 `json:"owner,omitempty"`
	WorkRefs []waveobj.ChunkWorkRef `json:"workrefs,omitempty"`
	Blocked  *EffortChunkBlocked    `json:"blocked,omitempty"` // set only on a blocked chunk
	WakeTs   int64                  `json:"wakets,omitempty"`
}

// EffortChunkBlocked is what the waiting queue shows for a blocked chunk without loading its trail.
type EffortChunkBlocked struct {
	Since  int64           `json:"since,omitempty"`  // when the chunk was marked blocked; 0 when no note recorded it
	Needs  string          `json:"needs,omitempty"`  // the note given with the status: what the blocker needs
	Latest *EffortLastNote `json:"latest,omitempty"` // the newest note, when it came after the marking
}
