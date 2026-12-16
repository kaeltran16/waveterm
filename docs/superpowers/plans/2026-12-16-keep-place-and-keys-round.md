# Keep the user's place, and the keys: fix round

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-15-conductor-close-stop-and-keys-design.md` (build its section "Keys" only; the rest is on main)
**Verify:** `node scripts/verify.mjs ./pkg/remotemode`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs transcript-cursor pane-side agent-rendered note-tab workspace-file code-peek jobs search-fields agent-keys cockpit-keys-on-arrival agent-tree agent-queued transcript-live code-handoff code-jumps boards-workspace rendered-bs-question auto-new footer-keys`

The open issues from the run's tasks that a worker can fix in what the run built. Main is merged into the branch
already (7f325c3), so the final stage checks the screens on what lands.

## Lead's decisions for this round

1. **A compare left on in Diff no longer holds Esc anywhere but Diff.** Today it holds Esc on Hub, Sessions, Usage,
   Code and Boards (`ESC_PAST_COMPARE` in bindings.ts; the code comment says only that it "has always" done so), so
   after `g c` from a compare, Esc does nothing, against plan decision 4 (a key switch remembers where it came from
   and Esc walks back). Esc now goes back on every deep surface whatever the compare holds; the compare stays on,
   and on Diff `files:exit-compare` still takes Esc first by layer.
2. **The Code tree's hovered row no longer looks like its cursor row** (W3-23). t-12 found the finding does not
   reproduce as a wrong cursor: the cursor sits on the opened file. But the hovered row and the cursor row share
   `bg-accent/10`, so a resting pointer reads as a second cursor, which matches the scan's shot (two rows lit, the
   tester reading the other one as the cursor). Hover takes `hover:bg-surface-hover`, the hover the app uses most;
   the cursor keeps `bg-accent/10`. No new token.
3. **A footer chip shows only where its key acts**, which t-10 left open for the board and for lists: `d` shows on an
   Idle name where it does nothing, an empty board shows all four board chips, and a list's `↑↓` shows on an empty
   list. Each `when()` becomes false where its `run()` would decline, per t-10's rule.

## Rules for every task

A UI change gets a scenario step that fails before and passes after; pure logic gets a table row in the existing
table. One app run at a time, with 6 GB free, and steps that wait on a condition with a deadline. Keep
`docs/keyboard-shortcuts.md` in step with bindings.ts, and register any atom a `when()` reads in `whenstate.ts`.
Another run builds beside this one on job quoting, permission-mode picks, the folder-trust prompt and a few Hub and
initiative rows: leave those alone. No test touches the user's installed Arc, its store, its processes or
`~/.claude.json`.

### Task 1: Esc goes back past a compare left on
**Depends on:** none
**Model:** claude-sonnet-5-5
**Chunk:** Keyboard: scroll the transcript and pane, and fix the keys that mislead
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `frontend/app/store/keybindings/whenstate.ts`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-agent-keys.mjs`

Decision 1. `escapeNavigates` stops reading `compareOnAtom`; drop `ESC_PAST_COMPARE` and the comment that explains
it. The equivalence row "compare left set on Hub: Escape stays put" asserts the behaviour this replaces, so it
becomes the row that Escape goes back. `compareOnAtom` stays in `whenstate.ts`, since Diff's own bindings read it;
update its comment there.

**Acceptance:**
- With a compare on in Diff, `g c` then Esc lands back on Diff with the compare still on; a second Esc there exits
  the compare (scenario step in `agent-keys`, failing on the base).
- With a compare on, Esc on Hub, Sessions, Usage, Code and Boards goes back (table rows).

### Task 2: The Code tree's hover is not a second cursor
**Depends on:** none
**Model:** claude-sonnet-5-5
**Chunk:** Stop losing the user's place
**Files:** `frontend/app/view/code/codetreepane.tsx`, `scripts/cdp/scenarios-code-jumps.mjs`

Decision 2.

**Acceptance:**
- In the `code-jumps` step that opens `test/stats.test.js` from Diff, with the pointer resting on another tree row,
  the hovered row's computed background differs from the cursor row's, and only the cursor row carries
  `aria-selected` (fails on the base, where both read the same).

### Task 3: No chip for a board or list key that does nothing
**Depends on:** Task 1 (both edit bindings.ts and the docs)
**Model:** claude-sonnet-5-5
**Chunk:** Keyboard: scroll the transcript and pane, and fix the keys that mislead
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `frontend/app/store/keybindings/whenstate.ts`, `frontend/app/view/agents/usecockpitkeyboard.ts`, `frontend/app/view/agents/usecockpitkeyboard.test.ts`, `frontend/app/cockpit/footerhints.ts`, `frontend/app/cockpit/footer-visible.test.ts`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-cockpit.mjs`

Decision 3. The board's controller (`CockpitBoardNav`) says whether the cursor's tile can be dismissed and whether
the board has tiles; `cockpit:dismiss`, the arrows, Space and Enter read it in `when()`. The list bindings' `↑↓`
read whether the list has rows. A key whose `when()` turns false passes on, as it does today when `run()`
declines, so no key changes what it does.

**Acceptance:**
- `footer-keys`: on an empty board no board chip shows; with the cursor on an Idle name the `d` chip is absent and
  the arrow chips show; on a live tile `d` shows (fails on the base).
- Table rows: `d` inactive on an Idle name and active on a live tile; board keys inactive on an empty board; a
  list's `↑↓` inactive on an empty list.
