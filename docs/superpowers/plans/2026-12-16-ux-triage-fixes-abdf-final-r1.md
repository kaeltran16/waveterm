# UX scan triage fixes: final stage round 1 fixes

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-16-ux-triage-fixes-abdf-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/orchestrate ./pkg/gitinfo ./pkg/wshrpc/...`
**Check:** `task check:ts && go vet ./pkg/orchestrate/ ./pkg/gitinfo/ ./pkg/wshrpc/...`
**Final:** `node scripts/cdp/final-verify.mjs agent-direct-start cockpit-launch-stays dag-run-settings brainstorm-run-landed workspace-run-activity workspace-finished-final agent-workers kickoff-tab agent-tree-rail`

Round 1 of the final stage failed 3 of 125 steps on the merged result c7fdcfd (shots and step details in
`C:/Users/kael02/AppData/Local/dev.arc.app/data/final-shots/2175e744-e8a9-44f1-8fee-80fe686c3086/1/cdp-shots/shots.json`).
All three fail on the base 5be98312d too (task 3's and task 5's reports); each holds the land, so each is fixed here.
The branch now also has main merged in (the transcript-rescan fix), which touches none of these files.

Rules for every task:
- Other runs build beside this one. Never edit a file this plan does not list for you; in particular not
  `scripts/cdp/scenarios.mjs`, `bindings.ts`, `jobsmodel.ts`, `brainstormmodel.ts`, `brainstormmodel.test.ts`,
  `conductortabmodel.ts`, `conductortabmodel.test.ts` (sibling runs 2d41b224 and 0015d327 own them).
- A check is never loosened to pass: a step may wait longer for the state it asserts (a condition with a deadline,
  never a bare sleep), but asserts the same state.
- The user's installed Arc keeps running: no test or step touches its store, its processes or `~/.claude.json`. One
  app run at a time, only with 6 GB free. Check UI with
  `ARC_FINAL_OUT=$(mktemp -d) node scripts/cdp/final-verify.mjs <scenario>`, never `task verify:ui`.

### Task 1: workspace-finished-final reads the Changes tab after its unseen dot has left
**Depends on:** none
**Chunk:** Triage fixes: New run and agent windows, run view and DAG, where things open, Go odds and ends
**Files:** `scripts/cdp/scenarios-workspace-finished-final.mjs`

The step "Open changes in the Final tab activates the Changes tab" failed with
`{"active":"changes","unseen":["changes"],...}`. Cause, read from the code: `openTab` (`workspacemodel.ts`) clears
the key from `unseen` in the same state change that makes it active, but `TabButton` (`workspacepane.tsx`) draws the
dot inside an `AnimatePresence`, so the leaving dot keeps its `data-workspace-tab-unseen` attribute through its exit
(`MOTION.durMacro`). `rowUntil(h, (r) => r.active === "changes")` returns on the first read with Changes active,
which lands inside that exit. Make the step wait with `rowUntil` for `r.active === "changes" && r.unseen.length === 0`
and keep its assertion as it is. Confirm the cause first: read the row once right after the click and once after the
wait, and note both in your report. If the mark is still there after the wait, the cause is in the app, not the read:
find it, fix it at its source, and add the file to your report's Differs.

Proof: `workspace-finished-final` passes, run alone.

### Task 2: kickoff-tab's asking tab waits again (its amber dot)
**Depends on:** none
**Chunk:** Triage fixes: New run and agent windows, run view and DAG, where things open, Go odds and ends
**Files:** `scripts/cdp/scenarios-kickoff-tab.mjs`, `frontend/app/view/agents/cockpitsessionstore.ts`, `frontend/app/view/agents/cockpitsessionstore.test.ts`, `frontend/app/view/agents/brainstormstore.ts`, `frontend/app/view/agents/workspacepane.tsx`, `frontend/app/view/agents/workspacemodel.ts`, `frontend/app/view/agents/workspacemodel.test.ts`, `frontend/app/view/agents/agentstateview.ts`, `frontend/app/view/agents/agentstateview.test.ts`, `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`

Two `kickoff-tab` steps fail on `dot: false`: "asking (R1)" (every other field matches) and "past the lines" (only the
dot is false). The dot is `data-workspace-tab-waiting` on the Initiative tab: `tabWaiting` gives an initiative tab 1
when `brainstormAsks(needsYou, agent.id)` and the brainstorm's `kickoff.effort` is the tab's effort; `needsYou` gets
the brainstorm item from `brainstormItemsAtomFor` (`cockpitsessionstore.ts`), which needs `brainstormWaitOf(...)`
non-null, `asksUser(wait, agent)` (idle or at its prompt) and no server item for the agent.

Both steps passed in other runs' final stages today up to 11:43 (run 4f675aac's round 3) and fail on 5be98312d, so a
main commit between merge 91a7f67c1 and 5be98312d broke them (candidates: the needs-you work, a25457f45 to dcca2c41d,
and the conductor close/stop work, 439c08e55 and c44f543b8). Use the diagnosing-bugs skill: find which input of the
chain above is false in the fixture (read the atoms over CDP in one run of the scenario), then which commit changed it.
Product call: a kickoff that asks the user waits on the user, so its Initiative tab shows the amber waiting dot, as
it did; restore that at the cause. Do not drop or loosen the dot assertion. If the fixture, not the app, is what went
stale (it no longer builds a state the app reads as asking, while a real asking conductor still gets the dot), update
the fixture to build the real state and say so, with the evidence, in your report. If the cause sits in
`brainstormmodel.ts` or `conductortabmodel.ts` (owned by run 0015d327), fix it from a listed caller and report it.
A logic fix earns a row in the function's existing table test.

Proof: `kickoff-tab` passes, run alone; the new test row fails before the fix.
