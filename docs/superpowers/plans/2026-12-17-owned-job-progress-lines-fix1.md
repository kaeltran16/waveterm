# Owned jobs: progress lines, fix round 1

**Spec:** `docs/superpowers/specs/2026-12-16-worker-cache-misses-design.md`

The final stage found one gap on 88adcfb: plan decision 3 says that after the ~50-minute span only an agent-started worker is parked, while run workers, reviewers and stage sessions wait for the end line. The code does this (`sweepIdle` parks only tabs with a `ParentOf`; `idleTooLong`/`lineDueLocked`). The spec still says every such worker is parked, because the lead's spec edit from the plan-review round never reached the run branch. Docs only; no code changes.

Decisions beyond the design:

1. Fix the spec, not the code. Decision 3 matches today's rules: Arc never stops a run worker, reviewer or stage session for idling, and parking one would need a new resume path for workers that have no parent tab.

### Task 1: Spec states who is parked after the progress-line span
**Depends on:** none
**Files:** `docs/superpowers/specs/2026-12-16-worker-cache-misses-design.md`

**What to build:** in the paragraph "**How long an attached job may run.**", replace "the worker is then parked, as workers waiting on a job are today, and the job's end line brings it back" with: the worker is then left to today's rules. A worker another agent started is parked, as workers waiting on a job are today. A run worker, reviewer or final-stage session has no idle stop, so it stays alive and waits at its prompt. Either way, the job's end line brings the worker back. Keep the paragraph's "Why" sentence, and make its "parking frees the worker's memory" clause apply to the agent-started worker. Change nothing else in the spec.

**Acceptance:**
- The paragraph names both cases (parked for an agent-started worker; waits at its prompt for a run worker, reviewer or final-stage session), and says the job's end line brings the worker back in both.
- No other line of the spec changes (`git diff` touches only that paragraph).
