# Long jobs an agent starts

**Spec:** `docs/superpowers/specs/2026-12-11-background-jobs-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs jobs jobs-initiative shell-tasks workspace-initiative`

## Decisions beyond the spec

- **Store.** A job is a registered waveobj `Job` (otype `job`, table `db_job`, migration `000028_job`), so it gets
  the generic wstore reads and writes and needs no new store. Every write goes through `pkg/jobs`, which publishes
  the whole record as a `job:update` event; the frontend seeds its map once with `JobListCommand` and upserts from the
  events, the `effort:update` pattern with the record as payload so progress needs no re-read.
- **Who routes the line.** `pkg/jobs` is the low layer (store, runner, line text) and imports neither
  `pkg/agentworker` nor `pkg/conductor`. It routes an ended job through two seams those packages set in `init`:
  `ToConductor` for a chunk job (reports whether it took the line) and `ToAgent` for the plain chain, which a chunk job
  falls to when its initiative is finished, archived or no longer autonomous. This keeps the agent and conductor
  work in parallel tasks with no import cycle (conductor already imports agentworker).
- **Exactly one party.** The record carries the line and its state (`owed`, `delivered`, `held`, `notified`); a
  deliverer takes a line only through a compare-and-set from `owed`, so two paths can never both deliver it.
- **Launch.** wavesrv starts the job itself, so it is outside the agent's process tree and inside wavesrv's own job
  object (dies with Arc, the chosen lifetime). The arguments after `--` are joined with spaces and run by `bash -c`
  (Git Bash from `shellutil.FindGitBash` on Windows, `sh -c` elsewhere), in the caller's working directory: agents
  write bash, and an ssh follow passes as one quoted string. Each job gets its own job object (`jobobject.Attach`,
  `KillTree` for a kill) with no resmon owner: jobs are read and killed from their rows, not the Resource Manager.
