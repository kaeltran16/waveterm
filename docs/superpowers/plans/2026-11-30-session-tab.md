# Session tab: /context, /usage, /cost, /status, /mcp and /skills in the GUI

**Verify:** `node scripts/verify.mjs ./pkg/claudecmds ./pkg/agentctl ./pkg/wshrpc/... ./cmd/wsh/...`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs agent-rendered`

These six commands are live TUI dialogs in Claude Code. They write nothing to the transcript, so today, picking one
in a Claude agent's Rendered composer flips the whole view to the terminal (`PICKER_COMMANDS` in
`frontend/app/view/agents/renderedmode.ts`). This plan ports them to a read-only **Session** workspace tab. Batch 2
(toggling skills by writing `skillOverrides`, and /config) is out of scope.

Facts this plan rests on, probed on Claude Code 2.1.332 on 2026-11-30:

- `$.session.usage({ breakdown: "full" })` returns the /context breakdown in the SDK's `get_context_usage` shape:
  `categories` (`name`, `tokens`, `color`, `isDeferred`, `kind`: used | deferred | buffer | free), `gridRows`,
  `memoryFiles` (`path`, `type`, `tokens`), `mcpTools` (`name`, `serverName`, `tokens`, `isLoaded`), `skills`
  (`skillFrontmatter`: `name`, `source`, `tokens`), `slashCommands`, `totalTokens`, `rawMaxTokens`, `percentage`,
  `model`, `modelLabel`, `autoCompactThreshold`, `isAutoCompactEnabled`. `context.tokens`/`percent` are absent before
  the session's first response.
- `mcpTools[].serverName` uses the tool-name spelling (`claude_ai_Claude_Docs`). `$.mcp.connect(name)` takes either
  spelling, never dials, and answers `{ isConnected: true, server }` (the display name) or
  `{ isConnected: false, reason, message }`, where the reason is unlisted | unapproved | disabled | policy | auth |
  failed.
- A server that never connected has no tools. Its name is only in config: `~/.claude.json` (top-level `mcpServers`
  keys, and `projects[<cwd>]`'s `mcpServers` keys and `disabledMcpServers` list; project keys are written with forward
  slashes, e.g. `C:/Users/kael02/IdeaProjects/waveterm`) and `<cwd>/.mcp.json` (`mcpServers` keys).
- /skills keeps `skillOverrides: { "<skill>": "on" | "off" | "user-invocable-only" }`. A skill that is not "on" drops out
  of `breakdown.skills` but stays in `$.command.list()`. `$.settings.read({ key: "skillOverrides" })` returns the merged
  map.
- The mod API has no event or call Arc can use to ask it something, except the `wsh agentctl` stream the mod already
  reads (`claude/arc-mod/hooks/register.ts` `listenToCockpit`).
- Usage and cost already reach the frontend: `agent.usage` (`baseds.AgentUsage`: `contextpct`, `contextmax`,
  `costusd`, `fivehourpct`/`fivehourreset`, `weekpct`/`weekreset`) arrives on `agent:status` from `session.measure`.

Decisions:

- Submitting a bare `/context`, `/usage`, `/cost`, `/status`, `/mcp` or `/skills` from a **Claude** agent's Rendered
  composer opens the Session tab on that command's section. It sends nothing to the TUI and does not flip. The same
  command with arguments, any other command, and every pi agent behave as they do today.
- The Usage and Cost sections read `agent.usage`. The other four read a snapshot the mod publishes on request.
- wavesrv holds the snapshot per block, in memory, as opaque JSON text, like the live command list. The shape is the
  engine's and is defined once, in TS (Task 3). The mod does the joins (Task 2), so the frontend only parses and draws.
- Arrival is by polling: after a request the tab reads the snapshot until one newer than the request arrives, or until
  `SESSION_ANSWER_MS` (15 000) runs out. If the mod has no open stream (an older mod, or a fixture agent), the tab
  says so at once, and still shows the last snapshot if there is one.

### Task 1: The backend asks the mod and keeps its answer
**Depends on:** none
**Files:** `pkg/agentctl/agentctl.go`, `pkg/claudecmds/session.go`, `pkg/claudecmds/session_test.go`, `pkg/wshrpc/wshrpctypes_agents.go`, `pkg/wshrpc/wshserver/wshserver_agents.go`, `pkg/wshrpc/wshserver/wshserver_claudecmds.go`, `pkg/wshrpc/wshserver/wshserver_claudecmds_test.go`, `pkg/wshrpc/wshserver/agentcontrol_test.go`, `cmd/wsh/cmd/wshcmd-claudesession.go`, `pkg/wshrpc/wshclient/wshclient.go`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`

