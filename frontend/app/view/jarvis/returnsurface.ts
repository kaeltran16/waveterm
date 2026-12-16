// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Where each move came from. Opening an item on another surface (landOn) or switching by key or rail
// (switchSurface) remembers the surface the user was on, and going back (Escape, or closing the DAG modal a jump
// opened) returns there. A hand switch starts the trail over, so a back never pulls the user somewhere stale, and
// any other set of the surface clears it. It restores the surface, not the selection on it.

import { globalStore } from "@/app/store/jotaiStore";
import type { PrimitiveAtom } from "jotai";
import type { SurfaceKey } from "../agents/agents";

// the thing a jump opened whose close ends the visit; a jump with none ends on Escape alone
export type ReturnCloser = "dag";

type SurfaceAtom = PrimitiveAtom<SurfaceKey>;
type Visit = { from: SurfaceKey; closer?: ReturnCloser; onReturn?: () => void };

let trail: Visit[] = [];
// the visit the latest landOn pushed; null when it added none, so a closer never marks an earlier jump's visit
let landed: Visit | null = null;
let watched: { surfaceAtom: SurfaceAtom; unsub: () => void } | null = null;
let moving = false;

export function forgetOrigin(): void {
    trail = [];
    landed = null;
    watched?.unsub();
    watched = null;
}

// a surface change this module makes keeps the trail; any other clears it
function move(surfaceAtom: SurfaceAtom, to: SurfaceKey): void {
    moving = true;
    try {
        globalStore.set(surfaceAtom, to);
    } finally {
        moving = false;
    }
}

function watch(surfaceAtom: SurfaceAtom): void {
    if (watched?.surfaceAtom === surfaceAtom) {
        return;
    }
    forgetOrigin();
    const unsub = globalStore.sub(surfaceAtom, () => {
        if (!moving) {
            forgetOrigin();
        }
    });
    watched = { surfaceAtom, unsub };
}

// Switch to the destination surface, remembering the one left. A jump made from the destination itself adds
// nothing: stepping between runs in Hub is still the same visit.
export function landOn(surfaceAtom: SurfaceAtom, to: SurfaceKey, closer?: ReturnCloser): void {
    const from = globalStore.get(surfaceAtom);
    if (from === to) {
        landed = null;
        return;
    }
    watch(surfaceAtom);
    landed = { from, closer };
    trail.push(landed);
    move(surfaceAtom, to);
}

// A move by key or rail: the trail starts over at the surface left. Picking the surface already shown moves
// nothing, so it keeps the trail.
export function switchSurface(surfaceAtom: SurfaceAtom, to: SurfaceKey): void {
    if (globalStore.get(surfaceAtom) === to) {
        return;
    }
    forgetOrigin();
    landOn(surfaceAtom, to);
}

// A jump that opens something over its destination (the DAG over Hub) hands the return to that. onReturn
// puts away what the jump left open underneath, which going back would otherwise leave for the next visit.
export function returnWhenClosed(closer: ReturnCloser, onReturn?: () => void): void {
    if (landed != null) {
        landed.closer = closer;
        landed.onReturn = onReturn;
    }
}

// Back one jump. False when there is none to go back over, so the caller can fall through to its own default.
export function backToOrigin(): boolean {
    const visit = trail.pop();
    if (visit == null || watched == null) {
        return false;
    }
    const { surfaceAtom } = watched;
    if (trail.length === 0) {
        forgetOrigin();
    }
    visit.onReturn?.();
    move(surfaceAtom, visit.from);
    return true;
}

export function returnToOrigin(closer: ReturnCloser): void {
    if (trail[trail.length - 1]?.closer === closer) {
        backToOrigin();
    }
}
