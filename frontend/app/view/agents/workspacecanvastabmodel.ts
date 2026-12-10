// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// The workspace pane's Canvas tab (Mockups), its pure half: one text row per mockup, which view the tab shows, and how
// j and k move the selection among the rows.

import { boardLabel, paneState, shownBoard, stepTab, updatedAgo, type CanvasBoard } from "./canvasmodel";
import type { CanvasState } from "./canvasstore";

export type TabView = "boards" | "no-boards" | "removed" | "server-down";

// updated is "" for a board the server gave no time for
export type TabRow = { board: CanvasBoard; label: string; size: string; updated: string; selected: boolean };

// probing keeps the (empty) list, so attaching a canvas never flashes "No mockups yet" before the first poll
export function tabView(s: CanvasState): TabView {
    const pane = paneState(s);
    if (pane === "removed" || pane === "server-down") {
        return pane;
    }
    return s.status === "ready" && s.boards.length === 0 ? "no-boards" : "boards";
}

export function tabRows(s: CanvasState, now: number): TabRow[] {
    const selected = s.boards.length > 0 ? shownBoard(s).name : null;
    return s.boards.map((board) => ({
        board,
        label: boardLabel(board.name),
        size: `${board.w}×${board.h}`,
        // 0 is a served board with no Last-Modified header
        updated: updatedAgo(now, s.boardModifiedMs?.[board.name] || null),
        selected: board.name === selected,
    }));
}

// the list has no All: j and k walk the boards from the one it shows selected
export function stepListBoard(s: CanvasState, delta: number): string | null {
    return stepTab(
        s.boards.map((b) => b.name),
        shownBoard(s).name,
        delta
    );
}
