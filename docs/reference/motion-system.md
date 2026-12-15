# Motion system — reference

The cockpit's shared motion layer: one vocabulary, one token source. Read this before adding
motion to any surface.

The app-wide revamp this came out of is finished — every surface landed between 2026-07-03 and
2026-07-04, so the rollout table that used to live here is gone (the per-surface detail is in the
design specs listed at the bottom, and in git). What remains is the part that still governs new
work: the north star, the shared primitives, the moments, and the guardrails.

## North star

- **Functional-first.** Motion must make a state change more legible. Rejection test for any
  candidate animation: *does it make a state change more legible?* If no, it does not ship.
  Delight only rides on top of functional motion, never standalone decoration.
- **Feel = fluid / calm.** Macro moments ~360ms on `cubic-bezier(0.22, 1, 0.36, 1)`; micro ~140ms;
  exits ~280ms (leave a touch quicker than they arrive).
- **No new vocabulary per surface.** Reuse the tokens and moment patterns below. If a surface
  genuinely needs a new primitive, add it to the token module first, then use it — never inline a
  one-off duration/ease/keyframe.
- **Reduced-motion is not optional.** Framer motion honors it app-wide: `global-atoms.ts` sets
  `MotionGlobalConfig.skipAnimations` from `prefersReducedMotionAtom` (the `window:reducedmotion` setting or the OS
  query), so every motion value lands at once, live; no per-surface `MotionConfig` is needed. CSS loops use
  `motion-reduce:animate-none`.
- **No entrance cascade.** `initial={false}` at the `AnimatePresence`/list level, so mounting a
  populated view does not fire N staggered entrances — only items arriving *after* mount animate.

## Shared foundation

| Artifact | Role |
|---|---|
| `frontend/app/element/motiontokens.ts` | Durations (`durMacro`/`durMicro`/`durExit`), `easeFluid`, variant presets (`cardVariants`, `reorderLift`, `composerReveal`, `paneReveal`, `foldLineReveal`, `sheetPanel`, `popoverReveal`, `microFade`, `reflowProps`, `indicatorSlide`), `turnTransition` (chevron turn timing), `settleClass` (moment 4), `computeEntrances` (no-cascade guard) + the `shouldFadeEntry` burst guard, and moments 10-17's `stepSlide`, `barFillClass`, `tickRoll`, `errorNudge`, `changeFlashClass` + `CHANGE_FLASH_MS`, `autoHeightTransition`, `drawCheck`, `morphTransition`, and moment 18's `AMBIENT`, `easeSnapCss`, `ambientTileVariants`, `ambientSlide` (with `tileSettle` on its refit), and moment 19's `roomReveal`. **Import from here; do not inline motion values.** |
| `frontend/app/element/crossfade.tsx` | Micro cross-fade for a mark swapping in place (DAG state glyph, copy -> copied); never plays on mount. |
| `frontend/app/element/copyfeedback.ts` | `useCopyFeedback`: the one copy-to-clipboard outcome (copied / failed) and its hold, for every copy affordance. |
| `frontend/app/element/popoverreveal.tsx` | Shared dropdown/popover reveal. Wraps the panel only; callers own positioning + backdrop. Adopted across all live cockpit popovers. |
| `frontend/app/element/pulse.ts` + `pulsedriver.tsx` | Perpetual loops as numbers, drawn at 12 fps by the always-mounted driver instead of an infinite CSS animation (which holds the page at display rate). A call site opts in with a `PULSES` class: the status dots, `pulse-glow`, `pulse-spin`, and moment 18's `pulse-breathe`. The driver stops under the OS reduced-motion query only, so a call site honoring the `window:reducedmotion` setting drops the class while `prefersReducedMotionAtom` is true. |
| `frontend/app/cockpit/windowsight.ts` | `outOfSightAtom`: the main window is minimized or the Windows session is locked. Every endless loop stops while it is true: the avatar, the pulse driver and the working line read it, and the CSS loops pause through `data-out-of-sight` on the root. One-shots and timers are left alone. |
| `frontend/tailwindsetup.css` | CSS one-shots and the loops' looks: `@keyframes settle`, `freshMark`, `changeFlash` (moment 14); `.pulse-glow`, `.pulse-breathe` read the driver's custom properties; `.scan-line` (`@keyframes scanSweep`) is the one infinite CSS loop. Token-colored via `color-mix(... var(--color-*) ...)` — no raw hex. |
| `frontend/app/element/motiontokens.test.ts` | Guards token values + the burst-guard helper. |
| `frontend/app/element/motionhooks.ts` (+ test) | `useSettle` (moment 4), `useDidBecomeTrue`, `useChangeFlash` (moment 14) with its pure edge helper `nextChangeFlash`. |
| `frontend/app/element/panereveal.tsx` | Shared height reveal for every disclosure and banner (moments 6/6b); render unconditionally and drive `open`. |
| `frontend/app/element/stepswap.tsx` | `StepSwap` (moment 10): a step sliding forward/back through a sequence, `mode="wait"`. |
| `frontend/app/element/ticknumber.tsx` | `TickNumber` (moment 12): a changed count rolls; plain text on mount and under reduced motion. Its direction and width logic are in `ticknumbermodel.ts` (+ test). |
| `frontend/app/element/autoheight.tsx` | `AutoHeight` (moment 15): a container's height follows its content; the first measure snaps. |
| `frontend/app/element/drawcheck.tsx` | `DrawCheck` (moment 16): the 12x12 check, drawn on when `done` turns true after mount. |
| `frontend/app/element/viewswap.tsx` | `ViewSwap`: a pane trading what it shows fades the new view in, keyed on `swapKey`; the view it mounts with does not fade, and empty children render nothing. Clears an ancestor presence's `initial: false` (see Guardrails) and skips the fade under reduced motion. |
| `frontend/app/element/collapsiblerail.tsx` | Reusable right-rail (icon strip ↔ 300px scroll panel); owns the rail-reveal moment and fixes titlebar/rail divider alignment by construction. |

