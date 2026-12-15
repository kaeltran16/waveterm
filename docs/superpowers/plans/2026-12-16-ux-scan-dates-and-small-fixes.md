# UX scan: the last bare clocks, dated Search runs, and two small fixes

Read first: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac-kickoff.md`, and weigh every call
against it (its done line, non-goals and failure criteria). The lead decides what this plan leaves open and records it. The date rule
was built by run ad395f44 (`wsh runs show ad395f44-5cb6-4107-9eea-0b0d3885820a`, task t-4); use it, do not add a second one.

Two runs build on the same main now: f95dff9b (one "needs me" list and one set of status words, across Hub, the Cockpit and the Agent
tree) and 240916e5 (closing, stopping and continuing a conductor). Change no status word and no attention rule, and keep edits in files
they may touch (`agenttree.tsx`, `palette-items.ts`) to the lines named here. The tasks share no files.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Verify:** `node scripts/verify.mjs ./pkg/gitinfo`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs transcript-arc monitor-tasks brainstorm-run-landed dag-peek jarvis-avatar-faults palette-actions code-handoff diff-comments`

For every task: run the app with `ARC_FINAL_OUT=<mktemp dir> node scripts/cdp/final-verify.mjs <scenario>`, one run at a time, and only
with at least 6 GB of physical memory free. Wait at most 45 minutes for that. If it does not come, or the system stops a run for low
memory, commit and list what was not seen under Not verified. Stop only an app your own run started, by PID. A scenario step waits on
a condition with a deadline, never a fixed sleep. No new motion and no new design token. No test touches the user's installed Arc, its
store or its agents. Do not add chunks to the initiative: list what is left in the report.

### Task 1: Every time shown alone names its day when it is not today
**Depends on:** none
**Chunk:** Some times from another day still show only the clock: run Activity rows, run peek, Waited events, monitors, the pet's last update
**Files:** `frontend/app/view/agents/sessionstime.ts`, `frontend/app/view/agents/sessionstime.test.ts`, `frontend/app/view/agents/runrailsections.tsx`, `frontend/app/view/orchestrate/peeklifecycle.ts`, `frontend/app/view/orchestrate/peeklifecycle.test.ts`, `frontend/app/view/orchestrate/dagpeekcard.tsx`, `frontend/app/view/orchestrate/dagtaskpeek.tsx`, `frontend/app/view/orchestrate/dagfinalpeek.tsx`, `frontend/app/view/orchestrate/timelinegroups.test.ts`, `frontend/app/view/agents/arcmessagerow.tsx`, `frontend/app/view/agents/shelltaskpeek.tsx`, `frontend/app/view/agents/shelltasks.ts`, `frontend/app/view/agents/shelltasks.test.ts`, `frontend/app/view/agents/agenttree.tsx`, `frontend/app/view/jarvis/petcondition.ts`, `frontend/app/view/jarvis/petcondition.test.ts`, `scripts/cdp/scenarios-transcript-arc.mjs`, `scripts/cdp/scenarios-shell-tasks.mjs`, `scripts/cdp/scenarios-brainstorm-run.mjs`, `scripts/cdp/scenarios-dag.mjs`, `scripts/cdp/scenarios-jarvis.mjs`

**What to build:** `eventTime(ts, now)` in `sessionstime.ts` gives the clock alone for today and the date with it for any other day.
These places still print a bare clock for a time that can be days old:
- a run's activity rows (`ActivityRow` in `runrailsections.tsx`) and the run peek's lifecycle rows (`rowOf` in `peeklifecycle.ts`),
  through `tsLabel` without a date
- the events under "Waited" in the transcript (`arcmessagerow.tsx`), also through `tsLabel`
- a monitor's events, its "watching since" and its "expires" (`clockTime` in `shelltasks.ts`, used in `shelltaskpeek.tsx` and
  `agenttree.tsx`). These keep their seconds for today; another day adds its date in `eventTime`'s form
