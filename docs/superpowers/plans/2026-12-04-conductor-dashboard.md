# Hub's workspace pane and the conductor timeline

**Spec:** `docs/superpowers/specs/2026-12-04-conductor-dashboard-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/jarvis ./pkg/jarvisstate ./pkg/effortauto ./pkg/conductor ./pkg/agentworker ./pkg/wshrpc/wshserver`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs hub-pane hub-timeline hub-plan workspace-run conductor-pane workspace-initiative hub-layout hub-initiatives hub-runs auto-plan workspace-pane auto-tile`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\conductor-dashboard\project\HubPane.dc.html

Decisions beyond the spec, with why:

- **Base (the spec's constraint).** Step 2 reuses the conductor overview's chunk rows, and both steps edit the
  workspace pane files the conductor-pane run (d0d89f68) edits. That run had not landed at submit: its four tasks
  had merged and only a card-order fix round confined to `initiativeoverviewmodel.ts` (which no task here edits)
  remained. So this run's branch was fast-forwarded to that run's branch tip `4f19154b7` before submit; when it
  lands on `main`, the shared commits merge cleanly. **This run's own change is `git diff 4f19154b7..HEAD`**; the
  diff from the recorded base also holds the conductor-pane work, which is not this run's to review. Planning on
  the older base would have duplicated the chunk rows (an anti-goal) and left a land conflict nobody is at the
  cockpit to resolve.
- **How a tab is keyed without an agent (left to the builder).** The pane's state is already one atom per string
  key; the key is renamed from an agent id to a pane key. Agents keep their ids as keys; Hub's key is the constant
  `HUB_PANE = "hub"`. Tabs that can open in Hub (run with its views, task, initiative, and the new history, record
  and launcher) take `paneKey: string` and `agent: AgentVM | null`; tabs that only make sense beside a transcript
  (changes, file, docs, brainstorm, canvas, board, judge, session, final) keep `agent: AgentVM` and Hub never opens
  them. In Hub, an affordance that opens an agent's Changes tab (the run views' changed-files links) is absent.
- **Where Hub's tab list is stored (left to the builder).** In memory, like an agent's, under `HUB_PANE`: tabs survive
  surface switches (the atom outlives Hub's unmount) and reset on reload, where the pane opens on History.
- **Hub's width is stored apart (left to the builder)**, under `hub.workspace.width`, default 600: the Agent pane's
  width is fitted against a transcript, Hub's against the index.
- **History is a tab kind of its own**, always first in Hub's pane, never closable (`tabFixed` holds it, so no close
  button and no middle-click; `closeTab` refuses it), active whenever nothing else is: closing the last other tab, or reload. The Behind you
  line's History button activates it and reads `aria-pressed` while it is the active tab.
- **The narrow rule:** the index's minimum is the pane model's existing `MIN_TRANSCRIPT_PX` (360). When the window
  leaves the index under 360 beside the open pane, the pane draws as its strip; opening a tab while narrow expands
  it over the index (`setExpanded`), and closing or collapsing returns it to the strip.
- **Hub's Initiative tab reuses the `initiative` tab kind** with a `view?: "timeline" | "plan"` field (undefined is
  the initiative's default: Timeline with a conductor, Plan without); `open` keeps naming the open chunk. The pane
  draws Hub's tab for `HUB_PANE` and the conductor overview everywhere else, so the Agent surface and Cockpit zoom
  stay unchanged (decision 9).
- **The tab head reuses the overview model.** Title, badge, progress, live line, branch and bar come from
  `initiativeOverview()`, and Plan draws the overview's chunk rows, extracted from `workspaceoverview.tsx` as a shared
  component with optional edit controls. One chunk-row design across Hub and the Agent surface (anti-goal).
- **The shared seen mark (left to the builder) is the existing `briefingCursorAtom`**, the cursor History and the
  Behind you dwell already move; the timeline only reads it. No new storage, nothing new moves it.
- **New initiative events (the spec's decision 13), appended to `Effort.events`** with Arc's existing writer, so
  every surface that loads the effort has them. Kinds and their `text`, which the timeline parses:
  - `auto-paused` and `auto-resumed`: `text` empty; written by the pause and resume actions, including a pause
    from a conductor's tab closing at work.
  - `checkin-raised`: `text` is `<baseline> <total>`; written when the check-in is raised.
  - `checkin-answered`: `text` is `keep going` or `stop`.
  - `worker-started`: `text` is `<tabId> <worker name>`; written when `wsh agents start` starts a worker whose
    parent is a conductor.
  - `worker-ended`: `text` is `<tabId> <outcome>` then optionally ` · <reason>`. The outcome is one of
    `done` (it finished its turn and its notice was delivered or held), `orphaned` (its parent was gone) or
    `closed` (its tab closed before either). The reason is the first line of its last answer, the answer
    `wsh agents read` returns, capped at 200 characters, when one is readable. `label` is the chunk it was
    attached to, if any.
  These kinds stay out of `jarvisstate` Timeline and Delta, so History counts what it counts today (decision 14).
- **How timeline entries are derived (left to the builder):**
  - Calls are the chunk notes, minus Arc's own bookkeeping notes (a sealed run's `Run finished` note, a detach
    note and `marked <status>` notes): the run and status entries already tell those.
  - Runs are the run objects whose `effortref.effortoid` or `conductoreffort` names the initiative: a started card
    at `createdts`, and an end card when the run ended (landed, held, failed, cancelled or done, as the run's status
    and land say) with its reason line.
  - Workers come from the new events. Chunks added from `chunk-added`, done-line moves from `chunk-done`, parked
    chunks from `chunk-status` to blocked, the check-in and pause/resume from the new events.
  - Pinned: live runs of the initiative and live workers (roster agents whose parent is its conductor's tab), one
    line each. Run lines use the Cockpit's `runLineFace` wording, as the overview's work lines do.
- **The run sheet's steer composer is not carried over.** The spec moves only the settings and the launcher;
  steering a run is messaging its lead, which the lead's tab on the Agent surface does.
- **Scenarios (left to the builder):** `hub-pane` (boards HubRest, HubRun, HubNarrow), `hub-timeline` (HubPane,
  HubPaused, InitTimeline) and `hub-plan` (HubPlan), registered empty by Task 1 so later tasks own their files.
  Fixtures are scenario-local: full `Effort` details seeded into `effortDetailAtom` on top of the `hub` briefing
  fixture, as the conductor-pane scenarios do.

### Task 1: The workspace pane takes a pane key
**Depends on:** none
**Files:** `frontend/app/view/agents/workspacemodel.ts`, `frontend/app/view/agents/workspacemodel.test.ts`, `frontend/app/view/agents/workspacestore.ts`, `frontend/app/view/agents/workspacestore.test.ts`, `frontend/app/view/agents/workspacepane.tsx`, `frontend/app/view/agents/agentpanes.ts`, `frontend/app/view/agents/autoopenmodel.ts`, `frontend/app/view/agents/workspaceruntab.tsx`, `frontend/app/view/agents/workspaceruntasks.tsx`, `frontend/app/view/agents/workspacerunactivity.tsx`, `frontend/app/view/agents/workspacerungraph.tsx`, `frontend/app/view/agents/workspacetasktab.tsx`, `frontend/app/view/agents/agentsurface.tsx`, `frontend/app/view/agents/cockpitzoom.tsx`, `frontend/app/view/agents/workspacerunsettings.tsx`, `frontend/app/view/jarvis/hublaunchertab.tsx`, `frontend/app/view/jarvis/hubrecordtab.tsx`, `frontend/app/view/jarvis/hubhistorytab.tsx`, `frontend/app/view/jarvis/hubinitiativetab.tsx`, `frontend/app/view/jarvis/hubplanview.tsx`, `scripts/cdp/scenarios-hub-pane.mjs`, `scripts/cdp/scenarios-hub-timeline.mjs`, `scripts/cdp/scenarios-hub-plan.mjs`, `scripts/cdp/scenarios.mjs`

Prefactor, no visible change on the Agent surface or the Cockpit. The workspace store and model key every
transition by `paneKey: string`; `WorkspacePane` takes `{ model, paneKey, agent: AgentVM | null, ws, availablePx,
widthAtom }`; the tabs that can open in Hub take `paneKey` and `agent: AgentVM | null` (header decision). The
`WorkspaceTab` union gains the kinds below and the pane's icon map, labels and body switch handle them, the new bodies
coming from the files this task creates with their final props and an empty body that later tasks fill in.

```ts
export const HUB_PANE = "hub";
type RunView = "tasks" | "activity" | "graph" | "settings";
// showAdded: Plan marks the chunks added since handoff (the band's "what it added")
| { kind: "initiative"; effortId: string; open?: number | null; view?: "timeline" | "plan"; showAdded?: boolean }
| { kind: "history" }                         // tabKey "history"
| { kind: "record"; dossierId: string }       // tabKey "record:<id>"
| { kind: "launcher"; channelId: string }     // tabKey "launcher:<id>"
export const hubWorkspaceWidthAtom; // atomWithStorage("hub.workspace.width", DEFAULT_PANE_PX, getOnInit)
// bodies, each in its own file:
RunSettingsView(props: RunViewProps)                                  // workspacerunsettings.tsx
LauncherTab({ model, paneKey, tab })                                 // jarvis/hublaunchertab.tsx
RecordTab({ model, paneKey, tab })                                   // jarvis/hubrecordtab.tsx
HistoryTab({ model })                                                // jarvis/hubhistorytab.tsx
HubInitiativeTab({ model, tab })                                     // hubinitiativetab.tsx
HubPlanView({ model, effort, tab })                                  // hubplanview.tsx
```

Acceptance:
- Every existing workspace pane and store test passes with agent ids as pane keys; `closeTab` refuses the `history`
  tab; `tabKey` gives the keys above.
- The Run tab's view control shows Settings, and picking it shows `RunSettingsView`.
- `scripts/cdp/scenarios-hub-pane.mjs`, `scenarios-hub-timeline.mjs` and `scenarios-hub-plan.mjs` exist, export
  empty scenario lists, and are registered in `scenarios.mjs`.
- Scenarios `workspace-pane`, `workspace-run` and `auto-tile` still pass unchanged.

### Task 2: The run tab's Settings view
**Depends on:** Task 1 (fills `RunSettingsView` and the Settings view it adds)
**Files:** `frontend/app/view/agents/workspacerunsettings.tsx`, `frontend/app/view/agents/workspacerunsettingsmodel.ts`, `frontend/app/view/agents/workspacerunsettingsmodel.test.ts`, `scripts/cdp/scenarios-workspace-run.mjs`

The Settings view holds what the run sheet's settings panel holds, laid out as the HubRun board shows: the fixed
line ("Shape, machine and the lead route are fixed after launch…"), worker parallelism, worker route, reviewers,
light reviewers, Approvals (Ask me / Autonomous), Save settings, Use for new runs, and Copy run id. It edits through
the existing `useRunSettingsEditor` and `saveRunAsDefaults` (`briefrunsheet.tsx`), so it saves what the sheet saves
and shows the same resolved note for a run with nothing to reconfigure. It is the same view on the Agent surface and
in Hub. State changes: a saved setting flashes its value (moment 14); a failed save nudges (moment 13).

Acceptance:
- Saving changes the run's dag settings as the sheet's Save does; Use for new runs writes the profile defaults.
- A run whose dag has not loaded shows no controls; an ended run states why nothing is reconfigurable.
- Scenario `workspace-run` step `settings`: a live run's tab on the Agent surface switches to Settings, changes
  parallelism and saves, and the dag shows the new value.

### Task 3: Launcher and record tabs
**Depends on:** Task 1 (fills `LauncherTab` and `RecordTab`)
**Files:** `frontend/app/view/jarvis/hublaunchertab.tsx`, `frontend/app/view/jarvis/hubrecordtab.tsx`, `frontend/app/view/jarvis/briefsheet.tsx`, `frontend/app/view/jarvis/briefpeekview.tsx`

The launcher for a channel with no run becomes the `launcher` tab: the run configuration and the goal row that
dispatches it, moved out of `briefsheet.tsx` into the tab file (the sheet imports it until Task 5 deletes the sheet).
Launching opens the new run's tab in the same pane in place of the launcher. A record opens as the `record` tab with
what the peek shows (`RecordPeekBody`): what runs against it, its status and its decision log, status writes
included. State changes: the launched run replaces the launcher (moment 17); a record's status change flashes
(moment 14).

Acceptance:
- Launching from the tab creates the run with the configured settings and the pane then shows that run's tab, the
  launcher tab gone.
- The record tab changes a record's status and shows its decision log, anchored to a decision when opened with one.
- Shown by scenario `hub-pane` steps `launcher` and `record` (Task 5 adds them).

### Task 4: Initiative events Arc records
**Depends on:** none
**Files:** `pkg/jarvis/effortops.go`, `pkg/jarvis/effortops_test.go`, `pkg/effortauto/effortauto.go`, `pkg/effortauto/effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effort.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_effort_test.go`, `pkg/conductor/conductor.go`, `pkg/conductor/conductor_test.go`, `pkg/agentworker/start.go`, `pkg/agentworker/start_test.go`, `pkg/agentworker/lifecycle.go`, `pkg/agentworker/lifecycle_test.go`, `pkg/jarvisstate/jarvisstate.go`, `pkg/jarvisstate/jarvisstate_test.go`, `pkg/jarvisstate/jarvisstate_effort_test.go`

Arc's own code writes the six event kinds the header names, with their exact `text`, so the timeline can tell pauses,
check-ins and workers after the fact. The conductor writes nothing new. Keep the import graph acyclic
(`conductor` imports `agentworker`): a hook var or a writer in `jarvis` serves `agentworker`.

Acceptance:
- Pause and resume through the action RPC, and the pause a conductor's tab closing at work makes, each append one
  `auto-paused` / `auto-resumed` event; a refused action appends none.
- Raising the check-in appends `checkin-raised` with `<baseline> <total>`; Keep going and Stop append
  `checkin-answered` with `keep going` / `stop`.
- Starting a worker under a conductor appends `worker-started` `<tabId> <name>`; a worker under any other agent
  appends nothing.
- A conductor's worker that settles appends one `worker-ended` `<tabId> done`, with ` · <reason>` from its last
  answer when readable; an orphaned one `orphaned`; one whose tab closes first `closed`; never two ends for one
  settle-then-close.
- `jarvisstate` Timeline and Delta leave the six kinds out; the existing kinds still flow.

### Task 5: Hub hosts the pane
**Depends on:** Task 3 (opens launcher and record tabs)
**Files:** `frontend/app/view/jarvis/briefsurface.tsx`, `frontend/app/view/jarvis/briefbehind.tsx`, `frontend/app/view/jarvis/hubhistorytab.tsx`, `frontend/app/view/jarvis/openref.ts`, `frontend/app/view/jarvis/openref.test.ts`, `frontend/app/view/jarvis/jarvisstore.ts`, `frontend/app/view/jarvis/briefsheet.tsx`, `frontend/app/view/jarvis/runsheet.tsx`, `frontend/app/view/jarvis/briefcomposer.tsx`, `frontend/app/view/jarvis/briefcomposertarget.ts`, `frontend/app/view/jarvis/briefcomposertarget.test.ts`, `frontend/app/view/jarvis/briefsheetmodel.ts`, `frontend/app/view/jarvis/briefsheetmodel.test.ts`, `frontend/app/view/jarvis/briefpeekview.tsx`, `frontend/app/view/jarvis/briefrunsheet.tsx`, `frontend/app/view/jarvis/linkingdevhooks.ts`, `frontend/app/view/jarvis/newruncontrol.tsx`, `frontend/app/view/jarvis/recordbandview.tsx`, `frontend/app/view/jarvis/briefrestore.ts`, `frontend/app/view/jarvis/briefrestore.test.ts`, `frontend/app/view/orchestrate/dagmodal.tsx`, `frontend/app/cockpit/uiclient.ts`, `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/whenstate.ts`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-hub-pane.mjs`

