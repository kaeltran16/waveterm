# CPU admission: the gate holds starts when the machine's CPU is spoken for

**Verify:** `node scripts/verify.mjs ./pkg/memgate ./pkg/util/jobobject ./pkg/orchestrate ./pkg/wshrpc/... ./pkg/agentworker ./cmd/wsh/cmd`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs final-stage`

Why: on 2026-12-09 a conductor started 17 runs within seconds. The machine (12 logical cores, 32 GB) sat at 100% CPU
with 7 GB free, so the memory gate (`pkg/memgate`) never held anything; dag ticks held their lock 10-73 s (the
`tick phases` lines in `waveapp.log`: `observe` 9-48 s), and `wsh runs cancel` waited behind them. Three gaps:

- the gate admits on memory only;
- the sessions a run starts first (plan reviewers, verifiers and end reviews through `tendStageSession`, and a
  goal, quick or design-first run's first worker in `createRun`) take no gate claim at all;
- `observeWorkers` reads process trees, agent status and transcripts under the dag lock.

There is no fixed run or tree count anywhere: machines differ, and every limit below is this machine's own cores
and its learned history.

Decision taken for the whole plan: a claim reserves its tree's learned **whole-life average** cores for as long as it
lives, and counts at the higher of that reservation and its measured rate. A reservation only during startup (as
memory does) would not cover a burst of starts: a worker's test load arrives minutes after its start, long after a
startup allowance ends.

### Task 1: Learn each tree's average CPU at its job's close
**Depends on:** none
**Files:** `pkg/util/jobobject/jobobject_windows.go`, `pkg/util/jobobject/jobobject_other.go`, `pkg/util/jobobject/registry.go`, `pkg/util/jobobject/jobobject_windows_test.go`, `pkg/memgate/footprints.go`, `pkg/memgate/footprints_test.go`, `pkg/memgate/reconcile.go`, `pkg/memgate/reconcile_test.go`, `pkg/memgate/reconcile_other_test.go`

**What to build:** when a registered job closes, the job object's total CPU time (user + kernel, from
`JOBOBJECT_BASIC_ACCOUNTING_INFORMATION`) and the job's wall time (registration to close) reach the close hook beside
its memory peak. memgate records the tree's average cores (CPU time / wall time, in millicores) under the same
project+role `Key` its memory peak goes under, in the same `memfootprints.json` entry (a new `cores` array; a file
without it loads as before). The estimate is the median of the last 8, as for memory. A key with no history uses its
role's default: worker 1000, reviewer 500, Verify/Check/Final 4000, any other role 1000 millicores. `LiveUsage` also
reports each job's cumulative CPU time, for Task 2's rate. Off Windows CPU reads as zero and nothing is recorded.

**Interfaces:**
```go
// jobobject
type JobStats struct {
	Peak      uint64        // bytes, as today
	CPU, Wall time.Duration // total CPU time of the job; registration to close
}
type CloseHook func(o Owner, rootPid int, s JobStats)
type JobUsage struct { /* existing fields */ CPU time.Duration } // cumulative CPU time now

