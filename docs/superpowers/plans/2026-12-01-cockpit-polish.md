# Cockpit polish: tile face, Preview selection, Ambient motion, fill by height

**Verify:** `node scripts/verify.mjs ./pkg/jarvis`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs cockpit-polish cockpit-thumbs cockpit-layout`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\cockpit-polish\project\Main.dc.html

The canvas (folder of the Prototype path) settles the design: boards Main, States, Motion, Selection. Layout, grid,
zoom and every existing label stay. Tokens come from the `@theme` block; motion from `motiontokens.ts`
(DESIGN.md, docs/reference/motion-system.md).

Decisions beyond the design, with why:

- **Project drops by a container query on the header row, not the tile.** The zoom body sizes itself with
  `100cqw/100cqh` against the board (cockpitboard.tsx is the size container); a container on the tile would capture
  those units. The header row gets `container-type: inline-size` and the project shows only from about 260px.
- **The ask box** draws only when the tile is `asks` and `hasAnswerableAsk(agent)`: the first question's `question`,
  then `<N> options · Space to answer` with N its option count ("1 option" for one). A prose ask with no structured
  question gets no box; its last turn already says it.
- **Footer.** The one-line footer is the default run (`defaultRun`, unchanged): title (`text-ink-mid`, truncates),
  stage in its tone, then `N runs`/`1 run` right-aligned in mono. Preview lists the default run first, then the rest
  in the session's run order; up to 4 run lines, then a muted `N more runs` (`1 more run`) line. The existing
  `data-run-line`, `data-run-tone` and `data-run-line-text` stay on every run line, since cockpit-thumbs reads them.
- **The grip stays in the DOM and only fades** (opacity) on tiles neither hovered nor selected, so cockpit-layout's
  pointer drags on it keep working; its color becomes `text-ink-mid` as on the board.
- **Ambient is moment 18 in motiontokens.ts.** `tileSettle` (used only by the Cockpit) is re-pointed at the ambient
  refit, so the drag's snap target follows too. The zoom morph (moment 17) and the footer's run-line change flash
  and settle are untouched: the goal does not list them and the Motion board plays no run-line events.
- **Both loops are pulse-driver specs.** The scan line is a turn spec with an ease (`pulse-scan`, 1.8s, writing
  `--scan` that CSS turns into the bar's translateX from -110% to 370% of its width). The breath is an overlay span
  after the tile face (outside its `overflow-hidden`; scenarios read the tile's `firstElementChild` as the face)
  carrying a fixed amber `box-shadow`. `pulse-breathe` (2.4s, ease-in-out, low 0) writes `--breathe` and the span's
  opacity is `calc(1 - var(--breathe, 1))`, so a tile turning asks builds from 0 to its peak as the board's breathe
  does, and a released span rests at 0: an opacity on its own layer, not a re-filtered tile, which is why the
  existing `pulse-glow` (a `drop-shadow` filter over the whole card) is not reused.
- **Reduced motion is `prefersReducedMotionAtom`**, which also reads the `window:reducedmotion` setting; the driver
  stops only on the OS media query. So the tile puts the `pulse-scan`/`pulse-breathe` classes on only while the atom
  is false; the driver is unchanged.
- **The selected header's tint fades at 140ms on easeFluid** (`durMicro`, `easeFluid`), as Selection.dc.html draws
  it (`FADE`); under reduced motion it switches at once.
- **The scan line keeps the driver's 12 fps.** Whether it reads smooth is reported, not fixed by raising the rate.
- **Fill counts rendered rows, not entries.** A folded turn draws as one Worked line, so the budget walks back
  through `layoutTranscript` items (transcriptlayout.ts), the timeline's own grouping, never a copy of it. The row
  budget is the transcript area's measured height over the smallest compact row, rounded up; overshoot is fine.
- **Scenarios.** A new `cockpit-polish` scenario reuses cockpit-thumbs' fixture (its arrange, teardown and board
  read, exported) and extends it only where a board needs a case the fixture lacks. Its steps: `main`, `states`,
  `selection` (Task 2), `motion` (Task 3), `fill` (Task 4). cockpit-thumbs' `grid` step is updated to the new face.
- **CPU cost over 10 points** cannot be asked of anyone in this run: the fill worker cuts the cost and re-measures;
  if still over, it lands the fill and says so in its completion, and the lead records the call.

### Task 1: Ambient motion moment and the two loops
**Depends on:** none
**Files:** `frontend/app/element/motiontokens.ts`, `frontend/app/element/motiontokens.test.ts`, `frontend/app/element/pulse.ts`, `frontend/app/element/pulse.test.ts`, `frontend/tailwindsetup.css`, `docs/reference/motion-system.md`

Goal: the snap curve, the Ambient durations and the two always-visible loops as shared tokens, before any surface uses them.

Interfaces (Task 3 relies on them):
```ts
export const AMBIENT: { ease: [0.2, 0, 0, 1]; refit: 0.15; enter: 0.15; exit: 0.12; slide: 0.15 }; // seconds
export const easeSnapCss: string;            // "cubic-bezier(0.2, 0, 0, 1)"
export const ambientTileVariants: Variants;  // initial/animate/exit, opacity only: in AMBIENT.enter, out AMBIENT.exit
export const ambientSlide: Transition;       // AMBIENT.slide on the snap curve: the ring and the Preview footer
// tileSettle: AMBIENT.refit on easeSnapCss (was durMicro on easeFluid)
// PULSES["pulse-scan"]: turn spec, 1800 ms, eased in-out, prop "--scan"; TurnSpec gains an optional ease
// PULSES["pulse-breathe"]: 2400 ms, low 0, in-out, prop "--breathe"
// tailwindsetup.css: .pulse-scan (2px bar, 28% wide, success-tinted, translateX from --scan) and .pulse-breathe
//   (opacity: calc(1 - var(--breathe, 1)), amber box-shadow) built from var(--color-*); outside the @theme block
```

Acceptance:
- `AMBIENT`, `easeSnapCss`, `ambientTileVariants`, `ambientSlide` and `tileSettle` carry exactly the values above.
- `pulseValue(PULSES["pulse-scan"], t)` runs 0 to 1 once per 1800 ms on the in-out curve; `pulse-breathe` returns to
  its start every 2400 ms and reaches 0 at the half; an existing spec's values do not change.
- motion-system.md lists moment 18 Ambient (changes on the snap curve; loops on the pulse driver) and the two loops.
- No infinite CSS animation is added.

### Task 2: Tile face, footer, Preview selection, Idle chips, Hub button
**Depends on:** none
**Files:** `frontend/app/view/agents/cockpitthumbnail.tsx`, `frontend/app/view/agents/cockpitsurface.tsx`, `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `scripts/cdp/scenarios-cockpit-polish.mjs`, `scripts/cdp/scenarios-cockpit-thumbs.mjs`, `scripts/cdp/scenarios.mjs`

