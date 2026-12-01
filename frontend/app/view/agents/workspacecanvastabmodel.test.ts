// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { CanvasBoard } from "./canvasmodel";
import type { CanvasState } from "./canvasstore";
import { stepListBoard, tabRows, tabView } from "./workspacecanvastabmodel";

const board = (name: string, w = 1440, h = 900): CanvasBoard => ({ name, x: 0, y: 0, w, h });
const NOW = 1_700_000_000_000;
const boards = (n: number): CanvasBoard[] => Array.from({ length: n }, (_, i) => board(`B${i}.dc.html`));

function state(over: Partial<CanvasState>): CanvasState {
    return {
        topic: "t",
        dir: "/p/.superpowers/design/t",
        projectDir: "/p",
        mode: "terminal",
        board: null,
        all: false,
        boards: [],
        base: null,
        status: "ready",
        lastModifiedMs: null,
        lastViewedMs: 0,
        marking: false,
        mark: null,
        reloadKey: 0,
        ...over,
    };
}

describe("tabRows", () => {
    const listed = [
        board("Talk.dc.html", 1280, 800),
        board("Main.dc.html", 400, 800),
        board("Wide.dc.html", 1440, 2500),
    ];

    it("keeps canvas order, labels each board without .dc.html and sizes it with ×", () => {
        const rows = tabRows(state({ boards: listed, board: "Main.dc.html" }), NOW);
        expect(rows.map((r) => [r.board.name, r.label, r.size])).toEqual([
            ["Talk.dc.html", "Talk", "1280×800"],
            ["Main.dc.html", "Main", "400×800"],
            ["Wide.dc.html", "Wide", "1440×2500"],
        ]);
    });

    it("selects exactly the row of the board shown", () => {
        const rows = tabRows(state({ boards: listed, board: "Wide.dc.html" }), NOW);
        expect(rows.map((r) => r.selected)).toEqual([false, false, true]);
    });

    it("selects the first row for a stale pick", () => {
        const rows = tabRows(state({ boards: listed, board: "Gone.dc.html" }), NOW);
        expect(rows.map((r) => r.selected)).toEqual([true, false, false]);
    });

    it("has no rows, so none selected, with no boards", () => {
        expect(tabRows(state({ boards: [] }), NOW)).toEqual([]);
    });

    it("carries each row's own updated time, and none for a board the server gave no time for", () => {
        const rows = tabRows(
            state({
                boards: listed,
                boardModifiedMs: { "Talk.dc.html": NOW - 5 * 60_000, "Main.dc.html": NOW - 30_000, "Wide.dc.html": 0 },
            }),
            NOW
        );
        expect(rows.map((r) => r.updated)).toEqual(["updated 5m ago", "updated 30s ago", ""]);
    });

    it("has no updated time for a board the server has not served yet", () => {
        expect(tabRows(state({ boards: listed }), NOW).map((r) => r.updated)).toEqual(["", "", ""]);
    });
});

describe("tabView", () => {
    it("maps each status to its view", () => {
        expect(tabView(state({ status: "ready", boards: boards(2) }))).toBe("boards");
        expect(tabView(state({ status: "removed", boards: boards(2) }))).toBe("removed");
        expect(tabView(state({ status: "server-down", boards: boards(2) }))).toBe("server-down");
    });

    it("reads a ready canvas with no boards as no-boards", () => {
        expect(tabView(state({ status: "ready", boards: [] }))).toBe("no-boards");
    });

    it("keeps probing with no boards on the (empty) list, so attaching never flashes no-boards", () => {
        expect(tabView(state({ status: "probing", boards: [] }))).toBe("boards");
    });

    it("keeps removed and server-down when there are no boards", () => {
        expect(tabView(state({ status: "removed", boards: [] }))).toBe("removed");
        expect(tabView(state({ status: "server-down", boards: [] }))).toBe("server-down");
    });
});

describe("stepListBoard", () => {
    const s = state({ boards: boards(3), board: "B1.dc.html" });

    it("moves the selection to the next and previous board, wrapping, with no All among them", () => {
        expect(stepListBoard(s, 1)).toBe("B2.dc.html");
        expect(stepListBoard(s, -1)).toBe("B0.dc.html");
        expect(stepListBoard({ ...s, board: "B2.dc.html" }, 1)).toBe("B0.dc.html");
        expect(stepListBoard({ ...s, board: "B0.dc.html" }, -1)).toBe("B2.dc.html");
    });

    it("steps from the board the list shows selected even while the window left the canvas on All", () => {
        expect(stepListBoard({ ...s, all: true }, 1)).toBe("B2.dc.html");
    });

    it("has nowhere to go with no boards", () => {
        expect(stepListBoard(state({}), 1)).toBeNull();
    });
});
