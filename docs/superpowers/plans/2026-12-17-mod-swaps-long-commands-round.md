# Worker cache misses, chunk 4, round: a reviewer or stage session between its owned job's end and its end line

**Spec:** `docs/superpowers/specs/2026-12-16-worker-cache-misses-design.md` ("Which sessions")
**Verify:** `node scripts/verify.mjs ./pkg/orchestrate ./pkg/agentworker ./cmd/wsh/cmd`
**Final:** `node scripts/cdp/final-verify.mjs --stub-claude jobs-live`

Open issue from task t-4 (found not fixed). This run turned the swap on for every 5-minute-cache session, task and plan
reviewers and stage sessions included, so those sessions now start owned jobs. Task workers got `t.AskTs = now` while
`r.ownedJob`, so their stall clocks run from the last tick that saw the job. Reviewers and stage sessions are judged by
`idlePastGrace` (`pkg/orchestrate/liveness.go`, called from `review.go` and `stagesession.go`). It reads only the turn's
end and whether an owned job runs now. A tick that lands after the job ends but before the session reacts to its end
line therefore fails a session that is still working, with "ended its turn without a verdict". That spends a respawn and
loses the session's work.

Decision beyond the design: the session's clock runs from the later of its turn's end and the end of its latest owned job
(`jobs`' `EndedTs`), so the end line gets the same `TurnEndedGrace` that a task worker's line gets from `AskTs`. Sessions
have no `TaskNode`, so this reads the job store rather than adding a field. A running owned job still keeps the session
from reading idle, as today.

### Task 1: A reviewer or stage session is not read idle before its owned job's end line lands
**Depends on:** none
**Files:** `pkg/orchestrate/liveness.go`, `pkg/orchestrate/liveness_test.go`, `pkg/jobs/jobs.go`

**What to build:** `idlePastGrace` stops reading a session as having ended its turn without a verdict while its owned job
runs, as today, and also for `TurnEndedGrace` after that job ends. Its clock runs from the later of the turn's end
(`workerTurnEndedAt`) and the latest `EndedTs` among the owned jobs of the session's tab (`RunTabID(run)`). Read it
through a seam the tests can script, as `workerOwnedJob` is. `pkg/jobs/jobs.go` gains a helper only if no existing one
returns a tab's ended owned jobs. Task workers' `AskTs` path is unchanged. Fix the `idlePastGrace` comment to match.

**Acceptance:**
- the existing `TestSessionIdlePastGraceOnItsOwnedJobIsNotIdle` table gains rows. A session whose turn ended over
  `TurnEndedGrace` ago reads not idle when its latest owned job ended within `TurnEndedGrace`. It reads idle when that
  job ended over `TurnEndedGrace` ago, or when it has no owned jobs. It still reads not idle while an owned job runs.
- a session whose turn ended within `TurnEndedGrace` still reads not idle, whatever its jobs.
- `node scripts/verify.mjs ./pkg/orchestrate ./pkg/jobs` passes.
