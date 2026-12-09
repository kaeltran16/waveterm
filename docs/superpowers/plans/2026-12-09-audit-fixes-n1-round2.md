# Audit fixes N1, fix round 2: final-verify CLI test times out under a loaded Verify

**Verify:** `node scripts/verify.mjs ./cmd/wsh/cmd ./pkg/remotemode`

Round 1's final stage failed on the merged result 5db0f80 with a single test, outside this run's goal: every other test of the 12110 passed, and no task touched `scripts/cdp/`.

### Task 1: final-verify's "ARC_FINAL_OUT is not set" test holds under a loaded Verify
**Files:** `scripts/cdp/final-verify.test.mjs`, `scripts/cdp/final-verify.mjs`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (least code, fixes in proportion to the bug, unit tests only).

The failure, from the round-1 Verify (`node scripts/verify.mjs ./cmd/wsh/cmd ./pkg/remotemode`, which runs the whole vitest suite):

```
FAIL  scripts/cdp/final-verify.test.mjs > final-verify.mjs > is unverified when ARC_FINAL_OUT is not set
Error: Test timed out in 30000ms.
 ❯ scripts/cdp/final-verify.test.mjs:125:7
Test Files  1 failed | 528 passed (529)
Duration  63.84s (transform 29.89s, setup 0ms, collect 279.62s, tests 103.80s, environment 300ms, prepare 134.18s)
```

Run alone (`npx vitest run scripts/cdp/final-verify.test.mjs -t "is unverified when ARC_FINAL_OUT is not set"`) it passes in 63 ms. The CLI it spawns exits at its first check (`main()` in `final-verify.mjs`, `if (!out) unverified(...)`), so the 30 s went to spawning and loading the child, or to the test's own setup, on a machine running the full suite beside other workers. The test's vitest timeout (30 s) equals the `run()` helper's `execFile` timeout (30 s), so a slow child shows up as a bare vitest timeout and not as a readable result.

Find where the time goes: the child's start and module load, `run()`'s scratch dir create and remove (`rmSync` with retries), or something the CLI does on import. Then make the least change that keeps this test proving what the engine relies on (exit code `EXIT_UNVERIFIED` and the last stdout line), and that holds when Verify runs on a loaded machine. You decide the design and record the call and its evidence in your report. If the cause is only load, keep the fix to the test's timing allowances, and make sure a child that is still stalled fails with a message naming the stall instead of a vitest timeout. Do not weaken the other spawn tests in this file or change the CLI's behaviour for the engine. To check your change, run this file several times while the rest of the suite runs: for example, start `npx vitest run` in the background and run this file alongside it.
