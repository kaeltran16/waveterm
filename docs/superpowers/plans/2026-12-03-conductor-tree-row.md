# Conductor row in the agent tree

**Verify:** `node scripts/verify.mjs ./pkg/conductor`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs conductor-tree auto-tile`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\conductor-tree-row\project\Main.dc.html

The canvas (Main, States, Cases boards) is the spec. Decisions beyond it, with why:

- **Run-to-conductor link: the run's own `effortref`, not the chunk workref nor the lead tab's parent.** The goal
  offered workrefs or the lead tab's parent; both fail a board. A run's workref is detached at evidence seal
  (`DetachRunFromChunk`, `pkg/wshrpc/wshserver/wshserver_runs.go`), so a landed run loses it and the Main board's
  "3 runs landed" fold could never fill. No lead tab carries a parent today (a backend change), `agent:parenttab`
  already means an agentworker child (stop sweeps, held notices, `workFinished` in `pkg/conductor`), and the Cases
  board's run with no lead has no lead tab to carry one. `Run.effortref` is the durable record CreateRun writes
  the workref from (same `--effort/--chunk`), it survives the seal, and every run (leadless too) has it: the tree
  joins `effortref.effortoid` to the initiative whose `autonomy.conductor` is `tab:<id>` (`conductorsAtom`).
  Frontend only, no wire change.
- **Which runs nest:** `run.autonomous` and an `effortref` naming the conductor's initiative. Oids compare bare
  (strip an `effort:` prefix both sides). Known limit, accepted: `run.autonomous` is the launch Approvals snapshot,
  so a human's run on that initiative started with Autonomous approvals (picked, or the profile default) nests
  too; a non-autonomous human run stays top-level. Matching `run.origintranscript` to the conductor's transcript
  instead was declined: a restarted conductor's older runs and its agentworkers' runs would fall out, which is
  the commoner case than a human starting autonomous runs on an initiative a conductor is driving.
- **The conductor row is its `ParentRow`**, with a `conductor` prop beside `lead`: it keeps everything a plain
  agent row has (context menu, subagent and shell-task reveal, start error, commit mark, the asking/review button,
  its nested check rows). Only the mark, title word or badge, fold chip and chunk line are conductor-specific.
- **Landed means `runComplete(run)`.** A finished run that did not land (cancelled, final failed, land held)
  stays among the live runs: it wants a look. The fold holds only runs still in the tree; a run whose tabs are
  all gone has no row today and keeps none.
- **Nested runs sit in the conductor's project group** whatever their own checkout's name (a conductor's runs
  may run in its initiative worktree).
- **Fold chip:** default open; label counts the runs under it (`1 run`, `N runs`), or with none the agents it
  started (`1 agent`, `N agents`); no chip when nothing nests (the kickoff row). Aria `Hide runs`/`Show runs`.
  The landed fold sits last, so a plain open/closed toggle never pushes live rows down (unlike a run's done fold).
- **Title word:** the conductor's own question wins (`asking` / the review button, as today) over its autonomy
  word. The `N asking` badge shows only while folded and counts what asks under it.
- **Mark (compass), the way `leadMark` tones a lead:** kickoff and auto follow the session: acting (working, not
  standing by) accent + pulse, asking warning + pulse, otherwise accent still while a run under it is live, muted
  still when none is. check-in warning still (row tinted like an asking row); paused, usage limit, stopping and
  review muted still; done success still.
- **Second line:** kickoff `kickoff`; auto, paused, usage, stopped, review `{done}/{total} chunks · {activechunk}`
  (`{done}/{total} chunks` with no active chunk); check-in `plan grew from {baseline} to {total} chunks` in
  warning; done a check + `{done}/{total} chunks done` in success. Clicking it opens the initiative
  (`openTarget(model, { kind: "effort", effortId })`, as the Cockpit tile does) without focusing the row. The
  title stays the session name (`Conductor: <title>`).

### Task 1: Tree model nests a conductor's runs and agents
**Depends on:** none
**Files:** `frontend/app/view/agents/runlineage.ts`, `frontend/app/view/agents/runlineage.test.ts`, `frontend/app/view/agents/agenttreemodel.ts`, `frontend/app/view/agents/agenttreemodel.test.ts`, `frontend/app/view/agents/runlineagestore.ts`, `frontend/app/view/agents/agents.tsx`

`buildAgentTree` lays out a conductor (a roster agent whose tab id is a key of the conductors map) as a
`conductor` row with its runs and started agents beneath it, per the header's link and landed rules;
`treeRowsAtom` passes `conductorsAtom`. Interfaces Task 4 renders:

```ts
// RunInfo (runInfoOf, from the lead's Run)
effortOid?: string;   // bare oid of run.effortref.effortoid
autonomous?: boolean; // run.autonomous
// AgentTreeRow additions
| { kind: "conductor"; agent: AgentVM; project: string; effort: EffortSummary; open: boolean;
    runs: number; agents: number; attn: number; runsLive: boolean }
