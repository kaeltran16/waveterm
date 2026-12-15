# UX scan: information that is wrong, cut or missing

Seven confirmed findings of the live-use scan of 12-15, each a place where Arc shows the user something untrue or leaves
something out without saying so. The initiative's done line, non-goals and failure criteria are in
`C:/Users/kael02/IdeaProjects/obsidian_vault/efforts/1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac-kickoff.md`: read it first.
The findings' full steps and screenshots are in the main checkout, outside git, by the ids named below:
`C:/Users/kael02/IdeaProjects/waveterm/.superpowers/ux-scan/` `w1/report.md`, `w2/report.md`, `w3/report.md`, `w4/report.md`.

They were found on 59b0bdd93 and main has moved. Each task first checks the bug is still there by its steps; one that is
gone says so in its report, keeps the check that shows it, and changes nothing else. Every new scenario step must fail before
the fix and pass after it, and the report says both were seen. Line numbers below are from 12-15 and may have moved: find the
named symbol.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Verify:** `node scripts/verify.mjs ./pkg/wstore ./pkg/wshrpc/... ./pkg/agentsessions ./pkg/jarvisstate`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs workspace-run sessions-list hub-runs palette-actions project-overview agent-rendered boards-ask cockpit-launch-stays hub-timeline hub-layout conductor-tab auto-tile judge-verdict judge-card agent-tree palette-review-fixes`

### Task 1: The run report shows every line the lead wrote
**Depends on:** none
**Chunk:** The run report hides everything but its first line
**Files:** `frontend/app/view/jarvis/runreport.ts`, `frontend/app/view/jarvis/runreport.test.ts`, `frontend/app/view/jarvis/runreportview.tsx`, `frontend/app/view/jarvis/briefrows.ts`, `frontend/app/view/jarvis/briefrows.test.ts`, `frontend/app/view/jarvis/hubtimelinemodel.ts`, `frontend/app/view/jarvis/hubtimelinemodel.test.ts`, `scripts/cdp/scenarios-workspace-run.mjs`, `scripts/cdp/scenarios-hub-runs.mjs`

**What to build:** (W1-25.) `parseRunReport` keeps list items only under a `## ` heading and only the first plain line before one, and drops the rest
silently. The lead's prompt never asks for headings, so a normal report shows as the one word "Tasks:". No line of a report
may be dropped: a report whose lines do not all fit the sections (text before the first heading beyond one line, text or a
table or a numbered list inside a section, a deeper heading, a code block) renders as markdown in the report's place, with
the app's markdown renderer. A report that fits keeps today's structured view.

Two places repeat the cut first line under a run's title: Hub's History, through `plainSummary` in `briefrows.ts`, and an initiative's
timeline, through `firstLine(run.report)` in `hubtimelinemodel.ts`. Both take the report's first line of prose by one rule, `plainSummary`'s, which
now also skips a bare label (a line ending in a colon) and gives nothing when no line is left. `firstLine` stays for a goal's title.

**Acceptance:**
- the parser's table gains the report of the finding (a "Tasks:" line, five list items, decisions, one open issue) and one case for
  each kind of line that does not fit; a report that fits reads as before
- `plainSummary`'s table gains a report that opens with "Tasks:" and one that holds only a label; the timeline's table gains a run whose report
  opens with "Tasks:"
- a step in `workspace-run` opens a run whose report has no headings and finds its last line on the page
- a step in `hub-runs` opens History on a finished run whose summary opens with "Tasks:" and reads the next line under its title, not the
  label. Seed the run inside the scenario; `briefingfixtures.ts` stays as it is, since other scenarios count its rows

