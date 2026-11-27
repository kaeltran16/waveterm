// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Cockpit board's cursor: the arrow path through the tiles, walked across the board's layout, then the Idle
// line's names, and the anchored order that keeps each tile in its slot.

import { mergeOrder } from "./agentsviewmodel";
import { neighborTile, type Direction, type Layout } from "./cockpitlayoutmodel";
import type { CockpitSession } from "./cockpitsessionmodel";

export type GridZone = "grid" | "idle";
export type ArrowKey = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";

// every cursor stop: the tiles by slot with the layout they sit in, then the Idle line's names
export interface GridPath {
    grid: string[];
    idle: string[];
    layout: Layout;
}

// the stop the cursor last held in each zone it left, so Up retraces the way Down came
export type GridTrail = Partial<Record<GridZone, string>>;

const ZONES: GridZone[] = ["grid", "idle"];

function zoneOf(path: GridPath, id: string | undefined): GridZone | null {
    return id == null ? null : (ZONES.find((z) => path[z].includes(id)) ?? null);
}

const clamp = (i: number, n: number) => Math.max(0, Math.min(n - 1, i));

// the first stop of the nearest non-empty zone below, or null at the bottom
function below(path: GridPath, zone: GridZone): string | null {
    for (const z of ZONES.slice(ZONES.indexOf(zone) + 1)) {
        if (path[z].length > 0) {
            return path[z][0];
        }
    }
    return null;
}

// where Up from a zone's top lands: the stop it left in the nearest non-empty zone above, else the last slot
function above(path: GridPath, zone: GridZone, trail: GridTrail): string | null {
    for (const z of ZONES.slice(0, ZONES.indexOf(zone)).reverse()) {
        const ids = path[z];
        if (ids.length === 0) {
            continue;
        }
        const back = trail[z];
        if (back != null && ids.includes(back)) {
            return back;
        }
        return ids[ids.length - 1];
    }
    return null;
}

export const ARROW_DIRECTION: Record<ArrowKey, Direction> = {
    ArrowLeft: "left",
    ArrowRight: "right",
    ArrowUp: "up",
    ArrowDown: "down",
};

// the tile across that edge; Down off the board's bottom edge goes on to the Idle line
function stepGrid(path: GridPath, i: number, key: ArrowKey): string | null {
    const next = path.layout[i] == null ? null : neighborTile(path.layout, i, ARROW_DIRECTION[key]);
    if (next != null) {
        return path.grid[next];
    }
    return key === "ArrowDown" ? below(path, "grid") : null;
}

function stepZone(path: GridPath, zone: GridZone, i: number, key: ArrowKey, trail: GridTrail): string | null {
    if (zone === "grid") {
        return stepGrid(path, i, key);
    }
    const ids = path[zone];
    // the Idle line runs across
    if (key === "ArrowLeft") {
        return ids[clamp(i - 1, ids.length)];
    }
    if (key === "ArrowRight") {
        return ids[clamp(i + 1, ids.length)];
    }
    if (key === "ArrowUp") {
        return above(path, zone, trail);
    }
    if (key === "ArrowDown") {
        return below(path, zone);
    }
    return ids[i];
}

// One arrow press. A stop not on the path starts from the first stop. The trail records the stop left behind
// whenever the cursor changes zone.
export function stepCursor(
    path: GridPath,
    cur: string | undefined,
    key: ArrowKey,
    trail: GridTrail
): { id: string | undefined; trail: GridTrail } {
    const zone = zoneOf(path, cur);
    if (zone == null) {
        return { id: resolveCursor(path, undefined), trail };
    }
    const next = stepZone(path, zone, path[zone].indexOf(cur!), key, trail) ?? cur;
    const nextZone = zoneOf(path, next);
    return { id: next, trail: nextZone !== zone ? { ...trail, [zone]: cur } : trail };
}

// a cursor whose stop is gone falls to the first stop on the path
export function resolveCursor(path: GridPath, cur: string | undefined): string | undefined {
    if (zoneOf(path, cur) != null) {
        return cur;
    }
    return path.grid[0] ?? path.idle[0];
}

// the thumbnail that takes the cursor once id leaves the grid: the one after it, else the one before
export function dismissedCursor(grid: string[], id: string): string | undefined {
    const i = grid.indexOf(id);
    const left = grid.filter((g) => g !== id);
    return left[Math.min(Math.max(i, 0), left.length - 1)];
}

// Thumbnails in the anchored order: a kept id holds its slot whatever its state does, a new or returning one
// appends. Returns the order to store with them.
export function anchoredSessions(
    prev: string[],
    sessions: CockpitSession[]
): { order: string[]; sessions: CockpitSession[] } {
    const order = mergeOrder(
        prev,
        sessions.map((s) => s.agent.id)
    );
    const byId = new Map(sessions.map((s) => [s.agent.id, s]));
    return { order, sessions: order.map((id) => byId.get(id)!) };
}
