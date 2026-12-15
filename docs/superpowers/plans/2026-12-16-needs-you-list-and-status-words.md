# One needs-you list and one set of status words

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-16-needs-you-list-and-status-words-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/jarvis ./pkg/jarvisstate ./pkg/agentask ./pkg/remotemode ./pkg/orchestrate ./pkg/wshrpc/... ./cmd/wsh/cmd`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs needs-you status-words brief-act hub-waiting hub-runs auto-hub auto-tile cockpit-thumbs lead-tile agent-tree agent-header agent-workers conductor-tree workspace-run sessions-list-states project-overview brainstorm-run-landed`

Rules for every task:

- The spec decides the words and whose a wait is. Findings are in `C:/Users/kael02/IdeaProjects/waveterm/.superpowers/ux-scan/`
  (`w1..w4/report.md`, by id). They were found on an older build: check each on this tree first, and report the ones gone.
- A run on the same main owns `pkg/conductor`, `pkg/effortauto`, the close dialog, `autonomyBand`, and `lineOf` and the controls
  of the Conductor tab. Do not edit those.
- Old records read unchanged: every new stored or wire field is optional.
- No new design tokens. Tones map to the `@theme` tokens the surface already uses.
- A visual change gets a scenario step seen failing without the change and passing with it. Run a scenario with
  `ARC_FINAL_OUT=<mktemp dir> node scripts/cdp/final-verify.mjs <scenario>`, one app at a time, only with 6 GB free. A step waits
  on a condition with a deadline, never a fixed sleep.
- A task that edits `agentsviewmodel.ts`, `shelltasks.ts` or another source of `task sync:remoteweb` runs it and commits the bundle.
- Any file your change makes stale beyond your Files line (a test, a scenario that asserts an old word) is yours to fix, unless a
  task running beside yours lists it; then say so in your report.

### Task 1: brief-act's two stale steps pass again
**Depends on:** none
**Model:** claude-sonnet-5-5
**Files:** `scripts/cdp/scenarios-brief-act.mjs`
The app is right in both; only the script changes.
- Step 27 presses Stop and never answers the Cancel run dialog, which always shows now. Its `button(dialog(), …)` click comes
  after a fixed 300 ms: wait for the dialog, confirm it, then read the toast.
- Step 22 presses Answer for `tab-review-asker`, which only Hub's fixture holds, while Answer (`openAsk`, `jumpToAgent`) looks the
  agent up in the live roster. Put the agent in the dev roster for the step and take it out after, as step 36 does.

Acceptance: both steps pass in a `brief-act` run, the other steps keep their results, and step 36 still proves its own open.

### Task 2: The list's wire contract
**Depends on:** none
**Model:** claude-sonnet-5-5
**Files:** `pkg/jarvis/attentionagent.go`, `pkg/wshrpc/wshrpctypes_channels.go`, `frontend/types/gotypes.d.ts`
Types and constants only, so the server and the window can be built side by side. Nothing raises the new kinds yet.
- Kind constants in `pkg/jarvis`, with a comment giving each one's key, text and action (keys stable across polls):

| Kind | Key | Text | Action |
|---|---|---|---|
| `agent-permission` | `permission:<block oref>` | what is asked, in one line: "Allow this command? git commit -m …", "Allow an edit to main.go?" | Answer |
| `agent-trust` | `trust:<block oref>` | "Claude asks whether you trust this folder"; the folder in `Why` | Open |
| `agent-dialog` | `dialog:<block oref>` | "Waiting at a prompt in its terminal" | Open |
| `chunk-blocked` | `chunk:effort:<oid>:<label>` | the chunk's label; `Source` the initiative's title, `Why` what it needs | Open |

- The three agent kinds always set `ORef` to `tab:<id>`, and take channel, run, source and initiative as an ask does.
- `AttentionItem` gains `Checkout bool json:"checkout,omitempty"`: on a `run-land-held` item, only the checkout holds the land. The
  comment on `LeadHas` says it covers every way a dag blocks.

Acceptance: `task generate` is clean, and the packages build.

### Task 3: The words, in one module and one reference
**Depends on:** none
**Model:** claude-opus-5-5
**Files:** `frontend/app/view/agents/statuswords.ts`, `frontend/app/view/agents/statuswords.test.ts`, `frontend/app/view/agents/runlineage.ts`, `frontend/app/view/agents/runlineage.test.ts`, `frontend/app/view/agents/runmodel.test.ts`, `frontend/app/view/agents/runstrip.test.ts`, `frontend/app/view/agents/brainstormrunmodel.test.ts`, `frontend/app/view/agents/projecthistorymodel.test.ts`, `frontend/app/view/agents/projectnowmodel.test.ts`, `frontend/app/view/agents/workspaceruntabmodel.test.ts`, `frontend/app/view/jarvis/peek/peekrunmodel.test.ts`, `docs/reference/status-words.md`, `docs/README.md`
Spec part 2. Pure, no React, and nothing draws it yet. The surface tasks import exactly this:

