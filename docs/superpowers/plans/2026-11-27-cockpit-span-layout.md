# Cockpit: sessions-only tiles that span cells (Span layout)

**Verify:** `node scripts/verify.mjs ./pkg/jarvis`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs cockpit-thumbs cockpit-layout cockpit-empty-state cockpit-keys-on-arrival agent-streams doc-review surface-smoke`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\cockpit-layout\project\Span.dc.html

The canvas has one interactive board, Span. Its "Prototype only" bar (session count -/+, Wide/Narrow window, grid
label) is scaffolding, not UI. Everything else on the board is the design: the header (title, "N sessions · all
projects", the "on your turn" chip, "Esc returns to all N" while zoomed, Reset layout once changed, the "Runs in Hub"
link), the tiles (dot, name, state chip, age; the last turn; a one-line footer), the Idle line, the WIDE/NARROW
tables, `solve()`, `nearest()`, the drag math in `move()`, Space toggling zoom, the 10 px gap, the half-cell live minimum and the settle
timing (`EASE`: 140 ms on the fluid ease, which is `MOTION.durMicro` + `MOTION.easeFluid`). The current Cockpit
(`frontend/app/view/agents/cockpit*.tsx`, spec `docs/superpowers/specs/2026-11-27-cockpit-rethink-design.md`) keeps
its session store, escalation rule, popup, Idle line, dismiss, Enter and the zoomed view's body; this plan replaces
its grid, its run lines, its no-conductor strip, its filmstrip and its zoom motion.

Decisions beyond the design, with why (autonomous run: each is the call I would recommend; nobody was asked):

- **A session that starts or ends.** The board's count changes, so its grid changes (each count has its own table).
  The board takes that count's remembered layout if this app run has one, else the count's seed. New tiles take
  the next slot in the anchored order and enter with moment 1; a leaving tile exits with moment 2; every other tile
  settles to its new rectangle with the drag's settle. A count or orientation change during a drag cancels the drag
  (as Esc does). Why: grids differ per count, so a layout cannot carry across counts; remembering per count means a
  session that ends and comes back restores the layout you made for that count.
- **Layouts persist for the app run, not across restarts.** A layout is stored per count and orientation as
  rectangles by slot index (slot = position in the anchored order) in a shell-level jotai atom, so it survives
  switching surfaces (the Cockpit unmounts) but not a restart. Why: after a restart the board's sessions differ (a
  session found idle at startup starts in the Idle line), so a saved layout would land on different sessions;
  Reset layout is one click.
- **The narrow window.** Narrow is the Cockpit surface's width under 1100 px: the prototype's `NARROW_PX` on its
  frame and today's `NARROW_GRID_PX`. Narrow uses the NARROW table; crossing the threshold swaps to the other
  orientation's remembered layout or seed. Why: the prototype pins both tables and the threshold; per-orientation
  memory means resizing the window back and forth does not lose a layout.
- **More than 8 sessions.** The tables stop at 8; peaks reach 8-12. Past 8: WIDE has 4 columns and
  `ceil(n / 4)` rows, column s holds slots s, s+4, s+8... top to bottom one cell each, and a column with fewer tiles
  gives its last tile the remaining cells. NARROW has 2 columns and `ceil(n / 2)` rows, row s holds slots 2s and
  2s+1, and an odd last row's tile spans both columns. Why: the same round-robin the 8 tables use, the board always
  fully covered, every session on screen.
- **Sessions only.** The no-conductor strip and the per-run lines go; runs stay in Hub. A tile's footer is the
  prototype's one line: "No runs today", or `<N> run(s): <title> (<stage or wait>)` for the run a zoom would show
  first (the one that waits, else the newest live, else the newest), its parenthesis in that run's tone (amber once
  a wait is yours) and keeping moment 14 when it turns yours. The header's "Runs in Hub" link reads
  "Runs in Hub: N live", plus "· M wait on you" in the waiting color when M > 0, where M counts the loaded runs that
  have a wait that is yours under the escalation rule (so a conductor's wait never counts); a click lands on Hub.
  Why: the prototype's footer and link; counting by the escalation rule keeps the rethink's anti-goal.
- **The tile face follows the prototype:** dot, name, state chip, age; no project label (it moves to the name's
  `title` tooltip). Click selects; double-click zooms; the click that ends a drag is not a pick (the prototype's
  300 ms guard). The header's "Space zooms · Esc returns" hint goes (the prototype has none). The empty state
  ("No agents running") keeps today's rule, an empty roster; with every session dismissed the board is blank and the
  Idle line lists them. Why: the empty state's wording and New agent button are wrong while sessions exist.
- **Arrow keys walk space, not a list.** An arrow moves the selection to the tile sharing that edge with the most
  overlap (ties: the lower slot); Down from a tile on the board's bottom edge goes to the Idle line, Up from it
  retraces (the trail) or takes the last slot. Why: tiles now span arbitrary rectangles, so a column count no
  longer describes the board.
- **Grabbing selects.** Pointer-down on an edge, the grip or the header selects that tile, so Alt+arrows continue on
  it. While a drag is on, the surface's other keys (arrows, Alt+arrows, Space, d, Enter) stand down; Esc belongs to
  the drag.
- **Move = swap.** Dropping a header-dragged tile on another tile exchanges their two rectangles. An exact exchange
  keeps the board covered, so the solver refits nothing else. Dropping over no other tile settles it back. Why:
  keeping the dragged tile's own size would need a solve with two fixed tiles and could refuse a drop.
- **Alt+arrows.** Alt+Right / Alt+Down grow the selected tile by one cell (moving its right / bottom edge, or its
  left / top edge when already at the board's edge); Alt+Left / Alt+Up shrink it by one cell (never below 1x1),
  pulling its right / bottom edge in, or its left / top edge when it touches the board's right / bottom edge and not
  its left / top one, so a shrink undoes the grow before it. The
  request goes through `nearest()`; a request that falls back or cannot change anything nudges the tile (moment 13).
  Ignored while zoomed, during a drag, or with one session.
- **Snap points.** While a drag is on, every grid cell draws as a faint dashed outline in a layer under the tiles,
  so the cells no tile covers (the "empty cells") show. The size chip in the dashed target reads `<w> × <h>`.
- **Refused.** A request is refused when `nearest()` returns a rectangle other than the one asked for (or nothing,
  where the target keeps its last fit). The target turns warning-amber and plays `errorNudge` once per newly refused
  request, back to accent once a request fits.
- **Zoom fills the board, not the surface.** Space or double-click morphs the selected tile from its rectangle to
  the whole board (moment 17, `morphTransition`) while the other tiles fade out; Esc, Space (outside a text field, as
  the prototype's Space toggles) or a double-click on the zoomed tile's header reverses it and lands on the same
  tile. A double-click in the zoomed body stays text selection. The header and Idle line stay (the header shows "Esc returns to all N"). Inside the zoomed tile its
  header stays and its body cross-fades to the zoomed view's body (Rendered transcript, composer, the session's
  workspace pane with the zoom's Run and Initiative tabs). The zoom's own header (All sessions button, Enter hint)
  and the filmstrip go: the prototype shows only the zoomed tile, and the goal fades the others out. Enter, `[` `]`
  and d keep their zoom bindings. The rethink measured this morph dropping 3-5 frames and fell back to moment 1; the
  goal now pins moment 17, so the scenario records the frame samples (not asserted) beside the geometry check.
- **The drag stays un-eased:** the grabbed tile follows the pointer 1:1; only the refit preview, the release settle,
  Esc's settle-back and the lift's fade animate (`docs/reference/motion-system.md`, Guardrails).
- **The rethink spec** gets a "Superseded by the Span layout" section listing what this plan replaced, so the kept
  spec does not contradict the code.

## Task 1: The tile layout model

**Depends on:** none
**Files:** `frontend/app/view/agents/cockpitlayoutmodel.ts`, `frontend/app/view/agents/cockpitlayoutmodel.test.ts`

A pure model for the board, ported from the prototype's script: the WIDE and NARROW tables (verbatim) and the
more-than-8 rule from the header, the grid and seed for a count, `solve()` and `nearest()` with the prototype's cost
(a moved cell costs twice a resized one) and its search budget of 20000 steps, and the pixel math of `move()` (the
live box clamped to the board and to half a cell, the snap to whole cells, the distance `nearest()` ranks by).
Also the exact swap, the Alt+arrow size step and the spatial neighbour, as the header defines them.

**Interfaces:**

```ts
export const TILE_GAP_PX = 10;
export type Direction = "left" | "right" | "up" | "down";
export type Side = "l" | "r" | "t" | "b";
export interface Cell { x: number; y: number; w: number; h: number }
export type Layout = Record<number, Cell>; // by slot
export interface Grid { c: number; r: number }
export interface Box { l: number; t: number; r: number; b: number } // px inside the board
export interface Metrics { cw: number; ch: number; gw: number; gh: number } // cell pitch incl. the gap; board size
export interface Fit { R: Cell; layout: Layout; refused: boolean }
export function gridOf(n: number, narrow: boolean): Grid;
export function seedLayout(n: number, narrow: boolean): Layout;
export function metricsOf(boardW: number, boardH: number, g: Grid): Metrics;
export function cellBox(t: Cell, m: Metrics): Box;
export function solve(r0: Layout, slot: number, R: Cell, g: Grid): Layout | null;
export function nearest(r0: Layout, slot: number, want: Cell, g: Grid, far: (t: Cell) => number): Fit | null;
export function liveBox(start: Box, sides: Side[], dx: number, dy: number, m: Metrics): Box;
export function snapBox(b: Box, m: Metrics, g: Grid): Cell;
export function boxDistance(t: Cell, b: Box, m: Metrics): number;
export function swapTiles(layout: Layout, a: number, b: number): Layout;
export function stepSize(r0: Layout, slot: number, dir: Direction, g: Grid): Fit | null;
export function neighborTile(layout: Layout, slot: number, dir: Direction): number | null;
export function sameLayout(a: Layout, b: Layout): boolean;
```

**Acceptance:**
- `gridOf` and `seedLayout` match the prototype's tables for 1-8 in both orientations (e.g. WIDE 5 is 2 x 3 with
  slot 0 at 0,0 1x2; NARROW 4 is 4 x 2), and the header's rule past 8 (WIDE 9 is 4 x 3; NARROW 9 is 2 x 5 with slot
  8 spanning both columns); every seed covers its grid exactly once.
- `solve` returns a layout covering the grid exactly with every tile at least 1x1 and the fixed tile at R, prefers
  resizing neighbours over moving them, and returns null when the rest has fewer cells than tiles.
- `nearest` returns the request itself with `refused: false` when it fits, else the nearest fitting rectangle
  between start and request with `refused: true`, else null.
- `liveBox` never shrinks below half a cell nor leaves the board; `snapBox` gives at least 1x1 inside the grid.
- `swapTiles`, `stepSize` (including refusal at 1x1 and at full width) and `neighborTile` behave as the header says.

## Task 2: A sessions-only Cockpit

**Depends on:** none
**Files:** `frontend/app/view/agents/cockpitsurface.tsx`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/agents/cockpitsessionstore.ts`, `frontend/app/view/agents/cockpitsessionstore.test.ts`, `frontend/app/view/agents/cockpitzoommodel.ts`, `frontend/app/view/agents/cockpitzoommodel.test.ts`, `frontend/app/view/agents/cockpitgridmodel.ts`, `frontend/app/view/agents/cockpitgridmodel.test.ts`, `frontend/app/view/agents/usecockpitkeyboard.ts`, `frontend/app/view/agents/usecockpitkeyboard.test.ts`, `frontend/app/cockpit/actions/agent.test.ts`, `frontend/app/store/keybindings/bindings.ts`, `docs/keyboard-shortcuts.md`, `docs/superpowers/specs/2026-11-27-cockpit-rethink-design.md`, `scripts/cdp/scenarios-cockpit-thumbs.mjs`

