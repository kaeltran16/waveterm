// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
    boxDistance,
    cellBox,
    fitsGrid,
    gridOf,
    liveBox,
    metricsOf,
    nearest,
    neighborTile,
    sameLayout,
    seedLayout,
    snapBox,
    solve,
    stepSize,
    swapTiles,
    type Box,
    type Cell,
    type Direction,
    type Grid,
    type Layout,
    type Side,
} from "./cockpitlayoutmodel";

const cell = (x: number, y: number, w: number, h: number): Cell => ({ x, y, w, h });

// a board drawn as one string per row, each character the slot (base 36) holding that cell
function board(...rows: string[]): { layout: Layout; grid: Grid } {
    const layout: Layout = {};
    rows.forEach((row, y) =>
        [...row].forEach((ch, x) => {
            const slot = parseInt(ch, 36);
            const t = layout[slot] ?? cell(x, y, 1, 1);
            layout[slot] = cell(t.x, t.y, x - t.x + 1, y - t.y + 1);
        })
    );
    return { layout, grid: { c: rows[0].length, r: rows.length } };
}

// the inverse of board(); fails unless the layout covers the grid exactly once with whole tiles
function draw(layout: Layout, g: Grid): string[] {
    const cells = Array.from({ length: g.r }, () => Array<string>(g.c).fill("."));
    for (const [slot, t] of Object.entries(layout)) {
        expect(t.w).toBeGreaterThanOrEqual(1);
        expect(t.h).toBeGreaterThanOrEqual(1);
        for (let y = t.y; y < t.y + t.h; y++) {
            for (let x = t.x; x < t.x + t.w; x++) {
                expect(cells[y]?.[x], `cell ${x},${y} for slot ${slot}`).toBe(".");
                cells[y][x] = Number(slot).toString(36);
            }
        }
    }
    const rows = cells.map((row) => row.join(""));
    expect(rows.join("")).not.toContain(".");
    return rows;
}

describe("gridOf and seedLayout", () => {
    it.each<[number, string[], string[]]>([
        [1, ["0"], ["0"]],
        [2, ["01", "01"], ["00", "11"]],
        [3, ["01", "01", "02"], ["000", "112"]],
        [4, ["01", "01", "23", "23"], ["0011", "2233"]],
        [5, ["01", "02", "43"], ["001", "234"]],
        [6, ["012", "012", "345", "345"], ["0011", "2233", "4455"]],
        [7, ["0135", "0246"], ["00", "12", "34", "56"]],
        [8, ["0123", "0123", "4567", "4567"], ["0011", "2233", "4455", "6677"]],
        [9, ["0123", "4567", "8567"], ["01", "23", "45", "67", "88"]],
        [10, ["0123", "4567", "8967"], ["01", "23", "45", "67", "89"]],
        [12, ["0123", "4567", "89ab"], ["01", "23", "45", "67", "89", "ab"]],
        [13, ["0123", "4567", "89ab", "c9ab"], ["01", "23", "45", "67", "89", "ab", "cc"]],
    ])("%i sessions", (n, wide, narrow) => {
        for (const [isNarrow, want] of [
            [false, wide],
            [true, narrow],
        ] as const) {
            const g = gridOf(n, isNarrow);
            expect(g).toEqual(board(...want).grid);
            expect(draw(seedLayout(n, isNarrow), g)).toEqual(want);
        }
    });

    it("no sessions is an empty board on a one-cell grid", () => {
        expect(gridOf(0, false)).toEqual({ c: 1, r: 1 });
        expect(seedLayout(0, true)).toEqual({});
    });
});

describe("metricsOf and cellBox", () => {
    it("a cell pitch includes the gap, and a tile's box stops short of it", () => {
        const m = metricsOf(390, 190, { c: 4, r: 2 });
        expect(m).toEqual({ cw: 100, ch: 100, gw: 390, gh: 190 });
        expect(cellBox(cell(1, 0, 2, 2), m)).toEqual({ l: 100, t: 0, r: 290, b: 190 });
    });
});

// cells of 100 px pitch on a 390 x 190 board
const METRICS = metricsOf(390, 190, { c: 4, r: 2 });

describe("liveBox", () => {
    const start: Box = { l: 100, t: 0, r: 190, b: 90 };

    it.each<[string, Side[], number, number, Partial<Box>]>([
        ["the right edge follows the pointer", ["r"], 37, 55, { r: 227 }],
        ["the right edge stops at the board", ["r"], 1000, 0, { r: 390 }],
        ["the right edge keeps half a cell", ["r"], -1000, 0, { r: 150 }],
        ["the left edge stops at the board", ["l"], -1000, 0, { l: 0 }],
        ["the left edge keeps half a cell", ["l"], 1000, 0, { l: 140 }],
        ["the bottom edge stops at the board", ["b"], 0, 1000, { b: 190 }],
        ["the bottom edge keeps half a cell", ["b"], 0, -1000, { b: 50 }],
        ["the top edge stops at the board", ["t"], 0, -1000, { t: 0 }],
        ["the top edge keeps half a cell", ["t"], 0, 1000, { t: 40 }],
        ["the corner moves both its edges", ["r", "b"], 37, 55, { r: 227, b: 145 }],
    ])("%s", (_, sides, dx, dy, moved) => {
        expect(liveBox(start, sides, dx, dy, METRICS)).toEqual({ ...start, ...moved });
    });
});