```ts
export type WordTone = "working" | "warning" | "error" | "success" | "muted";
export type WaitOwner = "you" | "lead" | "conductor";
export type AgentStanding = "asking" | "your-turn" | "watching" | "working" | "idle";
export type RunWordKey =
    | "planning" | "reviewing-plan" | "plan-review-failed" | "plan-to-approve" | "running" | "blocked" | "stopped"
    | "verifying" | "final-failed" | "wrapping-up" | "landing" | "land-held" | "landed" | "done" | "failed" | "cancelled";
// what a run's word is read from; a surface passes what it has loaded
export type RunFacts = { mode?: string; status?: string; land?: RunLand; dag?: TaskGroup; final?: FinalStage; stopped?: StoppedAgent | null };
export function runFacts(run: Run, dag?: TaskGroup, digest?: DagStatusDigest): RunFacts;
export function runInfoFacts(run: RunInfo): RunFacts;
export function runWord(f: RunFacts): { key: RunWordKey; text: string; tone: WordTone };
// "blocked · lead has it", "land held · waits on you"; the plain word with no owner
export function ownedWord(text: string, owner: WaitOwner | null): string;
// not finished: no end status yet, or its land still pending or held and not dismissed
export function runUnfinished(run: { status?: string; land?: RunLand }): boolean;
// Hub's rule: unfinished, and not quiet for seven days unless it needs you
export function runLive(run: Run, now: number, needsYou: boolean): boolean;
export const STANDING_WORDS: Record<AgentStanding, { text: string; tone: WordTone }>;
export function taskEndWord(task: TaskNode): { text: string; tone: WordTone }; // an ended worker
export function chunkWord(status: string): { text: string; tone: WordTone };
export function chunkCount(e: { done: number; total: number; chunks?: { status: string }[] }): { done: number; total: number };
export function sentence(text: string): string; // the first letter capitalized
```

- A stage the gate holds keeps its own "waiting for CPU" text under the `verifying` key.
- `RunInfo` gains `mode`, and `runProgress` counts merged tasks (done ones where the plan merges nothing; skipped counts as
  settled), so every reader of it agrees. (W1-50)
- `docs/reference/status-words.md` lists each word, what it means, its tone and who may act, and says where a new surface gets it.
  It also says where the needs-you list is decided. `docs/README.md` names it under `reference/`.

Acceptance: one table per function, one row per state in the spec, an old record with the new fields missing included. Existing
tests change only where a count or word is meant to.

### Task 4: The server's list names every wait, and says what a lead has
**Depends on:** Task 2
**Model:** claude-opus-5-5
**Files:** `pkg/jarvis/attention.go`, `pkg/jarvis/attentionagent.go`, `pkg/jarvis/attentionagent_test.go`, `pkg/jarvis/attentioninitiative.go`, `pkg/jarvis/attentioninitiative_test.go`, `pkg/jarvis/attention_test.go`, `pkg/jarvis/attention_dag_test.go`, `pkg/jarvis/attention_ask_test.go`, `pkg/jarvis/attention_ledger_test.go`, `pkg/jarvis/claudetrust.go`, `pkg/jarvis/claudetrust_test.go`, `pkg/orchestrate/wake.go`, `pkg/remotemode/waiting.go`, `pkg/remotemode/waiting_test.go`, `cmd/wsh/cmd/wshcmd-runs.go`, `cmd/wsh/cmd/wshcmd-runs_test.go`
Spec decisions 2, 3, 6 and 7. W3-7, W2-22, W2-5, W3-2, W2-18, W1-20, W1-56.

Raises what Task 2 names.
- The agent kinds are the human's whoever started the agent. `WaitingSince` is when the prompt was raised, the process started, or the report came.
- An agent gives one item: an ask, else permission, else trust, else dialog. A lead-owned ask of a plan task still gives none.
- Trust reads Claude's config only while some live claude agent has reported nothing since its process started. A config that
  cannot be read raises nothing. The item goes on the first poll after the config changes or the agent reports.
- `chunk-blocked` covers the initiatives Hub's ledger lists (not archived, not done), oldest first, after the other kinds.
- `LeadHas` is set on every `dag-blocked` item whose lead is not down and has not forwarded the failure, with text that gives no
  hand commands. A dag whose lead is down, or whose failure was forwarded, keeps today's text.
- `Checkout` is set when a dirty or busy checkout is the only thing holding the land.
- The list stays inside `getattention`'s 5 s budget and reads through the Shared store readers. `pkg/jarvis` cannot import
  `pkg/orchestrate`; move `LatestAgentStatus` down if you need it.
