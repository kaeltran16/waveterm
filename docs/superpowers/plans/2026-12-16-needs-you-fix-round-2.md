# One needs-you list and one set of status words: fix round 2

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-16-needs-you-list-and-status-words-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/jarvis ./pkg/jarvisstate ./pkg/agentask ./pkg/remotemode ./pkg/orchestrate ./pkg/wshrpc/... ./cmd/wsh/cmd`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs needs-you status-words brief-act hub-waiting hub-runs auto-hub auto-tile cockpit-thumbs lead-tile agent-tree agent-header agent-workers conductor-tree workspace-run sessions-list-states project-overview brainstorm-run-landed`

Round 1's Final passed 301 of 301. Main then landed the conductor close, stop and continue run, and the lead merged it into this
branch (36358fe16). In that merge the initiative row keeps this run's words: a start the CPU gate refused reads **queued**, and an
initiative whose conductor's tab is closed reads **asleep** (`docs/reference/status-words.md`), where the conductor run had
"waiting" for both. This round fixes what the tasks reported left open in this run's own feature, and runs the Final again on what
lands.

Rules for every task:

- The spec decides the words and whose a wait is. Fix the app when it is wrong, the step only when the step is wrong, and never
  loosen what a step proves. Say in your report which it was and how you know.
- `pkg/conductor`, `pkg/effortauto`, the close dialog, `autonomyBand`, and `lineOf` and the controls of the Conductor tab are the
  conductor run's. Do not edit those.
- Run a scenario with `ARC_FINAL_OUT=<mktemp dir> node scripts/cdp/final-verify.mjs <scenario>`, one app at a time, only with
  6 GB free. A step waits on a condition with a deadline, never a fixed sleep.
- A fix to logic a unit test reaches gets a table row in that function's existing test.
- A task that edits a source of `task sync:remoteweb` runs it and commits the bundle.

### Task 1: Hub's History and a held land say what they should
**Depends on:** none
**Model:** claude-opus-5-5
**Files:** `frontend/app/view/jarvis/briefingstore.ts`, `frontend/app/view/jarvis/briefingstore.test.ts`, `frontend/app/view/jarvis/briefrunrows.ts`, `frontend/app/view/jarvis/briefrunrows.test.ts`, `frontend/app/view/jarvis/briefrows.ts`, `frontend/app/view/jarvis/briefrows.test.ts`, `frontend/app/view/jarvis/briefingmodel.ts`, `frontend/app/view/jarvis/briefingmodel.test.ts`, `scripts/cdp/scenarios-brief-act.mjs`, `scripts/cdp/scenarios-hub-runs.mjs`
- **Mark seen can leave a row in History.** `markBriefingSeen` moves the cursor to the time the snapshot's query started, and
  History keeps every event at or after the cursor, so an event written while that query ran is shown but not cleared by the click.
  Task 10 found this by reading the code; it would explain `brief-act` step 20 seeing one of two rows stay. Confirm it, and make the
  cursor cover every row History showed when Mark seen was pressed, while an event that arrives after the click still shows. Undo
  restores exactly the rows it cleared.
- **A held land with an owner reads its owner.** A run with both an unverified item of yours and a land its conductor holds reads
  "land held" with no owner on its Hub row. Use `ownedWord` with the owner of the wait the row is for, so it reads "land held ·
  conductor has it" (or "waits on you"), as every other surface does.

Acceptance: a table row for each in the functions' existing tests; `brief-act` passes whole, three times in a row in its own app;
a `hub-runs` step shows the held land's owner, seen failing without the fix.

### Task 2: An ended plan reviewer that failed reads failed
**Depends on:** none
**Model:** claude-opus-5-5
**Files:** `frontend/app/view/agents/agentstateview.ts`, `frontend/app/view/agents/agentstateview.test.ts`, `frontend/app/view/agents/sessionfacts.tsx`, `scripts/cdp/scenarios-agent-header.mjs`, `scripts/cdp/scenarios-agent-workers.mjs`
- `agentEndWord` reads a run's ended reviewer or verifier as done. A plan reviewer whose last round failed, or a final verifier
  whose verdict failed, keeps reading done on its own page and pill while the fold beside it carries the failure. It reads
  **failed** in the error tone, as a failed task's ended worker does; a passed one keeps done. Read the verdict from the run or dag
  the page already loads; an old record with no verdict keeps done.
- `agent-header` step 9 failed once in three runs: its dismissed state read "idle" but the pill and both dots read tone "other" in
  place of "muted", while the screenshot shows them muted. The step reads after a fixed 400 ms nap during a color fade. Make it
  wait, with a deadline, until the tones settle on muted, and keep checking that they do.

Acceptance: a table row in `agentstateview.test.ts` for a failed and a passed plan review and final verdict; an `agent-workers` or
`agent-header` step shows the failed reviewer's word, seen failing without the fix; `agent-header` passes whole.

### Task 3: The scenarios this run reworded still pass
**Depends on:** none
**Model:** claude-sonnet-5-5
**Files:** `scripts/cdp/scenarios-motion-brainstorm.mjs`, `scripts/cdp/scenarios-motion-dag-peek.mjs`, `scripts/cdp/scenarios-plan-review.mjs`, `scripts/cdp/scenarios-transcript-arc.mjs`, `scripts/cdp/scenarios-sessions.mjs`, `scripts/cdp/scenarios-sessions-detail-states.mjs`, `scripts/cdp/scenarios-auto-plan.mjs`, `scripts/cdp/scenarios-hub-initiatives.mjs`
These scenarios are not in the Final. This run changed the words they read, and nobody ran them since.

- Run each scenario that registers from these files once, one app at a time: `motion-brainstorm`, `motion-dag-peek`, `plan-review`,
  `transcript-arc`, the sessions scenarios (`sessions-pin` among them) and `sessions-detail-states`, `auto-plan` and
  `hub-initiatives`. Find each one's name in its file.
- Fix any step that fails because it reads an old word, to the spec's word. Known: `auto-plan` step 7 expects the row of an
  initiative whose conductor's tab is closed to read "waiting"; it reads "asleep" now (the band's own text is the conductor run's
  and stays).
- A step that fails for any other reason, also on main: rerun it once alone; if it still fails, report it with its detail and do
  not change it.

Acceptance: each scenario listed passes, or its remaining failure is reported with evidence that it fails the same on main.
