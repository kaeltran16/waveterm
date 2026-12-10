# Audit follow-ups: fewer git launches per land, no test-failure cascade, a dead run after a restart

**Effort:** effort:e87a7bf0-09f7-4f73-bd66-b843724633af
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`

Three problems the earlier runs of this initiative found. Read the kickoff file first and weigh every call
against it (done line, non-goals, failure criteria):
`C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\e87a7bf0-09f7-4f73-bd66-b843724633af-kickoff.md`.
The runs that found them, on main: 31509ceb (commit f364f976b, flaky land/continue tests) and b51469b6 (commits
c910f48d0 and the round-1 plan `2026-12-10-audit-followups-autonomy-engine-fix-round-1.md` in git history, the
dead-lead run). Decide the design calls yourself and record them in your report; keep each fix in proportion.

### Task 1: A land retry and a continue launch far fewer git processes
**Depends on:** none
**Chunk:** pkg/orchestrate land/continue/Verify make ~35-60 git launches each: checkoutHold runs twice per land retry (retryHeldLands precheck + landBranch), a continue makes 16 'worktree list --porcelain' calls; under load verify.mjs shards near go's 10-min timeout (run 31509ceb's post-t-2 Verify hit it in 3 of 4 shards)
**Files:** `pkg/orchestrate/land.go`, `pkg/orchestrate/land_test.go`, `pkg/orchestrate/worktree.go`, `pkg/orchestrate/worktree_test.go`, `pkg/orchestrate/cleanup.go`, `pkg/orchestrate/mergetask.go`

Run 31509ceb measured (with a gitFault probe) that one land retry or Verify is 35-60 sequential git launches, at
about 0.2 s per git start on this machine even idle. Two redundancies it named: `checkoutHold`
(`pkg/orchestrate/land.go`) runs twice per land retry, once in `retryHeldLands`' precheck and again in
`landBranch`; and a continue makes 16 `worktree list --porcelain` calls (`worktree.go`, both `gitLocked(ctx,
projectPath, "worktree", "list", "--porcelain")` sites). Count the launches first on one land retry and one
continue (reuse the probe the run used), then remove the redundant ones: reuse one reading within a single
land or continue where nothing between the reads can change it, and never across the points where the land's
own locks are released. Report the counts before and after.

Where the calls are:
- **The continue's worktree lists** run through `removeLaneTreeThenTick` (`mergetask.go`) ->
  `CleanupTaskWorktree` (`cleanup.go`), which calls `laneLeftovers`, `laneTree`, `RemoveTaskWorktree` and
  `removeLeftovers`, each running its own `worktree list --porcelain`. Share one reading across them there (a
  variant of each that takes the reading, or a wrapper). Those `worktree.go` functions also have callers in
  `rewind.go`, `storageseam.go`, `treeprep.go` and `landinitiative.go`: leave those callers and their behaviour as
  they are (keep the existing signatures for them; do not edit those files). A reading taken before a step that
  removes or creates a tree is stale after it: re-read there.
- **The land retry's double check:** `retryHeldLands`' precheck (`mergedCommit` + `landPrecheck`, `land.go`) is
  what keeps a still-dirty hold from calling `landRunLocked` every tick (that call saves a pending land and appends
  a land-held event each time), so keep it. Remove the duplicate by passing the precheck's result (its
  `mergedCommit` and `landPrecheck` readings) into `landBranch`, so `landBranch`'s first `mergedCommit` and its
  pre-claim `landPrecheck` reuse them on that path; other callers of `landBranch` still compute them. Keep the
  second `landPrecheck` under the checkout claim exactly as it is: the checkout can change while Check and Verify
  run.

Landing is the flow the kickoff most guards: every existing land, hold and continue test must still pass
unchanged in what it asserts. Add a test only where a cut changes behaviour a test can see (for example, a
cached worktree list that must refresh after the land creates a tree).

### Task 2: A slow stage fails its test once instead of cascading
**Depends on:** none
**Chunk:** pkg/orchestrate waitStages (maintest_test.go) does t.Errorf and returns, so a stage that outlives backgroundWorkTimeout keeps running into later assertions and subtests, turning one slow stage into a cascade of failures
**Files:** `pkg/orchestrate/maintest_test.go`

`waitStages` (`pkg/orchestrate/maintest_test.go`) calls `t.Errorf` and returns when background stages outlive
`backgroundWorkTimeout`, so the test goes on with the stage still running, and its later assertions and
subtests fail on that stage's state: one slow stage reads as many flaky failures. Make it stop the test at that
point (check each caller: `t.Fatalf` is valid only on the test's own goroutine, so a caller from a cleanup or
another goroutine needs its own handling), and say in the failure which stage outlived it.

### Task 3: A dead autonomous run is still failed after an Arc restart
**Depends on:** none
**Chunk:** An autonomous run whose last lead relaunch failed can stay executing after an Arc restart: rw.dead and relaunchFailed live in memory only, so once the lead tab is cleared, leadGone reads NoLead as 'no lead yet' again (pkg/orchestrate/wake.go)
**Files:** `pkg/orchestrate/wake.go`, `pkg/orchestrate/liveness.go`, `pkg/orchestrate/liveness_test.go`

`leadGone` (`pkg/orchestrate/wake.go`) now reads `NoLead` as "no lead yet" only while the waker has not marked
the lead dead (`rw.dead`) and no relaunch has failed (`rw.relaunchFailed`). Both live in the in-memory waker,
so after an Arc restart a run whose lead tab was cleared by a failed relaunch reads as "no lead yet" again and
stays executing, never telling its conductor. Make the decision survive a restart by deriving it from what the
store already holds (the run's lead-launched / lead-exited events, or a cleared `LeadTabId` on a run that had
launched a lead), not by persisting a new flag: a `waveobj.Run` field would need `pkg/waveobj` and `task
generate`, which this task does not own. Make the derivation inside `leadGone`, not in `readLeadState`: `NoLead`
also drives the lead's launch at the first judgment event (`wake.go`, the `if st.NoLead` branch near line 369),
and that path must keep its meaning. Fail such a run as the in-session path does. A run that has genuinely not launched its lead yet must still wait. Test it in the existing
`TestRunWithItsLeadAndWorkersGone` table with a row whose waker state is fresh (as after a restart).
