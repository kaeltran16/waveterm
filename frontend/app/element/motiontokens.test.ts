// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
    AMBIENT,
    CHANGE_FLASH_MS,
    MOTION,
    ambientSlide,
    ambientTileVariants,
    autoHeightTransition,
    barFillClass,
    cardVariants,
    changeFlashClass,
    composerReveal,
    computeEntrances,
    drawCheck,
    easeFluidCss,
    easeSnapCss,
    errorNudge,
    initialEntranceState,
    indicatorSlide,
    microFade,
    modalBackdrop,
    modalPanel,
    morphTransition,
    paneReveal,
    popoverReveal,
    settleClass,
    sheetPanel,
    shouldFadeEntry,
    stepSlide,
    tickRoll,
    tileSettle,
    turnTransition,
    viewFade,
} from "./motiontokens";

describe("motiontokens", () => {
    it("uses the Fluid feel: macro ~360ms on the chosen ease curve", () => {
        expect(MOTION.durMacro).toBeCloseTo(0.36);
        expect(MOTION.durExit).toBeLessThan(MOTION.durMacro); // exits leave quicker
        expect(MOTION.easeFluid).toEqual([0.22, 1, 0.36, 1]);
    });

    it("card entrance animates opacity/scale only (never x/y — Reorder owns the transform)", () => {
        expect(cardVariants.initial).not.toHaveProperty("y");
        expect(cardVariants.initial).not.toHaveProperty("x");
        // Variant is a union that includes a resolver function; these presets are plain
        // target objects, so assert the shape we're testing.
        expect((cardVariants.initial as { opacity: number }).opacity).toBe(0);
        expect((cardVariants.animate as { opacity: number }).opacity).toBe(1);
    });

    it("only narrates message/user entries — tool bursts do not fade (burst guard)", () => {
        expect(shouldFadeEntry("message")).toBe(true);
        expect(shouldFadeEntry("user")).toBe(false);
        expect(shouldFadeEntry("thought")).toBe(true);
        expect(shouldFadeEntry("action")).toBe(false);
    });

    it("modal backdrop cross-fades: micro in, exit out, fluid ease", () => {
        expect((modalBackdrop.initial as { opacity: number }).opacity).toBe(0);
        expect((modalBackdrop.animate as any).opacity).toBe(1);
        expect((modalBackdrop.animate as any).transition.duration).toBeCloseTo(MOTION.durMicro);
        expect((modalBackdrop.exit as any).transition.duration).toBeCloseTo(MOTION.durExit);
        expect((modalBackdrop.animate as any).transition.ease).toEqual(MOTION.easeFluid);
    });

    it("modal panel reuses the card entrance signature (single source of feel)", () => {
        expect(modalPanel).toBe(cardVariants);
    });

    it("the sheet slides from the edge it is pinned to, and leaves quicker than it arrives", () => {
        expect((sheetPanel.initial as { x: number }).x).toBeGreaterThan(0);
        expect((sheetPanel.animate as { x: number }).x).toBe(0);
        expect((sheetPanel.animate as any).transition.duration).toBeCloseTo(MOTION.durMacro);
        expect((sheetPanel.exit as any).transition.duration).toBeCloseTo(MOTION.durExit);
        expect((sheetPanel.animate as any).transition.ease).toEqual(MOTION.easeFluid);
    });
});

describe("viewFade", () => {
    it("fades opacity only on the macro duration, with no exit so swapped views never stack", () => {
        expect(viewFade.initial).toEqual({ opacity: 0 });
        expect((viewFade.animate as any).opacity).toBe(1);
        expect((viewFade.animate as any).transition.duration).toBeCloseTo(MOTION.durMacro);
        expect((viewFade.animate as any).transition.ease).toEqual(MOTION.easeFluid);
        expect(viewFade).not.toHaveProperty("exit");
    });
});

describe("popoverReveal", () => {
    it("reveals opacity+scale only (never x/y), snappy in and out", () => {
        expect(popoverReveal.initial).not.toHaveProperty("x");
        expect(popoverReveal.initial).not.toHaveProperty("y");
        expect((popoverReveal.initial as { opacity: number }).opacity).toBe(0);
        expect((popoverReveal.initial as { scale: number }).scale).toBeCloseTo(0.96);
        expect((popoverReveal.animate as any).opacity).toBe(1);
        expect((popoverReveal.animate as any).scale).toBe(1);
        expect((popoverReveal.animate as any).transition.duration).toBeCloseTo(MOTION.durMicro);
        expect((popoverReveal.exit as any).transition.duration).toBeCloseTo(MOTION.durMicro);
        expect((popoverReveal.animate as any).transition.ease).toEqual(MOTION.easeFluid);
    });
});

