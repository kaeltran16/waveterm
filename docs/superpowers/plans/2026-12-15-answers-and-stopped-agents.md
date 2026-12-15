# Hub's Answer reaches the question, and a stopped lead or worker says so

Two chunks of the 12-15 UX scan. Read the spec's decisions first (cited below as D1 to D16), then your findings by id in
`C:/Users/kael02/IdeaProjects/waveterm/.superpowers/ux-scan/w1/report.md`. The initiative fails if a fix breaks something
that works today or adds a step to something done often.

For every task:

- A scenario step named here must fail without your change and pass with it. Your report says both were seen.
- Stop only a process your scenario started, by its own PID or RPC. Never touch the installed Arc.
- UI follows `DESIGN.md` and `docs/reference/motion-system.md`; no new tokens, no shortcut hints inside buttons. A control
  that appears or leaves with a state uses `microFade`; a card uses `PaneReveal` (moment 6b).
- `runs` in this plan means orchestrator and quick runs a person or conductor starts, never an engine's task, reviewer or
  stage run.
- The desktop popup and the phone list are not this plan's: a run-stopped item reaches them as any kind they do not name
  does (the popup opens its run, the phone lists it without buttons), and nothing there changes. In Ctrl+P it falls in the Blocked group, as intended.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-15-answers-and-stopped-agents-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/waveobj ./pkg/jarvis ./pkg/orchestrate ./pkg/wshrpc/wshserver ./cmd/wsh/cmd`
**Check:** `task check:ts && go vet ./pkg/waveobj ./pkg/jarvis ./pkg/orchestrate ./pkg/wshrpc/... ./cmd/wsh/cmd`
**Final:** `node scripts/cdp/final-verify.mjs hub-runs hub-waiting workspace-run lead-tile agent-tree agent-header agent-workers dag-peek doc-review stopped-agents`

### Task 1: The wire fields
**Depends on:** none
**Files:** `pkg/waveobj/wtype.go`, `pkg/wshrpc/wshrpctypes_channels.go`, `frontend/types/gotypes.d.ts`

**What to build:** the fields below with their comments, and `task generate`. No producer and no reader yet.

**Interfaces:**

```go
// on waveobj.Run: LeadDown *RunLeadDown `json:"leaddown,omitempty"`
type RunLeadDown struct {
	Ts        int64  `json:"ts"`
	State     string `json:"state"` // exited | silent | notstarted
	Reason    string `json:"reason,omitempty"`
	Returning bool   `json:"returning,omitempty"` // the engine is bringing it back by itself
}
// on wshrpc.AttentionItem: LeadHas bool `json:"leadhas,omitempty"`, the run's lead is on it.
// New kind "run-stopped" (the constant is Task 4's): Action is "Relaunch lead", "Resume" or "Open"; PhaseIdx is the
// phase Resume addresses.
```

**Acceptance:**
- The generated types carry both fields, a run stored without them loads, and a run with neither writes neither.

### Task 2: The shared controls: who stopped, the way back, and opening a question
**Depends on:** Task 1 (uses the generated `leaddown` type)
**Files:** `frontend/app/view/agents/runstopped.ts`, `frontend/app/view/agents/runstopped.test.ts`, `frontend/app/view/agents/runwayback.tsx`, `frontend/app/view/agents/openask.ts`, `frontend/app/view/agents/openask.test.ts`, `frontend/app/view/agents/runactions.ts`, `frontend/app/view/agents/runlineage.ts`, `frontend/app/view/agents/runlineage.test.ts`, `frontend/app/view/agents/leadcardmodel.ts`, `frontend/app/view/agents/leadcardmodel.test.ts`, `frontend/app/cockpit/actions/run.ts`, `frontend/app/cockpit/actions/run.test.ts`, `frontend/app/cockpit/palette-data.ts`, `frontend/app/cockpit/palette-data.test.ts`

**What to build:** the frontend contract (D1, D6, D12, D13). The palette's Relaunch the lead reads the new field, so
`isLeadDown`, the events input of `buildRunThing`, the loading of every unfinished run's events in `loadAllRuns` (it
exists only for Relaunch) and their tests go. `RunWayBack` and `openAsk` are not mounted here: Tasks 5 to 7 draw them, and
the steps "Resume sends once and shows a refusal" (Task 5) and "answer from the card" (Task 6) show them.

**Interfaces:**

```ts
// runstopped.ts, pure
export interface StoppedAgent {
    who: "lead" | "worker";
    word: string; // D12's words, without "restarting"
    returning: boolean;
    since: number;
    wayBack: "relaunch-lead" | "resume" | null; // null while returning, or with no session to resume
    phaseIdx: number;
}
export function runStopped(run: Run | undefined): StoppedAgent | null;
// runlineage.ts: RunInfo gains `stopped?: StoppedAgent`
// runwayback.tsx: <RunWayBack channelId runId stopped liveCount cancel?: boolean />, cancel adds Cancel run
// runactions.ts: relaunchLead(channelId: string, runId: string): Promise<void>
// openask.ts: openAsk(model: AgentsViewModel, agent: AgentVM): void
```

**Acceptance:**
- `runStopped` is null for a done or cancelled run, a live one, an engine's child run and a run with a stage role; a lead
  with `leaddown` for a run that has it; a worker (or the lead, on an orchestrator run) for a blocked run with no dag and
  a failed phase. `wayBack` is "resume" only where `canResume` holds.
- `RunWayBack` is busy while its command runs, sends once per click, and shows a refusal's reason. Relaunch waits up to
  60 s, since the command spawns a process and the default RPC budget is 5 s. Cancel run goes through `confirmCancelRun`.
- `openAsk` opens the review dialog without leaving the surface for a review or approval ask, and goes to the agent for
  any other.
- The palette offers Relaunch the lead exactly when `wayBack` is "relaunch-lead".

### Task 3: The engine notices a stopped lead at once and keeps a stopped quick worker's tab
**Depends on:** Task 1 (writes the `Run.LeadDown` it adds)
**Files:** `pkg/orchestrate/wake.go`, `pkg/orchestrate/wake_test.go`, `pkg/orchestrate/outcome.go`, `pkg/orchestrate/outcome_test.go`, `pkg/orchestrate/interrupted.go`, `pkg/orchestrate/interrupted_test.go`, `pkg/orchestrate/leadclose.go`, `pkg/orchestrate/leadclose_test.go`, `pkg/orchestrate/leadresume_test.go`, `pkg/orchestrate/liveness_test.go`, `pkg/orchestrate/retry.go`, `pkg/orchestrate/retry_test.go`, `pkg/orchestrate/lifecycleevent_test.go`, `pkg/jarvis/runexec.go`, `pkg/jarvis/runexec_test.go`, `pkg/jarvis/run.go`, `pkg/jarvis/run_test.go`, `pkg/wshrpc/wshserver/wshserver_runs.go`, `pkg/wshrpc/wshserver/wshserver_runs_stopped_test.go`

**What to build:** D6 to D9 and D15's server half. A lead whose process exits with its run still going is down from that
moment, with the hand-over a failed wake does today.

Owner of the state: the waker decides and `Run.LeadDown` mirrors it. Every change publishes both orefs (the run's and its
channel's). Two traps: the exit hook fires before the block reads exited, so a relaunch started in it is refused as
"still running"; and a restart from the agent's page is an exit followed by a new process, which must not read as a dead
lead or start a second one. Judge the exit only once the block has settled, and drop it if a process is back.

**Acceptance:**
- An exited lead of an Ask me run with a dag sets `leaddown` {state exited, returning false} with no wake pending, adds
  the Lead wake failed row, and moves its held worker questions to the user. Closing the lead's tab does the same.
- An autonomous run's exited lead sets returning true and relaunches, within the 3 tries a run has. A failed relaunch, or
  none left, sets returning false. Closing an autonomous lead's tab leaves today's handling as it is.
- A lead that does not answer its wakes is `silent`; one whose spawn failed is `notstarted`. A silent lead whose process
  then exits becomes `exited`, with no second hand-over.
- `leaddown` clears on a relaunch, on a resume at boot, and when the lead reports working or at its prompt with its
  process running. A lead that is `silent` clears only when it works, or on Relaunch lead. Each clear writes the
  lead-launched or lead-revived row, so the DAG timeline stops offering Relaunch lead too.
- A status that arrives from a process that has gone clears nothing: whether the process runs decides, not which event
  came last.
- A run that becomes done or cancelled, by any route, drops its `leaddown` in the same write.
- A boot never leaves returning true for a lead nothing is relaunching, and a lead that fails to resume at boot is down.
- A lead that exits because its run is done, cancelled or replaced sets nothing.
- A quick run's worker that exits with the run unfinished keeps its tab, and Resume restarts it there. One resumed into a
  new tab, its own having been closed, keeps that one the same way. A run with a stage role keeps none.
- A cancelled quick run's tab closes at once, its process alive or gone. A done run's worker stays open at its prompt as
  today, and its tab closes when its process exits, or at completion if the process is already gone: never mid-turn.
- A killed task worker's failure kind is `worker-exit-unreported`, never `unknown`, with the same retry decision as today,
  and its run gets a task-failed event carrying it. A failure the classifier does recognise keeps its kind.

### Task 4: The attention list names the question and the stopped agent
**Depends on:** Task 1 (uses `LeadDown` and `LeadHas`)
**Files:** `pkg/jarvis/attention.go`, `pkg/jarvis/attention_test.go`, `pkg/jarvis/attention_dag_test.go`, `pkg/jarvis/resolve.go`, `pkg/jarvis/resolve_test.go`, `pkg/jarvis/resolve_db_test.go`, `pkg/jarvis/watcher.go`, `cmd/wsh/cmd/wshcmd-runs_test.go`, `pkg/wshrpc/wshserver/wshserver_channels_test.go`

**What to build:** D2 to D5, D10, D11 and the server's words for D15. The Gatekeeper's classifier task text keeps its
phase frame; only the row's source changes.

**Acceptance:**
- A Plan review ask reads "The plan review failed twice. Proceed as the lead proposes?" and a Plan approval ask "Approve
  this plan?", by the ask's header and the `.md` path on its first line, as `parseDocReview` decides it. A test fails when
  a title differs from `DOC_REVIEW_COPY` in `frontend/app/view/agents/docreview.ts`. Any other ask reads as it does now.
- The source of an ask from a run's own agent is the run's title, else its goal's headline; Why says its lead, or its
  worker on a quick run, is paused until you answer. A task worker's source stays its task.
- With a blocked dag and its lead's ask open, the run has one item, the ask. Once the ask is answered the blocked item is
  back. A task worker's open ask does not hide it.
- A merge conflict or failed Verify while the lead is not down sets LeadHas, says the lead was woken for it, and contains
  no `wsh jarvis dag merge` or `git add`. With the lead down, or on the item of a lead returning false, today's commands
  are there.
- `run-stopped:<runid>` is listed among the holds, before a blocked dag of the same run, for a lead down and not returning
  and for a run with no dag blocked on a failed phase. Text names who stopped in D12's words, Why says what is left
  standing (tasks done, or that its changes so far are still in the checkout), WaitingSince is when it stopped.
- None is raised for a returning lead, a done or cancelled run, an engine's child run, or a stage role.
- Action is "Resume" only when the run has a session its runtime can resume, else "Open".
- A failed task's text says "its process exited" for `worker-exit-unreported` and `unknown`.

### Task 5: Hub answers the question and offers the way back
**Depends on:** Task 2 (uses `openAsk`, `runStopped` and `RunWayBack`)
**Files:** `frontend/app/view/jarvis/briefingmodel.ts`, `frontend/app/view/jarvis/briefingmodel.test.ts`, `frontend/app/view/jarvis/briefqueueactions.ts`, `frontend/app/view/jarvis/briefqueueactions.test.ts`, `frontend/app/view/jarvis/briefrows.ts`, `frontend/app/view/jarvis/briefrows.test.ts`, `frontend/app/view/jarvis/briefrunrows.ts`, `frontend/app/view/jarvis/briefrunrows.test.ts`, `frontend/app/view/jarvis/briefruns.tsx`, `frontend/app/view/jarvis/briefsurface.tsx`, `frontend/app/view/jarvis/briefwaiting.tsx`, `frontend/app/view/jarvis/briefwaitingtray.ts`, `frontend/app/view/jarvis/briefwaitingtray.test.ts`, `frontend/app/view/jarvis/briefnav.test.ts`, `frontend/app/view/jarvis/briefbehindline.ts`, `frontend/app/view/jarvis/briefbehindline.test.ts`, `frontend/app/view/jarvis/briefingfixtures.ts`, `frontend/app/view/jarvis/petpeekmodel.ts`, `frontend/app/view/jarvis/petpeekmodel.test.ts`, `frontend/app/cockpit/palette-items.ts`, `scripts/cdp/scenarios-hub-runs.mjs`, `scripts/cdp/scenarios-hub-waiting.mjs`, `scripts/cdp/scenarios-hub-shared.mjs`

**What to build:** D1, D12 and D13 on Hub's Runs rows and Waiting tray. `askAgent` in `palette-needs.ts` already finds an
ask item's agent; use it. The row's state column is 62px, so it says "exited" and the full words go on the row's second
line. The pet's and palette's kind labels gain the new kind.

**Acceptance:**
- Answer on a run's row, and the tray row's button (now "Answer"), call `openAsk` for the asking agent. The tray row's own
  click and Enter do the same. With no such agent in the roster both open the run, as now.
- A stopped run's row says who stopped, in the asking tone when it needs you and muted while Arc restarts a lead, and
  shows Relaunch lead or Resume in Answer's place. Stop stays, and is its Cancel run.
- Open on a run with no session left opens the run's page instead of the notice "No live session to open."
- The tray lists a run-stopped item in a group of its own with the item's action and Cancel run. The tray's own Open-only row
  for a blocked orchestrator run is not added for a run already listed there; a dag-blocked item of the same run stays, with
  its Retry (D11).
- Scenario `hub-runs`: "answer a plan review" ends with the review dialog open over Hub; "answer a question" ends on the
  lead's card; "stopped runs" shows a stopped lead's and a stopped worker's rows; "Resume sends once and shows a refusal" clicks
  Resume with the command held, sees it busy, then refused with its reason; "restarting lead" shows the muted row; "open
  with no session" lands on the run's page.
- Scenario `hub-waiting`: "answer from the tray", and "stopped run", which shows the group and both buttons.

### Task 6: The run's page and Cockpit tile name the question, the stop and the way on
**Depends on:** Task 2 (uses `openAsk`, `runStopped` and `RunWayBack`)
**Files:** `frontend/app/view/agents/workspaceruntasks.tsx`, `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/agents/cockpitsessionstore.ts`, `frontend/app/view/agents/cockpitsessionstore.test.ts`, `frontend/app/view/agents/cockpitzoommodel.ts`, `frontend/app/view/agents/cockpitzoommodel.test.ts`, `frontend/app/view/agents/cockpitleadfooter.tsx`, `frontend/app/view/agents/cockpitleadfootermodel.ts`, `frontend/app/view/agents/cockpitleadfootermodel.test.ts`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `scripts/cdp/scenarios-workspace-run.mjs`, `scripts/cdp/workspace-run-fixture.mjs`, `scripts/cdp/scenarios-lead-tile.mjs`

**What to build:** D1, D2, D12, D13 and D14 on the run tab (beside an agent and in Hub, one component) and the Cockpit.
A conductor's wait rules are unchanged: a stopped run it started is its wait first.

**Acceptance:**
- The run card of an ask shows the question and an Answer button that calls `openAsk`, also in the lead's own pane.
- The card of a stopped run says who stopped and has `RunWayBack` with Cancel run, whoever the wait belongs to. While Arc
  restarts a lead the page says so in a muted card with no buttons and nothing about waiting on you.
- The card of an item with `leadhas` notes that the lead has it and it comes to you if the lead asks or stops, in place of
  "Waits on you: this run has no conductor."
- The tile's question box shows the dialog's title for a review ask.
- A stopped lead's tile says so in its footer with the way back beside it, and no longer reads "Writing the plan" before a
  plan. A stopped quick worker has a tile with the same footer. A live quick worker has none, a lead Arc is restarting
  does not read "Your turn", and an autonomous lead that is down and not returning has a tile.
- Scenario `workspace-run`: "answer from the card", "lead stopped", "lead restarting", "worker stopped", "the lead has the
  conflict". Scenario `lead-tile`: "stopped lead", "stopped quick worker", "plan review title".

### Task 7: The Agent tree and header say an agent stopped
**Depends on:** Task 2 (uses `RunInfo.stopped`, `runStopped` and `RunWayBack`)
**Files:** `frontend/app/view/agents/agenttree.tsx`, `frontend/app/view/agents/leadcardmodel.ts`, `frontend/app/view/agents/leadcardmodel.test.ts`, `frontend/app/view/agents/agentstateview.ts`, `frontend/app/view/agents/agentstateview.test.ts`, `frontend/app/view/agents/agentheader.tsx`, `frontend/app/view/agents/sessionfacts.tsx`, `frontend/app/view/agents/runmodel.ts`, `frontend/app/view/agents/runmodel.test.ts`, `scripts/cdp/scenarios-agent-tree.mjs`, `scripts/cdp/scenarios-agent-header.mjs`

**What to build:** D12 and D13 on the tree row and the agent's own header. Covers a lead's row, a run's row with no lead
in the roster, and a quick run's plain agent row.

**Acceptance:**
- The row says the stopped words where "asking" sits, in warning when it needs you and muted with "restarting" while Arc
  restarts it, and a stopped one has its way back on the row. Clicking that button does not select the row. The title
  still truncates first at the tree's narrowest width.
- The lead's mark takes the error tone while down and not returning, and does not pulse.
- The header's state pill, and the rail's Session line that shares it, say the stopped words instead of "idle"; the
  header's actions hold the way back. Both go when the run is no longer stopped, with no reload.
- A finished run's lead and worker read as they do today.
- Scenario `agent-tree`: "stopped lead", "stopped lead with its tab closed", "stopped quick worker", "restarting lead".
  Scenario `agent-header`: "stopped lead".

### Task 8: A killed task worker's page offers its task's actions
**Depends on:** none
**Files:** `frontend/app/view/orchestrate/taskverbs.tsx`, `frontend/app/view/orchestrate/dagtaskpeek.tsx`, `frontend/app/view/orchestrate/dagstore.ts`, `frontend/app/view/orchestrate/dagstore.test.ts`, `frontend/app/view/orchestrate/dagpeek.ts`, `frontend/app/view/orchestrate/dagpeek.test.ts`, `frontend/app/view/orchestrate/timelinegroups.ts`, `frontend/app/view/orchestrate/timelinegroups.test.ts`, `frontend/app/view/orchestrate/failurewords.ts`, `frontend/app/view/agents/notranscript.tsx`, `frontend/app/view/agents/notranscriptmodel.ts`, `frontend/app/view/agents/notranscriptmodel.test.ts`, `frontend/app/view/agents/endedtranscript.tsx`, `scripts/cdp/scenarios-agent-workers.mjs`, `scripts/cdp/scenarios-dag.mjs`

**What to build:** D15's words and D16. The peek's action buttons, their errors and the Escalate panel become one control
the peek and the worker's page both draw, so the two cannot offer different things. A dead worker's page is either of two
views: the no-transcript view while its tab stays, or the ended transcript once it is gone. Both get it.

**Acceptance:**
- A failed task's current worker page shows Retry, Skip and, while the task can still escalate, Escalate with its route
  picker. Each sends what the DAG's button sends, and a refusal shows its reason. There is no Restart button.
- The page of a task worker whose process exited says "Its process exited", not that it exited before it started a
  session, with its exit code and run time as now.
- A worker whose task has moved to another session (requeued, or another attempt) shows no action and says the task runs
  in another session. A merged or done task's page is as today.
- An agent outside a run that exits before a session keeps "Restart Claude" or "Restart Pi".
- `worker-exit-unreported` and `unknown` read "its process exited" in the peek, its never-dispatched line and the
  timeline. Other kinds read as they do now.
- The peek looks and behaves as before.
- Scenario `agent-workers`: "killed task worker" (both views, and Retry sends its command), "escalate from the
  worker's page" (the route picker opens and the pick is sent), "refused action" (the reason shows) and "replaced task
  worker".
  Scenario `dag-peek`: "killed worker's failure words".

### Task 9: A real stopped run end to end, and the guide
**Depends on:** Task 3 (its exit handling is what the scenario drives), Task 4 (its items are what Hub lists), Task 5 (Hub's rows), Task 6 (the run card and tile), Task 7 (the tree row), Task 8 (the killed worker's page the guide describes)
**Chunk:** Hub's Answer on a run opens a card that cannot answer
**Chunk:** A dead lead or quick run is not reported, and the way back is hidden
**Files:** `scripts/cdp/scenarios-stopped-agents.mjs`, `scripts/cdp/scenarios.mjs`, `docs/orchestrator-guide.md`

**What to build:** scenario `stopped-agents`, on the real engine and attention list where the others seed the page, and
the guide's corrections. It starts its own runs in temp repos on the Haiku model, ends each agent's process by the PID the
app reports for that block within seconds of it coming up, and cancels everything in teardown, which also runs when a
step fails. `arrangeHeldRun` shows how to keep a dag's tasks from ever dispatching.

**Acceptance:**
- "quick worker killed": after its process ends, with no reload, the tree row, Cockpit tile, Hub row, Waiting tray and run
  page each say it exited and offer Resume; Resume brings it back in the same tab and every one of them clears.
- "lead killed": the same five places for the lead of an Ask me run with a dag, with Relaunch lead; after it, the run
  names a new lead and the item is gone.
- "autonomous lead killed": the lead is relaunched, and at no poll did the attention list hold a run-stopped item for it.
- "cancel a stopped run": Cancel run from the run page ends it, its item goes and its kept tab closes.
- `docs/orchestrator-guide.md` describes what is there now: where a stopped lead or worker shows, Relaunch lead and Resume
  and Cancel run beside it, no Take control on that card, the quick worker's kept tab, the exit noticed at once, one item
  while the lead asks, and Hub's Answer. Every mention of the blocked card's old offer is corrected, the list of real-run
  checks included.