- The phone's waiting list and pushes leave out the three agent kinds (it draws its own) and every `LeadHas` item.
  `wsh runs attention` marks a lead's item as the lead's.

Acceptance: table tests cover each kind with its precedence, a trusted and an untrusted folder, a dead process, `LeadHas` for each
way a dag blocks, and the phone's filter.

### Task 5: An answered permission prompt moves the agent on at once
**Depends on:** none
**Model:** claude-opus-5-5
**Files:** `pkg/agentask/permission.go`, `pkg/agentask/permission_test.go`, `pkg/wshrpc/wshserver/wshserver_permission.go`, `pkg/wshrpc/wshserver/wshserver_permission_test.go`, `pkg/wshrpc/wshserver/wshserver_blocks.go`, `pkg/wshrpc/wshserver/wshserver.go`
Spec decision 5. W2-24.
- **What an answer publishes:** `working` after an allow, `idle` after a refusal, with the last report's agent, transcript, session and
  mode and no hook. With several requests queued, only the last one answered publishes.
- **The path is `publishEvent`**, never the broker directly, so the status runs what a reported one runs. The `idle` therefore ends the
  turn: a worker's notice is owed and sent, a lead's held wakes are delivered, its send-back lock opens. Claude's own idle, about a minute
  later, then changes nothing. `agentask` cannot import `wshserver`, and the phone calls `DeliverPermission` too, so hand it the
  publisher.
- **Keys typed in the terminal** (`ControllerInputCommand`, for a block with a request waiting):

  | Input | Read as |
  |---|---|
  | `1` | allow |
  | Enter, with no other key sent to the block since the request was raised | allow |
  | a lone Escape byte | refuse |
  | anything else: another digit, an arrow's sequence, Enter after one, text, a paste | unknown: publish nothing, keep the request for Claude's next report |

  The keys always reach the terminal, whatever is made of them.
- **The registry's removal is the one arbiter.** Whoever removes the request publishes; a card, phone or key that finds it gone publishes
  nothing. A request dropped because its block closed or its session ended publishes nothing.
- `AskUserQuestion` requests are left out: their ask has its own path.

Acceptance: a table over input bytes, earlier keys and queue length; a card answer racing a typed key publishes once; a refusal for an
agent's worker owes its parent one notice, also after Claude's later idle; a refusal for a lead delivers a held wake; a block closed with
two requests queued publishes nothing.

### Task 6: A chunk with work attached is active, and an unlanded run stays in Hub's ledger
**Depends on:** none
**Model:** claude-sonnet-5-5
**Files:** `pkg/jarvis/effortops.go`, `pkg/jarvis/effortops_test.go`, `pkg/jarvisstate/jarvisstate.go`, `pkg/jarvisstate/jarvisstate_test.go`
- `attachWork` on a `pending` chunk makes it `active`, with the trail note `advance` writes. Every other status stays. Detaching
  changes no status. (W2-12)
- `ActiveWork` keeps a done run whose land is pending, or held and not dismissed, and names a run by its `Title` when it has one,
  else its goal. (W1-32, W1-14)

Acceptance: table tests for each chunk status at attach, and for each land state in `ActiveWork`.

### Task 7: The window's contract: one list, each agent's standing
**Depends on:** Task 2 (the generated item type and the new kinds it names), Task 3 (`WaitOwner`, `AgentStanding`, `STANDING_WORDS`)
**Model:** claude-opus-5-5
**Files:** `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/agents/cockpitsessionstore.ts`, `frontend/app/view/agents/cockpitsessionstore.test.ts`, `frontend/app/view/agents/attentionpoller.tsx`, `frontend/app/view/agents/agents.tsx`, `frontend/app/view/agents/agentsviewmodel.ts`, `frontend/app/view/agents/agentsviewmodel.test.ts`, `frontend/app/view/agents/liveagents.ts`, `frontend/app/view/agents/workspaceruntasks.tsx`, `frontend/app/view/agents/cockpitleadfootermodel.ts`, `frontend/app/view/agents/cockpitleadfootermodel.test.ts`, `frontend/app/view/agents/cockpitzoommodel.ts`, `frontend/app/view/agents/cockpitzoommodel.test.ts`, `pkg/remotemode/web/static/projectors.js`, `pkg/remotemode/web/static/markdown.js`, `pkg/remotemode/web/static/tokens.css`, `scripts/cdp/scenarios-needs-you.mjs`, `scripts/cdp/scenarios-status-words.mjs`, `scripts/cdp/scenarios.mjs`, `scripts/cdp/scenarios-cockpit-thumbs.mjs`
Spec decisions 1, 3 and 4. W3-7, W2-22. The exports every surface task builds on, from `cockpitsessionstore.ts`:
- `needsYouAtomFor(model)`: today's `outwardAttentionAtomFor` renamed, one item per agent. `attentionAtom` stays the raw server list,
  which the poll and the dev seams (`petstore.ts`, the dev items key, `scenarios-cockpit.mjs`) write and only this store reads.
