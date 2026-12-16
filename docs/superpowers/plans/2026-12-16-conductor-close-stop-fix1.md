# Fix round 1: closing, stopping and continuing a conductor

**Spec:** `docs/superpowers/specs/2026-12-15-conductor-close-stop-and-keys-design.md`

The final stage failed in Verify on one test: `final-verify.test.mjs` compiles the stand-in `claude` under a 120 s limit, beside the whole Go and Vitest suites. The compile takes 30 s with a cold build cache on a machine at 67% CPU, so under Verify's own load it can pass the limit. The other two tasks are open issues inside the run's goal. main is merged into the branch (c44f543b8), and all eleven Final scenarios pass on that merge (144 of 144 steps).

Never touch the user's installed Arc, its store or its processes. At most one app run at a time, with 6 GB of memory free.

### Task 1: Test the stand-in's wiring without compiling it
**Depends on:** none
**Files:** `scripts/cdp/final-verify.mjs`, `scripts/cdp/final-verify.test.mjs`

**What to build:** No unit test compiles a program. The test "with --stub-claude, starts the stand-in built in its store as the app's claude" proves four things: the flag isolates the config dir, the stand-in is built into the store, its folder comes first on the app's PATH, and it runs. `parseFinalArgs`' table already covers the first. The final stage itself covers the build and the run: `conductor-life` runs there with the flag, and a failed build ends the stage. So this test is replaced by one on the function that returns the app's env, with the build handed in, as the smallest seam. This removes a duplicate of what Final proves; it does not raise a time limit, since a longer limit fails the same way on a busier machine.

**Acceptance:**
- a test shows that the env for a store names the stand-in's folder in that store first on PATH, keeps the rest of PATH after it, and keeps the variable's own spelling (`Path` or `PATH`), so no second one differing only in case exists; and that the build is asked to write `claude.exe` into that folder
- a build that fails still ends final-verify with an error: nothing swallows it
- the compiling test, its 120 s limit and the helpers only it used are gone; the `--isolate-claude-config` tests keep what they assert, including that no stand-in is used without the flag
- `npx vitest run scripts/cdp/final-verify.test.mjs` passes with an empty `GOCACHE` and starts no `go` process
- the report shows one `final-verify.mjs --stub-claude conductor-life` run passing after the change

### Task 2: Creating a tab never undoes a tab's close
**Depends on:** none
**Files:** `pkg/wcore/workspace.go`, `pkg/wcore/workspace_test.go`, `pkg/conductor/workers.go`, `pkg/conductor/workers_test.go`, `pkg/orchestrate/round.go`

**What to build:** `createTabObj` reads the workspace and writes that copy back outside a transaction, so a tab created beside a close puts the closed tab's id back into `TabIds` (seen in 12 of 60 runs when a conductor opens while the old one closes). It appends the tab to the workspace as it is at the write, in one transaction, as `DeleteTab` now removes it. `SetActiveTab`, in the same file, has the same read and write around the same object and is done the same way. `UpdateWorkspaceTabIds` is left: it replaces the list with its caller's.

With both sides fixed, the branch in `initiativeNotice` (`pkg/conductor/workers.go`) that leaves a notice for the next tick while the old tab is still closing has no reason left. Remove it: the notice opens the next conductor at once. If it turns out something else needs it, keep it and say in the report what.

One text goes with this: the refusal in `pkg/orchestrate/round.go` for a run with no round left says "add what is left as effort chunks", which the server now refuses on an autonomous initiative. It says to list what is left in the report instead, which is right for both kinds.

**Acceptance:**
- a Go test that fails before: a tab created in a workspace while another tab of it is being closed leaves the new tab in `TabIds` and the closed one out, whichever write comes last. Make the interleaving certain instead of repeating a race, or state in the report why only repetition can show it and how many runs each side took
- creating a tab in a workspace that does not exist returns an error and leaves no tab behind
- the existing case "its notice owed at the close" expects a conductor at once, and the closed tab's id is not in the workspace after it; run it at least 60 times
- the tests of `pkg/wcore`, `pkg/conductor` and the focused ones of `pkg/orchestrate` pass

### Task 3: A stopped initiative with no conductor says so
**Depends on:** none
**Files:** `frontend/app/view/jarvis/autonomymodel.ts`, `frontend/app/view/jarvis/autonomymodel.test.ts`, `scripts/cdp/scenarios-auto-plan.mjs`

**What to build:** In `stopped` with the conductor's tab closed and nothing live, the band and the Agent surface's line read "The conductor is writing its final report", though none is open and nothing is due to open one. They read "Stopped. No conductor is open to write its final report." Reopen stands beside it as it does today, when the session is kept. Where a conductor is about to open, the text does not change or says what holds it: a line still owed to the conductor (`autonomy.pending`) keeps today's text, and a start waiting for room (`gatewait`) reads as it does in `auto`.

**Acceptance:**
- the model's table covers `stopped` with the conductor open, closed with live work, closed with a line owed, closed and waiting for room, and closed with nothing due; only the last has the new text, and the first two read as today
- a step of `auto-plan` shows the band of a stopped initiative with its tab closed and nothing due: the new text, with Reopen and Continue. It fails before the change and passes after
