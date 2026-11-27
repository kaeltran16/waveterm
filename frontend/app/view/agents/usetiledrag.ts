// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Dragging a Span board tile. An edge or the corner grip resizes it: the grabbed edges follow the pointer 1:1
// (liveBox), the request snaps to whole cells and nearest() fits the other tiles around it, refitted against the
// layout at grab time. The header moves it: the tile follows the pointer at its own size and swaps rectangles with
// the tile under the pointer. Release commits the preview (setLayout); Esc, a pointercancel or a change of session
// count or orientation drops it and every tile settles back. The pointer is followed on window, so a failing
// setPointerCapture cannot lose the drag.

import { globalStore } from "@/app/store/jotaiStore";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import {
    boxDistance,
    cellBox,
    gridOf,
    liveBox,
    metricsOf,
    nearest,
    sameLayout,
    snapBox,
    swapTiles,
    type Box,
    type Cell,
    type Grid,
    type Layout,
    type Metrics,
    type Side,
} from "./cockpitlayoutmodel";
import { cockpitDragAtom, setLayout } from "./cockpitlayoutstore";

// the click a drag's release produces lands on whatever tile is under the pointer; it is not a pick
export const DRAG_CLICK_GUARD_MS = 300;
// a header press that moves less than this is a click
const MOVE_THRESHOLD_PX = 4;

// a header grab moves the tile; an edge or the grip names the sides it resizes
export type Grab = Side[] | "move";

// what the board draws while a drag is on
export interface TileDrag {
    slot: number;
    // the dragged tile's box in board px
    live: Box;
    // every tile's rectangle once the drag lands, the dragged one at `target`
    layout: Layout;
    target: Cell;
    refused: boolean;
    // how many requests were newly refused, so the target nudges once for each
    refusals: number;
}

interface Press {
    slot: number;
    grab: Grab;
    n: number;
    narrow: boolean;
    pointerId: number;
    sx: number;
    sy: number;
    // the board may be drawn scaled: the pointer moves in screen px, the board is laid out in layout px
    scale: number;
    origin: { left: number; top: number };
    g: Grid;
    m: Metrics;
    start: Box;
    r0: Layout;
    started: boolean;
    cancelled: boolean;
    // the last snapped request, so nearest() runs only when it changes
    want: Cell;
    // the tile a move is over
    over: number | null;
    drag: TileDrag;
    detach: () => void;
    detachKeys: () => void;
}

const sameCell = (a: Cell, b: Cell) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

function tileAt(r0: Layout, slot: number, px: number, py: number, m: Metrics): number | null {
    for (const key of Object.keys(r0).map(Number)) {
        const b = cellBox(r0[key], m);
        if (key !== slot && px >= b.l && px <= b.r && py >= b.t && py <= b.b) {
            return key;
        }
    }
    return null;
}