- the pet's "nothing here has updated since" (`conditionLine` in `petcondition.ts`, which already gets `nowMs`)

The form with seconds goes in `sessionstime.ts` beside `eventTime`, on the same date rule, and `shelltaskpeek.tsx` and `agenttree.tsx`
import it from there. `clockTime` leaves `shelltasks.ts`, and its cases move to `sessionstime.test.ts`. `shelltasks.ts` must not import
`sessionstime.ts`: it is an input of the phone page's bundle (`pkg/remotemode/web/static/projectors.js`), so that import would change the
bundle and add an input `sync:remoteweb` does not list, and `projectors.test.js` fails on both. With `clockTime` only removed, the bundle
stays byte-identical: run `npx vitest run pkg/remotemode/web/projectors.test.js` to see it.

A time from today reads exactly as it does now, in the same width. Where the times sit in a column, the column widens only when a row
is dated, with `datedChars` as Hub's timeline does. `datedChars` counts anything longer than `HH:MM` as dated, so a
column of times with seconds must not go through it as it is: today's `HH:MM:SS` would read as dated. The timeline rail in `timelinerail.tsx` already dates itself: leave it and
`tsLabel`'s two forms alone. Check for a place this list misses (grep `tsLabel(`, `clockTime(`, `fmtClock(`) and take it in when it can
show another day with nothing on screen naming that day; rows under a day heading stay clocks.

**Acceptance:**
- table cases, with literal expected values, for each pure function changed: today, yesterday and another year
- a step each in `transcript-arc` (a Waited event from the day before), `monitor-tasks` (a monitor started the day before),
  `dag-peek` (a lifecycle event from the day before) and `jarvis-avatar-faults` (a link lost the day before) reads the date whole, not
  cut. They fail before and pass after
- the same step for a run's activity rows, in `brainstorm-run-landed`, whose `[data-brainstorm-run-rail]` draws `RunSection` and so
  `ActivityRow` (the workspace pane never does: it hides the details rail, and its Activity view is the timeline rail). The collapsed
  section shows only the newest row, so the step opens "+N more" when the dated event is an older one. It comes before the step that
  closes the brainstorm
- each new step holds at any hour, midnight included. So does `monitor-tasks` step 4, which today takes only a bare `HH:MM:SS` for events
  up to 10 minutes old and for an expiry 18 minutes ahead: near midnight those are now dated, so it accepts the dated form too

### Task 2: Search's run rows say when the run started
**Depends on:** none
**Chunk:** Search > Runs rows show no date (second half of W4-10)
**Files:** `frontend/app/cockpit/palette-items.ts`, `frontend/app/cockpit/palette-items.test.ts`, `frontend/app/cockpit/command-palette.tsx`, `frontend/app/cockpit/palette-rows.tsx`, `scripts/cdp/scenarios-palette.mjs`

**What to build:** Search > Runs lists a project's runs newest first, and two runs with the same goal cannot be told apart, since a row
shows its goal, status and project but no time. Show when each run was created (`createdts`) with `eventTime` from `sessionstime.ts`, not
the age (`2h`, `1d`) that Search's session rows show: an age does not name the day. In the row's `meta` the time comes first, then
`#project`, as `<time> · #<project>`, because that column truncates at 190px (the brainstorm rows order theirs this way for the same
reason), so a long project name is cut and the time is not. A run with no project label shows the time alone. The time is not searched.

**Acceptance:**
- `runRows` table cases: a run from today, one from another day, and one with no project label
- a `palette-actions` step in the Runs scope: the row of a run created on an earlier day shows its date whole beside its project. It
  fails before and passes after

### Task 3: Holding Enter on the comment count opens the list once
**Depends on:** none
**Chunk:** Code: Enter held on the comment-count button flips the comment list open and closed (read in code, not reproduced)
**Files:** `frontend/app/view/code/codeagentpicker.tsx`, `frontend/app/view/code/codereviewbar.tsx`, `frontend/app/view/code/codepathbar.tsx`, `scripts/cdp/scenarios-code-handoff.mjs`

