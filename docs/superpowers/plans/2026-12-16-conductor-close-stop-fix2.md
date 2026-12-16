# Fix round 2: closing, stopping and continuing a conductor

**Spec:** `docs/superpowers/specs/2026-12-15-conductor-close-stop-and-keys-design.md`

Round 2's Verify failed on one test that predates this run: `final-verify.test.mjs`, "starts the dev app on its own vite port, target dir, store and no global install". It spawns the real CLI with `run`'s default 30 s kill inside a test whose own timeout is also 30 s. Under Verify's load the child ran past 30 s, so vitest timed the test out before the kill, and `afterEach` then could not remove the dir the still-running child held (EPERM). The file's other CLI tests already got load-tolerant budgets for the same reason (a05b0d30a, 9909fc7bd, 4a781dbd9); this one and any like it did not. Every other test passed (13316 of 13317). This is the run's last round.

Never touch the user's installed Arc, its store or its processes.

### Task 1: Every CLI test in final-verify.test.mjs kills its child before its own timeout
**Depends on:** none
**Files:** `scripts/cdp/final-verify.test.mjs`

**What to build:** Each test in the file that spawns the real CLI kills the child well before the test's own timeout, with a budget that holds on a loaded machine, as `NO_OUT_CHILD_MS` and `TWO_STAGE_CHILD_MS` already do: a stall then fails as a killed child with its reason, the dir is free for `afterEach`, and a passing child still ends as soon as its stage does, so a quiet run takes no longer. Reuse the existing constants where they fit, or add one with the reason, as the file does; no magic numbers. Assertions stay as they are: nothing is loosened, removed or skipped.

**Acceptance:**
- no test in the file has a child kill equal to or longer than its own timeout; the timed-out test above is among those fixed
- `npx vitest run scripts/cdp/final-verify.test.mjs` passes, and passes again while the whole frontend suite (`npx vitest run frontend`) runs beside it; the report gives both durations
