// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { behindLine } from "./briefbehindline";
import { buildAttentionQueue, type DeltaRow, type ShippedRow } from "./briefingmodel";

const at = (day: number, hour: number, min = 0) => new Date(2026, 11, day, hour, min).getTime();
const NOW = at(3, 15);

const note = (effort: string, ts: number): DeltaRow => ({
    key: `effort-note:${ts}:${effort}`,
    ts,
    kind: "effort-note",
    title: `Initiative ${effort}`,
    wording: "effort-note",
    detail: "A chunk · wrote it down",
    oref: "effort:" + effort,
});
const event = (kind: string, ts: number, over: Partial<DeltaRow> = {}): DeltaRow => ({
    key: `${kind}:${ts}`,
    ts,
    kind,
    title: `${kind} title`,
    wording: kind,
    detail: null,
    oref: null,
    ...over,
});
const run = (oid: string, completedTs: number): ShippedRow => ({
    oref: "run:" + oid,
    goal: `Goal ${oid}`,
    project: "",
    summary: "",
    completedTs,
    fresh: false,
    hasReport: false,
    effortOid: "",
    chunkLabel: "",
    mode: "orchestrator",
});
const queue = (...items: [kind: string, runid: string][]) =>
    buildAttentionQueue({
        attention: items.map(([kind, runid]) => ({
            kind,
            key: `${kind}:${runid}`,
            channelid: "c1",
            runid,
            source: "waveterm",
            text: runid,
            action: "Open",
            phaseidx: 0,
            waitingsince: NOW,
        })),
        efforts: [],
    });

const SHIPPED = [
    run("a", at(3, 14, 20)),
    run("b", at(3, 13, 0)),
    run("c", at(3, 0, 0)),
    run("d", at(2, 23, 59)),
    run("e", at(2, 9, 5)),
    run("f", at(0, 10)),
    run("old", at(-4, 10)),
];

const line = (over: Partial<Parameters<typeof behindLine>[0]> = {}) =>
    behindLine({
        delta: [],
        shipped: SHIPPED,
        queue: [],
        cursorTs: at(3, 13, 13),
        now: NOW,
        context: {},
        firstVisit: false,
        ...over,
    });
const titles = (lines: { title: string }[]) => lines.map((l) => l.title);

describe("behindLine", () => {
    it("counts what finished and moved since a cursor earlier today", () => {
        const m = line({
            delta: [
                note("x", at(3, 14, 10)),
                note("x", at(3, 14, 5)),
                note("y", at(3, 13, 58)),
                // an initiative moves when one of its runs starts, even one whose title is not loaded
                event("run-created", at(3, 13, 50), { oref: "run:live", effortOid: "z" }),
                note("before", at(3, 13, 0)),
            ],
            queue: queue(["run-unverified", "a"], ["run-unverified", "gone"], ["ask", "b"]),
        });
        expect(m).toMatchObject({ since: "since today 13:13", finished: 1, unverified: 2, moved: 3 });
        expect(m.latest).toEqual({ time: "14:20", title: "Goal a", target: { oref: "run:a" } });
    });

    it("counts from a cursor older than today, and puts each run in one History group", () => {
        const m = line({ cursorTs: at(2, 18) });
        expect(m).toMatchObject({ since: "since yesterday 18:00", finished: 4, today: 3, week: 6 });
        expect(titles(m.history.since)).toEqual(["Goal a", "Goal b", "Goal c", "Goal d"]);
        expect(m.history.earlierToday).toEqual([]);
        expect(m.history.days.map((d) => [d.label, d.n, titles(d.lines)])).toEqual([
            ["12-02", 1, ["Goal e"]],
            ["11-30", 1, ["Goal f"]],
        ]);
    });

    it("keeps the counts and History with nothing since the cursor", () => {
        const m = line({ cursorTs: NOW });
        expect(m).toMatchObject({ finished: 0, unverified: 0, moved: 0, latest: null, today: 3, week: 6 });
        expect(m.history.since).toEqual([]);
        expect(titles(m.history.earlierToday)).toEqual(["Goal a", "Goal b", "Goal c"]);
        expect(m.history.days.map((d) => [d.label, d.n])).toEqual([
            ["12-02", 2],
            ["11-30", 1],
        ]);
    });

    it("says the last 7 days on a first visit", () => {
        expect(line({ firstVisit: true }).since).toBe("the last 7 days");
    });

    it("lists one digest per initiative among everything else, newest first", () => {
        const m = line({
            cursorTs: at(1, 0),
            shipped: [run("a", at(3, 9))],
            delta: [
                event("decision", at(3, 10), { title: "Keep the cursor" }),
                note("y", at(3, 8)),
                note("x", at(2, 8, 30)),
                note("y", at(2, 8)),
                event("run-created", at(2, 7), { title: "A live run", oref: "run:live" }),
            ],
        });
        expect(m.history.since.map((l) => [l.age, l.title])).toEqual([
            ["10:00", "Keep the cursor"],
            ["09:00", "Goal a"],
            ["08:00", "Initiative y"],
            ["Dec 2 08:30", "Initiative x"],
            ["Dec 2 07:00", "A live run"],
        ]);
        expect(m.history.since.find((l) => l.title === "Initiative y")?.detail).toBe("2 notes");
        // a decision opens nothing, as its row today
        expect(m.latest).toEqual({ time: "10:00", title: "Keep the cursor", target: null });
    });

    it("dates a latest from another day, and leaves the rows under a day a clock", () => {
        const m = line({ cursorTs: at(2, 18), shipped: [run("d", at(2, 23, 59)), run("e", at(2, 9, 5))] });
        expect(m.latest?.time).toBe("Dec 2 23:59");
        expect(m.history.days.flatMap((d) => d.lines.map((l) => [d.label, l.age]))).toEqual([["12-02", "09:05"]]);
    });

    it("marks a run with an unverified queue row, in every History group", () => {
        const m = line({
            queue: queue(["run-unverified", "a"], ["run-unverified", "b"], ["run-unverified", "e"], ["ask", "c"]),
        });
        const lines = [...m.history.since, ...m.history.earlierToday, ...m.history.days.flatMap((d) => d.lines)];
        expect(lines.map((l) => [l.title, l.state, l.stateTone])).toEqual([
            ["Goal a", "unverified", "asking"],
            ["Goal b", "unverified", "asking"],
            ["Goal c", "", "muted"],
            ["Goal d", "", "muted"],
            ["Goal e", "unverified", "asking"],
            ["Goal f", "", "muted"],
        ]);
        expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
        expect(lines.every((l) => l.id.startsWith("behind:"))).toBe(true);
    });
});
