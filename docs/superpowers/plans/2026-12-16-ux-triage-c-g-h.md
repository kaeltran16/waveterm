# UX scan triage: initiative and conductor words, transcript rows, scenario timing

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-16-ux-triage-c-g-h-design.md` (the decisions; each row's finding, cause and proof are in the triage it names)
**Verify:** `node scripts/verify.mjs ./pkg/jarvisstate ./pkg/jarvis ./pkg/agentsessions ./pkg/conductor ./pkg/wshrpc/wshserver`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs hub-timeline conductor-tab auto-hub needs-you brainstorm-mode cockpit-thumbs settings-headless transcript-base rendered-bs-rows agent-rendered hub-layout plan-review-light diff-comments hub-waiting auto-tile workspace-run motion-dag-peek dag-peek`

The triage is `C:\Users\kael02\IdeaProjects\waveterm\.superpowers\ux-scan\fix\triage.md` (outside git): read the rows
of your batch there by id; steps and shots are in `merged.md` and `w1..w4\report.md` beside it. Every row was rechecked
on 5be98312d and reproduces in code.

Bounds for every task: run 2d41b224 (keep your place, the keys) and the run building triage batches A, B, D and F are
live beside this one; touch no file outside your Files line. Say things in the words the app uses today; no new design
tokens; no shortcut hints inside buttons. No test touches the user's installed Arc, its store or processes, or
`~/.claude.json`. One isolated app at a time per worker (`final-verify.mjs <scenario>`), and only with 6 GB free;
steps wait on a condition with a deadline, never a fixed sleep. A UI fix's scenario step must fail on the base and pass
after; logic gets a row in the function's existing table test.

### Task 1: Conductor tab and Hub words, who wrote the note, the avatar popup's names
**Depends on:** none
**Chunk:** Triage fixes: initiative and conductor words, transcript rows, scenario timing
**Files:** `frontend/app/view/agents/conductortabmodel.ts`, `frontend/app/view/agents/conductortabmodel.test.ts`, `frontend/app/view/jarvis/hubtimeline.tsx`, `frontend/app/view/jarvis/autonomymodel.ts`, `frontend/app/view/jarvis/autonomymodel.test.ts`, `frontend/app/view/jarvis/petpeekmodel.ts`, `frontend/app/view/jarvis/petpeekmodel.test.ts`, `scripts/cdp/scenarios-hub-timeline.mjs`, `scripts/cdp/scenarios-conductor-tab.mjs`, `scripts/cdp/scenarios-auto-hub.mjs`, `scripts/cdp/scenarios-needs-you.mjs`
Rows W2-53, W2-67, W2-68, W2-6, W2-27 (spec decisions 1-4, 9 and 18).
- Hub's timeline line for a ticked chunk reads `N of M chunks done`: a `hub-timeline` step reads it on the line its
  seeded `chunk-done` events draw. The Conductor tab's stale note says `a chunk done` / `N chunks done`; no text says
  "done line moved". Leave `scenarios-auto-plan.mjs`'s "Done line moved" check alone: it reads a fixture summary.
- `byChunk` names `chunk 5 held` / `chunk 50 started`. The `conductor-tab` stale step reads the new chunk and done
  words (seed the stale fixture with a held chunk and a ticked one if it has neither).
- The footer reads `all chunks done` when every chunk is done or skipped; otherwise unchanged. A `conductor-tab` step
  with every chunk done reads it (fails on the base: "nothing working yet").
- `autonomyFace`'s `who` follows decision 4: `you`, `agent` for another agent's session, else `conductor` (no last
  note, no author, the done state). Rows for each in `autonomymodel.test.ts`; `briefrows.test.ts` and `auto-hub` step
  2 keep reading `conductor`. An `auto-hub` step where the auto row's last note is another agent's reads `agent`: set
  that note within the scenario (in the page), not by adding a fixture row other scenarios count.