describe("snapBox", () => {
    it.each<[string, Box, Cell]>([
        ["an edge short of half a cell rounds back", { l: 140, t: 0, r: 235, b: 90 }, cell(1, 0, 1, 1)],
        ["an edge past half a cell rounds on", { l: 160, t: 0, r: 360, b: 135 }, cell(2, 0, 2, 1)],
        ["both bottom rows", { l: 0, t: 60, r: 90, b: 190 }, cell(0, 1, 1, 1)],
        ["a sliver at the left keeps one cell", { l: 0, t: 0, r: 20, b: 20 }, cell(0, 0, 1, 1)],
        ["a sliver at the far corner keeps one cell", { l: 370, t: 170, r: 390, b: 190 }, cell(3, 1, 1, 1)],
        ["a box past the board is cut to it", { l: -80, t: -80, r: 600, b: 600 }, cell(0, 0, 4, 2)],
    ])("%s", (_, box, want) => {
        expect(snapBox(box, METRICS, { c: 4, r: 2 })).toEqual(want);
    });
});

describe("boxDistance", () => {
    it("sums how far each edge sits from the box's", () => {
        expect(boxDistance(cell(1, 0, 1, 1), { l: 110, t: 5, r: 207, b: 88 }, METRICS)).toBe(10 + 17 + 5 + 2);
    });
});

describe("solve", () => {
    it.each<[string, string[], number, Cell, string[]]>([
        [
            "only the neighbour in the way shrinks",
            ["01", "01", "23", "23"],
            0,
            cell(0, 0, 1, 3),
            ["01", "01", "03", "23"],
        ],
        ["the neighbour grows into freed cells", ["01", "01", "02"], 1, cell(1, 0, 1, 1), ["01", "02", "02"]],
        ["a displaced tile moves down while the other shrinks", ["01", "22"], 0, cell(0, 0, 2, 1), ["00", "21"]],
        // moving costs 5 here against 6; counted like a resize, ["110", "112"] would win at 3 against 4
        ["one tile resizes where it is rather than both moving", ["011", "211"], 0, cell(2, 0, 1, 1), ["110", "222"]],
    ])("%s", (_, from, slot, R, want) => {
        const { layout, grid } = board(...from);
        const got = solve(layout, slot, R, grid)!;
        expect(got[slot]).toEqual(R);
        expect(draw(got, grid)).toEqual(want);
    });

    it("is null when the rest has fewer cells than tiles", () => {
        const { layout, grid } = board("01", "02");
        expect(solve(layout, 0, cell(0, 0, 2, 1), grid)).not.toBeNull();
        expect(solve(layout, 0, cell(0, 0, 2, 2), grid)).toBeNull();
    });
});

describe("nearest", () => {
    const { layout, grid } = board("01", "01", "23", "23");

    it("a request that fits is taken as asked", () => {
        const fit = nearest(layout, 0, cell(0, 0, 1, 3), grid, () => 0)!;
        expect(fit.R).toEqual(cell(0, 0, 1, 3));
        expect(fit.refused).toBe(false);
        expect(draw(fit.layout, grid)).toEqual(["01", "01", "03", "23"]);
    });

    const widthShort = (t: Cell) => 2 - (t.x + t.w);
    const heightShort = (t: Cell) => 4 - (t.y + t.h);

    // the whole board leaves the other three no cell, so one of the sizes on the way there is taken
    it.each<[string, (t: Cell) => number, Cell]>([
        ["the width", (t) => 10 * widthShort(t) + heightShort(t), cell(0, 0, 2, 2)],
        ["the height", (t) => 10 * heightShort(t) + widthShort(t), cell(0, 0, 1, 4)],
    ])("a refused request falls back to the fitting size ranked nearest by %s", (_, far, want) => {
        const fit = nearest(layout, 0, cell(0, 0, 2, 4), grid, far)!;
        expect(fit.refused).toBe(true);
        expect(fit.R).toEqual(want);
        expect(fit.layout[0]).toEqual(want);
        draw(fit.layout, grid);
    });

    it("is null when not even the starting size fits", () => {
        const crowded: Layout = { 0: cell(0, 0, 1, 1), 1: cell(1, 0, 1, 1), 2: cell(1, 0, 1, 1) };
        expect(nearest(crowded, 0, cell(0, 0, 2, 1), { c: 2, r: 1 }, () => 0)).toBeNull();
    });
});

describe("swapTiles", () => {
    it("exchanges two rectangles and leaves the rest and the input alone", () => {
        const { layout, grid } = board("01", "02", "43");
        expect(draw(swapTiles(layout, 0, 3), grid)).toEqual(["31", "32", "40"]);
        expect(draw(layout, grid)).toEqual(["01", "02", "43"]);
    });
});

