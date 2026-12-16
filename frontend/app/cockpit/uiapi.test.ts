// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { CommandItem } from "@/app/cockpit/palette-commands";
import type { WorkspaceTab } from "@/app/view/agents/workspacemodel";
import { describe, expect, it, vi } from "vitest";
import {
    BUSY_POLL_MS,
    BUSY_WAIT_MS,
    callerName,
    isBusy,
    parseSurfaceAddress,
    resolveAction,
    revealError,
    revealLeavesTrail,
    revealTrail,
    revealWaitsForUser,
    selectionFor,
    toUiActions,
    USER_IDLE_MS,
    waitUntilIdle,
    type RevealedFile,
    type SelectionSnapshot,
} from "./uiapi";

// the tests never render the cockpit surface, and its component tree is most of this file's import time
vi.mock("@/app/view/agents/cockpitsurface", () => ({ CockpitSurface: () => null }));

const empty: SelectionSnapshot = {
    focusId: undefined,
    hubTab: null,
};

const item = (key: string, over: Partial<CommandItem> = {}): CommandItem => ({
    key,
    title: key,
    group: "Global",
    run: () => {},
    ...over,
});

describe("selectionFor", () => {
    it("reports the focused terminal on the Agent surface", () => {
        expect(selectionFor("agent", { ...empty, focusId: "t1" })).toEqual(["agent:t1"]);
        expect(selectionFor("agent", empty)).toEqual([]);
    });

    // Hub's pane is the jarvis selection: the tab it shows, in the address dialect
    it.each([
        [{ kind: "run", runId: "r1", view: "tasks" }, ["run:r1"]],
        [{ kind: "record", dossierId: "d1" }, ["task:d1"]],
        [{ kind: "initiative", effortId: "e1", view: "plan" }, ["effort:e1"]],
        [{ kind: "launcher", channelId: "c1" }, ["channel:c1"]],
        [{ kind: "history" }, []],
        [null, []],
    ] as [WorkspaceTab | null, string[]][])("reports Hub's shown tab %j as %j", (hubTab, want) => {
        expect(selectionFor("jarvis", { ...empty, hubTab })).toEqual(want);
    });

    it("reports nothing on surfaces without an addressed selection, whatever else is set", () => {
        const s: SelectionSnapshot = { focusId: "t1", hubTab: { kind: "record", dossierId: "d1" } };
        expect(selectionFor("usage", s)).toEqual([]);
        expect(selectionFor("cockpit", s)).toEqual([]);
    });
});

describe("toUiActions", () => {
    it("maps palette items to the wire shape, carrying destructive only when set", () => {
        expect(toUiActions([item("a", { title: "Do A", group: "G" }), item("b", { destructive: true })])).toEqual([
            { id: "a", label: "Do A", group: "G" },
            { id: "b", label: "b", group: "Global", destructive: true },
        ]);
    });
});

describe("resolveAction", () => {
    it("finds an available action by id", () => {
        const r = resolveAction([item("a"), item("b")], "b", "usage");
        expect("item" in r && r.item.key).toBe("b");
    });

    it("rejects an id that is not available now, pointing at the actions list", () => {
        const r = resolveAction([item("a")], "code:save", "usage");
        expect("error" in r && r.error).toBe(
            '"code:save" is not an available action on usage right now; see wsh ui actions'
        );
    });
});

describe("parseSurfaceAddress", () => {
    it("is null for a non-surface address, leaving it to the shared router", () => {
        expect(parseSurfaceAddress("run:r1")).toBeNull();
    });

    it("accepts rail surfaces, setup, settings and boards", () => {
        expect(parseSurfaceAddress("surface:usage")).toEqual({ surface: "usage" });
        expect(parseSurfaceAddress("surface:setup")).toEqual({ surface: "setup" });
        expect(parseSurfaceAddress("surface:settings")).toEqual({ surface: "settings" });
        expect(parseSurfaceAddress("surface:boards")).toEqual({ surface: "boards" });
    });

    it("rejects an unknown surface and lists the valid ones", () => {
        const r = parseSurfaceAddress("surface:nope");
        expect(r != null && "error" in r && r.error).toMatch(/^unknown surface "nope"; one of cockpit, /);
    });
});

describe("revealError", () => {
    it("names a superseded landing for what it is", () => {
        expect(revealError("run:r1", "superseded", "")).toBe("superseded by a newer navigation");
    });

    it("points an unsupported address at the grammar", () => {
        expect(revealError("bogus", "unsupported", "This item can't be opened")).toBe(
            'unsupported address "bogus"; see wsh ui reveal --help'
        );
    });

    it("passes the router's own message through otherwise", () => {
        expect(revealError("run:r1", "unavailable", "That run no longer exists")).toBe("That run no longer exists");
    });
});

describe("isBusy", () => {
    it("is busy just inside the idle window and idle at its edge", () => {
        expect(isBusy(10_000, 10_000 - USER_IDLE_MS + 1, false)).toBe(true);
        expect(isBusy(10_000, 10_000 - USER_IDLE_MS, false)).toBe(false);
    });

    it("is busy whenever a modal is open", () => {
        expect(isBusy(10_000, 0, true)).toBe(true);
    });
});

function fakeClock(start: number) {
    let t = start;
    return {
        now: () => t,
        sleep: async (ms: number) => {
            t += ms;
        },
    };
}

