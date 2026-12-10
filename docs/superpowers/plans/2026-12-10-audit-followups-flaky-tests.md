# Audit follow-ups: Go tests that flake under load

**Effort:** effort:e87a7bf0-09f7-4f73-bd66-b843724633af
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`

Each task makes one package's load-flaky tests pass reliably by fixing why they race or overrun, not by
widening a timeout alone or loosening what they check. Read the kickoff file first and weigh every call
against it (done line, non-goals, failure criteria):
`C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\e87a7bf0-09f7-4f73-bd66-b843724633af-kickoff.md`.
The sightings, with the runs they failed in, are on initiative 0b44392b's chunks (read with
`wsh effort show 0b44392b-967f-497e-8ec1-5111536fba84`): chunks 142, 148, 152, 173, 190, 191, 194, 199.

Rules for every task:

- Find the cause first: read the test and the code it drives for what it waits on (a fixed deadline, a
  sleep, a poll that assumes a schedule, an ordering it assumes, shared state between tests) and say in your
  report what it was. These pass alone and fail beside other test processes at high CPU or memory pressure.
- Fix the cause. A wait on an event beats a wait on a clock. A timeout raised only in a test is acceptable
  where it is the cause, the code's own timeout stays as it is, and the report says why that was the cause.
  Never delete an assertion or skip the test.
- Prove it with a repeat run of the named tests: `go test ./pkg/x -run '<names>' -count=20` (more if
  each is fast), and report the pass count. No CPU stress loop or busy-spinner: the owner works on this
  machine.
- Fix only test code where the cause is in the test. Where the cause is a real race in production code,
  fix it there, with a test that shows the race.

### Task 1: pkg/orchestrate's admission and land-hold tests survive load
**Depends on:** none
**Chunk:** Flaky under load: pkg/orchestrate TestPlanCommandNeverWaits
**Chunk:** Flaky under load: pkg/orchestrate land-hold tests (TestABusyCheckoutHoldLandsOnceTheClaimIsFree, TestADirtyHoldLandsOnceTheCheckoutIsClean, TestContinueReRunsAFailedVerify)
**Files:** `pkg/orchestrate/memadmit_test.go`, `pkg/orchestrate/land_test.go`, `pkg/orchestrate/continue_test.go`

`TestPlanCommandNeverWaits` (memadmit_test.go) failed first try in all three Verifies of run 3ce29908 and in
J1's final Verify. `TestABusyCheckoutHoldLandsOnceTheClaimIsFree` and `TestADirtyHoldLandsOnceTheCheckoutIsClean`
(land_test.go) failed run 8e8355a1's final stage twice beside other verifies at ~96% CPU, and
`TestContinueReRunsAFailedVerify` (continue_test.go) failed in Audit K's Verify. Fix all four. If the cause
is in a shared test helper (`waitStages`/`backgroundWorkTimeout` in `maintest_test.go`) or in production code
(`retryHeldLands`/`goStage` in `land.go`), add that file to your work and say so in the report. Do not edit
`pkg/memgate`: Task 2 owns it and runs beside this task. If this task's cause lies there, report it under
Found not fixed with the evidence instead.

### Task 2: TestCreateRunBindsOrReleasesItsFirstSessionsClaim survives memory pressure
**Depends on:** none
**Chunk:** Flaky under load: pkg/wshrpc/wshserver TestCreateRunBindsOrReleasesItsFirstSessionsClaim
**Files:** `pkg/wshrpc/wshserver/wshserver_createrun_test.go`, `pkg/memgate/gate.go`, `pkg/memgate/gate_test.go`

Its `design_first` case fails under machine memory pressure: the refusal lists a 'test' claim before
'lead'. It failed in runs 4a728e52 and 826ac150 and passes alone. Find what leaks the 'test' claim into the
refusal under pressure (the memory gate's reading, an ordering, a claim another case left behind) and fix it.
A likely lead: the refusal lists holders by use, and a claim past memgate's `startupGrace` with no seen job
reads its measured use (0 for the test's fake block) rather than its need (`startingLocked`/`holdersLocked` in
`gate.go`), so on a slow machine the lead sorts after the blocker. This task is the only one that may edit
`pkg/memgate`; a change to gate behavior there needs a memgate test that shows it.

### Task 3: TestInitiativeGitFacts survives load
**Depends on:** none
**Chunk:** Flaky under load: pkg/jarvis TestInitiativeGitFacts
**Files:** `pkg/jarvis/attentioninitiative_test.go`, `pkg/jarvis/attentioninitiative.go`

Failed then passed on rerun in Audit K's Verify. Find what it races or overruns under load and fix it. A likely
lead: `initiativeGitFacts` bounds DefaultBranch, diff, log and merge-base under one `initiativeGitTimeout`
(5 s, `attentioninitiative.go`) and returns zero or partial facts on timeout.

### Task 4: pkg/gitinfo's git tests stay inside gitTimeout under load
**Depends on:** none
**Chunk:** pkg/gitinfo tests exceed the 10s gitTimeout under load (TestGetPatchSkipsUntrackedNestedRepo, TestListWorktreesFromALinkedWorktreeListsMainFirst, TestGetPatchNoCommitsReturnsUntracked)
**Files:** `pkg/gitinfo/gitinfo_test.go`, `pkg/gitinfo/patch_test.go`, `pkg/gitinfo/gitinfo.go`, `pkg/gitinfo/remote_test.go`

These overran the 10 s `gitTimeout` in run 826ac150 (failed and on rerun) and J1. `gitTimeout` also bounds
production git calls, so leave its value as it is for production. Find why one git call takes over 10 s here
(a slow setup, many git processes per test, a repo the test builds that git scans in full, an index lock), and
either make the test's git work cheap or give tests their own timeout through a minimal seam, saying in the
report which and why. No seam exists today: `gitTimeout` is a const in `gitinfo.go` used by every git call, so a
seam edits `gitinfo.go`; a test override or git config belongs in the package `TestMain` (`remote_test.go`).
