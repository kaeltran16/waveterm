# Fix round 1: checks that survive a loaded machine, and what the tasks left untrue

The final stage failed at Verify, on time limits only, and never reached its scenarios. Task 1 fixes that. Tasks 2 to 5 fix what the
run's own tasks reported as "Found not fixed" inside the feature. The spec below was amended for them; its sections 2, 4 and 7 hold the
decisions.

Measured on the merged result at 100% CPU: all 1058 tests of `pkg/orchestrate` pass, none over 32 s, in four shards of 173 to 235 s.
Under a heavier load, shards passed 600 s in four Verify runs. So the suite is sound and one shard holds too much work for one limit.

Rules for every task:
- No test touches the real `~/.claude`, `~/.arc`, the user's vault or a running Arc: use the package's existing seams and stores.
- Go behavior is tested in the function's existing table where there is one. UI wording comes from a pure model with its own test.
  A named scenario step must fail on the code before the task and pass after it.
- Use existing `@theme` tokens and existing band and button styles.
- The machine is shared and short of memory. Commit before a scenario run. Start one only once 6 GB of memory has been free for a
  minute, waiting in one background command for at most 45 minutes. If Claude Code stops a run for low memory, start no other: complete
  and name the missing run under Not verified. Kill no process you did not start.
- Stay out of closing, stopping, continuing and the check-in: the next run builds those on the same files.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-15-autonomous-initiative-truth-design.md`

### Task 1: Keep Verify and the scenarios inside their limits on a loaded machine
**Depends on:** none
**Files:** `scripts/verify.mjs`, `scripts/verify.test.mjs`, `vitest.config.ts`, `vitest.config.test.ts`, `scripts/cdp/attach.mjs`, `scripts/cdp/verify.mjs`, `pkg/orchestrate/verifylast_test.go`, `AGENTS.md`

**What to build:** four limits that a busy machine reaches with nothing hung, and one test that fails when it is slow.
- A package with many tests is dealt across 8 shards, not 4, while at most 8 test processes run at once, as today. Each process then has
  half the work for the same 10 minutes. The 10-minute limit stays: it is what finds a hung test. `MAX_TEST_PROCESSES` becomes its own
  number, so more shards never mean more load; the comments and `AGENTS.md`'s `verify.mjs` row say what is true now.
- A vitest hook gets 120 s, not 30. The fixture hook of `scripts/bench/blindreview.test.mjs` builds its repository with about 20 git
  commands and passed 30 s in the final stage. A test's own limit stays,
  and `vitest.config.test.ts` pins both.
- A scenario waits 300 s, not 120, for the page to boot: `ATTACH_BOOT_WAIT_MS` in `attach.mjs` and `RENDER_WAIT_MS` in `verify.mjs`. A
  cold load was measured at about 105 s here, and `auto-plan` passed 120 s three times. A page that boots sooner costs nothing more.
  Check that no limit around them is shorter, and name any that is.
- `TestAFailingFinalVerifyAfterASkippedOneBlocksTheRun` counts the Verify runs after the fix round's merge and wants exactly one, but
  round 2's stage may have run its own by then, as the test's comment says. Make it decide on what it means to prove: the fix round's merge
  ran its own Verify. Use the merge's own record (its run event or the task's state) or a point where round 2 cannot have started, and
  keep it failing when that merge skips its Verify. Do not just accept a larger count.

**Acceptance:**
- `scripts/verify.test.mjs`: a package of many tests is dealt across 8 shards, and with two such packages never more than 8 processes run
- the test above fails when `finalVerifyStandsIn` ignores the fix round, and passes 10 times in a row with `-count=10`
- `node scripts/cdp/final-verify.mjs auto-plan` gets past the page's boot; its steps are the first live run of steps 12 and 13 (the kept
  branch). A step that fails goes in the report under For later tasks, with its detail line, for Task 2

### Task 2: Merge a kept branch no run has landed on
**Depends on:** Task 1 (uses the longer page-boot wait its scenario run needs, and its note on the steps that failed)
**Files:** `pkg/orchestrate/landinitiative.go`, `pkg/orchestrate/landinitiative_test.go`, `pkg/wshrpc/wshserver/wshserver_effortmerge.go`, `pkg/wshrpc/wshserver/wshserver_effortmerge_test.go`, `frontend/app/view/jarvis/keptbranch.tsx`, `frontend/app/view/jarvis/keptbranchmodel.ts`, `frontend/app/view/jarvis/keptbranchmodel.test.ts`, `scripts/cdp/scenarios-auto-plan.mjs`

**What to build:** spec section 2, its Merge rule for a branch with the conductor's own commits only. `LandInitiative` is refused today
with "no run has landed on ..., so it has nothing to merge", though the branch has commits and the Merge button is shown.
- With no landed run, the project is the initiative's (`initiativeProjectPath`), passed in by the caller, and Check and Verify are empty,
  as they are when only quick runs landed. A landed run keeps deciding both, as now.
- The land's other rules stay: the holds, the `--no-ff` merge, the save before the branch and tree are removed. A branch main already has
  takes the same path and ends landed, as a repeat of an unsaved land does now; confirm that and test it.
- The frontend files are listed only for what steps 12 and 13 of `auto-plan` show to be broken. If they pass, leave them alone.

**Acceptance:**
- a kept branch with a commit and no landed run merges into main, its tree and branch are removed, and `KeptBranch` is cleared with the
  note on the initiative; the same for a conductor's branch in review, which ends done
- a dirty checkout in the way still holds it, with the reason saved on `KeptBranch.Merge`
- a branch with a landed planned run still re-runs that plan's Check and Verify
- scenario `auto-plan` passes whole, steps 12 and 13 included, and those two fail with the kept branch's UI removed

### Task 3: Say what a stopped initiative left
**Depends on:** Task 1 (uses the longer page-boot wait its scenario runs need)
**Files:** `frontend/app/view/agents/conductorreportmodel.ts`, `frontend/app/view/agents/conductorreportmodel.test.ts`, `frontend/app/view/jarvis/autonomymodel.ts`, `frontend/app/view/jarvis/autonomymodel.test.ts`, `frontend/app/view/jarvis/briefingfixtures.ts`, `scripts/cdp/scenarios-conductor-report.mjs`, `scripts/cdp/scenarios-auto-hub.mjs`

**What to build:** spec section 7, its last point.
- "What's left?" lists, before today's lines, each chunk that is not done, skipped or deferred, by name and number. With any, the answer is
  "N chunks open" in the plain tone, and the follow-ups, when there are some, are counted in the line under it. With none, today's answers
  stay, "Nothing" included. This holds for every finished initiative, stopped or not.
- The band in `review` and `done` takes the muted tone when `stoppedts` is set. Its text and buttons stay, and so does a held merge's.

**Acceptance:**
- the model tables cover: stopped with open chunks; stopped with open and deferred chunks; every chunk done, deferred or skipped, with and
  without follow-ups; the band's tone in review and done, with and without a stop
- scenario `conductor-report`, a new step: a stopped initiative with two open chunks answers "2 chunks open" and lists both
- scenario `auto-hub`, its step on the stopped initiative's band also checks that the band is not green

### Task 4: Let the waiting words give way, and give Resume time
**Depends on:** Task 1 (uses the longer page-boot wait its scenario runs need)
**Files:** `frontend/app/view/agents/conductortile.ts`, `frontend/app/view/agents/conductortile.test.ts`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `frontend/app/view/agents/runrail.ts`, `frontend/app/view/agents/runrail.test.ts`, `frontend/app/view/agents/runrailsections.tsx`, `frontend/app/view/jarvis/autonomyband.tsx`, `frontend/app/view/agents/initiativeact.ts`, `frontend/app/view/jarvis/briefsurface.tsx`, `frontend/app/view/jarvis/hubplanview.tsx`, `scripts/cdp/scenarios-auto-tile.mjs`, `scripts/cdp/scenarios-final.mjs`

**What to build:** three small untruths in the windows.
- A Cockpit tile whose session state is `turn` says "Your turn", also when the conductor was refused a start (spec section 4). Today it says
  "Waiting for CPU" in the colors of your turn. `conductorTile` is given what it needs to decide it.
- The Run section's headline reads "Verifying" while the final stage's only session is held at the gate. It says the hold instead, through
  `finalStageHold`, which already knows when a hold may be read, in the muted tone. `verifyingHeadline` takes the hold; what follows the
  headline stays. (The DAG overview's next-step line needs nothing: it is not drawn while the final stage runs.)
- Every press that can start a conductor's session uses `stateRpcTimeoutMs`, as the menu's does: the `EffortAutoCommand` calls in the four
  files above. With the 5 s default, a Resume that starts a new conductor can report a failure though it works. The kickoff's own hand
  off already has a longer limit and stays.

**Acceptance:**
- the tile's table covers a refused start with the session on you, watching, working and asking
- the headline's table covers a held stage, one at work, a hold left on a failed stage, and one waiting on you
- scenario `auto-tile`, a new step: a conductor with a refused start whose run waits on you reads "Your turn", and "Waiting for CPU" once
  that run no longer does
- scenario `final-stage`, its held step (B4b) also checks the Run section's headline, held and then running

### Task 5: Wait for room when a message cannot start the worker again
**Depends on:** none
**Files:** `pkg/wshrpc/wshserver/wshserver_agentmsg.go`, `pkg/wshrpc/wshserver/wshserver_agentmsg_test.go`, `pkg/wshrpc/wshserver/wshserver_memgate_test.go`

**What to build:** spec section 4, its first point. When a conductor sends a message to its own stopped worker, the message starts the worker
again through the gate. A refusal is recorded like a refused `wsh agents start`, through `conductor.NoteStart`, so the conductor gets its
room line and sends again; an admitted one ends the wait for the same start. The caller is the conductor only when the sending block is the
conductor's own (`isConductorBlock`), never a worker of its own or the user. The error the sender reads stays as it is, and nothing is
queued: the message was not sent.

**Acceptance:**
- a table in the existing style: the conductor refused for CPU and for memory records the wait; admitted clears it; a worker's message and
  the user's message to a stopped worker record nothing; a failure that is not the gate's records nothing
