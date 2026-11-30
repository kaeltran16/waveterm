# Session tab batch 2: turn skills and MCP servers on and off

**Spec:** `docs/superpowers/specs/2026-11-30-session-tab-batch-2-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/claudecmds ./pkg/agentctl ./pkg/memhygiene ./pkg/wshrpc/... ./cmd/wsh/...`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs agent-rendered`

Decisions beyond the spec, and why:

- **/config stays out.** The run's goal names it, but the approved spec makes it a non-goal; the spec wins.
- **MCP wire.** `wshrpc.AgentControlMsg` and `agentctl.Msg` gain two flat fields, `McpServer string`
  (`json:"mcpserver,omitempty"`) and `McpEnable bool` (`json:"mcpenable,omitempty"`), matching the existing flat
  `measure`/`midturn` style and keeping `agentctl.Msg` comparable (a test compares it with `!=`). `wsh agentctl`
  encodes the whole struct, so it needs no change. The cockpit sends it through a new
  `SetClaudeMcpServerCommand(ctx, CommandSetClaudeMcpServerData{BlockId "blockid", Server "server", Enable "enable"})
  (bool, error)`, false when the block's mod has no open stream or a full one, like `RequestClaudeSessionCommand`.
- **MCP answer path.** The control stream is one-way, so the mod answers a toggle with the snapshot it publishes right
  after running the command; a refusal rides in it as `mcpRefused: Record<server name, reason>`, present only in that
  snapshot. No second channel. The MCP switch reads on unless the server's `reason` is `disabled` (what
  `$.mcp.connect` answers for a disabled server, probed 11-30).
- **The name /mcp takes.** A claude.ai connector's row is named by its tool spelling (`claude_ai_X`, kept since
  `5d34988f3` because connect refuses that spelling), which `/mcp` likely refuses too, and a disabled one comes back
  under its config name through `disabledMcpServers`. So each snapshot MCP row gains `toggleName?: string`: the name
  `/mcp enable|disable` takes, which the mod maps from the tool spelling to the config name (verified by Task 2's
  probe), and folds a disabled server's config-name row into the same row. A row with no `toggleName` has its switch
  disabled with that reason. The cockpit sends `toggleName` as `mcpserver`, `mcpRefused` is keyed by it, and the
  pending rule matches an MCP row by it.
- **Skill write wire.** `SetClaudeSkillOverrideCommand(ctx, CommandSetClaudeSkillOverrideData{Cwd "cwd", Skill
  "skill", Scope "scope", On "on"}) error`, scope `project` | `user`. The cwd is the snapshot's (the session's own
  working directory, per the spec); wavesrv validates it is an absolute, existing directory, the skill name is
  non-empty with no control characters, and the scope is one of the two.
- **Skill write semantics.** `project`: `<cwd>/.claude/settings.local.json` `skillOverrides[skill]` = `"on"`/`"off"`,
  written explicitly (as /skills does), so a project "on" beats a user "off". `user` off: the user settings get
  `"off"` and the local entry is removed. `user` on: the user entry and the local entry are both removed (absent is
  on), so the row changes in this session. Removing an entry from a missing file creates nothing. The user settings
  file is `$CLAUDE_CONFIG_DIR/settings.json`, else `~/.claude/settings.json`, from wavesrv's environment: agents Arc
  starts inherit it.
- **Merge and race.** The byte-preserving member editor in `pkg/memhygiene/settings.go` (insert or replace a member,
  editing by byte offsets) is generalized to any key and an encoded value, gains member removal, and is exported. The
  skill writer applies it twice over: to the `skillOverrides` object's own span for the one skill's entry (set or
  remove), and to the top level to insert `skillOverrides` when the file has none, so every other byte of the file,
  other skills' entries included, is kept. The read-edit-write re-reads the file just before writing and redoes the edit when it changed
  (bounded retries), so a concurrent Claude rewrite of `settings.local.json` is not lost; a file that is not a JSON
  object is refused untouched, with the path in the error. Reusing the editor beats a second JSON patcher.
- **Scope on the row.** Each snapshot skill gains `scope?: "policy" | "flag" | "local" | "project" | "user"`: the
  highest-precedence settings source (that order, Claude's merge order) whose `skillOverrides` names the skill; absent
  when none does. The mod reads it per source with `$.settings.read` (its sources are `user|project|local|flag|policy`).
  A skill set by `policy` or `flag` has its switches disabled with that reason, since no write of ours can change it.
- **Controls.** The project switch is checked only for `on`; a `user-invocable-only` row shows that state and its
  switch turns it fully on. The every-project action is an icon button beside the switch (title "Turn off in every
  project", or "Turn back on in every project" when the row's scope is `user` and its state off).
- **Pending.** A toggled row reads pending until a snapshot stamped at or after the toggle shows the asked state, or
  carries `mcpRefused` for that server, or `SESSION_ANSWER_MS` passes; while any row is pending the tab asks for a fresh
  snapshot every second, since a settings write reaches the session in about 3 s and the first snapshot can predate it.
  On timeout the row shows the session's state with a note that the session has not shown the change.
- **No stream.** When the last snapshot request was not taken (no open stream), every switch and every-project action
  is disabled with that reason; a request taken but unanswered keeps them enabled.
- **Mid-turn.** Task 2 probes whether `$.command.run` runs `/mcp disable` while a turn runs. If it does not run there
  (or holds it), the mod refuses at once while `isTurnOpen`, with a reason saying to try again when the turn ends.
- **Scenario safety.** The Final scenario never clicks the every-project action: it writes the real user settings of
  the machine running the dev app. Its write is covered by Go tests against a temp config dir.

### Task 1: Go wire for both toggles, and the skill override write
**Depends on:** none
**Files:** `pkg/wshrpc/wshrpctypes_agents.go`, `pkg/agentctl/agentctl.go`, `pkg/wshrpc/wshserver/wshserver_agents.go`, `pkg/wshrpc/wshserver/agentcontrol_test.go`, `pkg/wshrpc/wshserver/wshserver_claudecmds.go`, `pkg/wshrpc/wshserver/wshserver_claudecmds_test.go`, `pkg/claudecmds/skilloverride.go`, `pkg/claudecmds/skilloverride_test.go`, `pkg/memhygiene/settings.go`, `pkg/memhygiene/settings_test.go`, `pkg/memhygiene/apply.go`, `pkg/wshrpc/wshclient/wshclient.go`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`