Framer (`motion/react`, v12) is the default tool. CSS is the fallback for one-shots, transitions on a box
CSS already sizes, and pre-existing hover/press micro-transitions. A perpetual loop goes on the pulse driver,
never an infinite CSS animation, unless it moves something across the screen: at 12 fps a moving bar visibly steps, so
the working scan line is a transform-only CSS animation, which the compositor runs (measured 12-02: ~7 points of a core
with six working tiles on screen).

Nothing stops a new endless loop while the window is out of sight by default. One on the pulse driver is covered; any
other reads `outOfSightAtom`, or is named in the `data-out-of-sight` rule in `tailwindsetup.css`.

## The moments

Designed and shipped on the Cockpit surface; every other surface maps its state changes onto this
same vocabulary rather than inventing one.

| # | Moment | Tool | Primitive |
|---|---|---|---|
| 1 | Item entrance | Framer | `cardVariants` (opacity+scale only — never x/y) |
| 2 | Item exit + list reflow | Framer | `<AnimatePresence mode="popLayout">` + `exit` variant + `layout` |
| 3 | Attention / "needs you" | CSS + pulse driver | `pulse-glow` (persistent, token-amber, until resolved) |
| 4 | Completion settle | CSS | `settle` (one-shot soft scale on finish) |
| 5 | Streaming text line | Framer | opacity-only fade + `shouldFadeEntry` burst guard |
| 6 | Inline reveal (composer strip) | Framer | `composerReveal` (height+opacity, micro) |
| 6b | Disclosure pane reveal | Framer | `paneReveal` (same signature, macro — micro reads as a snap over a few hundred px) |
| 7 | Status pulse + micro | pulse driver + CSS | `pulse-dot` (unified 1.6s) + kept hover/press |
| 8 | Drag lift + drop | Framer | `reorderLift` (`whileDrag`) + `dragTransition` drop-settle |
| 9 | Active-tab indicator slide | Framer | `indicatorSlide` on a `layoutId` bar (command palette scope tabs); the workspace strip's one bar animates `x`/`width` to where the shown tab settles (`settledTabBoxes`), since a `layoutId` would measure a tab mid-tween |
| 10 | Step forward/back through a sequence | Framer | `stepSlide` via `StepSwap` (x ±16px with opacity, `dir` sets the side; `mode="wait"`) |
| 11 | Progress moved by this much | CSS | `barFillClass` (transition on `flex-grow`/`width`/`transform`, macro) |
| 12 | A count just changed | Framer | `TickNumber` (`tickRoll`: old value leaves, new rises in, micro; width reserved) |
| 13 | Your action failed, here | Framer | `errorNudge` (one x shake `[0,-4,4,-2,2,0]` over `durExit`, under `AnimatePresence initial={false}`) |
| 14 | A value changed under you | CSS | `useChangeFlash(value)` + `changeFlashClass` (`@keyframes changeFlash`, accent 18% wash, 1.2s; never on mount) |
| 15 | Grew/shrank because its content did | Framer | `AutoHeight` (ResizeObserver, macro; first measure snaps) |
| 16 | This just finished | Framer | `DrawCheck` (`drawCheck`: `pathLength` 0 → 1, macro; mounted already-done it is drawn) |
| 17 | The same thing, now here | Framer | `morphTransition` on a `layout`/`layoutId` element (Fit ↔ Actual, chip selection, a row changing sections) |
| 18 | Ambient: motion shows ongoing state, not changes (Cockpit) | Framer + CSS + pulse driver | Changes on the snap curve `cubic-bezier(0.2, 0, 0, 1)` (`AMBIENT`, `easeSnapCss`): refit (`tileSettle`) and slide (`ambientSlide`: the selection ring, the Preview footer) 150ms, tile enter 150ms / exit 120ms on opacity (`ambientTileVariants`). Loops: the working scan line `.scan-line` (CSS `scanSweep`, 1.8s ease-in-out sweep, compositor-run) and, on the pulse driver, the asking breath `pulse-breathe` (2.4s ease-in-out amber halo, `--breathe`, opacity only on an overlay layer) |
| 19 | Took or gave back room in a row | Framer | `roomReveal(width, gap)` (width and the margin before it, 0 ↔ target: macro opening, exit closing; opacity on micro, after the room opens and before it closes), each under its own `AnimatePresence initial={false}`: workspace tabs, their labels and dots |