The Cockpit loses everything that is about runs rather than sessions, and its header and tile face take the
prototype's shape, still on today's grid (Task 3 replaces the grid). The no-conductor strip goes, with its cursor
zone and Space-opens-run key; `CockpitView.orphans` goes with it (grep every reader). The tile's run lines become
the one-line footer from the header; `defaultRun` moves from `cockpitzoommodel.ts` into `cockpitsessionmodel.ts`,
exported, and both the zoom tabs and the footer use it. The header becomes the prototype's (no Space/Esc hint; the
"Runs in Hub" link with its counts from a new shell atom; a click lands on Hub). Tile face, click-selects,
double-click-zooms and the empty-state rule as the header says. The cheat-sheet and `docs/keyboard-shortcuts.md`
lose the strip; the rethink spec gets its "Superseded by the Span layout" section covering every decision in this
plan's header.

**Interfaces:** `export function defaultRun(runs: Run[], waits: Record<string, RunWait | null>): Run | undefined` in
`cockpitsessionmodel.ts`; `export const hubRunCountsAtomFor: (model) => Atom<{ live: number; waits: number }>` in
`cockpitsessionstore.ts`. Tiles keep `data-cockpit-thumb`, `data-cockpit-stop`, `data-thumb-selected`,
`data-thumb-state`, `data-thumb-transcript`; the footer is `data-thumb-footer`, holding `data-thumb-no-runs` or one
`data-run-line` / `data-run-tone` / `data-run-line-text` for its run; the link is `data-cockpit-hub-link` with
`data-hub-live` and `data-hub-waits`.