Adds `SetClaudeMcpServerCommand` and `SetClaudeSkillOverrideCommand` with the shapes in the header, the two
`AgentControlMsg`/`agentctl.Msg` fields forwarded by `AgentControlCommand`, the skill write, and `task generate`.

Acceptance:
- `SetClaudeMcpServerCommand` on a block with an open stream answers true and the stream yields
  `{"mcpserver":"<server>","mcpenable":<bool>}` (disable omits `mcpenable`); with no stream it answers false; an empty
  server or one with a control character is an error.
- A project write sets `skillOverrides[skill]` in `<cwd>/.claude/settings.local.json`, creating the file when missing,
  and leaves every other byte of an existing file (other keys, other skills, formatting) unchanged.
- A user off writes `"off"` to the user settings (under a `CLAUDE_CONFIG_DIR` the test points at a temp dir) and
  removes the local entry; a user on removes both entries; removing from a missing file creates no file.
- A file that is not a JSON object is left untouched and the error names its path; a bad scope, a relative or
  missing cwd, or an empty skill name is an error.
- A file changed between the read and the write keeps the concurrent change and gets the override.
- `autoMemoryDirectory` writes still pass their existing tests through the generalized editor, which also removes a
  member byte-preservingly (the commas and spacing of the remaining members stay valid JSON).

### Task 2: arc mod runs /mcp enable|disable and reports each skill's scope
**Depends on:** none
**Files:** `claude/arc-mod/hooks/control-core.ts`, `claude/arc-mod/hooks/control-core.test.ts`, `claude/arc-mod/hooks/session-core.ts`, `claude/arc-mod/hooks/session-core.test.ts`, `claude/arc-mod/hooks/register.ts`, `cmd/wsh/cmd/claude-mod/hooks/control-core.ts`, `cmd/wsh/cmd/claude-mod/hooks/session-core.ts`, `cmd/wsh/cmd/claude-mod/hooks/register.ts`