// memgate
func EstimateMillicores(k Key) uint64
func RecordMillicores(k Key, millicores uint64) // 0 ignored, like Record
```

**Acceptance:**
- a closed job's stats arrive at the hook with its CPU time and wall time; a job closed after 10 s wall with 5 s CPU
  records 500 millicores under its claim's key
- `EstimateMillicores` returns the median of the last 8 recorded values, and each role's default with none
- an existing `memfootprints.json` with no `cores` loads, keeps its peaks, and gains `cores` on the next record

### Task 2: Admit on CPU as well as memory
**Depends on:** Task 1 (EstimateMillicores, JobUsage.CPU)
**Files:** `pkg/memgate/gate.go`, `pkg/memgate/gate_test.go`, `pkg/memgate/reconcile.go`, `pkg/memgate/reconcile_test.go`, `pkg/agentworker/worker.go`, `pkg/agentworker/worker_test.go`, `pkg/agentworker/start_test.go`, `skills/conductor/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/conductor/SKILL.md`

**What to build:** every claim carries `EstimateMillicores(key)` as its reservation from admission until its release.
The 2 s loop measures each live job's CPU rate (its `JobUsage.CPU` delta over the tick) and the CPU used outside
Arc's jobs: the machine's busy cores (gopsutil's `cpu.Times` delta) less the jobs' rates, averaged over the last 30 s.
Free cores = logical cores − outside load − Σ over live claims of max(reservation, measured rate). A request is
admitted when memory fits (unchanged) **and** free cores cover its estimate; with the book empty one tree always
starts, as today. A request short on both reports memory. When free cores rise by at least 1000 millicores since the
last room call, the room hook runs, as it does for a memory rise. An unreadable CPU reading admits, as an unreadable
memory reading does. `Admit` (work that must progress) still always admits, and its reservation counts.
`agentworker`'s refusal names the short resource: `cpu is busy: 0.4 cores free, the worker needs 1` with the same
holders list. The conductor skill's sentence on how many runs fit says the gate weighs CPU as well as memory
(edit `skills/conductor/SKILL.md`, then `task sync:claudemod` and commit its copy).

**Interfaces:**
```go
const ResourceMemory, ResourceCPU = "memory", "cpu"
type Shortfall struct { /* existing */ Resource string; FreeMillicores, NeedMillicores uint64 }
type Event struct { /* existing */ Resource string; FreeMillicores, NeedMillicores uint64 } // set on held
```

**Acceptance:**
- on a machine reading 4 logical cores and no outside load, with worker estimates of 1000 millicores, four
  `TryAdmit` calls in the same instant admit and the fifth is refused with `Resource: "cpu"`, before any job shows a
  rate (the burst case)
- a claim whose measured rate exceeds its reservation counts at its rate
- outside load measured by the loop reduces free cores
- a release, or a rate drop of 1000 millicores, runs the room hook for the held runs
- with the book empty a request admits however busy the machine reads
- a refusal short on memory and CPU reports memory; `agentworker.Admit`'s error for a CPU refusal names CPU

### Task 3: Gate the sessions a run starts first
**Depends on:** none
**Files:** `pkg/orchestrate/stagesession.go`, `pkg/orchestrate/stagesession_test.go`, `pkg/wshrpc/wshserver/wshserver_runs.go`, `pkg/wshrpc/wshserver/wshserver_createrun_test.go`

**What to build:** `tendStageSession` asks the gate (`memgate.TryAdmit`, key `{MemProjectKey(owner.ProjectPath),
RoleReviewer}`, tag `{RunId: g.RunID, Role: RoleReviewer}`) before it spawns a session. A refusal spawns nothing,
spends no respawn and returns "" so the stage keeps waiting; the room hook (`KickHeldRuns`) ticks the run when room
frees. An admitted claim is bound to the session's block job like a task reviewer's (`bindToBlock`), and released if
the spawn fails. `createRun` for a goal, quick or design-first start (not `--plan`, not DeferStart) asks
`agentworker.Admit(projectPath, "")` before it persists the run: a refusal creates no run and returns the gate's
error; an admitted claim is bound to the first worker's block job, and released if the spawn fails. A `--plan` start
needs no claim at creation: its first sessions are the stage sessions above.

**Acceptance:**
- with the gate refusing, a plan review round spawns no reviewer, keeps its respawn count, and spawns on the first
  tick after the gate admits
- with the gate refusing, `CreateRunCommand` for a quick run returns the gate's error and no run is stored
- an admitted stage session's or first worker's claim is released when its spawn fails

### Task 4: Show a CPU hold as CPU
**Depends on:** Task 2 (Event.Resource and the millicore fields)
**Files:** `pkg/orchestrate/memadmit.go`, `pkg/orchestrate/memadmit_test.go`, `pkg/orchestrate/digest.go`, `pkg/orchestrate/digest_test.go`, `pkg/wshrpc/wshrpctypes_dag.go`, `frontend/types/gotypes.d.ts`, `cmd/wsh/cmd/wshcmd-jarvisdag.go`, `cmd/wsh/cmd/wshcmd-jarvisdag_test.go`, `frontend/app/view/agents/finalstage.ts`, `frontend/app/view/agents/finalstage.test.ts`, `scripts/cdp/scenarios-final.mjs`

**What to build:** a held event's run-event detail carries `resource`, `freemillicores` and `needmillicores` when the
hold is on CPU (a memory hold's detail is unchanged; a detail without `resource` is memory). `DagMemoryState` gains
`Resource` and the two millicore figures (`task generate` after the Go type change). The lead's status line
(`memorySignal`) and the Final stage step read a CPU hold as `waiting for CPU · 0.4 cores free, 1 core needed`
(one decimal, "core" singular at exactly 1); memory holds read as today.

**Interfaces:**
```go
type DagMemoryState struct {
	// existing fields
	Resource       string `json:"resource,omitempty"` // "cpu"; empty = memory
	FreeMillicores int64  `json:"freemillicores,omitempty"`
	NeedMillicores int64  `json:"needmillicores,omitempty"`
}
```

**Acceptance:**
- a CPU held event yields a digest memory state with `resource: "cpu"` and its figures; a memory one is unchanged
- `memorySignal` and the Final stage step format a CPU hold as above, and a memory hold as before
- the `final-stage` scenario gains a step that publishes a CPU `memory-held` for Check and checks the step reads
  `waiting for CPU · 0.4 cores free, 1 core needed`, beside its existing memory step

### Task 5: Read worker state before the dag lock
**Depends on:** none
**Files:** `pkg/orchestrate/engine.go`, `pkg/orchestrate/engine_test.go`, `pkg/orchestrate/liveness.go`, `pkg/orchestrate/liveness_test.go`, `pkg/orchestrate/progress.go`, `pkg/orchestrate/progress_test.go`

**What to build:** what `observeWorkers` reads from outside the dag (each running or stalled task's worker liveness
and `childStillOpen`, its process-tree CPU time, latest tool, last transcript activity, typed input since `ToldTs`,
and whether it is asking) is read in a probe before `runTick` takes the lock, alongside `probeProgress`'s
fingerprints, keyed by task and the attempt's run id. Under the lock `observeWorkers` applies the readings: every
decision it makes today (stall, revive, busy, first activity, told rows, suspect, ask time) is unchanged, only its
inputs come from the probe. A reading whose run id no longer matches the task's attempt, or a task with no reading,
is skipped for this tick, as `checkProgress` already does with a stale fingerprint. The later passes of the same
`runTick` take no new probe, as today.

**Acceptance:**
- with a worker reader that blocks for 2 s, a `withDagMutation` on the same dag started during the tick acquires the
  lock without waiting for the reader
- a reading taken for a task's previous attempt is not applied to its new one
- the existing stall, revive, busy-CPU, first-activity, told and suspect cases pass unchanged against probe inputs