## Guardrails

- Read `motiontokens.ts` before adding motion to a surface. Reuse; don't reinvent.
- `layout` only on container elements, never on streaming text nodes. Animate transform/opacity
  only (perf).
- A component that branches on reduced motion reads `atoms.prefersReducedMotionAtom`, not motion's
  `useReducedMotion`, which reads only the OS query, once at mount. A CSS transition or a WAAPI `el.animate` is outside
  motion's global skip, so it branches on the atom itself (`meter.tsx`). Don't add `MotionConfig reducedMotion`: the global
  skip already covers every motion value, and its own setting reads only the OS query.
- An `AnimatePresence initial={false}` hands its subtree `initial: false` for the subtree's whole life, so a motion
  element mounted later anywhere under it lands settled. Rows entering through `computeEntrances` there need their
  own `AnimatePresence initial={false}`; a keyed view swap uses `ViewSwap`, which clears it and skips the fade under
  reduced motion.
- An error strip that collapses on its exit draws `useLastShown(error)` (`motionhooks.ts`), not the live error, which
  is already null when the exit plays.
- CSS keyframes must be token-colored (`var(--color-*)` + `color-mix`) — no raw hex.
- Any live-drag / 1:1-with-pointer interaction stays un-eased. Never animate the drag itself; only
  its aftermath — reflow, settle, snap.
- **No cross-surface container transition.** Each surface's own entrance reveal *is* the swap.
  `CockpitShell` swaps by plain conditional render — no `AnimatePresence`/`layoutId` at that level,
  because a container transition fights the per-surface entrances.

## Per-surface design specs

`docs/superpowers/specs/` — `2026-07-03-cockpit-motion-system-design.md`,
`2026-07-03-collapsible-rail-and-cockpit-motion-gaps-design.md`, `2026-07-03-sessions-motion-design.md`,
`2026-07-03-shared-modals-motion-design.md`, `2026-07-04-activity-motion-design.md`,
`2026-07-04-channels-motion-design.md`, `2026-07-04-cross-surface-ctrlp-motion-design.md`,
`2026-07-04-files-diff-motion-design.md`, `2026-07-04-memory-motion-design.md`,
`2026-07-04-settings-motion-design.md`, `2026-07-04-usage-motion-design.md`.

Baseline strip that prepped the revamp: commit `a1a2889d`. Cockpit motion system: commit `b3ccce07`.