- **Environment.** The job gets `WAVETERM_JWT` (minted with `wshutil.MakeClientJWTToken`, proc route, the starting
  agent's block), `WAVETERM_TABID`, `WAVETERM_WORKSPACEID`, `WAVETERM_CLIENTID` and `WAVETERM=1`, but **not**
  `WAVETERM_BLOCKID`: the agent hook gates on that variable, and a `claude -p` batch inside a job is not a child of
  the agent's claude, so the nested-session check would miss it and its reports would take over the agent's row.
  A `wsh job start` from inside a job is therefore refused (no starting agent), with a message saying so.
- **`--chunk <effort> <chunk>`** keeps the spec's syntax with cobra: `--chunk` takes the initiative, and the one
  argument before `--` is the chunk label (required exactly when `--chunk` is given; `cmd.ArgsLenAtDash`). The server
  refuses it unless the initiative exists, holds that chunk, is autonomous and not done, and `conductor.Elsewhere`
  reports false. An initiative still at kickoff is allowed: its line is held until it reaches auto, as a wake is.
- **Output and retention.** Output goes to `<wave data dir>/jobs/<oid>.log`, stdout and stderr merged. Records and
  their output files are deleted 7 days after the job ended (a sweep at boot and hourly).
- **Progress.** The runner reads the output as it is written: the newest line is the last non-blank line split on
  `\n` and `\r` (so a redrawn progress bar reads as its latest state), ANSI stripped, capped at 200 characters; with
  `--count`, each line containing the substring adds one to `Done`. It persists and publishes at most every 2 s.
- **ETA** is computed in the frontend: `(total - done) * elapsed / done`, shown while `0 < done < total`.
- **Line text** (the conductor skill documents these, so they are pinned; `<id>` is the oid's first 8 characters,
  `<dur>` a short duration like `1h02m`):
  - exit: `job <id> exited <code> after <dur>: <command>`
  - killed from its row: `job <id> killed from its row after <dur>: <command>`
  - cut off: `job <id> cut off by an Arc restart after <dur>: <command>`
  - each followed by the output's tail (last 20 lines, at most 4 KB). A chunk job's line goes to the conductor as
    `initiative: job <id> on <chunk> exited ...` (the same forms with ` on <chunk>`, through `effortauto.Line`).
- **A killed job owes a line too** (as "killed from its row"): its owner was waiting on it and must hear it ended.
- **"Killed by the user"** means a Resource Manager kill (`ResMonKillCommand`/`ResMonKillChildrenCommand`) that ends
  the agent's own process. It marks the agent's block `agent:userkilled`; the mark clears when the agent runs again.
  A held line is delivered when the user brings the agent back (its next running status), as held worker notices are.
- **An agent Arc cannot resume** (no recorded session, e.g. a claude typed into a shell) is treated like a killed
  one: the line is held unread on the row and an Arc notification is raised.
- **Rows.** A row shows while its job runs, or while its line is `held` or `notified` (unread) until the user
  dismisses it (`JobDismissCommand`) or the held line is delivered. A notification line keeps its row because an
  `Event_Notify` published before a frontend connects (at boot) is lost; the row is what makes it never silent.
- **Placement**, one pure rule the frontend applies and the backend's routing matches: under the starting tab while
  it is open; else a plain job under `ParentTabId` while that is open, else at the top level; a chunk job under its
  initiative's conductor tab while open, else only on its chunk.
- **Parked** is derived, not stored: a worker whose process is stopped while a plain job it started runs. The
  frontend marks it from the roster and the jobs; the backend never needs a mark.
- **Compaction** while waiting applies to claude agents only, as the conductor rule it reuses does (pi conductors are
  never compacted by Arc either); pi agents get everything else. Workers on the 5-minute cache are compacted once
  idle for `WorkerCacheTTL - 2m` (the sweep ticks each minute, so it lands inside the window); top-level agents on
  their cache lifetime (`consult.LongSessionCacheLife` for a session on the long cache, else `WorkerCacheTTL`),
  minus the conductor's 5-minute lead on the long one. Conductors keep their existing rule. The compaction is a plain
  `/compact` (no conductor instructions). So the two rules cannot drift, Task 1 moves the shared parts out of
  `pkg/conductor` (which imports `pkg/agentworker`, so the reverse import is impossible) into
  `pkg/agentworker/compact.go`: `CompactMinTokens = 100_000` and `Compact(blockId, instructions string)` (the mod
  stream when the session holds one, typed `/compact <instructions>` otherwise); the conductor uses both.
- **Conductor idle line.** A conductor is not owed its idle line while a job runs that belongs to its initiative's
  chunks or was started by its tab or one of its workers' tabs (a parked worker included): that is work in flight.
- **pi learns of jobs** only through `wsh --help`: pi gets no session-start primer today, and adding one is outside
  this plan.

### Task 1: Job record and wire contract
**Depends on:** none
**Files:** `pkg/agentworker/compact.go`, `pkg/conductor/session.go`, `pkg/conductor/deliver.go`, `pkg/waveobj/wtype.go`, `db/migrations-wstore/000028_job.up.sql`, `db/migrations-wstore/000028_job.down.sql`, `pkg/wshrpc/wshrpctypes_jobs.go`, `pkg/wshrpc/wshrpctypes.go`, `pkg/wps/wpstypes.go`, `pkg/tsgen/tsgenevent.go`, `pkg/jobs/jobs.go`, `pkg/jobs/jobs_test.go`, `pkg/wshrpc/wshserver/wshserver_jobs.go`, `pkg/wshrpc/wshclient/wshclient.go`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`, `frontend/types/waveevent.d.ts`

The record, the RPC contract and `pkg/jobs`' store and routing, so the runner, the deliverers and the UI build beside
each other. `JobListCommand` and `JobDismissCommand` are implemented here; `JobStartCommand` and `JobKillCommand`
return an error naming the missing runner until Task 2 replaces them. Run `task generate`. Also the compaction
prefactor the header's Compaction decision names: `agentworker.CompactMinTokens` and `agentworker.Compact` replace
the conductor's `expiryCompactMinTokens` and the send in `compactSession`, with no change in the conductor's behavior.

**Interfaces:**

```go
// waveobj, registered, OType_Job = "job"
type Job struct {
	OID, Version, Meta                 // the standard waveobj fields
	Command     string `json:"command"`
	Cwd         string `json:"cwd"`
	OutputPath  string `json:"outputpath"`
	TabId       string `json:"tabid"`                 // the starting agent's tab
	ParentTabId string `json:"parenttabid,omitempty"` // its parent agent's tab at start, "" for none
	EffortOID   string `json:"effortoid,omitempty"`   // a chunk job's initiative
	Chunk       string `json:"chunk,omitempty"`
	Total       int    `json:"total,omitempty"`
	Count       string `json:"count,omitempty"`
	Done        int    `json:"done,omitempty"`
	LastLine    string `json:"lastline,omitempty"`
	StartedTs   int64  `json:"startedts"`
	EndedTs     int64  `json:"endedts,omitempty"`
	End         string `json:"end,omitempty"`       // "" running | "exited" | "killed" | "cutoff"
	ExitCode    int    `json:"exitcode,omitempty"`
	Line        string `json:"line,omitempty"`      // the line owed at its end, without any initiative prefix
	LineState   string `json:"linestate,omitempty"` // "" running | "owed" | "delivered" | "held" | "notified"
}
```

- RPCs (`wshrpctypes_jobs.go`, composed into `WshRpcInterface`): `JobStartCommand(CommandJobStartData{BlockId, Cwd,
  Command, EffortOID, Chunk, Total, Count}) (*CommandJobStartRtnData{JobId, OutputPath}, error)`,
  `JobListCommand() ([]*waveobj.Job, error)` (the rows: running, or line `held`/`notified`),
  `JobKillCommand(CommandJobKillData{JobId}) error`, `JobDismissCommand(CommandJobDismissData{JobId}) error`.
- Event `wps.Event_JobUpdate = "job:update"`, payload `*waveobj.Job`.
- `pkg/jobs`: `Get(ctx, oid)`, `All(ctx)`, `Update(ctx, oid, func(*waveobj.Job) error) (*waveobj.Job, error)` (persist
  then publish), `Insert(ctx, *waveobj.Job)`, `Delete(ctx, oid)`, `TakeLine(ctx, oid, to string) (bool, error)` (the
  compare-and-set from `owed`), `RunningStartedBy(ctx, tabId) []*waveobj.Job` (plain jobs that tab started, still
  running), `Ended(ctx, *waveobj.Job)` (the router), and the seams `ToConductor func(ctx, *waveobj.Job) bool`,
  `ToAgent func(ctx, *waveobj.Job)`. Line state constants `LineOwed`, `LineDelivered`, `LineHeld`, `LineNotified`.

**Acceptance:**
- a job inserted, updated and read back round-trips every field through SQLite; each `Update` publishes one
  `job:update` carrying the new record
- `TakeLine` succeeds once from `owed` and fails for a second caller and from any other state
- `Ended` offers a chunk job to `ToConductor` first and calls `ToAgent` only when it declines; a plain job goes
  straight to `ToAgent`
- `JobListCommand` returns running jobs and ended ones whose line is `held` or `notified`, and no other; dismissing
  one sets its line `delivered` and it leaves the list
- `Ended` with either seam unset (as in a tree where Task 3 or Task 5 has not landed) leaves the line `owed` and does
  not panic
- the conductor's existing compaction tests pass unchanged on the moved threshold and send
- `task generate` leaves the generated files matching, and `task check:ts` passes

### Task 2: Run a job: `wsh job start`, output, progress, kill, cut-off
**Depends on:** Task 1 (replaces its Start and Kill stubs; uses `pkg/jobs` and the `Job` record)
**Files:** `pkg/jobs/run.go`, `pkg/jobs/run_windows.go`, `pkg/jobs/run_other.go`, `pkg/jobs/run_test.go`, `pkg/jobs/boot.go`, `pkg/jobs/boot_test.go`, `pkg/wshrpc/wshserver/wshserver_jobs.go`, `pkg/wshrpc/wshserver/wshserver_jobs_test.go`, `cmd/wsh/cmd/wshcmd-job.go`, `cmd/wsh/cmd/wshcmd-job_test.go`, `cmd/server/main-server.go`

`wsh job start [--chunk <effort> <chunk>] [--total <n> --count <substring>] -- <cmd>` asks wavesrv to run the command
as the header's Launch and Environment decisions say, sending the caller's `WAVETERM_BLOCKID` and working directory;
it prints the job id and output path. The server resolves the starting tab and its parent (`agentworker.ParentOf`),
validates `--chunk` as the header says, records the job and starts it. The runner captures output to the file,
tracks the newest line and count, and on exit records `End`, `ExitCode`, `EndedTs` and the line (`LineState owed`),
then calls `jobs.Ended`. `JobKillCommand` kills the job's whole tree and records `End killed`. At boot (after
`conductor.StartLoops`, inside the non-snapshot block of `main-server.go`) every job still recorded running becomes
`cutoff` with its line built from the output file's tail, and every line still `owed` is routed again through
`jobs.Ended`; the retention sweep runs at boot and hourly.

**Acceptance:**
- a job's output reaches its file while it runs, and survives the RPC caller's process ending
- the command runs in the caller's directory under bash; its environment holds `WAVETERM_JWT` and `WAVETERM_TABID`
  and no `WAVETERM_BLOCKID`
- `--total 3 --count step` on a command printing three `step` lines and one other line ends with `Done` 3 and
  `LastLine` the last line; a `\r`-redrawn line reads as its latest redraw
- the exit line holds the command, the exit code, the elapsed time and the tail, in the header's form; a kill records
  `killed` and its line says so; a kill ends a grandchild process too
- `wsh job start` refuses: no command after `--`; `--count` without `--total` or the reverse; `--chunk` with no
  label; a `--chunk` initiative that is unknown, not autonomous, done, or hosted elsewhere, or lacks the chunk; a
  caller with no `WAVETERM_BLOCKID`
- at boot a job recorded running is marked `cutoff` with a line saying so and is routed once; a record ended more
  than 7 days ago is deleted with its output file

### Task 3: A plain job's line reaches its agent
**Depends on:** Task 1 (sets `jobs.ToAgent`; uses `jobs.TakeLine` and the `Job` record)
**Files:** `pkg/agentworker/jobline.go`, `pkg/agentworker/jobline_test.go`, `pkg/agentworker/lifecycle.go`, `pkg/wshrpc/wshserver/wshserver_resmon.go`

`agentworker` sets `jobs.ToAgent`. The line goes to the starting tab when it is open, else to `ParentTabId` when
that is open, else it becomes an Arc notification (`Event_Notify`) and the line `notified`. To the chosen agent: a
conductor tab through `ConductorNotice`; a running agent with no prompt open gets it sent (`orchestrate.SendToSession`,
as worker notices are); one with a prompt open keeps it `owed` and gets it at its next status that can take it (in
`NoteStatus`, beside `deliverHeldLocked`); a stopped one is resumed with the line as its prompt (`ResumeWorker` for a
worker, `ResumeSession` for a session Arc started). One marked `agent:userkilled`, or one Arc cannot resume, gets the
line `held` and an Arc notification; a held line is sent when that agent runs again. `wshserver_resmon.go` sets the
mark when a Resource Manager kill ends an agent's own process; the mark clears when the agent next runs.

**Acceptance:**
- a line for an open, idle running agent is sent to it once and recorded `delivered`
- a line for a stopped worker resumes that worker in its own tab with the line as its prompt
- with the starting tab closed the parent hears it; with neither open a notification is published and the line is
  `notified`
- a line for an agent with a question open is not typed into it, and is delivered at its next idle status
- a user-killed agent is not resumed: its line is `held`, a notification is published, and the line is delivered
  when the agent reports running again
- two deliveries racing for one line deliver it once
- a Resource Manager kill (`ResMonKillCommand` or `ResMonKillChildrenCommand`) that ends an agent's own process marks
  its block `agent:userkilled`; a kill of only its children does not; the mark clears when the agent next runs

### Task 4: A worker parks on its job; waiting agents compact before their cache expires
**Depends on:** Task 3
**Files:** `pkg/agentworker/lifecycle.go`, `pkg/agentworker/lifecycle_test.go`, `pkg/agentworker/jobwait.go`, `pkg/agentworker/jobwait_test.go`

A worker whose turn ends while a plain job it started runs (`jobs.RunningStartedBy`) is parked: its settle sends no
notice (the notice stays owed for the turn the job's line opens), and the idle sweep stops its process once idle for
`WorkerCacheTTL` although its notice is owed, so its memory and gate claim are freed while its tab stays. The stopped
sweep and `CloseWorker` never close a worker while a plain job it started runs. A claude agent waiting on a running
plain job it started, worker or top-level (never a conductor, which keeps its own rule), is compacted while idle at
its prompt with its context over 100k tokens (from its latest status's usage), inside the window the header gives, at
most once per idle stretch; a top-level agent is never stopped by this. It uses `agentworker.CompactMinTokens` and
`agentworker.Compact` from Task 1.

**Acceptance:**
- a worker that ends its turn with its job running sends no notice to its parent and is stopped by the idle sweep
  after `WorkerCacheTTL`; its tab remains
- the stopped sweep keeps a stopped worker's tab while its job runs, and closes it as before once the job ended and
  its notice went out
- the job's line resumes the parked worker in the same tab, and that turn's end sends its parent the usual notice
- an idle claude worker over 100k tokens with its job running is compacted before it is stopped; one under 100k, one
  whose job ended, a pi worker and a working agent are not
- a top-level claude agent over 100k tokens waiting on its job is compacted once near its cache's expiry and never
  stopped

### Task 5: A chunk job's line reaches the conductor
**Depends on:** Task 1 (sets `jobs.ToConductor`; uses `jobs.TakeLine`, `jobs.All` and the `Job` record)
**Files:** `pkg/conductor/jobs.go`, `pkg/conductor/jobs_test.go`, `pkg/conductor/session.go`, `pkg/conductor/session_test.go`, `pkg/conductor/deliver.go`

`conductor` sets `jobs.ToConductor`. For an initiative in auto hosted here, the line is owed to the conductor as
`effortauto.Line("job <id> on <chunk> ...")` through the path a due chunk wake uses (restarting a stopped conductor or
opening a replacement) and recorded `delivered`. In any other state that is not done it stays `owed`, and the session
tick owes it once the initiative is back in auto, as `oweDueWakes` does for wakes. An initiative finished, archived or
no longer autonomous declines it (false), so it goes down the plain chain; a held one whose initiative finishes is
sent down that chain at the next tick. A deleted initiative declines like a finished one. `oweIdle` owes no idle line while a job of the initiative runs, as the header's
Conductor idle line says.

**Acceptance:**
- a chunk job ending while its initiative is in auto adds one `initiative: job <id> on <chunk> ...` line to the
  conductor's pending lines and delivers it, restarting a stopped conductor
- one ending while paused or at a check-in adds nothing until the initiative is back in auto, then adds it once
- one whose initiative is done, archived or deleted is declined, and the starting agent's chain hears it
- a conductor at its prompt with a running chunk job, or a running job started by one of its workers, is not owed its
  idle line; once those ended it is

### Task 6: Job rows in the Agent tree
**Depends on:** Task 2 (its scenario starts real jobs through `JobStartCommand`), Task 3 (its kill and unread steps show the line routed to a fixture agent and held there)
**Files:** `frontend/app/view/agents/jobsstore.ts`, `frontend/app/view/agents/jobsmodel.ts`, `frontend/app/view/agents/jobsmodel.test.ts`, `frontend/app/view/agents/jobrow.tsx`, `frontend/app/view/agents/agenttree.tsx`, `frontend/app/view/agents/agenttreemodel.ts`, `frontend/app/view/agents/agenttreemodel.test.ts`, `frontend/app/view/agents/cockpitshell.tsx`, `scripts/cdp/scenarios-jobs.mjs`, `scripts/cdp/scenarios.mjs`

A jobs store seeded by `JobListCommand` and kept by `job:update` (subscribed in the always-mounted shell), a pure
`jobsmodel.ts` (placement by the header's rule, elapsed, done/total fraction, ETA, unread), and a job row under its
agent beside the background-task rows: its newest line, elapsed time, and with a total a done/total bar and ETA; the
output peek reading `OutputPath` as the shell-task peek does; kill through `JobKillCommand`; an unread line shown on
the row with a dismiss. Rows whose agent is gone move under the agent that will hear the line, or to the top level of
the tree. A worker parked on its job shows as parked on it. Do not edit `agentsviewmodel.ts` (a `sync:remoteweb`
source). State changes and moments: a row arriving (moment 1) and leaving (2), the bar filling (11), the done count
(12), an unread line (3), a row moving to its new parent (17).

**Acceptance:**
- `jobsmodel.test.ts`: placement for starting tab open, closed with parent open, closed with neither, and a chunk
  job with its starter gone; ETA absent at 0 done and at done = total
- scenario `jobs` (new, `scripts/cdp/scenarios-jobs.mjs`) on fixture agent tabs, each step a screenshot:
  - starts a counted job under an agent and shows its row with the newest line, the bar and an ETA
  - opens its output peek
  - kills a job from its row: a fixture tab cannot be resumed, so the row stays with the held unread line (Task 3's
    routing), and its dismiss removes the row
  - closes a worker's tab with its job running, and the row shows under the parent
  - closes a top-level agent's tab, and the row shows at the top level
  - shows a worker parked on its job
  - shows a job that exited on its own with its unread line on the row, and dismisses it
  - teardown kills or dismisses every job the scenario started

### Task 7: A chunk job on its chunk in the initiative tab
**Depends on:** Task 6
**Files:** `frontend/app/view/agents/workspaceinitiativetab.tsx`, `frontend/app/view/agents/workspaceinitiativemodel.ts`, `frontend/app/view/agents/workspaceinitiativemodel.test.ts`, `scripts/cdp/scenarios-jobs.mjs`, `scripts/cdp/scenarios.mjs`

A running chunk job shows on its chunk's row in the workspace pane's Initiative tab with the same job row (newest
line, elapsed, bar and ETA, peek, kill), whether or not its starting agent's tab is open. Moments: arrival (1), exit
(2), bar (11).

**Acceptance:**
- the model lists a chunk's running jobs by `EffortOID` and `Chunk`, and none for another chunk
- scenario `jobs-initiative` (new, in `scripts/cdp/scenarios-jobs.mjs`). Its initiative is real, made with
  `EffortCreateCommand` as `workspace-initiative` does, and given its autonomy by writing the record's vault file
  directly (`effortstore` re-reads a file whose mtime changed): state `paused`, conductor a `makeTab` fixture tab.
  Never `EffortAutoCommand` start (it launches a real conductor) and never `auto` (the conductor loop would restart
  the fixture tab, and the kill's line would wake a real conductor); paused keeps the line owed. Steps: starts a chunk
  job on a chunk and shows it on that chunk; closes its starting tab and shows it still there; kills it from the chunk
  row. Teardown kills or dismisses its jobs and deletes the initiative.

### Task 8: Agents learn of jobs
**Depends on:** none
**Files:** `cmd/wsh/cmd/wshcmd-agenthook.go`, `skills/conductor/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/conductor/SKILL.md`, `docs/reference/architecture.md`

The session-start primer (`sessionContextText`) names `wsh job start` neutrally among the other capabilities: a
command Arc runs outside the session, survives it closing, shows as a row with progress, and sends its end line to
the starter. The conductor skill says: `--chunk` makes the job the chunk's and its end line wakes the conductor as
`initiative: job <id> on <chunk> ...` (add it to the line table); a worker may close once its chunk job is started;
the old "set a wake, close the worker" advice for a worker's long job gives way to a chunk job; remote work is
watched by a local job that follows it, e.g.
`wsh job start --chunk <effort> "<chunk>" -- 'ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=3 <host> "docker logs -f <c>; exit \$(docker wait <c>)"'`,
and exit 255 is a dropped connection: start the follow again. `docs/reference/architecture.md` gets a Jobs entry
among the backend domains. Run `task sync:claudemod` and commit the copy.

**Acceptance:**
- `task sync:claudemod` leaves `cmd/wsh/cmd/claude-mod/skills/conductor/SKILL.md` identical to
  `skills/conductor/SKILL.md`, and the existing `cmd/wsh/cmd` tests pass (prompt text gets no phrase tests)
