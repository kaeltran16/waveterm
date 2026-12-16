// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The transcript cursor's pure rules. `stops` are the drawn stops' keys in document order, oldest first; a
// null key means following: the cursor sits on the newest stop and moves with it. A key no longer among the
// stops counts as following, so a fold or the render cap dropping the cursor's row never strands it.

function drawnKey(stops: string[], key: string | null): string | null {
    return key != null && stops.includes(key) ? key : null;
}

// the stop the cursor draws on; none while following but scrolled up by hand (released), since it would sit
// off-screen
export function cursorStop(stops: string[], key: string | null, released: boolean): string | null {
    const drawn = drawnKey(stops, key);
    if (drawn != null) {
        return drawn;
    }
    if (released || stops.length === 0) {
        return null;
    }
    return stops[stops.length - 1];
}

// the key after a j (1) or k (-1). `anchor` is the last stop in view, given only while released: the first
// step from following lands there so a key never acts on a row the user cannot see.
export function stepCursor(stops: string[], key: string | null, anchor: string | null, delta: 1 | -1): string | null {
    if (stops.length === 0) {
        return null;
    }
    const drawn = drawnKey(stops, key);
    if (drawn != null) {
        const at = stops.indexOf(drawn) + delta;
        return stops[Math.min(Math.max(at, 0), stops.length - 1)];
    }
    if (anchor != null && stops.includes(anchor)) {
        return anchor;
    }
    if (delta === 1) {
        return null;
    }
    return stops[Math.max(stops.length - 2, 0)];
}

// the docked ask card's stop key: Enter there belongs to the answer, not the cursor
export const ASK_STOP = "ask";

// stepCursor as the view applies it: landing on the newest while following (stuck to the bottom) stays following
// (null), since a held key means released
export function stepFrom(
    stops: string[],
    key: string | null,
    anchor: string | null,
    delta: 1 | -1,
    released: boolean
): string | null {
    const next = stepCursor(stops, key, anchor, delta);
    if (next != null && !released && next === stops[stops.length - 1]) {
        return null;
    }
    return next;
}

export interface StopBox {
    key: string;
    top: number;
    bottom: number;
}

// the last stop overlapping the viewport [top, bottom), boxes in document order
export function lastInView(boxes: StopBox[], top: number, bottom: number): string | null {
    for (let i = boxes.length - 1; i >= 0; i--) {
        if (boxes[i].top < bottom && boxes[i].bottom > top) {
            return boxes[i].key;
        }
    }
    return null;
}

// PgUp, PgDn, Home and End, on the transcript and the pane's shown tab
export type PageMove = "up" | "down" | "top" | "bottom";

// a scroller as paging reads it: its offset, the height it shows (less what a bar pinned over it covers), its largest
// offset and its line height
export interface PageBox {
    top: number;
    view: number;
    max: number;
    line: number;
}

// the offset a page move lands on: a page is the view less one line, so the line at the edge carries over
export function pageTop(move: PageMove, b: PageBox): number {
    if (move === "top") {
        return 0;
    }
    if (move === "bottom") {
        return b.max;
    }
    const page = Math.max(b.view - b.line, b.line);
    const to = b.top + (move === "down" ? page : -page);
    return Math.min(Math.max(to, 0), Math.max(b.max, 0));
}

// what Enter does on the drawn cursor: no cursor drawn, or the ask card, leaves it to the binding below
export function openOutcome(cursor: string | null, hasAction: boolean): "acted" | "pass" | "none" {
    if (cursor == null || cursor === ASK_STOP) {
        return "pass";
    }
    return hasAction ? "acted" : "none";
}
