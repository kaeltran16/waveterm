# Attached jobs: wait in slices, stop with the worker

**Spec:** `C:\Users\kael02\IdeaProjects\waveterm\docs\superpowers\specs\2026-12-16-worker-cache-misses-design.md` (this run builds only the job mechanics: chunk 1 of the initiative)
**Verify:** `node scripts/verify.mjs ./pkg/jobs ./pkg/jarvis ./pkg/agentworker ./pkg/conductor ./pkg/orchestrate ./pkg/wshrpc/... ./cmd/wsh/cmd`
**Check:** `CGO_ENABLED=0 go vet ./pkg/jobs ./pkg/jarvis ./pkg/agentworker ./pkg/conductor ./pkg/orchestrate ./pkg/wshrpc/... ./cmd/wsh/...`

Out of scope (later runs on the same spec): progress lines, the stall/compaction/memory-gate bookkeeping, the Agent-tree
job rows, the Arc mod swap and pi instructions. Nothing in this run starts an owned job, so it lands inert on main.
`wsh job start` keeps today's behaviour in every respect.

## Decisions beyond the spec

1. **The job form** is `wsh job run [--timeout <go duration>] [--background] -- <command>`, with args after `--` read
   as `wsh job start` reads them (`bashCommand`); `wsh job wait <jobid>` continues a wait. Why: the mod (chunk 4) swaps
   a command for one wsh line it can build from the tool call; the timeout is Claude's own, in the duration form.
2. **Slices.** A wait (`job run` or `job wait`) lasts at most 4m30s from its own start, made of `JobWaitCommand` calls
   that each block at most 3 s server-side, under the 5 s wshrpc limit. Why: the spec's 4.5 minutes, and a long poll
   gives the result within the slice without a minutes-long call.
3. **What a wait prints.** A job that ends within the slice prints its whole output file from the start, then exits as
   below; an early return prints the server's tail of the output (the existing 20-line/4 KB `tail`) and one line saying
   it still runs and naming `wsh job wait <oid>`. Why: the result a worker reads is the direct run's output, and an
   early return costs only its tail.
4. **Exit codes.** The job's own code when it exited; 124 when it timed out (with a line saying so); 137 when killed
   from its row or stopped with its worker (with a line saying which); 75 for an early return or a wait refused because
   the job went background (a job cut off by a restart is background by then, decision 12, so its wait gets 75); 1 for a wait that lost Arc. Never 0 unless the command exited 0. Why:
   the anti-goal of a check read as passed when it was not.
5. **One ending.** An owned job carries `Attached` while its worker waits on it. An attached job that ends takes the new
   line state `awaited` instead of `owed`: the wait takes it `awaited → delivered`; detaching takes it
   `awaited → owed` and routes it through `Ended`. Both are compare-and-set in `jobs.Update`, so only one wins; the
   end's own `Update` reads `Attached` from the stored record to pick `awaited` or `owed`. `Wait` decides in this
   order: another tab's job or a plain job is refused; `End` `stopped` returns the job; not `Attached` and not
   `awaited` is refused as gone background; `awaited` is taken and returned; still running blocks; anything else
   (already delivered) is refused.
6. **"Ends its turn without continuing the wait"** is the worker's status report of a turn end: state idle on any hook
   but SessionStart (the rule `turnEnded` already uses), or an ended agent, and also the agent's process exit
   (`onAgentExit`, before its absorb check, so a crash, a stop and a resume replacing the process all count). On it,
   every attached job of that tab detaches, outside `lifeMu`. Why: exact and harness-neutral (claude hooks and the pi extension both report it); a lease timer would
   either detach a worker still thinking or hold the line long after the turn ended. An Esc on a wait kills only the
   wsh waiter, not the command: the job detaches at the next turn end or exit (spec amended to say so).
7. **Timeout.** Set only on an attached start and kept for the job's life, also after it detaches; a `--background`
   job has none (`--timeout` with `--background` is refused). Why: as Claude would stop the command; a background
   command has no limit today.
8. **Environment.** `wsh job run` sends its own process environment; the server uses it as the base in place of
   wavesrv's, then strips `WAVETERM_BLOCKID` and overlays today's job identity env (`jobIdentityEnv`). Why: the worker's
   environment, exactly, with the block identity kept out as today.
9. **Which stops end an owned job.** `jarvis.StopRunWorker` is "abandon for good" (its callers: run cancel, retry,
   dispatch failure, merged cleanup, the user's per-worker stop of a cancelled run), so it stops the tab's owned jobs.
   agentworker's own stops (park, settle, exit, a conductor's idle stop) move to a new disarm-only
   `jarvis.DisarmRunWorker`. A tab close (the agent tab-close hook) and a Resource Manager kill that ends the agent
   (`markUserKilledLocked`) stop them too. A stopped owned job's line is dropped (`delivered` at its end, `End`
   `stopped`): routing it would resume the worker the user stopped. `agentworker/boot.go` and `conductor/session.go`
   keep calling `StopRunWorker`: at boot the restart already cut every job off, and a conductor's tab owns no job.
