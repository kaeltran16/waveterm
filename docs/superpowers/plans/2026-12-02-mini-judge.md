# /judge: a quick check of an agent's reasoning

**Spec:** `docs/superpowers/specs/2026-12-02-mini-judge-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs judge-working judge-verdict judge-terminal judge-card`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\mini-judge\project\Pane.dc.html

## Decisions beyond the spec

- **Lifecycle reuse, not the brainstorm kind table.** The judge launches with `orchestrate.LaunchJudgingSession` on
  `RoutePin{Runtime: "claude", Model: "opus"}`, is judged lost with `orchestrate.JudgingSessionLost`, and stopped with
  `stopStageSession`, as the brainstorm judge is. It gets its own watcher (`wshserver_judge.go`), because the
  brainstorm `sessionKind` is keyed on a brainstorm file and tab meta and has one phase; bending it to two phases and a
  verdict list would couple the two judges the spec keeps apart ("No change to the brainstorm judge").
- **Usage role `mini-judge`**, labelled "Quick judge". It joins `jarvis.IsBrainstormSession` (and its two mirrors), so
  it is bookkeeping like the brainstorm judge: kept out of run lists and attention, counted under its own role and
  folded to the agent through `JudgingSession.Lead`.
- **Store: one JSON file per judge** at `<wave data dir>/judges/<claude session id>/<id>.json`, with `<id>.cut.md` (the
  cut, reused by Judge again) and `<id>.pick.md` (the pick) beside it. Keyed by the Claude session, so the cards follow
  the transcript across a reload, a restart and a resumed session in another tab. Disk is the single source of truth;
  the frontend re-lists on a `judge:update` event (data: none) scoped to the agent's block oref, the
  `memhygiene:update` precedent. No tab meta.
- **The pick is Arc's copy.** The verdict's pick text is read from the pick file the judge wrote in phase one, never from
  its phase-two report, so the judge cannot reword its pick after seeing the proposal.
- **Mid-turn.** Arc reads the agent's state (`agentsState`): while it is working, the turn since its latest prompt is
  unfinished and left out of both the cut and the judged message. An agent waiting on its own question has finished
  its turn: the judged message is that question with its options.
