# UX scan, lost work, fix round: three Final steps that raced the app

A fix round for `docs/superpowers/plans/2026-12-15-ux-scan-lost-work.md`. Its Final passed 166 of 169 steps on a03d736b0,
with the machine at 100% CPU from other sessions. The three failures are below with the cause read off the round's output
(`C:/Users/kael02/AppData/Local/dev.arc.app/data/final-shots/67dda031-7860-43af-945b-dc3f73852a5f/1`: `shots.json` has every
step's detail, `waveapp.log` the window errors, `cdp-shots/` the screenshots). Each is the scenario acting or reading
before the app was ready, not the product losing anything.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Verify:** `node scripts/verify.mjs ./pkg/agentask ./pkg/wshrpc/wshserver`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs workspace-file rendered-bs-question boards-ask diff-comments code-handoff dag-lifecycle agent-rendered`

### Task 1: The scenario steps wait for the state they act on
**Depends on:** none
**Files:** `scripts/cdp/scenarios-agent-rendered.mjs`, `scripts/cdp/scenarios-dag.mjs`, `scripts/cdp/scenarios-files.mjs`, `scripts/cdp/scenarios-workspace-file.mjs`

**What to build:** Make each step below wait on a condition in the page, with a deadline, in place of acting at once or after a fixed
sleep. What a step expects stays as it is: no check is dropped or loosened, and a step whose state never comes still fails.
Use the helpers the files have (`polishWaitFor`, `wait`, `until`, `settledLineBox`).

1. `agent-rendered`, "rendered: ask after a reload". It failed with the tree reading `asking` and the live roster holding the
   ask, but no card and the header `idle`. The screenshot (`agent-rendered-33-ask-reloaded.png`) shows why: agent X is
   focused, not A. `focusAgent` runs right after `h.reload()`, before A is in the roster, so `AgentSurface` falls back to the
   first agent it has and writes that one to `focusIdAtom`. Wait until A is in the tree, then focus it, and check that A is the
   agent in the header before reading the card. Report the focused agent in the step's detail.

2. `dag-lifecycle`, "6. Escape -> modal closes". The step sends Esc, sleeps 300 ms and reads once, while the modal's exit
   animation alone takes 280 ms (`MOTION.durExit`). Wait for the modal to be gone. Send Esc once only, so a lost Esc still fails.
   The same file has two more waits that failed for the first round's Task 3 on a loaded machine: 5d reads 300 ms after its Esc
   (wait for the selection and the peek to clear, then check the modal is still open), and step 5 gives up on the run's
   session row after 15 s (allow 30 s) and reads the opened modal after a fixed 1200 ms (wait for its nodes and heading).

3. `diff-comments`, "11. a run source that has not landed". The run opened and the `+` was on line 4, but no draft opened.
   The click missed the `+`: a click that lands on it logs one `className.includes is not a function` window error (from
   Monaco, the `+` is an svg), and the log has 7 of them for the 7 such clicks before step 11 and none for step 11. The likely reason is
   that the row moved between measuring and clicking: the removed line 4 is drawn above the added one once the diff is
   computed, and step 10b's launch leaves the Diff surface, so step 11 opens on a fresh editor. Confirm it first by recording the `+`'s
   place when measured and when clicked. Then have the shared helper (`plusOn`, used by every `+` click) return only once
   the line and the `+` hold still and sit on the same row. Do not click again after a miss: a `+` that takes a click and
   opens nothing is a product bug the step must show. If the `+` was hit after all, or the cause is in the product, stop
   and ask the lead with what you recorded.

4. `workspace-file`, the first step (a click on path:line). It passed in this round but failed once for the first round's
   Task 1: Monaco's first load took longer than the 10 s wait, and every field was right 0.7 s later. Give that first load 30 s;
   the other steps keep their 10 s.

Each fix must be seen to matter. A loaded machine is not needed for that: slow the page itself with
`h.cdp("Emulation.setCPUThrottlingRate", { rate: … })` around the step, or delay the state it waits for, and show the old
step failing and the new one passing. Remove that aid before committing. Where neither brings the old failure back, say so in the report.

Run the app with `ARC_FINAL_OUT=<mktemp dir> node scripts/cdp/final-verify.mjs <scenario...>`, one run at a time, and start one
only with at least 6 GB of physical memory free. If the system stops a run for low memory, do not start another: commit, and list
what was not seen under Not verified. Stop only an app your own run started, by PID.

**Acceptance:**
- `agent-rendered` "rendered: ask after a reload" passes with A named as the focused agent in its detail
- `dag-lifecycle` 5, 5d and 6 pass, and Esc is sent once in each of 5d and 6
- `diff-comments` 11 passes, and so does every earlier step that clicks a `+` (1, 4b, 4c, 9a, 10)
- `workspace-file` passes in full
- one run of the four scenarios together, on the finished code, with every step passing
- `git diff` touches only the files above