**What to build:** a way for the frontend to ask a block's Claude session for a snapshot, and for the mod to hand
the snapshot back.

- `agentctl.Msg` gains `Measure bool`. The stream handler in `wshserver_agents.go` carries it onto the wire
  `AgentControlMsg` as `measure`, so the mod reads the line `{"measure":true}`.
- `RequestClaudeSessionCommand` sends `agentctl.Msg{Measure: true}` to the block and answers whether the stream
  took it. A block with no stream, or a full queue, answers false, not an error.
- `SetClaudeSessionCommand` keeps the snapshot for the block, stamped with wavesrv's clock in ms, replacing the one
  before. It refuses an empty block id, a snapshot over `maxSessionSnapshotBytes` (1 MiB), and text that is not a
  JSON object. A full probe snapshot was about 100 KB.
- `GetClaudeSessionCommand` answers the newest snapshot and its stamp. With none it answers `ts` 0 and an empty
  snapshot.
- `wsh claudesession set` (hidden) reads the snapshot from stdin for `RpcContext.BlockId`, refuses with no block,
  caps stdin, and calls `SetClaudeSessionCommand` with a 5000 ms timeout. It mirrors `wshcmd-claudecmds.go`.
- Run `task generate`.

**Interfaces:**

```go
// pkg/wshrpc/wshrpctypes_agents.go
RequestClaudeSessionCommand(ctx context.Context, data CommandRequestClaudeSessionData) (bool, error)          // wire "requestclaudesession"
SetClaudeSessionCommand(ctx context.Context, data CommandSetClaudeSessionData) error                         // wire "setclaudesession"
GetClaudeSessionCommand(ctx context.Context, data CommandGetClaudeSessionData) (ClaudeSessionSnapshot, error) // wire "getclaudesession"

type CommandRequestClaudeSessionData struct { BlockId string `json:"blockid"` }
type CommandSetClaudeSessionData struct { BlockId string `json:"blockid"`; Snapshot string `json:"snapshot"` } // JSON text
type CommandGetClaudeSessionData struct { BlockId string `json:"blockid"` }
type ClaudeSessionSnapshot struct { Ts int64 `json:"ts"`; Snapshot string `json:"snapshot"` }

// AgentControlMsg gains:
Measure bool `json:"measure,omitempty"`
```

**Acceptance:**
- Request on a block with a registered stream returns true, and the stream receives a Msg with `Measure` true. On
  a block with none it returns false. Tested in `wshserver_claudecmds_test.go`.
- An `AgentControlCommand` stream sent `agentctl.Msg{Measure: true}` yields a response with `Measure` true, and the
  existing text cases are unchanged (the table in `agentcontrol_test.go`).
- Set then Get returns the same text with a stamp > 0. A second Set replaces it with a later or equal stamp. Get on
  an unknown block returns ts 0.
- Set refuses an empty block id, 1 MiB + 1 byte, `[]` and `not json`, and the stored snapshot is unchanged after each.
- `echo '{"a":1}' | wsh claudesession set` from a block stores it. Without a block it exits non-zero, naming the
  block requirement.

