# Job rows in the Agent tree

**Spec:** `docs/superpowers/specs/2026-12-16-worker-cache-misses-design.md` ("What the user sees")
**Verify:** `node scripts/verify.mjs ./pkg/jobs`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs jobs shell-tasks`

Owned jobs (run a4ae602a: `wsh job run`, `Job.owned` / `Job.attached`) already reach the frontend's job store and
draw as `JobRow` under their worker, beside its background tasks. This run adds what the spec asks beyond that: when
a waited-on job gets its row, and that it never shows twice. Frontend only; no wire or Go change.

Decisions beyond the design:

1. **Reveal by elapsed time, in the frontend.** A running job with `owned && attached` has a row once
   `now - startedts >= 4m30s`; an owned job that is not attached (started `--background`, or gone background at its
   worker's turn end) has one at once; every other job keeps today's rule (`jobShows`). The 4m30s is a TS constant
   whose comment names its source, `jobWaitSlice` in `cmd/wsh/cmd/wshcmd-job.go`. Why: the server cannot see the first
   wait end (wsh waits in calls of at most 3 s), and an attached job's first wait starts with the job.
2. **`jobsAtom` becomes "the jobs with a row now"**, as its doc already reads; the store keeps every job it holds,
   and a timer set for the next crossing re-derives it, so the Agent tree re-renders when a row appears, never on
   the 1 s `nowAtom`. Every reader keeps working: the tree (placement, rowIds, the jobs chip, `parkedOn`), the
   transcript's `wsh job start` row and the chunk/initiative readers never see an owned job hidden, since
   `wsh job start` and chunk jobs are never owned.
3. **Shown once.** The tree's background-task rows (and their chip count) drop a shell task whose command is a
   `wsh job run` call while its agent has a running owned job in `jobsAtom`. Reading `jobsAtom` means a waited-on
   command a user backgrounded in Claude (Ctrl+B) shows as its background task until its job row appears, and never
   as both; a `wsh job run` that fell back to running directly (no owned job) shows as a background task, as today.
   Standing-by and the other shell-task readers are unchanged: the job is still work the agent waits on. Why on the
   command, not on the mod's exact form: the mod swap is a later chunk and may keep or drop `run_in_background`.
4. **The row is `JobRow` as it is:** peek, Kill, newest line, elapsed, bar when the job has a total. `wsh job run`
   has no `--total`, so a swapped job draws no bar; no count flag is added (the spec's "when it counts").
5. **The row leaves when the job ends** by today's rule: an awaited, delivered or stopped line has no row. A line Arc
   could not deliver (held or notified: a worker it cannot resume) keeps today's unread row; dropping it would
   swallow the line.
6. **The close dialog stops promising owned jobs keep running:** `withLiveJobs` leaves owned jobs out, since they
   stop with the tab (run a4ae602a, decision 9).
7. **Motion:** a revealed row enters as any new tree row does (moment 1, `computeEntrances`) and leaves by moment 2;
   nothing new.
8. No Effort/Chunk line: the conductor advances its own chunk, as for run a4ae602a.

### Task 1: When an owned job has its row
**Depends on:** none
**Files:** `frontend/app/view/agents/jobsmodel.ts`, `frontend/app/view/agents/jobsmodel.test.ts`, `frontend/app/view/agents/jobsstore.ts`, `frontend/app/view/agents/closesession.ts`, `frontend/app/view/agents/closesession.test.ts`, `scripts/cdp/scenarios-jobs.mjs`

Decisions 1, 2, 4, 5, 6, 7. The reveal rule and the next-crossing time are pure functions in `jobsmodel.ts`;
`jobsstore.ts` owns the timer and keeps `jobsAtom`'s name and type (`Atom<Job[]>`).

**Acceptance:**
- An owned attached running job has no row before 4m30s of elapsed time and has one from 4m30s on; an owned job not
  attached has one at once; a plain or chunk job's rule is unchanged; an ended owned job with an awaited, delivered
  or stopped line has none.
- With an owned attached job running, `jobsAtom` gains it at its crossing without any job:update, and holds the same
  array between crossings (no 1 s re-derive).
- `withLiveJobs` names only jobs that are not owned; a tab whose only live jobs are owned gets the copy unchanged.
- Scenario `jobs`, new steps: "jobs: a worker's own background job shows at once under its worker with its newest
  line, elapsed and, with a total, its bar" (an owned job started through `jobstart` with `owned: true` and a total
  from W's block); "jobs: a worker's attached job has no row while its first wait runs" (`owned: true, attach: true`;
  absent after a few seconds though `joblist` lists it); "jobs: a worker's own job stops with its tab, and no row is
  left for it" (close the worker's tab: its owned job's row leaves, with no unread row here or under the parent).

### Task 2: A swapped command shows as its job row, not also as a background task
**Depends on:** none
**Files:** `frontend/app/view/agents/shelltasks.ts`, `frontend/app/view/agents/shelltasks.test.ts`, `frontend/app/view/agents/agenttree.tsx`, `scripts/cdp/scenarios-shell-tasks.mjs`

Decision 3. A pure function in `shelltasks.ts` takes an agent's shell tasks, the jobs and the agent's tab id and
returns the tasks its tree rows show; the agent row in `agenttree.tsx` uses it for the background-task rows and their
chip, and keeps the unfiltered list for `isStandingBy`. A `wsh job run` call is `wsh` (or `wsh.exe`, quoted or
pathed) followed by `job run`, anywhere in the command, so a `cd x && wsh job run ...` matches.

**Acceptance:**
- A shell task whose command is a `wsh job run` call is dropped while its agent's tab has a running owned job in the
  given jobs; it stays when that agent has none (a direct-run fallback), when the only owned job is another tab's, and
  when the job ended; `wsh job start`, `wsh job wait` and other commands never drop.
- Scenario `shell-tasks`, new step: "shell-tasks: a background `wsh job run` shows only as its job's row while its
  owned job runs" (a fixture agent backed by a real tab, whose transcript holds a running background task
  `wsh job run --background -- <cmd>` beside a plain one, and an owned job started through `jobstart` from its block:
  the job row shows under the agent, the plain task's row shows, the `wsh job run` task's does not); teardown kills
  the job and dismisses its line.
