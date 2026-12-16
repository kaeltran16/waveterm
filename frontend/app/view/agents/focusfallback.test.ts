import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom } from "jotai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fallbackFocus, fallbackFocusAtom, holdFallback, watchFallbackFocus, type TreePlace } from "./focusfallback";
import type { Lineage, RunRole } from "./runlineage";

const lead: RunRole = { kind: "lead", runId: "r" };
const onT1: RunRole = { kind: "worker", leadRunId: "r", taskId: "t-1" };
const onT2: RunRole = { kind: "worker", leadRunId: "r", taskId: "t-2" };
const lineage = (roles: Record<string, RunRole>): Lineage => ({ roles, runs: {} });
const place = (order: string[], roles: Record<string, RunRole> = {}): TreePlace => ({ order, lineage: lineage(roles) });

// the tree before the focused row left: a plain agent, a run's lead with two workers, an agent and the worker it started
const before = place(["a", "lead", "w1", "w2", "p", "kid"], { lead, w1: onT1, w2: onT2 });

describe("fallbackFocus", () => {
    it.each<
        [string, { id: string; parentTabId?: string }, TreePlace, TreePlace, string | undefined, string | undefined]
    >([
        [
            "a worker that lands stays on its ended row",
            { id: "w1" },
            before,
            place(["a", "lead", "ended:r:t-1", "w2", "p", "kid"], { lead, w2: onT2, "ended:r:t-1": onT1 }),
            "ended:r:t-1",
            "ended",
        ],
        [
            "a landed worker's ended row under a closed fold still holds it",
            { id: "w1" },
            before,
            place(["a", "lead", "w2", "p", "kid"], { lead, w2: onT2, "ended:r:t-1": onT1 }),
            "ended:r:t-1",
            "ended",
        ],
        [
            "a worker gone with no ended row goes to its run's lead",
            { id: "w1" },
            before,
            place(["a", "lead", "w2", "p", "kid"], { lead, w2: onT2 }),
            "lead",
            "lead",
        ],
        [
            "an ended row whose task started over goes to its lead",
            { id: "ended:r:t-1" },
            place(["a", "lead", "ended:r:t-1", "w2"], { lead, w2: onT2, "ended:r:t-1": onT1 }),
            place(["a", "lead", "w2"], { lead, w2: onT2 }),
            "lead",
            "lead",
        ],
        [
            "a worker an agent started goes to that agent",
            { id: "kid", parentTabId: "p" },
            before,
            place(["a", "lead", "w1", "w2", "p"], { lead, w1: onT1, w2: onT2 }),
            "p",
            "parent",
        ],
        [
            "a worker whose parent left too goes to the row after it",
            { id: "w2", parentTabId: "gone" },
            before,
            place(["a", "p", "kid"]),
            "p",
            "neighbour",
        ],
        [
            "a closed agent goes to the row after it, never the first",
            { id: "p" },
            before,
            place(["a", "lead", "w1", "w2", "kid"], { lead, w1: onT1, w2: onT2 }),
            "kid",
            "neighbour",
        ],
        [
            "a closed run goes to the row after its rows",
            { id: "lead" },
            before,
            place(["a", "p", "kid"]),
            "p",
            "neighbour",
        ],
        [
            "the last row goes to the row before it",
            { id: "kid", parentTabId: "p2" },
            before,
            place(["a", "lead", "w1", "w2"], { lead, w1: onT1, w2: onT2 }),
            "w2",
            "neighbour",
        ],
        ["nothing left holds nothing", { id: "a" }, place(["a"]), place([]), undefined, undefined],
    ])("%s", (_name, gone, was, now, id, kind) => {
        const got = fallbackFocus(gone, was, now);
        expect(got?.id).toBe(id);
        expect(got?.kind).toBe(kind);
    });
});

describe("fallbackFocusAtom", () => {
    let focusIdAtom: PrimitiveAtom<string | undefined>;
    let target: EventTarget;
    let stop: () => void;
    beforeEach(() => {
        focusIdAtom = atom<string | undefined>("a") as PrimitiveAtom<string | undefined>;
        target = new EventTarget();
        stop = watchFallbackFocus(focusIdAtom, target);
        holdFallback(focusIdAtom, "lead");
    });
    afterEach(() => {
        stop();
        globalStore.set(fallbackFocusAtom, null);
    });

    it("is set by the fallback, with the focus", () => {
        expect(globalStore.get(fallbackFocusAtom)).toBe("lead");
        expect(globalStore.get(focusIdAtom)).toBe("lead");
    });

    it("is cleared by another write of the focus", () => {
        globalStore.set(focusIdAtom, "p");
        expect(globalStore.get(fallbackFocusAtom)).toBeNull();
    });

    it("is cleared by a pointer press", () => {
        target.dispatchEvent(new Event("pointerdown"));
        expect(globalStore.get(fallbackFocusAtom)).toBeNull();
    });

    it.each<[string, string, string | null]>([
        ["a digit keeps it", "1", "lead"],
        ["Enter keeps it", "Enter", "lead"],
        ["Backspace keeps it", "Backspace", "lead"],
        ["a modifier alone keeps it", "Shift", "lead"],
        ["a letter clears it", "j", null],
        ["an arrow clears it", "ArrowDown", null],
        ["Esc clears it", "Escape", null],
    ])("on a key: %s", (_name, key, want) => {
        target.dispatchEvent(Object.assign(new Event("keydown"), { key }));
        expect(globalStore.get(fallbackFocusAtom)).toBe(want);
    });
});
