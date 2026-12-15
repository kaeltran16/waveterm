// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshrpc

import (
	"context"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

type AgentCommands interface {
	GetSessionGroupCommand(ctx context.Context, data CommandGetSessionGroupData) (*CommandGetSessionGroupRtnData, error)
	GetCockpitSeedCommand(ctx context.Context, data CommandGetCockpitSeedData) (*CommandGetCockpitSeedRtnData, error) // the tabs the cockpit loads at boot and their retained agent statuses
	GetAgentTranscriptCommand(ctx context.Context, data CommandGetAgentTranscriptData) (*CommandGetAgentTranscriptRtnData, error)
	GetSubagentsCommand(ctx context.Context, data CommandGetSubagentsData) (*CommandGetSubagentsRtnData, error) // list a parent agent's on-disk subagent transcripts
	GetUsageStatsCommand(ctx context.Context, data CommandGetUsageStatsData) (*CommandGetUsageStatsRtnData, error)
	GetRecentSessionsCommand(ctx context.Context, data CommandGetRecentSessionsData) (*CommandGetRecentSessionsRtnData, error)
	GetSessionsActivityCommand(ctx context.Context, data CommandGetSessionsActivityData) (*CommandGetSessionsActivityRtnData, error)
	SearchSessionsCommand(ctx context.Context, data CommandSearchSessionsData) (*CommandSearchSessionsRtnData, error) // sessions of the last 30 days whose words match a query
	GetTranscriptTokensCommand(ctx context.Context, data CommandGetTranscriptTokensData) (*CommandGetTranscriptTokensRtnData, error)
	GetTranscriptUsageCommand(ctx context.Context, data CommandGetTranscriptUsageData) (*CommandGetTranscriptUsageRtnData, error)
	GetWindowTokensCommand(ctx context.Context, data CommandGetWindowTokensData) (*CommandGetWindowTokensRtnData, error)
	GetCacheStatusCommand(ctx context.Context, data CommandGetCacheStatusData) (*CommandGetCacheStatusRtnData, error)
	GetBackgroundAgentsCommand(ctx context.Context, data CommandGetBackgroundAgentsData) (*CommandGetBackgroundAgentsRtnData, error)
	StreamAgentTranscriptCommand(ctx context.Context, data CommandStreamAgentTranscriptData) chan RespOrErrorUnion[AgentTranscriptUpdate] // stream the transcript tail; new lines pushed as appended
	AgentControlCommand(ctx context.Context, data CommandAgentControlData) chan RespOrErrorUnion[AgentControlMsg]                         // stream the cockpit's prompts for a block's agent session to its harness mod
	AgentsListCommand(ctx context.Context) (*CommandAgentsListRtnData, error)                                                             // the live claude and pi agent tabs
	AgentsSendCommand(ctx context.Context, data CommandAgentsSendData) (*CommandAgentsSendRtnData, error)                                 // hand a prompt from one agent to another's live session
	AgentsReadCommand(ctx context.Context, data CommandAgentsReadData) (*CommandAgentsReadRtnData, error)                                 // a live agent's state and last answer
	AgentsExplainCommand(ctx context.Context, data CommandAgentsExplainData) (*CommandAgentsExplainRtnData, error)                        // what the roster reads about a tab and why it does or does not list it as live
	AgentsStartCommand(ctx context.Context, data CommandAgentsStartData) (*CommandAgentsStartRtnData, error)                              // start a worker agent in its own tab under the calling agent
	AgentsCloseCommand(ctx context.Context, data CommandAgentsCloseData) error                                                            // close a stopped worker's tab for the agent that started it
	SetViewedTabCommand(ctx context.Context, data string) error                                                                           // the tab the Agent surface shows, which the stopped-worker sweep keeps
	LaunchAgentTabCommand(ctx context.Context, data CommandLaunchAgentTabData) (*CommandLaunchAgentTabRtnData, error)                     // open an agent tab with the given meta and, when asked, start it
	AgentPromptCommand(ctx context.Context, data CommandAgentPromptData) error                                                            // the cockpit's own prompt to a block's agent session: its mod runs it, or it is typed
	AgentBashCommand(ctx context.Context, data CommandAgentBashData) error                                                                // type a `!` shell command into a block's Claude session, as a person would
	SetWorkStampCommand(ctx context.Context, data CommandSetWorkStampData) error                                                          // stamp a block's last edit or commit, keeping a newer stamp a late hook would overwrite
	SetClaudeLiveCommandsCommand(ctx context.Context, data CommandSetClaudeLiveCommandsData) error                                        // keep the slash command list a block's Claude session offers (the arc mod publishes it)
	GetClaudeLiveCommandsCommand(ctx context.Context, data CommandGetClaudeLiveCommandsData) ([]ClaudeCommandInfo, error)                 // a block's newest published list, empty when it has none
	RequestClaudeSessionCommand(ctx context.Context, data CommandRequestClaudeSessionData) (bool, error)                                  // ask a block's Claude session to publish a snapshot; false when its mod has no open stream
	SetClaudeSessionCommand(ctx context.Context, data CommandSetClaudeSessionData) error                                                  // keep the session snapshot a block's Claude session publishes (the arc mod)
	GetClaudeSessionCommand(ctx context.Context, data CommandGetClaudeSessionData) (ClaudeSessionSnapshot, error)                         // a block's newest snapshot and its stamp; ts 0 when it has none
	SetClaudeMcpServerCommand(ctx context.Context, data CommandSetClaudeMcpServerData) (bool, error)                                      // ask a block's Claude session to run /mcp enable|disable <server>; false when its mod has no open stream
	SetClaudeSkillOverrideCommand(ctx context.Context, data CommandSetClaudeSkillOverrideData) error                                      // turn a skill on or off in a session's project (local settings) or every project (user settings)
	BrainstormCheckCommand(ctx context.Context, data CommandBrainstormCheckData) error                                                    // run the builder check on a brainstorm.json as a one-shot judging session
	BrainstormJudgeCommand(ctx context.Context, data CommandBrainstormJudgeData) error                                                    // weigh a brainstorm.json's approach question with a one-shot blind judge
	BrainstormJudgeStopCommand(ctx context.Context, data CommandBrainstormJudgeStopData) error                                            // stop a reading judge: its run, and its record turns stopped
	BrainstormCheckTimesCommand(ctx context.Context) (*BrainstormCheckTimes, error)                                                       // how long this machine's past builder checks took, for the pane's clock
	AgentDocsCommand(ctx context.Context, data CommandAgentDocsData) (*CommandAgentDocsRtnData, error)                                    // the Markdown files a block's agent wrote or edited, across its transcripts
}

type CommandAgentDocsData struct {
	BlockId        string `json:"blockid,omitempty"`        // its agent:transcripts are read
	TranscriptPath string `json:"transcriptpath,omitempty"` // the current transcript, read even when unrecorded
}

// AgentDoc is one Markdown file an agent wrote or edited.
type AgentDoc struct {
	Path string `json:"path"`           // absolute
	Ts   int64  `json:"ts"`             // ms, the latest touching call
	Verb string `json:"verb"`           // "written" | "edited", of the latest touching call
	Gone bool   `json:"gone,omitempty"` // no file at Path now
}

type CommandAgentDocsRtnData struct {
	Docs []AgentDoc `json:"docs"` // newest first; [] when none
}

// what a live agent session is doing, as AgentInfo.State and CommandAgentsReadRtnData.State carry it.
const (
	AgentsState_Idle    = "idle"
	AgentsState_Working = "working"
	AgentsState_Asking  = "asking"
	AgentsState_Stopped = "stopped"
)

// AgentInfo is one live agent tab. RunId is the run that owns it, empty for a session no run started.
type AgentInfo struct {
	TabId       string `json:"tabid"`
	Name        string `json:"name"`
	ProjectPath string `json:"projectpath"`
	Project     string `json:"project"`
	RunId       string `json:"runid"`
	Harness     string `json:"harness"`
	State       string `json:"state"`
	Cwd         string `json:"cwd,omitempty"`   // the session's own directory: a worktree's, when it works in one
	Title       string `json:"title,omitempty"` // the harness's summary of the session's task, the cockpit's label
}

type CommandAgentsListRtnData struct {
	Agents []AgentInfo `json:"agents"`
}

type CommandAgentsSendData struct {
	Tab      string `json:"tab"` // a tab id or a unique prefix of one
	Text     string `json:"text"`
	FromORef string `json:"fromoref"` // the sender's block oref
}

// CommandAgentsStartData starts a worker under the agent at FromORef. Every option left empty takes the
// parent's or the harness's default.
type CommandAgentsStartData struct {
	FromORef           string `json:"fromoref"` // the calling agent's block oref
	Prompt             string `json:"prompt"`
	Harness            string `json:"harness,omitempty"` // claude | pi
	Model              string `json:"model,omitempty"`
	Reasoning          string `json:"reasoning,omitempty"`
	SystemPrompt       string `json:"systemprompt,omitempty"`
	AppendSystemPrompt string `json:"appendsystemprompt,omitempty"`
	Tools              string `json:"tools,omitempty"`
	PermissionMode     string `json:"permissionmode,omitempty"`
	Worktree           string `json:"worktree,omitempty"` // a new branch the worker works on, in its own worktree
}

// CommandAgentsCloseData closes a worker that the agent at FromORef started.
type CommandAgentsCloseData struct {
	Tab      string `json:"tab"`      // a tab id or a unique prefix of one
	FromORef string `json:"fromoref"` // the calling agent's block oref
}

type CommandAgentsStartRtnData struct {
	TabId   string `json:"tabid"`
	Harness string `json:"harness"`
	Cwd     string `json:"cwd"`
}

type CommandLaunchAgentTabData struct {
	WorkspaceId string              `json:"workspaceid"`
	TabName     string              `json:"tabname"`
	TabMeta     waveobj.MetaMapType `json:"tabmeta"`
	BlockMeta   waveobj.MetaMapType `json:"blockmeta"`
	Start       bool                `json:"start"` // false for a terminal, which starts when its pane first opens
}

type CommandLaunchAgentTabRtnData struct {
	TabId      string `json:"tabid"`
	BlockId    string `json:"blockid"`
	StartError string `json:"starterror,omitempty"` // the start's refusal; the tab is kept
}

// CommandBrainstormCheckData starts the builder check: File is the absolute path of the brainstorm.json, BlockId the
// brainstorming agent's block.
type CommandBrainstormCheckData struct {
	BlockId string `json:"blockid"`
	File    string `json:"file"`
}

// CommandBrainstormJudgeData starts the judge of the open approach question: File and BlockId as for the builder
// check, Line the user's pushback or "double check" as they typed it, on a rerun.
type CommandBrainstormJudgeData struct {
	BlockId string `json:"blockid"`
	File    string `json:"file"`
	Line    string `json:"line,omitempty"`
}

// CommandBrainstormJudgeStopData stops the judge reading on the agent's tab: BlockId is the brainstorming agent's block.
type CommandBrainstormJudgeStopData struct {
	BlockId string `json:"blockid"`
}

// BrainstormCheckTimes is how long this machine's finished builder checks took, in ms: the median and the longest,
// both 0 before the first.
type BrainstormCheckTimes struct {
	UsualMs   int64 `json:"usualms"`
	LongestMs int64 `json:"longestms"`
}

// Person marks a prompt typed into an agent's box: it is typed into the session's terminal, so the harness reads
// it as the person's own and, mid-turn, joins it at the next tool call as its own queue does. A prompt Arc sends
// on its own leaves it false.
type CommandAgentPromptData struct {
	BlockId string `json:"blockid"`
	Text    string `json:"text"`
	Person  bool   `json:"person,omitempty"`
	// the session's own mod was refused the text (after the person's Stop), so it can only be typed
	Dropped bool `json:"dropped,omitempty"`
}

type CommandAgentBashData struct {
	BlockId string `json:"blockid"`
	Command string `json:"command"`
}

// CommandSetWorkStampData is one agent hook's work stamp: the start time of its edit or its commit, and the branch a
// commit was made on ("" outside a linked worktree).
type CommandSetWorkStampData struct {
	ORef         waveobj.ORef `json:"oref"`
	EditTs       int64        `json:"editts,omitempty"`
	CommitTs     int64        `json:"committs,omitempty"`
	CommitBranch string       `json:"commitbranch,omitempty"`
}

// ClaudeCommandInfo is one entry of a session's slash command list. Name has no leading slash. Source is Claude
// Code's own: "builtin", "user", "plugin" or "mcp"; Plugin names the plugin of a "plugin" entry.
type ClaudeCommandInfo struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Source      string `json:"source"`
	Plugin      string `json:"plugin,omitempty"`
}

