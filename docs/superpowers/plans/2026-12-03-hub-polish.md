# Hub polish: one column, the Waiting tray, the Behind you line, project-grouped Initiatives

**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/wsh/cmd`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit && go vet ./pkg/... ./cmd/wsh/cmd ./cmd/server`
**Final:** `node scripts/cdp/final-verify.mjs hub-layout hub-waiting hub-initiatives hub-runs auto-hub`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\hub-alternatives\project

The canvas is the approved spec: each board is a state the Hub (`frontend/app/view/jarvis`) must reach. Board to
scenario: Hub and BehindA → `hub-layout`; HubWaitingOpen → `hub-waiting`; InitiativesB1, InitiativesB1States,
InitiativesB1MoreOpen, InitiativesB1Region → `hub-initiatives`; RunsPolished, RunsPolishedStaleOpen → `hub-runs`.
Colours map onto the `@theme` tokens and the `briefstyle.ts` classes (amber = `asking`, blue = `accent` /
`accent-soft`, green = `success`, the tray and conductor fill = `surface-raised`); no new token. Where the canvas and
this plan are silent, today's behaviour stays.

## Decisions beyond the design

1. **A run's state-entered time is new run data.** `waveobj.Run` gains `StatusTs` (`statusts`, ms), stamped
   whenever `Status` changes (creation stamps it with `CreatedTs`); `ActiveWorkItem` carries it as `statusts`,
   falling back to `CreatedTs` for runs stored before the field (nothing else records when they entered their
   state). Why: the Runs time is "time in its current state" and no field holds it today. The recency sort and the
   "+N runs older than 7 days" fold keep reading the creation time: the fold says "older", and re-keying it on state
   time would fold a week-old run that changed state yesterday back into the live list. `ActiveWorkItem` also
   carries the run's channel (`channeloid`, from `Run.ChannelOID`), which a blocked run's question needs (decision
   3). The fields land first as a small interface task so the frontend tasks need not wait for the Go stamping.