### Task 2: The arc mod answers a measure request
**Depends on:** none
**Files:** `claude/arc-mod/hooks/control-core.ts`, `claude/arc-mod/hooks/control-core.test.ts`, `claude/arc-mod/hooks/session-core.ts`, `claude/arc-mod/hooks/session-core.test.ts`, `claude/arc-mod/hooks/register.ts`, `cmd/wsh/cmd/claude-mod/hooks/control-core.ts`, `cmd/wsh/cmd/claude-mod/hooks/session-core.ts`, `cmd/wsh/cmd/claude-mod/hooks/register.ts`

**What to build:** when the cockpit's stream sends `{"measure":true}`, the mod gathers the session's state, builds
the snapshot below and pipes it to `wsh claudesession set` (the names Task 1 pins). It does this at once, never held
behind a turn the way a prompt is. It never sends anything into the session.

- `controlMsg` parses the measure line into `{ measure: true }`. `onControl` runs it at once.
- The gathering lives in `register.ts`. Each part (`usage` with `breakdown: "full"`, `model`, `version`, `cwd`,
  `command.list`, `settings.read({ key: "skillOverrides" })`, the config files and each `mcp.connect`) runs in its own
  try. A part that throws puts its message in `errors[<part>]` and the rest still publishes.
- Config files are read with `$.fs`. `~/.claude.json` is `$CLAUDE_CONFIG_DIR/.claude.json` when `$.env` has
  `CLAUDE_CONFIG_DIR`, else `.claude.json` under `$.env`'s `USERPROFILE` (or `HOME`). Not
  `$.session.info().configRoot`: that is the project settings folder, not home. A file that is missing or unreadable adds
  no names and logs to debug; it is not an error in the snapshot.
