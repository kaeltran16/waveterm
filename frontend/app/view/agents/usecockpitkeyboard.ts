// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Cockpit board's own keys: the arrows walk the cursor across the board's tiles and down to the Idle line,
// Alt+arrows resize the selected tile by a cell, Space zooms a thumbnail or an Idle name, d dismisses a thumbnail,
// Enter opens a session on the Agent surface. Cockpit-local, handled here rather than by the global keybinding
// registry. While a session is zoomed only Space stays, returning to the board: the zoom's own bindings (bindings.ts'
// cockpit:zoom-back, -insert and -open) and the pane's (pane:*) hold the rest. While a tile is dragged every key here
// stands down.

import { globalStore } from "@/app/store/jotaiStore";
import { tabbedControlOwns } from "@/app/store/keybindings/dispatcher";
import { type KeyboardEvent, type MutableRefObject } from "react";
import {
    ARROW_DIRECTION,
    dismissedCursor,
    stepCursor,
    type ArrowKey,
    type GridPath,
    type GridTrail,
} from "./cockpitgridmodel";
import type { Direction } from "./cockpitlayoutmodel";
import { cockpitDragAtom } from "./cockpitlayoutstore";

export type CockpitKeyDeps = {
    path: GridPath;
    cursorId: string | undefined;
    zoomed: boolean;
    setCursorId: (id: string | undefined) => void;
    trailRef: MutableRefObject<GridTrail>;
    zoom: (agentId: string) => void;
    unzoom: () => void;
    // an Idle name zooms back out of the Idle line
    zoomIdle: (agentId: string) => void;
    dismiss: (agentId: string, nextCursor: string | undefined) => void;
    openAgent: (agentId: string) => void;
    resize: (agentId: string, direction: Direction) => void;
};

const ARROWS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

export function useCockpitKeyboard(deps: CockpitKeyDeps): (e: KeyboardEvent) => void {
    const { path, cursorId, zoomed, setCursorId, trailRef, zoom, unzoom, zoomIdle, dismiss, openAgent, resize } = deps;
    return (e: KeyboardEvent) => {
        // read at press time: a drag starts and ends without the surface re-rendering
        if (globalStore.get(cockpitDragAtom) != null) {
            return;
        }
        const t = e.target as HTMLElement;
        if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) {
            return;
        }
        // apart from Alt+arrows every key here is a bare key: a chord the global dispatcher did not take is not
        // this surface's
        if (e.ctrlKey || e.metaKey) {
            return;
        }
        if (zoomed) {
            // Space toggles the zoom, as the prototype's does
            if (e.key === " " && !e.altKey && !tabbedControlOwns(e)) {
                e.preventDefault();
                unzoom();
            }
            return;
        }
        if (e.altKey) {
            const direction = ARROW_DIRECTION[e.key as ArrowKey];
            // one session fills the board, so it has no other size to take
            if (direction != null && !e.shiftKey && path.grid.length > 1 && path.grid.includes(cursorId!)) {
                e.preventDefault();
                resize(cursorId!, direction);
            }
            return;
        }
        // a button reached with Tab owns Enter and Space, as the dispatcher already lets it
        if (tabbedControlOwns(e)) {
            return;
        }
        if (ARROWS.has(e.key)) {
            e.preventDefault();
            const step = stepCursor(path, cursorId, e.key as ArrowKey, trailRef.current);
            trailRef.current = step.trail;
            setCursorId(step.id);
            return;
        }
        if (cursorId == null) {
            return;
        }
        const onGrid = path.grid.includes(cursorId);
        const onIdle = path.idle.includes(cursorId);
        if (e.key === " ") {
            if (onGrid) {
                e.preventDefault();
                zoom(cursorId);
            } else if (onIdle) {
                e.preventDefault();
                zoomIdle(cursorId);
            }
        } else if (e.key === "d" && onGrid) {
            e.preventDefault();
            dismiss(cursorId, dismissedCursor(path.grid, cursorId));
        } else if (e.key === "Enter" && (onGrid || onIdle)) {
            e.preventDefault();
            openAgent(cursorId);
        }
    };
}
