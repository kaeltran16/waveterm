# One needs-you list and one set of status words: fix round 1

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-16-needs-you-list-and-status-words-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/jarvis ./pkg/jarvisstate ./pkg/agentask ./pkg/remotemode ./pkg/orchestrate ./pkg/wshrpc/... ./cmd/wsh/cmd`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs needs-you status-words brief-act hub-waiting hub-runs auto-hub auto-tile cockpit-thumbs lead-tile agent-tree agent-header agent-workers conductor-tree workspace-run sessions-list-states project-overview brainstorm-run-landed`

The Final on the merged result (a25457f) passed 299 of 301 steps. These two tasks fix the two that failed. Its saved results are
in the run's tree under `cdp-shots/` (`shots.json`, and the step's screenshots).

Rules for every task:

- The spec decides the words and whose a wait is. Fix the app when it is wrong, and the step only when the step is wrong; never
  loosen what a step proves. Say in your report which it was and how you know.
- A run on the same main owns `pkg/conductor`, `pkg/effortauto`, the close dialog, `autonomyBand`, and `lineOf` and the controls
  of the Conductor tab. Do not edit those.
- Run a scenario with `ARC_FINAL_OUT=<mktemp dir> node scripts/cdp/final-verify.mjs <scenario>`, one app at a time, only with
  6 GB free. A step waits on a condition with a deadline, never a fixed sleep. The `needs-you` scenario starts two real haiku
  sessions; do not run it more than you need to.
- A fix to logic a unit test reaches gets a table row in that function's existing test.
- A task that edits a source of `task sync:remoteweb` runs it and commits the bundle.

### Task 1: A lead back from a stop reads watching again
**Depends on:** none
**Model:** claude-opus-5-5
**Files:** `frontend/app/view/agents/cockpitsessionstore.ts`, `frontend/app/view/agents/cockpitsessionstore.test.ts`, `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/agents/agentsviewmodel.ts`, `frontend/app/view/agents/agentsviewmodel.test.ts`, `scripts/cdp/scenarios-agent-header.mjs`
`agent-header` step 8 failed. Its lead, idle at its prompt with its run executing, reads watching at first (spec: a run's lead with a
plan is watching). The run then gets a `leaddown` record (lead exited), and the header shows lead exited and Relaunch lead, which
passes. When the record is removed again (`leadDown(null)`, run still executing), the pill and the Session line read "your turn" in
the warning tone instead of watching, until the step's deadline. Same roster, same run, same idle report: only the stop came and
went.

- Find what the stop leaves behind that makes the lead's standing your turn afterwards (for example a dismissal or Idle-line
  entry, a cached run read, or the relaunch click's refusal), and fix it so a lead whose stop record is gone reads as it did before
  the stop. A lead the user has really been left with (no plan, or the run not under way) still reads your turn.
- If the step is what is wrong (it reads before the run's update can reach the window), make it wait on that update; say why.

Acceptance: `agent-header` passes whole, step 8 included; a table row covers the standing of a lead whose stop record was removed,
if the cause is in a function a unit test reaches.

### Task 2: The avatar lights for an agent's prompt every time
**Depends on:** none
**Model:** claude-opus-5-5
**Files:** `frontend/app/view/jarvis/petsignals.ts`, `frontend/app/view/jarvis/petsignals.test.ts`, `frontend/app/view/jarvis/petview.tsx`, `frontend/app/view/jarvis/petpeekmodel.ts`, `frontend/app/view/jarvis/petpeekmodel.test.ts`, `frontend/app/view/jarvis/petacts.ts`, `frontend/app/view/jarvis/petacts.test.ts`, `scripts/cdp/scenarios-needs-you.mjs`
`needs-you` step 9 failed: with an `agent-trust` item listed (it names a run) and the chunk from step 4 still blocked, the avatar's
posture (`window.__jarvisAvatarScene.posture`) never read `blocked-worker` within the step's deadline, though the avatar's panel
listed the trust row and both rows opened what they should. Task 14 saw the same in 1 of 6 runs, so it is not every time.

- Find why the posture can miss the agent item: for example another signal (the blocked chunk, the run the item names, a held
  land) taking priority, the avatar reading the list before the item arrives and not again, or a posture change waiting on a scene
  transition. Spec: the avatar reads the same list, and `petSignalsFrom` counts the agent kinds with the asks.
- Fix the app if the posture can stay wrong while the list holds an agent's prompt. If only the step is wrong, make it wait on the
  condition the app actually settles on, without dropping the check that the posture lights.

Acceptance: step 9 passes in three `needs-you` runs in a row, each in its own app; a table row in `petsignals.test.ts` covers the
case if the cause is in `petSignalsFrom` or the posture choice.