10. **Park and keep-tab.** `RunningStartedBy` keeps counting owned jobs, so a worker with a running owned job parks and
    keeps its tab as for a plain job today, and a parent's `wsh agents close` still refuses; a tab close from the UI
    stops the job. Compaction still counts owned jobs too: chunk 2 changes that, and nothing is owned before chunk 4.
11. **Fallback.** Any failure to start the job (no `WAVETERM_BLOCKID`, an RPC error, a refusal) runs the command
    directly in `wsh job run`'s own process: on Windows Git Bash found by `shellutil.FindGitBash(nil, false)` (PATH
    `bash` can be WSL's System32 one), elsewhere `bash` (else `sh`), in the cwd, its tree killed at the timeout through
    `pkg/util/jobobject` on Windows and a process group elsewhere (wsh builds with CGO off, so `pkg/jobs` is out of
    reach), stdout and stderr passed through, its
    exit code, the same `--timeout`, with one stderr line naming why. `--background` falls back to the same foreground
    run. Why: a check that cannot run stops the task; a background fallback that detaches would lose its end line, and
    start failures mean Arc itself is broken.
12. **Restart.** At boot an attached or `awaited` job becomes background and owed, and is routed as jobs are today.
13. **No Effort/Chunk line and no Final.** The conductor advances its own chunk; the engine marking it as well could
    advance past it. Nothing renders differently.

