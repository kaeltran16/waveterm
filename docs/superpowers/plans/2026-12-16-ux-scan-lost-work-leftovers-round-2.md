# UX scan, lost work: what the five leftovers left behind

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac

A fix round of run 6bf15604 for the open issues its workers reported in files the run changed: an open diff comment
box that stays behind when its lines move, and two existing scenario steps that read the page before it settled. The
steps the run already passed must keep passing. Read `docs/reference/cdp-verification.md` before running a scenario.

How a worker runs a scenario: one at a time, with
`ARC_FINAL_OUT=<a fresh mktemp -d> node scripts/cdp/final-verify.mjs <scenario>`, and at least 6 GB of memory free.
Wait for memory at most 45 minutes, else commit and say under Not verified what did not run. Do not wait for other
final-verify runs to end: it queues for a build slot itself. "The page did not boot within 120s" before any step was
seen twice in this run while the machine was busy, and later runs booted: rerun once before suspecting the change.
Stop only an app your own run started, by PID.

### Task 1: An open comment box follows its lines when the file changes
**Depends on:** none
**Files:** `frontend/app/view/agents/diffcomments.ts`, `frontend/app/view/agents/diffcomments.test.ts`, `scripts/cdp/scenarios-files.mjs`

**The defect.** On the Diff surface a saved comment is found again by its quoted lines on every load of the open pair
(`relocateComments`, called from an effect in `diffpane.tsx`), so it moves with its code. An open box is not: its
draft in `commentDraftsAtom` keeps the line numbers it was opened on. When an agent adds lines above while the reader
types, the box and its line marks sit under other code, its title names the wrong lines, and commenting on the right
lines opens a second box. Typed boxes now stay open while others are opened, so this is met more often than before.
It was found by reading the code, so reproduce it first with the new step below.

**What to build.** On the same load, the drafts of that source, path and pair are found again the way saved comments
are, on their own side's text, by the existing `relocate` matching (nearest exact match of the quote). Rules:
- A draft whose quote is found elsewhere takes the new start and end. Its id, note, opened note, Esc state and
  `touched` do not change, so moving a box never moves the focus.
- A draft whose quote is not found, the emptied file included, stays exactly as it is, open and with its text. It is
  never marked lost and never dropped. Once added it is an ordinary comment and the next load treats it as one.
- This also runs for a source with no saved comments: `relocateComments` returns early there today.
- An edit of a saved comment moves as its comment does, so its title names the moved lines.
- When nothing moved, `commentDraftsAtom` keeps the same value, since this runs on every poll. Drafts are still not
  written to storage.

`reconcile` in `mountCommentLayer` already moves a zone whose line changed without remounting it, so the box should
keep its focus and caret; no change is expected in `diffcommentlayer.ts`, `diffcommentcard.tsx` or `diffpane.tsx`. If
one proves necessary, make it and say why in the report.

**Also in this scenario file: step 10b of `diff-comments`.** It reads the stored batch once, right after the launch
returns a tab id, but the app clears the batch only after it has loaded the new tab, so `batchGone` was false in one
of three runs. Wait for the agent's batch to be gone with a deadline (the scenario's `until`), then judge the step as
it does now. What the step asserts does not change.

**Acceptance.**
- Unit tests in the existing `relocateComments` group of `diffcomments.test.ts`: a draft moves with inserted lines,
  with no saved comment in the source, and its other fields are unchanged; a draft whose lines are gone, and one on an
  emptied file, stay as they were; a draft on another pair, path or source is left alone; the atom keeps its value
  when nothing moved.
- A new `diff-comments` step: with text typed in an open box and the caret in it, the file gets lines added above on
  disk; on the next poll the box sits under its moved lines, its title names them, and it still holds its text and the
  focus. Run it against the old code once to see it fail. Place it so the steps after it see the file, cards and
  boxes they see today (step 6 rewrites the same file, and steps 8 to 10b count on its line numbers and comments).
- `diff-comments` passes whole, apart from the known failure below.

**Known failure, not part of this task.** Step 11 fails now and then because the scenario's `createrun` fails while
git adds the run's tree ("Preparing worktree", exit 1). That is Go code this run does not touch. If only step 11 fails
with that error, rerun once and report it; do not change the step.

### Task 2: The terminal peek step waits for all its lines
**Depends on:** none
**Files:** `scripts/cdp/scenarios-agent-rendered.mjs`

The `agent-rendered` step "rendered: terminal peek" failed in one of four runs in the first round. It waits only until
the peek card has its label, sleeps `FOLD_MOTION_MS`, then reads the rows once. On a busy machine only one of the six
lines had been drawn when the step read them.

**What to build.** Wait until the card shows the rows the step expects (the last `PEEK_MAX` of `TRUST_ROWS`, trimmed as
the assertion trims them) with the step's usual deadline, then let the card finish growing and read it as today. Name
the expected rows once and use them in both the wait and the assertion. What the step asserts does not change: a peek
that never shows all six lines must still fail it, with what it saw in the output. Other steps stay as they are.

**Acceptance.** `agent-rendered` passes whole. To show the wait matters, make the step write its rows with a short
delay between them in a scratch edit, see the old read fail and the new one pass, and do not commit that edit.
