# Audit follow-ups: autonomy engine edges

**Effort:** effort:e87a7bf0-09f7-4f73-bd66-b843724633af
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`

Four behaviour fixes in how runs report to an initiative's conductor. Read the kickoff file first and weigh
every call against it (done line, non-goals, failure criteria):
`C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\e87a7bf0-09f7-4f73-bd66-b843724633af-kickoff.md`.
Each was deferred from initiative 0b44392b; its trace is there (`wsh effort show
0b44392b-967f-497e-8ec1-5111536fba84`, the chunk named in each task). Each fix is proven by a unit test that
fails without it, joining the existing table for the function where one exists. Decide the design calls
yourself and record them in your report; keep each fix in proportion to the bug.

### Task 1: A land retry under way does not wake the conductor as held
**Depends on:** none
**Chunk:** noteRunEvent reads run.Land on a land-held event, so a land retry already under way can still wake the conductor as held
**Files:** `pkg/conductor/events.go`, `pkg/conductor/events_test.go`, `pkg/orchestrate/land.go`

Source chunk 143. `noteRunEvent` (`pkg/conductor/events.go`) handles a land-held event by reading the run's
current `run.Land`, so when a land retry starts between the held event and that read (Land pending,
Busy/Dirty cleared) the conductor can still be woken for a busy or dirty hold that Arc lands by itself.
Decide the hold from what the event itself carries: where `pkg/orchestrate/land.go` appends
`RunEventKindLandHeld` (today `map[string]any{"reason": land.Reason}`), add the hold's `busy` and `dirty`
flags to the detail, and have `noteRunEvent` read them from the event, never from the run's current
`run.Land`, so a busy or dirty hold never wakes the conductor and a merge-conflict hold still does. Update the
existing land-held rows in the `events_test.go` table to carry the flags in the event, and add a row where the
run's current Land is pending (a retry under way) while the event says busy or dirty. Task 2 edits
`events.go` after this task lands.

### Task 2: A run whose lead and workers all die fails and tells its conductor
**Depends on:** Task 1
**Chunk:** A run whose lead and workers all die keeps reading executing and never tells its conductor
**Files:** `pkg/orchestrate/liveness.go`, `pkg/orchestrate/liveness_test.go`, `pkg/orchestrate/engine.go`, `pkg/orchestrate/wake.go`, `pkg/orchestrate/wake_test.go`, `pkg/orchestrate/outcome.go`, `pkg/orchestrate/outcome_test.go`, `pkg/conductor/events.go`, `pkg/conductor/events_test.go`

Source chunk 189: run 47ce2841's lead and workers all stopped at 12-09 15:47 while Arc stayed up, yet the run
read executing for 17 h and its conductor got no held or failed line. `pkg/orchestrate/liveness.go` judges
workers (stall, first-token deadline, CPU) and `wake.go` notes a lead that does not take wakes
(`leadDeadNote`), but nothing ends a run whose lead is gone with no worker live. A lead that is only idle at
its prompt, waiting on a wake, an ask or a worker, is alive: that must never fail the run.

What to build, for a dag run (DagORef set) whose lead process is gone, with no task worker running and nothing
for the engine itself to do (no merge, Verify or Final in flight, and no task the engine would dispatch next):
- **Relaunch first.** An autonomous run (`runAutonomousWithDag`) that still has an automatic relaunch left
  (`autoRelaunchLocked`, `MaxAutoRelaunches` in `wake.go`) gets one through that existing path, also when the
  death is noticed on a watchdog tick rather than on a failed wake. It fails only once no relaunch is left, or
  the last relaunch failed (`autoRelaunched` with an error).
- **Fail the run.** `failRunningPhase` (`outcome.go`) returns early when DagORef is set, so add the dag-run
  failure beside it: under one `wstore.UpdateRun`, fail the running phase with `jarvis.FailPhase` so the run
  leaves executing (status blocked, as any failed phase), append a `lead-exited` run event whose `reason` says
  the lead is gone and no worker is live, and send the run updates. Decide under the update, so a completion
  or relaunch that lands first wins. Leave the dag record as it is (nothing runs on it) unless a test shows
  the watchdog would otherwise act on it; say which in the report.
- **Human-driven runs keep today's behaviour.** A run whose Approvals are not autonomous is not failed: its
  dead lead's judgment goes to the human and `RelaunchLead` (which needs a running phase) stays available,
  exactly as now.
- **Tell the conductor.** `runOutcome` (`pkg/conductor/events.go`) maps only `worker-exited` to failed, and
  `quickOnly` drops that for non-quick runs; `lead-exited` is unmapped, so today even a non-dag orchestrator
  run whose lead exits before its plan (which already appends `lead-exited`) tells nobody. Map `lead-exited`
  to `failed` with its reason for every run mode (not quick-only), adding the case to the existing
  `noteRunEvent` table in `events_test.go`.

Tests: a dead lead with no live worker and an idle engine, autonomous with relaunches exhausted, fails the
run and appends `lead-exited`; the same with a relaunch left relaunches instead; a live idle lead, a live
worker, an engine stage in flight, and a human-driven run each leave the run executing.

### Task 3: A run started by a run's agent inherits its initiative's start brake
**Depends on:** none
**Chunk:** Start brake misses nested delegated runs: a run started by a run's agent gets no ConductorEffort
**Files:** `pkg/wshrpc/wshserver/wshserver_runs.go`, `pkg/wshrpc/wshserver/wshserver_runs_autonomy_test.go`, `pkg/waveobj/wtype.go`, `frontend/types/gotypes.d.ts`

Source chunk 167. `CreateRun` (`pkg/wshrpc/wshserver/wshserver_runs.go`, `run.ConductorEffort =
conductorEffort`) sets `ConductorEffort` only when the conductor or one of its workers starts the run.
`gateConductorRunAgent` gates a run started by the agent of such a run, one level down, but that nested run
carries nothing, so the runs its own agents start are not gated by the initiative's start brake (pause,
check-in, usage limit).

Carry the brake in its own field, not in `ConductorEffort`: setting `ConductorEffort` on a nested run would
move it under the conductor in the Agent tree (`agenttreemodel.ts` placeRun), into the conductor's close set
(`closesession.ts`), into the initiative change map (`runOfInitiative`) and change its quick prompt
(`runexec.go`, `BuildQuickPrompt(..., run.ConductorEffort != "")`). Add a `Run` field (for example
`BrakeEffort string json:"brakeeffort,omitempty"`, with a comment saying only the start brake reads it) in
`pkg/waveobj/wtype.go`, run `task generate`, and commit the generated files it changes. When
`gateConductorRunAgent` gates a start, the new run records the effort it was gated on (the origin run's
`ConductorEffort`, else its brake field), and the gate reads either field, so the brake follows any depth of
nesting. Nothing else reads the new field: a nested run shows and behaves as today apart from the brake. Add
the case to the existing autonomy test table: a run two levels below the conductor is refused while the
initiative is paused.

### Task 4: A conductor's held person lines survive an Arc restart
**Depends on:** Task 3
**Chunk:** Conductor person lines held during boot live in memory only, so an Arc restart loses them
**Files:** `pkg/conductor/deliver.go`, `pkg/conductor/deliver_test.go`, `pkg/conductor/session.go`, `pkg/conductor/session_test.go`, `pkg/waveobj/wtype.go`, `frontend/types/gotypes.d.ts`, `pkg/jarvisstate/jarvisstate.go`

Source chunk 145. `personHeld` (`pkg/conductor/deliver.go`) holds the person's box lines while the conductor
boots or compacts, in memory only, so an Arc restart in that window loses them; and a conductor that stops
holding one with nothing owed keeps it until the next box or owed line resumes it. Persist held lines where
the conductor's other owed state already persists: owed `initiative:` lines live in `EffortAutonomy.Pending`
(`pkg/waveobj/wtype.go`). Add a sibling field for the held person lines (deep-copied in
`EffortAutonomy.Clone` as `Pending` is, and stripped in the `pkg/jarvisstate/jarvisstate.go` projection where
`Pending` is), run `task generate` and commit the generated files it changes. Write and clear it the way
`Pending` is written and cleared (an `effortstore` update), deliver held lines after a restart as they would
have been, and deliver a held line once the hold ends even when nothing else is owed.