### Task 1: Owned and attached jobs in the job store and wshrpc
**Depends on:** none
**Files:** `pkg/waveobj/wtype.go`, `pkg/jobs/jobs.go`, `pkg/jobs/run.go`, `pkg/jobs/boot.go`, `pkg/jobs/jobs_test.go`, `pkg/jobs/run_test.go`, `pkg/jobs/boot_test.go`, `pkg/wshrpc/wshrpctypes_jobs.go`, `pkg/wshrpc/wshserver/wshserver_jobs.go`, `pkg/wshrpc/wshserver/wshserver_jobs_test.go`, `pkg/wshrpc/wshclient/wshclient.go`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`

Build the server side of decisions 2, 3 (tail), 5, 7, 8, 9 (the stop itself), 12: a job a worker owns, optionally
attached, with a timeout, run in a given environment, that a wait RPC reads within the call limit. Run `task generate`.

**Interfaces:**
- `waveobj.Job` gains `Owned bool` (`json:"owned,omitempty"`), `Attached bool` (`json:"attached,omitempty"`),
  `TimeoutMs int64` (`json:"timeoutms,omitempty"`).
- `jobs` constants: `EndTimeout = "timeout"`, `EndStopped = "stopped"`, `LineAwaited = "awaited"`.
- `jobs.Start(ctx, job *waveobj.Job, base []string, env map[string]string) error`: `base` nil means wavesrv's
  environment.
- `jobs.Wait(ctx, oid, tabId string, max time.Duration) (job *waveobj.Job, tail string, err error)`: blocks up to `max`;
  an ended job comes back with its `awaited` line taken; a running one with `tail`.
- `jobs.Detach(ctx, tabId string)`, `jobs.StopOwned(ctx, tabId string)`,
  `jobs.OwnedBy(ctx, tabId string) []*waveobj.Job` (its running owned jobs).
- `wshrpc.CommandJobStartData` gains `Owned bool` (`owned`), `Attach bool` (`attach`), `TimeoutMs int64`
  (`timeoutms`), `Env map[string]string` (`env`), all omitempty.
- `JobWaitCommand(ctx, CommandJobWaitData{JobId, BlockId}) (*CommandJobWaitRtnData, error)`, wire `"jobwait"`;
  `CommandJobWaitRtnData{Job *waveobj.Job "job"; Tail string "tail,omitempty"}`. Server blocks at most 3 s.

**Acceptance:**
- A start with `Env` runs the command with those variables (and `PATH` from them), without `WAVETERM_BLOCKID`, and with
  today's identity variables; a start without it behaves as today.
- Start refuses: `Attach`, `TimeoutMs` or `Env` without `Owned`; `TimeoutMs` without `Attach` or below 0; `Owned` with
  `--chunk`.
- An attached job that exits records `LineState` `awaited` and routes no line; `Wait` then returns it ended with its
  exit code and moves it to `delivered`; a second `Wait` is refused.
- `Detach` on its tab turns an attached running job into a background one whose end routes one line, and an `awaited`
  ended one into `owed`, routed at once; a `Wait` after that is refused with an error that says it went background.
  `Wait` follows decision 5's order, a stopped job that had detached included (returned, not refused).
  Running `Wait` and `Detach` against one ended job delivers exactly one of the two.
- `Wait` on a running job returns within `max` with `End` empty and a non-empty tail once output exists; `Wait` refuses
  a job of another tab and a plain (`wsh job start`) job.
- An attached job past `TimeoutMs` has its whole tree killed and ends `timeout`, its end line saying it timed out.
- `StopOwned` kills the tab's running owned jobs only (not plain jobs, not another tab's): each ends `stopped` with
  its line `delivered`, routing nothing; a `Wait` on it returns the stopped job.
- `OwnedBy` lists a tab's running owned jobs; `RunningStartedBy` still includes them; `Rows` shows owned jobs as any job.
- Boot turns attached and `awaited` jobs into owed background jobs and routes each line once.
- The `JobWaitCommand` handler answers within 3 s for a running job and maps the caller's block to its tab for the
  ownership check; every existing `wsh job start` test passes unchanged.

### Task 2: wsh job run and wsh job wait
**Depends on:** Task 1 (uses `JobWaitCommand`, the new `CommandJobStartData` fields and the generated wshclient)
**Files:** `cmd/wsh/cmd/wshcmd-job.go`, `cmd/wsh/cmd/wshcmd-job_test.go`

Build the job form a worker's command is swapped for (decisions 1-4, 8, 11): `wsh job run` starts an owned job (attached
unless `--background`, sending its environment and `--timeout`) and waits in slices; `wsh job wait <jobid>` waits again.
`job run` sets up its RPC client itself, not through `PreRunE: preRunSetupRpcClient`, whose error would skip the
fallback.
A `--background` start prints the job id and output path and that its end line comes when it ends, and exits 0. Keep
the slice and poll lengths overridable from a test.

**Acceptance:**
- A command that ends within the slice prints its full output and exits with its exit code (0 and non-zero both).
- A command still running at the slice end prints its newest output and one line naming `wsh job wait <oid>`, and exits
  75; that `wsh job wait` then prints the full output from the start and exits with the code.
- A timed-out job exits 124, a killed or stopped one 137, each with a line naming why; a wait refused because the
  job went background exits 75 and says its end line will come; a wait that loses Arc exits 1 after retrying within
  the slice. No path exits 0 unless the command exited 0.
- When the start fails (no `WAVETERM_BLOCKID`, no `WAVETERM_JWT`, or the RPC errors), the command runs directly in the
  cwd with its output and exit code, and one stderr line says why; at `--timeout` its whole tree (a child it started
  included) is killed and it exits 124.
- `--timeout` with `--background`, a bad duration and a missing `--` are usage errors, not fallbacks.
- `wsh job start`'s flags, output and help are unchanged.

### Task 3: Owned jobs stop with their worker and detach at its turn end
**Depends on:** Task 1 (uses `jobs.StopOwned` and `jobs.Detach`)
**Files:** `pkg/jarvis/runworker.go`, `pkg/jarvis/runworker_test.go`, `pkg/agentworker/lifecycle.go`, `pkg/agentworker/lifecycle_test.go`, `pkg/agentworker/jobline.go`, `pkg/agentworker/jobline_test.go`, `pkg/agentworker/orphan.go`, `pkg/agentworker/orphan_test.go`, `docs/reference/architecture.md`

Wire decisions 6, 9 and 10 into the worker lifecycle, and update the Jobs bullet of `docs/reference/architecture.md`
with the owned/attached job, `wsh job run`/`wait` and these rules.

**Interfaces:** `jarvis.DisarmRunWorker(ctx, workerORef string) error` is today's `StopRunWorker` body;
`StopRunWorker` becomes disarm plus `jobs.StopOwned` for the tab (a tab already gone still returns nil).

**Acceptance:**
- `StopRunWorker` (so run cancel, task retry, cleanup and the user's per-worker stop) stops the tab's owned jobs and
  leaves its plain jobs running.
- An idle worker parked by the idle sweep keeps its owned job running, and the job's end line resumes it, as for a
  plain job today.
- Closing a worker's tab stops its owned jobs; a Resource Manager kill that ends the agent stops them; one that ends
  only a child process does not.
- A status report that ends the tab's turn (idle not from SessionStart, or ended) detaches its attached jobs, outside
  `lifeMu`; a working report, or a SessionStart idle, does not. Applies to any agent tab, parented or not.
- An agent process exit with no turn-end report (a crash, or a stop whose exit is absorbed) detaches the tab's
  attached jobs, so an attached job ending after it routes its one line instead of staying `awaited`.