Hub draws the workspace pane under `HUB_PANE` beside the one-column index, the chunk sidebar's width reserve gone;
until Task 10 removes it, the chunk sidebar keeps drawing as the overlay it is, over the pane's right edge while a
chunk is selected.
The pane is always open; History is its first tab and its rest state (header decision), drawing what the History
popover drew, with mark seen. The Behind you line's History button selects it and reads pressed. Runs open as run
tabs (Activity, Tasks, Graph, Settings), a channel with no run as a launcher tab, a record as a record tab, a dag or a
dag task as its run's tab with the DAG modal over Hub as today; every Hub landing in `openref.ts` goes through
`openWorkspaceTab(HUB_PANE, …)` and lands on Hub. The run sheet (`briefsheet.tsx`, `runsheet.tsx` and what only they
use), the record peek modal and the History popover are removed. `briefrunsheet.tsx` stays: only its sheet-only part
(`SheetShell`) goes, and `useRunSettingsEditor`, `saveRunAsDefaults`, `ResolvedNote`, `USE_FOR_NEW_RUNS_TITLE`,
`RunSettingsPanel` and `SHEET_BTN` remain for their other users. `briefpeekview.tsx` keeps `RecordPeekBody`. The pane keeps the Agent pane's width rules, its
resize, collapse and expand, and the narrow rule (header decision). Pane keys: the Agent pane's tab switching and
closing bindings act on Hub's pane on the Jarvis surface; Hub's row cursor and open key stay on the index, and
opening a row opens its tab (`docs/keyboard-shortcuts.md` updated). State changes: a tab opening slides the
indicator (moment 9) and enters (moment 1); the strip/expanded swap tweens width as the Agent pane's does.

