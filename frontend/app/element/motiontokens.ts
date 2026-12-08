// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Single source of truth for cockpit motion. Feel = "Fluid" (calm): macro moments
// ~360ms on a gentle ease-out; micro-interactions stay fast. See
// docs/superpowers/specs/2026-07-03-cockpit-motion-system-design.md.
import type { Transition, Variants } from "motion/react";

export const MOTION = {
    durMacro: 0.36, // entrances, reflow
    durMicro: 0.14, // feedback, composer reveal
    durExit: 0.28, // exits leave a touch quicker than they arrive
    easeFluid: [0.22, 1, 0.36, 1] as [number, number, number, number],
} as const;

// Card entrance/exit. IMPORTANT: opacity + scale only — never x/y. Reorder.Item
// owns the x/y transform for drag + reorder; animating y here fights it.
export const cardVariants: Variants = {
    initial: { opacity: 0, scale: 0.97 },
    animate: { opacity: 1, scale: 1, transition: { duration: MOTION.durMacro, ease: MOTION.easeFluid } },
    exit: { opacity: 0, scale: 0.96, transition: { duration: MOTION.durExit, ease: MOTION.easeFluid } },
};

// Modal open/close (shared-modals surface). Scrim cross-fades; blur is static (animating
// backdrop-filter is a perf trap). Panel reuses the card entrance signature (moment 1).
export const modalBackdrop: Variants = {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: { duration: MOTION.durMicro, ease: MOTION.easeFluid } },
    exit: { opacity: 0, transition: { duration: MOTION.durExit, ease: MOTION.easeFluid } },
};

// Panel reuses moment 1's opacity+scale signature — one source of feel for cards and modals.
export const modalPanel = cardVariants;

// Sheet reveal (Jarvis detail sheet). A right-pinned full-height drawer slides in from the edge it is
// pinned to: a layer arriving from off-screen reads as navigation, where a centered scale reads as a
// dialog. x is safe here — cardVariants bans it because Reorder.Item owns that transform on cockpit
// cards, and a sheet has no such owner.
export const SHEET_SLIDE_PX = 24;
export const sheetPanel: Variants = {
    initial: { opacity: 0, x: SHEET_SLIDE_PX },
    animate: { opacity: 1, x: 0, transition: { duration: MOTION.durMacro, ease: MOTION.easeFluid } },
    exit: { opacity: 0, x: SHEET_SLIDE_PX, transition: { duration: MOTION.durExit, ease: MOTION.easeFluid } },
};

// Lift on grab (moment 8). Drop-settle is the Reorder.Item dragTransition already in place.
// Black shadow alpha (not a brand color) — matches the existing shadow-[...rgba(0,0,0,...)] usage.
export const reorderLift = { scale: 1.02, boxShadow: "0 12px 30px rgba(0,0,0,0.45)" };

// Composer reveal (moment 6): expand height + fade in.
export const composerReveal: Variants = {
    initial: { opacity: 0, height: 0 },
    animate: { opacity: 1, height: "auto", transition: { duration: MOTION.durMicro, ease: MOTION.easeFluid } },
    exit: { opacity: 0, height: 0, transition: { duration: MOTION.durMicro, ease: MOTION.easeFluid } },
};

// Pane reveal: composerReveal's signature on the macro duration. A composer strip is a few dozen
// pixels, so durMicro reads as a reveal there; a disclosure pane is several hundred, and the same
// 140ms on this ease covers ~90% of that distance in two frames — indistinguishable from a snap.
export const paneReveal: Variants = {
    initial: { opacity: 0, height: 0 },
    animate: { opacity: 1, height: "auto", transition: { duration: MOTION.durMacro, ease: MOTION.easeFluid } },
    exit: { opacity: 0, height: 0, transition: { duration: MOTION.durExit, ease: MOTION.easeFluid } },
};

// A finished turn's Worked line grows at paneReveal's exit timing while its work's pane closes, so the two heights
// trade in step and the rows below move once, instead of jumping down by the line and sliding back.
export const foldLineReveal: Variants = {
    initial: { opacity: 0, height: 0 },
    animate: { opacity: 1, height: "auto", transition: { duration: MOTION.durExit, ease: MOTION.easeFluid } },
    exit: { opacity: 0, height: 0, transition: { duration: MOTION.durExit, ease: MOTION.easeFluid } },
};

// Indicator slide: a shared-layout (layoutId) bar moving between sibling tabs. durMacro because easeFluid
// front-loads the travel, so the bar arrives in the first frames and the rest is settle; durMicro over a long
// jump reads as a snap. Named for the pattern so another tab strip can reuse it.
export const indicatorSlide: Transition = { duration: MOTION.durMacro, ease: MOTION.easeFluid };

// View swap: a pane trading what it shows (the next question, the design, another step). Opacity only, since a
// whole pane scaling reads as a zoom; no exit, so the old view leaves at once and two never stack in the flow.
export const viewFade: Variants = {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: { duration: MOTION.durMacro, ease: MOTION.easeFluid } },
};

