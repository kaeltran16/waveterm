// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Cockpit board's pure layout: each session count's grid and seed, where the other tiles go when one takes a
// new rectangle, the pixel math of a drag, and the keyboard's size step and spatial neighbour. A tile is a
// rectangle of whole cells, and a layout covers its grid exactly.

export const TILE_GAP_PX = 10;
// how small a tile may get mid-drag, as a share of one cell
const MIN_LIVE_CELLS = 0.5;
// the search for where the other tiles go gives up after this many steps and keeps the best it found
const SEARCH_STEPS = 20000;
// a moved cell costs this many resized ones, so neighbours shrink or grow before they move
const MOVE_COST = 2;

export type Direction = "left" | "right" | "up" | "down";
export type Side = "l" | "r" | "t" | "b";
export interface Cell {
    x: number;
    y: number;
    w: number;
    h: number;
}
export type Layout = Record<number, Cell>; // by slot
export interface Grid {
    c: number;
    r: number;
}
export interface Box {
    l: number;
    t: number;
    r: number;
    b: number;
} // px inside the board
export interface Metrics {
    cw: number;
    ch: number;
    gw: number;
    gh: number;
} // cell pitch incl. the gap; board size
export interface Fit {
    R: Cell;
    layout: Layout;
    refused: boolean;
}

// each count's seed as stacks of [slot, cells]: columns in a wide window, rows in a narrow one. `along` is the
// number of cells a stack holds.
interface Table {
    along: number;
    stacks: [number, number][][];
}

// prettier-ignore
const WIDE: Record<number, Table> = {
    1: { along: 1, stacks: [[[0, 1]]] },
    2: { along: 2, stacks: [[[0, 2]], [[1, 2]]] },
    3: { along: 3, stacks: [[[0, 3]], [[1, 2], [2, 1]]] },
    4: { along: 4, stacks: [[[0, 2], [2, 2]], [[1, 2], [3, 2]]] },
    5: { along: 3, stacks: [[[0, 2], [4, 1]], [[1, 1], [2, 1], [3, 1]]] },
    6: { along: 4, stacks: [[[0, 2], [3, 2]], [[1, 2], [4, 2]], [[2, 2], [5, 2]]] },
    7: { along: 2, stacks: [[[0, 2]], [[1, 1], [2, 1]], [[3, 1], [4, 1]], [[5, 1], [6, 1]]] },
    8: { along: 4, stacks: [[[0, 2], [4, 2]], [[1, 2], [5, 2]], [[2, 2], [6, 2]], [[3, 2], [7, 2]]] },
};

// prettier-ignore
const NARROW: Record<number, Table> = {
    1: { along: 1, stacks: [[[0, 1]]] },
    2: { along: 2, stacks: [[[0, 2]], [[1, 2]]] },
    3: { along: 3, stacks: [[[0, 3]], [[1, 2], [2, 1]]] },
    4: { along: 4, stacks: [[[0, 2], [1, 2]], [[2, 2], [3, 2]]] },
    5: { along: 3, stacks: [[[0, 2], [1, 1]], [[2, 1], [3, 1], [4, 1]]] },
    6: { along: 4, stacks: [[[0, 2], [1, 2]], [[2, 2], [3, 2]], [[4, 2], [5, 2]]] },
    7: { along: 2, stacks: [[[0, 2]], [[1, 1], [2, 1]], [[3, 1], [4, 1]], [[5, 1], [6, 1]]] },
    8: { along: 4, stacks: [[[0, 2], [1, 2]], [[2, 2], [3, 2]], [[4, 2], [5, 2]], [[6, 2], [7, 2]]] },
};

const MAX_TABLED = 8;
const WIDE_OVERFLOW_COLUMNS = 4;
const NARROW_OVERFLOW_COLUMNS = 2;