Goal: every static change on the Main, States and Selection boards, in the live board.

Acceptance:
- Header: `runtimeMeta(agent.agent).glyph` in its rt color replaces the dot; after the name the project in mono 11px
  `text-muted`; under about 260px of header the project is gone while name (truncating), chip and age stay.
- An `asks` tile with a structured ask shows, under the last turn, the amber box (`bg-askingbg`,
  `border-warning/45`) with the first question and `<N> options · Space to answer`.
- Footer: run title, stage in its tone, `N runs` right-aligned in mono, no parentheses or colon; `No runs today` stays.
- Grip visible only on the hovered or selected tile; a hovered `watching`/`working` tile's edge is `edge-strong`,
  an amber edge stays amber.
- Selected (not zoomed): header `bg-accentbg`; with 2+ runs the footer lists every run one line each (title, stage
  in tone), at most 4, then `N more runs`; with 0 or 1 run it keeps the one-line footer. SelectionRing unchanged.
- Idle names are 24px chips (`border-border`, `bg-surface`, rounded 6px) with the runtime glyph; the Hub link has
  Reset layout's frame and a trailing lucide `ArrowUpRight`, its text unchanged.
- The ask summary and the Preview's run order/cap are pure functions in cockpitsessionmodel.ts with tests.
- Scenario `cockpit-polish`, registered in scenarios.mjs: step `main` (Main board: glyph, project, ask box, footer
  text, grip on the selected tile only, Idle chips, Hub button), step `states` (States board: failed and live run
  tones, longest name and run title truncating with chip and age kept, a narrowed tile dropping its project, hover
  edge and grip), step `selection` (Selection board: the selected tile's tinted header and listed runs, moving the
  selection folds the previous footer back). Every cockpit-thumbs step passes, not only `grid`: wherever it reads a
  footer as one line (oneLine, `footerItems === 1`), the selected det tile with 2 runs now shows the Preview.

