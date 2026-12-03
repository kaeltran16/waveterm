// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { initiativeGroups } from "./briefinitiativegroups";
import { buildEffortCard, type EffortCardModel } from "./effortmodel";

const NOW = new Date(2026, 11, 3, 15).getTime();
const DAY = 24 * 60 * 60 * 1000;

// named by its title; days is how long ago it last updated
const card = (title: string, project: string, days: number, over: Partial<EffortSummary> = {}): EffortCardModel =>
    buildEffortCard({
        oref: "effort:" + title,
        title,
        project,
        status: "active",
        done: 0,
        total: 1,
        updatedts: NOW - days * DAY,
        ...over,
    });
const archivedCard = (title: string, project: string, days: number) =>
    card(title, project, days, { status: "archived" });
const blocked = { chunks: [{ label: "stuck", status: "blocked" }] };

type Input = Parameters<typeof initiativeGroups>[0];
const group = (over: Partial<Input>) =>
    initiativeGroups({
        live: [],
        archived: [],
        project: null,
        matches: null,
        open: new Set(),
        foldedOpen: false,
        now: NOW,
        ...over,
    });
const titles = (g: { rows: { card: EffortCardModel }[] }) => g.rows.map((r) => r.card.title).join(" ");
const drawn = (out: ReturnType<typeof initiativeGroups>) => out.groups.map((g) => `${g.label}: ${titles(g)}`);

// six moved, two quiet, out of order
const BIG = [
    card("m3", "arc", 3),
    card("q9", "arc", 9),
    card("m1", "arc", 1),
    card("m6", "arc", 6),
    card("m2", "arc", 2),
    card("q8", "arc", 8),
    card("m5", "arc", 5),
    card("m4", "arc", 4),
];
const BIG_ARCHIVED = [2, 1, 30, 20].map((d) => archivedCard("a" + d, "arc", d));

describe("initiativeGroups: one group's rows", () => {
    it.each<[string, Partial<Input>, string, number, string]>([
        ["caps the moved rows at 4, newest first", { live: BIG }, "m1 m2 m3 m4", 4, "+4 more"],
        [
            "adds up to 3 archived after them",
            { live: BIG, archived: BIG_ARCHIVED },
            "m1 m2 m3 m4 a1 a2 a20",
            5,
            "+5 more",
        ],
        [
            "reads quiet when only quiet live rows hide",
            { live: [card("m1", "arc", 1), card("q8", "arc", 8)] },
            "m1",
            1,
            "+1 quiet",
        ],
        [
            "reads more when an archived row hides with the quiet ones",
            { live: [card("m1", "arc", 1), card("q8", "arc", 8)], archived: BIG_ARCHIVED },
            "m1 a1 a2 a20",
            2,
            "+2 more",
        ],
        ["offers nothing when every row shows", { live: [card("m1", "arc", 1)] }, "m1", 0, ""],
        [
            "offers no Show less when opening it hid nothing",
            { live: [card("m1", "arc", 1)], open: new Set(["arc"]) },
            "m1",
            0,
            "",
        ],
    ])("%s", (_name, input, rows, more, moreLabel) => {
        const [g] = group(input).groups;
        expect({ rows: titles(g), more: g.more, moreLabel: g.moreLabel, quietFrom: g.quietFrom }).toEqual({
            rows,
            more,
            moreLabel,
            quietFrom: null,
        });
    });

    it("open, shows the moved, then the quiet from the divider, then the archived", () => {
        const [g] = group({ live: BIG, archived: BIG_ARCHIVED, open: new Set(["arc"]) }).groups;
        expect(titles(g)).toBe("m1 m2 m3 m4 m5 m6 q8 q9 a1 a2 a20 a30");
        expect(g).toMatchObject({ quietFrom: 6, more: 0, moreLabel: "Show less", open: true });
        expect(g.rows.filter((r) => r.quiet).map((r) => r.card.title)).toEqual(["q8", "q9"]);
        expect(g.rows.filter((r) => r.archived).map((r) => r.card.title)).toEqual(["a1", "a2", "a20", "a30"]);
        // the rows its Show less hides again
        expect(g.rows.filter((r) => r.extra).map((r) => r.card.title)).toEqual(["m5", "m6", "q8", "q9", "a30"]);
    });

    it("counts every row of the project, hidden ones included", () => {
        const live = [...BIG, card("b1", "arc", 1, blocked), card("b10", "arc", 10, blocked)];
        expect(group({ live, archived: BIG_ARCHIVED }).groups[0]).toMatchObject({
            count: 14,
            blocked: 2,
            quiet: 3,
            archived: 4,
        });
    });
});

