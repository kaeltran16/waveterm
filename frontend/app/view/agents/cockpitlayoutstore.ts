// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Cockpit board's layouts for this app run: one per session count and orientation, as rectangles by slot (the
// slot is a tile's place in the anchored order). Shell-level, so a layout outlives the surface unmounting; not
// persisted, since after a restart the slots hold other sessions. A count with none stored shows its seed.

import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom } from "jotai";
import { seedLayout, type Layout } from "./cockpitlayoutmodel";

export const cockpitLayoutsAtom = atom<Record<string, Layout>>({}) as PrimitiveAtom<Record<string, Layout>>;
// the slot being dragged, null when no drag is on
export const cockpitDragAtom = atom<number | null>(null) as PrimitiveAtom<number | null>;
// how many times each slot has been nudged; a tile shakes each time its count rises
export const tileNudgesAtom = atom<Record<number, number>>({}) as PrimitiveAtom<Record<number, number>>;

export function layoutKey(n: number, narrow: boolean): string {
    return `${narrow ? "narrow" : "wide"}:${n}`;
}

// a component passes the layouts it subscribed to, so it re-renders when they change
export function currentLayout(
    n: number,
    narrow: boolean,
    layouts: Record<string, Layout> = globalStore.get(cockpitLayoutsAtom)
): Layout {
    return layouts[layoutKey(n, narrow)] ?? seedLayout(n, narrow);
}

export function setLayout(n: number, narrow: boolean, layout: Layout) {
    globalStore.set(cockpitLayoutsAtom, (prev) => ({ ...prev, [layoutKey(n, narrow)]: layout }));
}

export function resetLayout(n: number, narrow: boolean) {
    globalStore.set(cockpitLayoutsAtom, (prev) => {
        const { [layoutKey(n, narrow)]: _dropped, ...rest } = prev;
        return rest;
    });
}

export function nudgeTile(slot: number) {
    globalStore.set(tileNudgesAtom, (prev) => ({ ...prev, [slot]: (prev[slot] ?? 0) + 1 }));
}
