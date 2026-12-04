# A conductor's own workspace pane

**Spec:** `docs/superpowers/specs/2026-12-04-conductor-pane-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/jarvis`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs conductor-pane conductor-tree auto-tile workspace-initiative kickoff-tab`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\conductor-pane\project\Main.dc.html

Decisions beyond the spec, with why:

- **The overview is a function of the initiative, not of the pane it is in.** Its conductor, runs and agents come from
  the effort (`autonomy.conductor`, each chunk's `workrefs`), so every agent's Initiative tab draws the same view, which
  is the spec's "one view of an initiative".
- **Parked on you vs parked until a wake (left to the builder):** `blocked` is parked on you (arc:conductor parks with
  `wsh effort chunk status ... blocked --note "Parked: ..."`); `deferred` is parked until its `wakets`. The parked card's
  text is the blocked chunk's newest note.
- **A run's row (left to the builder):** its lead's tab (`leadAgentOf`), or a quick run's agent (`runAgentOf`); a lead
  whose run landed sits in the conductor's landed fold, so the fold opens (and the conductor row unfolds) before the
  focus moves. A run with no row (no lead tab yet, or its tabs gone) falls back to the router's
  `openTarget(model, { kind: "run" })`, which says why when it cannot open; an agent ref goes through
  `openTarget(model, { kind: "agent" })`. One opener serves the overview, its cards and a refused Run tab.
- **A done chunk (left to the builder):** its landed run is its newest run work ref; the row gets a trailing chevron
  that opens that run's row, while its label stays the notes toggle (the spec gives the label to notes). A done chunk
  with no run ref has no chevron.
- **Gate in the store, not at each caller.** `openWorkspaceTab`, `pushWorkspaceTab`, auto-open's arrivals and
  `openBeside` refuse `run`, `task` and `final` tabs in a conductor's pane (`conductorsAtom` keys the agent).
  `openBeside` then opens the run's row instead and returns true, so the conductor's header run link, rail and dag
  cards land on the row the spec says those views live on. Auto-open offers no `run` and no `changes` arrival for a
  conductor; the files row's explicit `openBeside` Changes still opens.
- **Fixed first tab:** the conductor's seed puts its Initiative tab at index 0 (moving it if present) and drops any
  run, task or final tab already in its pane, once per session as seeding is today. The tab draws no close button and
  ignores middle-click while the agent is a conductor; the store's close stays, for the "This initiative is gone"
  button and the scenarios that use it.
- **Run work line wording reuses the Cockpit's:** `runLineFace(run, runStage(run, digest, now), wait).text`, plus
  ` · N workers` while `runWorkers(dag) > 0`, so the overview and the tile never word one run two ways. An agent line
  reads `Working`, `Asks you` or `Idle`. A line asks you when its run's wait is the user's or its agent is asking.
- **An ask card needs its age:** `RunWait` gains `since: number`, the attention item's `waitingsince`.
- **Header word:** usage and stopping take the tile's words ("Usage limit", "Stopping"), extracted from
  `conductorTile` into one `autonomyWord(state)` both use. The badge is `done` once the autonomy state is done, else
  `tabBadge`. The branch is `autonomy.branch`, else the project as today. The live line counts live runs and working
  agents among the chunks' work refs ("2 runs and 1 agent working"); once done, every run and agent attached, as in the
  States board.
- **Durations:** a done chunk's is from its earliest work ref to its newest `chunk-done` event; with either missing it
  shows none. A deferred chunk's aside is its wake. A pending chunk has no aside: chunks carry no dependency data, so
  the prototype's "after 3 lands" is not built.
- **Long plan:** past `STRIP_MAX` (24) chunks, the tile's own cut-off: one plain bar of done and active shares, Next
  shows 5 rows and an "N more" link that expands it in place, Done folds to one line with its count. The expansion is
  component state.
- **Report:** in review and done the report card's link opens `autonomy.report` as a File tab beside the overview (the
  spec lets a File tab join). Paused, check-in and review cards point at the band, where their controls already are.
- **The handed-off record (`HeldToFold`) stays**, folded, after the cards and before the chunks: the spec grows the
  overview out of what the tab draws today, and folded it costs one line.
- **Scenarios (left to the builder):** a new `conductor-pane` scenario shows the overview with a joined File tab
  (board Overview), paused, done and a long plan (board States), and picking work lines; `conductor-tree` gains the
  pane-gate steps (board Main is the before picture: its step shows the conductor's pane with no Run tab where Main has
  three); `auto-tile` shows the Cockpit zoom. The fixtures build full `Effort` details on top of the `conductors`
  cockpit fixture and seed them into `effortDetailAtom` (that fixture holds summaries only; a failed refetch keeps the
  cached entry, so the tab draws it).

### Task 1: Open a chunk's run or agent on its row
**Depends on:** none
**Files:** `frontend/app/view/agents/workrefnavmodel.ts`, `frontend/app/view/agents/workrefnavmodel.test.ts`, `frontend/app/view/agents/workrefnav.ts`, `frontend/app/view/agents/runlineagestore.ts`

Build the one opener every overview pick uses: `openWorkRef(model: AgentsViewModel, ref: ChunkWorkRef): void` in
`workrefnav.ts`, over a pure `workRowOf(ref, lineage, agents, conductors): WorkRow` in `workrefnavmodel.ts`, with
`WorkRow = { kind: "row"; agentId: string; reveal: { conductorId: string; landed: boolean } | null } | { kind: "router"; target: { kind: "run"; runId: string } | { kind: "agent"; tabId: string } }`.

Acceptance:
- A run ref whose lead tab is in the roster resolves to that lead's row; a quick run's agent to its agent row; a lead
  nested under a conductor names that conductor in `reveal`, with `landed` true when the run is complete.
- A run with no lead and no quick agent resolves to the router's run target; an agent ref in the roster to its row,
  one not in it to the router's agent target.
- On the Agent surface a row opens by unfolding its conductor (and its landed fold when `landed`) in `treeFoldsAtom`,
  then focusing the row on the Agent surface. On the Cockpit, a row whose agent has a Cockpit session zooms onto that
  tile (`cockpitZoomAtom`); any other row goes to the Agent surface as above. A router target goes through `openTarget`.
- Shown in the app by scenario `conductor-pane` steps `pick-run`, `pick-landed` and `pick-zoom` (Task 4 adds them).

### Task 2: The overview model
**Depends on:** none
**Files:** `frontend/app/view/agents/initiativeoverviewmodel.ts`, `frontend/app/view/agents/initiativeoverviewmodel.test.ts`, `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/agents/cockpitsessionstore.test.ts`, `frontend/app/view/agents/cockpitconductorfootermodel.test.ts`, `frontend/app/view/agents/cockpitzoommodel.test.ts`, `frontend/app/view/agents/conductortile.ts`, `frontend/app/view/agents/conductortile.test.ts`

Pure `initiativeOverview(i: OverviewInput): InitiativeOverview` deciding everything the overview draws, per the spec's
"What the overview shows" and "States" and the header decisions. `RunWait.since` is added (set from `waitingsince` in
`runWaitOf`) and `autonomyWord` is extracted from `conductorTile`.

```ts
type OverviewRunRead = { run: Run; dag?: TaskGroup; digest?: DagStatusDigest; wait: RunWait | null };
type OverviewInput = { effort: Effort; runs: Record<string, OverviewRunRead>; agents: AgentVM[]; now: number };
type OverviewMarker = "dot" | "amber" | "ring" | "check" | "dash";
type WorkLine = { ref: ChunkWorkRef; kind: "run" | "agent"; text: string; since: number | null; asks: boolean };
type OverviewRow = { n: number; label: string; marker: OverviewMarker; aside: string; work: WorkLine[];
    landed: ChunkWorkRef | null; notes: InitiativeNote[]; older: number; openable: boolean };
