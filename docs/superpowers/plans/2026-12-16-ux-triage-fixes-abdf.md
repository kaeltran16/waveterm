# UX scan triage fixes: New run and agent windows, run view and DAG, where things open, Go odds and ends

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-16-ux-triage-fixes-abdf-design.md` (its recheck table and decisions; the rows' causes and proofs are the triage's)
**Verify:** `node scripts/verify.mjs ./pkg/orchestrate ./pkg/gitinfo ./pkg/wshrpc/...`
**Check:** `task check:ts && go vet ./pkg/orchestrate/ ./pkg/gitinfo/ ./pkg/wshrpc/...`
**Final:** `node scripts/cdp/final-verify.mjs agent-direct-start cockpit-launch-stays dag-run-settings brainstorm-run-landed workspace-run-activity workspace-finished-final agent-workers kickoff-tab agent-tree-rail`

Rows are named by the scan's ids. Each one's finding, steps and shots are in
`C:\Users\kael02\IdeaProjects\waveterm\.superpowers\ux-scan\` (outside git): `fix\triage.md` has the row (cause, change,
proof), `merged.md` and `w1..w4\report.md` the steps.

Rules for every task:
- Other runs build beside this one. Never edit a file this plan does not list for you; in particular not
  `scripts/cdp/scenarios.mjs`, `scenarios-dag.mjs`, `scenarios-workspace-run.mjs`, `scenarios-plan-review.mjs`,
  `scenarios-motion-dag-peek.mjs`, `bindings.ts`, `brainstormui.tsx`, `cockpitsurface.tsx`, `jobsmodel.ts`. A UI step
  goes into the existing scenario named in your task; no new scenario is registered.
- A UI fix gets a scenario step that fails before the change and passes after; logic gets a row in the function's
  existing table test. Words are the app's own; no new design tokens; no shortcut hints inside buttons.
- The user's installed Arc keeps running: no test or step touches its store, its processes or `~/.claude.json`. One
  app run at a time, only with 6 GB free; a step waits on a condition with a deadline, never a bare sleep. Check UI with
  `ARC_FINAL_OUT=$(mktemp -d) node scripts/cdp/final-verify.mjs <scenario>`, never `task verify:ui`.

### Task 1: New agent window and the run settings' words
**Depends on:** none
**Chunk:** Triage fixes: New run and agent windows, run view and DAG, where things open, Go odds and ends
**Files:** `frontend/app/view/agents/newagentmodal.tsx`, `frontend/app/view/jarvis/runsettingsmodal.tsx`, `scripts/cdp/scenarios-agent-direct-start.mjs`, `scripts/cdp/scenarios-dag-run-settings.mjs`
- W1-2: the Command input (`#na-cmd`) takes the row's free width (`flex-1 min-w-[4ch]`, no ch-sized inline width) with
  `spellCheck={false}`. Step in `agent-direct-start`: a click on the box's empty right part focuses the input and typed
  text lands in it.
- W1-3: the footer never cuts the branch: the branch part is `flex-none` and only the path truncates. Same scenario, at
  1600 px wide: the footer shows the whole "on <branch>" (or "worktree on <branch>").
- W1-16 (spec decision 3): the DAG's Run settings modal says "Workers at once" (not "Worker parallelism") and "Same
  as lead" (not "Inherit the lead") for every inherit label that means the lead's route. `briefrunsheet.tsx`'s
  `RunSettingsPanel` has no caller, so it is left alone. Step in `dag-run-settings`: the modal's labels read the
  launcher's words.

### Task 2: New run window and the run actions
**Depends on:** none
**Chunk:** Triage fixes: New run and agent windows, run view and DAG, where things open, Go odds and ends
**Files:** `frontend/app/view/jarvis/newruncontrol.tsx`, `frontend/app/view/jarvis/newrun.ts`, `frontend/app/view/agents/runactions.ts`, `frontend/app/view/agents/runactions.test.ts`, `frontend/app/view/agents/runconfig.ts`, `frontend/app/view/agents/runconfig.test.ts`, `frontend/app/view/agents/brainstormsend.ts`, `frontend/app/view/agents/brainstormsend.test.ts`, `frontend/app/view/orchestrate/timelinerail.tsx`, `scripts/cdp/scenarios-cockpit-launch.mjs`, `scripts/cdp/scenarios-brainstorm-run.mjs`
- W1-8: the Models section's first row reads "Agent" when the shape is quick, "Lead" for an orchestrator. Step in
  `cockpit-launch-stays`: with Quick picked the row reads Agent.
