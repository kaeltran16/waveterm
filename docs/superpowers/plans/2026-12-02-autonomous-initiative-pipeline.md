# Autonomous initiatives: from kickoff to landed implementation

**Spec:** `C:\Users\kael02\AppData\Local\arc-wt\1a3796aa\docs\superpowers\specs\2026-12-02-autonomous-initiative-pipeline-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/wsh/cmd`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit && go vet ./pkg/... ./cmd/wsh/cmd ./cmd/server`
**Final:** `node scripts/cdp/final-verify.mjs auto-new auto-hub auto-plan auto-tile auto-kickoff`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\autonomous-initiative-pipeline\project\Main.dc.html

## Decisions beyond the design

Each fills something the spec leaves to the builder or does not name; none narrows a spec decision.

1. **State lives on the initiative.** `waveobj.Effort` gains `Autonomy *EffortAutonomy` (vault JSON through
   `effortstore`, so no SQL migration). Its `State` is kept apart from `Effort.Status` (spec 21):
   `kickoff | auto | paused | checkin | usage | stopped | review | done`. Why: one record every surface and the
   gate read; `Effort.Status` "paused" already means something else.
2. **Arc's gate allows starts only in `auto`.** A run start (`CreateRunCommand` whose `OriginBlockId` is the
   conductor's, or one of its workers') and a worker start (`AgentsStartCommand` from the conductor or its
   workers) are refused in every other state, with the state in the error. The same gate forces
   `Autonomous=true`, refuses quick (and pipeline) runs (spec 11), fills `EffortOID` from the conductor when
   missing, and on the branch landing sets `Worktree` to the initiative's worktree. Why: Pause, the check-in,
   usage limits, the kickoff and the finished states all mean "nothing new starts"; code enforces it, not prose.
3. **Arc raises the check-in, not the conductor.** The baseline is the initiative's total chunk count at Hand
   off (Hand off is refused with zero chunks: the conductor adds its chunk plan during the kickoff). When an
   `addChunk` makes the total reach `2 × baseline`, the state becomes `checkin`. Keep going sets the baseline to
   the current total; Stop sets `stopped`, and the conductor is told to write its final report. Why: the
   doubling rule is deterministic, so code owns it (spec 9's "checks in past 24 chunks" is `2 × baseline`).
4. **The conductor is an ordinary agent tab wavesrv starts**, in the initiative's project, tagged with tab
   meta `session:conductor = "effort:<oid>"` and `session:effort`, recorded as `Autonomy.Conductor =
   "tab:<id>"`. Harness: the launcher preference the cockpit sends (default claude); it launches with
   skip-permissions like run workers, since nobody is there to answer a prompt. Its launch prompt points it at
   the new `arc:conductor` skill (Task 12). Why: a binding that exists before any run (spec 6).
5. **Wakes, restart and idle.** Lines owed to the conductor queue on `Autonomy.Pending` (persisted, so an Arc
   restart loses none), are typed when it is at its prompt, and joined while it is busy. A stopped conductor
   with a line owed is resumed in its own session through memory admission; a refused admission retries each
   minute. An idle conductor with nothing owed and no running worker is stopped after the workers' idle
   threshold ("never holds a process just to wait"). A conductor that exits mid-turn, or is found not running
   at Arc start while not idle, is owed `initiative: restarted`. A worker notice held for a stopped conductor
   is an owed event too. The boot tab sweep keeps a conductor's tab (and its workers' tabs) while its
   initiative is in the mode and not `done`, so an Arc restart cannot delete the session it must resume.
6. **Lines Arc types** all begin `initiative:` so the skill can name them: `run <id8> landed`,
   `run <id8> held: <reason>`, `run <id8> cancelled`, `chunk unblocked: <label>`, `check-in: keep going`,
   `check-in: stop`, `resumed`, `usage limit reset`, `restarted`. Each names the chunk when the run has one.
7. **Compaction.** Before a `run … landed|held` line is typed and the conductor's context is ≥ 60%, Arc types
   the compaction first (the lead hand-off's delivery: `/compact`, or the stream message), and the line after
   it; at ≥ 85% it compacts at any prompt. Context comes from the status line's `ContextPct`. Why: spec 4 says
   chunk boundary; the backstop keeps a conductor alive when auto-compact is off.
8. **Usage limits** are read from the claude status line's `rate_limits` on any claude session's status
   (`FiveHourPct` or `WeekPct` ≥ 100): every `auto` initiative with a claude conductor goes to `usage` until
   the `resets_at` of the window(s) at 100 only (a five-hour hit waits for the five-hour reset, never the
   weekly one), then back to `auto` with `initiative: usage limit reset`. "Spent so far" is
   the existing usage attribution (`UsageSession.Effort`) summed for the initiative.
9. **The initiative branch** is `wave/init-<oid8>` in a linked worktree `<arc-wt root>/init-<oid8>`, created at
   Hand off from the project's main head. The conductor merges main in before each chunk's run (skill text).
   The storage report classifies a live initiative's tree and branch as kept, never as clearable leftovers;
   `orchestrate` exports its worktree root so the tree is created under it.
10. **Final Merge** lands `wave/init-<oid8>` into main with the run land's holds (checkout claim, dirty and
   in-progress checks, untracked copies, Check and Verify re-run, `--no-ff` merge, refusal reasons). Its Check
   and Verify are those of the newest run that landed on the branch; with none, Merge is refused. A hold is kept
   on `Autonomy.Merge` and shown on the card; Retry merges again. On landed: tree and branch removed, state
   `done`, `Effort.Status` `done`.
11. **Files.** The kickoff record and the final report are Arc-written files in the vault beside the effort:
   `efforts/<oid>-kickoff.md` (from the Hand off payload) and `efforts/<oid>-report.md` (copied by
   `wsh effort finish <effort> --report <file> --summary "<line>"`). Their absolute paths are on
   `Autonomy.Kickoff` / `Autonomy.Report`, so every worker and run tree reads one copy.
12. **The kickoff in brainstorm.json** carries a `kickoff` object (shape below); the pane reads it to show the
   kickoff approve bar, "Conductor's pick" and to skip the builder check. Hand off sends the record to
   `EffortAutoCommand`, which validates it server-side. A brainstorm or design worker the conductor starts
   names the kickoff file in its brainstorm.json as top-level `"kickofffile": "<absolute path>"`, and the
   brainstorm judge's prompt tells the judge to read it and weigh the approaches against it (spec 7: the judge
   reads the kickoff).
13. **Cards.** Four new attention kinds (below). Follow-ups are chunks with status `deferred`; "synced with
   main" is the time of the newest merge of main into the branch; the done card's detail is the finish
   summary. A parked chunk is a blocked chunk (spec 17); on an autonomous initiative its Waiting row reads
   "parked by the conductor".
14. **New initiative, Autonomous** creates the initiative and starts the conductor in one call; if the
   conductor cannot start, the autonomy record is removed (an ordinary initiative remains) and the form shows
   the error. "Run autonomously" on a Hub row does the same for an existing initiative.
15. **Launch inputs.** New initiative and Run autonomously send the cockpit's current workspace as
   `WorkspaceId` and `briefLaunchCommand().runtime` (`initiativeworkaction.ts`) as `Runtime`; Task 2 records
   `Autonomy.Conductor = "tab:<id>"` from the tab `conductor.Start` returns (Task 3's Start writes the tab meta).
16. **The tile's binding.** The Cockpit has no efforts list: Task 10 adds a conductor store (tab id → the
   initiative's summary) loaded with `EffortListCommand` and refreshed on effort updates. In dev, the cockpit
   fixture file may carry an `efforts` array of `EffortSummary` records whose `Autonomy.Conductor` names a
   fixture agent's tab; `devmock.ts` feeds it to that store in place of the live list.
17. **Scenarios.** Five scenario modules, registered once by Task 1, each owned by one UI task. They seed
   state through the surface's existing fixture mechanisms (briefing fixtures, cockpit fixtures, fixture
   brainstorm.json files) and hold or intercept the writing RPC: no scenario starts a real conductor.

## Interfaces (Task 1 lands these; every other task relies on them)

```go
// pkg/waveobj
const (EffortAuto_Kickoff = "kickoff"; EffortAuto_Auto = "auto"; EffortAuto_Paused = "paused";
       EffortAuto_CheckIn = "checkin"; EffortAuto_Usage = "usage"; EffortAuto_Stopped = "stopped";
       EffortAuto_Review = "review"; EffortAuto_Done = "done")