describe("stepSize", () => {
    it.each<[string, string[], number, Direction, Cell]>([
        ["Right moves the right edge out", ["011"], 0, "right", cell(0, 0, 2, 1)],
        ["Right at the board's edge moves the left edge out", ["001"], 1, "right", cell(1, 0, 2, 1)],
        ["Left on a tile at the right edge pulls its left edge in", ["011"], 1, "left", cell(2, 0, 1, 1)],
        ["Left on a tile at the left edge pulls its right edge in", ["001"], 0, "left", cell(0, 0, 1, 1)],
        ["Left on a tile at neither edge pulls its right edge in", ["0112"], 1, "left", cell(1, 0, 1, 1)],
        ["Left on a full-width tile pulls its right edge in", ["000", "112"], 0, "left", cell(0, 0, 2, 1)],
        [
            "Left on a tile that grew onto the right edge still pulls its left edge in",
            ["011", "011", "325", "345"],
            1,
            "left",
            cell(2, 0, 1, 2),
        ],
        ["Down moves the bottom edge out", ["0", "1", "1"], 0, "down", cell(0, 0, 1, 2)],
        ["Down at the board's edge moves the top edge out", ["0", "0", "1"], 1, "down", cell(0, 1, 1, 2)],
        ["Up on a tile at the bottom edge pulls its top edge in", ["0", "1", "1"], 1, "up", cell(0, 2, 1, 1)],
        ["Up on a tile at the top edge pulls its bottom edge in", ["0", "0", "1"], 0, "up", cell(0, 0, 1, 1)],
    ])("%s", (_, from, slot, dir, want) => {
        const { layout, grid } = board(...from);
        const fit = stepSize(layout, slot, dir, grid)!;
        expect(fit.refused).toBe(false);
        expect(fit.R).toEqual(want);
        expect(fit.layout[slot]).toEqual(want);
        draw(fit.layout, grid);
    });

    it.each<[string, string[], number, Direction]>([
        ["shrink one cell wide", ["01"], 0, "left"],
        ["shrink one cell high", ["0", "1"], 1, "up"],
        ["grow at full width", ["00", "12"], 0, "right"],
        ["grow at full height", ["01", "02"], 0, "down"],
    ])("there is no step to %s", (_, from, slot, dir) => {
        const { layout, grid } = board(...from);
        expect(stepSize(layout, slot, dir, grid)).toBeNull();
    });

    it("a step the others cannot fit around is refused and keeps the layout", () => {
        const { layout, grid } = board("01");
        const fit = stepSize(layout, 0, "right", grid)!;
        expect(fit.refused).toBe(true);
        expect(fit.R).toEqual(layout[0]);
        expect(fit.layout).toEqual(layout);
    });
});

describe("neighborTile", () => {
    const seed = ["01", "02", "43"];
    const uneven = ["01", "02", "02"];

    it.each<[string, string[], number, Direction, number | null]>([
        ["a tie goes to the lower slot", seed, 0, "right", 1],
        ["the larger overlap beats the lower slot", uneven, 0, "right", 2],
        ["a tile touching only at a corner is not a neighbour", seed, 4, "right", 3],
        ["left", seed, 2, "left", 0],
        ["up", seed, 3, "up", 2],
        ["down", seed, 0, "down", 4],
        ["nothing past the left edge", seed, 0, "left", null],
        ["nothing past the right edge", seed, 1, "right", null],
        ["nothing past the top edge", seed, 1, "up", null],
        ["nothing past the bottom edge", seed, 4, "down", null],
    ])("%s", (_, rows, slot, dir, want) => {
        expect(neighborTile(board(...rows).layout, slot, dir)).toBe(want);
    });
});

describe("sameLayout", () => {
    const { layout } = board("01", "02");

    it.each<[string, Layout, boolean]>([
        ["equal rectangles", board("01", "02").layout, true],
        ["one rectangle moved", board("10", "20").layout, false],
        ["one rectangle resized", { ...layout, 2: cell(1, 1, 1, 2) }, false],
        ["a tile fewer", { 0: layout[0], 1: layout[1] }, false],
        ["a tile more", { ...layout, 3: cell(0, 2, 1, 1) }, false],
    ])("%s", (_, other, want) => {
        expect(sameLayout(layout, other)).toBe(want);
    });
});

describe("fitsGrid", () => {
    it.each<[string, Layout, number, boolean, boolean]>([
        ["the count's own layout", seedLayout(3, false), 3, false, true],
        ["a session joined", seedLayout(3, false), 4, false, false],
        ["a session left", seedLayout(4, false), 3, false, false],
        ["the window turned narrow", seedLayout(3, false), 3, true, false],
        ["no sessions", seedLayout(0, false), 0, false, true],
    ])("%s", (_, layout, n, narrow, want) => {
        expect(fitsGrid(layout, n, gridOf(n, narrow))).toBe(want);
    });
});
