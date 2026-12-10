import { describe, expect, it } from "vitest";
import {
    arrivalKey,
    arrivalMoves,
    arrivalTarget,
    centerView,
    landArrival,
    type CenterInput,
    type FocusHolder,
} from "./arrivalfocus";

const terminal: CenterInput = {
    liveTerminal: true,
    ended: false,
    stage: false,
    rendered: false,
    pane: null,
    subagent: false,
};

describe("arrival target", () => {
    it.each<[string, Partial<CenterInput>, "xterm" | "surface"]>([
        ["Terminal with its xterm shown", {}, "xterm"],
        ["Rendered", { rendered: true }, "surface"],
        ["a canvas center", { pane: "canvas" }, "surface"],
        ["a brainstorm center", { pane: "brainstorm" }, "surface"],
        ["a judge center", { pane: "judge" }, "surface"],
        ["a subagent interior", { subagent: true }, "surface"],
        ["a subagent interior over Rendered", { subagent: true, rendered: true }, "surface"],
        ["no live terminal", { liveTerminal: false }, "surface"],
        ["an ended worker", { ended: true, liveTerminal: false }, "surface"],
        ["the Final stage", { stage: true, liveTerminal: false }, "surface"],
    ])("%s", (_name, over, want) => {
        expect(arrivalTarget(centerView({ ...terminal, ...over }))).toBe(want);
    });
});

describe("arrivalKey", () => {
    const key = (id: string, over: Partial<CenterInput>) => arrivalKey(id, centerView({ ...terminal, ...over }));

    it.each<[string, [string, Partial<CenterInput>], [string, Partial<CenterInput>]]>([
        ["another agent", ["a", {}], ["b", {}]],
        ["a view flip", ["a", {}], ["a", { rendered: true }]],
        ["a center view opening", ["a", {}], ["a", { pane: "canvas" }]],
        ["one center view for another", ["a", { pane: "canvas" }], ["a", { pane: "brainstorm" }]],
        ["a subagent interior opening", ["a", { rendered: true }], ["a", { rendered: true, subagent: true }]],
        ["the terminal going live", ["a", { liveTerminal: false }], ["a", {}]],
    ])("changes on %s", (_name, [idA, a], [idB, b]) => {
        expect(key(idA, a)).not.toBe(key(idB, b));
    });
});

describe("arrivalMoves", () => {
    it.each<[string, boolean, boolean, FocusHolder, boolean]>([
        ["on the surface, nothing focused", true, false, "other", true],
        ["off the Agent surface", false, false, "other", false],
        ["an open modal", true, true, "other", false],
        ["a visible field outside the surface's own inputs", true, false, "field", false],
        ["the surface's own box or xterm", true, false, "own-input", true],
    ])("%s", (_name, onAgentSurface, modalOpen, holder, want) => {
        expect(arrivalMoves({ onAgentSurface, modalOpen, holder })).toBe(want);
    });
});

describe("landArrival", () => {
    // a DOM that gains elements on demand, and a watcher that fires on each change until stopped
    const harness = () => {
        const focused: string[] = [];
        const present = new Set<string>();
        const listeners = new Set<() => void>();
        const el = (name: string) => ({ focus: () => focused.push(name) });
        return {
            focused,
            find: (name: string) => () => (present.has(name) ? el(name) : null),
            mount: (name: string) => {
                present.add(name);
                for (const fn of [...listeners]) fn();
            },
            watch: (fn: () => void) => {
                listeners.add(fn);
                return () => listeners.delete(fn);
            },
            watching: () => listeners.size,
        };
    };

    it("focuses a target already there", () => {
        const h = harness();
        h.mount("xterm-a");
        landArrival(h.find("xterm-a"), () => true, h.watch);
        expect(h.focused).toEqual(["xterm-a"]);
        expect(h.watching()).toBe(0);
    });

    it("waits for a target that mounts after the arrival, then stops watching", () => {
        const h = harness();
        landArrival(h.find("xterm-a"), () => true, h.watch);
        expect(h.focused).toEqual([]);
        h.mount("other");
        expect(h.focused).toEqual([]);
        h.mount("xterm-a");
        expect(h.focused).toEqual(["xterm-a"]);
        expect(h.watching()).toBe(0);
    });

    it("a later arrival cancels the pending one, so the previous agent's xterm never takes focus", () => {
        const h = harness();
        const cancel = landArrival(h.find("xterm-a"), () => true, h.watch);
        cancel();
        h.mount("xterm-b");
        landArrival(h.find("xterm-b"), () => true, h.watch);
        h.mount("xterm-a");
        expect(h.focused).toEqual(["xterm-b"]);
        expect(h.watching()).toBe(0);
    });

    it("a target that mounts once focus is claimed elsewhere does not take it", () => {
        const h = harness();
        let may = true;
        landArrival(h.find("xterm-a"), () => may, h.watch);
        may = false;
        h.mount("xterm-a");
        expect(h.focused).toEqual([]);
        expect(h.watching()).toBe(0);
    });
});
