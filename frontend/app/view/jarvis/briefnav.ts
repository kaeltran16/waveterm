// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Brief's j/k cursor. The ids it walks are the drawn lines' own (briefrows.ts builds them, region-
// prefixed, because one object can sit in two regions), so a filtered or folded row is never navigable.

import type { ListNavController } from "@/app/store/keybindings/listnav";
import type { BehindLineModel } from "./briefbehindline";
import { filterCount, filterLines, lineOpenTarget, type LineTarget } from "./briefrows";
import { waitingTray, type WaitingTray } from "./briefwaitingtray";
import { expandableORef, type TrackerRow } from "./inlinetracker";

/**
 * The cursor the surface should actually render. The Brief re-derives every row on each snapshot
 * refresh, so the row under the cursor can resolve out from under it — an ask gets answered, a session
 * finishes. A cursor naming a row that no longer exists would leave j/k dead with nothing highlighted,
 * so it falls back to the first row rather than persisting a reference to something gone.
 */
export function resolveBriefCursor(ids: string[], cursor: string | undefined): string | undefined {
    if (ids.length === 0) {
        return undefined;
    }
    return cursor != null && ids.includes(cursor) ? cursor : ids[0];
}

/**
 * History's rows under the Hub's filter. `drawn` is what the popover shows, with one earlier day open at a time,
 * and the only rows j/k walks while it is open; `runs` is every run it holds, closed days included, which a run
 * sheet's j/k steps through.
 */
export function historyRows(history: BehindLineModel["history"], query: string, openDay: string | null) {
    const filtering = query.trim() !== "";
    const since = filterLines(history.since, query);
    const earlierToday = filterLines(history.earlierToday, query);
    const days = history.days.map((d) => {
        const lines = filterLines(d.lines, query);
        return { label: d.label, n: filterCount(lines.length, d.n, filtering), lines };
    });
    const open = days.find((d) => d.label === openDay)?.lines ?? [];
    return {
        since,
        earlierToday,
        earlierN: filterCount(earlierToday.length, history.earlierToday.length, filtering),
        days,
        drawn: [...since, ...earlierToday, ...open],
        runs: [...since, ...earlierToday, ...days.flatMap((d) => d.lines)].filter((l) => l.group === "shipped"),
    };
}
export type HistoryRows = ReturnType<typeof historyRows>;

/**
 * The Waiting tray under the Hub's filter. `total` is the chip's and never narrows; `count`, the stats, the groups
 * and `drawn`, which is all j/k walks while the tray is open, are the rows the filter keeps.
 */
export function trayRows(input: Parameters<typeof waitingTray>[0], query: string) {
    const linesOf = (t: WaitingTray) => t.groups.flatMap((g) => g.items.map((i) => i.line));
    const all = waitingTray(input);
    const kept = new Set(filterLines(linesOf(all), query).map((l) => l.id));
    const filtering = query.trim() !== "";
    const tray = filtering
        ? waitingTray({
              ...input,
              queue: input.queue.filter((q) => kept.has("waiting:" + q.key)),
              runs: input.runs.filter((r) => kept.has("waiting:run:" + r.oid)),
          })
        : all;
    return {
        total: all.total,
        count: filterCount(tray.total, all.total, filtering),
        stats: tray.stats,
        groups: tray.groups,
        drawn: linesOf(tray),
    };
}
export type TrayRows = ReturnType<typeof trayRows>;

export type CursorAction =
    | { kind: "select-chunk"; id: string }
    | { kind: "toggle-initiative"; id: string }
    | { kind: "open"; target: NonNullable<LineTarget> }
    | null;

/**
 * Enter's primary action, by what the cursor is on: an initiative expands in place (it no longer has a
 * sheet to open), a chunk opens its sidebar (its newest short note already reads open), every other row
 * opens its target.
 */
export function cursorAction(row: TrackerRow | null): CursorAction {
    if (row == null) {
        return null;
    }
    if (row.kind === "chunk") {
        return { kind: "select-chunk", id: row.id };
    }
    if (row.kind !== "line") {
        return null;
    }
    if (expandableORef(row.line) != null) {
        return { kind: "toggle-initiative", id: row.id };
    }
    return row.line.target != null ? { kind: "open", target: row.line.target } : null;
}

/**
 * The Brief's list-nav controller: j/k across every region in render order, or over the open Waiting tray's rows
 * alone, and Enter opens the row under the cursor. Enter is left alone on a row that opens nothing, so the key
 * passes through.
 */
export function briefListNav(input: {
    navIds: string[];
    cursor: string | undefined;
    setCursor: (id: string) => void;
    cursorRow: TrackerRow | null;
    activate: () => void;
    cursorTarget: LineTarget;
}): ListNavController {
    return {
        surface: "jarvis",
        navigableIds: input.navIds,
        cursorId: input.cursor,
        setCursor: input.setCursor,
        activate: input.cursorRow == null ? undefined : input.activate,
        peekTarget: () => lineOpenTarget(input.cursorTarget),
    };
}
