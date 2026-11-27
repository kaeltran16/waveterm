// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import {
    anchoredSessions,
    dismissedCursor,
    resolveCursor,
    stepCursor,
    type ArrowKey,
    type GridPath,
    type GridTrail,
} from "./cockpitgridmodel";
import type { CockpitSession, SessionState } from "./cockpitsessionmodel";

// WIDE 5 on a 2 x 3 board: a spans the left column's top two cells and e its bottom one; b, c, d stack on the right
const PATH: GridPath = {
    grid: ["a", "b", "c", "d", "e"],
    idle: ["i1", "i2"],
    layout: {
        0: { x: 0, y: 0, w: 1, h: 2 },
        1: { x: 1, y: 0, w: 1, h: 1 },
        2: { x: 1, y: 1, w: 1, h: 1 },
        3: { x: 1, y: 2, w: 1, h: 1 },
        4: { x: 0, y: 2, w: 1, h: 1 },
    },
};

// a top row of a and a two-wide b over a three-wide c
const WIDE_BOTTOM: GridPath = {
    grid: ["a", "b", "c"],
    idle: [],
    layout: {
        0: { x: 0, y: 0, w: 1, h: 1 },
        1: { x: 1, y: 0, w: 2, h: 1 },
        2: { x: 0, y: 1, w: 3, h: 1 },
    },
};

describe("stepCursor", () => {
    it.each<[string, string, ArrowKey, string, GridPath?]>([
        ["Right from a tall tile takes the lower slot of two equal shares", "a", "ArrowRight", "b"],
        ["Left from either tile beside a tall one lands on it", "c", "ArrowLeft", "a"],
        ["Left stops at the board's left edge", "a", "ArrowLeft", "a"],
        ["Right stops at the board's right edge", "b", "ArrowRight", "b"],
        ["Down steps to the tile below", "b", "ArrowDown", "c"],
        ["Down from a tall tile lands on the one under it", "a", "ArrowDown", "e"],
        ["Up from under a tall tile lands on it", "e", "ArrowUp", "a"],
        ["Right along the bottom row", "e", "ArrowRight", "d"],
        ["Up stops at the board's top edge", "b", "ArrowUp", "b"],
        ["Up takes the tile sharing the most of that edge", "c", "ArrowUp", "b", WIDE_BOTTOM],
        ["Down from the board's bottom edge goes to the Idle line", "d", "ArrowDown", "i1"],
        ["Down from the other bottom tile goes there too", "e", "ArrowDown", "i1"],
        ["Right walks the Idle names", "i1", "ArrowRight", "i2"],
        ["Right stops at the last Idle name", "i2", "ArrowRight", "i2"],
        ["Left stops at the first Idle name", "i1", "ArrowLeft", "i1"],
        ["Down from the Idle line stays", "i2", "ArrowDown", "i2"],
        ["Up from the Idle line with no trail goes to the last thumbnail", "i1", "ArrowUp", "e"],
        ["Down from the bottom edge stays with nothing below", "e", "ArrowDown", "e", { ...PATH, idle: [] }],
    ])("%s", (_, from, key, want, path = PATH) => {
        expect(stepCursor(path, from, key, {}).id).toBe(want);
    });

    it("Up retraces the way Down came", () => {
        let trail: GridTrail = {};
        let id = "d";
        for (const key of ["ArrowDown", "ArrowRight"] as ArrowKey[]) {
            ({ id, trail } = stepCursor(PATH, id, key, trail));
        }
        expect(id).toBe("i2");
        ({ id, trail } = stepCursor(PATH, id, "ArrowUp", trail));
        expect(id).toBe("d");
    });

    it("from nowhere, any arrow lands on the first stop", () => {
        expect(stepCursor(PATH, undefined, "ArrowDown", {}).id).toBe("a");
    });
});

describe("resolveCursor", () => {
    it.each<[string, string | undefined, GridPath, string | undefined]>([
        ["a stop still shown stays", "i2", PATH, "i2"],
        ["a stop gone falls to the first thumbnail", "gone", PATH, "a"],
        ["no thumbnails falls to the first Idle name", "gone", { ...PATH, grid: [] }, "i1"],
        ["nothing at all is no cursor", "gone", { grid: [], idle: [], layout: {} }, undefined],
    ])("%s", (_, cur, path, want) => {
        expect(resolveCursor(path, cur)).toBe(want);
    });
});

describe("dismissedCursor", () => {
    it.each<[string, string, string[], string | undefined]>([
        ["the next thumbnail takes the slot", "b", ["a", "b", "c"], "c"],
        ["the last one hands back to the one before", "c", ["a", "b", "c"], "b"],
        ["the only one leaves no thumbnail", "a", ["a"], undefined],
    ])("%s", (_, id, grid, want) => {
        expect(dismissedCursor(grid, id)).toBe(want);
    });
});

const session = (id: string, state: SessionState): CockpitSession => ({
    agent: { id, name: id, task: "", state: "idle" } as AgentVM,
    state,
    conductor: false,
    runs: [],
});

describe("anchoredSessions", () => {
    it("a session turning to you keeps its slot", () => {
        const before = anchoredSessions([], [session("a", "working"), session("b", "working"), session("c", "turn")]);
        // the roster now lists b first, as the old status-sorted roster did when b started asking
        const after = anchoredSessions(before.order, [
            session("b", "asks"),
            session("a", "working"),
            session("c", "turn"),
        ]);
        expect(after.sessions.map((s) => [s.agent.id, s.state])).toEqual([
            ["a", "working"],
            ["b", "asks"],
            ["c", "turn"],
        ]);
    });

    it("a new session appends, and a dismissed one comes back at the end", () => {
        const before = anchoredSessions([], [session("a", "turn"), session("b", "turn")]);
        const dismissed = anchoredSessions(before.order, [session("b", "turn")]);
        const back = anchoredSessions(dismissed.order, [
            session("a", "turn"),
            session("n", "working"),
            session("b", "turn"),
        ]);
        expect(back.order).toEqual(["b", "a", "n"]);
        expect(back.sessions.map((s) => s.agent.id)).toEqual(["b", "a", "n"]);
    });
});
