// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { buildAttentionQueue, type RunRow } from "./briefingmodel";
import {
    briefListNav,
    cursorAction,
    historyRows,
    resolveBriefCursor,
    runNavFold,
    runNavLines,
    trayRows,
} from "./briefnav";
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

describe("runNavLines", () => {
    const sessions = [
        line("sessions:a", { runOid: "a" }),
        line("sessions:b", { runOid: "b" }),
        line("sessions:c", { runOid: "c" }),
    ];
    const shipped = [
        line("shipped:x", { target: { oref: "run:x" } }),
        line("shipped:y", { target: { oref: "run:y" } }),
    ];
    const nav = (over: Partial<Parameters<typeof runNavLines>[0]>) =>
        runNavLines({
            sheetOpen: true,
            stageRun: { id: "b", status: "running" },
            runList: ["a", "b"],
            shippedLines: shipped,
            sessionLines: sessions,
            ...over,
        });

    it("walks the published live runs, on the run the sheet shows", () => {
        expect(nav({})).toEqual({ lines: sessions.slice(0, 2), cursorId: "sessions:b" });
    });

    it("walks Shipped when the sheet shows a finished run", () => {
        expect(nav({ stageRun: { id: "y", status: "done" }, runList: ["x", "y"] })).toEqual({
            lines: shipped,
            cursorId: "shipped:y",
        });
    });

    it("stands down with the sheet closed or on a run outside the list", () => {
        expect(nav({ sheetOpen: false })).toBeNull();
        expect(nav({ stageRun: null })).toBeNull();
        expect(nav({ stageRun: { id: "c", status: "running" } })).toBeNull();
    });

    it("walks every run History lists", () => {
        const twelve = Array.from({ length: 12 }, (_, i) =>
            line(`behind:shipped:run:s${i}`, { target: { oref: `run:s${i}` }, group: "shipped" })
        );
        const walked = runNavLines({
            sheetOpen: true,
            stageRun: { id: "s0", status: "done" },
            runList: twelve.map((_, i) => `s${i}`),
            shippedLines: twelve,
            sessionLines: [],
        });
        expect(walked?.lines).toHaveLength(12);
        expect(walked?.cursorId).toBe("behind:shipped:run:s0");
    });
});

describe("runNavFold", () => {
    const drawn = new Set(["sessions:live", "behind:shipped:run:x"]);

    it("names the fold that hides a run the region does not draw", () => {
        expect(runNavFold(line("behind:shipped:run:y", { group: "shipped" }), drawn)).toBe("shipped");
        expect(runNavFold({ ...line("sessions:old", { runOid: "old" }), stale: true } as BriefLine, drawn)).toBe(
            "stale"
        );
        expect(runNavFold(line("sessions:ninth", { runOid: "ninth" }), drawn)).toBe("more");
    });

    it("names no fold for a drawn run", () => {
        expect(runNavFold(line("sessions:live", { runOid: "live" }), drawn)).toBeNull();
        expect(runNavFold(line("behind:shipped:run:x", { group: "shipped" }), drawn)).toBeNull();
    });
});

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
        runNav: null,
        navIds: ["a", "b"],
        cursor: "a",
        setCursor: vi.fn(),
        openLine: vi.fn(),
        revealLine: vi.fn(),
        sheetOpen: false,
        cursorRow: lineRow(line("a")),
        activate: vi.fn(),
        cursorTarget: { oref: "run:a" } as LineTarget,
    };

    it("walks every drawn row, with Enter and Space live while no sheet is open", () => {
        const c = briefListNav(base);
        expect(c.navigableIds).toEqual(["a", "b"]);
        expect(c.cursorId).toBe("a");
        expect(c.activate).toBe(base.activate);
        expect(c.peekTarget?.()).toEqual(lineOpenTarget(base.cursorTarget));
        expect(c.peekTarget?.()).not.toBeNull();
    });

    it("leaves Enter and Space to an open sheet", () => {
        const c = briefListNav({ ...base, sheetOpen: true });
        expect(c.activate).toBeUndefined();
        expect(c.peekTarget).toBeUndefined();
    });

    it("leaves Enter alone with no row under the cursor", () => {
        expect(briefListNav({ ...base, cursorRow: null }).activate).toBeUndefined();
    });

    it("steps an open run sheet through its list, opening each run it lands on", () => {
        const setCursor = vi.fn();
        const openLine = vi.fn();
        const runs = [
            line("sessions:a", { target: { oref: "run:a" } }),
            line("sessions:b", { target: { oref: "run:b" } }),
        ];
        const c = briefListNav({ ...base, setCursor, openLine, runNav: { lines: runs, cursorId: "sessions:a" } });
        expect(c.navigableIds).toEqual(["sessions:a", "sessions:b"]);
        expect(c.cursorId).toBe("sessions:a");
        expect(c.activate).toBeUndefined();
        c.setCursor("sessions:b");
        expect(setCursor).toHaveBeenCalledWith("sessions:b");
        expect(openLine).toHaveBeenCalledWith({ oref: "run:b" });
    });

    it("reveals the run it lands on before opening it", () => {
        const order: string[] = [];
        const runs = [line("sessions:a"), line("sessions:b", { target: { oref: "run:b" } })];
        const c = briefListNav({
            ...base,
            setCursor: () => order.push("cursor"),
            openLine: () => order.push("open"),
            revealLine: (l) => order.push("reveal " + l.id),
            runNav: { lines: runs, cursorId: "sessions:a" },
        });
        c.setCursor("sessions:b");
        expect(order).toEqual(["reveal sessions:b", "cursor", "open"]);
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
