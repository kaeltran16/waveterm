// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { buildAttentionQueue, type RunRow } from "./briefingmodel";
import { briefListNav, cursorAction, historyRows, resolveBriefCursor, trayRows } from "./briefnav";
import { lineOpenTarget, type BriefLine, type LineTarget } from "./briefrows";
import type { TrackerRow } from "./inlinetracker";

describe("resolveBriefCursor", () => {
    it("keeps a cursor that still names a row", () => {
        expect(resolveBriefCursor(["a", "b"], "b")).toBe("b");
    });

    it("falls back to the first row when the cursor's row resolved away", () => {
        expect(resolveBriefCursor(["a", "b"], "gone")).toBe("a");
    });

    it("starts at the first row when nothing is selected yet", () => {
        expect(resolveBriefCursor(["a", "b"], undefined)).toBe("a");
    });

    it("has no cursor at all when there are no rows", () => {
        expect(resolveBriefCursor([], "a")).toBeUndefined();
    });
});

const line = (id: string, over: Partial<BriefLine> = {}) => ({ id, target: null, ...over }) as BriefLine;
const lineRow = (l: BriefLine): TrackerRow => ({ kind: "line", id: l.id, line: l, expanded: false });

describe("historyRows", () => {
    const row = (id: string, over: Partial<BriefLine> = {}) =>
        ({
            ...line("behind:" + id, over),
            kind: "",
            title: id,
            note: "",
            meta: "",
            detail: "",
            state: "",
        }) as BriefLine;
    const history = {
        since: [row("digest"), row("run-new", { group: "shipped" })],
        earlierToday: [row("run-morning", { group: "shipped" })],
        days: [
            { label: "12-02", n: 2, lines: [row("run-a", { group: "shipped" }), row("run-b", { group: "shipped" })] },
            { label: "12-01", n: 1, lines: [row("run-c", { group: "shipped" })] },
        ],
    };
    const ids = (lines: BriefLine[]) => lines.map((l) => l.title);

    it("draws the open day's runs only, while the run sheet walks every day's", () => {
        expect(ids(historyRows(history, "", null).drawn)).toEqual(["digest", "run-new", "run-morning"]);
        const open = historyRows(history, "", "12-01");
        expect(ids(open.drawn)).toEqual(["digest", "run-new", "run-morning", "run-c"]);
        expect(ids(open.runs)).toEqual(["run-new", "run-morning", "run-a", "run-b", "run-c"]);
    });

    it("filters every group, counting a closed day's matches on its chip", () => {
        const rows = historyRows(history, "run-a", "12-01");
        expect(rows.drawn).toEqual([]);
        expect(rows.earlierN).toBe("0 of 1");
        expect(rows.days.map((d) => [d.label, d.n])).toEqual([
            ["12-02", "1 of 2"],
            ["12-01", "0 of 1"],
        ]);
        expect(ids(rows.runs)).toEqual(["run-a"]);
    });
});

describe("cursorAction", () => {
    it("selects a chunk", () => {
        const row: TrackerRow = {
            kind: "chunk",
            id: "initiatives:effort:e/chunk:a",
            oref: "effort:e",
            row: { label: "a", status: "pending", stage: "", tone: "pending", trail: [], workrefs: [] },
            notes: 0,
            next: false,
            posted: false,
        };
        expect(cursorAction(row)).toEqual({ kind: "select-chunk", id: row.id });
    });

    it("expands an initiative in place instead of opening it", () => {
        const l = line("initiatives:effort:e", { target: { oref: "effort:e" } });
        expect(cursorAction(lineRow(l))).toEqual({ kind: "toggle-initiative", id: l.id });
    });

    it("opens any other row's target, and does nothing for a row with none", () => {
        const target: LineTarget = { oref: "run:r" };
        expect(cursorAction(lineRow(line("sessions:r", { target })))).toEqual({ kind: "open", target });
        expect(cursorAction(lineRow(line("sessions:r")))).toBeNull();
    });

    it("does nothing on a plan's stage or facts row, or with no cursor", () => {
        expect(cursorAction({ kind: "facts", id: "f", oref: "effort:e", count: "1/2" })).toBeNull();
        expect(cursorAction(null)).toBeNull();
    });
});

describe("briefListNav", () => {
    const base = {
        navIds: ["a", "b"],
        cursor: "a",
        setCursor: vi.fn(),
        cursorRow: lineRow(line("a")),
        activate: vi.fn(),
        cursorTarget: { oref: "run:a" } as LineTarget,
    };

    it("walks every drawn row, with Enter and Space live", () => {
        const c = briefListNav(base);
        expect(c.navigableIds).toEqual(["a", "b"]);
        expect(c.cursorId).toBe("a");
        expect(c.activate).toBe(base.activate);
        expect(c.peekTarget?.()).toEqual(lineOpenTarget(base.cursorTarget));
        expect(c.peekTarget?.()).not.toBeNull();
    });

    it("leaves Enter alone with no row under the cursor", () => {
        expect(briefListNav({ ...base, cursorRow: null }).activate).toBeUndefined();
    });
});

describe("trayRows", () => {
    const now = new Date(2026, 11, 3, 15, 0).getTime();
    const item = (kind: string, runid: string, source: string): AttentionItem => ({
        kind,
        key: `${kind}:${runid}`,
        channelid: "c1",
        runid,
        source,
        text: "Finished, but 1 thing was not verified.",
        action: "Review",
        phaseidx: 0,
        waitingsince: now - 60_000,
    });
    const run = (oid: string, goal: string) =>
        ({ oref: "run:" + oid, oid, goal, project: "", status: "blocked", mode: "orchestrator", ts: now }) as RunRow;
    const rows = (query: string) =>
        trayRows(
            {
                queue: buildAttentionQueue({
                    attention: [
                        item("run-unverified", "u1", "alpha parser"),
                        item("run-unverified", "u2", "alpha table"),
                        item("run-unverified", "u3", "beta"),
                        item("dag-blocked", "r1", "gamma"),
                    ],
                    efforts: [],
                }),
                // r1 is the queue's own row, so it is never a second one
                runs: [run("r1", "alpha listed"), run("r2", "alpha unlisted")],
                efforts: [],
                projects: null,
                now,
            },
            query
        );
    const ids = (query: string) => rows(query).drawn.map((l) => l.id);

    it("draws the whole tray with no filter", () => {
        expect(rows(" ").count).toBe("5");
        expect(ids("")).toHaveLength(5);
    });

    it("keeps the matches of each group and states them against the whole tray", () => {
        const r = rows("alpha");
        expect(ids("alpha")).toEqual(["waiting:run-unverified:u1", "waiting:run-unverified:u2", "waiting:run:r2"]);
        expect([r.count, r.total]).toEqual(["3 of 5", 5]);
        expect(r.groups.map((g) => [g.id, g.items.length, g.ack])).toEqual([
            ["unverified", 2, 2],
            ["blocked run", 1, 0],
        ]);
    });

    it("says 0 of N when nothing matches", () => {
        expect(rows("zz")).toMatchObject({ count: "0 of 5", total: 5, groups: [], drawn: [] });
    });
});