type EffortAutonomy struct {
    State        string   `json:"state"`
    PausedFrom   string   `json:"pausedfrom,omitempty"` // the state Resume returns to
    PausedTs     int64    `json:"pausedts,omitempty"`
    Conductor    string   `json:"conductor,omitempty"`  // "tab:<id>"
    Harness      string   `json:"harness,omitempty"`
    Goal         string   `json:"goal,omitempty"`
    Landing      string   `json:"landing,omitempty"`    // "branch" | "main"
    Branch       string   `json:"branch,omitempty"`
    Worktree     string   `json:"worktree,omitempty"`
    Kickoff      string   `json:"kickoff,omitempty"`    // absolute path
    Report       string   `json:"report,omitempty"`     // absolute path
    Summary      string   `json:"summary,omitempty"`
    HandoffTs    int64    `json:"handoffts,omitempty"`
    Baseline     int      `json:"baseline,omitempty"`
    CheckInTs    int64    `json:"checkints,omitempty"`
    UsageResetTs int64    `json:"usageresetts,omitempty"`
    Pending      []string `json:"pending,omitempty"`
    Merge        *RunLand `json:"merge,omitempty"`
    Acked        bool     `json:"acked,omitempty"`
    StartedTs    int64    `json:"startedts,omitempty"`
}
// Effort gains: Autonomy *EffortAutonomy `json:"autonomy,omitempty"`
// tab meta: MetaKey_SessionConductor = "session:conductor" ("effort:<oid>")

