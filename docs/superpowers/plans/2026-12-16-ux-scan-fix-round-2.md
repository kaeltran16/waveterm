# UX scan fix round 2: three small defects left in what this run built

The final stage passed on 455164fcf. These are leftovers of tasks 3, 4 and 5 of this run, found by their workers and by the lead. The
tasks share no files. Keep each change to what is named here.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Verify:** `node scripts/verify.mjs ./pkg/gitinfo`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs transcript-arc monitor-tasks brainstorm-run-landed dag-peek jarvis-avatar-faults palette-actions code-handoff diff-comments`

To run the app: `ARC_FINAL_OUT=<mktemp dir> node scripts/cdp/final-verify.mjs <scenario>`, one run at a time, and only with at least 6 GB
of physical memory free. Wait at most 45 minutes for that. If it does not come, or the system stops a run for low memory, commit and list
what was not seen under Not verified. Stop only an app your own run started, by PID. A step waits on a condition with a deadline, never
a fixed sleep.

### Task 1: A fetch whose first git call times out is an error, not "not a repository"
**Depends on:** none
**Files:** `pkg/gitinfo/gitinfo.go`, `pkg/gitinfo/remote_test.go`

`Fetch` (`pkg/gitinfo/gitinfo.go`) has the fault 62851b67a fixed in `Push`: any error from `rev-parse --is-inside-work-tree` returns
`IsRepo: false` with no failure. `runFetch` (`frontend/app/view/agents/gitremotestore.ts`) does not read `isrepo`, so a fetch that timed
out there ends with no failure shown, as if it had worked. An error from `Fetch` already shows there as a failed fetch.

**What to build:** in `Fetch`, an error from that call that `gitFault` calls a fault returns `describeGitError`, written as `Push` does it.
Git answering "not a repository" still returns `IsRepo: false` and no error. Leave every other caller of `--is-inside-work-tree` alone:
they read, they do not act, and the lead is recording them as an open issue.

**Acceptance:**
- A test beside the hang tests in `remote_test.go` cuts `Fetch` short at `--is-inside-work-tree` with the existing `cutShortAtHang`, and
  expects an error. Join it to an existing table if that stays simple. It fails before the change and passes after: show both.
- `go test ./pkg/gitinfo -run 'TimedOutGit|TestFetch|TestPush' -count=2` passes, with `TestFetchNotARepo` unchanged.

### Task 2: Holding Enter on an agent list's button closes the open list once
**Depends on:** none
**Files:** `frontend/app/view/code/codereviewbar.tsx`, `frontend/app/view/code/codepathbar.tsx`, `scripts/cdp/scenarios-code-handoff.mjs`

Task 3 of this run stopped a held Enter on the comment count from toggling its list. Its worker read, but did not reproduce, a second case.
With the Send review or Send to agent list already open, Shift+Tab can bring the focus back to its button. Holding Enter there closes the
list, the close can leave the focus on that same button, and the next auto-repeat opens it again.

**Reproduce it first**, on the unchanged code, with a step in `code-handoff` next to the one named "holding Enter on each list's button
opens its list once ...". It opens each list, moves the focus back to its button with real Shift+Tab presses, holds Enter with
auto-repeats, and checks that the list ends closed, opened no second time, and that nothing was sent. Each check samples after every repeat,
as that step does.

**If it reproduces:** put the exported `dropHeldEnter` (`codeagentpicker.tsx`, unchanged) on the buttons that show it, as the comment count
has it. Opening either list by holding Enter still works as the existing step checks.
**If it does not reproduce:** change no product code, keep the step, and say so in the report.

**Acceptance:** the new step fails before the change and passes after, or passes on the unchanged code if the fault is not real. Every
existing `code-handoff` step passes unedited.

### Task 3: The last two scenarios that create a run wait as long as the app does
**Depends on:** none
**Files:** `scripts/cdp/scenarios-stopped-agents.mjs`, `scripts/cdp/scenarios-runs.mjs`

Since task 4 of this run, `h.rpc` gives `createrun` the app's 180 s unless the caller passes its own timeout. Two scenarios pass a shorter
one: `START_RPC` (60 s) in `scenarios-stopped-agents.mjs` and `RSD_CREATE_RPC` (120 s) in `scenarios-runs.mjs`.

**What to build:** neither passes a timeout to `createrun` any more. `RSD_CREATE_RPC` then has no use and goes, with its comment. `START_RPC`
stays for the other calls that use it (`createchannel`, `dagsubmit`, `cancelrun`), and its comment says what it still covers.

**Acceptance:** `npx eslint` is clean on both files. The `stopped-agents` scenario passes: run it, since Final does not. For the
`scenarios-runs.mjs` edit, run the scenario that holds that `createrun` call. A step that fails for a reason this edit did not cause is
listed under Found not fixed with its output, and is not fixed here.