// past the tables the same round-robin carries on, and the tile short of a neighbour takes the cells left over
function overflowTable(n: number, narrow: boolean): Table {
    const slots = Array.from({ length: n }, (_, s) => s);
    if (narrow) {
        const along = NARROW_OVERFLOW_COLUMNS;
        const stacks = Array.from({ length: Math.ceil(n / along) }, (_, row) =>
            filled(slots.slice(row * along, (row + 1) * along), along)
        );
        return { along, stacks };
    }
    const along = Math.ceil(n / WIDE_OVERFLOW_COLUMNS);
    const stacks = Array.from({ length: WIDE_OVERFLOW_COLUMNS }, (_, column) =>
        filled(
            slots.filter((s) => s % WIDE_OVERFLOW_COLUMNS === column),
            along
        )
    );
    return { along, stacks };
}

// one cell each, the last tile taking the rest of the stack
function filled(slots: number[], along: number): [number, number][] {
    return slots.map((slot, i) => [slot, i === slots.length - 1 ? along - i : 1]);
}

function tableOf(n: number, narrow: boolean): Table {
    return n > MAX_TABLED ? overflowTable(n, narrow) : (narrow ? NARROW : WIDE)[n];
}

// an empty board still needs a grid that metricsOf can divide by
export function gridOf(n: number, narrow: boolean): Grid {
    if (n < 1) {
        return { c: 1, r: 1 };
    }
    const { along, stacks } = tableOf(n, narrow);
    return narrow ? { c: along, r: stacks.length } : { c: stacks.length, r: along };
}

export function seedLayout(n: number, narrow: boolean): Layout {
    const out: Layout = {};
    if (n < 1) {
        return out;
    }
    tableOf(n, narrow).stacks.forEach((stack, s) => {
        let offset = 0;
        for (const [slot, cells] of stack) {
            out[slot] = narrow ? { x: offset, y: s, w: cells, h: 1 } : { x: s, y: offset, w: 1, h: cells };
            offset += cells;
        }
    });
    return out;
}

export function metricsOf(boardW: number, boardH: number, g: Grid): Metrics {
    return { cw: (boardW + TILE_GAP_PX) / g.c, ch: (boardH + TILE_GAP_PX) / g.r, gw: boardW, gh: boardH };
}

export function cellBox(t: Cell, m: Metrics): Box {
    return {
        l: t.x * m.cw,
        t: t.y * m.ch,
        r: (t.x + t.w) * m.cw - TILE_GAP_PX,
        b: (t.y + t.h) * m.ch - TILE_GAP_PX,
    };
}

// tile `slot` takes R and every other tile is fitted into the rest of the grid, covering it, at the least cost
// from where each one was. null when no fit is found, as when the rest has fewer cells than tiles
export function solve(r0: Layout, slot: number, R: Cell, g: Grid): Layout | null {
    const others = Object.keys(r0)
        .map(Number)
        .filter((k) => k !== slot);
    const taken = Array.from({ length: g.r }, (_, y) =>
        Array.from({ length: g.c }, (_, x) => x >= R.x && x < R.x + R.w && y >= R.y && y < R.y + R.h)
    );
    let free = g.c * g.r - R.w * R.h;
    if (others.length > free) {
        return null;
    }
    let best: Layout | null = null;
    let bestCost = Infinity;
    let steps = 0;
    const placed: Layout = {};
    // every cover has some tile with its corner on the first free cell, so only those placements are tried
    const place = (cost: number, rest: number[]) => {
        if (++steps > SEARCH_STEPS) {
            return;
        }
        const corner = firstFree(taken);
        if (corner == null) {
            if (rest.length === 0 && cost < bestCost) {
                bestCost = cost;
                best = { ...placed };
            }
            return;
        }
        if (rest.length === 0 || rest.length > free) {
            return;
        }
        for (const next of candidates(r0, rest, taken, corner)) {
            if (cost + next.cost >= bestCost) {
                break;
            }
            const { cell } = next;
            mark(taken, cell, true);
            free -= cell.w * cell.h;
            placed[next.slot] = cell;
            place(
                cost + next.cost,
                rest.filter((k) => k !== next.slot)
            );
            mark(taken, cell, false);
            free += cell.w * cell.h;
            delete placed[next.slot];
        }
    };
    place(0, others);
    return best == null ? null : { ...best, [slot]: { ...R } };
}

