# UX scan fix round 1: two checks that fail when the machine is busy

Verify failed on the merged result f065abe09 with two failures, neither in a file the run changed. Both pass when run alone on a
quieter machine (seen by the lead at 07:43 on 2026-12-16). The full results are in the run tree's `test-results.xml` and the final's
`1-steps/verify.txt`; the engine's log tail shows only the first. The two tasks share no files. No UI changes: the scenarios in Final
are the run's own, which round 1 never reached.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Verify:** `node scripts/verify.mjs ./pkg/gitinfo`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs transcript-arc monitor-tasks brainstorm-run-landed dag-peek jarvis-avatar-faults palette-actions code-handoff diff-comments`

### Task 1: A push whose first git call times out is an error, not "not a repository"
**Depends on:** none
**Files:** `pkg/gitinfo/remote.go`, `pkg/gitinfo/remote_test.go`

**The failure:** `TestPushTimedOutGitIsAnError` got `IsRepo:false` and no error in both cases. The test gives the whole `Push` 2 s
(`hangDeadline`) and expects the named later call to be the one that hangs. On a busy machine the 2 s ran out during the call before it,
`rev-parse --is-inside-work-tree`, and `Push` reads any error there as "not a repository".

**It is a product bug too:** `runPush` (`frontend/app/view/agents/gitremotestore.ts`) does not read `isrepo`, so a push that timed out on
that first call ends with no failure shown, as if it had worked. An error from `Push` already shows there as a failed push.

**What to build:**
- In `Push`, an error from the `--is-inside-work-tree` call that `gitFault` calls a fault returns `describeGitError`, as the two calls
  after it already do. Git answering "not a repository" (exit 128) still returns `IsRepo: false` and no error.
- The hang tests stop depending on how fast the machine starts processes. The fake git signals when it reaches the argument it hangs on
  (a marker file is enough), and the test ends the context then, so the call that is cut short is always the named one. Keep a generous
  upper bound, and fail with a message that says the fake never reached the hang. A larger `hangDeadline` alone is not the fix.
  `TestRemoteStatusTimedOutGitIsAnError` has the same weakness: today it also passes when an earlier call times out. It uses the same
  helper. Remove `hangDeadline` if nothing uses it any more.

**Do not change** the other callers of `--is-inside-work-tree` in `gitinfo.go`, `blame.go` and `walk.go`. They read a timeout the same
way, and the lead is recording that as an open issue.

**Acceptance:**
- `TestPushTimedOutGitIsAnError` has a third case in its existing table that hangs on `--is-inside-work-tree`. It fails before the change
  to `Push` and passes after. Show both in the report.
- `TestPushNotARepo` passes unchanged.
- `go test ./pkg/gitinfo -run 'TimedOutGit|TestPush|TestRemoteStatus' -count=3` passes.

### Task 2: A frontend test that starts git gets the time a hook already has
**Depends on:** none
**Files:** `vitest.config.ts`, `vitest.config.test.ts`, `scripts/cdp/memory-fixtures.test.mjs`

**The failure:** `scripts/bench/tsmutate.test.mjs`, "lists exactly the added or changed lines of non-test, non-generated TS files", was
stopped at the suite's 30 s `testTimeout`. It starts git 8 times. Alone it takes 0.7 s; in the final stage it took 33.2 s. Three more
tests in the same run were close: two in `memory-fixtures.test.mjs` (23.8 s and 22.3 s) and one in `worktree-junctions.test.mjs` (21.6 s).
So the limit is too low for the load the final stage runs under, not for one test.

**What to build:**
- `testTimeout` in `vitest.config.ts` becomes 120 s, the limit `hookTimeout` got for the same reason. Both use one value, and the comments
  above them are brought into line with it: say why, with the numbers above. `vitest.config.test.ts` pins the old value; update it.
- `memory-fixtures.test.mjs` passes 30 s to its tests by hand, which would keep the old limit. Remove those arguments so the suite's limit
  applies. Leave `final-verify.test.mjs` alone: its slowest test took 13.2 s.

This raises a limit on purpose, and it is the lead's decision. The limit exists to stop a hung test. 120 s still does that, and well inside
Verify's own 10-minute limit on the whole vitest run. Change no assertion other than the pinned value, skip no test and add no retry.

**Acceptance:** `npx vitest run vitest.config.test.ts scripts/bench/tsmutate.test.mjs scripts/cdp/memory-fixtures.test.mjs` passes, and no
test in `memory-fixtures.test.mjs` passes its own timeout.
