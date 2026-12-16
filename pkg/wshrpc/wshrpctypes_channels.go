// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshrpc

import (
	"context"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

type ChannelCommands interface {
	CreateChannelCommand(ctx context.Context, data CommandCreateChannelData) (*waveobj.Channel, error)
	DeleteChannelCommand(ctx context.Context, data CommandDeleteChannelData) error
	GetChannelsCommand(ctx context.Context) (*CommandGetChannelsRtnData, error)
	GetChannelRunChangesCommand(ctx context.Context, data CommandGetChannelRunChangesData) (*CommandGetChannelRunChangesRtnData, error) // a channel's run ids, and the rows of the runs the caller does not hold at their current version
	ListChannelRunsCommand(ctx context.Context, data CommandListChannelRunsData) (*CommandGetChannelRunsRtnData, error)                 // a channel's newest runs, reading only the rows it returns
	GetRunCommand(ctx context.Context, data CommandGetRunData) (*waveobj.Run, error)                                                    // one run by id, in whichever channel holds it
	GetChannelMessagesCommand(ctx context.Context, data CommandGetChannelMessagesData) (*CommandGetChannelMessagesRtnData, error)       // row-backed message window for a channel (before/limit cursor)
	PostChannelMessageCommand(ctx context.Context, data CommandPostChannelMessageData) (*waveobj.ChannelMessage, error)
	SetChannelTierCommand(ctx context.Context, data CommandSetChannelTierData) error       // sets a channel's Jarvis autonomy tier (concierge|gatekeeper)
	SetChannelReadCommand(ctx context.Context, data CommandSetChannelReadData) error       // stamps a channel's last-read timestamp for unread counts
	SetChannelProfileCommand(ctx context.Context, data CommandSetChannelProfileData) error // write a channel's per-project profile override (empty clears it)
	GetAttentionCommand(ctx context.Context) (*CommandGetAttentionRtnData, error)          // everything waiting on the human across every channel: blocked dags, held lands, Gatekeeper escalations, blocked workers
}

type CommandCreateChannelData struct {
	Name        string `json:"name"`
	ProjectPath string `json:"projectpath,omitempty"`
}

type CommandDeleteChannelData struct {
	ChannelId string `json:"channelid"`
}

type CommandGetChannelsRtnData struct {
	Channels []*waveobj.Channel `json:"channels"`
}

type CommandGetChannelRunsRtnData struct {
	Runs []*waveobj.Run `json:"runs"`
}

type CommandListChannelRunsData struct {
	ChannelId string `json:"channelid"`
	Limit     int    `json:"limit,omitempty"` // 0 = every run
	Tasks     bool   `json:"tasks,omitempty"` // include the runs that work one task of another run
	From      int64  `json:"from,omitempty"`  // createdts bounds, both inclusive; 0 = open
	To        int64  `json:"to,omitempty"`
}

type CommandGetRunData struct {
	RunId string `json:"runid"`
}

type CommandGetChannelRunChangesData struct {
	ChannelId string         `json:"channelid"`
	Known     map[string]int `json:"known,omitempty"` // run id -> the version the caller holds
}

type CommandGetChannelRunChangesRtnData struct {
	RunIds []string       `json:"runids"` // every run in the channel, in no order
	Runs   []*waveobj.Run `json:"runs"`   // the runs that are new to the caller or changed, in createdts order
}

type CommandGetChannelMessagesData struct {
	ChannelId string `json:"channelid"`
	Before    int64  `json:"before,omitempty"` // ts cursor; 0 = latest
	Limit     int    `json:"limit,omitempty"`  // 0 = server default
}

type CommandGetChannelMessagesRtnData struct {
	Messages []*waveobj.ChannelMessage `json:"messages"`
}

type CommandPostChannelMessageData struct {
	ChannelId string `json:"channelid"`
	Kind      string `json:"kind"`
	Author    string `json:"author"`
	Text      string `json:"text"`
	RefORef   string `json:"reforef,omitempty"`
	Data      string `json:"data,omitempty"` // the message's JSON payload, stored as given
}

type CommandSetChannelTierData struct {
	ChannelId string `json:"channelid"`
	Tier      string `json:"tier"` // concierge | gatekeeper
}

type CommandSetChannelReadData struct {
	ChannelId string `json:"channelid"`
	Ts        int64  `json:"ts"`
}

type CommandSetChannelProfileData struct {
	ChannelId string                   `json:"channelid"`
	Override  *waveobj.ProfileOverride `json:"override"`
}

// AttentionItem is one thing waiting on the human, anywhere in the cockpit. Kind is "dag-blocked" |
// "run-land-held" | "run-unverified" | "escalation" | "ask" | "workflow-scan" | "run-stopped" | "agent-permission" |
// "agent-trust" | "agent-dialog" | "chunk-blocked". ChannelId/ChannelName are EMPTY for a standalone agent (one launched from the
// cockpit or Agent surface with no channel). Who has each item, and which nav badge counts it, the window decides
// (frontend/app/view/agents/cockpitsessionmodel.ts).
type AttentionItem struct {
	Kind         string `json:"kind"`
	Key          string `json:"key"` // stable across polls for the same waiting thing
	ChannelId    string `json:"channelid,omitempty"`
	ChannelName  string `json:"channelname,omitempty"`
	RunId        string `json:"runid,omitempty"`
	Source       string `json:"source"` // the run's goal, or the worker's name
	Text         string `json:"text"`
	Reason       string `json:"reason,omitempty"` // the bare hold reason, set only for run-land-held
	Action       string `json:"action"`           // Review | Decide | Answer; run-stopped: Relaunch lead | Resume | Open
	PhaseIdx     int    `json:"phaseidx"`         // gate items only: the phase AdvanceRun must address to approve or send back; run-stopped: the phase Resume addresses
	WaitingSince int64  `json:"waitingsince"`
	// TaskId is the task a dag-blocked item names; Retry says retrying it is the
	// right action (a circuit break), not a merge the human resolves by hand.
	TaskId string `json:"taskid,omitempty"`
	Retry  bool   `json:"retry,omitempty"`
	// ORef addresses the object an item is about when it is not reachable through a channel. The server sets
	// one on a workflow-scan item (workflowscan:<runid>), on a channel-less ask from an agent tab and on every
	// agent-* item (tab:<id>); the frontend's own brainstorm item carries one too, and the popup target reads it.
	ORef string `json:"oref,omitempty"`
	// AskORef is the block whose pending ask this item is: set on ask and escalation items only.
	AskORef string `json:"askoref,omitempty"`

	// EffortOID/ChunkLabel are the initiative this waiting thing belongs to, read off the owning run's
	// EffortRef. Only the oid travels: the effort's title is already on the Brief, so joining it here
	// would be a second source for one fact. Empty when the run is not attributed to an initiative.
	EffortOID  string `json:"effortoid,omitempty"`
	ChunkLabel string `json:"chunklabel,omitempty"`
	// Why is the one sentence of context Text cannot carry: what else is done, what stays stopped. It is
	// composed from counts the server already holds, never model-generated prose — a queue row that
	// summarised its own item with a language model would be an unverifiable claim on the one surface
	// whose whole promise is that every number is derived.
	Why string `json:"why,omitempty"`
	// Cites are the concrete things the decision rests on — today the gated phase's recorded artifacts.
	// Plain strings because they render as numbered labels, not controls: the row itself is the button,
	// and a second control inside it is the affordance defect invariant 4 names. They share the item's
	// WaitingSince (one phase produced them all), so they carry no per-citation timestamp.
	Cites []string `json:"cites,omitempty"`
	// LeadHas says the run's lead is on this item (it was woken for it and is not down), so the row gives no
	// hand commands. It covers every way a dag blocks.
	LeadHas bool `json:"leadhas,omitempty"`
	// Checkout is set on a run-land-held item when only the checkout holds the land.
	Checkout bool `json:"checkout,omitempty"`
}

type CommandGetAttentionRtnData struct {
	Items []AttentionItem `json:"items"`
}