- W1-64 (decision 5): when the picked project has a live run, the window shows `launcherReading`'s line ("N runs still
  live in this project"), computed from that project's runs, not the active channel's; nothing when none is live. A
  runs read that returns after the user picked another project is dropped (the line always belongs to the project
  picked now; a new project with no channel has no runs). Step
  in `cockpit-launch-stays`: with a live fixture run in the picked project the line shows, and it is gone for a project
  with none.
- W1-12 (decision 2): `NewRunPrefill` (`newrun.ts`) gains an optional field for the opener's block id, `openRunLauncher` sets it from the brainstorm agent,
  `brainstormmodel.ts`'s `runPrefill` is left alone (another run owns it), the window passes it to `createRun` as `CreateRunOpts.originBlockId`, and `createRunPayload` sends `originblockid`
  for both shapes. Other openers send none. A `runactions.test.ts` row (payload carries it; absent when unset) and a
  step in `brainstorm-run-landed`: a run started from the brainstorm's launcher is named in that session's Cockpit tile
  footer instead of "No runs today". The run the step starts must never spawn a session (a real lead writes
  `~/.claude.json` trust before CreateRun returns): the step wraps the page's `RpcApi.CreateRunCommand` to add
  `deferstart: true` before the window's Start run (the origin transcript is stored all the same), gives the fixture
  brainstorm block an `agent:transcriptpath` matching its roster agent so the tile can join the run, restores the
  wrapper, and deletes the run in teardown.
- W1-30: `launchBlocker` says "Give the plan's path" (it takes a relative one). `runconfig.test.ts` row.
- 5 s timeouts (spec: only half reproduces): `timelinerail.tsx`'s Relaunch lead calls `relaunchLead` from
  `runactions.ts` instead of sending the command itself; `resumeRun` passes the same long timeout `relaunchLead` uses.
  `runactions.test.ts` rows assert both timeouts, as the existing relaunch test does. Leave `autonomyband.tsx` and
  `initiativeact.ts` alone: they already pass 180 s.