- The joins are pure functions in `session-core.ts`, beside the existing `*-core.ts` files, and tested with vitest:
  - **skills:** the names in `breakdown.skills.skillFrontmatter` plus every `skillOverrides` key whose value is not
    "on". Each is joined with its `command.list()` entry for the description, source and plugin. Its state is the
    override value, or "on" when it has none, and its tokens come from the breakdown when it is there. An override key
    with no `command.list()` entry is dropped.
  - **MCP server names:** the distinct `mcpTools[].serverName` values plus the config names. Match the
    `projects[...]` key to the cwd with `\` read as `/`, case-insensitively.
  - **MCP servers:** after connect, a connected server takes the `server` name connect returned, so the tool-name
    spelling and the config name of one server fold into one entry. Each tool goes under the server its `serverName`
    resolved to.
- Run `task sync:claudemod` and commit the `cmd/wsh/cmd/claude-mod/` copies with the change.

**Interfaces:** the snapshot JSON, which Task 3 parses:

```ts
type SessionSnapshot = {
    usage: { startedAt: number; context: { tokens?: number; window: number; percent?: number; breakdown?: Breakdown } };
    model: string;
    version: string; // $.session.version().version
    cwd: string;
    skills: { name: string; description: string; source: string; plugin?: string; state: "on" | "off" | "user-invocable-only"; tokens?: number }[];
    mcp: { name: string; connected: boolean; reason?: string; message?: string; tools: { name: string; tokens: number; loaded: boolean }[] }[];
    errors?: Record<string, string>;
};
// Breakdown: the engine's SessionContextBreakdown, passed through unchanged
```

**Acceptance:**
- `controlMsg('{"measure":true}')` is `{ measure: true }`. The existing text, midturn and compact cases are unchanged.
- **Skills join**, probed case: overrides `{"find-skills":"off","code-simplifier":"user-invocable-only"}`, with both
  missing from the breakdown but present in `command.list()`, yields both with those states. A breakdown skill with no
  override is "on" with its tokens. An override key absent from `command.list()` is dropped.
- **MCP names**, probed case: tools on `claude_ai_Claude_Docs`, config `mcpServers` `siem-portal`, and
  `disabledMcpServers` `["plugin:cloudflare:cloudflare","siem-portal"]` under the project key
  `C:/Users/kael02/IdeaProjects/waveterm`, with the cwd `C:\Users\kael02\IdeaProjects\waveterm`, yield those three
  names once each. A different project's key adds nothing.
- **MCP fold:** connect answering `{isConnected:true, server:"claude.ai Claude Docs"}` for `claude_ai_Claude_Docs`
  yields one connected entry named `claude.ai Claude Docs` holding that server's tools. A `disabled` answer yields
  `connected: false, reason: "disabled"` with no tools.
- `cmd/wsh/cmd/claude-mod/hooks/` matches `claude/arc-mod/hooks/` (minus tests) after `task sync:claudemod`.

### Task 3: The Session workspace tab
**Depends on:** Task 1 (the generated `RpcApi.RequestClaudeSessionCommand` / `GetClaudeSessionCommand` and the `setclaudesession` wire command the scenario publishes with)
**Files:** `frontend/app/view/agents/sessiontabmodel.ts`, `frontend/app/view/agents/sessiontabmodel.test.ts`, `frontend/app/view/agents/workspacesessiontab.tsx`, `frontend/app/view/agents/workspacemodel.ts`, `frontend/app/view/agents/workspacemodel.test.ts`, `frontend/app/view/agents/workspacepane.tsx`, `frontend/app/view/agents/renderedcomposer.tsx`, `frontend/app/view/agents/renderedview.tsx`, `frontend/app/view/agents/renderedmode.ts`, `frontend/app/view/agents/renderedmode.test.ts`, `frontend/app/view/agents/slashpanel.tsx`, `scripts/cdp/scenarios-agent-rendered.mjs`

**What to build:** the tab, and the composer route into it.

- **Tab.** `WorkspaceTab` gains `{ kind: "session"; section: SessionSection }`, keyed `session` (one per agent)
  and labelled "Session". Opening it while it is already open switches its section, as a second docs link replaces
  the shown doc.
- **Composer route.** For a Claude agent, a submitted text that `sessionSection` maps opens the tab on that section
  through `openWorkspaceTab`. It sends nothing to the terminal, does not set `pickerFlipAtom`, and clears the box as
  a send would. Every other text goes as today.
- **Not a picker any more.** `/context`, `/usage`, `/cost`, `/status` and `/mcp` are in `PICKER_COMMANDS`, so today
  both the flip in `renderedview.tsx`'s `onSubmitText` (which `useAgentComposer` calls even with a custom send) and
  the slash panel's "opens in Terminal" badge (`slashpanel.tsx`) fire for them. Fix it once, in `isPickerCommand`:
  it answers false when `sessionSection(text, harness)` maps, so the flip and the badge both drop for exactly the
  mapped texts and stay for `/mcp enable x`, pi, and the rest. `sessionSection` lives in `sessiontabmodel.ts`, which
  must not import `renderedmode.ts` (take `PI_HARNESS` from `picommands.ts`). Check that `slashpanel.tsx` and
  `renderedview.tsx` need nothing beyond it, and change them only if they do.
- **Request on open.** Opening the tab, and its Refresh button, calls `RequestClaudeSessionCommand`, then polls
  `GetClaudeSessionCommand` until a snapshot stamped at or after the request arrives, or `SESSION_ANSWER_MS` passes.
- **Sections**, a row of six with the active one marked:
  - **Context:** total vs window, with the % (from `agent.usage` when the breakdown's percentage is absent), the
    category rows (name, tokens, share) with deferred, buffer and free rows set apart, the grid drawn from `gridRows`
    with token colors, and the memory files. A memory file opens in a workspace `file` tab.
  - **Usage:** the five-hour and week bars with their reset times, from `agent.usage`. A window the session does not
    report reads "not reported", never 0%.
  - **Cost:** `costusd`, labelled "estimate".
  - **Status:** model, Claude Code version, cwd and session start.
  - **MCP:** one row per server with its state (connected, or the reason) and its tools with tokens and
    loaded/deferred.
  - **Skills:** one row per skill with its state, source or plugin, and tokens.
- **Open in terminal.** MCP and Skills each have this button. It sets `pickerFlipAtom(agent.id)` itself, then
  sends the real `/mcp` or `/skills` to the terminal. It cannot lean on `isPickerCommand`: `/skills` was never in
  `PICKER_COMMANDS`, and the bare `/mcp` no longer counts.
- **Visual states:**
  - waiting: no snapshot newer than the request yet;
  - did not answer: the request was not taken, or the time ran out. The text says the session's Arc mod did not
    answer. The last snapshot stays shown under the note;
  - ready;
  - a part's error, shown in its section from `errors[...]`.
- **Motion** (`docs/reference/motion-system.md`, all from `motiontokens.ts`):
  - the active-section marker slides (moment 9, `indicatorSlide`);
  - waiting to ready swaps through `ViewSwap`;
  - the usage bars use `barFillClass` (moment 11).
- **Colors:** existing `@theme` tokens only, mapping the engine's color names (`promptBorder`, `claude`, `warning`,
  `inactive`, ...) onto them in the model. Read `DESIGN.md` before styling.

**Interfaces:**

```ts
export type SessionSection = "context" | "usage" | "cost" | "status" | "mcp" | "skills";
export const SESSION_ANSWER_MS = 15000;
// "/context" -> "context" ... ; null for args, other commands, or a pi harness
export function sessionSection(text: string, harness: string | undefined): SessionSection | null;
export function parseSessionSnapshot(text: string): SessionSnapshot | null; // null for "" or malformed JSON
export type SessionView = "waiting" | "unanswered" | "ready";
export function sessionView(requestedAt: number, taken: boolean, snapshotTs: number, now: number): SessionView;
```

**Acceptance:**
- `sessionSection`:
  - each of the six bare commands, trimmed, maps to its section for Claude;
  - `/context foo`, `/config`, `/compact` and plain text map to null;
  - every one maps to null under `PI_HARNESS`.
- `isPickerCommand` (its table in `renderedmode.test.ts`): the five bare mapped commands are false for Claude,
  `/mcp enable x` and `/config` stay true, and pi's answers are unchanged.
- `sessionView`:
  - not taken is "unanswered";
  - taken with an older snapshot is "waiting" until `requestedAt + SESSION_ANSWER_MS`, then "unanswered";
  - a snapshot at or after the request is "ready".
- `parseSessionSnapshot` returns null for "" and for `{`, and keeps a snapshot whose `usage.context.breakdown` is
  absent.
- Opening a session tab while one is open switches its section, and the tab count stays the same (workspacemodel
  table).
- A new agent-rendered step, "rendered: session tab", publishes a fixture snapshot for P's block with
  `h.rpc("setclaudesession", …)`; the snapshot carries an `errors.mcp` entry. It then submits `/context` in P's
  Rendered composer, and checks that:
  - the Session tab opens on Context, showing the fixture's category names and the grid;
  - the view stays Rendered, with no picker flip, and the box is empty;
  - the "did not answer" note shows, since fixture agents have no stream, with the snapshot still drawn beneath it;
  - submitting `/skills` switches the same tab to Skills, where the fixture's skill set to "off" reads as off;
  - submitting `/mcp` switches to MCP, which shows the fixture's `errors.mcp` message;
  - with an `AgentControlCommand` stream opened for P's block from the page (`RpcApi.AgentControlCommand` on
    `TabRpcClient`, imported through `mod(...)` as the step's other RPC calls are), Refresh shows waiting; a second
    `setclaudesession` then shows ready, with no "did not answer" note. The stream is closed (the generator's
    `return()`) before the step ends, also when a check fails;
  - Skills' Open in terminal flips the view to Terminal.

  It takes screenshots of Context and of Skills. The existing slash panel and picker flip (`/config`) steps still pass.