- **Framing dropped beyond the spec's list:** an Agent/Task call's prompt (the agent's prose to a subagent; its
  description and result stay) and TodoWrite items (the agent's plan). Thinking blocks are prose and go. All `isMeta`
  user records go (skill bodies and other injected text); sidechain records go (their results return via the Task
  result).
- **Budget: 100k tokens** (chars / 4) for the cut, leaving the judge room to read the repo. Over budget, the oldest tool
  results are replaced by a one-line "result dropped for length" note, newest kept whole; only if calls and turns alone
  still exceed it do the oldest turns go. No per-result clipping: the newest measurement is what the proposal stands on.
- **The cut goes to the judge as a file** its prompt points at, not inline: a launch prompt over the command-line limit
  moves to a file anyway (`jarvis.LaunchPrompt`), and a file lets Judge again reuse the exact cut.
- **Subject** of the judged message (the tab's "Judging the agent's proposal at 13:44: three targeted fixes") is Arc's:
  the message's first markdown heading, else its first sentence, clipped to 60 characters. It exists before any
  verdict does.
- **Judge again.** Phase one gets the same cut and the original `/judge` line; phase two gets the proposal, the earlier
  verdict, and the again line verbatim, with the rerun rule. Pushback is about the verdict, so it goes where the
  verdict is, and the judge still forms its pick blind. `/judge again` with no verdict on the session refuses.
- **Verdict shape:** `stance` (`agrees`|`partly`|`disagrees`) sets the chip's tone; `headline` is its words ("Agrees
  with one doubt", as the prototype shows); `why` is the sentence. Claims are sorted wrong, unverified, held by code.
- **Terminal view:** `/judge` starting opens the Judge view in the center as the Brainstorm board opens there; a header
  toggle (Terminal | Judge) beside the Brainstorm one returns to the terminal; a verdict landing never switches it. The
  link back to the judged message is plain text there: Terminal has no transcript to scroll.
- **Send to agent** is a server command that types the verdict, as plain text, into the agent's session and stamps
  `sentts`, so "The agent has not seen this" survives a reload and turns into "Sent to the agent".
- **A failed judge** (lost, unusable report, could not start) shows its reason in the tab and card, with Judge again.
- **The judge's own session nests under its agent** in the agent tree, as a brainstorm judge's does, but linked by its
  run's `brainstormlead` (`claude:<session id>`, set from `JudgingSession.Lead`) against the agent's session rather than
  by a tab-meta record, since this judge keeps none. It draws the existing check row, so it adds no visual state.
- **Ctrl+Shift+B covers the Judge view:** with the Judge view on, the chord closes it (the door back the spec asks
  for); otherwise it keeps today's order, brainstorm, then canvas, then the Judge view, then Terminal / Rendered.
- **No stop for a running judge.** The brainstorm judge has one because an answer makes its result moot; nothing makes
  a `/judge` moot, it ends in about a minute, and `ReviewTimeout` bounds a stuck one.

### Task 1: The judge's wire contract
**Depends on:** none
**Files:** `pkg/wshrpc/wshrpctypes_judge.go`, `pkg/wshrpc/wshrpctypes.go`, `pkg/wps/wpstypes.go`, `pkg/tsgen/tsgenevent.go`, `pkg/wshrpc/wshclient/wshclient.go`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`, `frontend/types/waveevent.d.ts`, `pkg/agentsessions/judgecut.go`

**What to build:** the RPC commands, record types and update event every other task builds on, then `task generate`;
and the transcript cut's types and signature in `pkg/agentsessions/judgecut.go`, with `CutForJudge` returning
`ErrNoFinishedTurn` until Task 2 implements it, so the session work (Task 3) and the parser (Task 2) run side by side.
No server implementation: the dispatch is by reflection, so the handlers land in Task 3.

**Interfaces:** (`JudgeCommands` joins `WshRpcInterface`)

```go
type JudgeCommands interface {
    JudgeStartCommand(ctx context.Context, data CommandJudgeStartData) (*JudgeRecord, error) // starts /judge or /judge again; the error is the line the session shows
    JudgeListCommand(ctx context.Context, data CommandJudgeListData) ([]*JudgeRecord, error) // the block's session's judges, oldest first
    JudgeSendCommand(ctx context.Context, data CommandJudgeSendData) error                   // types the verdict into the agent, stamps sentts
}
type CommandJudgeStartData struct {
    BlockId string `json:"blockid"`
    Line    string `json:"line,omitempty"`
    Again   bool   `json:"again,omitempty"`
    Earlier string `json:"earlier,omitempty"` // with Again: the verdict re-judged; empty is the newest
}
type CommandJudgeListData struct{ BlockId string `json:"blockid"` }
type CommandJudgeSendData struct {
    BlockId string `json:"blockid"`
    Id      string `json:"id"`
}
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
    Claims      []JudgeClaim     `json:"claims"` // wrong, then unverified, then held
    Alternative JudgeAlternative `json:"alternative"`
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
```

`wps.Event_JudgeUpdate = "judge:update"`, data none, published scoped to `block:<blockid>`; registered in the event
list and `tsgenevent.go`.

In `pkg/agentsessions/judgecut.go`:

```go
type JudgedMessage struct {
    Uuid, Text, Subject string
    Ts                  int64
}
type JudgeCut struct {
    Text   string // the cut as the judge reads it
    Tokens int    // len(Text)/4
    Cwd    string // the agent's working directory at the judged message
    Judged JudgedMessage
}
// ErrNoFinishedTurn: the session has no finished agent message to judge.
var ErrNoFinishedTurn = errors.New("the agent has no finished message to judge yet")
// working: the agent is mid-turn, so the turn since its latest prompt is left out.
func CutForJudge(path string, working bool, budgetTokens int) (JudgeCut, error)
```

**Acceptance:**
- `task generate` is clean and its outputs are committed: `RpcApi.JudgeStartCommand`, `JudgeListCommand`,
  `JudgeSendCommand` and the `JudgeRecord` type exist in the TS bindings, `judge:update` in `waveevent.d.ts`.
- Go builds and the Check passes.

### Task 2: The transcript cut
**Depends on:** Task 1
**Files:** `pkg/agentsessions/judgecut.go`, `pkg/agentsessions/judgecut_test.go`

**What to build:** `CutForJudge` for real: reading a Claude transcript into what the judge reads first, and the message
it judges, reusing the package's `claudeLine` parsing and its received-prompt rules. The types and signature stay as
Task 1 lands them.

**Interfaces:** `JudgeCut`, `JudgedMessage`, `ErrNoFinishedTurn` and `CutForJudge` as Task 1 lands them.

**Acceptance:**
- The cut runs from the last compaction (its summary kept, labelled as the agent's summary) or the start, to the
  judged message, exclusive of it.
- It keeps the user's turns, tool calls with their inputs and tool results (subagent results included); it drops the
  agent's text and thinking, `isMeta` and sidechain records, AskUserQuestion options (its question stays),
  Write/Edit/MultiEdit/NotebookEdit content (the path stays), an Agent/Task call's prompt (its description stays) and
  TodoWrite items.
- The judged message is the text that ended the last finished turn, or, when that turn ended on an AskUserQuestion,
  its question and options; with `working`, the turn after the latest prompt is not finished. Its subject is the
  first markdown heading, else the first sentence, at most 60 characters.
- Over `budgetTokens`, the oldest tool results are replaced by a one-line dropped note first, newest kept whole; then
  the oldest turns go. A transcript with no finished agent message returns `ErrNoFinishedTurn`.

### Task 3: The judge session: start, two phases, verdict, send
**Depends on:** Task 1 (implements `JudgeCommands` on its types and calls `CutForJudge` through its signature)
**Files:** `pkg/minijudge/minijudge.go`, `pkg/minijudge/minijudge_test.go`, `pkg/minijudge/pick-prompt.md`, `pkg/minijudge/check-prompt.md`, `pkg/minijudge/store.go`, `pkg/minijudge/store_test.go`, `pkg/wshrpc/wshserver/wshserver_judge.go`, `pkg/wshrpc/wshserver/wshserver_judge_test.go`, `cmd/server/main-server.go`, `pkg/jarvis/usage.go`, `pkg/jarvis/usage_test.go`, `pkg/workflowscan/corpus.go`, `frontend/app/view/agents/runlineage.ts`, `frontend/app/view/agents/sessionsruns.ts`

**What to build:** the backend of `/judge` end to end. `pkg/minijudge` is pure (both prompts, the record store, the
verdict check, what a watcher tick does, the verdict as the agent's message); `wshserver_judge.go` wires it:
`JudgeStartCommand` resolves the block's tab, session, transcript and agent state, cuts with a 100k budget, writes
the record and cut, and arms a watcher on a detached context that launches the Opus session in the agent's cwd under
role `mini-judge` with `Lead` set. Phase one's prompt names the cut file, the user's line and the pick path, and tells
the judge to write its pick and end its turn. When the pick file lands the watcher records `checking` and `pickts`
and types phase two into the judge's own worker block. While `picking`, a tick reads the pick file before it asks
`JudgingSessionLost`, since a judge that wrote its pick and ended its turn is idle at its prompt by design and
`idlePastGrace` would otherwise call it lost. Phase two: the proposal, on Judge again the earlier verdict and the again
line with the rerun rule (a bare request for another look changes nothing; a fact found or a reason given does), each
claim re-checked against code and data, the strongest rejected alternative argued for, and the verdict JSON written
to a report closed by `wsh jarvis complete --report`. Every record write publishes `judge:update`. Startup resumes a
`picking` or `checking` record's watcher, failing one that never launched. `UsageRole_MiniJudge = "mini-judge"`
joins `IsBrainstormSession`, the `workflowscan` mirror and the frontend's `isBrainstormSession`; `runlineage.ts` exports
`MINI_JUDGE_ROLE` and `STAGE_LABELS` labels it "Quick judge".

**Acceptance:**
- A second `/judge` while one of the session's judges is `picking` or `checking` errors with a line saying a judge is
  still reading and writes no record; a non-claude agent and `ErrNoFinishedTurn` refuse with their own line.
- Phase two is sent only after the pick file exists, once; the stored verdict's pick text is the pick file's; a
  `picking` judge idle at its prompt with its pick written is not failed as lost.
- A report that is not the one JSON object, has a stance, direction or claim status outside its enum, or an empty
  headline, why, claim or argument fails the judge with the reason; claims are stored wrong, unverified, held.
- A lost session (`JudgingSessionLost`) fails the record with its reason; a restart resumes a launched judge and
  fails an unlaunched one.
- `JudgeListCommand` returns the session's records oldest first, surviving a restart; `JudgeSendCommand` delivers the
  verdict text to the agent's block and stamps `sentts`; `/judge again` with no verdict refuses.
- Judge again reuses the earlier record's cut and judged message.

### Task 4: `/judge` in a Claude session
**Depends on:** Task 1 (calls the generated `JudgeStartCommand`)
**Files:** `cmd/wsh/cmd/wshcmd-judge.go`, `cmd/wsh/cmd/wshcmd-judge_test.go`, `claude/arc-mod/hooks/judge-core.ts`, `claude/arc-mod/hooks/judge-core.test.ts`, `claude/arc-mod/hooks/register.ts`, `cmd/wsh/cmd/claude-mod/hooks/judge-core.ts`, `cmd/wsh/cmd/claude-mod/hooks/register.ts`

**What to build:** `wsh judge [again] [line...]` sends `JudgeStartCommand` for the calling block and prints one line
(started, or the server's refusal on stderr with a non-zero exit). The arc mod registers `/judge` with `$.command.register`
(`immediate: true`, so it runs mid-turn; an argument hint naming `again`) and serves it with a `command.run` hook that
runs `wsh judge` and returns its line as the command's text, so the command never reaches the agent. `task
sync:claudemod` copies are committed.

**Acceptance:**
- `judge-core` maps `""`, `"look at the bench"`, `"again"` and `"again it was 5 of 15"` to the wsh args, and a wsh
  result (exit 0 or not) to the text shown.
- `wsh judge again <line>` sends `Again: true` with the line; `wsh judge <line>` sends the line.
- `task check:claudemod` passes.

### Task 5: The Judge tab and the Terminal Judge view
**Depends on:** Task 1 (lists with `JudgeListCommand`, re-lists on `judge:update`)
**Files:** `frontend/app/view/agents/judgestore.ts`, `frontend/app/view/agents/judgemodel.ts`, `frontend/app/view/agents/judgemodel.test.ts`, `frontend/app/view/agents/judgeverdict.tsx`, `frontend/app/view/agents/judgepane.tsx`, `frontend/app/view/agents/workspacemodel.ts`, `frontend/app/view/agents/workspacemodel.test.ts`, `frontend/app/view/agents/workspacepane.tsx`, `frontend/app/view/agents/agentpanes.ts`, `frontend/app/view/agents/agentpanes.test.ts`, `frontend/app/view/agents/agentsurface.tsx`, `frontend/app/view/agents/agentheader.tsx`, `frontend/app/store/keybindings/bindings.ts`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-judge.mjs`, `scripts/cdp/scenarios.mjs`

**What to build:** a per-agent store of the session's judge records, and the Judge pane that draws the newest one, as
the Pane and Judging boards show. Working: "Judging the agent's proposal at HH:MM: <subject>", the two steps (forming
its own pick from your turns and the tool output, with the cut's tokens; checking the proposal and its claims) with
the active one's clock, "Judge Opus · <elapsed>", and the note that the agent does not see the judge. Landed, in
order: the headline chip and the why, the "On the agent's proposal at HH:MM: <subject>" line, its own pick tagged
Same or Different direction, the claims under their count ("1 unverified · 2 held"), the strongest alternative argued
for, and Send to agent and Judge again with "The agent has not seen this" (after a send, "Sent to the agent"). Failed:
the reason and Judge again. `judgeverdict.tsx` holds the working and verdict bodies so the transcript card (Task 6)
draws the same ones. `{ kind: "judge" }` joins `WorkspaceTab` and `"judge"` joins `PaneKind`: a judge starting opens
the tab active in Rendered and the center Judge view in Terminal (header toggle Terminal | Judge); a verdict landing
while another tab is active joins it behind with the unseen dot and switches nothing; a reload opens nothing on its
own. `agent:view-chord` (Ctrl+Shift+B) closes the Judge view while it is on, and otherwise opens it after brainstorm
and canvas, as the header says; `docs/keyboard-shortcuts.md` follows. State changes and moments: working to landed or failed trades views with `ViewSwap`'s fade, as the brainstorm
card trades; a step finishing draws its check (16); the active step's dot pulses (7); the unseen dot is the pane's
existing one; Send's note changing flashes (14).

**Interfaces:** `judgeRecordsAtom(agentId)` (records oldest first), `JudgeWorking` and `JudgeVerdictBody` in
`judgeverdict.tsx`, both taking the record and an optional `onOpenJudged` for the link back.

**Acceptance:**
- `judgemodel` decides the step shown per state, the claims' order and count label, the chip tone per stance, which
  record the pane shows (newest), and the open/unseen transition per start, land and reload.
- Scenario `judge-working` (seeded records through a `judgelist` stub on `TabRpcClient`, as
  `scenarios-brainstorm-judge.mjs` stubs `brainstormjudgestop`): the Judge tab active with the subject line, step one
  active with its tokens and clock and its dot on the pulse driver (moment 7), step two pending (the Judging board).
- Scenario `judge-verdict`: the landed verdict in the tab in the order above, with Send to agent and Judge again (the
  Pane board); a step where the verdict lands while Diff is active leaves Diff active and dots the Judge tab; clicking
  Send to agent calls `judgesend` and the note turns to "Sent to the agent"; clicking Judge again calls `judgestart`
  with `again` and that record's id; a seeded `failed` record shows its reason and Judge again in the tab.
- Scenario `judge-terminal`: in Terminal view a starting judge opens the Judge view in the center, the header toggle
  returns to the terminal, and Ctrl+Shift+B toggles the Judge view back and forth.

### Task 6: The transcript card
**Depends on:** Task 5
**Files:** `frontend/app/view/agents/judgecard.tsx`, `frontend/app/view/agents/judgemodel.ts`, `frontend/app/view/agents/judgemodel.test.ts`, `frontend/app/view/agents/judgeverdict.tsx`, `frontend/app/view/agents/judgepane.tsx`, `frontend/app/view/agents/renderedview.tsx`, `frontend/app/view/agents/narrationtimeline.tsx`, `frontend/app/view/agents/permissionmodel.ts`, `frontend/app/view/agents/permissionmodel.test.ts`, `scripts/cdp/scenarios-judge.mjs`

**What to build:** each record's card in the Rendered transcript, anchored at its `askedts` by the rule
`anchorMarks` uses for permission marks (before the first entry stamped after it), with the timeline's marks able to
draw a node, each card subscribing to its own record so a clock tick does not relayout the timeline. The newest card
is one row while the Judge tab is on screen ("Judge · Forming its own pick 0:42 · Shown in the Judge tab", or the
headline chip and "Shown in the Judge tab"), and the full verdict body (Task 5's) while another tab is selected or
the pane is collapsed; an older card folds to one row, which opens in place. The link back on the verdict, in the
card and the tab, scrolls the transcript to the judged message (by `judgedts`). Moments: row to full card grows in
place (15), a fold opening (6b).

**Acceptance:**
- `judgemodel` decides card mode (row, full, folded) from the record's place and whether the Judge tab is shown, and
  the anchor of a card older than every loaded entry (dropped, as marks are).
- Scenario `judge-card`: with the Judge tab active the card after `/judge` is one row (the Pane and Judging boards);
  with Diff selected it shows the full verdict in place (the Main board), and with the pane collapsed too; a second
  record folds the first to one row, and clicking the folded row opens it in place (moment 6b); a seeded `failed`
  record's card shows its reason and Judge again; the link back scrolls the judged message into view.

### Task 7: The judge's session nests under its agent
**Depends on:** Task 3 (uses `MINI_JUDGE_ROLE` and the run's `brainstormlead` it sets)
**Files:** `frontend/app/view/agents/agenttreemodel.ts`, `frontend/app/view/agents/agenttreemodel.test.ts`, `frontend/app/view/agents/runlineage.ts`

**What to build:** in the agent tree, a `mini-judge` session's row nests under the agent whose Claude session its
run's `brainstormlead` names (`claude:<session id>`, the agent's session read from its transcript path), as the
brainstorm judge's nests by its tab-meta record, drawn as the existing check row with its role and a state from the
run (working: reading; done with a report: answered; cancelled or blocked: failed). It becomes a plain row once that
agent's tab is gone. No new view or visual state: the check row is today's.

**Acceptance:**
- The table of `buildAgentTree` cases in `agenttreemodel.test.ts` gains: a judge session nests under the agent whose
  session its run names, with role `mini-judge` and each state; two judges of one agent both nest; a judge whose
  agent is gone is a plain row.