- `queueRows` titles a row with the matched roster agent's name, keeping `source` without a match. `needs-you` step 9
  (the avatar's agent row) also reads the agent's name in the row.
- Each model change gets a row in its existing table test.

### Task 2: Initiative Go words: creation note, advance, conductor session title, no-project text
**Depends on:** none
**Chunk:** Triage fixes: initiative and conductor words, transcript rows, scenario timing
**Files:** `pkg/jarvisstate/jarvisstate.go`, `pkg/jarvisstate/jarvisstate_test.go`, `pkg/jarvisstate/jarvisstate_effort_test.go`, `pkg/jarvis/effortops.go`, `pkg/jarvis/effortops_test.go`, `pkg/wshrpc/wshserver/wshserver_effort.go`, `pkg/agentsessions/agentsessions.go`, `pkg/agentsessions/agentsessions_test.go`, `pkg/conductor/conductor.go`, `pkg/conductor/conductor_test.go`, `frontend/app/view/jarvis/initiativeworkaction.ts`, `frontend/app/view/jarvis/initiativeworkaction.test.ts`
Rows W2-4, the advance row (3c1425e8), W2-55, W2-2 (spec decisions 5-8).
- `lastNoteOf` skips Arc's "effort created" note, named by one exported constant that `wshserver_effort.go` writes
  with; an effort whose only note is that one has no last note.
- `effort advance` activates a deferred chunk only when no pending or blocked chunk is open: one pick rule in
  `pkg/jarvis` that `advance` and `jarvisstate.nextChunkLabel` both call.
- A session whose first prompt is a conductor's opening is titled `Conductor: <initiative title>`.
- Run autonomously (the server error from `loadForStart`) and Work on (the toast) on an initiative with no project say
  one text naming the initiative's title and `... > Move to project`. Go test on the inserted title; TS test row.
- With another chunk still active after advance marks one done, advance activates nothing (table row).
- Table rows in each package's existing tests. No scenario step: server text and logic only, no rendered view.

### Task 3: Small rows: tree line, tile ask count, Settings swatch label
**Depends on:** none
**Chunk:** Triage fixes: initiative and conductor words, transcript rows, scenario timing
**Files:** `frontend/app/view/agents/brainstormmodel.ts`, `frontend/app/view/agents/brainstormmodel.test.ts`, `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/agents/settingsmodel.ts`, `frontend/app/view/agents/settingsmodel.test.ts`, `scripts/cdp/scenarios-brainstorm.mjs`, `scripts/cdp/scenarios-cockpit-thumbs.mjs`, `scripts/cdp/scenarios-settings.mjs`
Rows W1-7, W2-29 (count), W1-5 (label) (spec decisions 10-12 and 18).
- The brainstorm's tree line while it asks reads `question N`; `brainstorm-mode` step 7 (`scenarios-brainstorm.mjs`,
  "the agent's row reads asking question 5") reads `question 5`.
- The tile ask meta reads `N questions · Space to answer` for an ask of several questions; one question keeps
  `N options`. A `cockpit-thumbs` step with a tile asking several questions reads it.
- Settings' success swatch reads `Done / accept`, `Finished work, accepted diffs.` A `settings-headless` step opens
  Settings' appearance colours and reads that swatch's title.
- Table rows in the three model tests (the existing `asking question` and `Working / accept` expectations change).

### Task 4: Open step stays open past the 4000-record trim
**Depends on:** none
**Chunk:** Triage fixes: initiative and conductor words, transcript rows, scenario timing
**Files:** `frontend/app/view/agents/steprows.tsx`, `scripts/cdp/scenarios-transcript-base.mjs`, `scripts/cdp/transcript-fixture.mjs`
Row W3-34 (spec decision 13). Step rows (`steprows.tsx` near `key={step.index}` and the row key that uses
`row.step.index` / `row.steps[0].index`) key by `base + index`, as `narrationtimeline.tsx` keys folds and rows.
Acceptance: a new `transcript-base` step streams a synthetic transcript (in a temp folder, nothing under `~/.claude`)
into a live row past 4000 records with a fold and a step inside it open, and reads the step still open after at least
one trim; it fails on the base. Keep `transcript-fixture.mjs`'s existing callers' behaviour if you extend it.

### Task 5: Answered-question card keeps its question; the empty message box re-measures on width
**Depends on:** none
**Chunk:** Triage fixes: initiative and conductor words, transcript rows, scenario timing
**Files:** `frontend/app/view/agents/renderedbsrows.tsx`, `frontend/app/view/agents/agentcomposer.tsx`, `scripts/cdp/scenarios-rendered-bs-rows.mjs`, `scripts/cdp/scenarios-agent-rendered.mjs`
Rows W3-43, W3-30 (spec decisions 14-15).
- The answered-question card's origin note shrinks and truncates before the question does. `rendered-bs-rows` step at
  the compact width: the question shows more than its first letter (fails on the base, which cuts it to one).
