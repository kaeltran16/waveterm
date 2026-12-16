# UX scan triage C/G/H: final stage fix round 2

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-16-ux-triage-c-g-h-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/jarvisstate ./pkg/jarvis ./pkg/agentsessions ./pkg/conductor ./pkg/wshrpc/wshserver`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs hub-timeline conductor-tab auto-hub needs-you brainstorm-mode cockpit-thumbs settings-headless transcript-base rendered-bs-rows agent-rendered hub-layout plan-review-light diff-comments hub-waiting auto-tile workspace-run motion-dag-peek dag-peek`

Round 2 of the final stage passed 385 of 388 steps on bbb53ca. All three failures are `diff-comments` and share one
cause: step 9a's third comment, on `src/retry/legacy.go`'s removed lines 1-3 in the split view, never landed
(`onAgent: [true, true, false]`), so the bar read 2 comments in 1 file (9a), no card sat on legacy.go after the refused
send (9c), and the sent prompt lacked the legacy.go comment (9d). The same steps passed in round 1 on 54e2958.

The shot `cdp-shots/diff-comments-live-working.png` in
`C:/Users/kael02/AppData/Local/dev.arc.app/data/final-shots/58f30ae3-8058-4539-9f72-2d448289e017/2` shows the draft
titled "Comment on removed lines 2-3", not 1-3, with the machine at 96% CPU: the drag from line 1 to line 3 selected
from line 2. `commentOnRange` then waits 3 s for the title "Comment on removed lines 1–3", which never comes, and
returns false. The lead reads this as a timing fault in the scenario, not the app: before the drag, step 9a's split
view is reached with a fixed `pin(2000)` plus `sleep(500)` and a `toggleSplit()`, then `selectLines` reads line 1's box
(`settledLineBox`) and line 3's box once, so a layout still moving under load moves line 1 out from under the drag's
start. If the worker finds the app at fault instead (the editor selecting the wrong lines from a correct drag), it
reports that and changes no app code: one final round is left after this one.

Bounds as in the run's plan: touch no file outside the Files line; no app code changes; one isolated app at a time
(`ARC_FINAL_OUT=<mktemp dir> node scripts/cdp/final-verify.mjs <scenario>`), only with 6 GB free; waits on a condition
with a deadline, never a fixed sleep; no stress loop.

### Task 1: diff-comments' removed-lines comment selects the lines it names under load
**Depends on:** none
**Chunk:** Two scenario checks failed once at 100% CPU and passed alone: diff-comments start (30 s page wait after a reload), hub-waiting 'tray acts' (2 s wait)
**Files:** `scripts/cdp/scenarios-files.mjs`
- `commentOnRange` checks that the draft it opened names the range it was asked for. When the draft's title names
  another range, it cancels that draft (Esc or its Cancel, as the scenario already does elsewhere), waits for the draft
  to close, and selects again, up to a small named number of tries within a deadline. It returns false only when no
  try opens the right title. Every caller of `commentOnRange` gets this, so step 5's split-view comment is covered too.
- Before step 9a's removed-lines comment, replace the fixed `sleep(500)` after `pin(2000)` with a wait, with a
  deadline, until the split view's original side has line 3's box and two reads of line 1's and line 3's boxes agree
  (the `settledPlus` pattern). Do the same for the matching split toggle near step 5 if it also uses a fixed sleep.
- Proof: `diff-comments` passes all 23 steps 3 times back to back, one run beside `task check:ts`. Say in the report
  whether any try needed a second selection (log it in the step's detail, for example `tries`), so the next reader can
  see whether the retry ran.
