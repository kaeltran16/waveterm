# Hotkey rethink, chunk 5 of 6: fix round 1

The final stage found one defect: plan decision 4 says the spec's "Ctrl+Shift+B" section records the Terminal
exception for `c`, but that spec edit never reached the run branch. The code is correct and stays as it is.

### Task 1: Record the `c` exception in the spec's Ctrl+Shift+B section
**Depends on:** none
**Files:** `docs/superpowers/specs/2026-12-10-hotkey-rethink-design.md`

**What to build:** in `docs/superpowers/specs/2026-12-10-hotkey-rethink-design.md`, section "### Ctrl+Shift+B", the
bullet that begins "**Brainstorm, canvas and judge each have a letter, in both views:**" ends with "Why: without the
chord the judge had no key." Append these two sentences to that bullet, as continuation lines at the same two-space
indent, wrapped to the file's line width:

"Exception: in Terminal an agent with a brainstorm never shows its canvas, so `c` stands down there; its boards open
in the canvas window through the brainstorm's `o`. Why: a canvas center beside a brainstorm would be a new feature."

No other line of the spec changes, and no code changes: `canvas()` in `bindings.ts` already returns null in Terminal
for an agent with a brainstorm.

**Acceptance:**
- the spec's Ctrl+Shift+B section states the exception above, and `git diff` of the task touches only that bullet
- the existing scenario steps for `c` (in `workspace-brainstorm-canvas`) stay green in Final; no new step, since
  nothing visible changes
