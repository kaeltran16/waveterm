# Owned jobs: progress lines and engine bookkeeping (chunk 2)

**Spec:** `docs/superpowers/specs/2026-12-16-worker-cache-misses-design.md` (sections "Waiting on a background command", and the bookkeeping half of "When the worker goes away")
**Verify:** `node scripts/verify.mjs ./pkg/jobs ./pkg/agentworker ./pkg/conductor ./pkg/orchestrate ./pkg/memgate ./pkg/util/jobobject ./pkg/resmon ./pkg/shellexec ./pkg/wshrpc/...`
**Check:** `go vet ./pkg/jobs/... ./pkg/agentworker/... ./pkg/orchestrate/... ./pkg/memgate/... ./pkg/util/jobobject/... ./pkg/resmon/... ./pkg/conductor/... ./pkg/shellexec/... ./pkg/wshrpc/...`

Builds on chunk 1 (run a4ae602a): `waveobj.Job.Owned`/`Attached`, `jobs.OwnedBy(ctx, tabId)` (running owned jobs, attached or not), `jobs.StopOwned`, `jobs.Detach` at `endsTurn`. Nothing swaps commands yet, so every rule below keys on a running owned job and is inert for a worker that has none; existing tests pass unchanged.

Decisions beyond the design:

1. **"A running owned job"** is `jobs.OwnedBy(ctx, tabId)` non-empty (attached or background). "Waiting on its background job" is an owned job with `Attached == false`. Plain `wsh job start` jobs (`Owned == false`) change nothing anywhere: no lines, still compacted and parked as today.
2. **Progress line timing:** a sweep every 15 s sends the line once the worker has sat idle (latest status Idle, not Ended) for `WorkerCacheTTL - 1m` (4 min) and less than `WorkerCacheTTL`. One minute of lead, not 30 s: the idle status lands after the last response streams, while the cache counts from the request. Past the TTL no line goes: the miss already happened, and the end line wakes the worker.
3. **Progress line span:** about 50 minutes from the first line a job gets (in-memory per job oid, under `lifeMu`; jobs do not survive a restart, boot cuts them off). Each sweep drops the entry of a job `jobs.OwnedBy` no longer lists. Once every running background owned job of a worker is past its span, no more lines go, and the worker is left to today's rules (an agent-started worker is parked by the idle sweep; run workers, reviewers and stage sessions have no idle stop and just wait for the end line, as today; the spec's "How long an attached job may run" now says so).
4. **Progress line shape:** one line naming each such job by short id (first 8 chars, as end lines do), its elapsed time, `done/total` when it counts, and its newest output line (`Job.LastLine`), telling the worker it has nothing to do until the end line comes and to end its turn. Delivered like a job's end line to a live agent: `deliverNotice` when `agentLive` and no `promptOpen`; skipped otherwise. Only for blocks on the short cache (not `consult.LongSessionCacheTTL`).
5. **Engine (run workers):** a running owned job keeps a running task from stalling on silence or on an ended turn, revives a stalled one whose worker is otherwise live, and holds the progress (suspect) check the way an ask does. A gone controller or a refused route still stalls it: those are not waits on a job.
6. **Reviewers and stage sessions:** `idlePastGrace` is false while the session's tab has a running owned job, so "ended its turn without a verdict" is not read off a wait; `ReviewTimeout` still bounds them.
7. **Compaction:** `compactWaitingLocked` counts only plain jobs, and never compacts a worker that has a running owned job.
8. **Idle stop (agent-started workers):** `idleTooLong` is false while a progress line is still due to the worker (a background owned job running inside its span).
9. **Memory/CPU gate:** an owned job's job object is registered with `jobobject` under its worker's block owner plus the job's oid (`Owner{Kind: OwnerKind_Block, Id: <worker block>, Job: <oid>}`; new `Owner.Job` field, `Owner.Base()` clears it). memgate sums usage and CPU by `Base()`, so the job counts in its worker's claim; a pause suspends the worker's owned jobs with it, as it suspends a foreground command today. A job's close releases no claim and records no footprint of its own; its peak and CPU fold into its worker's footprint record when it closes before the worker's block job does (peak = worker peak + largest job peak, CPU summed over the worker's wall), and are dropped otherwise. Plain jobs stay unregistered. Priority follows the worker: `LowerPriority` marks the entries it lowers, and registering an owner with `Job` set lowers the new job object to below normal when its `Base()` owner's job is lowered (`deprioritizeWorker` lowers run workers and reviewers once at spawn, before any job starts), so a check keeps the priority it had inside the worker's job.
10. **Resource Manager:** an owned job's tree shows as its own group labeled as its worker. `resolveResMonOwner` reads an owner with `Job` set as not an agent (`Agent: false`, role `job`), so `coreTags` tags only its root shell and the command under it can be killed from the group; kill-all of the worker's group still reaches it through `ownerJobs`, as today's foreground command inside the worker's job.
11. No Effort/Chunk and no Final line: the conductor advances its own chunk, and nothing renders differently.

### Task 1: The engine never stalls or loses a session waiting on its owned job
**Depends on:** none
**Files:** `pkg/orchestrate/liveness.go`, `pkg/orchestrate/engine.go`, `pkg/orchestrate/progress.go`, `pkg/orchestrate/liveness_test.go`, `pkg/orchestrate/progress_test.go`

The worker reading (`readWorker`) learns whether the task's worker tab has a running owned job, through a var seam beside `workerAsking` (tests script it). `observeWorkers`, `revived`, `checkProgress` and `idlePastGrace` apply decisions 5 and 6. The reviewer and stage-session criterion is proved through `idlePastGrace` in `liveness_test.go`: `reviewerLost` and the stage lost check call it unchanged, so `review.go`, `stagesession.go` and their tests are not edited.

**Acceptance:**
- A running task whose worker's turn ended past `TurnEndedGrace` with an idle CPU reading, or whose transcript is silent past `StallThreshold`, stays running while it has a running owned job, and stalls as today once it has none.
- A stalled task whose worker has a running owned job and is not gone, stuck starting or refused returns to running, even with its turn ended.
- A running task with an owned job and a gone controller (still open), or a settled refusal, still stalls.
- `checkProgress` flags no suspect while an owned job runs, and its unchanged-tree clock restarts as during an ask.
- `reviewerLost` and the stage session's lost check do not report "ended its turn without a verdict" for a session idle past the grace with a running owned job.

### Task 2: Progress lines, no compaction and no idle stop for a worker waiting on its owned job
**Depends on:** none
**Files:** `pkg/agentworker/jobwait.go`, `pkg/agentworker/jobwait_test.go`, `pkg/agentworker/lifecycle.go`, `pkg/agentworker/lifecycle_test.go`

The progress sweep (decisions 2-4) runs from `StartIdleSweep`'s goroutine on its own 15 s ticker, under `lifeMu`, over every tab with a running background owned job (any agent tab: run workers, reviewers, stage sessions and agent-started workers alike). Compaction and `idleTooLong` follow decisions 7 and 8. Uses the existing `jobs.OwnedBy`; no edit to `pkg/jobs`.

**Acceptance:**
- A worker idle 4m+ (under 5m) with a running background owned job gets exactly one line per idle stretch, naming that job's short id and newest output line; a worker idle under 4m, or 5m+, gets none.
- No line for: an attached owned job, a plain (`wsh job start`) job, an Ended or non-idle agent, a prompt open, a block on the long cache.
- After a job's first line, lines keep coming before each expiry until about 50 minutes have passed, then stop; a second job started later gets its own span.
- A claude worker idle in the compaction window with only an owned job running is not compacted; with only a plain job it is compacted as today; with both it is not.
- The idle sweep does not stop an agent-started worker idle past the cache TTL while a line is still due to it; once the span is over it parks it as today (owned job still running, notice still owed).

### Task 3: An owned job's CPU and memory count as its worker's at the gate
**Depends on:** none
**Files:** `pkg/util/jobobject/registry.go`, `pkg/util/jobobject/jobobject_windows.go`, `pkg/util/jobobject/jobobject_other.go`, `pkg/util/jobobject/jobobject_windows_test.go`, `pkg/wshrpc/wshserver/wshserver_resmon.go`, `pkg/wshrpc/wshserver/wshserver_resmon_test.go`, `pkg/memgate/gate.go`, `pkg/memgate/reconcile.go`, `pkg/memgate/reconcile_test.go`, `pkg/jobs/run.go`, `pkg/jobs/run_windows.go`, `pkg/jobs/run_other.go`, `pkg/jobs/run_test.go`

Decisions 9 and 10. `jobs.Start` registers an owned job's tree under its worker's owner (the first block of `job.TabId`); a failed lookup logs and starts the job unregistered, never failing the start. `startTree` takes the owner (the zero owner for a plain job, which stays unregistered).

**Interfaces:** `jobobject.Owner.Job string` (a worker's owned job: its oid; else ""), `func (o jobobject.Owner) Base() jobobject.Owner`.

**Acceptance:**
- memgate's tick counts a registered owned job's memory and CPU in its worker's claim (`use`, `rate`), as if they ran in the worker's own job.
- An owned job's close releases no claim and ends no pause; a later close of the worker's block job records peak = worker peak + the largest job peak, and millicores from the summed CPU over the worker's wall; a job closing after its worker records nothing.
- `jobobject.Suspend`/`Resume` of a worker's owner reach its registered owned jobs too; `TerminateMember` stays exact-owner.
- An owned job registered for a worker whose job `LowerPriority` lowered runs below normal; one for a worker never lowered keeps normal priority.
- `resolveResMonOwner` resolves an owner with `Job` set as its worker's label with `Agent: false` and role `job`; an owner without `Job` resolves as today.
- An owned job's tree is registered with `Job` set to its oid and `Id` to its worker's block; a plain job's is not registered; with no owned jobs every existing memgate, jobobject and resmon test passes unchanged.