type CommandSetClaudeLiveCommandsData struct {
	BlockId  string              `json:"blockid"`
	Commands []ClaudeCommandInfo `json:"commands"`
}

type CommandGetClaudeLiveCommandsData struct {
	BlockId string `json:"blockid"`
}

type CommandRequestClaudeSessionData struct {
	BlockId string `json:"blockid"`
}

// CommandSetClaudeSessionData carries the snapshot as JSON object text: its shape is the frontend's, not wavesrv's.
type CommandSetClaudeSessionData struct {
	BlockId  string `json:"blockid"`
	Snapshot string `json:"snapshot"`
}

type CommandGetClaudeSessionData struct {
	BlockId string `json:"blockid"`
}

type CommandSetClaudeMcpServerData struct {
	BlockId string `json:"blockid"`
	Server  string `json:"server"` // the name /mcp enable|disable takes
	Enable  bool   `json:"enable"`
}

// CommandSetClaudeSkillOverrideData names the session's working directory as Cwd: its project's local settings are
// the project scope's file. Scope is "project" or "user".
type CommandSetClaudeSkillOverrideData struct {
	Cwd   string `json:"cwd"`
	Skill string `json:"skill"`
	Scope string `json:"scope"`
	On    bool   `json:"on"`
}

// ClaudeSessionSnapshot is a block's newest session snapshot, stamped with wavesrv's clock in unix ms when it arrived.
type ClaudeSessionSnapshot struct {
	Ts       int64  `json:"ts"`
	Snapshot string `json:"snapshot"`
}