Acceptance:
- With nothing opened, Hub's pane shows History active, no close control on it; closing every other tab returns to
  it; History's mark seen moves the cursor as before.
- Opening a run row, a run address from the palette, a dag, a record address, and New run on a project with no run
  each open one tab in Hub's pane and switch to Hub; a second open of the same item activates its tab.
- Hub's tab list and width are apart from every agent's: an agent's pane opening a tab leaves Hub's unchanged.
- At a window that leaves the index under 360px the pane is its strip showing each tab as an icon; opening a row
  expands it over the index.
- No run sheet, record peek or History popover remains, and nothing imports the removed files.
- Scenario `hub-pane` steps: `rest` (History active, Behind you's button pressed: board HubRest), `run-settings`
  (a run row opens its tab and its Settings view, `[data-workspace-run-settings]`, shows: board HubRun; the view's
  content is Task 2's, which Final has landed), `launcher`, `record`, `narrow` (960px window: the
  strip with icons, then a row opening expands it: board HubNarrow), `keys` (the pane's next-tab and close keys act
  on Hub's tabs).

### Task 6: Scenarios off the run sheet, peek and History popover
**Depends on:** Task 5 (migrates scenarios to what it builds)
**Files:** `scripts/cdp/scenarios-brief-act.mjs`, `scripts/cdp/scenarios-brief-peek.mjs`, `scripts/cdp/scenarios-brief-polish.mjs`, `scripts/cdp/scenarios-brief.mjs`, `scripts/cdp/scenarios-cockpit.mjs`, `scripts/cdp/scenarios-code.mjs`, `scripts/cdp/scenarios-conductor-tree.mjs`, `scripts/cdp/scenarios-dag-run-settings.mjs`, `scripts/cdp/scenarios-dag.mjs`, `scripts/cdp/scenarios-final.mjs`, `scripts/cdp/scenarios-hub-layout.mjs`, `scripts/cdp/scenarios-hub-waiting.mjs`, `scripts/cdp/scenarios-jarvis.mjs`, `scripts/cdp/scenarios-jira-sidebar.mjs`, `scripts/cdp/scenarios-motion-brief-controls.mjs`, `scripts/cdp/scenarios-motion-brief.mjs`, `scripts/cdp/scenarios-motion-run-sheet.mjs`, `scripts/cdp/scenarios-palette.mjs`, `scripts/cdp/scenarios-plan-review.mjs`, `scripts/cdp/scenarios-runs.mjs`, `scripts/cdp/scenarios-shared.mjs`, `scripts/cdp/scenarios-usage.mjs`, `scripts/cdp/scenarios.mjs`

Every scenario that opened the run sheet, the record peek or the History popover drives Hub's pane instead (the run
tab, its Settings view, the launcher tab, the record tab, the History tab). Scenarios that only measured the sheet's
own motion are deleted with their registrations; one that checked a behavior the pane keeps is moved to its tab.

Acceptance:
- Each scenario in this task's Files passes against the dev app, or is deleted with its registration in
  `scenarios.mjs` because it only checked the removed sheet, peek or popover.
- No scenario references `data-jarvis-brief-sheet`, `data-jarvis-peek-*`, `data-jarvis-history`,
  `briefSheetOpenAtom` or `briefPeekRecordAtom`.

### Task 7: The timeline model
**Depends on:** none
**Files:** `frontend/app/view/jarvis/hubtimelinemodel.ts`, `frontend/app/view/jarvis/hubtimelinemodel.test.ts`

Pure `hubTimeline(input: TimelineInput): HubTimeline`, deciding what the Timeline view draws, from the header's
derivation rules and the event `text` formats Task 4 writes (the model reads the strings; it does not wait for
Task 4).

```ts
type TimelineInput = { effort: Effort; runs: Run[]; workers: AgentVM[]; conductorTab: string | null;
    seenTs: number | null; now: number; runWaits: Record<string, RunWait | null> };
type PinnedLine = { kind: "run" | "agent"; id: string; work: string; chunk: number | null; state: string; since: number };
type TimelineEntry =
    | { kind: "call"; ts: number; text: string; chunk: number | null }
    | { kind: "run"; ts: number; runId: string; title: string;
        state: "started" | "landed" | "held" | "failed" | "cancelled" | "done"; reason: string | null; chunk: number | null }
    | { kind: "worker"; ts: number; tabId: string; name: string; state: "started" | "done" | "orphaned" | "closed";
        reason: string | null; chunk: number | null }
    | { kind: "chunks-added"; ts: number; count: number; chunk: number | null }
    | { kind: "done-line"; ts: number; done: number; total: number; chunk: number | null }
    | { kind: "parked"; ts: number; chunk: number; label: string }
    | { kind: "checkin"; ts: number; answer: "raised" | "keep going" | "stop"; from?: number; to?: number }
    | { kind: "paused" | "resumed"; ts: number };
type HubTimeline = { pinned: PinnedLine[]; fresh: (TimelineEntry & { isNew: true })[]; seen: TimelineEntry[]; newCount: number };
```

Acceptance:
- Entries run newest first; `fresh` holds every entry newer than `seenTs` (calls included), `seen` the rest, and
  `newCount` is `fresh.length`; a null `seenTs` puts everything in `fresh`.
- Calls exclude the bookkeeping notes the header names; a manual initiative's timeline holds its chunk notes and its
  runs only.
- A run gets a started entry and, once ended, an end entry with its state and reason; a held run's reason is its
  land or hold reason. Live runs and live workers are pinned until they end and appear in the feed as started.
- Each entry names its 1-based chunk when its source names one; a worker's end names the chunk from its label.
- Malformed event `text` yields no entry rather than a wrong one.

### Task 8: Hub's Initiative tab: head and Timeline
**Depends on:** Task 1 (fills `HubInitiativeTab`), Task 7 (draws `hubTimeline`)
**Files:** `frontend/app/view/jarvis/hubinitiativetab.tsx`, `frontend/app/view/jarvis/hubtimeline.tsx`, `scripts/cdp/scenarios-hub-timeline.mjs`

The tab Hub draws for an initiative, as the HubPane, HubPaused and InitTimeline boards show it. Head: the header
(title, mode badge, chunks done of total with its bar, what is working now, the branch), from `initiativeOverview()`;
for a conductor's initiative the existing autonomy band (`autonomyband.tsx`: doing now, Make manual, Go to
conductor, the one control its state needs, landing, check-in threshold, spend); parked chunks as amber waiting cards
with Unblock, which sets the chunk back to `pending` through the same effort write the in-place plan's Unblock
makes (`briefmutations.ts`). The band's "what it added" control switches the tab to Plan with `showAdded` toggled.
Then the Timeline / Plan switch (Plan draws `HubPlanView`), the choice kept on the tab's `view`; a
conductor's initiative defaults to Timeline, a manual one to Plan, and Timeline's switch label carries the new count
("9 new"). Timeline: the pinned live lines, then the feed newest first: calls as lines on a rail, run and worker
cards with state and reason, the other entries as lines, a "Since you last looked" divider between fresh and seen,
fresh entries marked. Each entry's chunk link switches the tab to Plan with that chunk open; a run card's Open run
opens its run tab in Hub's pane; a worker's Open agent goes to its row on the Agent surface. No mark-seen control;
opening the tab moves no cursor. A manual initiative has no band, no check-in and no Pause. Colors from `@theme`
tokens only. State changes: a new entry enters at the top (moment 1, burst-guarded as moment 5); a pinned line
leaving reflows (moment 2); the Timeline/Plan switch slides its indicator (moment 9) and swaps the view (`ViewSwap`);
the new count ticks (moment 12).

