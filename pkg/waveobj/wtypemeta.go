// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package waveobj

import (
	"strings"
)

const Entity_Any = "any"

// for typescript typing
type MetaTSType struct {
	// shared
	View       string   `json:"view,omitempty"`
	Controller string   `json:"controller,omitempty"`
	File       string   `json:"file,omitempty"`
	Connection string   `json:"connection,omitempty"`
	Edit       bool     `json:"edit,omitempty"`
	History    []string `json:"history,omitempty"`

	DisplayName  string  `json:"display:name,omitempty"`
	DisplayOrder float64 `json:"display:order,omitempty"`

	Icon string `json:"icon,omitempty"`

	CmdClear            bool     `json:"cmd:*,omitempty"`
	Cmd                 string   `json:"cmd,omitempty"`
	CmdInteractive      bool     `json:"cmd:interactive,omitempty"`
	CmdRunOnStart       bool     `json:"cmd:runonstart,omitempty"`
	CmdClearOnStart     bool     `json:"cmd:clearonstart,omitempty"`
	CmdRunOnce          bool     `json:"cmd:runonce,omitempty"`
	CmdCloseOnExit      bool     `json:"cmd:closeonexit,omitempty"`
	CmdCloseOnExitForce bool     `json:"cmd:closeonexitforce,omitempty"`
	CmdKeepOnExit       bool     `json:"cmd:keeponexit,omitempty"` // agent blocks close on exit unless they opt out
	CmdCloseOnExitDelay float64  `json:"cmd:closeonexitdelay,omitempty"`
	CmdNoWsh            bool     `json:"cmd:nowsh,omitempty"`
	CmdArgs             []string `json:"cmd:args,omitempty"`  // args for cmd (only if cmd:shell is false)
	CmdShell            bool     `json:"cmd:shell,omitempty"` // shell expansion for cmd+args (defaults to true)
	CmdJwt              bool     `json:"cmd:jwt,omitempty"`   // force adding JWT to environment

	// these can be nested under "[conn]"
	CmdEnv            map[string]string `json:"cmd:env,omitempty"`
	CmdCwd            string            `json:"cmd:cwd,omitempty"`
	CmdInitScript     string            `json:"cmd:initscript,omitempty"`
	CmdInitScriptSh   string            `json:"cmd:initscript.sh,omitempty"`
	CmdInitScriptBash string            `json:"cmd:initscript.bash,omitempty"`
	CmdInitScriptZsh  string            `json:"cmd:initscript.zsh,omitempty"`
	CmdInitScriptPwsh string            `json:"cmd:initscript.pwsh,omitempty"`
	CmdInitScriptFish string            `json:"cmd:initscript.fish,omitempty"`

	// block: the record of a kept pre-session exit, so a wavesrv restart shows it exited instead of relaunching it
	CmdExitTs   int64 `json:"cmd:exitts,omitempty"`   // UnixMilli it ended; its presence marks the record
	CmdExitCode int   `json:"cmd:exitcode,omitempty"` // its exit code
	CmdStartTs  int64 `json:"cmd:startts,omitempty"`  // UnixMilli it started; none for a failed start

	EditorClear               bool    `json:"editor:*,omitempty"`
	EditorMinimapEnabled      bool    `json:"editor:minimapenabled,omitempty"`
	EditorStickyScrollEnabled bool    `json:"editor:stickyscrollenabled,omitempty"`
	EditorWordWrap            bool    `json:"editor:wordwrap,omitempty"`
	EditorFontSize            float64 `json:"editor:fontsize,omitempty"`

	TermClear               bool     `json:"term:*,omitempty"`
	TermFontSize            int      `json:"term:fontsize,omitempty"`
	TermFontFamily          string   `json:"term:fontfamily,omitempty"`
	TermLocalShellPath      string   `json:"term:localshellpath,omitempty"` // matches settings
	TermLocalShellOpts      []string `json:"term:localshellopts,omitempty"` // matches settings
	TermScrollback          *int     `json:"term:scrollback,omitempty"`
	TermAllowBracketedPaste *bool    `json:"term:allowbracketedpaste,omitempty"`
	TermShiftEnterNewline   *bool    `json:"term:shiftenternewline,omitempty"`
	TermMacOptionIsMeta     *bool    `json:"term:macoptionismeta,omitempty"`
	TermCursor              string   `json:"term:cursor,omitempty"`
	TermCursorBlink         *bool    `json:"term:cursorblink,omitempty"`
	TermConnDebug           string   `json:"term:conndebug,omitempty"` // null, info, debug
	TermBellIndicator       *bool    `json:"term:bellindicator,omitempty"`
	TermOsc52               string   `json:"term:osc52,omitempty"`

	// for session sidebar (Wave Agent Sessions fork)
	SessionPinned          bool     `json:"session:pinned,omitempty"`          // tab
	SessionAgent           string   `json:"session:agent,omitempty"`           // tab
	SessionLabel           string   `json:"session:label,omitempty"`           // tab (user-set custom name; overrides the agent-derived row label)
	SessionProject         string   `json:"session:project,omitempty"`         // tab (launch-time project name; roster group + boot label below the ai-title)
	SessionEffort          string   `json:"session:effort,omitempty"`          // tab ("effort:<oid>": the initiative the session was launched from, or last read or wrote through `wsh effort`)
	SessionConductor       string   `json:"session:conductor,omitempty"`       // tab ("effort:<oid>": the tab is that autonomous initiative's conductor)
	SessionBrainstorm      string   `json:"session:brainstorm,omitempty"`      // tab (absolute path of the brainstorm.json the session's agent writes)
	SessionCollapsedGroups []string `json:"session:collapsedgroups,omitempty"` // workspace
	SessionsPinned         []string `json:"sessions:pinned,omitempty"`         // client (Sessions surface pins: row keys "<runtime>:<id>" or "run:<runId>")

	// the builder check on a brainstorm (Arc launches the reviewer and owns its state on the agent's tab)
	BrainstormCheckState   string `json:"brainstorm:checkstate,omitempty"`   // tab ("reading" | "answered" | "failed")
	BrainstormCheckTs      int64  `json:"brainstorm:checkts,omitempty"`      // tab (UnixMilli of the last state change)
	BrainstormCheckRun     string `json:"brainstorm:checkrun,omitempty"`     // tab (id of the reviewer's run)
	BrainstormCheckChannel string `json:"brainstorm:checkchannel,omitempty"` // tab (id of the reviewer's channel)
	BrainstormCheckReason  string `json:"brainstorm:checkreason,omitempty"`  // tab (why the check failed)

	// the judge of a brainstorm's approach question (Arc launches it and owns its state on the agent's tab)
	BrainstormJudgeState   string `json:"brainstorm:judgestate,omitempty"`   // tab ("reading" | "answered" | "failed")
	BrainstormJudgeTs      int64  `json:"brainstorm:judgets,omitempty"`      // tab (UnixMilli of the last state change)
	BrainstormJudgeRun     string `json:"brainstorm:judgerun,omitempty"`     // tab (id of the judge's run)
	BrainstormJudgeChannel string `json:"brainstorm:judgechannel,omitempty"` // tab (id of the judge's channel)
	BrainstormJudgeReason  string `json:"brainstorm:judgereason,omitempty"`  // tab (why the judge failed)

	// for loom git client (Wave Agent Sessions fork)
	AppLoom bool `json:"app:loom,omitempty"` // block (marks the live loom block for toggle)

	// for agent hook-stamped metadata (Wave Agent Sessions fork)
	AgentTranscriptPath   string   `json:"agent:transcriptpath,omitempty"`   // block (path to the running agent's transcript file)
	AgentLastCommitTs     int64    `json:"agent:lastcommitts,omitempty"`     // block (UnixMilli of the agent's last successful git commit)
	AgentLastCommitBranch string   `json:"agent:lastcommitbranch,omitempty"` // block (branch of that commit when made in a linked worktree)
	AgentLastEditTs       int64    `json:"agent:lasteditts,omitempty"`       // block (UnixMilli of the agent's last file edit tool call)
	AgentTurnStartTs      int64    `json:"agent:turnstartts,omitempty"`      // block (UnixMilli the agent's latest prompt was submitted)
	AgentTranscripts      []string `json:"agent:transcripts,omitempty"`      // block (every transcript the agent has reported, oldest first, capped)

	Count int `json:"count,omitempty"` // temp for cpu plot. will remove later
}

// returns a clean copy of meta with mergeMeta merged in
// if mergeSpecial is false, then special keys will not be merged (like display:*)
func MergeMeta(meta MetaMapType, metaUpdate MetaMapType, mergeSpecial bool) MetaMapType {
	rtn := make(MetaMapType)
	for k, v := range meta {
		rtn[k] = v
	}
	// deal with "section:*" keys
	for k := range metaUpdate {
		if !strings.HasSuffix(k, ":*") {
			continue
		}
		if !metaUpdate.GetBool(k, false) {
			continue
		}
		prefix := strings.TrimSuffix(k, ":*")
		if prefix == "" {
			continue
		}
		// delete "[prefix]" and all keys that start with "[prefix]:"
		prefixColon := prefix + ":"
		for k2 := range rtn {
			if k2 == prefix || strings.HasPrefix(k2, prefixColon) {
				delete(rtn, k2)
			}
		}
	}
	// now deal with regular keys
	for k, v := range metaUpdate {
		if !mergeSpecial && strings.HasPrefix(k, "display:") {
			continue
		}
		if strings.HasSuffix(k, ":*") {
			continue
		}
		if v == nil {
			delete(rtn, k)
			continue
		}
		rtn[k] = v
	}
	return rtn
}
