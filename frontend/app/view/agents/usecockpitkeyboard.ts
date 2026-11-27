// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Cockpit board's own keys: the arrows walk the cursor across the board's tiles and down to the Idle line, Space
// zooms a thumbnail or an Idle name, d dismisses a thumbnail, Enter opens a session on the Agent surface.
// Cockpit-local, handled here rather than by the global keybinding registry. While a session is zoomed every key here
// stands down: the zoom's own bindings (bindings.ts' cockpit:zoom-*) hold them.

import { tabbedControlOwns } from "@/app/store/keybindings/dispatcher";
import { type KeyboardEvent, type MutableRefObject } from "react";
import { dismissedCursor, stepCursor, type ArrowKey, type GridPath, type GridTrail } from "./cockpitgridmodel";

export type CockpitKeyDeps = {
    path: GridPath;
    cursorId: string | undefined;
    zoomed: boolean;
    setCursorId: (id: string | undefined) => void;
    trailRef: MutableRefObject<GridTrail>;
    zoom: (agentId: string) => void;
    // an Idle name zooms back out of the Idle line
    zoomIdle: (agentId: string) => void;
    dismiss: (agentId: string, nextCursor: string | undefined) => void;
    openAgent: (agentId: string) => void;
};

const ARROWS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

export function useCockpitKeyboard(deps: CockpitKeyDeps): (e: KeyboardEvent) => void {
    const { path, cursorId, zoomed, setCursorId, trailRef, zoom, zoomIdle, dismiss, openAgent } = deps;
    return (e: KeyboardEvent) => {
        if (zoomed) {
            return;
        }
        const t = e.target as HTMLElement;
        if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) {
            return;
        }
        // every key here is a bare key: a chord the global dispatcher did not take is not this surface's
        if (e.ctrlKey || e.altKey || e.metaKey) {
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