Acceptance:
- A conductor's initiative opens on Timeline with header, band, pinned lines and feed; Pause, Resume, Keep going,
  Stop and Unblock act as they do in Hub's plan band today.
- The divider sits between the newest seen entry and the oldest fresh one; with nothing fresh there is no divider
  and no count.
- A chunk link sets the tab to `view: "plan"` and `open` to that chunk; Open run opens the run tab in Hub's pane.
- Scenario `hub-timeline` steps: `timeline` (a conductor initiative on Timeline, pinned run and agent lines, a held
  run card beside its retry call, the divider and new marks: board HubPane), `paused` (paused band with Resume, two
  parked cards with Unblock, the paused entry: board HubPaused), `alone-600` (the tab at 600px: board InitTimeline),
  `chunk-link` (an entry's chunk link sets the tab's view to Plan and `open` to its chunk, read from the store;
  Task 10's `open-row` step checks the rendered chunk).

### Task 9: Hub's Plan view
**Depends on:** Task 1 (fills `HubPlanView`)
**Files:** `frontend/app/view/jarvis/hubplanview.tsx`, `frontend/app/view/agents/workspaceoverview.tsx`, `scripts/cdp/scenarios-hub-plan.mjs`

Plan groups chunks In progress, Next and Done with the conductor overview's chunk rows: the row is extracted from
`workspaceoverview.tsx` into a shared component taking optional edit controls, the overview passing none (it stays as
it is). Hub's Plan adds every edit Hub's opened plan and chunk sidebar have today (spec decision 15): each row's status
menu, Add a chunk, chunk rename, move up and down, move to a stage, chunk delete, stage rename and delete, and on an
open chunk a note composer with each note's edit and delete, through the existing effort writes (`briefmutations.ts`,
`trackeredit.ts`, the `TrackerEdits` the in-place plan uses). The chunk-move keys move the open chunk: Plan sets
`chunkMoveAtom` while it shows an open chunk. With `showAdded`, chunks added since handoff carry the added mark the
in-place plan draws. An open chunk shows its
notes in place, newest first with the earlier-notes fold. It is read-only while a conductor drives (same rule as
today). A manual initiative shows Run autonomously, as Hub's index offers it. The open chunk is the tab's `open`.
State changes: a chunk changing group moves (moment 17); notes unfold in place (moment 15); a failed write nudges
(moment 13); a status change flashes (moment 14).