// pkg/wshrpc (EffortCommands)
EffortAutoCommand(ctx, CommandEffortAutoData) (*CommandEffortMutateRtnData, error)
EffortMergeCommand(ctx, CommandEffortMergeData) (*waveobj.RunLand, error)
type CommandEffortAutoData struct {
    EffortOID string `json:"effortoid"`
    Action    string `json:"action"` // start | handoff | pause | resume | keepgoing | stop | finish | ack
    WorkspaceId string `json:"workspaceid,omitempty"` // start
    Runtime     string `json:"runtime,omitempty"`     // start
    Landing  string `json:"landing,omitempty"`  // handoff
    Done     string `json:"done,omitempty"`     // handoff
    NotDoing string `json:"notdoing,omitempty"` // handoff
    FailedIf string `json:"failedif,omitempty"` // handoff
    Report  string `json:"report,omitempty"`  // finish: the conductor's report file
    Summary string `json:"summary,omitempty"` // finish
    SourceBlock string `json:"sourceblock,omitempty"` // wsh callers
}
type CommandEffortMergeData struct { EffortOID string `json:"effortoid"` }
// CommandEffortCreateData gains Autonomous bool, Goal, WorkspaceId, Runtime string
// EffortSummary gains Autonomy *waveobj.EffortAutonomy (Pending left out)

// pkg/conductor
func Start(ctx context.Context, effortOID, workspaceId, runtime, prompt string) (tabId string, err error)
var Post func(ctx context.Context, effortOID, line string) // a var: tests in other packages replace it
func NoteStatus(ctx context.Context, data *baseds.AgentStatusData) // wired into publishEvent
func EffortOf(ctx context.Context, blockORef string) (effortOID string, ok bool) // conductor or its worker
func StartLoops(ctx context.Context) // wired into main-server; calls registerEvents() once (events.go), then
                                     // ticks sessionTick (session.go) and usageTick (usage.go) each minute
```

Attention kinds (`pkg/jarvis`): `initiative-checkin`, `initiative-review`, `initiative-held`,
`initiative-done`, each with `EffortOID`; `Text` is the part after the title's dash, `Why` the detail line,
`Reason` the right-hand meta, `WaitingSince` the age.

brainstorm.json kickoff record:

```json
"kickoff": { "effort": "<oid>", "done": "…", "notdoing": "…", "failedif": "…", "landing": "branch" | "main" | null }
```

Scenario modules (Task 1 creates each exporting an empty array and spreads it into `scripts/cdp/scenarios.mjs`):
`scenarios-auto-new.mjs` → `AUTO_NEW_SCENARIOS` (scenario `auto-new`), `scenarios-auto-hub.mjs` →
`AUTO_HUB_SCENARIOS` (`auto-hub`), `scenarios-auto-plan.mjs` → `AUTO_PLAN_SCENARIOS` (`auto-plan`),
`scenarios-auto-tile.mjs` → `AUTO_TILE_SCENARIOS` (`auto-tile`), `scenarios-auto-kickoff.mjs` →
`AUTO_KICKOFF_SCENARIOS` (`auto-kickoff`).

### Task 1: Autonomy interface
**Depends on:** none
**Files:** `pkg/waveobj/wtype.go`, `pkg/waveobj/wtypemeta.go`, `pkg/waveobj/metaconsts.go`, `pkg/wshrpc/wshrpctypes_effort.go`, `pkg/jarvisstate/jarvisstate.go`, `pkg/jarvisstate/jarvisstate_effort_test.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortmerge.go`, `pkg/wshrpc/wshserver/wshserver.go`, `cmd/server/main-server.go`, `pkg/conductor/conductor.go`, `pkg/conductor/session.go`, `pkg/conductor/usage.go`, `pkg/conductor/events.go`, `pkg/conductor/conductor_test.go`, `pkg/wshrpc/wshclient/wshclient.go`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`, `scripts/cdp/scenarios.mjs`, `scripts/cdp/scenarios-auto-new.mjs`, `scripts/cdp/scenarios-auto-hub.mjs`, `scripts/cdp/scenarios-auto-plan.mjs`, `scripts/cdp/scenarios-auto-tile.mjs`, `scripts/cdp/scenarios-auto-kickoff.mjs`

