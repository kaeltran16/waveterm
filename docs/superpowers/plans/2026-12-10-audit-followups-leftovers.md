# Audit follow-ups, leftovers: a dead run's lead history on the run, the Session tab's snapshot per agent, held person lines replace a closed conductor

**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`

Three narrow leftovers that initiative e87a7bf0 deferred (its chunks 16, 22, 23 and 24; read them with
`wsh effort show e87a7bf0-09f7-4f73-bd66-b843724633af`). Each fix stays in proportion to its bug: no refactor
beyond it, and each is proven by a unit test that fails without the fix, joining the existing table for that
function where one exists. Decide the design calls yourself and record them in your report.

### Task 1: A run records that it had a lead, so the restart check needs no event rows
**Depends on:** none
**Files:** `pkg/waveobj/wtype.go`, `frontend/types/gotypes.d.ts`, `pkg/orchestrate/wake.go`, `pkg/orchestrate/interrupted.go`, `pkg/orchestrate/liveness_test.go`

`leadGone` (`pkg/orchestrate/wake.go`) treats a run naming no lead tab as "no lead yet" unless `hadLead` finds a
lead-launched, lead-woken or lead-wake-failed row in the run's events. Two gaps: a human `RelaunchLead` whose
spawn fails after `clearLeadTab`, on a lead never woken or marked dead, leaves no such row; and run events are
pruned to the newest 1,000 per run, so a long run can lose them. Either way, after an Arc restart the dead run
waits forever, executing, and its conductor is never told.

Record on the Run itself that a lead was started (a field set when any lead launch is attempted, first launch and
relaunches alike, before the tab can be cleared), and make `hadLead` read it, keeping the event-row read as a
fallback for runs stored before the field existed. A run that has genuinely not started its lead yet must still
wait. Run `task generate` after adding the field. Test it in the existing `TestRunWithItsLeadAndWorkersGone`
table with rows for both gaps (no lead rows but the field set; a fresh waker, as after a restart).

### Task 2: The Session tab's held snapshot belongs to the agent it was read for
**Depends on:** none
**Files:** `frontend/app/view/agents/workspacesessiontab.tsx`, `frontend/app/view/agents/sessiontabmodel.ts`, `frontend/app/view/agents/sessiontabmodel.test.ts`

In `useSessionSnapshot` (`workspacesessiontab.tsx`), `held` is reset when `heldFor !== blockId`, but in the
window between the new agent's commit and the passive-effect flush, the previous agent's in-flight read can still
land its snapshot in `held` under the new agent. For about one server round-trip the tab then draws the previous
agent's skills, MCP servers and context as the new agent's. Tag each held snapshot with the blockId it was read
for, and use it only when that matches the shown agent (otherwise read as no snapshot yet), with the rule in
`sessiontabmodel.ts` and a test for it.

### Task 3: Held person lines replace a conductor whose tab was closed
**Depends on:** none
**Files:** `pkg/conductor/deliver.go`, `pkg/conductor/deliver_test.go`

In `deliverLocked` (`pkg/conductor/deliver.go`, the `s == nil` branch), only owed `Pending` lines replace a
conductor whose tab is gone (`len(a.Pending) > 0 && replaceable(e)`); held person lines (`a.PersonHeld`) do not,
so a line the person typed waits until some owed line arrives. Make held person lines trigger the replacement
the same way, and keep them until the replacement types them at its first prompt (they must not be cleared or
lost on the tab's close). The gone-conductor log line should count them too.