function firstFree(taken: boolean[][]): { x: number; y: number } | null {
    for (let y = 0; y < taken.length; y++) {
        const x = taken[y].indexOf(false);
        if (x >= 0) {
            return { x, y };
        }
    }
    return null;
}

function isFree(taken: boolean[][], { x, y, w, h }: Cell): boolean {
    return y + h <= taken.length && taken.slice(y, y + h).every((row) => row.slice(x, x + w).every((v) => !v));
}

function mark(taken: boolean[][], { x, y, w, h }: Cell, value: boolean) {
    for (const row of taken.slice(y, y + h)) {
        row.fill(value, x, x + w);
    }
}

// each waiting tile at each free size cornered here, cheapest first
function candidates(r0: Layout, rest: number[], taken: boolean[][], { x, y }: { x: number; y: number }) {
    const out: { slot: number; cell: Cell; cost: number }[] = [];
    for (const slot of rest) {
        const was = r0[slot];
        for (let w = 1; x + w <= taken[y].length && !taken[y][x + w - 1]; w++) {
            for (let h = 1; isFree(taken, { x, y, w, h }); h++) {
                const moved = Math.abs(x - was.x) + Math.abs(y - was.y);
                const resized = Math.abs(w - was.w) + Math.abs(h - was.h);
                out.push({ slot, cell: { x, y, w, h }, cost: MOVE_COST * moved + resized });
            }
        }
    }
    return out.sort((a, b) => a.cost - b.cost);
}

function span(a: number, b: number): number[] {
    return Array.from({ length: Math.abs(a - b) + 1 }, (_, i) => Math.min(a, b) + i);
}

// each [start, size] running from one of the starts to one of the ends past it
function runs(starts: number[], ends: number[]): [number, number][] {
    return starts.flatMap((a) => ends.filter((b) => b > a).map((b): [number, number] => [a, b - a]));
}

// every rectangle whose edges each sit between where `from` has them and where `want` does
function rectsBetween(from: Cell, want: Cell): Cell[] {
    const columns = runs(span(from.x, want.x), span(from.x + from.w, want.x + want.w));
    const rows = runs(span(from.y, want.y), span(from.y + from.h, want.y + want.h));
    return columns.flatMap(([x, w]) => rows.map(([y, h]) => ({ x, y, w, h })));
}