Probe first (live pty probe or headless mod): whether `/mcp disable <server>` runs through `$.command.run` mid-turn,
and whether a server name with spaces (a claude.ai connector) passes as the args' tail. Copies via
`task sync:claudemod`, committed with the sources.

Acceptance:
- `controlMsg` reads `{"mcpserver":"x","mcpenable":true}` as an MCP toggle (enable true), a missing `mcpenable` as
  disable, and an empty `mcpserver` as nothing; existing message kinds parse as before.
- An MCP toggle runs `/mcp enable|disable <server>` at once, never held behind a turn, and is never submitted as a
  prompt when refused; the mod then publishes a snapshot, which carries `mcpRefused[server]` with the reason when the
  command threw, answered a drop, or (per the probe) was refused mid-turn with a reason telling the person to try
  again when the turn ends.
- Each snapshot skill carries `scope` per the header's precedence, absent when no source names it; a per-source read
  that throws adds its message under the existing `settings.read` error key, which the tab maps to Skills.
- Each MCP row carries `toggleName` per the header (a claude.ai connector's maps from `claude_ai_X` to its config
  name), a disabled connector and its earlier tool-spelling row are one row, and `mcpRefused` is keyed by `toggleName`.
- A live probe on the installed Claude Code shows `/mcp disable` then `/mcp enable` of a configured server changing
  what `$.mcp.connect` answers, and the result is stated in the task's report.

### Task 3: Session tab switches for skills and MCP servers
**Depends on:** Task 1 (calls `RpcApi.SetClaudeSkillOverrideCommand` and `RpcApi.SetClaudeMcpServerCommand`)
**Files:** `frontend/app/view/agents/sessiontabmodel.ts`, `frontend/app/view/agents/sessiontabmodel.test.ts`, `frontend/app/view/agents/workspacesessiontab.tsx`, `scripts/cdp/scenarios-agent-rendered.mjs`

`SessionSnapshot` gains `skills[].scope`, `mcp[].toggleName` and `mcpRefused`; the pending/refused/timeout rule and the disabled-switch
reasons live in `sessiontabmodel.ts`; the tab draws a switch per skill and MCP row (the existing switch look in
`settingssurface.tsx`), the every-project action per skill row, the scope text, and a row's pending, reason and
error states.

Acceptance:
- The model's toggle rule answers pending, settled, refused or timed out per the header's Pending decision, from the
  toggle's time and asked state, the snapshot's stamp and row, and `mcpRefused`.
- A failed skill write (the RPC's error) shows its message on the row, and an MCP send answered false shows the
  no-stream reason there; either way the row stays at the session's state.
- Switches and every-project actions are disabled with the reason when the request was not taken, and when the skill's
  scope is `policy` or `flag`.
- Scenario step in `agent-rendered`, "rendered: session tab toggles": with no stream open, the Skills and MCP
  switches are disabled with the no-stream reason; with a stream open and a snapshot whose `cwd` is the scenario's
  temp dir (its `.claude/settings.local.json` pre-seeded with another key), clicking the off skill's switch shows the
  row pending, the file then holds `skillOverrides[<skill>] = "on"` beside the kept key, and publishing a snapshot
  with that skill on and scope `local` settles the row on with its scope text (shot `session-skill-toggle`); clicking
  a connected MCP server's switch sends `{mcpserver: <its toggleName>, mcpenable}` off on the stream, and publishing
  a snapshot with `mcpRefused` for it shows the reason on the row with the switch still on (shot
  `session-mcp-refused`); a snapshot whose `cwd` is a missing directory makes a skill switch click show the RPC's
  error on the row, which stays at its state (shot `session-skill-error`); clicking another connected server's switch
  and publishing nothing new shows, after `SESSION_ANSWER_MS`, the row at its state with the not-shown-yet note (shot
  `session-toggle-timeout`); each skill row shows the every-project action, which the step does not click.
