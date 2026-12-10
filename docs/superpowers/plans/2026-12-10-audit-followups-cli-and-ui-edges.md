# Audit follow-ups: wsh runs at scale, and three user-visible edges

**Effort:** effort:e87a7bf0-09f7-4f73-bd66-b843724633af
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`

Read the kickoff file first and weigh every call against it (done line, non-goals, failure criteria):
`C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\e87a7bf0-09f7-4f73-bd66-b843724633af-kickoff.md`.
Each was deferred from initiative 0b44392b; its trace is there (`wsh effort show
0b44392b-967f-497e-8ec1-5111536fba84`, the chunk named in each task). Each fix is proven by a unit test that
fails without it, joining the existing table for the function where one exists; frontend logic goes in the
view's pure model (`*model.ts`) with its test beside it. No scenario steps or dev-app checks: the kickoff rules
them out for these. Decide the design calls yourself and record them in your report.

### Task 1: wsh runs list, show, cancel and rerun-final answer on a channel of 4,000+ runs
**Depends on:** none
**Chunk:** wsh runs list/show/cancel/rerun-final time out on waveterm: GetChannelRuns returns all 4,000+ runs (82 MB)
**Files:** `cmd/wsh/cmd/wshcmd-runs.go`, `cmd/wsh/cmd/wshcmd-runs_test.go`, `pkg/wshrpc/wshrpctypes_channels.go`, `pkg/wshrpc/wshserver/wshserver_channels.go`, `pkg/wshrpc/wshserver/wshserver_channels_test.go`, `pkg/wstore/wstore_channel.go`, `pkg/wstore/wstore_channelrows_test.go`, `pkg/wshrpc/wshclient/wshclient.go`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`, `cmd/wsh/cmd/wshcmd-jarvisdag.go`, `cmd/wsh/cmd/wshcmd-jarvisdag_test.go`

Source chunks 137 and 183. Every `wsh runs` lookup goes through `runsFind` (`cmd/wsh/cmd/wshcmd-runs.go`),
which lists each channel with `GetChannelRunsCommand`, and `wstore.GetChannelRuns` loads every run row:
4,068 rows, 81.8 MB on waveterm (largest row 275 KB), so show, cancel and rerun-final time out even at 120 s
and a lead cannot rerun a load-failed final stage. Make a lookup by id read one run (`wstore.GetRun(ctx,
channelId, runId)` exists; add the RPC it needs, finding the channel without loading every run), and make
`wsh runs list` read only the runs it prints (newest first, a bounded count, with a flag for more if the
command lacks one) instead of every row. The bounded read must apply list's filters before its limit (in SQL,
or by paging until it has enough): `runsIsTask` hides engine task workers and reviewers, lead children and
brainstorm sessions, and the server drops brainstorm sessions (`withoutBrainstormSessions`), so a plain newest-N
read on waveterm would be mostly worker runs and print too few; prove it with a test that seeds more task runs
than the limit and still gets the limit's worth of top-level runs. `wsh jarvis dag report`
(`cmd/wsh/cmd/wshcmd-jarvisdag.go`, ~:1476) also lists every run of the channel only to find the task's
worker run by `task.RunID`: make it read that one run with the new by-id read. Leave the other callers of `GetChannelRuns` (engine, cockpit,
jarvis) as they are unless one is on the CLI's path; note in the report any that looked likely to hit the same
wall. New or changed wshrpc types need `task generate`, whose outputs are in this task's files.

### Task 2: Boards: a save queued behind a conflicting save keeps the merged-in drawing
**Depends on:** none
**Chunk:** Boards: a save queued behind a rev-conflicting save writes its stale scene under the merged rev, dropping the merged-in drawing
**Files:** `frontend/app/view/boards/boardcanvas.tsx`, `frontend/app/view/boards/boardmodel.ts`, `frontend/app/view/boards/boardmodel.test.ts`

Source chunk 139 (run 6e203644's report). `save()` in `boardcanvas.tsx` saves one at a time, each with the
scene as it was when asked. When one save hits a rev conflict and merges in the outside drawing, a save
already queued behind it still writes its earlier-captured scene under the merged rev, dropping the merged-in
drawing from the file until the next edit re-saves. Make a queued save that runs after a conflict merge write
the scene as it stands after the merge (or fold the queued save into the merge), with the ordering logic in the
model so a unit test drives conflict-then-queued-save.

### Task 3: The cockpit seed uses the Agent surface's viewed tab; the boot sweep drops the ActiveTabId keep
**Depends on:** none
**Chunk:** wshserver_tabsweep.go and wshserver_cockpitseed.go still read the ActiveTabId the cockpit never moves; use agentworker's viewed tab
**Files:** `pkg/wshrpc/wshserver/wshserver_tabsweep.go`, `pkg/wshrpc/wshserver/wshserver_tabsweep_test.go`, `pkg/wshrpc/wshserver/wshserver_cockpitseed.go`, `pkg/wshrpc/wshserver/wshserver_cockpitseed_test.go`, `pkg/agentworker/lifecycle.go`

Source chunk 195. `wshserver_tabsweep.go` (~:58, keeps `ws.ActiveTabId`) and `wshserver_cockpitseed.go`
(~:42, `tabId != workspace.ActiveTabId`) read the workspace's ActiveTabId, which the Tauri cockpit never
moves, so they protect the wrong tab. `pkg/agentworker/lifecycle.go` holds the Agent surface's viewed tab
(`viewedTab`, set by `SetViewedTab` / `SetViewedTabCommand`); export a reader if there is none and use it in
the cockpit seed, as agentworker's own stopped-worker guard already does. The viewed tab is memory-only and is
set only once a frontend reports one (`agentsurface.tsx` ~:134), so it is empty on a cold start (the seed is read
before that report) and set after a frontend reload; with none set the seed keeps no agent tab for being viewed.
The tab sweep is different: it runs once at boot (`SweepDeadTabsAtBoot`, called synchronously from
`cmd/server/main-server.go` before any frontend connects), when no tab is viewed, so reading the viewed tab there
would be a dead read. In the sweep, drop the `ws.ActiveTabId` keep instead (a tab is kept only by its own rules)
and test that an agent tab that is the workspace's ActiveTabId, with nothing else keeping it, is swept.

### Task 4: Session tab: a failed toggle for one agent never lands in another's changes
**Depends on:** none
**Chunk:** Session tab: a toggle for agent A that fails after switching to agent B writes its failed row into B's changes
**Files:** `frontend/app/view/agents/workspacesessiontab.tsx`, `frontend/app/view/agents/sessiontabmodel.ts`, `frontend/app/view/agents/sessiontabmodel.test.ts`

Source chunk 156. A toggle (an MCP server or skill on or off) sent for agent A that fails after the user
switched to agent B writes a failed row under A's key into B's changes, shown when B has a same-named MCP server
or skill. Tie each toggle's result to the agent it was sent for, so a late result for A updates only A's
changes (or is dropped when A's are gone), with that rule in `sessiontabmodel.ts` and a test for it.
