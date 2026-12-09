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

The one exception is a session that lives as long as its run and mostly waits: a goal run's lead and a design-first
run's design session (role `lead`). A whole-life reservation for those deadlocks a burst: N goal runs on N cores
would reserve every core for idle leads, refuse every worker, and the leads wait on those workers. A `lead` claim
therefore reserves its estimate only while it starts (the memory rule, `startingLocked`), then counts at its
measured rate, and its close records under its own `lead` key, never the worker's.

Known gap, out of scope: a stage session held at the gate (Task 3) is task-less with role `reviewer`, so neither
the digest's per-task memory state nor the Final stage's Verify/Check/Final holds show it; the run's event log
does. Recorded as an open issue for the run's report.

### Task 1: Learn each tree's average CPU at its job's close, and the shared gate types
**Depends on:** none
**Files:** `pkg/util/jobobject/jobobject_windows.go`, `pkg/util/jobobject/jobobject_other.go`, `pkg/util/jobobject/registry.go`, `pkg/util/jobobject/jobobject_windows_test.go`, `pkg/memgate/footprints.go`, `pkg/memgate/footprints_test.go`, `pkg/memgate/reconcile.go`, `pkg/memgate/reconcile_test.go`, `pkg/memgate/reconcile_other_test.go`, `pkg/memgate/gate.go`, `pkg/memgate/gate_test.go`, `pkg/agentworker/worker.go`, `pkg/agentworker/worker_test.go`, `pkg/agentworker/start.go`, `pkg/agentworker/resume.go`

**What to build:** the types Tasks 2-4 share land here, so those three run beside each other: the `RoleLead`
constant, the resource constants, the `Shortfall` and `Event` CPU fields (declared here, left zero; Task 2 sets
them), and `agentworker.Admit` taking the role it admits as (`start.go` and `resume.go` pass `RoleWorker`, so
their behavior is unchanged). `onJobClosed` takes the job's stats in place of its peak; update its callers in
`gate_test.go` (lines 410-456) and `reconcile_test.go`.

When a registered job closes, the job object's total CPU time (user + kernel, from
`JOBOBJECT_BASIC_ACCOUNTING_INFORMATION`) and the job's wall time (registration to close) reach the close hook beside
its memory peak. memgate records the tree's average cores (CPU time / wall time, in millicores) under the same
project+role `Key` its memory peak goes under, in the same `memfootprints.json` entry (a new `cores` array; a file
without it loads as before). The estimate is the median of the last 8, as for memory. A key with no history uses its
role's default: worker 1000, reviewer 500, Verify/Check/Final 4000, any other role (lead included) 1000 millicores. `LiveUsage` also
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
const RoleLead = "lead"
const ResourceMemory, ResourceCPU = "memory", "cpu"
type Shortfall struct { /* existing */ Resource string; FreeMillicores, NeedMillicores uint64 }
type Event struct { /* existing */ Resource string; FreeMillicores, NeedMillicores uint64 } // set on held

