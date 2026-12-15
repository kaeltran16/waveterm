# UX scan, fix round: checks that hold at any hour and on a busy machine

The final stage of `docs/superpowers/plans/2026-12-15-ux-scan-wrong-info.md` passed 245 of 250 steps on 44c575c32. The app was right in all
five failures that follow; the checks were not. Four ran between 00:05 and 00:14, when a fixture time some minutes back fell on the day
before. The fifth started while an earlier read was still running. Two Go tests fail in every full run of their package and pass
when rerun alone. This round fixes those, two checks of the same Final that failed for workers, and one gap a worker found in Usage.

The evidence is in `C:/Users/kael02/AppData/Local/dev.arc.app/data/final-shots/50cc186c-2f3f-4dca-8449-a3df0890a6d7/1/`: `shots.json` has
every step with its detail, `waveapp.log` the app's log. Line numbers are from 44c575c32 and may move: find the named symbol.

The machine is shared and often out of memory. Run one scenario app at a time. If the system stops a run for low memory, wait until
5 GB is free and run it once more; if it is stopped again, finish and list it under Not verified. Never stop another session's processes.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Verify:** `node scripts/verify.mjs ./pkg/wstore ./pkg/wshrpc/... ./pkg/agentsessions ./pkg/jarvisstate`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs workspace-run sessions-list hub-runs palette-actions project-overview agent-rendered boards-ask cockpit-launch-stays hub-timeline hub-layout conductor-tab auto-tile judge-verdict judge-card agent-tree palette-review-fixes`

### Task 1: The clock checks pass at any hour
**Depends on:** none
**Files:** `scripts/cdp/scenarios-shared.mjs`, `scripts/cdp/scenarios-boards-ask.mjs`, `scripts/cdp/scenarios-conductor-tab.mjs`, `scripts/cdp/scenarios-hub-timeline.mjs`, `scripts/cdp/scenarios-hub-layout.mjs`, `scripts/cdp/scenarios-hub-runs.mjs`, `scripts/cdp/scenarios-workspace-run.mjs`, `scripts/cdp/scenarios-auto-tile.mjs`, `scripts/cdp/scenarios-judge.mjs`

**What to build:** Four steps failed because they accept only a bare `HH:MM` for a fixture time set some minutes or hours before now, and the app
rightly names the day once that time is yesterday's:

- `boards-ask` steps 4 and 14: the cards and the facts read "15 Dec" (`talkTime` in `boardtalkmodel.ts`: the clock today, else day and month)
- `conductor-tab` "main": the parked card reads "since Dec 15 23:43"
- `hub-timeline` "paused-yesterday": the two parked entries read "Dec 15 23:49" and "Dec 15 23:44"

A check computes the text it expects from the fixture's own timestamp and compares it whole. `timeText(ts)` in `scenarios-shared.mjs` already
does that for `eventTime`; Boards needs its own counterpart of `talkTime`, kept in `scenarios-boards-ask.mjs`, its only user. Do not widen a pattern to
accept any date, since that would pass a wrong one. A time the page stamps itself (a board's `created`, an answer fed during
the step) is compared with the timestamp the page holds for it.

Then go through every other clock check in the scenarios Final names and fix the ones with the same fault, in both directions: a time
some minutes back read just after midnight, and a time ahead, such as "wakes" 25 minutes on, read just before it. Known places to
read: `HHMM` throughout `boards-ask`; `wakes` in `conductor-tab`; `latest`, "Since you looked" and the rows of today in `hub-layout`; "merged" and "answered by
the lead" in `workspace-run`. A step whose subject is a list of only today's times (the clock column that does not widen) sets its times with
`dayTime(0, ...)` so they are today's at any hour. The app's code does not change: if a step shows the app wrong, report it.

**Acceptance:**
- the four named steps pass, and each still fails when the app's text is wrong by a minute or by a day
- the changed scenarios pass with the local time at 00:05 to 00:15 and again at 23:40 to 23:55. To get those hours at any time of day, give the page a
  time zone with CDP `Emulation.setTimezoneOverride` and the scenario's process the same one in `TZ` (`Etc/GMT+N` and `Etc/GMT-N` shift by whole hours); this is
  a local edit for the check and is not committed. If the override does not take, say so and show the hours by another way
