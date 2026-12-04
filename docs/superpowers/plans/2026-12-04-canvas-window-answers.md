# Canvas window without the answers band

Decisions beyond the spec:

- **A tab keeps its answers as numbers only.** `ScopeTab` becomes `{ board: string; label: string; answers: number[] }`:
  the 0-based indices of the answers the tab shows, `[]` for an Every answer tab and every canvas-scope tab. `digitTab`
  and `scopeOpenBoard` read `answers`, so the digit keys and `o` find a tab as now. `BandAnswer`, `ScopeBand`,
  `bandAnswers`, `bandPickable` and `ScopeSource`'s `judged` (read only by the band's pick mark) go. Why: the spec
  keeps the numbers and drops everything else the band carried.
- **The brainstorm-canvas match moves into the window.** `CanvasPane`'s `band` render prop becomes a boolean
  `brainstorm?: boolean` (true hides Build this…), and `CanvasWindow` computes it inline with the same match
  `useBrainstormBoards` used (`shownBrainstormFile(s)?.canvas === canvas.topic`); `useBrainstormBoards` and
  `ScopeBandView` are deleted. Why: the hook's only remaining job is that one boolean; one caller, no hook.
- **motion-lens step 8a is deleted, not rewritten:** it measures the band's reveal animation, which no longer exists.
- **The "mockup directly under the toolbar" step** is brainstorm-answer-boards' step 2: the window's first board frame's
  scroll pane is the toolbar's next sibling and nothing with `data-brainstorm-band` is in the window.
- **The band's Pick step moves to the pane:** brainstorm-answer-boards' pick-through-the-band step picks answer 2 with
  the question's own Pick in the brainstorm pane, with the window closed, and checks the typed answer as before.

**Spec:** `docs/superpowers/specs/2026-12-04-canvas-window-answers-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/waveobj`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs brainstorm-mode brainstorm-answer-boards brainstorm-builder-ask brainstorm-working motion-lens workspace-brainstorm-canvas workspace-brainstorm-question`

### Task 1: Remove the answers band from the canvas window
**Depends on:** none
**Files:** `frontend/app/view/agents/canvaswindowmodel.ts`, `frontend/app/view/agents/canvaswindowmodel.test.ts`, `frontend/app/view/agents/brainstormwindowmodel.ts`, `frontend/app/view/agents/brainstormwindowmodel.test.ts`, `frontend/app/view/agents/canvaspane.tsx`, `frontend/app/view/agents/canvaswindow.tsx`, `frontend/app/view/agents/brainstormpane.tsx`

Interfaces: `ScopeTab = { board: string; label: string; answers: number[] }`; `ScopeSource` question arm without `judged`; `CanvasPane` prop `brainstorm?: boolean` replaces `band`.

Acceptance:
- The canvas window draws no band in any scope: no `[data-brainstorm-band]` element, no pros/cons, pick mark, part title/gist, "This mockup applies to every answer." or Pick; the board's scroll pane sits directly under the toolbar.
- Build this… stays hidden in the window on the agent's brainstorm's canvas and shows on any other canvas.
- `questionScope` / `windowScope` tabs carry `answers` (owners of an answer tab, `[]` for Every answer and canvas tabs); `digitTab` and `scopeOpenBoard` still resolve a digit / focused answer to that answer's tab (existing table tests updated, band-only tests deleted).
- `ScopeBandView`, `useBrainstormBoards`, `bandPickable`, `BandAnswer`, `ScopeBand` and any import only they used are gone; the brainstorm pane's question rows are unchanged.

### Task 2: brainstorm scenarios check the window without the band
**Depends on:** Task 1 (the bandless window the steps check)
**Files:** `scripts/cdp/scenarios-brainstorm.mjs`

Acceptance:
- brainstorm-mode 2d and 2l4 check the window's tabs and source with no band and no part title/gist or Every-answer line in it.
- brainstorm-answer-boards step 2 shows a question's window with the mockup directly under the toolbar (no band element; the board's scroll pane is the toolbar's next sibling); steps 3–5b wait on the shown tab and frames instead of the band; the pick step picks answer 2 in the brainstorm pane with the window closed and checks the typed answer.
- `ARC_FINAL_OUT=<tmp> node scripts/cdp/final-verify.mjs brainstorm-mode brainstorm-answer-boards` passes.

### Task 3: builder, working, motion-lens and workspace scenarios drop the band
**Depends on:** Task 1 (the bandless window the steps check)
**Files:** `scripts/cdp/scenarios-brainstorm-builder.mjs`, `scripts/cdp/scenarios-brainstorm-working.mjs`, `scripts/cdp/scenarios-motion-lens.mjs`, `scripts/cdp/scenarios-workspace-brainstorm-canvas.mjs`, `scripts/cdp/scenarios-workspace-brainstorm-question.mjs`

Acceptance:
- brainstorm-builder-ask 3a checks the part-scoped window's source and tabs with no band; brainstorm-working 4 keeps "no band" as the absence of `[data-brainstorm-band]`.
- motion-lens step 8a and `boardActionsSteps` (and its ctx.board teardown) are deleted.
- workspace-brainstorm-canvas's Window-scoped board step compares tabs, selection and source across the part and answer chips and waits on the chip's board frame, not the band's Pick; workspace-brainstorm-question's Main board step checks the window scoped to the question on answer 1's board with no band.
- `ARC_FINAL_OUT=<tmp> node scripts/cdp/final-verify.mjs brainstorm-builder-ask brainstorm-working motion-lens workspace-brainstorm-canvas workspace-brainstorm-question` passes.