describe("easeFluidCss", () => {
    it("is the css cubic-bezier form of MOTION.easeFluid", () => {
        expect(easeFluidCss).toBe(`cubic-bezier(${MOTION.easeFluid.join(", ")})`);
        expect(easeFluidCss).toBe("cubic-bezier(0.22, 1, 0.36, 1)");
    });
});

describe("computeEntrances", () => {
    it("first mount animates nothing and seeds seen", () => {
        const r = computeEntrances(initialEntranceState(), "k1", ["a", "b"]);
        expect([...r.animate]).toEqual([]);
        expect([...r.state.seen].sort()).toEqual(["a", "b"]);
        expect(r.state.key).toBe("k1");
    });

    it("switching key animates nothing and reseeds", () => {
        const first = computeEntrances(initialEntranceState(), "k1", ["a", "b"]);
        const r = computeEntrances(first.state, "k2", ["x", "y"]);
        expect([...r.animate]).toEqual([]);
        expect([...r.state.seen].sort()).toEqual(["x", "y"]);
        expect(r.state.key).toBe("k2");
    });

    it("same-key append animates only the new ids", () => {
        const first = computeEntrances(initialEntranceState(), "k1", ["a", "b"]);
        const r = computeEntrances(first.state, "k1", ["a", "b", "c"]);
        expect([...r.animate]).toEqual(["c"]);
        expect([...r.state.seen].sort()).toEqual(["a", "b", "c"]);
    });

    it("undefined key (no source) seeds silently", () => {
        const r = computeEntrances(initialEntranceState(), undefined, []);
        expect([...r.animate]).toEqual([]);
        expect(r.state.key).toBeUndefined();
    });

    it("a removed id does not error and stays remembered", () => {
        const first = computeEntrances(initialEntranceState(), "k1", ["a", "b"]);
        const r = computeEntrances(first.state, "k1", ["a"]);
        expect([...r.animate]).toEqual([]);
        expect(r.state.seen.has("b")).toBe(true);
    });
});

describe("paneReveal", () => {
    it("reveals height+opacity on the macro duration, unlike the micro composer strip", () => {
        expect(paneReveal.initial).toEqual({ opacity: 0, height: 0 });
        expect(paneReveal.animate).toMatchObject({ opacity: 1, height: "auto" });
        // the whole point of the primitive: a pane-sized box needs the macro duration to read as motion
        expect((paneReveal.animate as any).transition.duration).toBe(MOTION.durMacro);
        expect((composerReveal.animate as any).transition.duration).toBe(MOTION.durMicro);
    });

    it("leaves a touch quicker than it arrives, like every other exit", () => {
        expect((paneReveal.exit as any).transition.duration).toBe(MOTION.durExit);
    });
});

describe("indicatorSlide", () => {
    it("moves a shared-layout indicator on the macro duration and the fluid ease", () => {
        expect(indicatorSlide).toEqual({ duration: MOTION.durMacro, ease: MOTION.easeFluid });
        expect(indicatorSlide.duration).toBeCloseTo(0.36);
    });
});

describe("microFade", () => {
    it("swaps a mark on opacity alone, micro in and out on the fluid ease", () => {
        expect(microFade.initial).toEqual({ opacity: 0 });
        expect(microFade.animate).toMatchObject({ opacity: 1 });
        expect(microFade.exit).toMatchObject({ opacity: 0 });
        expect((microFade.animate as any).transition).toEqual({ duration: MOTION.durMicro, ease: MOTION.easeFluid });
        expect((microFade.exit as any).transition).toEqual({ duration: MOTION.durMicro, ease: MOTION.easeFluid });
    });
});

describe("turnTransition", () => {
    it("times a chevron turn from the tokens and leaves the property to the reducible class", () => {
        expect(turnTransition).toEqual({
            transitionDuration: `${MOTION.durMicro}s`,
            transitionTimingFunction: easeFluidCss,
        });
        expect(turnTransition).not.toHaveProperty("transition");
        expect(turnTransition).not.toHaveProperty("transitionProperty");
    });
});

describe("settleClass", () => {
    it("plays the settle keyframe once and is dropped under reduced motion", () => {
        expect(settleClass).toContain("animate-[settle_");
        expect(settleClass).toContain("motion-reduce:animate-none");
    });
});