// agentworker
func Admit(cwd, tabId, role string) (*memgate.Claim, error)
```

**Acceptance:**
- a closed job's stats arrive at the hook with its CPU time and wall time; a job closed after 10 s wall with 5 s CPU
  records 500 millicores under its claim's key
- `EstimateMillicores` returns the median of the last 8 recorded values, and each role's default with none
- an existing `memfootprints.json` with no `cores` loads, keeps its peaks, and gains `cores` on the next record
- `agentworker.Admit(cwd, tab, RoleWorker)` sizes and tags its claim as before; with `RoleLead` its key and tag
  carry `lead`

### Task 2: Admit on CPU as well as memory
**Depends on:** Task 1 (EstimateMillicores and its recorded history, JobUsage.CPU, the shared types)
**Files:** `pkg/memgate/gate.go`, `pkg/memgate/gate_test.go`, `pkg/memgate/reconcile.go`, `pkg/memgate/reconcile_test.go`, `pkg/agentworker/worker.go`, `pkg/agentworker/worker_test.go`, `pkg/agentworker/start_test.go`, `skills/conductor/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/conductor/SKILL.md`

**What to build:** every claim carries `EstimateMillicores(key)` as its reservation from admission until its release,
except a `RoleLead` claim, which counts its reservation only while it starts (`startingLocked`) and afterwards
only its measured rate.
The 2 s loop measures each live job's CPU rate (its `JobUsage.CPU` delta over the tick) and the CPU used outside
Arc's jobs: the machine's busy cores (gopsutil's `cpu.Times` delta) less the jobs' rates, averaged over the last 30 s.
Free cores = logical cores − outside load − Σ over live claims of max(reservation, measured rate). A request is
admitted when memory fits (unchanged) **and** free cores cover its estimate; with the book empty one tree always
starts, as today. A request short on both reports memory. When free cores rise by at least 1000 millicores since the
last room call, the room hook runs, as it does for a memory rise. An unreadable CPU reading admits, as an unreadable
memory reading does. `Admit` (work that must progress) still always admits, and its reservation counts.
`agentworker`'s refusal names the short resource and the role it admits: `cpu is busy: 0.4 cores free, the worker
needs 1` (`the lead needs` for a lead) with the same holders list. The conductor skill's sentence on how many runs
fit says the gate weighs CPU as well as memory (edit `skills/conductor/SKILL.md`, then `task sync:claudemod` and
commit its copy).

Test seams: `UncapForTest` and `SetFreeForTest` also make CPU read as unlimited, so their existing callers in
`orchestrate`, `wshserver`, `agentworker`, `conductor` and `memgate` keep admitting on a loaded machine. Two new
seams, each returning a restore func like `SetFreeForTest`, stand in for the machine: one sets the logical core
count, one supplies the machine's cumulative busy CPU time the loop reads for outside load. A test that sets
either reads CPU through them, not as unlimited.

**Acceptance:**
- on a machine reading 4 logical cores and no outside load, with worker estimates of 1000 millicores, four
  `TryAdmit` calls in the same instant admit and the fifth is refused with `Resource: "cpu"`, before any job shows a
  rate (the burst case)
- a claim whose measured rate exceeds its reservation counts at its rate
- on 4 logical cores, four `RoleLead` claims admitted together refuse a worker while they start; once their jobs
  show in a live usage read at a low rate, the worker admits (the burst of goal runs does not deadlock)
- outside load measured by the loop reduces free cores
- a release, or a rate drop of 1000 millicores, runs the room hook for the held runs
- with the book empty a request admits however busy the machine reads
- a refusal short on memory and CPU reports memory; `agentworker.Admit`'s error for a CPU refusal names CPU

### Task 3: Gate the sessions a run starts first
**Depends on:** Task 1 (RoleLead, `agentworker.Admit`'s role)
**Files:** `pkg/orchestrate/stagesession.go`, `pkg/orchestrate/stagesession_test.go`, `pkg/wshrpc/wshserver/wshserver_runs.go`, `pkg/wshrpc/wshserver/wshserver_createrun_test.go`

**What to build:** `tendStageSession` asks the gate (`memgate.TryAdmit`, key `{MemProjectKey(owner.ProjectPath),
RoleReviewer}`, tag `{RunId: g.RunID, Role: RoleReviewer}`) before it spawns a session. A refusal spawns nothing,
spends no respawn and returns "" so the stage keeps waiting; the room hook (`KickHeldRuns`) ticks the run when room
frees. An admitted claim is bound to the session's block job like a task reviewer's (`bindToBlock`), and released if
the spawn fails. `createRun` for a goal, quick or design-first start (not `--plan`, not DeferStart) asks
`agentworker.Admit(projectPath, "", role)` before it persists the run, with role `RoleWorker` for a quick run (its
first session is the worker that does the work) and `RoleLead` for a goal run (its first session is the lead) or a
design-first run (its first session is the design session). A refusal creates no run and returns the gate's error.
The admitted claim is bound after the spawn returns, with no change to the spawners' signatures: for a goal or
quick run, read the run back and bind to the block of phase 0's first `WorkerOrefs` entry (`tabBlockId`); for a
design-first run, bind to the block id `startDesignSession` returns. It is released if the spawn fails. A `--plan`
start needs no claim at creation: its first sessions are the stage sessions above. Later lead spawns
(`LaunchPlanLead`, a resumed or child run) are not gated.

Tests force a refusal as `wshserver_memgate_test.go` does: the gate admits anything on an empty book, so admit a
blocker claim first, then `SetFreeForTest` to read 0 free.

**Acceptance:**
- with the gate refusing, a plan review round spawns no reviewer, keeps its respawn count, and spawns on the first
  tick after the gate admits
- with the gate refusing, `CreateRunCommand` for a quick run returns the gate's error and no run is stored
- a goal run's first claim is keyed and tagged `lead`, a quick run's `worker`
- an admitted stage session's or first worker's claim is released when its spawn fails

### Task 4: Show a CPU hold as CPU
**Depends on:** Task 1 (Event.Resource and the millicore fields)
**Files:** `pkg/orchestrate/memadmit.go`, `pkg/orchestrate/memadmit_test.go`, `pkg/orchestrate/digest.go`, `pkg/orchestrate/digestmemory_test.go`, `pkg/wshrpc/wshrpctypes_dag.go`, `frontend/types/gotypes.d.ts`, `cmd/wsh/cmd/wshcmd-jarvisdag.go`, `cmd/wsh/cmd/wshcmd-jarvisdag_test.go`, `frontend/app/view/agents/finalstage.ts`, `frontend/app/view/agents/finalstage.test.ts`, `scripts/cdp/scenarios-final.mjs`

**What to build:** a held event's run-event detail carries `resource`, `freemillicores` and `needmillicores` when the
hold is on CPU (a memory hold's detail is unchanged; a detail without `resource` is memory). `DagMemoryState` gains
`Resource` and the two millicore figures (`task generate` after the Go type change). Each surface keeps its own
form and swaps only the resource and figures (one decimal, "core" singular at exactly 1); memory holds read as
today. The lead's status line (`memorySignal`) keeps its parens and role prefix: `Verify waiting for CPU (0.4 cores
free, 1 core needed)`, no prefix for a worker. The Final stage step keeps its `·` form: `waiting for CPU · 0.4 cores
free, 1 core needed`. A pause is memory only (the gate never pauses for CPU), so `paused: memory` is unchanged.
Task 2 sets the event fields; tests here build the events directly.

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
  `waiting for CPU · 0.4 cores free, 1 core needed`. It runs after the existing memory step (`memoryHolds` keeps
  only each role's latest hold, so the CPU hold replaces the memory text), leaving that step unchanged

### Task 5: Read worker state before the dag lock
**Depends on:** none
**Files:** `pkg/orchestrate/engine.go`, `pkg/orchestrate/engine_test.go`, `pkg/orchestrate/liveness.go`, `pkg/orchestrate/liveness_test.go`, `pkg/orchestrate/progress.go`, `pkg/orchestrate/progress_test.go`

**What to build:** every read `observeWorkers` makes from outside the dag moves into a probe taken before `runTick`
takes the lock, alongside `probeProgress`'s fingerprints, keyed by task and the attempt's run id. That is, for each
task with a run: `workerControllerGone` and `childStillOpen`; the process-tree CPU time `sampleWorkerCPU` samples
(the probe reads the raw time, the verdict stays under the lock); `workerLatestTool`; `lastActivityForRun`; the
block status `revived` reads; `toldSince`; `workerAsking`; the transcript reads behind `turnEndedPast` and
`routeRefused`; and `firstTokenArmed` / `workerStuckStarting`. No call in `observeWorkers` may read a process,
block, transcript or file after the change; `recordTaskTransitions`' reads on a fresh stall stay where they are.
Under the lock `observeWorkers` applies the readings: every
decision it makes today (stall, revive, busy, first activity, told rows, suspect, ask time) is unchanged, only its
inputs come from the probe. A reading whose run id no longer matches the task's attempt, or a task with no reading,
is skipped for this tick, as `checkProgress` already does with a stale fingerprint. The later passes of the same
`runTick` take no new probe, as today.

**Acceptance:**
- with a worker reader that blocks for 2 s, a `withDagMutation` on the same dag started during the tick acquires the
  lock without waiting for the reader
- a reading taken for a task's previous attempt is not applied to its new one
- the existing stall, revive, busy-CPU, first-activity, told and suspect cases pass unchanged against probe inputs
