# Lead exploration batching: fix round 1

**Spec:** `docs/superpowers/specs/2026-12-14-midtask-checkin-design.md`

The final stage's Verify failed on the merged result in one test outside the goal:
`scripts/cdp/final-verify.test.mjs` > "starts the dev app on its own vite port, target dir, store and no global
install" got `dev app did not answer on :9230` where it expects `dev app exited with code 0 before answering on
:<port>`. Its fake dev app writes two files and exits, but the test gives the CLI `ARC_FINAL_BOOT_MS: "3000"`;
under a full vitest run (536 files) the shell-spawned `node` fake did not exit inside 3 s, so the CLI's
`waitForCdp` (`scripts/cdp/final-verify.mjs`) hit its deadline with the child still alive. The prompt change
does not touch this code.

Decision, with why: **a load flake in the test's budget, not a CLI bug.** The CLI reports correctly in both
cases. The fix follows `9909fc7bd` and `fakeDevEnv` in the same file, which already gives a fake that exits on
its own a 20 s boot budget: the wait ends when the fake exits, so a larger budget costs nothing on a fast
machine.

### Task 1: Load-tolerant boot budget for final-verify tests whose fake dev app exits on its own
**Depends on:** none
**Files:** `scripts/cdp/final-verify.test.mjs`

**What to build:** hoist one named constant beside `NO_OUT_CHILD_MS` and `TWO_STAGE_CHILD_MS` for the boot
budget of a fake dev app that exits by itself (20 s, with a comment on why: the wait ends at the fake's exit, so
the budget only bounds a start slowed by a loaded machine). Use it in "starts the dev app on its own vite port,
target dir, store and no global install", in `runRecordingClaudeDir` (same exiting fake, same 3 s budget) and in
`fakeDevEnv` in place of its literal `"20000"`. The "did not answer" test keeps its 3 s budget: its fake stays
up, so it waits out the whole budget. Keep the CLI child kill (`run`'s 30 s default) above the new budget.

**Acceptance:**
- the three exiting-fake call sites read the one constant; no other test's budget changes
- `npx vitest run scripts/cdp/final-verify.test.mjs` passes
- the run's Verify passes on the merged result
