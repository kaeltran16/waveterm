// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { drawerToastShows, type Looking } from "./boardplacement";

describe("drawerToastShows", () => {
    const BOARD = { channelId: "c1", boardId: "b1" };
    const OTHER = { channelId: "c1", boardId: "b2" };
    // the board's agent focused, Rendered, its pane open on a Board tab that lists the board
    const besideIt: Looking = { surface: "agent", onBoards: null, renders: true, pane: "open", rows: [OTHER, BOARD] };

    it.each<[string, Looking]>([
        ["its row is in the Board tab shown beside the agent", besideIt],
        ["that pane is expanded", { ...besideIt, pane: "expanded" }],
        ["Boards shows it", { surface: "boards", onBoards: BOARD, renders: false, pane: "none", rows: [] }],
    ])("stays quiet while %s", (_what, looking) => {
        expect(drawerToastShows(BOARD, looking)).toBe(false);
    });

    it.each<[string, Looking]>([
        ["the Board tab shown lists other boards only", { ...besideIt, rows: [OTHER] }],
        ["another tab is active in the pane", { ...besideIt, rows: [] }],
        ["the pane is collapsed to its strip", { ...besideIt, pane: "strip" }],
        ["the agent shows its terminal, where no pane is drawn", { ...besideIt, renders: false }],
        [
            "Boards shows another board",
            { surface: "boards", onBoards: OTHER, renders: true, pane: "open", rows: [BOARD] },
        ],
        ["Boards shows none", { surface: "boards", onBoards: null, renders: false, pane: "none", rows: [] }],
        ["another surface shows", { ...besideIt, surface: "cockpit" }],
        ["the same board id is in another project", { ...besideIt, rows: [{ channelId: "c2", boardId: "b1" }] }],
    ])("shows when %s", (_what, looking) => {
        expect(drawerToastShows(BOARD, looking)).toBe(true);
    });
});
