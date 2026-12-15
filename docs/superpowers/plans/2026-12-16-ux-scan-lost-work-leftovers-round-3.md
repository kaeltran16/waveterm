# UX scan, lost work: Send to agent and the comment list never show together

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac

The last fix round of run 6bf15604, for the one open issue left in the feature it changed. The steps the run already
passed must keep passing. Read `docs/reference/cdp-verification.md` before running a scenario.

How a worker runs a scenario: one at a time, with
`ARC_FINAL_OUT=<a fresh mktemp -d> node scripts/cdp/final-verify.mjs <scenario>`, and at least 6 GB of memory free.
Wait for memory at most 45 minutes, else commit and say under Not verified what did not run. Do not wait for other
final-verify runs to end: it queues for a build slot itself. "The page did not boot within 120s" before any step was
seen twice in this run while the machine was busy, and later runs booted: rerun once before suspecting the change.
Stop only an app your own run started, by PID.

### Task 1: Opening the comment list or Send to agent closes the other
**Depends on:** none
**Files:** `frontend/app/view/code/codepathbar.tsx`, `frontend/app/view/code/codereviewbar.tsx`, `frontend/app/view/code/codereviewstore.ts`, `frontend/app/view/code/codeagentpicker.tsx`, `scripts/cdp/scenarios-code-handoff.mjs`

**The defect.** Code has three lists: Send to agent (`SendToAgent` in `codepathbar.tsx`, its own `open` state), and the
review bar's comment list and send list (one shared value, `codeReviewOpenListAtom`). The bar's two close each other,
and Send to agent closes when the review's send list opens (`codeReviewSendOpenAtom`). Nothing links Send to agent and
the comment list. Each list's backdrop stops a click on the other's button, but the keyboard reaches it: with Send to
agent open, move the focus to the comment-count button and press Enter, and both lists are open; from the code, the
same holds the other way round. This was found by reading the code, so reproduce both directions with real keys first.
If a direction cannot be reached from the keyboard, say so in the report and leave its code alone.

**What to build.** At most one of the three lists is open, whichever opened last.
- Send to agent closes when either of the review's lists opens, and opening Send to agent closes the review's open list.
- Prefer driving this from the one value that already says which review list is open. If `codeReviewSendOpenAtom` then
  has no reader, remove it.
- The note typed in Send to agent survives its list being closed this way, as it survives Esc today.
- The focus rules stay as they are: a list that replaces another takes over its opener, so the focus never goes to a
  closed row or is lost to the page body; a comment list opened from its button leaves the focus on that button. Esc
  then closes the one open list. Enter held down while opening a list must not type into the file.
- Touch `codereviewbar.tsx` and `codeagentpicker.tsx` only if the fix needs it.

**Acceptance.**
- A new `code-handoff` step, using real key presses: with Send to agent open and a note typed, the comment list is
  opened from its button by keyboard; only the comment list shows, and Esc closes it with the focus on a live element,
  not the page body. Then the other way round, if it can be reached: with the comment list open, Send to agent is opened
  by keyboard, only its list shows, and it still holds the note. Run the step against the old code once to see it fail.
- The step clears the note and leaves both lists closed, so the steps after it start from what they see today.
- `code-handoff` passes whole, its existing steps unchanged.