// Micro swap: one small mark trading for another in place (a status glyph, copy -> copied). Opacity only and
// micro both ways, so the old mark and the new one overlap briefly instead of blinking through an empty frame.
export const microFade: Variants = {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: { duration: MOTION.durMicro, ease: MOTION.easeFluid } },
    exit: { opacity: 0, transition: { duration: MOTION.durMicro, ease: MOTION.easeFluid } },
};

// Popover / dropdown reveal. Opacity + scale only (never x/y — consistent with cardVariants); the
// panel scales from its anchor corner via a per-site transform-origin. Snappy in and out — a dropdown
// dismiss should not linger.
export const popoverReveal: Variants = {
    initial: { opacity: 0, scale: 0.96 },
    animate: { opacity: 1, scale: 1, transition: { duration: MOTION.durMicro, ease: MOTION.easeFluid } },
    exit: { opacity: 0, scale: 0.96, transition: { duration: MOTION.durMicro, ease: MOTION.easeFluid } },
};

// Narration burst guard (moment 5): only prose and a lone thought fade in. Tool-action bursts never animate, so a
// fast stream of tool lines cannot strobe; the person's own message lands at once, since they just typed it.
const NARRATED_KINDS = new Set(["message", "thought"]);
export function shouldFadeEntry(kind: string): boolean {
    return NARRATED_KINDS.has(kind);
}

// CSS-transition form of easeFluid (Framer wants the array; CSS `transition:` wants the string).
export const easeFluidCss = `cubic-bezier(${MOTION.easeFluid.join(", ")})`;

// Disclosure chevron turn: pair with `transition-transform motion-reduce:transition-none` on the icon. Only the
// timing lives here, so reduced motion (transition-property: none) still wins over the inline style.
export const turnTransition = { transitionDuration: `${MOTION.durMicro}s`, transitionTimingFunction: easeFluidCss };

// Ambient (moment 18): on the Cockpit, motion shows ongoing state rather than changes. A change lands near-instantly on
// a snap curve, so the board reads as already there; what keeps moving is a state that lasts (the working scan line and
// the asking breath: tailwindsetup.css's .scan-line and pulse.ts's pulse-breathe). Seconds, as Framer takes them.
export const AMBIENT = {
    ease: [0.2, 0, 0, 1] as [number, number, number, number],
    refit: 0.15,
    enter: 0.15,
    exit: 0.12,
    slide: 0.15,
} as const;
export const easeSnapCss = `cubic-bezier(${AMBIENT.ease.join(", ")})`;

// A tile appearing or vanishing: opacity only, as cardVariants, since the tile's box is its grid cell.
export const ambientTileVariants: Variants = {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: { duration: AMBIENT.enter, ease: AMBIENT.ease } },
    exit: { opacity: 0, transition: { duration: AMBIENT.exit, ease: AMBIENT.ease } },
};

// Something sliding to its new place under Ambient: the selection ring, the Preview footer.
export const ambientSlide: Transition = { duration: AMBIENT.slide, ease: AMBIENT.ease };

// Tile settle: a Cockpit tile easing to a new rectangle (a refit, a drop, a session count's new grid), on Ambient's
// refit: the tile is already where the pointer or the key put it, so this only lands it. CSS, since a tile's box is a
// calc() of the board's; the property list is a class, so reduced motion (transition-property: none) still wins over
// the inline timing.
export const tileSettle = { transitionDuration: `${AMBIENT.refit}s`, transitionTimingFunction: easeSnapCss };
export const tileSettleClass = "transition-[left,top,width,height] motion-reduce:transition-none";

// Completion settle (moment 4): the one-shot `@keyframes settle` in tailwindsetup.css, gated by useSettle. A
// literal so Tailwind's scanner sees the class; 0.5s matches useSettle's hold.
export const settleClass = "animate-[settle_0.5s_ease-out] motion-reduce:animate-none";

// Step slide (moment 10): moving forward or back through a sequence (question N -> N+1, the next screenshot).
// x is what says "forward/back", so the content travels along it, entering from the side the sequence moves
// toward; the `custom` value is the direction (+1 next, -1 previous). Paired with mode="wait" in StepSwap, so
// the old step leaves before the new one arrives and two never overlap.
const STEP_SLIDE_PX = 16;
export const stepSlide: Variants = {
    initial: (dir: number) => ({ opacity: 0, x: STEP_SLIDE_PX * dir }),
    animate: { opacity: 1, x: 0, transition: { duration: MOTION.durMacro, ease: MOTION.easeFluid } },
    exit: (dir: number) => ({
        opacity: 0,
        x: -STEP_SLIDE_PX * dir,
        transition: { duration: MOTION.durExit, ease: MOTION.easeFluid },
    }),
};

// Bar fill (moment 11): a progress bar's fill growing by the amount progress moved, rather than jumping. A CSS
// transition, since the fill is a width/flex-grow the caller already sets inline; a literal so Tailwind sees it.
export const barFillClass =
    "transition-[flex-grow,width,transform] duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none";