Acceptance:
- A manual initiative's Plan changes a chunk's status, adds, renames, moves (buttons and the chunk-move keys),
  restages and deletes a chunk, renames and deletes a stage, and adds, edits and deletes a note, each persisted.
- While a conductor drives, no edit control shows and the chunk-move keys do nothing.
- The Agent surface's overview rows render as before (scenario `conductor-pane` still passes).
- Scenario `hub-plan` steps: `plan` (a manual initiative on Plan, a chunk open with its notes and the earlier-notes
  fold, Run autonomously: board HubPlan), `edit` (a status change, an added and a moved chunk, a note added then edited), `added` (`showAdded` marks
  the chunks added since handoff).

### Task 10: Initiatives open as Hub tabs
**Depends on:** Task 5 (shares briefsurface.tsx and openref.ts), Task 6 (shares scenario files), Task 8 (adds its head menu and opens its tab), Task 9 (its Plan replaces the in-place plan)
**Files:** `frontend/app/view/jarvis/briefsurface.tsx`, `frontend/app/view/jarvis/briefinitiatives.tsx`, `frontend/app/view/jarvis/chunksidebar.tsx`, `frontend/app/view/jarvis/sidebarnotes.ts`, `frontend/app/view/jarvis/sidebarnotes.test.ts`, `frontend/app/view/jarvis/briefnav.ts`, `frontend/app/view/jarvis/briefnav.test.ts`, `frontend/app/view/jarvis/briefprimitives.tsx`, `frontend/app/view/jarvis/jarvisstore.ts`, `frontend/app/view/jarvis/openref.ts`, `frontend/app/view/jarvis/openref.test.ts`, `frontend/app/view/jarvis/inlinetrackerview.tsx`, `frontend/app/view/jarvis/inlinetracker.ts`, `frontend/app/view/jarvis/inlinetracker.test.ts`, `frontend/app/view/jarvis/hubinitiativetab.tsx`, `scripts/cdp/scenarios-jira-details.mjs`, `scripts/cdp/scenarios-auto-plan.mjs`, `scripts/cdp/scenarios-brief-act.mjs`, `scripts/cdp/scenarios-brief-polish.mjs`, `scripts/cdp/scenarios-brief.mjs`, `scripts/cdp/scenarios-cockpit.mjs`, `scripts/cdp/scenarios-hub-initiatives.mjs`, `scripts/cdp/scenarios-jira-initiative.mjs`, `scripts/cdp/scenarios-jira-post.mjs`, `scripts/cdp/scenarios-jira-sidebar.mjs`, `scripts/cdp/scenarios-hub-plan.mjs`, `scripts/cdp/scenarios.mjs`