**Acceptance:**
- Unit: `hubRunCountsAtomFor` counts live runs and runs with a wait that is yours, and not a wait its conductor has;
  `defaultRun` keeps the zoom's pick (waiting, else newest live, else newest).
- No strip, no run lines and no `orphans` remain.
- Scenario `cockpit-thumbs`, new step "click": a click on an unselected tile selects it (the ring moves), a second
  click on it does not zoom, a double-click zooms it (the zoom atom), and the step clears the zoom.
- Scenario `cockpit-thumbs`, new step "all-dismissed": with every fixture session dismissed the board holds no
  tile, "No agents running" does not show, and the Idle line lists them all; the step brings them back.
- Scenario `cockpit-thumbs`, step "grid": six tiles with the prototype's face (no project label), each footer "No
  runs today" or one run line in its tone (the Your-turn conductor's failed Final amber "waits on you", the Working
  conductor's wait muted "conductor has it"), the header's link reading the fixture's live and wait counts, and no
  strip. Its "keys" step loses the strip stop; a new step clicks the link and lands on Hub.

## Task 3: Tiles on the count's grid

**Depends on:** Task 1 (uses `gridOf`, `seedLayout`, `metricsOf`, `neighborTile`, `sameLayout`), Task 2
**Files:** `frontend/app/view/agents/cockpitboard.tsx`, `frontend/app/view/agents/cockpitlayoutstore.ts`, `frontend/app/view/agents/cockpitlayoutstore.test.ts`, `frontend/app/view/agents/cockpitsurface.tsx`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `frontend/app/view/agents/cockpitgridmodel.ts`, `frontend/app/view/agents/cockpitgridmodel.test.ts`, `frontend/app/view/agents/usecockpitkeyboard.ts`, `frontend/app/view/agents/usecockpitkeyboard.test.ts`, `frontend/app/element/motiontokens.ts`, `frontend/app/store/keybindings/bindings.ts`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-cockpit-thumbs.mjs`

The board (`cockpitboard.tsx`, mounted by the surface between the header and the Idle line) places each tile
absolutely on the count's grid at its layout rectangle, as fractions of the board with the 10 px gap (the
prototype's `pos()`), and every rectangle change settles with the prototype's settle timing, added to
`motiontokens.ts` from `MOTION.durMicro` and `MOTION.easeFluid`. The layout store holds the per-count,
per-orientation memory from the header; Reset layout (shown while the current layout differs from the seed) drops
it. Session start, end and the narrow threshold behave as the header says (cancelling a drag is Task 4's). Arrow keys walk the board spatially
(`GridPath` carries the layout instead of a column count); the `cockpit:move` cheat-sheet label and the arrow rows of
`docs/keyboard-shortcuts.md` say so. `NARROW_GRID_PX`, `gridColumns` and `GRID_ROWS_IN_VIEW`
go (grep their readers). The store also carries a per-slot nudge signal, and a tile plays `errorNudge` (moment 13)
each time its slot is nudged, for Task 5.

**Interfaces:** in `cockpitlayoutstore.ts`: `layoutKey(n: number, narrow: boolean): string`,
`cockpitLayoutsAtom` (a `Record<string, Layout>`), `currentLayout(n, narrow): Layout` (remembered or seed),
`setLayout(n, narrow, layout)`, `resetLayout(n, narrow)`, `nudgeTile(slot: number)`, and `cockpitDragAtom`
(`PrimitiveAtom<number | null>`: the slot being dragged, null when no drag is on; Task 3 only declares it, Task 4
sets it, Task 5 reads it). The board takes the selection from the surface as props (`cursorId` and
`onSelect(agentId)`, plus `onZoom(agentId)`), so Task 4 selects on grab without editing the surface. The board element is
`data-cockpit-board` with `data-grid="<c>x<r>"`; each tile carries `data-tile-slot` and `data-tile-rect="x,y,w,h"`
(its settled rectangle). The surface owns `narrow` (its root's measured width under 1100 px) and passes the
sessions and `narrow` to the board, so the surface's keys (Task 5) know the current count, orientation and layout
without reading the board.

**Acceptance:**
- Unit: the store remembers a layout per count and orientation, falls back to the seed, and reset drops it.
- Unit: the arrow path follows `neighborTile` and still reaches and leaves the Idle line.
- Scenario `cockpit-thumbs`, step "grid": the six tiles sit at WIDE 6's seed rectangles on a 3x4 board, covering it
  with 10 px gaps. A new step "count": dismissing a tile moves the board to 5's layout and its count; un-dismissing
  brings back 6's. Step "keys": arrows walk the seed spatially and Down reaches the Idle line.
- Scenario `cockpit-thumbs`, new step "reset": the step writes a non-seed layout for 6 through `setLayout`; Reset
  layout shows; clicking it returns every `data-tile-rect` to WIDE 6's seed and the button goes.
- Scenario `cockpit-thumbs`, new step "narrow": with a custom wide layout stored, the step narrows the viewport under
  1100 px (CDP `Emulation.setDeviceMetricsOverride`; verify runs at 1600x950, see
  `docs/reference/cdp-verification.md` for the viewport traps); the board is NARROW 6's 4x3 with its seed
  rectangles; restoring the viewport brings back the stored wide layout.

## Task 4: Drag to resize and to move

**Depends on:** Task 3
**Files:** `frontend/app/view/agents/cockpitboard.tsx`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `frontend/app/view/agents/usetiledrag.ts`, `scripts/cdp/scenarios-cockpit-layout.mjs`, `scripts/cdp/scenarios.mjs`

Each tile (two or more sessions, not zoomed) gets the prototype's four edge handles and its corner grip; dragging
one moves those edges freely with the pointer (`liveBox`), the other tiles show the refit preview (`snapBox` +
`nearest` against the layout at grab time), a dashed snap target marks the fitted rectangle with the `w × h` chip,
and on release the tile snaps and the preview becomes the layout (`setLayout`). Dragging the header moves the tile
with the pointer at its own size; the target is the tile under the pointer, previewed as the swap, committed on
drop. On top of the prototype: Esc during a drag cancels it and every tile settles back; the grid's cells show as
faint dashed outlines while a drag is on; a refused request turns the target warning-amber and plays `errorNudge`;
the lift (`reorderLift`'s shadow and a raised layer) applies on pointer-down and fades over the settle on release; a
press on the header that never passes a small move threshold is a click, not a drag. Also this task's, from the
header: a grab selects its tile (the board's `onSelect`); the click that ends a drag is not a pick (300 ms); a change
of session count or orientation during a drag cancels it as Esc does; `cockpitDragAtom` holds the dragged slot for
the drag's life. Esc is caught in `usetiledrag.ts` with a window capture listener for the drag's life only, never in
`usecockpitkeyboard.ts` or `cockpitsurface.tsx` (Task 5 edits those at the same time). The scenario drives drags
with real pointer input (CDP `Input.dispatchMouseEvent`); a failing `setPointerCapture` must not lose the drag.

**Interfaces:** handles `data-tile-edge="l|r|t|b"`, grip `data-tile-grip`, header `data-tile-header`; target
`data-snap-target` with `data-snap-refused` while refused and `data-snap-chip` holding the text; cell outlines
`data-snap-cell`; the grabbed tile `data-tile-lifted`.

**Acceptance:**
- Scenario `cockpit-layout` (new; its own fixture of five sessions, no runs), each step a screenshot:
  "resize": drag the corner grip of slot 0 across a cell mid-way; mid-drag the tile's size follows the pointer
  exactly (no transition), the snap target and its chip read the snapped size, cell outlines show, the tile is
  lifted from the pointer-down; on release `data-tile-rect` equals the target, the board is covered, and Reset layout
  appears.
  "refused": drag an edge to a size the others cannot fit; the target is refused and amber, and the committed
  rectangle is the fallback.
  "cancel": start a drag, press Esc; every `data-tile-rect` equals its value before the grab.
  "move": drag slot 0's header onto slot 3; the two rectangles are exchanged, every other rectangle unchanged.
  "lift": on release the shadow fades rather than vanishing (sampled mid-settle).
  "grab": pointer-down on an unselected tile's edge selects it and sets `cockpitDragAtom` to its slot; after release
  the atom is null and the click the release produces does not select the tile under the pointer.
  "count-cancel": a session dismissed through the store mid-drag cancels the drag (atom null, no tile lifted).
  "reset": after a resize, clicking Reset layout returns every `data-tile-rect` to the seed and the button goes.

## Task 5: Alt+arrows resize the selected tile

**Depends on:** Task 3
**Files:** `frontend/app/view/agents/usecockpitkeyboard.ts`, `frontend/app/view/agents/usecockpitkeyboard.test.ts`, `frontend/app/view/agents/cockpitsurface.tsx`, `frontend/app/store/keybindings/bindings.ts`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-cockpit-thumbs.mjs`