- the report lists each clock check that was read and left as it was, with why it holds

### Task 2: Two checks wait for what they read, and a locked temp folder does not end a scenario
**Depends on:** none
**Files:** `scripts/cdp/sessions-page-fixtures.mjs`, `scripts/cdp/project-overview-history.mjs`, `scripts/cdp/project-overview-branches.mjs`, `scripts/cdp/scenarios-project-overview.mjs`, `scripts/cdp/scenarios-sessions.mjs`, `scripts/cdp/scenarios-code-kit.mjs`, `scripts/cdp/scenarios-agent-rendered.mjs`

**What to build:** Three faults in the checks, none in the app.

1. `project-overview` "history: loading shows skeleton lines while the archive read is held" failed with `{"skeleton":true,"loaded":false}`: the rows did not come back
   within 5 s of the release. The likely cause, to confirm first: `loadSessionsArchive` (`sessionsarchivestore.ts`) runs one load at a time, and a call
   during a load only asks for a re-run. A real archive read left over from an earlier mount of the region was still running (the log has session reads timing
   out at 00:10:53 and 00:11:29), so the held read was not the one in flight and the release freed nothing. `holdArchiveRead` promises to hold the next
   read, so it waits for any load in flight to end before it installs the hold. Confirm by making the real read slow in the page (a wrapper that
   waits 10 s, not committed): the step fails before the fix and passes after. If the cause is another, fix that one and say what it was.
2. `project-overview` sometimes ends with 0 steps on "EPERM, Permission denied": `removeCodeRepo` (`scenarios-code-kit.mjs`) throws when Windows still holds a handle on
   the temp folder, and `dropProject` in the branches region calls it in the middle of the run. It was seen in 3 of 5 runs, and 20 retries did not get past
   it. A folder that cannot be removed is no finding about the app: after a few short retries, `removeCodeRepo` prints the folder it left and why, and
   returns, as `final-verify.mjs` does for a store still held. Errors other than a held handle (EPERM, EBUSY, ENOTEMPTY) still throw.
3. `agent-rendered` "rendered: exited" reads the block's status once, right after Restart Claude, and failed on the base with `shellprocstatus` "init" where it expects "running".
   It waits for "running" with a limit, and still fails when the status never gets there or the start time does not move.

**Acceptance:**
- `project-overview`, `agent-rendered` and the `scenarios-sessions.mjs` scenario that uses `holdArchiveRead` pass; step 1 is seen failing with the slow read before the fix and passing after
- with a handle held open on the temp folder (a process whose working directory is in it), `project-overview` runs all its steps and prints the folder it left

### Task 3: The config tests clean up after themselves, and Usage names a run's project by its channel
**Depends on:** none
**Files:** `pkg/wshrpc/wshserver/projects_test.go`, `pkg/wshrpc/wshserver/usagesessions.go`, `pkg/wshrpc/wshserver/usagesessions_test.go`

**What to build:** Two parts.

1. `TestRecentSessionsNameTheRegisteredProject` and `TestLinkSessionsToRunsNamesTheProject` fail in every full run of `pkg/wshrpc/wshserver` and pass alone, so Verify calls them flaky. The cause is in
   `projects_test.go`: three tests set `wavebase.ConfigHome_VarCache` to their own temp folder and never put it back, so later tests write `projects.json` into a deleted folder ("The
   system cannot find the path specified"). They use the package's `withConfigHome` helper, which restores it.
2. Sessions, the Agent tree and Hub now file a run under the project of its channel, but Usage still takes it from the run's own `ProjectPath` (`link` and
   `linkBrainstormSession` in `usagesessions.go`). A run in an initiative's tree that has been removed may then count under that tree's folder. This was read in the code and not
   reproduced: write the failing test first. If it fails, `Project` is the run's channel's project path, falling back to today's rule when the channel is gone or has no
   path. If the test passes on today's code, keep it, change nothing else and say so.

**Acceptance:**
- `go test ./pkg/wshrpc/wshserver -count=1` passes whole, with no rerun; the report gives the failing output from before the fix
- the Usage tests gain a case for a run whose initiative tree is gone and whose channel is the project's, and one for a run whose channel is gone