### Task 3: The run tab: quick runs, final rounds, a failed plan review
**Depends on:** none
**Chunk:** Triage fixes: New run and agent windows, run view and DAG, where things open, Go odds and ends
**Files:** `frontend/app/view/agents/workspaceruntabmodel.ts`, `frontend/app/view/agents/workspaceruntabmodel.test.ts`, `frontend/app/view/agents/workspaceruntab.tsx`, `frontend/app/view/agents/workspaceruntasks.tsx`, `frontend/app/view/agents/workspacerungraph.tsx`, `frontend/app/view/agents/runrailsections.tsx`, `scripts/cdp/scenarios-workspace-run-activity.mjs`, `scripts/cdp/scenarios-workspace-finished-final.mjs`
- W1-22: `finalWord` reads `stage.round`: past round 1 every Final word starts "round N · " ("round 2 · waits for
  every task", "round 2 · passed · 6 scenarios"); round 1 reads as today. `workspaceruntabmodel.test.ts` rows; step in
  `workspace-finished-final` (its Final passed in round 2): the Final row reads "round 2 · passed".
- W1-36 (decision 6): a run of mode quick has no plan words anywhere in the tab or the rail ("no plan submitted", "No
  plan submitted yet...") and no Tasks or Graph view: its tab opens on Activity. Model test rows for the facts line;
  step in `workspace-run-activity` on a quick fixture run seeded beside its orchestrator run: the head shows no Tasks or
  Graph and no plan words. Cleaned up in teardown.
- W1-43: a failed Plan review row in Tasks opens (click and Enter, as the task rows open) to the review's findings
  (`dag.planreview.findings`, else each reviewer's `text`), and closes again. Step in `workspace-finished-final` (it
  already holds a plan reviewer): the failed row opens to the findings text.

### Task 4: The DAG peek's Skip and Continue merge
**Depends on:** none
**Chunk:** Triage fixes: New run and agent windows, run view and DAG, where things open, Go odds and ends
**Files:** `frontend/app/view/orchestrate/dagpeek.ts`, `frontend/app/view/orchestrate/dagpeek.test.ts`, `frontend/app/view/orchestrate/taskverbs.tsx`, `frontend/app/view/orchestrate/dagtaskpeek.tsx`, `pkg/orchestrate/mergetask.go`, `pkg/orchestrate/mergetask_test.go`, `pkg/orchestrate/merge.go`, `pkg/orchestrate/worktree.go`, `pkg/orchestrate/worktree_test.go`, `scripts/cdp/scenarios-agent-workers.mjs`
- W1-49 (decision 4): "resolve" serves two states (`ACTION_BY_STATE` in `dagstore.ts`), so `peekActions` takes the
  task's state and labels it by state: blocked-merge "Continue merge", titled to resolve the conflicts and `git add`
  them first; verify-failed "Continue", titled to commit the fix in the landing tree first. `landingTreeChanges` returns
  each path once. The three refusals on the continue path (`mergetask.go`'s unstaged and verify-failed ones, `merge.go`'s
  "nothing to commit") end "then continue again", naming no CLI flag. `dagpeek.test.ts` rows on both labels; a new Go
  test in `worktree_test.go` on a conflicted landing tree whose unmerged path `git diff --name-only` lists twice.
- W1-62: `sessionPendingText` says "Skipped" for a skipped task; Skip asks first, in a ConfirmModal as
  `confirmCancelRun` does, saying the tasks that depend on it start at once. A `dagpeek.test.ts` row; steps in
  `agent-workers`: Skip on the killed task's verbs opens the confirm and its cancel sends nothing; a fixture task in
  blocked-merge shows the "Continue merge" button; a fixture task in skipped state shows "Skipped" in its worker box.

### Task 5: Where things open, their toasts, and the close dialogs
**Depends on:** none
**Chunk:** Triage fixes: New run and agent windows, run view and DAG, where things open, Go odds and ends
**Files:** `frontend/app/view/jarvis/openref.ts`, `frontend/app/view/jarvis/openref.test.ts`, `frontend/app/view/agents/brainstormpoller.ts`, `frontend/app/view/agents/agentpanes.ts`, `frontend/app/cockpit/uiapi.ts`, `frontend/app/cockpit/uiapi.test.ts`, `frontend/app/cockpit/uiclient.ts`, `frontend/app/view/agents/closesession.ts`, `frontend/app/view/agents/closesession.test.ts`, `frontend/app/view/agents/agentactions.ts`, `scripts/cdp/scenarios-kickoff-tab.mjs`, `scripts/cdp/scenarios-agent.mjs`
- W2-33 (spec recheck: a race): on a reveal that asks for the pane (`landing.show`, or a first attach) and finds the
  brainstorm's file not yet read, `selectBrainstorm` reads it first (an awaitable read through the poller's own read
  path, exported from `brainstormpoller.ts`) and only then calls `showPane`, whose existing kickoff rule
  (`kickoffOnTab` in `agentpanes.ts`) does the rest: in Rendered the Initiative tab opens and no Brainstorm tab; in
  Terminal it flips to Rendered with the Initiative tab, as it does today for a read kickoff; an agent that cannot
  render yet (pi booting) keeps the pane, as today. A read that fails shows the pane as today. A re-attach after a
  restart, and a reveal the user already left (the same topic again), move nothing: no poll ever redirects, only the
  reveal. Step in `kickoff-tab`: a reveal of a not-yet-read kickoff shows the Initiative tab and no Brainstorm tab.
- W2-58, W3-39: `revealTrail` names a kickoff `opened the kickoff of "<initiative title>"` (the title from the
  initiative record `kickoff.effort` names, else the file's) and a canvas `opened the canvas "<topic>"` (a canvas has no
  title of its own), never a raw `canvas:` address; `uiclient.ts` supplies the names. `uiapi.test.ts` rows; step in
  `kickoff-tab`: the reveal's toast reads the kickoff wording.
- W1-41 (decision 7): closing finished work is a plain confirm, not destructive: the last lead of a finished run
  (`closeSessionCopy`) and the run row's close of a finished run (`confirmCloseRun`) say the run, its report and its
  diff stay in Hub History, with no "can't be undone". `CloseSessionCopy` carries `destructive`; `agentactions.ts`
  uses it. A live run's closes stay destructive. A `closesession.test.ts` row; the `agent-tree-rail` step P18
  (`scenarios-agent.mjs`) checks the new copy and that the confirm is not the destructive one.
- W3-62 (close half): every close dialog of a tab (agent, lead, conductor) whose live jobs it started
  (`parenttabid`, else `tabid`, from `jobsAtom` in `jobsstore.ts`; do not edit `jobsmodel.ts`) adds one line naming
  the first job's command, cut short, "and N more" past one, and that they keep running. A `closesession.test.ts` row;
  a step in `agent-tree-rail` with a fixture job seeded for an agent: its close dialog shows the job line.

### Task 6: Go odds and ends, the send toast, and the deferral
**Depends on:** none
**Chunk:** Triage fixes: New run and agent windows, run view and DAG, where things open, Go odds and ends
**Files:** `pkg/orchestrate/land.go`, `pkg/orchestrate/land_test.go`, `pkg/wshrpc/wshserver/wshserver_runs.go`, `pkg/wshrpc/wshserver/wshserver_run_test.go`, `pkg/gitinfo/gitinfo.go`, `pkg/gitinfo/gitinfo_test.go`, `pkg/wshrpc/wshserver/wshserver_projects.go`, `pkg/wshrpc/wshserver/wshserver_agentedits.go`, `frontend/app/view/agents/agentsend.ts`, `frontend/app/view/agents/agentsend.test.ts`, `docs/deferred.md`
- W1-27: `conventionalPrefix` leaves out the engine's own plan commits (`snapshotSubjectPrefix`, through the constant),
  so a run whose own commits are untyped falls back as before. `land_test.go` table row.
- Lead tab after cancel: `CancelRunCommand` on a run with no dag also calls `MaybeCloseOrchestratorLead` (with a nil
  dag, which `ShouldCloseOrchestratorLead` already reads as nothing to wait for). A `wshserver_run_test.go` row: a
  stopped lead's tab of a dag-less orchestrator run is closed by the cancel.
- CommitBefore (decision 9): a git that did not answer (`gitFault`) is an error via `faultError`; "not a repository"
  and an unborn HEAD stay "", nil. `GitChangesCommand` returns the error; `commitBefore` in `wshserver_agentedits.go`
  keeps not caching a failed read. CommitBefore stays one git call (no `insideWorkTree` first), so it does not join
  the repo-check timeout table, which hangs on `--is-inside-work-tree`: a new test cuts it short with
  `cutShortAtHang` on `rev-list` and wants an error naming the timeout.
- W3-6 (decision 8): `agentsend.ts` stops prefixing "send to block <id>:", logs the refusal with the id, and throws it
  with the exact `block <id>` subject replaced by "the agent". The server's text is unchanged. `agentsend.test.ts`
  row (the existing doubled-id expectation is replaced).
- W2-23 (decision 1): add one bullet to the "UX scan 12-15: medium and low findings left" entry at the top of
  `docs/deferred.md`: the permission card's option 2 names a smaller grant than Claude's own option 2 gives
  (`PermissionChoices` in `pkg/agentask/permission.go` guesses from the tool name); deferred because no live
  `permission_suggestions` payload was available to read its shape and capturing one writes the user's
  `~/.claude.json`. Revive when a payload is captured (an isolated `CLAUDE_CONFIG_DIR` with an API key).