### Task 2: A session and a run belong to the project they were started in
**Depends on:** Task 1
**Chunk:** A project named differently from its folder: Sessions empty, its plan-file runs in a second tree group
**Files:** `pkg/wshrpc/wshserver/wshserver_agents.go`, `pkg/wshrpc/wshserver/sessionruns.go`, `pkg/wshrpc/wshserver/sessionruns_test.go`, `pkg/wshrpc/wshserver/recentsessions_test.go`, `pkg/wshrpc/wshserver/usagesessions.go`, `pkg/wshrpc/wshserver/usagesessions_test.go`, `pkg/agentsessions/agentsessions.go`, `pkg/jarvisstate/fetch.go`, `pkg/jarvisstate/fetch_test.go`, `pkg/jarvisstate/jarvisstate.go`, `pkg/jarvisstate/jarvisstate_test.go`
**Files:** `frontend/app/view/agents/projectlabel.ts`, `frontend/app/view/agents/projectlabel.test.ts`, `frontend/app/view/agents/runlineage.ts`, `frontend/app/view/agents/runlineage.test.ts`, `frontend/app/view/agents/runlineagestore.ts`, `frontend/app/view/agents/cockpitsessionstore.test.ts`, `frontend/app/view/agents/sessionsruns.ts`, `frontend/app/view/agents/sessionsruns.test.ts`, `frontend/app/view/agents/sessionssearch.ts`, `frontend/app/view/agents/sessionssearch.test.ts`, `frontend/app/view/agents/sessionssurface.tsx`
**Files:** `frontend/app/view/jarvis/briefrows.ts`, `frontend/app/view/jarvis/briefrows.test.ts`, `frontend/app/view/jarvis/briefruns.tsx`, `frontend/app/view/jarvis/briefwaitingtray.ts`, `frontend/app/view/jarvis/briefwaitingtray.test.ts`, `frontend/app/view/jarvis/peek/peekrun.tsx`, `scripts/cdp/scenarios-sessions.mjs`, `scripts/cdp/scenarios-hub-runs.mjs`, `scripts/cdp/scenarios-agent-tree.mjs`

**What to build:** (W1-34, W1-28, W2-51.) Several places name a project by the last part of a folder, so a project whose name is not its folder's
name, and every run in a worktree, is filed under a project that does not exist:
- Sessions: `ProjectName` in `pkg/agentsessions/agentsessions.go` is the last segment of the cwd, and `scopeRows` in
  `sessionssearch.ts` compares it with the project's registered name. With such a project picked, Sessions says "No sessions" while they
  are live. A run's card there is named by `basename(run.projectpath)` (`runView` in `sessionsruns.ts`).
- Agent tree: a run started from a plan file makes a second group under the folder's name. `runInfoOf` in `runlineage.ts` sets a run's
  project to the last segment of its `projectpath`, while agents and terminals go through `registeredProjectFor`. Reading the code points there;
  confirm it by the finding's steps (a project named differently from its folder, a lead-free run) before the fix.
- Hub: runs a conductor starts on an initiative branch have the `init-<id>` tree as `projectpath`, so the Runs row and History show that
  folder's name (`projectName` in `briefrows.ts` matches only an exact registered path).

The rule, in this order:
1. A run, and a session linked to a run (`linkSessionsToRuns`), belongs to the project of the run's channel (`channeloid`): the project registered
   at the channel's path. This is what covers an `init-<id>` or `<run id8>` tree, a removed one included.
2. Any other cwd belongs to the registered project whose path is or contains it, the longest match winning, as `registeredProjectFor` does.
3. A linked worktree outside the repo resolves to its repository first (`repoRootOf` in `usagesessions.go` does this from the `.git` file), then rule 2.
4. The folder's name, only when nothing else matches.

Sessions take their name on the server, where the list is built (`sessionActivityOf` and `recentSessions`), since the frontend cannot read a
worktree's `.git` file; the index keeps its raw cwd. The work state gives a run's items its channel's project path, so Hub's rows resolve from one place. The
frontend has one function for a run's project, next to `registeredProjectFor`, and the tree, Sessions, Hub and the peek all call it. Keep the session
list as fast as it is: no git process per row, and one lookup per distinct folder.

**Acceptance:**
- unit tests of the rule, Go and frontend each for the cases it decides: a registered name that differs from the folder, a nested folder, an
  arc-wt run tree that is gone, an initiative tree, a worktree outside the repo with no run, an unregistered folder
- `sessions-list`: a project named differently from its folder, picked in the switcher, lists its sessions, a run's included
- `hub-runs`: a run whose `projectpath` is an `init-` tree shows its project's name in Runs and in History, and stays when that name is typed in
  Hub's filter (Hub has no project switcher of its own for runs)
- `agent-tree`: a project named differently from its folder, with an agent and a run in it, has one group, under the project's name