type CommandAgentsSendRtnData struct {
	TabId   string `json:"tabid"`
	SentTs  int64  `json:"sentts"`  // server unix ms the prompt was handed over
	MidTurn bool   `json:"midturn"` // the target was not at its prompt
}

type CommandAgentsReadData struct {
	Tab string `json:"tab"` // a tab id or a unique prefix of one
}

type CommandAgentsReadRtnData struct {
	TabId    string `json:"tabid"`
	State    string `json:"state"`
	Answer   string `json:"answer"`   // empty when the session has not answered yet
	AnswerTs int64  `json:"answerts"` // transcript time of Answer, unix ms
}

type CommandAgentsExplainData struct {
	Tab string `json:"tab"` // a tab id or a unique prefix of one, a live agent or not
}

// CommandAgentsExplainRtnData is what the roster reads about one tab and what it makes of it.
type CommandAgentsExplainRtnData struct {
	TabId        string                 `json:"tabid"`
	Name         string                 `json:"name"`
	BlockId      string                 `json:"blockid"` // the tab's first block, where its agent runs
	ShellRunning bool                   `json:"shellrunning"`
	HasStream    bool                   `json:"hasstream"` // the harness mod's control stream is open: a prompt runs over it instead of being typed
	OpenAsk      bool                   `json:"openask"`
	Status       baseds.AgentStatusData `json:"status"`            // the latest status report; its state is empty when none arrived
	Live         bool                   `json:"live"`              // wsh agents list shows it
	NotLive      string                 `json:"notlive,omitempty"` // why it is not live
	State        string                 `json:"state,omitempty"`   // AgentsState_*, when live
}