| { kind: "landed"; project: string; conductorId: string; count: number; open: boolean }
// lead | run | worker | stage | final | done | queued rows gain depth?: number (1 under a conductor, else absent)
buildAgentTree(agents, lineage, folds, focusId, conductors: Record<string, EffortSummary> = {})
// TreeFolds gains landedOpen: ReadonlySet<string> (conductor tab ids); collapsed also holds conductor tab ids
toggleConductorCollapsed(tabId: string): void   // runlineagestore.ts
toggleConductorLandedOpen(tabId: string): void  // runlineagestore.ts
```

Acceptance:
- Under an open conductor, in order: each live run's rows (head at depth 1, its rows one level further), the agents
  it started (parent rows at depth 1, their own workers deeper), then one `landed` row; opening it lists each
  landed run's rows at depth 1. No `landed` row when nothing landed.
- A run with workers but no lead in the roster nests as a `run` row at depth 1.
- A non-autonomous run on the conductor's initiative, and any run when the conductor's tab is not in the
  roster, stays a top-level row as today.
- A conductor's own brainstorm check and judge rows still follow it (as a plain agent's do), before its runs.
- Folded (`collapsed` has the tab id): only the conductor row; `attn` counts what asks under it (worker asks the
  human holds, an asking lead, an asking started agent, an asking check). The group `attn` counts the conductor's
  own ask as it does today. `runs` counts live + landed runs; `runsLive` is true
  while a live run is under it. Group `count`/`attn` are the same folded or open.
- `rowFocusKey` of a conductor row is its agent id; the landed row has none.

### Task 2: Conductor row model
**Depends on:** none
**Files:** `frontend/app/view/agents/conductorrowmodel.ts`, `frontend/app/view/agents/conductorrowmodel.test.ts`

A pure `conductorRow(effort: EffortSummary, session: { state: AgentVM["state"]; acting: boolean }, runsLive: boolean): ConductorRowView`
with `ConductorRowView = { mark: { tone: "accent" | "warning" | "muted" | "success"; pulse: boolean }; word?: { text: string; tone: "warning" | "muted" }; line: { text: string; tone: "muted" | "warning" | "success"; done: boolean }; tint: boolean }`
(tone names are `LEAD_MARK_CLASS` keys), deciding the header's mark, title word and second line per autonomy state.

Acceptance:
- Each state gives the header's mark, word and line: kickoff (no word, `kickoff`), auto (no word, chunks line),
  checkin (`check-in` warning, `plan grew from 6 to 9 chunks` warning, tint), paused/usage/stopped/review (words
  `paused`, `usage limit`, `stopping`, `review`, muted mark), done (no word, success mark, `9/9 chunks done`,
  `done: true`).
- Auto mark: acting → accent pulse; asking → warning pulse; idle with `runsLive` → accent still; idle without →
  muted still. An asking session gives no autonomy word.
- The chunks line drops ` · {activechunk}` when the initiative has no active chunk.

### Task 3: Conductors fixture carries runs under a conductor
**Depends on:** none
**Files:** `scripts/cockpit-fixtures/scenarios.mjs`, `scripts/cockpit-fixtures/scenarios.test.mjs`, `scripts/cockpit-fixtures/validate.mjs`, `scripts/gen-cockpit-fixtures.mjs`, `frontend/app/view/agents/devmock.ts`, `scripts/cdp/scenarios-auto-tile.mjs`

`conductors(now)` returns `{ agents, efforts, runs, dags }`: `runs`/`dags` are WaveObj-shaped (`otype`, `oid`,
`version`) Run and TaskGroup records; roster agents name them by `runId`, and the conductor's runs carry
`autonomous: true` and an `effortref` naming its initiative. `loadDevMockRoster` puts a fixture's runs and dags
into the object store (`WOS.updateWaveObject`) so the tree's lineage reads them; `validateScenario` checks them.
The existing three conductors keep their states, ids and efforts (the `auto-tile` scenario reads them).

Acceptance:
- `cond-work` (auto) has: one live run with its lead tab and two working worker tabs (dag of 5, 3 done), one
  agent it started (`parentTabId: "cond-work"`), and three landed runs whose lead tabs are in the roster. A
  landed run has run status done, land landed, and dag status done (`runFinished` reads the dag's status before
  the run's, so a running dag would nest it as live).
- `cond-paused` has one live run whose two worker tabs are in the roster and whose lead is not.
- A top-level user run (lead + one worker, no `effortref`) and a plain user agent are in the roster.
- `validateScenario` accepts it and rejects a run or dag with no `oid`, and an agent `runId` naming no fixture
  run; `npm run cockpit:fixtures -- conductors` writes it and reports the run count.
- `auto-tile` still passes (Final runs it). It hands every `conductors()` agent to `setRoster`, so the new tabs
  join its Cockpit board: if they move or add a tile, its arrange or reads change here to keep its steps' checks.

### Task 4: Render the conductor row and its nested runs
**Depends on:** Task 1 (renders its conductor and landed rows and run-row depth), Task 2 (uses `conductorRow` and `ConductorRowView`), Task 3 (its scenario arranges the conductors fixture's runs)
**Files:** `frontend/app/view/agents/agenttree.tsx`, `frontend/app/view/agents/conductorrow.tsx`, `scripts/cdp/scenarios-conductor-tree.mjs`, `scripts/cdp/scenarios.mjs`

The tree draws a `conductor` row through `ParentRow` with a `conductor` prop beside `lead` (the header's
ParentRow decision); `conductorrow.tsx` holds only its compass mark, title word or `N asking` badge, fold chip
and clickable chunk line. It also draws
`landed` rows (green check, `N runs landed`, chevron, the done fold's look), and every run row kind shifts by its
`depth` (padding and guides). Motion: rows entering, leaving and reflowing on a fold use the tree's existing
`cardVariants` + popLayout (moments 1, 2); the mark's pulse uses `PULSE` (moment 7); the chip chevron uses
`turnTransition`; the done line's check is `DrawCheck` (moment 16). New scenario `conductor-tree`, registered in
`scripts/cdp/scenarios.mjs`, arranges the conductors fixture in the dev app and screenshots each board. Its
arrange sets the roster (`setRoster`) and efforts (`devMockEffortsAtom`) and puts the fixture's runs and dags into
the object store itself (`WOS.updateWaveObject`, as `scenarios-cockpit-thumbs.mjs` does): `loadDevMockRoster`
reads `active.json` only at boot. Teardown restores the roster and efforts.

Acceptance, each a step of `conductor-tree`:
- `main`: `cond-work` standing by (idle) with its live run reads accent and still, `Conductor: <title>`, chip
  `4 runs` open, line `{done}/{total} chunks · {activechunk}`; under it in order the live run (depth 1), its two
  workers (depth 2), the started agent (depth 1), `3 runs landed` (depth 1); the user's run and agent at depth 0.
- `main-acting`: `cond-work` working pulses its mark.
- `main-menu`: right-clicking the conductor row offers the plain agent row's menu (Rename, Pin, Close agent).
- `main-landed`: clicking `3 runs landed` lists the three landed runs at depth 1; clicking again hides them.
- `main-fold`: clicking the chip hides every row under the conductor and its aria reads `Show runs`.
- `main-open`: clicking the chunk line opens the initiative and leaves the focused agent unchanged.
- `states`: setting `cond-work`'s autonomy state through kickoff, auto, checkin, paused, usage, stopped, review,
  done shows each mark tone, word and line the States board shows (check-in tinted; done green with its check).
- `cases-asking`: folded with a worker under it asking shows `1 asking` beside the title.
- `cases-long`: a long initiative title and long run and worker names truncate inside the 248 px tree, three
  levels deep, with no horizontal overflow.
- `cases-leadless`: `cond-paused` lists its leadless run at depth 1 with `no lead yet`.
- `gone`: with `cond-work` removed from the roster its runs are top-level rows.