export function useTileDrag({
    boardRef,
    n,
    narrow,
    layout,
}: {
    boardRef: RefObject<HTMLElement>;
    n: number;
    narrow: boolean;
    layout: Layout;
}) {
    const [drag, setDrag] = useState<TileDrag | null>(null);
    // the last dragged tile stays on the raised layer, so its lift's shadow fades over the others
    const [raised, setRaised] = useState<number | null>(null);
    const press = useRef<Press | null>(null);
    const endedAt = useRef(0);

    const cancel = () => {
        const p = press.current;
        if (p == null || p.cancelled) {
            return;
        }
        p.cancelled = true;
        p.detachKeys();
        if (p.started) {
            globalStore.set(cockpitDragAtom, null);
            setDrag(null);
        }
    };

    const start = (p: Press) => {
        p.started = true;
        globalStore.set(cockpitDragAtom, p.slot);
        setRaised(p.slot);
        setDrag(p.drag);
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                cancel();
            }
        };
        window.addEventListener("keydown", onKey, true);
        p.detachKeys = () => window.removeEventListener("keydown", onKey, true);
    };

    const follow = (p: Press, e: PointerEvent) => {
        const dx = (e.clientX - p.sx) / p.scale;
        const dy = (e.clientY - p.sy) / p.scale;
        if (!p.started) {
            if (Math.hypot(dx, dy) < MOVE_THRESHOLD_PX) {
                return;
            }
            start(p);
        }
        if (p.grab === "move") {
            const live = { l: p.start.l + dx, r: p.start.r + dx, t: p.start.t + dy, b: p.start.b + dy };
            const over = tileAt(
                p.r0,
                p.slot,
                (e.clientX - p.origin.left) / p.scale,
                (e.clientY - p.origin.top) / p.scale,
                p.m
            );
            if (over !== p.over) {
                p.over = over;
                p.drag = {
                    ...p.drag,
                    layout: over == null ? p.r0 : swapTiles(p.r0, p.slot, over),
                    target: over == null ? p.r0[p.slot] : p.r0[over],
                };
            }
            p.drag = { ...p.drag, live };
        } else {
            const live = liveBox(p.start, p.grab, dx, dy, p.m);
            const want = snapBox(live, p.m, p.g);
            if (!sameCell(want, p.want)) {
                p.want = want;
                const fit = nearest(p.r0, p.slot, want, p.g, (t) => boxDistance(t, live, p.m));
                // with nothing fitting, the target keeps its last fit
                const refused = fit == null || fit.refused;
                p.drag = {
                    ...p.drag,
                    ...(fit ? { layout: fit.layout, target: fit.R } : {}),
                    refused,
                    refusals: p.drag.refusals + (refused ? 1 : 0),
                };
            }
            p.drag = { ...p.drag, live };
        }
        setDrag(p.drag);
    };

    const grab = (slot: number, how: Grab, e: ReactPointerEvent<HTMLElement>) => {
        const board = boardRef.current;
        if (e.button !== 0 || board == null || press.current != null || layout[slot] == null) {
            return;
        }
        if (how !== "move") {
            // keeps the press from starting a text selection across the tiles
            e.preventDefault();
        }
        e.stopPropagation();
        try {
            e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
            // the window listeners below follow the pointer without it
        }
        const g = gridOf(n, narrow);
        const m = metricsOf(board.clientWidth, board.clientHeight, g);
        const rect = board.getBoundingClientRect();
        const start0 = cellBox(layout[slot], m);
        const p: Press = {
            slot,
            grab: how,
            n,
            narrow,
            pointerId: e.pointerId,
            sx: e.clientX,
            sy: e.clientY,
            scale: rect.width / board.offsetWidth || 1,
            origin: { left: rect.left, top: rect.top },
            g,
            m,
            start: start0,
            r0: layout,
            started: false,
            cancelled: false,
            want: layout[slot],
            over: null,
            drag: { slot, live: start0, layout, target: layout[slot], refused: false, refusals: 0 },
            detach: () => {},
            detachKeys: () => {},
        };
        const onMove = (ev: PointerEvent) => {
            if (ev.pointerId === p.pointerId && !p.cancelled) {
                follow(p, ev);
            }
        };
        const onUp = (ev: PointerEvent) => {
            if (ev.pointerId !== p.pointerId) {
                return;
            }
            if (ev.type === "pointercancel") {
                cancel();
            }
            finish(p);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        p.detach = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
        };
        press.current = p;
        if (how !== "move") {
            start(p);
        }
    };

    const finish = (p: Press) => {
        p.detach();
        p.detachKeys();
        press.current = null;
        if (!p.started) {
            return;
        }
        // a cancelled drag's release still clicks
        endedAt.current = Date.now();
        if (p.cancelled) {
            return;
        }
        if (!sameLayout(p.drag.layout, p.r0)) {
            setLayout(p.n, p.narrow, p.drag.layout);
        }
        globalStore.set(cockpitDragAtom, null);
        setDrag(null);
    };

    // a session starting or ending, or the window crossing the narrow threshold, gives the board another grid
    useEffect(() => {
        const p = press.current;
        if (p != null && (p.n !== n || p.narrow !== narrow)) {
            cancel();
        }
    }, [n, narrow]);

    useEffect(
        () => () => {
            const p = press.current;
            if (p != null) {
                p.detach();
                p.detachKeys();
                press.current = null;
                if (p.started) {
                    globalStore.set(cockpitDragAtom, null);
                }
            }
        },
        []
    );

    return {
        drag,
        raised,
        grab,
        clickGuarded: () => Date.now() - endedAt.current < DRAG_CLICK_GUARD_MS,
    };
}