// CommandGetCockpitSeedData names the workspace the cockpit boots into.
type CommandGetCockpitSeedData struct {
	WorkspaceId string `json:"workspaceid"`
}

// CommandGetCockpitSeedRtnData is what the cockpit loads at boot: the non-agent tabs, the active tab and the agent
// tabs with a retained status. The agent tabs left out have no status, so the roster would hide them anyway.
type CommandGetCockpitSeedRtnData struct {
	TabIds     []string                 `json:"tabids"`     // workspace order
	BlockORefs []string                 `json:"blockorefs"` // every block of those tabs, settled by the seed
	Statuses   []baseds.AgentStatusData `json:"statuses"`   // retained agent:status, each naming its block in oref
}

type CommandGetSessionGroupData struct {
	Cwd string `json:"cwd"`
}

type CommandGetSessionGroupRtnData struct {
	Root  string `json:"root"`
	Label string `json:"label"`
}

type CommandGetAgentTranscriptData struct {
	Path     string `json:"path"`
	MaxLines int    `json:"maxlines,omitempty"`
	// FromStart reads the first MaxLines lines (head) instead of the last (tail); used to resolve
	// Codex cwd, which lives only on the first-line session_meta record.
	FromStart bool `json:"fromstart,omitempty"`
	// OmitImages empties the base64 image payloads in each line, for a caller that reads no image
	OmitImages bool `json:"omitimages,omitempty"`
}