describe("initiativeGroups: the projects", () => {
    const LIVE = [
        card("none", "", 0),
        card("opal1", "opal", 2),
        card("arc1", "arc", 1),
        card("arc7", "arc", 7.5),
        card("old20", "old", 20),
        card("older30", "older", 30),
        card("old9", "old", 9),
    ];

    it("orders groups by newest update with no project last, and folds the quiet projects", () => {
        const out = group({ live: LIVE });
        expect(drawn(out)).toEqual(["arc: arc1", "opal: opal1", "no project: none"]);
        expect(out.folded).toEqual([
            { project: "old", label: "old", count: 2 },
            { project: "older", label: "older", count: 1 },
        ]);
    });

    it("draws every folded project open once unfolded, and keeps the line that folds them back", () => {
        const out = group({ live: LIVE, foldedOpen: true });
        expect(drawn(out)).toEqual([
            "arc: arc1",
            "opal: opal1",
            "old: old9 old20",
            "older: older30",
            "no project: none",
        ]);
        expect(out.groups[2]).toMatchObject({ open: true, quietFrom: 0, more: 0, moreLabel: "" });
        expect(out.folded.map((f) => f.project)).toEqual(["old", "older"]);
    });

    it("folds a project with only archived initiatives, but draws the no-project group", () => {
        const out = group({
            live: [card("arc1", "arc", 1)],
            archived: [archivedCard("a1", "", 1), archivedCard("gone", "done-project", 2)],
        });
        expect(drawn(out)).toEqual(["arc: arc1", "no project: a1"]);
        expect(out.folded).toEqual([{ project: "done-project", label: "done-project", count: 1 }]);
    });

    it("folds the no-project group when it would draw only a heading", () => {
        const out = group({ live: [card("q8", "", 8)] });
        expect(out.groups).toEqual([]);
        expect(out.folded).toEqual([{ project: "", label: "no project", count: 1 }]);
    });

    it("shows every match under a query, with no caps or folds, and drops groups with none", () => {
        const out = group({
            live: [...BIG, ...LIVE],
            archived: BIG_ARCHIVED,
            matches: (c) => c.project === "old" || (c.project === "arc" && c.title !== "m1"),
        });
        expect(drawn(out)).toEqual(["arc: arc1 m2 m3 m4 m5 m6 arc7 q8 q9 a1 a2 a20 a30", "old: old9 old20"]);
        expect(out.groups.map((g) => [g.more, g.moreLabel])).toEqual([
            [0, ""],
            [0, ""],
        ]);
        expect(out.folded).toEqual([]);
        expect(out.head.count).toBe(15);
    });

    it("runs one project flat: live newest first with no divider, then its archived", () => {
        const out = group({ live: [...LIVE, ...BIG], archived: BIG_ARCHIVED, project: "arc" });
        expect(out.flat).toBe(true);
        expect(out.groups.map(titles)).toEqual(["arc1 m1 m2 m3 m4 m5 m6 arc7 q8 q9 a1 a2 a20 a30"]);
        expect(out.groups[0]).toMatchObject({ quietFrom: null, more: 0, moreLabel: "" });
        expect(out.folded).toEqual([]);
    });

    it("runs a quiet project flat rather than folding it, and picks no project by its empty name", () => {
        expect(group({ live: LIVE, project: "old" }).groups.map(titles)).toEqual(["old9 old20"]);
        expect(group({ live: LIVE, project: "" }).groups.map(titles)).toEqual(["none"]);
        expect(group({ live: LIVE, project: "old", matches: () => false }).groups).toEqual([]);
    });
});

describe("initiativeGroups: the section head", () => {
    const live = [
        card("driven", "arc", 1, { autonomy: { state: "auto" } as EffortAutonomy }),
        card("stuck", "arc", 9, blocked),
        card("held", "opal", 1, { status: "paused" }),
        card("shelved", "old", 20, { status: "paused" }),
    ];

    it("counts an old paused initiative as paused, though its group counts it quiet", () => {
        const out = group({ live, archived: [archivedCard("a1", "arc", 1)], foldedOpen: true });
        expect(out.head).toEqual({ count: 5, conductors: 1, blocked: 1, paused: 2, quiet: 1, archived: 1 });
        expect(out.groups.find((g) => g.project === "old")?.quiet).toBe(1);
    });

    it("counts the picked project alone", () => {
        expect(group({ live, project: "opal" }).head).toEqual({
            count: 1,
            conductors: 0,
            blocked: 0,
            paused: 1,
            quiet: 0,
            archived: 0,
        });
    });
});
