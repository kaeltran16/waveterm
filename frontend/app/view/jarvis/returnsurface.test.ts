// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { atom } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SurfaceKey } from "../agents/agents";
import { backToOrigin, forgetOrigin, landOn, returnToOrigin, returnWhenClosed, switchSurface } from "./returnsurface";

const surfaceAtom = atom<SurfaceKey>("agent");
const surface = () => globalStore.get(surfaceAtom);

afterEach(() => {
    vi.restoreAllMocks();
});

beforeEach(() => {
    forgetOrigin();
    globalStore.set(surfaceAtom, "agent");
});

describe("return to the surface a jump left", () => {
    it("goes back when the thing the jump opened closes", () => {
        landOn(surfaceAtom, "jarvis", "dag");
        expect(surface()).toBe("jarvis");
        returnToOrigin("dag");
        expect(surface()).toBe("agent");
    });

    it("returns once: a second close stays put", () => {
        landOn(surfaceAtom, "jarvis", "dag");
        returnToOrigin("dag");
        globalStore.set(surfaceAtom, "jarvis");
        returnToOrigin("dag");
        expect(surface()).toBe("jarvis");
    });

    it("hands the return to what the jump opened on top", () => {
        landOn(surfaceAtom, "jarvis");
        returnWhenClosed("dag");
        returnToOrigin("dag");
        expect(surface()).toBe("agent");
    });

    it("puts away what the jump left open underneath, only when it goes back", () => {
        let underneath = true;
        landOn(surfaceAtom, "jarvis");
        returnWhenClosed("dag", () => (underneath = false));
        globalStore.set(surfaceAtom, "usage");
        returnToOrigin("dag");
        expect(underneath).toBe(true);
        landOn(surfaceAtom, "jarvis");
        returnWhenClosed("dag", () => (underneath = false));
        returnToOrigin("dag");
        expect(underneath).toBe(false);
    });

    it("adds nothing for a jump made from the destination", () => {
        landOn(surfaceAtom, "jarvis", "dag");
        landOn(surfaceAtom, "jarvis");
        returnToOrigin("dag");
        expect(surface()).toBe("agent");
    });

    it("stays put when the thing opened over the destination was opened from there", () => {
        landOn(surfaceAtom, "jarvis");
        landOn(surfaceAtom, "jarvis");
        returnWhenClosed("dag");
        returnToOrigin("dag");
        expect(surface()).toBe("jarvis");
    });

    it("forgets the trail once something else sets the surface", () => {
        landOn(surfaceAtom, "jarvis", "dag");
        globalStore.set(surfaceAtom, "usage");
        globalStore.set(surfaceAtom, "jarvis");
        returnToOrigin("dag");
        expect(backToOrigin()).toBe(false);
        expect(surface()).toBe("jarvis");
    });
});

describe("back over a jump", () => {
    it("has nowhere to go with no jump made", () => {
        expect(backToOrigin()).toBe(false);
        expect(surface()).toBe("agent");
    });

    it("goes back over a jump that has nothing to close", () => {
        landOn(surfaceAtom, "code");
        expect(backToOrigin()).toBe(true);
        expect(surface()).toBe("agent");
        expect(backToOrigin()).toBe(false);
    });

    it("stops watching the surface once the last jump is gone", () => {
        const unsubscribed = vi.fn();
        const sub = globalStore.sub.bind(globalStore);
        vi.spyOn(globalStore, "sub").mockImplementation((target, listener) => {
            const unsub = sub(target, listener);
            return () => {
                unsubscribed();
                unsub();
            };
        });
        landOn(surfaceAtom, "jarvis", "dag");
        landOn(surfaceAtom, "code");
        expect(backToOrigin()).toBe(true);
        expect(unsubscribed).not.toHaveBeenCalled();
        expect(backToOrigin()).toBe(true);
        expect(unsubscribed).toHaveBeenCalledTimes(1);
    });

    it("walks back through a chain of jumps, one at a time", () => {
        landOn(surfaceAtom, "jarvis", "dag");
        landOn(surfaceAtom, "code");
        expect(backToOrigin()).toBe(true);
        expect(surface()).toBe("jarvis");
        // the DAG the first jump opened still returns to where that jump began
        returnToOrigin("dag");
        expect(surface()).toBe("agent");
    });
});

describe("a hand switch, by key or rail", () => {
    it.each<[string, () => void, SurfaceKey[]]>([
        [
            "replaces a router trail",
            () => (landOn(surfaceAtom, "jarvis"), switchSurface(surfaceAtom, "usage")),
            ["jarvis"],
        ],
        [
            "takes a router jump on top of it, walked back one at a time",
            () => (switchSurface(surfaceAtom, "settings"), landOn(surfaceAtom, "usage")),
            ["settings", "agent"],
        ],
        [
            "onto Agent remembers the surface left",
            () => (switchSurface(surfaceAtom, "files"), switchSurface(surfaceAtom, "agent")),
            ["files"],
        ],
        [
            "onto the surface already shown keeps the trail",
            () => (landOn(surfaceAtom, "jarvis"), switchSurface(surfaceAtom, "jarvis")),
            ["agent"],
        ],
    ])("%s", (_name, moves, visited) => {
        moves();
        const walked: SurfaceKey[] = [];
        while (backToOrigin()) {
            walked.push(surface());
        }
        expect(walked).toEqual(visited);
    });
});