type CommandGetAgentTranscriptRtnData struct {
	Lines []string `json:"lines"`
	ModTs int64    `json:"modts,omitempty"` // the file's last write, unix ms
}

type CommandGetSubagentsData struct {
	Path string `json:"path"` // the PARENT agent transcript path; its subagents/ dir is derived from it
}

type CommandGetSubagentsRtnData struct {
	Subagents []SubagentFileInfo `json:"subagents"`
}

type CommandGetUsageStatsData struct {
	WindowDays int `json:"windowdays,omitempty"`
}

type CommandGetUsageStatsRtnData struct {
	Buckets  []UsageBucket  `json:"buckets"`
	Sessions []UsageSession `json:"sessions"`
	Efforts  []UsageEffort  `json:"efforts,omitempty"` // the title of every effort a session names
}

// UsageEffort names an effort a usage session belongs to.
type UsageEffort struct {
	OID   string `json:"oid"` // no "effort:" prefix
	Title string `json:"title"`
}

// UsageSession is the directory entry for one session that has usage in the window.
type UsageSession struct {
	Harness     string `json:"harness"`
	Session     string `json:"session"`
	Title       string `json:"title,omitempty"`
	Project     string `json:"project,omitempty"` // repo root path
	RunId       string `json:"runid,omitempty"`   // the owning top-level run
	ChannelId   string `json:"channelid,omitempty"`
	RunGoal     string `json:"rungoal,omitempty"` // first line
	RunMode     string `json:"runmode,omitempty"` // orchestrator | quick
	Role        string `json:"role,omitempty"`    // lead | worker | reviewer | a stage role
	TaskId      string `json:"taskid,omitempty"`
	TaskTitle   string `json:"tasktitle,omitempty"`   // the dag task's label for TaskId
	RunChunk    string `json:"runchunk,omitempty"`    // the owning run's effort chunk label
	Effort      string `json:"effort,omitempty"`      // effort oid (no "effort:" prefix) the session belongs to
	LeadHarness string `json:"leadharness,omitempty"` // harness of the brainstorming agent a builder check or judge served
	LeadSession string `json:"leadsession,omitempty"` // session id of that brainstorming agent
	ProjectName string `json:"projectname,omitempty"` // name of the registered project whose path is Project
}

type CommandGetRecentSessionsData struct {
	WindowDays int `json:"windowdays,omitempty"`
	Limit      int `json:"limit,omitempty"`
}

type CommandGetRecentSessionsRtnData struct {
	Sessions []SessionInfo `json:"sessions"`
}

type CommandGetSessionsActivityData struct {
	WindowDays int  `json:"windowdays,omitempty"`
	Limit      int  `json:"limit,omitempty"`
	All        bool `json:"all,omitempty"` // every session in the window; Limit is ignored
	// pin keys (runtime:id or run:<id>) to return even when older than the window, if their transcript still exists
	Pinned []string `json:"pinned,omitempty"`
}

type CommandGetSessionsActivityRtnData struct {
	Sessions   []SessionActivity `json:"sessions"`
	Incomplete bool              `json:"incomplete,omitempty"` // the index is still being built
}

type CommandSearchSessionsData struct {
	Query     string `json:"query"`
	RunAgents bool   `json:"runagents,omitempty"` // include run workers, reviewers, judges and verifiers
	MaxHits   int    `json:"maxhits,omitempty"`   // hits returned per session; 0 = 20
}