// Tick roll (moment 12): a count that changes rolls, so the eye catches which number moved. The `custom` value is
// the direction (+1 larger: the old value leaves upward and the new one rises from below; -1 the reverse). Micro,
// because a number is a small mark, and opacity rides with it so the two never read as one smeared glyph.
const TICK_ROLL_Y = "60%";
export const tickRoll: Variants = {
    initial: (dir: number) => ({ opacity: 0, y: dir < 0 ? `-${TICK_ROLL_Y}` : TICK_ROLL_Y }),
    animate: { opacity: 1, y: "0%", transition: { duration: MOTION.durMicro, ease: MOTION.easeFluid } },
    exit: (dir: number) => ({
        opacity: 0,
        y: dir < 0 ? TICK_ROLL_Y : `-${TICK_ROLL_Y}`,
        transition: { duration: MOTION.durMicro, ease: MOTION.easeFluid },
    }),
};

// Error nudge (moment 13): an inline error that appears after a user action shakes once, so it reads as "your
// action failed, here" rather than as text that was always there. x only, so reduced motion (which drops
// transforms) keeps the error and loses the shake. Callers mount it under AnimatePresence initial={false}, so an
// error already showing when the view mounts does not nudge.
const ERROR_NUDGE_X = [0, -4, 4, -2, 2, 0];
export const errorNudge: Variants = {
    initial: { x: 0 },
    animate: { x: ERROR_NUDGE_X, transition: { duration: MOTION.durExit, ease: MOTION.easeFluid } },
};

// Change flash (moment 14): a one-shot accent wash on a value that changed under the user (a run's next step, a
// task's state). Plays `@keyframes changeFlash` in tailwindsetup.css, gated by useChangeFlash; CHANGE_FLASH_MS is
// that hook's hold and the keyframe's length. Long, because the wash must outlast a glance away and back.
export const CHANGE_FLASH_MS = 1200;
export const changeFlashClass = "animate-[changeFlash_1.2s_ease-out] motion-reduce:animate-none";

// Auto height (moment 15): a card following its content's height ("this grew because its content did").
export const autoHeightTransition: Transition = { duration: MOTION.durMacro, ease: MOTION.easeFluid };

// Draw check (moment 16): a check's stroke drawing on says "this just finished"; DrawCheck's path inherits these
// from its svg, so AnimatePresence initial={false} mounts an already-done check drawn.
export const drawCheck: Variants = {
    hidden: { pathLength: 0 },
    drawn: { pathLength: 1, transition: { duration: MOTION.durMacro, ease: MOTION.easeFluid } },
};

// Morph (moment 17): the transition for a layout/layoutId element moving between two places or sizes (Fit <->
// Actual, a chip's selection, a row changing sections), so it reads as the same thing, now here.
export const morphTransition: Transition = { duration: MOTION.durMacro, ease: MOTION.easeFluid };

// Room (moment 19): an item that takes up room in a row (a tab, a tab's label or dot) opens its space on the macro
// curve and its content fades in once there is room for it; leaving, the content goes first and the space closes
// behind it, on the exit duration. Width, not scale, so the row's neighbours follow it. `gap` is the margin before
// the item, which opens and closes with it. Use as initial="hidden" animate="shown" exit="hidden"
export function roomReveal(width: number | "auto", gap = 0): Variants {
    const fade = { duration: MOTION.durMicro, ease: MOTION.easeFluid };
    return {
        hidden: {
            width: 0,
            marginLeft: 0,
            opacity: 0,
            transition: { duration: MOTION.durExit, ease: MOTION.easeFluid, opacity: fade },
        },
        shown: {
            width,
            marginLeft: gap,
            opacity: 1,
            transition: {
                duration: MOTION.durMacro,
                ease: MOTION.easeFluid,
                opacity: { ...fade, delay: MOTION.durMicro },
            },
        },
    };
}

// No-cascade entrance guard (shared by Channels, Files, and future list surfaces). Switching the
// active `key` (channel / files source / …) reseeds silently so a whole-list swap never cascades;
// only ids that arrive while the key is unchanged animate in. Pure — callers hold the returned
// state in a ref. See docs/superpowers/specs/2026-07-04-files-diff-motion-design.md.
export interface EntranceState {
    key: string | undefined;
    seen: Set<string>;
}

export function initialEntranceState(): EntranceState {
    return { key: undefined, seen: new Set() };
}

export function computeEntrances(
    prev: EntranceState,
    key: string | undefined,
    ids: string[]
): { animate: Set<string>; state: EntranceState } {
    if (key !== prev.key) {
        return { animate: new Set(), state: { key, seen: new Set(ids) } };
    }
    const animate = new Set<string>();
    const seen = new Set(prev.seen);
    for (const id of ids) {
        if (!seen.has(id)) {
            animate.add(id);
            seen.add(id);
        }
    }
    return { animate, state: { key, seen } };
}