**What to build:** The comment-count button in Code's review bar toggles its list on click, and a held Enter repeats the click, so the
list should open and close on every key repeat. It was found by reading: show it happening first with real repeated key events
(`code-handoff` already holds keys this way for Alt+Shift+M). If it does not happen, change nothing, keep the step as the proof and say
so. Otherwise a held Enter opens the list once and leaves it open, and a second press closes it.

The bar's Send review button and the path bar's Send to agent button toggle on click too, but opening their list moves the focus to its
first row, where `onListKeyDown` in `codeagentpicker.tsx` already drops Enter's repeats, so they may not show the fault. Check both. The
fix lives once, in `codeagentpicker.tsx`, which both bars already import, and every button that shows the fault uses it; a button that
does not show it stays as it is. The focus goes where it goes now, and nothing is typed into the open file.

**Acceptance:**
- a `code-handoff` step holds Enter on each of the three buttons, sampling after every repeat: the list opens once and stays, nothing is
  sent, and the file is unchanged. It fails before and passes after for each button that shows the fault; the report names which did
- the same step, for the comment count only, presses Enter a second time after the release: the list closes. Do not check that on the two
  agent lists, where a second Enter picks the focused row and sends
- the steps already in `code-handoff` pass unchanged

### Task 4: A scenario that creates a run waits as long as the app does
**Depends on:** none
**Chunk:** Creating a run can fail while git adds its worktree on a busy machine (exit 1 after 'Preparing worktree'); likely the 10 s gitTimeout in pkg/gitinfo, not confirmed; makes diff-comments step 11 flaky
**Files:** `scripts/cdp/attach.mjs`, `scripts/cdp/attach.test.mjs`, `scripts/cdp/scenarios-hub-shared.mjs`

**What to build:** `diff-comments` step 11 failed now and then because its `createrun` failed while `git worktree add` ran. The chunk's
guess at the cause looks wrong. A run's tree is added by `addWorktree` in `pkg/orchestrate/worktree.go`, under the rpc call's own
deadline, not under `gitTimeout` in `pkg/gitinfo`. The app and `wsh runs start` give `createrun` 180 s (`CREATE_RUN_TIMEOUT_MS`,
`runsStartTimeoutMs`), while `h.rpc` in `scripts/cdp/attach.mjs` passes no timeout, so the server cancels it at its 5 s default and git is
killed partway. Confirm that first, by making the add slow in a scratch repo of your own (a `post-checkout` hook that sleeps 8 s is
enough) and creating a run through `h.rpc`: it should fail with that message, and pass with the app's timeout.

If it is confirmed, `h.rpc` gives `createrun` the app's 180 s unless the caller passes a timeout, with the constant's origin named in a
comment, and `CREATE_TIMEOUT_MS` in `scenarios-hub-shared.mjs` goes if it is then redundant. No other command's rpc timeout changes.

That alone still fails past 30 s: `h.rpc` awaits the call inside one `Runtime.evaluate`, and `connect().send` rejects every CDP command
after `CMD_TIMEOUT_MS` (30 s), which cuts a caller's own longer timeout (60 s, 120 s) the same way. So the evaluate that carries an rpc
gets a CDP deadline above that rpc's timeout, with enough margin that the rpc's own error arrives first. Every other CDP command, and an
rpc whose timeout is under 30 s, keeps the 30 s.

If the cause is not confirmed, find the real cause and report it; change product code only for a fault a user can meet.

**Acceptance:**
- the report gives the slow-add result before and after, for an 8 s hook and for one that takes the add past 30 s (35 s is enough): the
  second is what shows the CDP deadline
- a dropped socket still rejects a pending rpc at once, and the rpc deadline does not change that
- `diff-comments` passes, step 11 included
