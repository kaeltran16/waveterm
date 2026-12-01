// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// When the drawer's toast about a board shows: whenever the board is not on screen, that is not the board shown on
// Boards, and not a row in the Board tab shown beside its agent. Every drawn board itself opens on the Boards surface
// (openref.ts).

import { atom, type PrimitiveAtom } from "jotai";
import type { SurfaceKey } from "../agents/agents";
import type { BoardRef, PaneShape } from "../agents/workspacemodel";

// the board the Boards surface shows while it is mounted, which only it knows: its project follows the cockpit's
export const boardsShownAtom = atom<BoardRef | null>(null) as PrimitiveAtom<BoardRef | null>;

// what the cockpit shows now: the surface, the board Boards shows, and for the focused agent whether it renders, its
// pane's shape and the rows of its Board tab when that tab is the active one
export type Looking = {
    surface: SurfaceKey;
    onBoards: BoardRef | null;
    renders: boolean;
    pane: PaneShape;
    rows: BoardRef[];
};

const sameBoard = (a: BoardRef) => (b: BoardRef) => a.channelId === b.channelId && a.boardId === b.boardId;

export function drawerToastShows(board: BoardRef, looking: Looking): boolean {
    if (looking.surface === "boards") {
        return looking.onBoards == null || !sameBoard(board)(looking.onBoards);
    }
    const besideShown =
        looking.surface === "agent" && looking.renders && (looking.pane === "open" || looking.pane === "expanded");
    return !(besideShown && looking.rows.some(sameBoard(board)));
}