Land the shapes in "Interfaces" exactly, then `task generate`. `EffortAutoCommand` and `EffortMergeCommand`
exist with handlers that return a "not built yet" error (Tasks 2 and 5 own those files next). `pkg/conductor`
holds the API: `EffortOf` is real (tab meta `session:conductor`, or the parent chain of a worker tab, reaches an
initiative); `Start` returns an error, `Post` is a var holding a no-op, `NoteStatus` calls `noteSession`
(stub in `session.go`) and `noteUsage` (stub in `usage.go`), `StartLoops` calls `registerEvents` (stub in
`events.go`) once and ticks `sessionTick` (session.go) and `usageTick` (usage.go). `publishEvent` calls `conductor.NoteStatus` for agent status; main-server calls
`StartLoops`. `EffortSummaryOf` copies `Autonomy` without `Pending`. The five scenario modules export empty
arrays and are spread into the registry.

Acceptance:
- an effort with an `Autonomy` record round-trips through `effortstore` and `EffortSummaryOf` carries it
  without `Pending`
- `EffortOf` resolves the conductor's block, a worker started under it, and nothing for an unrelated block
- `task generate` leaves the generated files matching the Go types; `check:ts` and `go vet` are clean

### Task 2: Autonomy state machine, gates and `wsh effort finish`
**Depends on:** Task 1
**Files:** `pkg/effortauto/effortauto.go`, `pkg/effortauto/effortauto_test.go`, `pkg/effortauto/branch.go`, `pkg/effortauto/branch_test.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_effort.go`, `pkg/wshrpc/wshserver/wshserver_effort_test.go`, `pkg/wshrpc/wshserver/wshserver_agentstart.go`, `pkg/wshrpc/wshserver/wshserver_agentstart_test.go`, `pkg/wshrpc/wshserver/wshserver_runs.go`, `pkg/wshrpc/wshserver/wshserver_runs_autonomy_test.go`, `pkg/effortstore/effortstore.go`, `pkg/effortstore/effortstore_test.go`, `cmd/wsh/cmd/wshcmd-effort.go`, `cmd/wsh/cmd/wshcmd-effort_test.go`, `pkg/storagereport/scan.go`, `pkg/storagereport/scan_test.go`, `pkg/storagereport/classify.go`, `pkg/storagereport/classify_test.go`, `pkg/orchestrate/worktreeroot.go`, `pkg/orchestrate/worktreeroot_test.go`

A pure `pkg/effortauto` decides each action's transition from the current record (which states allow it,
the next state, the line owed to the conductor) and the gate (decisions 2 and 3); the server applies it under
`effortstore.Update` and calls `conductor.Start` / `conductor.Post` through a seam its tests replace.
- `EffortCreateCommand` with `Autonomous`: creates the effort with `Autonomy{State: kickoff, Goal, Harness}` and
  starts the conductor; a failed start removes the record and returns the error (decision 14). `start` does the
  same for an existing initiative not already in the mode.
- `handoff`: from `kickoff` only; validates `landing ∈ {branch, main}` and non-empty `done`; refuses zero
  chunks; writes `efforts/<oid>-kickoff.md` (sections Done when, Not doing, Failed if, Lands on); on `branch`
  creates `wave/init-<oid8>` and its worktree (decision 9); sets `Baseline`, `HandoffTs`, state `auto`.
- `pause` (from kickoff, auto, usage; records `PausedFrom`), `resume` (back to `PausedFrom`; owes `resumed`),
  `keepgoing` (from checkin; new baseline; owes `check-in: keep going`), `stop` (from checkin; state stopped;
  owes `check-in: stop`), `finish` (from auto or stopped; copies the report to `efforts/<oid>-report.md`,
  stores `Summary`; state `review` on branch, `done` on main with `Effort.Status` done), `ack` (done card read).
- `EffortMutateCommand`: an `addChunk` reaching `2 × Baseline` on an `auto` initiative sets `checkin` with
  `CheckInTs`; a chunk leaving `blocked` owes `chunk unblocked: <label>`.
- The gate in `AgentsStartCommand` and `createRun` (decision 2).
- `wsh effort finish <effort> --report <file> --summary "<line>"` calls `finish` with its source block.
- The storage report classifies a live initiative's tree and branch as kept (scan and classify); export the
  worktree root from `worktreeroot.go` for the tree's path. `SweepWorktreeRoot` already skips `init-*`.
- Record `Autonomy.Conductor` from the tab id `conductor.Start` returns (decision 15).

Acceptance:
- every action is refused from a state that does not allow it, with the state named; allowed ones reach the
  states above (table-driven over the pure transitions)
- a conductor's run start is refused in each non-`auto` state; in `auto` a quick run is refused, `Autonomous`
  is forced on, `EffortOID` is filled, and on the branch landing `Worktree` is the initiative's tree
- the 12th chunk added to an initiative with baseline 6 sets `checkin`; keep going then allows starts again
  and the 24th sets `checkin` again
- hand off on the branch landing creates `wave/init-<oid8>` checked out in `<arc-wt root>/init-<oid8>` and
  writes the kickoff file whose path is on the record; a hand off with zero chunks or a bad landing is refused