// the rectangle to use for a requested one: itself if the others fit around it, else the fitting one on the way
// there from the starting rectangle that `far` ranks nearest (lower is nearer)
export function nearest(r0: Layout, slot: number, want: Cell, g: Grid, far: (t: Cell) => number): Fit | null {
    const exact = solve(r0, slot, want, g);
    if (exact) {
        return { R: want, layout: exact, refused: false };
    }
    const tries = rectsBetween(r0[slot], want).sort((a, b) => far(a) - far(b));
    for (const R of tries) {
        const layout = solve(r0, slot, R, g);
        if (layout) {
            return { R, layout, refused: true };
        }
    }
    return null;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

// the dragged tile's box once the pointer has moved (dx, dy): only the grabbed edges move
export function liveBox(start: Box, sides: Side[], dx: number, dy: number, m: Metrics): Box {
    const minW = m.cw * MIN_LIVE_CELLS;
    const minH = m.ch * MIN_LIVE_CELLS;
    const b = { ...start };
    if (sides.includes("l")) {
        b.l = Math.min(Math.max(0, start.l + dx), b.r - minW);
    }
    if (sides.includes("r")) {
        b.r = Math.max(Math.min(m.gw, start.r + dx), b.l + minW);
    }
    if (sides.includes("t")) {
        b.t = Math.min(Math.max(0, start.t + dy), b.b - minH);
    }
    if (sides.includes("b")) {
        b.b = Math.max(Math.min(m.gh, start.b + dy), b.t + minH);
    }
    return b;
}

export function snapBox(b: Box, m: Metrics, g: Grid): Cell {
    const x = clamp(Math.round(b.l / m.cw), 0, g.c - 1);
    const y = clamp(Math.round(b.t / m.ch), 0, g.r - 1);
    const right = clamp(Math.round((b.r + TILE_GAP_PX) / m.cw), x + 1, g.c);
    const bottom = clamp(Math.round((b.b + TILE_GAP_PX) / m.ch), y + 1, g.r);
    return { x, y, w: right - x, h: bottom - y };
}

export function boxDistance(t: Cell, b: Box, m: Metrics): number {
    const at = cellBox(t, m);
    return Math.abs(at.l - b.l) + Math.abs(at.r - b.r) + Math.abs(at.t - b.t) + Math.abs(at.b - b.b);
}

export function swapTiles(layout: Layout, a: number, b: number): Layout {
    return { ...layout, [a]: layout[b], [b]: layout[a] };
}

// one keyboard step of a tile's size. null when there is no such step: shrinking a tile one cell across, or
// growing one that already spans the board
export function stepSize(r0: Layout, slot: number, dir: Direction, g: Grid): Fit | null {
    const t = r0[slot];
    const across = dir === "left" || dir === "right";
    const grow = dir === "right" || dir === "down";
    const [at, size, cells] = across ? [t.x, t.w, g.c] : [t.y, t.h, g.r];
    if (grow ? size >= cells : size <= 1) {
        return null;
    }
    const onFarEdge = at + size === cells;
    // the right or bottom edge moves, unless it is on the board's: then the left or top one does, which a shrink
    // only picks when that edge is off the board's
    const moveStart = grow ? onFarEdge : onFarEdge && at > 0;
    const nextAt = moveStart ? at + (grow ? -1 : 1) : at;
    const nextSize = size + (grow ? 1 : -1);
    const want = across ? { ...t, x: nextAt, w: nextSize } : { ...t, y: nextAt, h: nextSize };
    // one cell apart, the only fallback is the starting rectangle, so there is nothing to rank
    return nearest(r0, slot, want, g, () => 0);
}

// the tile across the edge in that direction with the most of it shared (ties: the lower slot), null on the board's edge
export function neighborTile(layout: Layout, slot: number, dir: Direction): number | null {
    const t = layout[slot];
    const across = dir === "left" || dir === "right";
    let best: number | null = null;
    let most = 0;
    for (const key of Object.keys(layout).map(Number)) {
        const o = layout[key];
        const touches = {
            left: o.x + o.w === t.x,
            right: o.x === t.x + t.w,
            up: o.y + o.h === t.y,
            down: o.y === t.y + t.h,
        }[dir];
        const shared = across
            ? Math.min(t.y + t.h, o.y + o.h) - Math.max(t.y, o.y)
            : Math.min(t.x + t.w, o.x + o.w) - Math.max(t.x, o.x);
        // keys come in ascending order, so only a larger share displaces an earlier slot
        if (touches && shared > most) {
            best = key;
            most = shared;
        }
    }
    return best;
}

// whether a layout has a tile for each of n slots inside g: a held drag's layout stops fitting when a session joins
// or leaves or the window turns, a render before the drag is dropped
export function fitsGrid(layout: Layout, n: number, g: Grid): boolean {
    return (
        Object.keys(layout).length === n &&
        Array.from({ length: n }, (_, s) => layout[s]).every((t) => t != null && t.x + t.w <= g.c && t.y + t.h <= g.r)
    );
}

export function sameLayout(a: Layout, b: Layout): boolean {
    const slots = Object.keys(a).map(Number);
    return (
        slots.length === Object.keys(b).length &&
        slots.every((s) => {
            const x = a[s];
            const y = b[s];
            return y != null && x.x === y.x && x.y === y.y && x.w === y.w && x.h === y.h;
        })
    );
}
