# Audit follow-ups: autonomy engine edges, fix round 1

**Effort:** effort:e87a7bf0-09f7-4f73-bd66-b843724633af
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`

The final stage of round 1 failed on one gap in Task 2 (a dead lead with no live worker fails the run and
tells the conductor). Everything else in the round checked out. This round closes that gap only.

### Task 1: A failed automatic relaunch fails the run in real use
**Depends on:** none
**Files:** `pkg/orchestrate/wake.go`, `pkg/orchestrate/liveness_test.go`

`leadGone` (`pkg/orchestrate/wake.go`) fails an autonomous dag run once its last automatic relaunch failed,
but in real use it never gets there. The real relaunch (`RelaunchLead`) runs `clearLeadTab` before
`startLead`, and the likely failures (`runroute.Resolve`, harness validation, the tab spawn in
`LaunchPlanLead`/`EnsureWorkers`) all come after the running phase's `tab:` oref is dropped. The run then has
no lead tab, `leadStateFn` reports `NoLead`, and `leadGone` returns on
`if st.Alive || st.NoLead || ...` before it reaches `failLeadGoneRun`. Since `rw.dead` also blocks
`launchLocked`, the run stays executing for good with no `lead-exited` line, which is the bug Task 2 fixed.

Fix:
- In `leadGone`, take `st.NoLead` as "no lead yet, not gone" only while the waker has not marked the lead
  dead and no relaunch has failed, e.g. `(st.NoLead && !rw.dead && !rw.relaunchFailed)`. A dead lead with
  no tab then goes on to relaunch when one is left, or fails the run. `failLeadGoneRun`'s
  `RunTabID(cur) != leadTab` guard already matches when both are empty; check that it does and that a
  relaunch still in flight (`rw.launching` / `rw.autoRelaunching`) still returns early.
- In `endRelaunch`, clear `rw.relaunchFailed` on success too: a human's later successful `RelaunchLead`
  goes through `endRelaunch`, not `autoRelaunched`, and today leaves the flag set, so if that lead dies
  again the run fails without using the automatic relaunches it has left.

Tests, in the existing `TestRunWithItsLeadAndWorkersGone` table (`pkg/orchestrate/liveness_test.go`):
- Make the "the last relaunch failed" row model the real ordering: its relaunch stub clears the running
  phase's `tab:` oref (as `clearLeadTab` does) before returning the error, and the fake lead state then
  reports `NoLead` with no tab id. The row must fail on today's `leadGone` and pass after the fix.
- Add one row (or a small test beside it if the table cannot express it) showing a successful relaunch via
  `RelaunchLead`/`endRelaunch` clears `relaunchFailed`, so a lead that dies after it is relaunched again
  while an automatic relaunch is left, instead of failing the run.

Human-driven (non-autonomous) runs are unchanged.
