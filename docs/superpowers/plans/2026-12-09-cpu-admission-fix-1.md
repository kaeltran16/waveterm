# CPU admission, fix round 1: orchestrate's test waits outlast a loaded machine

**Verify:** `node scripts/verify.mjs ./pkg/memgate ./pkg/util/jobobject ./pkg/orchestrate ./pkg/wshrpc/... ./pkg/agentworker ./cmd/wsh/cmd`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs final-stage`

Why: the final stage's Verify failed on the merged result (d04c75e) only in `pkg/orchestrate`, and only in tests
this run did not touch: `TestABusyCheckoutHoldLandsOnceTheClaimIsFree` and `TestADirtyHoldLandsOnceTheCheckoutIsClean`
("background stages outlived the test"), and `TestContinueReRunsAFailedVerify` and
`TestVerifyRunsUnscopedWhenTheMergeCannotBeListed` ("verify did not finish"). Then every shard hit go's 10-minute
timeout. The machine was at 94-100% CPU from outside the run (Defender alone held about 3 of 12 cores). Measured on
that machine: `pkg/orchestrate` took 150 s at the plan's base and 142 s at d04c75e. The failing tests pass alone in
13.6 s. So the run caused no slowdown. Under load, the real git and process work these tests start outlasts their
fixed 10 s waits, and each failing wait burns its whole budget, adding to the shard's total time.

### Task 1: Give orchestrate's waits on real background work one load-tolerant bound
**Files:** `pkg/orchestrate/maintest_test.go`, `pkg/orchestrate/verify_test.go`, `pkg/orchestrate/continue_test.go`, `pkg/orchestrate/land_test.go`, `pkg/orchestrate/enginestuck_test.go`

**What to build:** test code only, with no production change.
- One constant in `maintest_test.go` bounds every wait on background work that runs real git or process work:
  `stageLeakTimeout` (which `waitStages` and `waitOnlyStage` use), `awaitVerify`'s wait and the other Verify wait in
  `verify_test.go`, and the two 10 s deadlines in `continue_test.go`. Its value is 60 s, and its comment says why: a
  loaded machine slows that work, and a passing test returns as soon as the work is done, so a longer bound costs
  time only when something hangs.
- Waits that assert promptness stay as they are, such as the watchdog's "must not wait on a dag whose tick never
  finishes" bound in `enginestuck_test.go`. So do waits on in-process fakes with no git or process work.
- `land_test.go` and `enginestuck_test.go` change only where a listed wait is inlined there and not taken from the
  helpers.

**Acceptance:**
- No wait in the files above, on a stage, a Verify or a tick doing real git or process work, is shorter than the
  shared constant. Every such wait uses the constant and none repeats the literal.
- `TestABusyCheckoutHoldLandsOnceTheClaimIsFree`, `TestADirtyHoldLandsOnceTheCheckoutIsClean`,
  `TestContinueReRunsAFailedVerify`, `TestVerifyRunsUnscopedWhenTheMergeCannotBeListed` and
  `TestWatchdogMovesOnFromATickThatNeverFinishes` pass, and so does the package under `scripts/verify.mjs`.
- No assertion is loosened beyond the wait bound. No test is skipped or deleted.