### Task 3: Run lists read only what they show
**Depends on:** none
**Chunk:** Run lists read every run: Search drops waveterm's runs and its overview times out
**Files:** `pkg/wshrpc/wshrpctypes_channels.go`, `pkg/wshrpc/wshclient/wshclient.go`, `pkg/wshrpc/wshserver/wshserver_channels.go`, `pkg/wshrpc/wshserver/wshserver_channels_test.go`, `pkg/wshrpc/wshserver/wshserver_agentmsg_test.go`, `pkg/wstore/wstore_channel.go`, `pkg/wstore/wstore_channelrows_test.go`, `db/migrations-wstore/000030_runcreatedidx.up.sql`, `db/migrations-wstore/000030_runcreatedidx.down.sql`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`
**Files:** `frontend/app/cockpit/palette-data.ts`, `frontend/app/cockpit/palette-data.test.ts`, `frontend/app/cockpit/palette-items.ts`, `frontend/app/cockpit/palette-items.test.ts`, `frontend/app/cockpit/command-palette.tsx`, `frontend/app/view/agents/channelsstore.ts`, `frontend/app/view/agents/channelsstore.test.ts`, `frontend/app/view/agents/projecthistory.tsx`, `frontend/app/view/agents/wshcards-runs.tsx`, `frontend/app/view/jarvis/openref.ts`, `frontend/app/view/jarvis/openref.test.ts`, `scripts/cdp/scenarios-palette.mjs`, `scripts/cdp/project-overview-history.mjs`

**What to build:** (W4-2, W4-3, W4-10.) `GetChannelRunsCommand` returns every run of a project: 4,258 runs and 90 MB for waveterm, 9 to 11 s against a 5 s
budget. Search > Runs then leaves the project out without a word, and the project overview says it could not read runs. Most of those runs
are the engine's own (task workers, reviewers, stages), which none of these lists show. Measured read-only on 12-15: waveterm has 4,561 runs and 97 MB, of
which 417 runs and 8 MB are top-level, and 186 runs and 3.6 MB are top-level in the last 30 days; the filter alone costs about 0.6 s in SQL.

`ListChannelRunsCommand` already filters in SQL and decodes only what it returns. Give it optional bounds on `createdts` (from, to), and move the four
frontend callers to it:
- Search (`loadAllRuns` in `palette-data.ts`): every top-level run, no limit and no bound, so a typed query still finds the oldest one. The list is
  newest first across projects (`runRows` in `palette-items.ts` does not sort today), as Hub's History is.
- The project overview (`projecthistory.tsx`): top-level runs from the start of its 30-day window (`HISTORY_WINDOW_MS`).
- The newest run in `openref.ts`: limit 1, task runs included, so the answer is the one it gives today.
- `fetchStartedRun` in `wshcards-runs.tsx`: the window `matchStartedRun` already matches in (the call's time, its duration and the slack on both sides), task runs
  included. Never the newest N: an old card must still find its run.

A read that fails is named where the list is shown, in Search too, with the other projects' runs still listed: `readChannels` in `channelsstore.ts` only logs
a failure today. A project that keeps its earlier rows after a failed refresh is named as well, since those rows are stale.

Measure the four reads before and after with a throwaway probe against a copy of the installed app's store (copied with `VACUUM INTO`, as
`scripts/cdp/snapshot-dev.mjs` does; never the live file), and put the numbers in the report. If a bounded read still takes over 1 s there, add an expression index on
the channel and `createdts` as migration 000030; if not, do not add the migration. Run `task generate` after the type change and commit what it
writes. Drop `GetChannelRunsCommand`, its type and its tests' use of it once nothing calls it (grep strings too: the two scenarios stub it by name).

**Acceptance:**
- Go table tests of the bounds: from only, to only, both, with a limit, with task runs in and out
- the report gives the time of each of the four reads on the copied store before and after, each under 1 s after; the committed tests do not check a time
- `openref.test.ts` and `palette-data.test.ts` cover the new reads, the order across projects and a failed project
- `palette-actions`: Search > Runs is newest first, and a project whose read fails is named while the others list
- `palette-review-fixes` still passes with its stub moved to the new read
- `project-overview` still shows its 30 days, newest first, and its failed read still says so

### Task 4: A time from another day names its day
**Depends on:** none
**Chunk:** Clock times without a date stand for another day
**Files:** `frontend/app/view/agents/conductortabmodel.ts`, `frontend/app/view/agents/conductortabmodel.test.ts`, `frontend/app/view/agents/conductortab.tsx`, `frontend/app/view/agents/initiativeoverviewmodel.ts`, `frontend/app/view/agents/initiativeoverviewmodel.test.ts`, `frontend/app/view/agents/cockpitconductorfooter.tsx`, `frontend/app/view/agents/conductortile.ts`, `frontend/app/view/agents/conductortile.test.ts`, `frontend/app/view/agents/workspaceoverview.tsx`, `frontend/app/view/agents/conductorreportmodel.ts`, `frontend/app/view/agents/conductorreportmodel.test.ts`, `frontend/app/view/agents/conductorreport.tsx`
**Files:** `frontend/app/view/agents/judgeverdict.tsx`, `frontend/app/view/agents/judgecard.tsx`, `frontend/app/view/agents/workspaceruntabmodel.ts`, `frontend/app/view/agents/workspaceruntabmodel.test.ts`, `frontend/app/view/agents/workspacetaskmodel.ts`, `frontend/app/view/agents/workspacetaskmodel.test.ts`, `frontend/app/view/agents/workspacetasktab.tsx`, `frontend/app/view/agents/finalstage.ts`, `frontend/app/view/agents/finalstage.test.ts`
**Files:** `frontend/app/view/jarvis/autonomymodel.ts`, `frontend/app/view/jarvis/autonomymodel.test.ts`, `frontend/app/view/jarvis/hubtimeline.tsx`, `frontend/app/view/jarvis/briefbehindline.ts`, `frontend/app/view/jarvis/briefbehindline.test.ts`, `frontend/app/view/jarvis/briefbehind.tsx`, `frontend/app/view/jarvis/effortfeed.ts`, `frontend/app/view/jarvis/effortfeed.test.ts`, `scripts/cdp/scenarios-hub-timeline.mjs`, `scripts/cdp/scenarios-hub-layout.mjs`, `scripts/cdp/scenarios-conductor-tab.mjs`, `scripts/cdp/scenarios-auto-tile.mjs`, `scripts/cdp/scenarios-judge.mjs`

**What to build:** (W4-1.) "paused by you 09:31" was the day before, and a wake days away reads "wakes at 03:00". `eventTime` in `sessionstime.ts` is
the rule: the clock alone today, the date too on any other day. Use it for every time shown alone that can be from or for another
day:
- the Conductor and Initiative tabs, the Cockpit tile and its footer, and "Finished" in the conductor's report
- Hub's row and band (paused, usage reset, added), the initiative timeline, and History's "Since you looked" rows and "latest" line
- the judge's verdict and card ("at 14:02"), a task's merge, answers and review rounds in the run's tabs, and the final stage's start

A time under a day heading or paired with a date stays a clock: History's "Earlier today" and day groups, `sinceLabel`, `memorymodel.ts`, `when` in
`cockpitsessionmodel.ts`. `briefbehindline.ts` and `effortfeed.ts` have their own clock function, so grep `getHours()` as well as `fmtClock(` and `hhmm(`
for any use not named here. Then drop `autonomymodel.ts`'s own `hhmm` if nothing needs it.

Where a column was sized for a clock, it must hold "Dec 19 03:00" without cutting or wrapping it. History's is the known one: `grid-cols-[40px...]`, 34px when narrow, in
`briefbehind.tsx`. Widen it only when a row in the list carries a date, or let the date take its own line; a list of today's rows looks as it does now.

Each new step seeds its other-day times inside its scenario; do not edit `briefingfixtures.ts`.

**Acceptance:**
- the models' existing tables gain a case on another day: a wake, a pause, a usage reset, an added chunk, a finish, a merge, a "Since you looked" row
- `hub-timeline`: an initiative paused yesterday, with an entry from yesterday, reads the date in the band and on the timeline
- `hub-layout`: a "Since you looked" row from another day shows its date, and the step measures that the text is not cut (`scrollWidth` within `clientWidth`) in the wide
  and the narrow pane
- `conductor-tab`: a wake four days away reads "wakes Dec 19 03:00" in form, uncut, and a pause from yesterday its date
- `auto-tile`: the same wake in the tile's footer, uncut, and a tile paused yesterday
- `judge-verdict` and `judge-card`: a verdict given yesterday shows its date
- the report lists every use found by the greps that still shows a clock alone, and why

### Task 5: The answer hint says what the key does
**Depends on:** none
**Chunk:** 'Press 1-2 to answer' marks the option but does not send it
**Files:** `frontend/app/view/agents/agentsviewmodel.ts`, `frontend/app/view/agents/agentsviewmodel.test.ts`, `frontend/app/view/agents/answerbar.tsx`, `pkg/remotemode/web/static/projectors.js`, `scripts/cdp/scenarios-agent-rendered.mjs`

**What to build:** (W2-26.) Since the 12-10 key rework a digit on a docked question marks the option and Enter sends it, but `answerHint` still says
"Press 1-2 or click to answer", so an agent was left waiting. The keys stay as they are, by the user's choice. The hint names the
Enter: before a mark it says the digit marks and Enter sends, once an option is marked it says Enter sends it. With several
questions it must not say Enter submits while one is still unanswered (W3-44): Enter then goes to the next open one.
`agentsviewmodel.ts` is a source of the phone page's bundle: run `task sync:remoteweb` and commit `projectors.js` if it changes.

**Acceptance:**
- the `answerHint` table covers no mark, a mark, several questions part answered and all answered
- a step in `agent-rendered` presses 1 on a docked question, reads the hint change, presses Enter and sees it answered

### Task 6: Boards opens for a project that has never had a run
**Depends on:** none
**Chunk:** Boards is a dead end for a project that has never had a run
**Files:** `frontend/app/view/boards/boardssurface.tsx`, `frontend/app/view/boards/boardtalkmodel.ts`, `frontend/app/view/boards/boardtalkmodel.test.ts`, `scripts/cdp/scenarios-boards-ask.mjs`

**What to build:** (W3-47.) With such a project picked, Boards says "No project to keep boards in" and offers nothing. The finding blames New run for being the only
one to create a project's channel. The code says otherwise: wavesrv gives every registered project a channel when the config changes
(`SyncProjectChannels`), but the page's channel list (`channelsAtom`) is read again only at start, on Hub, in Search or after the New project window, so a
project registered any other way has no channel on the page. Confirm that by the steps before the fix.

- A project picked in the switcher is the one Boards shows. It never falls back to another: `useBoardsChannel` today goes on to `palettePickChannel(active, ...)`, so with
  another project's channel active it shows that project's boards. The fallback stays for "All projects" only.
- When the picked project has no channel on the page, Boards reads the channel list again, once per project, and then shows its boards.
- If it still has none, Boards shows the project's empty state with New board, and the first board creates the channel with `createChannel(name, path)`, the call
  New run uses. That call is get-or-create on the server (`EnsureChannelAtPath`), so a second quick create, or a channel made meanwhile, still leaves one
  channel, and the board goes into it. A failed create shows its error in the New board dialog, as a failed start does.
- Opening Boards creates nothing. Under "All projects" with no project to follow, today's message stays.

**Acceptance:**
- unit tests of the choice of project: picked with a channel, picked without one while another project's channel is active, "All projects" with and
  without an active channel
- a step in `boards-ask`: with another project's channel active and holding a board, a project registered through the `createproject` RPC (so the page's channel list
  does not hold it) is picked in the switcher; Boards shows its empty state with New board and none of the other's boards, making one opens it, and
  the server lists exactly one channel at the project's path after it

### Task 7: Picking the runtime you already have keeps your flags
**Depends on:** none
**Chunk:** New agent drops the remembered flags when the picked runtime is clicked again
**Files:** `frontend/app/view/agents/newagentmodal.tsx`, `scripts/cdp/scenarios-cockpit-launch.mjs`

**What to build:** (W3-38.) In New agent, clicking the runtime already ticked resets the command to the bare runtime, and the next Ctrl+N remembers that.
`pickRuntime` with the same runtime changes nothing but closing the flag menu. Switching to another runtime works as today.

**Acceptance:**
- a step in `cockpit-launch-stays`, or beside it in that file: with flags typed, click the ticked runtime, and the command still has them