- `useAgentComposer` re-measures the textarea's height when its width changes (ResizeObserver, disconnected on
  unmount). `agent-rendered` step at 1000x700 with the pane open: the empty box is one line high (as at 1600 wide),
  after the width settles; the step restores the viewport it found.

### Task 6: Scenario waits and fixtures: hub-layout across midnight, plan-review-light, hub-waiting tray
**Depends on:** none
**Chunk:** Triage fixes: initiative and conductor words, transcript rows, scenario timing
**Chunk:** Two scenario checks can still fail on timing: hub-layout across midnight, auto-tile chunk-lands under load
**Chunk:** Two scenario checks failed once at 100% CPU and passed alone: diff-comments start (30 s page wait after a reload), hub-waiting 'tray acts' (2 s wait)
**Files:** `scripts/cdp/scenarios-hub-layout.mjs`, `frontend/app/view/jarvis/briefingfixtures.ts`, `scripts/cdp/scenarios-plan-review.mjs`, `scripts/cdp/fixtures/models-plan-light.md`, `scripts/cdp/scenarios-hub-waiting.mjs`
Batch H rows: chunk 42 hub-layout, plan-review-light, chunk 56 (spec decisions 16-17). Test-only.
- hub-layout derives its expected today/earlier counts from the fixture rows' own dates, and passes with the page
  clock at 00:30 (a fixture base override or CDP time emulation; show it once). A `briefingfixtures.ts` change keeps
  every other caller's rows as they are.
- plan-review-light writes its own fixture plan whose tasks carry Files lines; `fixtures/models-plan.md` is unchanged.
  `final-verify.mjs plan-review-light` passes.
- hub-waiting's "tray acts" waits on its condition with a 15 s deadline instead of 2 s. (diff-comments' start is
  Task 7's: its wait is `reloadApp` in `scenarios-shared.mjs`.)
- Each changed scenario passes 3 times back to back, one of them with `task check:ts` running beside it.

### Task 7: Frame samples slowed, reloadApp's deadline, dag-peek reads t-3's first attempt
**Depends on:** none
**Chunk:** Triage fixes: initiative and conductor words, transcript rows, scenario timing
**Chunk:** Two scenario checks can still fail on timing: hub-layout across midnight, auto-tile chunk-lands under load
**Chunk:** Two scenario checks failed once at 100% CPU and passed alone: diff-comments start (30 s page wait after a reload), hub-waiting 'tray acts' (2 s wait)
**Files:** `scripts/cdp/scenarios-shared.mjs`, `scripts/cdp/scenarios-auto-tile.mjs`, `scripts/cdp/scenarios-workspace-run.mjs`, `scripts/cdp/scenarios-motion-dag-peek.mjs`, `scripts/cdp/scenarios-dag.mjs`, `scripts/cdp/live-run-fixture.mjs`, `scripts/cdp/scenarios-files.mjs`
Batch H rows: auto-tile chunk-lands, workspace-run Activity/Graph, motion-dag-peek 11 and 13, dag-peek n and n2,
chunk 56's diff-comments start (spec decisions 16-17). Test-only.
- One helper in `scenarios-shared.mjs` runs a sample slowed: CDP `Animation.setPlaybackRate` for browser-driven
  animations and a slowed page clock (`performance.now` and `requestAnimationFrame` timestamps) for motion's JS
  frames (height, x/y, layoutId), both restored in a `finally`. The four frame-sampling steps use it, and each catches
  a mid-frame (motion-dag-peek 13 and the workspace-run indicator's x included). Later steps see real speed.
- `reloadApp` waits for the shell up to a named 120 s deadline and throws a message naming the wait past it, instead
  of returning silently at 30 s. `diff-comments` passes.
- dag-peek n and n2 read the events of t-3's first attempt (or the fixture holds t-3 from respawning, keeping the
  default for its other callers): `dag-peek` passes all its steps.
- Each changed scenario passes 3 times back to back, one of them with `task check:ts` running beside it.