- an autonomous create and a `start` leave `Autonomy.Conductor = "tab:<id>"` of the started tab
- the storage report shows a live initiative's tree and branch as kept, and a done one's as clearable
- `wsh effort finish` stores the report file and summary and moves the state per landing; `finish` from any
  block but the initiative's conductor is refused

### Task 3: Conductor session: start, wakes, restart, idle stop and compaction
**Depends on:** Task 1
**Files:** `pkg/conductor/conductor.go`, `pkg/conductor/conductor_test.go`, `pkg/conductor/session.go`, `pkg/conductor/session_test.go`, `pkg/conductor/deliver.go`, `pkg/conductor/deliver_test.go`, `pkg/agentworker/start.go`, `pkg/agentworker/start_test.go`, `pkg/agentworker/resume.go`, `pkg/agentworker/resume_test.go`, `pkg/agentworker/lifecycle.go`, `pkg/agentworker/lifecycle_test.go`, `pkg/wshrpc/wshserver/wshserver_tabsweep.go`, `pkg/wshrpc/wshserver/wshserver_tabsweep_test.go`, `docs/reference/architecture.md`

Make `Start`, `Post` (assigning the var), `noteSession` and `sessionTick` real (decisions 4, 5, 7). `Start`
writes the tab meta `session:conductor` and `session:effort`. The boot tab sweep (`keepsItself`) keeps a
`session:conductor` tab, and its workers' tabs, while that initiative is in the mode and not `done`. `Start` opens the conductor's
tab (decision 4) through memory admission, sharing `agentworker`'s launch and admission path: an un-parented
session start and a `ResumeSession(ctx, tabId, prompt)` that `ResumeWorker` then wraps; `ResumeWorker` and
`agentworker.Start` keep their signatures. The launch prompt names the initiative (oid, title, goal), says
whether this is a fresh kickoff or a kickoff for what is left, and tells it to load `arc:conductor`. `Post`
appends to `Autonomy.Pending` and delivers: typed at the prompt with the queue joined, held while it works,
resumed (with the queue as the prompt) when its process is stopped. `noteSession` flushes on idle, reads
`ContextPct` for compaction, and marks a mid-turn exit; `sessionTick` retries refused restarts, restarts
conductors owed lines after an Arc start, and stops idle ones. A worker notice held for a stopped conductor
restarts it. Add `pkg/conductor` to the architecture map.

Acceptance:
- a line posted while the conductor works is typed once it is idle, joined with any later line, and removed
  from `Pending` only after delivery; `Pending` survives a reload of the record
- a line posted to a stopped conductor resumes its own session with the lines as the prompt, after memory
  admission; a refused admission leaves the lines owed and is retried on the next tick
- a conductor idle past the workers' threshold with nothing owed and no running worker is stopped; one with a
  running worker is not
- at ≥ 60% context a `run … landed` line is preceded by the compaction; under 60% it is not; at ≥ 85% the
  compaction is typed at the next prompt
- a conductor that exits mid-turn is owed `initiative: restarted`
- the boot sweep keeps the conductor tab of an `auto` (or paused, check-in, review) initiative and drops a
  `done` initiative's, as it drops any agent tab with no unfinished run

### Task 4: Conductor events: run outcomes and usage limits
**Depends on:** Task 1
**Files:** `pkg/conductor/events.go`, `pkg/conductor/events_test.go`, `pkg/conductor/usage.go`, `pkg/conductor/usage_test.go`, `pkg/wps/wps.go`, `pkg/wps/wps_test.go`

Add an in-process listener to `wps.Broker` (called after `Publish` delivers, never blocking it), registered
by `registerEvents` in `events.go`, and use it for `run:event`: a `landed`, `land-held`, `run-cancelled` or `dag-cancelled` event of a run whose `EffortRef` is an
autonomous initiative posts the matching line (decision 6), with the chunk and, for a hold, the reason.
`noteUsage` and `usageTick` implement decision 8: the limit moves `auto` initiatives with a claude conductor to
`usage` with `UsageResetTs`; the tick returns them to `auto` after the reset and posts `usage limit reset`.
Tests replace `conductor.Post` (the var) to see the lines.

Acceptance:
- a landed and a held run attributed to an autonomous initiative each post one line naming the run and chunk;
  a run of an ordinary initiative posts nothing
- a status with `FiveHourPct` 100 and `WeekPct` 40 moves an `auto` initiative to `usage` with the five-hour
  reset (not the weekly one); `paused` and
  `checkin` ones are left alone; the tick after the reset returns it to `auto` and posts the reset line
- a listener that panics or blocks does not stop `Publish` from delivering to subscribers