### Task 3: Ambient motion on the board
**Depends on:** Task 1 (uses AMBIENT, ambientTileVariants, ambientSlide and the two pulse specs), Task 2
**Files:** `frontend/app/view/agents/cockpitthumbnail.tsx`, `frontend/app/view/agents/cockpitboard.tsx`, `frontend/app/view/agents/cockpitsurface.tsx`, `scripts/cdp/scenarios-cockpit-polish.mjs`

Goal: the Motion board: changes near-instant, ongoing state as two driver loops.

Acceptance:
- Tile refit on a count change 150ms, tile enter opacity-only 150ms, exit opacity-only 120ms, Idle chips enter and
  leave on the same variants, the selection ring's slide and the Preview footer's grow and fold 150ms, all on the snap
  curve; the selected header's tint fades at 140ms on easeFluid; the state chip (no cross-fade) and the tile edge
  switch at once.
- A `working` tile runs the `pulse-scan` bar across the bottom of its header; an `asks` tile carries the
  `pulse-breathe` glow around its edge until it leaves `asks`, starting from no glow; `turn`, `watching` and idle
  tiles carry neither.
- The glow span comes after the face in the tile (the tile's `firstElementChild` stays the face, which cockpit-layout
  `lift` and cockpit-thumbs `pressWatchingNudge` read).
- Reduced motion (`prefersReducedMotionAtom`, the OS query or the `window:reducedmotion` setting): the loop classes
  are not on any tile; enter/exit, ring, header tint and footer are instant.
- No infinite CSS animation in a tile; cockpit-thumbs and cockpit-layout still pass.
- Scenario `cockpit-polish` step `motion`: the scan bar's transform and the glow's opacity change across driver
  ticks on the working and asking tiles and are absent on the others; a dismissed tile is gone within ~150ms; the
  ring reaches a newly selected tile within ~200ms. The completion reports whether the scan line reads smooth at the
  driver's 12 fps, with the frame evidence.

### Task 4: Fill the tiles by height
**Files:** `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `scripts/cdp/scenarios-cockpit-polish.mjs`

Goal: a tile's transcript area filled to its top from the newest entries back across earlier turns.

Acceptance:
- `lastTurnEntries` and `THUMB_ROWS` are replaced by a pure cut that takes entries back from the newest, across turn
  boundaries, until a rendered-row budget is met (a folded turn counts as one row); their old tests are replaced.
- The budget comes from the transcript area's measured height and follows a resize.
- Scenario `cockpit-polish` step `fill`: a tile whose last turn is short and which has earlier turns shows rows from
  an earlier turn, its first row at or above the top of the transcript area.
- Renderer CPU with the heavy fixture (`npm run cockpit:fixtures -- heavy`), before and after: measured in
  final-verify.mjs's isolated app (`ARC_FINAL_OUT=<tmp dir> node scripts/cdp/final-verify.mjs <scenario>`) with a
  throwaway, uncommitted measuring scenario, run once on the tree before the change and once after: CDP
  `Performance.getMetrics` and OS CPU of that app's EBWebView processes over 20s, two rounds each; the numbers are
  in the completion. Over 10 points: cut and re-measure, then report as the header says.