describe("waitUntilIdle", () => {
    it("returns at once when the user is idle", async () => {
        const c = fakeClock(10_000);
        expect(await waitUntilIdle({ ...c, lastKeyTs: () => 0, modalOpen: () => false })).toBe(true);
        expect(c.now()).toBe(10_000);
    });

    it("waits out a recent keystroke, then proceeds", async () => {
        const c = fakeClock(10_000);
        expect(await waitUntilIdle({ ...c, lastKeyTs: () => 10_000, modalOpen: () => false })).toBe(true);
        expect(c.now()).toBeGreaterThanOrEqual(10_000 + USER_IDLE_MS);
        expect(c.now()).toBeLessThan(10_000 + USER_IDLE_MS + BUSY_POLL_MS);
    });

    it("gives up after BUSY_WAIT_MS while a modal stays open", async () => {
        const c = fakeClock(10_000);
        expect(await waitUntilIdle({ ...c, lastKeyTs: () => 0, modalOpen: () => true })).toBe(false);
        expect(c.now()).toBeGreaterThanOrEqual(10_000 + BUSY_WAIT_MS);
    });
});

describe("revealWaitsForUser", () => {
    it("lets an agent attach its canvas while the user is busy", () => {
        expect(revealWaitsForUser("canvas:dag-activity-rail", "b1")).toBe(false);
        expect(revealWaitsForUser("canvas:t/States", "b1")).toBe(false);
    });

    it("lets an agent attach its brainstorm while the user is busy", () => {
        expect(revealWaitsForUser("brainstorm:consumer-lag-alerts", "b1")).toBe(false);
    });

    it("waits when the reveal moves the user", () => {
        // with no caller a canvas or brainstorm reveal jumps to the agent that has it open
        expect(revealWaitsForUser("canvas:dag-activity-rail", undefined)).toBe(true);
        expect(revealWaitsForUser("brainstorm:consumer-lag-alerts", undefined)).toBe(true);
        expect(revealWaitsForUser("run:abc", "b1")).toBe(true);
        expect(revealWaitsForUser("surface:files", "b1")).toBe(true);
        // show takes the user to the caller's canvas or brainstorm
        expect(revealWaitsForUser("canvas:dag-activity-rail", "b1", true)).toBe(true);
        expect(revealWaitsForUser("brainstorm:consumer-lag-alerts", "b1", true)).toBe(true);
    });
});

describe("revealTrail", () => {
    const KICKOFF = "brainstorm:lag-paging";
    it.each<[string, string, RevealedFile | undefined, string]>([
        [
            "a brainstorm by its title",
            "brainstorm:habit-streaks",
            { title: "Habit streaks" },
            'pi-1 opened the brainstorm "Habit streaks"',
        ],
        [
            "a brainstorm with no title yet by its topic",
            "brainstorm:habit-streaks",
            { title: " " },
            'pi-1 opened the brainstorm "habit-streaks"',
        ],
        [
            "a brainstorm not read by its topic",
            "brainstorm:habit-streaks",
            undefined,
            'pi-1 opened the brainstorm "habit-streaks"',
        ],
        [
            "a kickoff by its initiative's title",
            KICKOFF,
            { title: "Lag alerts", kickoff: { initiative: "Consumer lag paging" } },
            'pi-1 opened the kickoff of "Consumer lag paging"',
        ],
        [
            "a kickoff whose initiative is not found by its file's title",
            KICKOFF,
            { title: "Lag alerts", kickoff: {} },
            'pi-1 opened the kickoff of "Lag alerts"',
        ],
        ["a canvas by its topic", "canvas:t", undefined, 'pi-1 opened the canvas "t"'],
        ["a canvas board by its canvas's topic", "canvas:t/States", undefined, 'pi-1 opened the canvas "t"'],
        ["anything else by its address", "surface:usage", undefined, "pi-1: surface:usage"],
    ])("names %s", (_name, address, file, trail) => {
        expect(revealTrail("pi-1", address, file)).toBe(trail);
    });
});

describe("revealLeavesTrail", () => {
    it("announces a canvas the caller did not have attached", () => {
        expect(revealLeavesTrail("canvas:t", {})).toBe(true);
        expect(revealLeavesTrail("canvas:t", { canvas: "other" })).toBe(true);
    });

    it("stays quiet when the caller reveals the canvas it already has", () => {
        expect(revealLeavesTrail("canvas:t", { canvas: "t" })).toBe(false);
        expect(revealLeavesTrail("canvas:t/States", { canvas: "t" })).toBe(false);
    });

    it("announces a brainstorm the caller did not have attached", () => {
        expect(revealLeavesTrail("brainstorm:t", {})).toBe(true);
        expect(revealLeavesTrail("brainstorm:t", { brainstorm: "other" })).toBe(true);
        // a canvas of the same name is not the brainstorm
        expect(revealLeavesTrail("brainstorm:t", { canvas: "t" })).toBe(true);
    });

    it("stays quiet when the caller reveals the brainstorm it already has", () => {
        expect(revealLeavesTrail("brainstorm:t", { brainstorm: "t" })).toBe(false);
    });

    it("announces every other move", () => {
        expect(revealLeavesTrail("run:t", { canvas: "t", brainstorm: "t" })).toBe(true);
        expect(revealLeavesTrail("agent:t", { canvas: "t", brainstorm: "t" })).toBe(true);
    });
});

describe("callerName", () => {
    const roster = [{ blockId: "b1", name: "claude · waveterm" }];

    it("names the calling agent by its block", () => {
        expect(callerName(roster, "b1")).toBe("claude · waveterm");
    });

    it("falls back when the caller is unknown or absent", () => {
        expect(callerName(roster, "zz")).toBe("An agent");
        expect(callerName(roster, undefined)).toBe("An agent");
    });
});