### Task 5: Final Merge through the land
**Depends on:** Task 1
**Files:** `pkg/orchestrate/land.go`, `pkg/orchestrate/landinitiative.go`, `pkg/orchestrate/landinitiative_test.go`, `pkg/wshrpc/wshserver/wshserver_effortmerge.go`, `pkg/wshrpc/wshserver/wshserver_effortmerge_test.go`

`EffortMergeCommand` lands the initiative branch per decision 10, from `review` only (and from a held merge,
which is Retry). Factor what `landRun` does to a branch (holds, Check and Verify re-run, merge, refusal
reasons) so the run land and the initiative land share it; the run land's behaviour and tests stay as they
are. The result is saved on `Autonomy.Merge`.

Acceptance:
- a clean branch with a passing Verify lands with a `--no-ff` merge into main; tree and branch are gone, state
  `done`, `Effort.Status` done
- a failing Verify holds with the failure as the reason, main and the branch untouched, state still `review`
- a dirty checkout or a merge in progress holds with the run land's reasons; a Merge outside `review` or
  with no run landed on the branch is refused
- the existing land tests pass unchanged

### Task 6: Initiative attention cards
**Depends on:** Task 1 (reads the Autonomy record it adds to the effort)
**Files:** `pkg/jarvis/attention.go`, `pkg/jarvis/attention_test.go`, `pkg/jarvis/attentioninitiative.go`, `pkg/jarvis/attentioninitiative_test.go`

`BuildAttention` gains the four kinds from the initiatives' `Autonomy` (gathered with the efforts, plus the
git facts the review card needs). Order: these gates go with the holds, ahead of asks. Fields per the
Interfaces note:
- check-in (state `checkin`): Text "grew from <baseline> to <total> chunks. Keep going?", Why "<landed>
  landed · <live> live · <added> taken in since kickoff · newest: <newest added label>", Reason "nothing new
  starts", since `CheckInTs`
- review (state `review`, merge not held): Text "done line met. Review the branch and merge.", Why
  "<branch> · <n> chunks landed · +<add> −<del> in <files> files · <deferred> went to follow-ups", Reason
  "synced with main <age>"
- held (state `review`, `Merge.State` held): Text "merge held: <short reason>", Why the full reason, Reason
  "branch kept as it was"
- done (state `done`, landing main, not acked): Text "done on main, <n> chunks", Why the summary, Reason
  "landed on main"

Acceptance:
- each state yields exactly its card with the counts above computed from the record, and an acked or
  ordinary initiative yields none (table-driven)
- the new kinds sort among the gates, ahead of asks

### Task 7: New initiative window
**Depends on:** Task 1
**Files:** `frontend/app/view/jarvis/effortcreateform.tsx`, `frontend/app/view/jarvis/effortcreateform.test.ts`, `frontend/app/view/jarvis/newinitiative.ts`, `frontend/app/view/jarvis/newinitiative.test.ts`, `scripts/cdp/scenarios-auto-new.mjs`

The New initiative window takes the New run window's frame (boards NewInitiative and NewInitiative-AskMe):
header with close; left settings Project, Approvals (Ask me / Autonomous, with its note), Ticket, Parent
initiative; right the title plus the chunk list (Ask me) or "what the initiative should achieve" (Autonomous);
footer with the one-line summary ("Initiative in <project>" / "… · autonomous"), Cancel (esc) and Create
initiative / Start kickoff (Ctrl ⏎). Ask me keeps today's create exactly; Autonomous sends one
`EffortCreateCommand` with `Autonomous`, `Goal`, `WorkspaceId` and the launcher's runtime, and shows a failure
in place. The Approvals switch swaps the right side with the inline reveal (moment 6); a failed start nudges
(moment 13). The form decisions live in `newinitiative.ts`.

Acceptance:
- Ask me creates with ticked lines done, as today; Autonomous refuses an empty goal and sends the fields above
- scenario `auto-new`: one step shows the Ask me frame with the chunk list and "Create initiative"; one
  switches to Autonomous and shows the goal field, its note and "Start kickoff"; one presses Start kickoff
  with the RPC held and checks the payload, then a failed reply shows the error in the footer

### Task 8: Hub rows and Waiting cards
**Depends on:** Task 1
**Files:** `frontend/app/view/jarvis/autonomymodel.ts`, `frontend/app/view/jarvis/autonomymodel.test.ts`, `frontend/app/view/jarvis/briefrowviews.tsx`, `frontend/app/view/jarvis/briefrows.ts`, `frontend/app/view/jarvis/briefrows.test.ts`, `frontend/app/view/jarvis/briefingmodel.ts`, `frontend/app/view/jarvis/briefingmodel.test.ts`, `frontend/app/view/jarvis/briefqueueactions.ts`, `frontend/app/view/jarvis/briefqueueactions.test.ts`, `frontend/app/view/jarvis/briefwaiting.tsx`, `frontend/app/view/jarvis/briefinitiatives.tsx`, `frontend/app/view/jarvis/briefingfixtures.ts`, `frontend/app/cockpit/palette-items.ts`, `scripts/cdp/scenarios-auto-hub.mjs`

