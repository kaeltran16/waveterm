// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Cockpit board's own keys: the arrows walk the cursor across the board's tiles and down to the Idle line,
// Alt+arrows resize the selected tile by a cell, Space zooms a thumbnail or an Idle name, d dismisses a thumbnail,
// Enter opens a session on the Agent surface. The board publishes a controller here and the registry's cockpit:*
// bindings (bindings.ts' buildCockpitBindings) run it, as listnav.ts does for lists, so no key depends on where focus
// sits. While a session is zoomed the zoom's own bindings and the pane's hold the keys. While a tile is dragged every
// key here stands down.

import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom } from "jotai";
import { useEffect, useRef, type MutableRefObject } from "react";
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
    setCursorId: (id: string | undefined) => void;
    trailRef: MutableRefObject<GridTrail>;
    zoom: (agentId: string) => void;
    // an Idle name zooms back out of the Idle line
    zoomIdle: (agentId: string) => void;
    dismiss: (agentId: string, nextCursor: string | undefined) => void;
    openAgent: (agentId: string) => void;
    resize: (agentId: string, direction: Direction) => void;
};

export interface CockpitBoardNav {
    // the keys' when() reads these two: a tile or an Idle name to act on, and the cursor on a tile
    hasStops(): boolean;
    canDismiss(): boolean;
    // each returns whether it acted: false leaves the key to the page
    move(key: ArrowKey): boolean;
    resize(key: ArrowKey): boolean;
    zoom(): boolean;
    dismiss(): boolean;
    open(): boolean;
}

export const cockpitBoardAtom = atom<CockpitBoardNav | null>(null) as PrimitiveAtom<CockpitBoardNav | null>;

const onGrid = (d: CockpitKeyDeps): boolean => d.cursorId != null && d.path.grid.includes(d.cursorId);
const onIdle = (d: CockpitKeyDeps): boolean => d.cursorId != null && d.path.idle.includes(d.cursorId);
const anyStop = (d: CockpitKeyDeps): boolean => d.path.grid.length > 0 || d.path.idle.length > 0;

export function cockpitBoardNav(deps: () => CockpitKeyDeps): CockpitBoardNav {
    // read at press time: a drag starts and ends without the surface re-rendering
    const live = (): CockpitKeyDeps | null => (globalStore.get(cockpitDragAtom) != null ? null : deps());
    return {
        hasStops: () => anyStop(deps()),
        canDismiss: () => onGrid(deps()),
        move(key) {
            const d = live();
            if (d == null) {
                return false;
            }
            const step = stepCursor(d.path, d.cursorId, key, d.trailRef.current);
            d.trailRef.current = step.trail;
            d.setCursorId(step.id);
            return true;
        },
        resize(key) {
            const d = live();
            // one session fills the board, so it has no other size to take
            if (d == null || d.path.grid.length < 2 || !onGrid(d)) {
                return false;
            }
            d.resize(d.cursorId!, ARROW_DIRECTION[key]);
            return true;
        },
        zoom() {
            const d = live();
            if (d != null && onGrid(d)) {
                d.zoom(d.cursorId!);
                return true;
            }
            if (d != null && onIdle(d)) {
                d.zoomIdle(d.cursorId!);
                return true;
            }
            return false;
        },
        dismiss() {
            const d = live();
            if (d == null || !onGrid(d)) {
                return false;
            }
            d.dismiss(d.cursorId!, dismissedCursor(d.path.grid, d.cursorId!));
            return true;
        },
        open() {
            const d = live();
            if (d == null || !(onGrid(d) || onIdle(d))) {
                return false;
            }
            d.openAgent(d.cursorId!);
            return true;
        },
    };
}

// publishes the board's controller while the board is mounted; it reads the latest render's deps at press time
export function useCockpitBoard(deps: CockpitKeyDeps): void {
    const ref = useRef(deps);
    ref.current = deps;
    // the footer re-reads the keys' when() only when the atom changes, so a new controller goes out with each new answer
    const stops = anyStop(deps);
    const tile = onGrid(deps);
    useEffect(() => {
        const nav = cockpitBoardNav(() => ref.current);
        globalStore.set(cockpitBoardAtom, nav);
        return () => globalStore.set(cockpitBoardAtom, (prev) => (prev === nav ? null : prev));
    }, [stops, tile]);
}