type OverviewGroup = { name: "In progress" | "Next" | "Done"; count: number; rows: OverviewRow[]; more: number; folded: boolean };
type WaitCard =
    | { kind: "ask"; n: number | null; chunk: string | null; text: string; since: number; ref: ChunkWorkRef }
    | { kind: "paused"; since: number | null }
    | { kind: "parked"; n: number; chunk: string; text: string }
    | { kind: "agent-ask"; agentId: string; n: number | null; chunk: string | null; text: string; since: number | null }
    | { kind: "checkin"; from: number; to: number }
    | { kind: "review"; summary: string; report: string | null };
type InitiativeOverview = {
    title: string; badge: string; progress: string; live: string; word: string | null; branch: string | null;
    bar: { kind: "segments"; segments: ChunkTone[] } | { kind: "plain"; donePct: number; activePct: number };
    cards: WaitCard[]; report: { summary: string; path: string | null } | null; groups: OverviewGroup[];
};
```

Acceptance:
- Groups: active and blocked chunks are In progress, pending and deferred are Next, done and skipped are Done, each in
  plan order with its count; an empty group is absent.
- Markers: dot for active, amber for blocked or any work line that asks, ring for pending and deferred, check for done,
  dash for skipped with aside "skipped"; a deferred aside is its wake; a done aside its duration.
- An in-progress row has one work line per live run and per roster agent its refs name, newest first; a done row's
  `landed` is its newest run ref.
- Cards, in this order, only for what waits on you: a live run whose wait is the user's (its chunk, question, `since`),
  paused (leads), each blocked chunk, each asking agent whose `parentTabId` is the conductor's tab, the check-in
  (baseline to total), review. Usage and stopped give no card, only `word`. With nothing waiting, `cards` is empty.
- Done state: every chunk in Done and `report` set from `autonomy.summary` and `autonomy.report`.
- Past 24 chunks: `bar` is plain, Next has 5 rows and `more` counts the rest, Done is `folded`; at 24 or fewer, segments.
- Existing RunWait and conductor-tile tests pass with `since` added and the word extracted.

### Task 3: The conductor's pane holds no run, task or final tab
**Depends on:** Task 1 (routes a refused Run tab through `openWorkRef`), Task 2
**Files:** `frontend/app/view/agents/workspacemodel.ts`, `frontend/app/view/agents/workspacemodel.test.ts`, `frontend/app/view/agents/workspacestore.ts`, `frontend/app/view/agents/workspacestore.test.ts`, `frontend/app/view/agents/workspacepane.tsx`, `frontend/app/view/agents/autoopenmodel.ts`, `frontend/app/view/agents/autoopenmodel.test.ts`, `frontend/app/view/agents/autoopen.ts`, `frontend/app/view/agents/cockpitzoommodel.ts`, `frontend/app/view/agents/cockpitzoommodel.test.ts`, `frontend/app/view/agents/cockpitzoom.tsx`, `scripts/cdp/scenarios-conductor-tree.mjs`, `scripts/cdp/scenarios-auto-tile.mjs`

Acceptance:
- In a conductor's pane `openWorkspaceTab`, `pushWorkspaceTab` and auto-open add no run, task or final tab; `openBeside`
  with one opens that run's row via `openWorkRef` and returns true. A lead's, worker's or plain agent's pane opens them
  as today.
- Auto-open offers a conductor no run and no Changes arrival; a click on its files row still opens its Changes tab.
- The conductor's seed leaves its Initiative tab first and drops run, task and final tabs; a File, Boards, Session or
  Docs tab joins after it. While the agent is a conductor, its Initiative tab has no close button and middle-click
  does not close it; any other agent's Initiative tab closes as today.
- `zoomTabs` for a conductor's session adds only its initiative's tab and activates it; a lead's zoom still adds its Run
  tabs and opens its Initiative tab at its own chunk.
- Scenario `conductor-tree` step `pane-no-run-tabs`: cond-work in Rendered view shows its pane with the Initiative tab
  first, no close control on it, and no Run tab after a run tab is pushed and `openBeside` is called with its live
  run's tab (the latter focusing that run's lead row); step `pane-file-joins`: a pushed File tab sits after it, closable.
- Scenario `auto-tile` step `open-initiative` also asserts the conductor's zoom holds no Run tab.

### Task 4: The Initiative tab draws the overview
**Depends on:** Task 1 (opens work lines, cards and done rows with `openWorkRef`), Task 2 (draws `initiativeOverview`)
**Files:** `frontend/app/view/agents/workspaceinitiativetab.tsx`, `frontend/app/view/agents/workspaceoverview.tsx`, `scripts/cdp/scenarios-workspace-initiative.mjs`, `scripts/cdp/scenarios-conductor-pane.mjs`, `scripts/cdp/scenarios.mjs`

Every Initiative tab outside the conductor's kickoff draws the overview as the Overview and States boards show it,
from `effortDetailAtom`, the lineage's run reads (with `useRunDigests`, else the run's WOS object), `runWaitAtom` and
the roster; the kickoff body is unchanged.

Acceptance:
- Header, cards, groups, work lines, foot ("Read-only. Ask the agent to change it." and Open in Hub) match the boards,
  colors from `@theme` tokens only; asking lines and cards are amber.
- A work line, an ask or agent-ask card's link, and a done row's chevron call `openWorkRef`; a chunk label toggles its
  notes and honors the tab's `open`; a parked card opens its chunk's notes; the report link opens a File tab.
- "N more" expands Next in place; the folded Done line opens on click.
- Scenario `conductor-pane` (new, registered in `scenarios.mjs`) steps: `overview` (cond-work's pane with a File tab
  joined, an ask card, three groups, a run line and an agent line: board Overview), `pick-run` (a run line focuses its
  lead's row on the Agent surface), `pick-landed` (a done chunk's chevron opens the landed fold and focuses its lead),
  `pick-zoom` (on the Cockpit zoom a work line with no tile lands on the Agent surface), `paused`, `done` (report card,
  every chunk in Done), `long` (64 chunks: plain bar, 5 Next rows and "17 more", Done folded, then expanded): board
  States.
- Scenario `workspace-initiative` updated to the overview: its steps check markers and groups where they read status
  words, and still pass.