Opening an initiative in Hub selects its row and opens its tab; a chunk opens inside its initiative's tab on Plan
with that chunk open; the index no longer expands a plan in place, and the chunk sidebar is removed (`chunksidebar.tsx`
and what only it uses). The in-place plan goes: `InitiativeDetail` and its band and Unblock leave
`inlinetrackerview.tsx`, while `TONE_FG`, `ToneIcon`, `TrackerEdits` and what `effortdetailview.tsx` and
`peekeffort.tsx` use stay; Hub's chunk-move binding to the cursor row goes (Plan owns it). The initiative's actions
that lived on the in-place plan move to a menu button on the tab's header (spec decision 11): Work on, Open activity,
Rename (editing the header title in place), Details, Move to project, Post to Jira, Pause or Resume, Archive or
Unarchive, and Delete with its confirm, built on `showInitiativeMenu` and the handlers Hub wires today. The router's
initiative landing opens the tab in Hub's pane. Scenarios that drove the
in-place plan or the chunk sidebar drive the tab instead.

Acceptance:
- Clicking an initiative row, its open key, and an `effort:` address each open its tab in Hub's pane with the row
  selected; a conductor's lands on Timeline, a manual one on Plan; a `chunk` target lands on Plan with that chunk open.
- No chunk sidebar or in-place plan remains, and nothing imports the removed files.
- The header menu's each action does what the in-place plan's did: rename, details, activity, Post to Jira, pause or
  resume, archive or unarchive, and delete after its confirm.
- Each scenario in this task's Files passes, or is deleted with its registration when it only checked the removed
  views.
- Scenario `hub-plan` step `open-row`: an initiative row's click opens its tab with the row selected, and its chunk
  address opens Plan with that chunk rendered open; step `menu`: the header menu renames the initiative and opens
  Details.