2. **The tray keeps every kind the Waiting region shows today.** The board draws three groups; asks, failed, land
   held, orphaned, workflow scans, the initiative cards (check-in, review, held, done) and blocked records are not
   on it but are waiting on you today. Each becomes its own group named by its kind word, with today's row
   actions. Group order: each kind in the order its first row has in the queue (the server's priority order), with
   Blocked runs placed directly before Blocked chunks, which reproduces the board's Unverified, Blocked runs,
   Blocked chunks. "Acknowledge N" shows on the Unverified group when N > 1 (today's rule for acknowledge-all).
3. **Blocked runs in the tray** are the snapshot's active runs with mode `orchestrator` and status `blocked`,
   except one the server already lists for the same run id (no row twice). Second line: the run's first open
   question (`questionOrder` over `childAsksAtom[runId]`, loaded with `bindChildAsks(channelId, runId)` from the
   run's `RunRow.channelId`, as the run rail does), or none until it loads or when the run has no open ask; where-line `orchestrator · <project>`; age = time blocked (decision 1); action Open opens its run
   sheet. They count toward the chip's N.
4. **Unverified text cleanup.** The reason drops a leading `Not verified: ` and the sentence starting
   `Once read, acknowledge it with` (through its end). An absolute path in a title that lies under a registered
   project's path (`projectsAtom`) is shown relative to that project's root, as the board's
   `.superpowers\design\[TOPIC]`; any other path is left whole. Why: deterministic, and the project root is the part
   the reader already knows.
5. **A blocked chunk's where-line** is its initiative's title, with the lucide `Infinity` mark before it when a
   conductor drives that initiative, then the chunk's latest note (`latest <age> · <text>`) that today's row shows,
   truncated, full text in the tooltip. Why: the latest note is what Unblock and Done decide on.
6. **Tray mechanics.** A popover anchored under the chip (board: 760px wide, at most 640px tall, scrolls), header
   `Waiting on you N` and the per-kind counts with `oldest <age>`. It closes on Escape (through `useEscapeClose`, so
   the Escape-goes-home binding stands down), an outside click, and after an Open navigates; an in-place act
   (Acknowledge, Unblock, Done, Retry, ...) keeps it open and its row leaves. At 0 the chip reads "all clear" as
   today and the tray holds today's absent sentence. The Hub filter narrows the tray's rows (header `n of N`) but
   never opens it; the chip always counts everything. While the tray or History is open, j/k walks only that
   overlay's rows; otherwise Initiatives then Runs.
7. **The Behind you line** is the first item of the scrolling column: `since <time>` (today's `sinceLabel`),
   runs finished (shipped runs completed since the cursor), an amber `N unverified` button (unverified rows in the
   queue; opens the tray; hidden at 0), initiatives moved (distinct initiatives with delta since the cursor), the
   latest item since the cursor (`HH:MM` and title; a click opens it as its row would), `today N` (shipped since local
   midnight), `week N` (shipped in the 7-day window), and History. With nothing since the cursor it reads
   "nothing new since you last looked" and keeps the counts and History. The visit ack's dwell observer watches the
   line.
8. **History** is a popover under its button (board: 440px), header `Behind you` with `N today · N this week` and
   `mark seen` (moved from the old head, shown while the delta is non-empty). Groups: `Since you looked <time>` (the
   delta's initiative digests, keeping their second line, and the runs since the cursor, newest first),
   `Earlier today N runs` (shipped today before the cursor), then one chip per earlier day of the 7-day window with
   its count; a chip opens that day's runs under the chips, one day at a time. Rows are one line: time, title, and an
   amber `unverified` when the queue holds that run's unverified row; today's other row content (kind word,
   initiative · chunk, summary, report) moves to the row's tooltip. The list scrolls instead of folding, so the
   Behind and Shipped caps and the Shipped kind filter go (BehindA draws none). The filter reaches History's rows.
9. **Initiative groups.** "Moved" = updated within 7 days of the snapshot's query time. A collapsed group shows up
   to 4 moved live initiatives, newest first, then (archived shown) up to 3 of its archived ones; `+N more` counts
   the rest and reads `+N quiet` when every hidden row is a quiet live one (board: opal `+1 quiet`). Open, it shows
   all moved rows, a `quiet 7d+ N` divider, the quiet rows, then the archived, and `Show less`. Groups order by their
   newest update; the "no project" group is last. A project with no moved live initiative folds into the
   `N more projects` line (names with counts, by latest activity), whose control unfolds every folded project, each
   drawn open. A filter query shows every match in every group with no caps or folds and drops groups with none.
   The project filter on one project drops the heading and runs that project's rows flat, quiet and archived
   included, newest first. Section head: `N conductors · N blocked · N paused · N quiet 7d+` and `N archived` while
   shown, zero parts dropped (today's paused count stays); group heading: count, blocked, quiet 7d+, archived. The
   window's blocked-first rule goes: blocked chunks now live in the tray.
10. **Initiative rows.** Age = time since the initiative last updated. The second line is `next <active chunk>`
    with the full chunk label (truncated, tooltip full); no active chunk, no `next`. An open agent puts the green
    `open · <harness>` (the agent's runtime word) before it. The `last note` resume line it replaces goes (the
    goal's second line replaces it; the note stays in the plan). Archived rows are one line, faint `archived`, age,
    no actions. Work on / Go to it and Run autonomously sit absolutely over the state and age columns with the
    row's current fill, shown on hover, focus-within and the j/k cursor; they keep `data-jarvis-work-on` and
    `data-jarvis-run-autonomously`, so the `w` binding is untouched.
11. **Runs.** The chunk link gains a `data-jarvis-run-chunk` attribute (it has none today), since its tooltip
    becomes the initiative title and `scenarios-motion-brief.mjs` found it by its old `Open this chunk` title. An agent row's title is its task when the task is non-empty and
    differs from the tab name, else the tab name.
12. **What goes with the Waiting and Behind regions:** their region heads and one-region ("only") mode, the
    Waiting summary card (`QueueSummaryView`, `waitingSummary`) and the Behind/Shipped folds. Initiatives and Runs
    keep theirs.
13. **Motion moments** (`docs/reference/motion-system.md`): the tray, History, a day chip and a group's `+N more`
    open with 6b (`paneReveal`); a tray row settled in place leaves with 2 (exit + reflow); the chip's count and the
    line's unverified count tick with 12; hover actions fade with 7 (micro); a conductor state change keeps 14.
14. **Existing scenarios** a task's UI change breaks are fixed by that task and run by its worker with
    `ARC_FINAL_OUT=<tmp> node scripts/cdp/final-verify.mjs <name>`; Final runs the four hub scenarios and
    `auto-hub` only, to keep the final stage short.

### Task 1: The run fields the Hub reads: state time and channel
**Depends on:** none
**Files:** `pkg/waveobj/wtype.go`, `pkg/wshrpc/wshrpctypes_jarvis.go`, `frontend/types/gotypes.d.ts`, `frontend/app/view/jarvis/briefingmodel.ts`, `frontend/app/view/jarvis/briefingmodel.test.ts`

The interface of decision 1, landed before its Go implementation (Task 2) so the frontend tasks can start: the
fields exist on the wire and in the Hub's run data, then `task generate`. Nothing stamps them yet.

**Interfaces:** `Run.StatusTs int64 json:"statusts,omitempty"`; `ActiveWorkItem.StatusTs int64 json:"statusts,omitempty"`;
`ActiveWorkItem.ChannelOID string json:"channeloid,omitempty"`; `RunRow.statusTs: number` (from `statusts`, else
`ts`); `RunRow.channelId: string` (from `channeloid`, else `""`).

**Acceptance:**
- `projectBriefing` puts `statusts` on `RunRow.statusTs`, falling back to `ts` when absent or 0, and `channeloid`
  on `RunRow.channelId`

### Task 2: Stamp a run's state-entered time and emit it with its channel
**Depends on:** Task 1 (fills the `Run.StatusTs`, `ActiveWorkItem.StatusTs` and `ActiveWorkItem.ChannelOID` fields it adds)
**Files:** `pkg/jarvis/run.go`, `pkg/jarvis/run_test.go`, `pkg/wshrpc/wshserver/wshserver_dag.go`, `pkg/wshrpc/wshserver/wshserver_design.go`, `pkg/wshrpc/wshserver/wshserver_runs.go`, `pkg/jarvisstate/jarvisstate.go`, `pkg/jarvisstate/jarvisstate_test.go`

Decision 1's Go side: every write of a Run's `Status` (`recomputeStatus`, `CancelRun`, creation, the three
wshserver files) stamps `StatusTs` when the status changes, and `ActiveWork` emits it and the run's channel.

**Acceptance:**
- a run's `StatusTs` equals its `CreatedTs` at creation and moves to the transition time on each status change
  (planning → executing → blocked → done, and cancel), and only then
- `ActiveWork` emits `statusts` for run items (`CreatedTs` when the run has none) and `channeloid` from
  `Run.ChannelOID`

### Task 3: Prefactor: each Hub region owns its row views, Runs its row builders
**Depends on:** none
**Files:** `frontend/app/view/jarvis/briefrowviews.tsx`, `frontend/app/view/jarvis/briefwaiting.tsx`, `frontend/app/view/jarvis/briefbehind.tsx`, `frontend/app/view/jarvis/briefinitiatives.tsx`, `frontend/app/view/jarvis/briefruns.tsx`, `frontend/app/view/jarvis/briefprimitives.tsx`, `frontend/app/view/jarvis/briefstyle.ts`, `frontend/app/view/jarvis/briefrows.ts`, `frontend/app/view/jarvis/briefrows.test.ts`, `frontend/app/view/jarvis/briefrunrows.ts`, `frontend/app/view/jarvis/briefrunrows.test.ts`, `frontend/app/view/jarvis/briefsurface.tsx`

A pure move so the section tasks below own disjoint files; no rendered or behavioural change. `briefrowviews.tsx`
is deleted: `WaitingRow` (and `QueueSummaryView` from briefprimitives) go to `briefwaiting.tsx`; `DeltaRowView`
and `ShippedRowView` to `briefbehind.tsx`; `InitiativeRow` with its buttons, `AutonomyMark` and `AutonomyLine` to
`briefinitiatives.tsx`; `RunRowView` and `BriefRunRow` (from briefprimitives) to `briefruns.tsx`; the shared
`TYPE_BADGE` and dot classes to `briefstyle.ts`. `sessionLine`, `sessionWindow`, `runRowFace`, `RunRowFace` and
their private helpers move from `briefrows.ts` to the new `briefrunrows.ts`, their tests to `briefrunrows.test.ts`.

**Acceptance:**
- no import of `briefrowviews` remains anywhere (grep `frontend` and `scripts`); every moved test passes unchanged
- Check passes; the Hub renders as before (`auto-hub` passes unchanged under `final-verify`)

### Task 4: The hub fixture and the four hub scenarios
**Depends on:** none
**Files:** `frontend/app/view/jarvis/briefingfixtures.ts`, `scripts/cdp/scenarios.mjs`, `scripts/cdp/scenarios-hub-layout.mjs`, `scripts/cdp/scenarios-hub-waiting.mjs`, `scripts/cdp/scenarios-hub-initiatives.mjs`, `scripts/cdp/scenarios-hub-runs.mjs`

A `hub` briefing fixture (`BRIEFING_FIXTURES.hub`, timestamps relative to load) holding the boards' data, and an
exported `HUB_ARCHIVED` list of archived effort summaries a scenario puts in `archivedEffortsAtom`. It holds: at
least 8 projects; one project with more than 4 initiatives moved in 7 days plus at least 4 quiet ones, among them an
`auto` conductor, a blocked one, ticketed ones (one whose title already contains its key), a deferred one and a
hand-paused one; an initiative an open agent works on; conductor initiatives in kickoff, check-in, review, paused,
usage, stopped and done; a project with one moved and one quiet initiative; at least 4 projects with nothing in
7 days; archived initiatives across projects and with no project. Attention: at least 4 `run-unverified` items (one
reason with the `Not verified: ` prefix and the "Once read, acknowledge it with wsh runs ack …" sentence, one
title with an absolute path), an ask, and blocked chunks including a conductor's with a latest note. Runs: two
blocked orchestrator runs (one also listed by the server), one executing orchestrator linked to an unstaged chunk,
at least 3 direct agents with task titles, 2 quick runs older than 7 days. Behind: a delta since the cursor
(initiative digests and run events) and shipped runs today before and after the cursor and on at least 5 earlier
days of the window. The fixture's runs carry no channel, so nothing reloads a run's asks over what a scenario seeds.

Each scenario (`hub-layout`, `hub-waiting`, `hub-initiatives`, `hub-runs`, registered in `scenarios.mjs`, each file
exporting its list) opens the Hub on the `hub` fixture at a viewport at least 1384px wide and screenshots its
section; Tasks 8–11 add the steps that prove their boards.

**Interfaces:** fixture name `"hub"`; `HUB_ARCHIVED`; the four scenario names and files above.

**Acceptance:**
- each of the four scenarios passes under `final-verify` with its opening step, and the fixture bar lists `hub`

### Task 5: The Behind you line and History model
**Depends on:** none
**Files:** `frontend/app/view/jarvis/briefbehindline.ts`, `frontend/app/view/jarvis/briefbehindline.test.ts`

Pure model for decisions 7 and 8, reusing `sinceLabel` and the existing delta/shipped line builders in
`briefrows.ts` (read, not edited).

**Interfaces:**
```ts
behindLine(input: { delta: DeltaRow[]; shipped: ShippedRow[]; queue: QueueRow[]; cursorTs: number; now: number;
    context: BehindContext; firstVisit: boolean }): BehindLineModel
type BehindLineModel = {
    since: string; finished: number; unverified: number; moved: number;
    latest: { time: string; title: string; target: LineTarget } | null;
    today: number; week: number;
    // line ids "behind:<key>", unique across the three
    history: { since: BriefLine[]; earlierToday: BriefLine[]; days: { label: string; n: number; lines: BriefLine[] }[] };
};
```

**Acceptance:**
- each count follows decision 7's definition, including a cursor older than today and an empty delta
- `today`/`week` split on local midnight and the 7-day window; `days` holds each earlier day with runs, newest
  first, labelled `MM-DD`
- a run line whose run has an unverified queue row has state `unverified` with the asking tone

### Task 6: The Initiatives grouping model
**Depends on:** none
**Files:** `frontend/app/view/jarvis/briefinitiativegroups.ts`, `frontend/app/view/jarvis/briefinitiativegroups.test.ts`

Pure model for decision 9.

**Interfaces:**
```ts
initiativeGroups(input: { live: EffortCardModel[]; archived: EffortCardModel[]; project: string | null;
    matches: ((c: EffortCardModel) => boolean) | null; open: Set<string>; foldedOpen: boolean; now: number }): InitiativeGroups
type InitiativeGroups = {
    flat: boolean;
    groups: { project: string; label: string; count: number; blocked: number; quiet: number; archived: number;
        rows: { card: EffortCardModel; quiet: boolean; archived: boolean }[];
        quietFrom: number | null; more: number; moreLabel: string; open: boolean }[];
    folded: { project: string; label: string; count: number }[];
    head: { count: number; conductors: number; blocked: number; paused: number; quiet: number; archived: number };
};
```

**Acceptance:**
- the cap of 4 moved rows, the 3 archived, `+N more` vs `+N quiet`, the open order (moved, divider, quiet,
  archived), group order with "no project" last, the folded-projects line and `foldedOpen`, the query and
  one-project cases each behave as decision 9 states

### Task 7: The Waiting tray model
**Depends on:** Task 1 (reads `RunRow.statusTs` and `RunRow.channelId`)
**Files:** `frontend/app/view/jarvis/briefwaitingtray.ts`, `frontend/app/view/jarvis/briefwaitingtray.test.ts`

Pure model for decisions 2–5, building each item's line with the existing `queueLine` (read, not edited). A
blocked run's question is not part of it: Task 9 reads it from `childAsksAtom` by the item's run.

**Interfaces:**
```ts
waitingTray(input: { queue: QueueRow[]; runs: RunRow[]; efforts: EffortCardModel[];
    projects: Record<string, { path?: string }> | null; now: number }): WaitingTray
type WaitingTray = { total: number; stats: string; oldestTs: number | null; groups: TrayGroup[] };
type TrayGroup = { id: string; label: string; ack: number; items: TrayItem[] };
type TrayItem = { line: BriefLine /* id "waiting:<queue key>" or "waiting:run:<oid>" */; queue: QueueRow | null;
    run: { oid: string; channelId: string } | null; kind: string; title: string; reason: string; where: string;
    conductor: boolean; age: string; acts: QueueAct[] };
```

**Acceptance:**
- groups and their order per decision 2; `total` counts every item including blocked runs; `stats` reads
  `4 unverified · 2 blocked runs · 12 blocked chunks · oldest 69d` for the board's counts
- a blocked orchestrator run already in the queue is not added twice; quick runs and unblocked runs are never added;
  a blocked run's item carries its oid and channel
- the reason and title cleanup of decision 4, including a path under no project left whole
- a conductor initiative's blocked chunk has `conductor: true` and the latest note in `where`

### Task 8: One column and the Behind you line with History
**Depends on:** Task 3, Task 4, Task 5 (draws the `behindLine` model)
**Files:** `frontend/app/view/jarvis/briefsurface.tsx`, `frontend/app/view/jarvis/briefbehind.tsx`, `frontend/app/view/jarvis/briefprimitives.tsx`, `frontend/app/view/jarvis/briefrows.ts`, `frontend/app/view/jarvis/briefrows.test.ts`, `frontend/app/view/jarvis/briefnav.ts`, `frontend/app/view/jarvis/briefnav.test.ts`, `scripts/cdp/scenarios-hub-layout.mjs`, `scripts/cdp/scenarios-brief-act.mjs`, `scripts/cdp/scenarios-brief.mjs`, `scripts/cdp/scenarios-motion-brief.mjs`

The Hub board's layout: one full-width column, the 440px right column gone, order toolbar, Behind you line,
Initiatives, Runs (Waiting stays where it is until Task 9). The Behind region becomes the line and the History
popover (decisions 7, 8, 12, 13), whose rows j/k walks while it is open. The run sheet's j/k over shipped runs keeps
working from the same list History draws. Delete what this leaves without a caller in the files it owns (the Behind
caps, `capBehind` if unused).

**Interfaces:** `briefTrayOpenAtom`, a `PrimitiveAtom<boolean>` exported from `briefbehind.tsx`, which the line's
`N unverified` button sets to true; Task 9 renders the tray from it.

**Acceptance:**
- `hub-layout` step "Hub board: one column": Behind line, Initiatives and Runs share one left edge and width, with
  no column beside them, at 1384px and 1600px
- `hub-layout` step "Behind you line": the line shows the fixture's since time, finished, amber unverified, moved,
  latest, today and week values; clicking `N unverified` sets `briefTrayOpenAtom`
- `hub-layout` step "Behind you line, nothing new": on a fixture with no delta since the cursor (the `hub` fixture
  after `mark seen`, or `empty`) the line reads "nothing new since you last looked" and keeps its counts and History
- `hub-layout` step "BehindA: History open": History lists `Since you looked`, `Earlier today N runs` and the day
  chips with the fixture's counts; a chip opens that day's runs; j/k moves the cursor through its rows only; Escape
  closes it; `mark seen` is in its header
- the edited existing scenarios pass under `final-verify`

### Task 9: The Waiting tray under the toolbar chip
**Depends on:** Task 8, Task 7 (draws the `waitingTray` model)
**Files:** `frontend/app/view/jarvis/briefsurface.tsx`, `frontend/app/view/jarvis/brieftoolbar.tsx`, `frontend/app/view/jarvis/briefwaiting.tsx`, `frontend/app/view/jarvis/briefbehind.tsx`, `frontend/app/view/jarvis/briefprimitives.tsx`, `frontend/app/view/jarvis/briefrows.ts`, `frontend/app/view/jarvis/briefrows.test.ts`, `frontend/app/view/jarvis/briefnav.ts`, `frontend/app/view/jarvis/briefnav.test.ts`, `scripts/cdp/scenarios-hub-waiting.mjs`, `scripts/cdp/scenarios-shared.mjs`, `scripts/cdp/scenarios-auto-hub.mjs`, `scripts/cdp/scenarios-brief-act.mjs`, `scripts/cdp/scenarios-brief.mjs`, `scripts/cdp/scenarios-cockpit.mjs`, `scripts/cdp/scenarios-jarvis.mjs`, `scripts/cdp/scenarios-usage.mjs`

The Waiting region leaves the page; the amber chip (still `data-jarvis-brief-band="waiting"`) becomes a button with
`aria-expanded` that opens the tray (HubWaitingOpen; decisions 2–6, 12, 13). A blocked run's item binds its asks
with `bindChildAsks(run.channelId, run.oid)` and shows its first open question (`questionOrder`) as its second
line. Tray rows keep `data-jarvis-brief-row="queue"`, `data-jarvis-queue-kind` and `data-jarvis-queue-act`, and act
through today's `briefqueueactions` paths. Add an `openWaitingTray(h)` helper to `scenarios-shared.mjs` for the
scenarios that read queue rows. Delete `waitingSummary` and `QueueSummaryView` if nothing else calls them.

**Acceptance:**
- `hub-waiting` step "HubWaitingOpen": clicking the chip opens the tray under it with header `Waiting on you N` and
  the stats line, groups Unverified (with `Acknowledge N`), Blocked runs and Blocked chunks plus the fixture's ask
  group, N matching the chip; an unverified reason without the prefix and the ack sentence; the path title
  shortened (the scenario registers the project the path lies under); the conductor chunk's where-line with the
  Infinity mark; with `childAsksAtom` seeded for one fixture blocked run, that run's question is its second line and
  the other blocked run shows none
- `hub-waiting` step "tray acts": Acknowledge (held) removes its row with the tray still open; j/k moves the cursor
  through the tray's rows only; a blocked run's Open opens its run sheet and closes the tray; Escape and an outside
  click close it; the Behind line's `N unverified` opens it
- `hub-waiting` step "tray filtered": with a Hub filter matching some waiting rows, the tray header reads `n of N`
  and lists only those, while the chip still reads the full N and the filter alone never opens the tray
- `hub-waiting` step "all clear": on the `empty` fixture the chip reads "all clear" and the tray holds today's
  absent sentence
- `hub-waiting` step "no Waiting section": no `[data-jarvis-brief-region="waiting"]` on the page
- the edited existing scenarios pass under `final-verify`

### Task 10: Runs at full width, time in state, the chunk link
**Depends on:** Task 1, Task 3, Task 4, Task 8
**Files:** `frontend/app/view/jarvis/briefrunrows.ts`, `frontend/app/view/jarvis/briefrunrows.test.ts`, `frontend/app/view/jarvis/briefingmodel.ts`, `frontend/app/view/jarvis/briefingmodel.test.ts`, `frontend/app/view/jarvis/briefruns.tsx`, `frontend/app/view/jarvis/briefingfixtures.ts`, `scripts/cdp/scenarios-hub-runs.mjs`, `scripts/cdp/scenarios-motion-brief.mjs`

RunsPolished and RunsPolishedStaleOpen: the chunk link shows the chunk label with the initiative title as its
tooltip and no `· unstaged` or stage, and gains `data-jarvis-run-chunk` (decision 11); the `motion-brief` step that
selected `button[title="Open this chunk"]` selects the new attribute. An agent row drops the tab-name tail
(decision 11). A row's time is time in its current state: `ActiveWorkRow` gains `stateTs` (a run's `statusTs`, an
agent's existing state time) for the shown time only, sort and the stale fold unchanged (decision 1). Give the
`hub` fixture's runs `statusts` values that differ from their creation time.

**Interfaces:** `ActiveWorkRow.stateTs: number`.

**Acceptance:**
- a run blocked for 2h but created 1d ago reads `2h`; the stale fold still keys on creation time
- an agent with a task reads the task alone; one without reads its tab name
- `hub-runs` step "RunsPolished": the section is full width; the fixture's linked run shows `↳ <chunk label>` with
  the initiative title as tooltip; agent rows show their task titles
- `hub-runs` step "RunsPolishedStaleOpen": `+2 runs older than 7 days` opens the two quick runs and reads
  `Hide 2 runs older than 7 days`
- the edited `motion-brief` scenario passes under `final-verify`

### Task 11: Initiatives grouped by project, the new row
**Depends on:** Task 9, Task 10, Task 6 (draws the `initiativeGroups` model)
**Files:** `frontend/app/view/jarvis/briefinitiatives.tsx`, `frontend/app/view/jarvis/briefsurface.tsx`, `frontend/app/view/jarvis/briefrows.ts`, `frontend/app/view/jarvis/briefrows.test.ts`, `frontend/app/view/jarvis/briefingmodel.ts`, `frontend/app/view/jarvis/briefingmodel.test.ts`, `frontend/app/view/jarvis/briefmutations.ts`, `frontend/app/view/jarvis/briefmutations.test.ts`, `frontend/app/view/jarvis/initiativework.ts`, `frontend/app/view/jarvis/initiativework.test.ts`, `frontend/app/view/jarvis/briefprimitives.tsx`, `frontend/app/view/jarvis/briefstyle.ts`, `frontend/app/view/jarvis/autonomymodel.ts`, `scripts/cdp/scenarios-hub-initiatives.mjs`, `scripts/cdp/scenarios-auto-hub.mjs`, `scripts/cdp/scenarios-brief.mjs`, `scripts/cdp/scenarios-brief-act.mjs`, `scripts/cdp/scenarios-brief-polish.mjs`, `scripts/cdp/scenarios-jira-initiative.mjs`, `scripts/cdp/scenarios-auto-plan.mjs`, `scripts/cdp/scenarios-motion-brief.mjs`

The four Initiatives boards (decisions 9, 10, 13), built as follows:
- grouped under real project headings (name, count, blocked and quiet stats, `+N more` / `Show less`), projects
  ordered by latest activity, the `N more projects` line for projects quiet 7 days
- the ticket · project column goes (the project is the heading); the Jira key follows the title as a link, hidden
  when the title already contains the key; a new age column; the state word only when it is not plain active
- second line `next <active chunk>`, with the green `open · <harness>` first when an agent is open on it
- Work on / Go to it and Run autonomously reserve no columns: they float over the state and age columns on hover,
  focus or the j/k cursor, on the row's own fill, so the row never reflows; no `w` key chip inside Work on (the
  shortcut stays in its title); Run autonomously carries the lucide `Infinity` mark in `accent`, `accent-soft`
  text and an `accent/35` outline
- conductor rows: `surface-raised` fill, `accent/28` outline, the Infinity mark before the title, the state as a
  pill tinted by its tone (accent for auto and kickoff, with the live dot on auto; amber for check-in and review;
  green for done; grey outline for paused, usage and stopped, paused and usage with their pause bars), the
  conductor line under it, no row actions
- archived rows (when shown) close their own project group as one-line rows; the "no project" group comes last;
  with the project filter on one project the heading is dropped and its rows run flat; empty, no-match and
  snapshot-failed keep today's copy

The plan reveal on an opened row is unchanged. `revealChanges` opens the group, the folded projects or Show
archived that hides the initiative it reveals. `initiativeWindow` and `EFFORT_CAP` go if nothing else reads them.

**Acceptance:**
- the nav order is the drawn row order, so j/k never lands on a hidden row; revealing an initiative behind a
  group's `+N more` or the folded-projects line opens it and lands the cursor on it
- `hub-initiatives` step "InitiativesB1": project headings in latest-activity order with count and stats, at most 4
  rows per group, `+N more` and `+1 quiet`, the `N more projects` line, `Show N archived`
- `hub-initiatives` step "InitiativesB1States": rest, hover (actions over the state and age columns with no row
  width or height change, measured), agent open (`Go to it`, green `open · <harness>`), j/k cursor, blocked,
  deferred, paused, ticket after title, renaming, archived, opened, and the conductor pills auto (live dot),
  kickoff, check-in, review, paused, usage, stopped, each tinted per its tone
- `hub-initiatives` step "InitiativesB1MoreOpen": a group's `+N more` opens every row with the `quiet 7d+` divider
  and reads `Show less`
- `hub-initiatives` step "InitiativesB1Region": archived shown closing their groups with "no project" last; the
  project filter on one project runs its rows flat with no heading; a no-match filter; the empty fixture; the
  partial (snapshot failed) fixture's amber line before its rows
- the edited existing scenarios pass under `final-verify`