Board Main. `autonomymodel.ts` (pure) maps an `EffortSummary.Autonomy` to the row's state word and tone (auto,
paused, check-in, review, kickoff, done), the line under the title (the conductor's latest move from
`LastNote` with its age; "paused by you <time>" with what is finishing), and each card's buttons. Waiting
rows render the four kinds: check-in Keep going / Stop, review Report / Merge (Merge primary), held Open /
Retry, done Report / Ack, calling `EffortAutoCommand` / `EffortMergeCommand`; Report opens the report file. A
blocked chunk of an autonomous initiative reads "parked by the conductor". A row not in the mode offers "Run
autonomously" (action `start`). Add the kinds' palette labels and a briefing fixture holding these states.
State changes: a card arriving or leaving uses item entrance/exit (moments 1 and 2); the row's state word
changing uses the value-changed flash (moment 14); check-in uses the attention pulse (moment 3).

Acceptance:
- the model's state word, tone, line and buttons per state (table-driven); each act calls the right RPC
- scenario `auto-hub`: a step shows the Waiting list with check-in, review, held, blocked (parked) and done
  cards and their buttons; a step shows an auto row with the conductor's latest move, a paused row, and an
  ordinary row's Run autonomously; a step presses Keep going with the RPC held and checks the payload

### Task 9: Opened plan band and chunk rows
**Depends on:** Task 8
**Files:** `frontend/app/view/jarvis/autonomyband.tsx`, `frontend/app/view/jarvis/autonomymodel.ts`, `frontend/app/view/jarvis/autonomymodel.test.ts`, `frontend/app/view/jarvis/briefinitiatives.tsx`, `frontend/app/view/jarvis/inlinetracker.ts`, `frontend/app/view/jarvis/inlinetracker.test.ts`, `frontend/app/view/jarvis/inlinetrackerview.tsx`, `frontend/app/view/jarvis/briefingfixtures.ts`, `scripts/cdp/scenarios-auto-plan.mjs`

Boards InitE3-Both and InitE3-States. An opened autonomous initiative's plan is topped by a band: what the
conductor is doing now with its age, Go to it (the conductor's tab), the one control the state needs (Pause;
Resume; What it added, Stop, Keep going; Report, Merge), "lands on the initiative branch | main", "checks in
past <2 × baseline> chunks", and spent so far (decision 8). Each chunk row names who works it: its run and
stage ("run 8e1f · building"), "fork", "kickoff", or "added <time>" for chunks added after hand-off; a parked
chunk offers Unblock in place. While the state is not `paused`, chunk status menus are read-only; pausing
brings them back. What it added opens the plan with the added chunks marked. State changes: the band's
control swapping uses the step swap (moment 10); a chunk's worker line changing uses the value-changed flash
(moment 14).

Acceptance:
- the band's text and control per state, and each chunk's worker label, from the model (table-driven)
- scenario `auto-plan`: a step opens an autonomous initiative and shows the band with Pause and the chunk
  rows' worker labels, the parked chunk's Unblock and read-only status; steps show the band paused (Resume),
  at a check-in (What it added / Stop / Keep going) and in review (Report / Merge); a step presses Pause with
  the RPC held and checks the payload

### Task 10: Conductor Cockpit tile
**Depends on:** Task 1
**Files:** `frontend/app/view/agents/cockpitthumbnail.tsx`, `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/agents/cockpitsessionstore.ts`, `frontend/app/view/agents/conductortile.ts`, `frontend/app/view/agents/conductortile.test.ts`, `frontend/app/view/agents/conductorstore.ts`, `frontend/app/view/agents/devmock.ts`, `scripts/gen-cockpit-fixtures.mjs`, `scripts/cockpit-fixtures/scenarios.mjs`, `scripts/cockpit-fixtures/validate.mjs`, `scripts/cockpit-fixtures/scenarios.test.mjs`, `scripts/cdp/scenarios-auto-tile.mjs`

Board CockpitTile. A session bound to an initiative (through the conductor store, decision 16) is a
conductor before it has any run. Add a cockpit fixture scenario `conductors` with a working, a paused and a
check-in conductor and their `efforts`. Its tile shows the initiative's title and project, its state word
(Working, Paused with its age, Asks you at a check-in), Pause or Resume in the header, at a paused tile
"Paused by you at <time>" with what finishes, at a check-in the card "The plan grew from <a> to <b> chunks.
Keep going?" with What it added / Stop / Keep going, and the footer naming the active chunk and its runs. The
decisions live in `conductortile.ts`. State changes: Pause ↔ Resume uses the step swap (moment 10); the
check-in card enters with the inline reveal (moment 6) and carries the asking breath (moment 18).