Alt+arrow keys step the selected tile's size by one cell as the header says, through `stepSize` and `setLayout`,
so the tiles settle as after a drag; a refused step calls `nudgeTile`. While `cockpitDragAtom` is set every key of
`usecockpitkeyboard.ts` stands down (the drag owns Esc). The cheat-sheet gets a documentation binding and
`docs/keyboard-shortcuts.md` a row.

**Acceptance:**
- Unit: Alt+Right on the selected session calls the resize with direction right; a bare arrow still moves the
  selection; Alt+arrows do nothing while zoomed, with one session, or while `cockpitDragAtom` is set (nor do the
  bare arrows, Space, d and Enter).
- Scenario `cockpit-thumbs`, new step "alt-keys": Alt+Right widens the selected tile by one cell (its
  `data-tile-rect`), Alt+Left takes it back, and Alt+Left at 1 cell wide leaves the layout unchanged and nudges the
  tile (its transform moves during the nudge).

## Task 6: Zoom morphs from the tile

**Depends on:** Task 4 (edits the board and tile it builds), Task 5 (edits the surface after it)
**Files:** `frontend/app/view/agents/cockpitboard.tsx`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `frontend/app/view/agents/cockpitzoom.tsx`, `frontend/app/view/agents/cockpitsurface.tsx`, `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/usecockpitkeyboard.ts`, `frontend/app/view/agents/usecockpitkeyboard.test.ts`, `frontend/app/store/keybindings/bindings.ts`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-cockpit-thumbs.mjs`

Zoom happens inside the board, as the header says: the zoomed tile morphs from its rectangle to the whole board
with `morphTransition` (moment 17) while the others fade out, and reverses on Esc, Space (outside a text field) or
a double-click on the zoomed tile's header; a double-click in the zoomed body does not unzoom. Its body
cross-fades to the zoomed view's body; `cockpitzoom.tsx` keeps the body and `useZoomTabs` and loses its header and
filmstrip, and `lastLine` in `cockpitsessionmodel.ts`, read only by the filmstrip, goes. The zoomed keys in the
cheat-sheet and `docs/keyboard-shortcuts.md` gain Space. The surface's overlay layer goes and the header shows "Esc returns to all N" while zoomed. A zoomed
session that leaves returns to the board; Space on an Idle name brings it back and zooms it.

**Interfaces:** the zoomed tile carries `data-cockpit-zoom="<agent id>"` and `data-cockpit-zoom-state`; the board
keeps `data-cockpit-thumb` on it.

**Acceptance:**
- Scenario `cockpit-thumbs`, steps "zoom-final", "zoom-asks", "zoom-watching" keep their pane, ask and wait checks
  inside the zoomed tile. Step "zoom-keys" (replacing the filmstrip hop): Space zooms; sampled at half the morph,
  the tile's rectangle lies strictly between its cell rectangle and the board's and the other tiles' opacity is
  between 0 and 1; settled, it fills the board and the others are at opacity 0; the header reads "Esc returns to all
  6"; Esc plays it back to the same `data-tile-rect` with that tile selected; Space zooms and Space (composer
  unfocused) unzooms; a double-click in the zoomed transcript leaves it zoomed and a double-click on its header
  unzooms; Enter (composer unfocused) lands on the Agent surface. The frame samples are recorded in the step detail,
  not asserted.
- Unit: Space while zoomed, outside a text field, returns to the board.