- `standingsAtomFor(model)`: `Record<agentId, AgentStanding>` for every roster agent: a session's from its tile's state, or `idle` on the
  Idle line; a run's member, or an agent another agent started, never `your-turn`.
- `tileWaitsAtomFor(model)`: `Record<sessionTabId, OutwardItem[]>`, each session's own items for now; Task 8 adds the rest.
- `RunWait` carries its `item`, its `owner` may be `lead`, and `leadHas` goes. A `LeadHas` item is the lead's, with no clock yet (Task 8).
  `workspaceruntasks.tsx` reads the item off the wait, not `attentionAtom`.

The roster: `waiting` reads `asking` in `agentVMFromInput`, whose comment is now wrong; an agent with an open permission request
(`AskUserQuestion`'s aside) or named by an agent item does too, with no wait for a poll. `atPrompt` stays.

Register two new scenarios, each with a first step the tasks after this extend: `needs-you` (an agent whose permission request opens
reads asking in the tree, header and Cockpit) and `status-words` (one idle agent's standing). Motion: a state word changes at once, as
today.

Acceptance: table tests for each sort of agent's standing and for an item in a conducted run, where the three agent kinds are the
user's; the `needs-you` step fails on the old code.

### Task 8: Who has each wait, the badges, Ctrl+P and the avatar
**Depends on:** Task 7
**Model:** claude-opus-5-5
**Files:** `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/agents/cockpitsessionstore.ts`, `frontend/app/view/agents/cockpitsessionstore.test.ts`, `frontend/app/view/agents/attentionstore.ts`, `frontend/app/view/agents/attentionstore.test.ts`, `frontend/app/view/agents/attentionpopuptarget.ts`, `frontend/app/view/agents/attentionpopuptarget.test.ts`, `frontend/app/view/agents/navrail.tsx`, `frontend/app/cockpit/command-palette.tsx`, `frontend/app/cockpit/palette-needs.ts`, `frontend/app/cockpit/palette-needs.test.ts`, `frontend/app/cockpit/palette-items.ts`, `frontend/app/cockpit/palette-items.test.ts`, `frontend/app/view/jarvis/petview.tsx`, `frontend/app/view/jarvis/petpeek.tsx`, `frontend/app/view/jarvis/petpeekmodel.ts`, `frontend/app/view/jarvis/petpeekmodel.test.ts`, `frontend/app/view/jarvis/petacts.ts`, `frontend/app/view/jarvis/petacts.test.ts`, `frontend/app/view/jarvis/petsignals.ts`, `frontend/app/view/jarvis/petsignals.test.ts`, `scripts/cdp/scenarios-needs-you.mjs`, `scripts/cdp/scenarios-cockpit.mjs`, `scripts/cdp/scenarios-jarvis.mjs`
Spec decisions 6 to 9 and 11. W2-7, W2-18, W2-20, W2-41, W2-43, W1-20, W1-56, W1-60, W3-8.

Whose a wait is:

| Item | Owner |
|---|---|
| `agent-permission`, `agent-trust`, `agent-dialog`, with a run or not | you, at once |
| `LeadHas` | the lead while it works or has a shell task or subagent running, or has been idle under five minutes; then you. Never the conductor. A lead not in the roster counts as idle |
| `run-land-held` with `Checkout` | you, at once |
| every other run item | today's rule (the conductor's track, then you) |
| an item with no run | you |

- The lead's clock is the conductor's (`stepWait`), with a sentence of its own for the card, the note and the popup.
- `tileWaitsAtomFor` gives a session its own items, those of agents it started at any depth, and its initiative's check-in. A nav badge
  counts what decision 9 gives its surface, and the two add up to the list.
- The list reloads on a permission, ask or run event, at most once a second, beside the poll.
- Ctrl+P's Needs you lists the new kinds in its groups and opens the agent, or the initiative at its chunk; its run rows read
  `runWord`.
- The avatar reads the same list: `actsForAttention` opens the agent for an agent item (with a run or not), the initiative for a
  `chunk-blocked` one and a brainstorm's own target, and `petSignalsFrom` counts the agent kinds with the asks.
- A turn that starts clears a session's dismissal.

`needs-you` gains one step per case, checking the badges, Ctrl+P's rows and the agent's state agree: a permission prompt, a trust prompt,
a blocked chunk, a kickoff that waits, a failed final stage its lead is on, the same after the lead's five minutes, a working agent off the
Idle line, and an agent item and a blocked chunk opened from the avatar's panel. An item whose run is not loaded stays pending until the
next fetch, so check `jarvis-avatar-faults` and `jarvis-peek`, which inject items for runs that do not exist. Motion: a badge and a state
word change at once, as today.

Acceptance: table tests for every row above, the badge split, the reload throttle and the Idle line; the permission, kickoff, chunk,
failed-final and avatar steps fail on the old code.

### Task 9: The Cockpit's tiles and counts
**Depends on:** Task 8
**Model:** claude-opus-5-5
**Files:** `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/agents/cockpitsessionstore.ts`, `frontend/app/view/agents/cockpitsessionstore.test.ts`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `frontend/app/view/agents/cockpitsurface.tsx`, `frontend/app/view/agents/cockpitzoom.tsx`, `frontend/app/view/agents/conductortile.ts`, `frontend/app/view/agents/conductortile.test.ts`, `frontend/app/view/agents/cockpitconductorfooter.tsx`, `frontend/app/view/agents/cockpitconductorfootermodel.ts`, `frontend/app/view/agents/cockpitconductorfootermodel.test.ts`, `frontend/app/view/agents/cockpitleadfooter.tsx`, `frontend/app/view/agents/cockpitleadfootermodel.ts`, `frontend/app/view/agents/cockpitleadfootermodel.test.ts`, `frontend/app/view/agents/cockpittilefooter.tsx`, `frontend/app/view/agents/initiativeoverviewmodel.ts`, `frontend/app/view/agents/initiativeoverviewmodel.test.ts`, `frontend/app/view/jarvis/hubtimelinemodel.ts`, `frontend/app/view/jarvis/hubtimelinemodel.test.ts`, `scripts/cdp/scenarios-auto-tile.mjs`, `scripts/cdp/scenarios-cockpit-thumbs.mjs`, `scripts/cdp/scenarios-cockpit-polish.mjs`, `scripts/cdp/scenarios-lead-tile.mjs`, `scripts/cdp/scenarios-hub-timeline.mjs`
- A tile whose agent's worker waits on you reads asking and says which worker asks what, with a button that opens the worker at its
  question, in the place the check-in's card has. (W2-43) A tile on a permission, trust or dialog item says what it waits for in place
  of a moving progress line. (W2-22, W3-2)
- A conductor's tile shows "Waiting for CPU" only when nothing of it works; with a run or agent at work it reads Working.
- `runStage` and `runLineFace` take their words from `runWord` and `ownedWord`, so footers, the initiative's run lines and Hub's
  timeline change with them. In `initiativeoverviewmodel.ts` and `hubtimelinemodel.ts` change only the agent words and what `runLineFace` gives. (W1-11, W1-19,
  W1-21, W2-41)
- Tile chips use `STANDING_WORDS`. A lead's tile is named by its run's title. (W1-14) Chunk counts use `chunkCount`.
- "Runs in Hub: N live" counts `runLive`. (W4-5)

Scenario steps, each failing on the old code: `auto-tile`, a conductor whose worker asks, and one at work with a start refused;
`cockpit-thumbs`, an agent at a permission prompt, a failed final stage its lead has, and the Hub link leaving out an eight-day-old
run; `lead-tile`, a planning run and one whose lead wraps up. Motion: the worker's card uses the check-in card's reveal (6b), the chip
switches at once (18).

### Task 10: Hub's chip, tray, rows and history
**Depends on:** Task 1, Task 6 (its ledger keeps unlanded runs and names them by title), Task 7 (`needsYouAtomFor`, `standingsAtomFor`)
**Model:** claude-opus-5-5
**Files:** `frontend/app/view/jarvis/briefsurface.tsx`, `frontend/app/view/jarvis/briefingmodel.ts`, `frontend/app/view/jarvis/briefingmodel.test.ts`, `frontend/app/view/jarvis/briefwaitingtray.ts`, `frontend/app/view/jarvis/briefwaitingtray.test.ts`, `frontend/app/view/jarvis/briefwaiting.tsx`, `frontend/app/view/jarvis/briefpeek.ts`, `frontend/app/view/jarvis/briefpeek.test.ts`, `frontend/app/view/jarvis/briefnav.ts`, `frontend/app/view/jarvis/briefnav.test.ts`, `frontend/app/view/jarvis/briefrunrows.ts`, `frontend/app/view/jarvis/briefrunrows.test.ts`, `frontend/app/view/jarvis/briefruns.tsx`, `frontend/app/view/jarvis/briefrows.ts`, `frontend/app/view/jarvis/briefrows.test.ts`, `frontend/app/view/jarvis/briefqueueactions.ts`, `frontend/app/view/jarvis/briefqueueactions.test.ts`, `frontend/app/view/jarvis/briefbehindline.test.ts`, `frontend/app/view/jarvis/briefingfixtures.ts`, `frontend/app/view/jarvis/effortmodel.ts`, `frontend/app/view/jarvis/effortmodel.test.ts`, `frontend/app/view/jarvis/autonomymodel.ts`, `frontend/app/view/jarvis/autonomymodel.test.ts`, `frontend/app/view/jarvis/peek/peekrunmodel.ts`, `frontend/app/view/jarvis/peek/peekrunmodel.test.ts`, `scripts/cdp/scenarios-brief-act.mjs`, `scripts/cdp/scenarios-hub-waiting.mjs`, `scripts/cdp/scenarios-hub-runs.mjs`, `scripts/cdp/scenarios-hub-shared.mjs`, `scripts/cdp/scenarios-auto-hub.mjs`, `scripts/cdp/scenarios-motion-brief.mjs`
- The queue is built from `needsYouAtomFor` alone. A `chunk-blocked` item keeps its row, acts and settle key (`chunkKey`), joined to
  its initiative's card; the client-side chunk leg and the tray's "runs the queue leaves out" leg go. Before removing the second, show
  by test that every run it could list has an item or a lead holding it.
- A kickoff or brainstorm item opens its agent's brainstorm as its popup does, a permission, trust or dialog item its agent. (W2-7)
- Blocked records stay as the tray's last group, outside the chip's count and "oldest".
- A run's row reads `runWord`, with `ownedWord` when something holds it; an agent's row its standing. A run whose land is held stays a
  live row. Its button says Cancel, its end cancelled. (W1-11, W1-19, W1-21, W1-24, W1-32, W1-40, W2-41)
- History's run lines and a record's run rows (`briefpeek.ts`) read `runWord`, and a run is named by its title. (W1-14)
- Row counts use `chunkCount`. (W2-14) In `autonomymodel.ts` change only the row's two state words, `asleep` and `queued`, and the
  four-character ids `chunkWorkers` writes (eight). (W4-7, W2-13)

Scenario steps, each failing on the old code: `hub-waiting`, a kickoff and a permission prompt in the tray with the chip counting
them, and a failed final stage its lead has in neither; `hub-runs`, a planning run, one wrapping up and one with a held land;
`auto-hub`, an asleep and a queued initiative; `brief-act`, a planning run's line in History and the run row on a record's tab, which its
steps already open. (Task 1 is a dependency only because both edit that file.) Motion: a row entering or leaving the tray keeps today's entrance and reflow (1, 2).

### Task 11: The run's page
**Depends on:** Task 7
**Model:** claude-opus-5-5
**Files:** `frontend/app/view/agents/workspaceruntab.tsx`, `frontend/app/view/agents/workspaceruntabmodel.ts`, `frontend/app/view/agents/workspaceruntabmodel.test.ts`, `frontend/app/view/agents/workspaceruntasks.tsx`, `frontend/app/view/agents/workspacerundone.tsx`, `frontend/app/view/jarvis/runsheetmodel.ts`, `frontend/app/view/jarvis/runsheetmodel.test.ts`, `scripts/cdp/scenarios-workspace-run.mjs`, `scripts/cdp/workspace-run-fixture.mjs`
- The head's state is `runWord`, so Done shows only once the run is finished, and Live goes. (W1-20, W1-21, W1-32)
- A finished run's body says "what landed" only when it landed; else the same commits under "what it built".
- The wait card says whose it is (lead, conductor or you) and why, the failure's own line included (W1-56). A held land's card shows
  the item's `Why`, which says whether it goes by itself, and Retry land, Fix with agent and Dismiss: the pet's acts for the item
  (`actsForAttention`, `runAct`), with the refusal shown in place. A failed final stage's hold offers no Retry land, as the tray's
  does not. (W1-31)
- The head offers Cancel run while the run is unfinished and not already landing, through `confirmCancelRun`. (W1-24)
- A cancelled run's Final verification reads "did not run", and the facts line names the branch it leaves when one is left. (W1-40)
- The Final row's word is the stage's word, then the step it is at, the end review included. (W1-19)

Scenario steps in `workspace-run`, each failing on the old code: a failed final stage the lead has, a lead wrapping up, a held land
with its three acts and one refused, and a cancelled run. Motion: the card opens and folds with 6b and recolors with 14, the word
cross-fades, a refusal shakes (13).

### Task 12: The Agent tree, the header and the session line
**Depends on:** Task 7
**Model:** claude-opus-5-5
**Files:** `frontend/app/view/agents/agents.tsx`, `frontend/app/view/agents/agentstateview.ts`, `frontend/app/view/agents/agentstateview.test.ts`, `frontend/app/view/agents/agentheader.tsx`, `frontend/app/view/agents/sessionfacts.tsx`, `frontend/app/view/agents/statusdot.tsx`, `frontend/app/view/agents/agenttree.tsx`, `frontend/app/view/agents/agenttreemodel.ts`, `frontend/app/view/agents/agenttreemodel.test.ts`, `frontend/app/view/agents/leadcardmodel.ts`, `frontend/app/view/agents/leadcardmodel.test.ts`, `frontend/app/view/agents/conductorrowmodel.ts`, `frontend/app/view/agents/conductorrowmodel.test.ts`, `frontend/app/view/agents/runlineage.ts`, `frontend/app/view/agents/runlineage.test.ts`, `frontend/app/view/agents/runlineagestore.ts`, `frontend/app/view/agents/runstrip.ts`, `frontend/app/view/agents/runstrip.test.ts`, `frontend/app/view/agents/runrail.ts`, `frontend/app/view/agents/runrail.test.ts`, `frontend/app/view/agents/runrailsections.tsx`, `frontend/app/view/agents/renderedmode.ts`, `frontend/app/view/agents/renderedmode.test.ts`, `frontend/app/view/agents/sourcepicker.tsx`, `frontend/app/view/jarvis/peek/peekagent.tsx`, `scripts/cdp/scenarios-agent-tree.mjs`, `scripts/cdp/scenarios-agent-header.mjs`, `scripts/cdp/scenarios-agent-workers.mjs`, `scripts/cdp/scenarios-conductor-tree.mjs`, `scripts/cdp/scenarios-agent-rail.mjs`, `scripts/cdp/scenarios-agent-subagents.mjs`, `scripts/cdp/scenarios-shell-tasks.mjs`
- The header pill, the Session line, the tree's dot and the agent pickers read the agent's standing from `standingsAtomFor`, so an
  idle agent reads your turn until it is on the Idle line, and "standing by" reads watching. Dots: asking pulses amber, your turn is
  amber and still, watching keeps the accent dot. The end, failed-start and stopped words keep their place in front. (W1-1, W1-19,
  W3-25)
- An ended worker's pill and dot read `taskEndWord`: a failed task's is red. (the green "done" beside a failed banner)
- A reviewer's page is headed as the task's review, with its own name in the message box as now. (W1-67)
- A run's row reads `runWord` and its task count; the chip counts sessions at work, or the tasks when none is. A merged task reads
  merged, in its row and in the fold. (W1-11, W1-24, W1-50)
- A run whose land is pending or held keeps its row with no tab in the roster, placed under its project or its conductor, and it
  leaves once landed or dismissed. Read such runs from `runIndexAtom`. (W1-33)
- A done fold holding a failed plan review carries the failure's mark and says so, folded and open. (W1-42)
- The message box names a lead by its run's title. (W1-14) Conductor rows count with `chunkCount`.

Scenario steps, each failing on the old code: `agent-header`, an agent on your turn, the same one dismissed, and a watching lead;
`agent-workers`, a failed task's ended worker and a reviewer; `agent-tree`, a planning run, a held land with no lead tab, and a failed
plan review folded; `conductor-tree`, a row with a skipped chunk. Motion: a row joining or leaving keeps the tree's entrance and
reflow (1, 2); dots and pills recolor as today.

### Task 13: Sessions, the project overview, the brainstorm's run line and the run cards
**Depends on:** Task 7
**Model:** claude-opus-5-5
**Files:** `frontend/app/view/agents/sessionsruns.ts`, `frontend/app/view/agents/sessionsruns.test.ts`, `frontend/app/view/agents/sessionsdetail.tsx`, `frontend/app/view/agents/sessionssurface.tsx`, `frontend/app/view/agents/sessionsarchivestore.ts`, `frontend/app/view/agents/sessionsarchivestore.test.ts`, `frontend/app/view/agents/projecthistorymodel.ts`, `frontend/app/view/agents/projecthistorymodel.test.ts`, `frontend/app/view/agents/projecthistory.tsx`, `frontend/app/view/agents/projectnowmodel.ts`, `frontend/app/view/agents/projectnowmodel.test.ts`, `frontend/app/view/agents/projectnow.tsx`, `frontend/app/view/agents/brainstormrunmodel.ts`, `frontend/app/view/agents/brainstormrunmodel.test.ts`, `frontend/app/view/agents/brainstormrun.tsx`, `frontend/app/view/agents/brainstormui.tsx`, `frontend/app/view/agents/runscards.ts`, `frontend/app/view/agents/runscards.test.ts`, `frontend/app/view/orchestrate/daggraph-header.tsx`, `frontend/app/view/orchestrate/daggraph.tsx`, `scripts/cdp/scenarios-sessions-list-states.mjs`, `scripts/cdp/scenarios-sessions-detail-states.mjs`, `scripts/cdp/scenarios-sessions.mjs`, `scripts/cdp/scenarios-project-overview.mjs`, `scripts/cdp/project-overview-now.mjs`, `scripts/cdp/project-overview-history.mjs`, `scripts/cdp/scenarios-brainstorm-run.mjs`, `scripts/cdp/scenarios-dag.mjs`, `scripts/cdp/scenarios-transcript-runs.mjs`, `scripts/cdp/scenarios-status-words.mjs`
- A live session on Sessions reads its agent's standing, with a pulse only while it works, and is titled by the agent's name.
  (W3-25, W1-35) A run's head reads `runWord`.
- Sessions' activity: started in the working color, finished in the done color. (W4-14)
- Project history's run lines and the brainstorm's run line take state and word from `runWord`; the brainstorm keeps its headline
  sentences, each agreeing with the word, and reads "lead wrapping up" where it said landing. (W1-11, W1-19, W1-21, W1-32)
- The overview's Now lists an asking agent and a run whose lead asks, saying so, so it never reads "Nothing runs" over one. (W2-34)
- The DAG header counts and words a run, and a merged task, as everywhere. (W1-24, W1-50) The transcript's run card reads `runWord`.
- The brainstorm pane's working mark uses the working color, not green. (W1-5)

Scenario steps, each failing on the old code: `sessions-list-states`, an idle and an asking live agent, with their names and the
activity's colors; `project-overview`, a project whose only agent asks, and a history line for a run whose lead wraps up;
`brainstorm-run-landed`, the run while its lead wraps up, before it lands; and in `status-words`, over one seeded run wrapping up, a
step each for the DAG header, the transcript's run card, the run's head on Sessions and the brainstorm pane's working mark. Motion: none
new.

### Task 14: One state, read on every surface
**Depends on:** Task 4 (its live steps read the server's new kinds), Task 5 (they read its published state), Task 9, Task 10 (its steps read Hub's new rows and tray, and it stops a reader of what this deletes), Task 11 (they read the run page, and it stops a reader), Task 12 (they read the tree and header in their new words, and it stops the last readers), Task 13 (they read Sessions and the run cards in their new words)
**Chunk:** One 'needs me' list for every surface
**Chunk:** One set of status words for a run, agent and chunk
**Model:** claude-opus-5-5
**Files:** `scripts/cdp/scenarios-needs-you.mjs`, `frontend/app/view/agents/attentionstore.ts`, `frontend/app/view/agents/attentionstore.test.ts`, `frontend/app/view/agents/runmodel.ts`, `frontend/app/view/agents/runmodel.test.ts`, `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/agents/agentsviewmodel.ts`, `frontend/app/view/agents/agentsviewmodel.test.ts`, `pkg/remotemode/web/static/projectors.js`, `pkg/remotemode/web/static/markdown.js`, `pkg/remotemode/web/static/tokens.css`, `docs/reference/status-words.md`, `docs/reference/architecture.md`, `docs/orchestrator-guide.md`, `docs/deferred.md`, `docs/open-issues.md`
- Delete what nothing reads any more (`runStatusView`, `finishedRunLabel`, `dagProgressLabel`, `agentStateLabel`, `splitAttention` and
  any like them) with their tests. No second function may turn a run's, agent's or chunk's state into a word: grep for one, and move
  what you find onto the module, or list in `docs/reference/status-words.md` why it stays.
- `needs-you` gains cross-surface steps over one seeded state each, reading Hub's row and tray, the Cockpit tile and badge, the tree
  and header, the run's page and Ctrl+P: a planning run, a failed final stage the lead has, a lead wrapping up, a held land, a
  permission prompt, an agent on your turn. Each step fails naming the surface whose word or count differs.
- It also gains live steps, in temp folders with Haiku, taken down after: a claude agent in default permission mode asked to run one
  harmless command reads asking on every surface and is listed once, then working as soon as it is allowed; the same refused reads your
  turn within a few seconds; and an agent started in an untrusted folder is listed for its trust prompt and leaves the list when its
  tab closes. The folder is never trusted, so nothing is written to the user's Claude config.
- Run `stopped-agents`, `hub-timeline`, `dag-lifecycle`, `cockpit-polish` and `conductor-tab` once on the merged tree and fix what this
  plan broke in them: the Final does not run them.
- Run this plan's Final command once and report how long it took: the engine stops it at 30 minutes, boot included. Past 25, cut the time
  in the scenarios this plan added before anything else.
- Docs: the guide's and architecture's status words and "waiting on you" passages match what is built. Anything from the spec left
  undone goes to `docs/deferred.md` with the reason.

Acceptance: the new steps pass, and the cross-surface ones fail when one surface's word is changed by hand.