type CommandSearchSessionsRtnData struct {
	Terms      []string              `json:"terms"`                // the parsed, lower-cased terms; the find bar searches these
	Results    []SessionSearchResult `json:"results"`              // newest first
	Incomplete bool                  `json:"incomplete,omitempty"` // the index is still being built
}

type SessionSearchResult struct {
	Session   SessionActivity `json:"session"`  // run-linked, as GetSessionsActivity returns it
	Hits      []SessionHit    `json:"hits"`     // turn hits in transcript order, then event hits in event order
	TurnHits  int             `json:"turnhits"` // every turn hit, returned or not: the find bar's total
	EventHits int             `json:"eventhits"`
}

// SessionHit is one merged range of matched text in a prompt or reply (turn) or in a searchable event
type SessionHit struct {
	Kind    string  `json:"kind"`    // "turn" | "event"
	Speaker string  `json:"speaker"` // turn: "user" | "agent"; event: asked | committed | errored
	Ord     int     `json:"ord"`     // turn: 0-based position among the session's turn hits; event: index in Session.Events
	Text    string  `json:"text"`    // the snippet around the hit
	Marks   [][]int `json:"marks"`   // [start, end) pairs, UTF-16 code units into Text, for every merged match range in it
}

type CommandGetTranscriptTokensData struct {
	Path string `json:"path"`
}

type CommandGetTranscriptTokensRtnData struct {
	Tokens int `json:"tokens"`
}

type CommandGetTranscriptUsageData struct {
	Path string `json:"path"`
}

type CommandGetTranscriptUsageRtnData struct {
	Buckets []UsageBucket `json:"buckets"`
}

type CommandGetWindowTokensData struct {
	FiveHourCutoff int64 `json:"fivehourcutoff,omitempty"` // epoch seconds; 0 = all-time
	WeekCutoff     int64 `json:"weekcutoff,omitempty"`     // epoch seconds; 0 = all-time
}

type CommandGetWindowTokensRtnData struct {
	FiveHourTokens int `json:"fivehourtokens"`
	WeekTokens     int `json:"weektokens"`
}

type CommandGetCacheStatusData struct {
	Path string `json:"path"`
}

type CommandGetCacheStatusRtnData struct {
	LastWriteTs int64 `json:"lastwritets,omitempty"` // epoch seconds; absent = no cache-write found
	OneHour     bool  `json:"onehour,omitempty"`
}

type CommandStreamAgentTranscriptData struct {
	Path      string `json:"path"`
	TailLines int    `json:"taillines,omitempty"`
}

type AgentTranscriptUpdate struct {
	Lines []string `json:"lines"`
}

type CommandAgentControlData struct {
	ORef string `json:"oref"`
}

// AgentControlMsg is one thing for the session to do. Text is a prompt as it would be typed: a leading
// slash is a command. Compact asks for a compaction instead, with these instructions, and wins over Text.
// MidTurn asks for Text to join the turn the session is running instead of waiting for it to end.
// Measure asks the mod to publish a session snapshot at once, sending nothing into the session.
// McpServer asks the mod to run /mcp enable (McpEnable) or disable on that server at once, never as a prompt.
type AgentControlMsg struct {
	Text      string `json:"text,omitempty"`
	Compact   string `json:"compact,omitempty"`
	MidTurn   bool   `json:"midturn,omitempty"`
	Measure   bool   `json:"measure,omitempty"`
	McpServer string `json:"mcpserver,omitempty"`
	McpEnable bool   `json:"mcpenable,omitempty"`
}

type CommandGetBackgroundAgentsData struct{}

type CommandGetBackgroundAgentsRtnData struct {
	Agents []BackgroundAgentData `json:"agents"`
}

// BackgroundAgentData is one entry from `claude agents --json`, normalized. No PR/model/token
// fields — the listing carries none.
type BackgroundAgentData struct {
	SessionId string `json:"sessionid"`
	Cwd       string `json:"cwd"`
	Kind      string `json:"kind"` // "background" | "interactive"
	Name      string `json:"name"`
	State     string `json:"state"`
	StartedTs int64  `json:"startedts"` // epoch ms
}