Acceptance:
- a session with `session:conductor` and no runs is a conductor; the tile model's state word, control and
  card per autonomy state (table-driven); the fixture validator accepts the `efforts` array
- scenario `auto-tile`: steps show a working tile with Pause, a paused tile with Resume, and a check-in tile
  with its card, from the `conductors` cockpit fixture; a step presses Pause with the RPC held and checks the payload

### Task 11: Kickoff in the brainstorm pane
**Depends on:** Task 1
**Files:** `frontend/app/view/agents/brainstormmodel.ts`, `frontend/app/view/agents/brainstormmodel.test.ts`, `frontend/app/view/agents/brainstormcheck.tsx`, `frontend/app/view/agents/renderedbscheck.tsx`, `frontend/app/view/agents/brainstormpane.tsx`, `frontend/app/view/agents/brainstormsend.ts`, `frontend/app/view/agents/brainstormsend.test.ts`, `scripts/cdp/scenarios-auto-kickoff.mjs`

Boards KickoffLanding and KickoffHandoff. `parseBrainstorm` reads the optional `kickoff` record. On a kickoff
file the option the agent picks reads "Conductor's pick"; the builder check is skipped (no Check offered,
`done` goes straight to the approve bar); the approve bar reads "Approve and hand off to the conductor", names
the project, "conductor" and the landing, lists Done when / Not doing / Failed if / Lands on from the record,
and its primary button Hand off sends `EffortAutoCommand{action: handoff, …}` instead of opening the New run
window; Keep talking is unchanged. A kickoff whose `landing` is null keeps Hand off disabled with the reason.
Non-kickoff sessions are unchanged. State changes: the bar's arrival uses the inline reveal (moment 6); a
refused Hand off nudges (moment 13).

Acceptance:
- a file with and without `kickoff` parses; a kickoff file reports no check and an approve blocker only while
  `landing` is null
- Hand off sends the record's fields; a non-kickoff Approve still opens the New run window
- scenario `auto-kickoff`: a step shows the last question with "Conductor's pick" on the branch option; a step
  shows the done kickoff's approve bar with the four lines and Hand off; a step presses Hand off with the RPC
  held and checks the payload

### Task 12: Conductor rules and the kickoff record in the skills
**Depends on:** none
**Files:** `skills/conductor/SKILL.md`, `skills/skills.go`, `skills/brainstorm/SKILL.md`, `skills/initiatives/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/conductor/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/brainstorm/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/initiatives/SKILL.md`

A new `arc:conductor` skill (embedded through `skills.go`) is the mode's rules text, written from the spec's
Approach and decisions 2, 5, 7-18, 23: the kickoff as a short brainstorm in the pane that settles the done
line, non-goals and failure criteria, adds the chunk plan, and ends on the landing question with the
conductor's pick and why, writing the kickoff record (header shape); the workflow menu and sizing (no Quick
runs; every code chunk through an orchestrator run with `--autonomous --effort --chunk`; a single change as
a one-task plan file started with `wsh runs start --plan <file>`, which takes the fast track (a plan of 4 tasks
or fewer does); the fork for
cross-cutting chunks, a run whose lead designs on pi); writing each run's brief from the kickoff file;
merging main into the initiative branch before each chunk's run and resolving conflicts; answering workers
from the kickoff and what landed, parking a chunk (blocked with a note) that needs a person or would overturn
the kickoff; one retry with a changed plan, then park; logging every call as a chunk note; taking in new
problems and moving the done line with a note why; running independent chunks side by side; the `initiative:`
lines (decision 6) and what each asks of it; a refused start means paused or waiting, so it stops and waits;
finishing with `wsh effort finish --report --summary`. Workers it starts are told to ask in their terminal,
never through AskUserQuestion, and a brainstorm or design worker's brief names the kickoff file to put in its
brainstorm.json as `kickofffile`. The brainstorm skill documents the `kickoff` record, the `kickofffile` field
and that a kickoff skips the builder check; the initiatives skill mentions the mode in one line. Run `task
sync:claudemod` and commit the tracked copies under `cmd/wsh/cmd/claude-mod/skills/`.

Acceptance:
- `arc:conductor` is embedded and listed with the other Arc skills; the commands and line prefixes it names
  match decisions 6 and 11; the claude-mod copies match their sources

### Task 13: The brainstorm judge reads the kickoff
**Depends on:** none
**Files:** `pkg/brainstormcheck/judge.go`, `pkg/brainstormcheck/judge_test.go`

`ReadJudgeInput` reads the optional top-level `kickofffile` of a brainstorm.json (decision 12), and
`JudgePrompt` then tells the judge to read that file and weigh the approaches against its done line,
non-goals and failure criteria. A file without it yields the prompt it does today.

Acceptance:
- a brainstorm.json with `kickofffile` puts that path in the judge's prompt; one without leaves the prompt as
  it is today