describe("stepSlide", () => {
    const x = (v: unknown, dir: number) => (v as (d: number) => { x: number })(dir).x;

    it("enters from the side the sequence moves toward and leaves to the other", () => {
        expect(Math.sign(x(stepSlide.initial, 1))).toBe(1);
        expect(Math.sign(x(stepSlide.exit, 1))).toBe(-1);
        expect(Math.sign(x(stepSlide.initial, -1))).toBe(-1);
        expect(Math.sign(x(stepSlide.exit, -1))).toBe(1);
        expect((stepSlide.animate as any).x).toBe(0);
    });

    it("arrives on the macro duration and leaves on the exit one", () => {
        expect((stepSlide.animate as any).transition).toEqual({ duration: MOTION.durMacro, ease: MOTION.easeFluid });
        expect((stepSlide.exit as any)(1).transition).toEqual({ duration: MOTION.durExit, ease: MOTION.easeFluid });
    });
});

describe("tickRoll", () => {
    const y = (v: unknown, dir: number) => (v as (d: number) => { y: string })(dir).y;

    it("a larger number rises in from below while the old one leaves upward, and the reverse", () => {
        expect(y(tickRoll.initial, 1)).not.toMatch(/^-/);
        expect(y(tickRoll.exit, 1)).toMatch(/^-/);
        expect(y(tickRoll.initial, -1)).toMatch(/^-/);
        expect(y(tickRoll.exit, -1)).not.toMatch(/^-/);
    });

    it("rolls on the micro duration", () => {
        expect((tickRoll.animate as any).transition.duration).toBe(MOTION.durMicro);
    });
});

describe("barFillClass", () => {
    it("transitions the fill on the macro duration and the fluid ease, and not under reduced motion", () => {
        expect(barFillClass).toContain(`duration-[${MOTION.durMacro * 1000}ms]`);
        expect(barFillClass).toContain(`ease-[cubic-bezier(${MOTION.easeFluid.join(",")})]`);
        expect(barFillClass).toContain("flex-grow");
        expect(barFillClass).toContain("motion-reduce:transition-none");
    });
});

describe("errorNudge", () => {
    it("nudges once and comes to rest where it started, on the exit duration", () => {
        const xs = (errorNudge.animate as any).x as number[];
        expect(xs[0]).toBe(0);
        expect(xs.at(-1)).toBe(0);
        expect(xs.some((v) => v !== 0)).toBe(true);
        expect((errorNudge.animate as any).transition.duration).toBe(MOTION.durExit);
    });
});

describe("changeFlashClass", () => {
    it("plays the changeFlash keyframe for the hook's hold and is dropped under reduced motion", () => {
        expect(changeFlashClass).toContain(`animate-[changeFlash_${CHANGE_FLASH_MS / 1000}s_`);
        expect(changeFlashClass).toContain("motion-reduce:animate-none");
    });
});

describe("drawCheck", () => {
    it("draws the path from nothing to whole on the macro duration", () => {
        expect(drawCheck.hidden).toEqual({ pathLength: 0 });
        expect((drawCheck.drawn as any).pathLength).toBe(1);
        expect((drawCheck.drawn as any).transition.duration).toBe(MOTION.durMacro);
    });
});

describe("morphTransition and autoHeightTransition", () => {
    it("move on the macro duration and the fluid ease", () => {
        expect(morphTransition).toEqual({ duration: MOTION.durMacro, ease: MOTION.easeFluid });
        expect(autoHeightTransition).toEqual({ duration: MOTION.durMacro, ease: MOTION.easeFluid });
    });
});

describe("Ambient (moment 18)", () => {
    it("changes land in 150ms on the snap curve, and leave in 120ms", () => {
        expect(AMBIENT).toEqual({ ease: [0.2, 0, 0, 1], refit: 0.15, enter: 0.15, exit: 0.12, slide: 0.15 });
        expect(easeSnapCss).toBe("cubic-bezier(0.2, 0, 0, 1)");
    });

    it("a tile appears and vanishes on opacity alone", () => {
        expect(ambientTileVariants.initial).toEqual({ opacity: 0 });
        expect(ambientTileVariants.animate).toEqual({
            opacity: 1,
            transition: { duration: 0.15, ease: [0.2, 0, 0, 1] },
        });
        expect(ambientTileVariants.exit).toEqual({ opacity: 0, transition: { duration: 0.12, ease: [0.2, 0, 0, 1] } });
        expect(ambientSlide).toEqual({ duration: 0.15, ease: [0.2, 0, 0, 1] });
    });

    it("a tile settles to a new rectangle on the ambient refit, timing only", () => {
        expect(tileSettle).toEqual({
            transitionDuration: "0.15s",
            transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
        });
    });
});
