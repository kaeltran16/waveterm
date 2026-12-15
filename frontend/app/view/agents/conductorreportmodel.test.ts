// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
    conductorReport,
    hasRange,
    parseReportRef,
    type ChangeMapState,
    type ConductorReport,
} from "./conductorreportmodel";

const MIN = 60_000;
const FINISH = new Date(2026, 11, 8, 11, 41, 0).getTime();
const HANDOFF = FINISH - 47 * MIN;

const runRef = (id: string, ts: number): ChunkWorkRef => ({ kind: "run", oref: `run:${id}`, ts });
const agentRef = (id: string, ts: number): ChunkWorkRef => ({ kind: "agent", oref: `agent:${id}`, ts });
const chunk = (label: string, status: string, over: Partial<EffortChunk> = {}): EffortChunk => ({
    label,
    status,
    updatedts: 0,
    ...over,
});
const doneEv = (label: string, ts: number): EffortEvent => ({ kind: "chunk-done", label, ts });

const data = (over: Partial<EffortReport> = {}): EffortReport => ({
    ts: FINISH,
    done: [{ text: "Leftovers removed", refs: ["#1"] }],
    ...over,
});

const effort = (
    report: EffortReport | undefined,
    autonomy: Partial<EffortAutonomy> = {},
    chunks: EffortChunk[] = [chunk("Leftovers", "done")],
    events: EffortEvent[] = []
): Effort =>
    ({
        oid: "e1",
        otype: "effort",
        version: 1,
        title: "Arc backlog",
        status: "active",
        chunks,
        events,
        createdts: 0,
        updatedts: 0,
        autonomy: {
            state: "done",
            landing: "main",
            summary: "Sections 1 and 2 are clear.",
            report: "C:/vault/report.md",
            handoffts: HANDOFF,
            reportdata: report,
            ...autonomy,
        },
    }) as Effort;

const changeMap = (over: Partial<EffortChangeMap> = {}): EffortChangeMap => ({
    cwd: "C:/repo",
    base: "abc1234",
    head: "def5678",
    form: "tips",
    commits: 6,
    files: 3,
    add: 20,
    del: 676,
    groups: [],
    ...over,
});
const OK: ChangeMapState = { kind: "ok", map: changeMap() };

const report = (e: Effort, map: ChangeMapState = OK): ConductorReport =>
    conductorReport({ effort: e, map, now: FINISH })!;
const q = (r: ConductorReport, key: string) => r.questions.find((x) => x.key === key)!;

describe("conductorReport", () => {
    it("is null without report data", () => {
        expect(conductorReport({ effort: effort(undefined), map: OK, now: FINISH })).toBeNull();
    });

    it("asks the six questions in the fixed order, under a header", () => {
        const r = report(effort(data()));
        expect(r.questions.map((x) => x.question)).toEqual([
            "Did it do what I asked?",
            "What landed?",
            "What did it decide alone?",
            "What could break?",
            "What did it take?",
            "What's left?",
        ]);
        expect(r.header).toEqual({
            title: "Arc backlog",
            badge: "done",
            summary: "Sections 1 and 2 are clear.",
            meta: "Finished 11:41 · 47m",
            report: "C:/vault/report.md",
        });
    });

    it("dates a finish read on a later day", () => {
        const now = new Date(2026, 11, 9, 8, 0).getTime();
        expect(conductorReport({ effort: effort(data()), map: OK, now })!.header.meta).toBe(
            "Finished Dec 8 11:41 · 47m"
        );
    });

    it.each([
        ["done", "Yes", "ok"],
        ["review", "Yes", "ok"],
        ["stopped", "Stopped", "warn"],
    ])("answers Did it do what I asked? in state %s with every clause, a read one amber", (state, answer, tone) => {
        const r = report(
            effort(
                data({
                    done: [
                        { text: "Leftovers removed", refs: ["#1", "#2"] },
                        { text: "dag lock no longer waits on git", reading: "all git work under it" },
                    ],
                }),
                { state }
            )
        );
        const asked = q(r, "asked");
        expect([asked.answer, asked.tone, asked.sub]).toEqual([answer, tone, "2 of 2 done clauses · 1 reading"]);
        expect(asked.lines.map((l) => [l.text, l.tone, l.refs.map((x) => x.text)])).toEqual([
            ["Leftovers removed", "ok", ["#1", "#2"]],
            ["dag lock no longer waits on git: read as all git work under it", "warn", []],
        ]);
    });

    describe("What landed?", () => {
        it("gives a metric's delta in the sub-line and its values in a line", () => {
            const r = report(
                effort(data({ metrics: [{ label: "Final", before: 5610, after: 4505, unit: "s", refs: ["#8"] }] }))
            );
            const landed = q(r, "landed");
            expect(landed.sub).toBe("Final −20%");
            expect(landed.lines[0]).toMatchObject({ text: "Final 5,610 → 4,505 s", tone: "ok" });
            expect(landed.lines[0].refs).toEqual([{ kind: "chunk", n: 8, text: "#8" }]);
        });

        it("counts runs, workers and commits without metrics, and lines each done chunk with its newest work", () => {
            const chunks = [
                chunk("Cockpit leftovers", "done", {
                    workrefs: [runRef("aaaaaaaa1111", 1), runRef("ff7791a0beef", 2)],
                }),
                chunk("Measure", "done", { workrefs: [agentRef("06fbc91e9999", 3)] }),
                chunk("Later", "deferred"),
            ];
            const e = effort(data({ chunks: [{ n: 1, name: "Leftovers, with #2", refs: ["98bcb592b"] }] }), {}, chunks);
            const landed = q(report(e), "landed");
            expect([landed.answer, landed.sub]).toEqual(["2 of 3 chunks", "2 runs, 1 worker · 6 commits"]);
            expect(landed.lines.map((l) => [l.text, l.refs.map((x) => x.text)])).toEqual([
                ["Leftovers, with #2 (run ff7791a0)", ["98bcb592b"]],
                ["Measure (worker 06fbc91e)", []],
            ]);
        });

        it("leaves commits off while the change map loads", () => {
            const e = effort(data(), {}, [chunk("A", "done", { workrefs: [runRef("r1", 1)] })]);
            expect(q(report(e, { kind: "loading" }), "landed").sub).toBe("1 run, 0 workers");
        });
    });

    it("joins the first two calls in What did it decide alone?'s sub-line", () => {
        const r = report(
            effort(
                data({
                    calls: [
                        { text: "unblocked the bump", why: "its fix shipped", refs: ["#6"] },
                        { text: "folded 3 chunks into 1 run" },
                        { text: "measured the lock" },
                    ],
                })
            )
        );
        const decided = q(r, "decided");
        expect([decided.answer, decided.sub]).toEqual(["3 calls", "unblocked the bump, folded 3 chunks into 1 run"]);
        expect(decided.lines.map((l) => l.text)).toEqual([
            "unblocked the bump: its fix shipped",
            "folded 3 chunks into 1 run",
            "measured the lock",
        ]);
        expect(q(report(effort(data())), "decided").answer).toBe("None");
    });

    describe("What could break?", () => {
        it.each([
            [["ok", "ok", "ok"], "3 of 3 guarded", "ok"],
            [["ok", "caught"], "1 of 2 caught", "warn"],
        ])("guards %j answer %s", (states, answer, tone) => {
            const guards = states.map((status, i) => ({ clause: `risk ${i}`, guard: `guard ${i}`, status }));
            const brk = q(report(effort(data({ guards }))), "break");
            expect([brk.answer, brk.tone]).toEqual([answer, tone]);
        });

        it.each<[ChangeMapState, string]>([
            [OK, "3 files · net −656 lines"],
            [{ kind: "loading" }, "reading the change map…"],
            [
                { kind: "error", message: "git diff main...wave/x: exit 128" },
                "change map failed: git diff main...wave/x: exit 128",
            ],
        ])("its sub-line follows the change map %j", (map, sub) => {
            expect(q(report(effort(data()), map), "break").sub).toBe(sub);
        });

        it("draws each group with its color, split, counts and subfolders", () => {
            const map = changeMap({
                groups: [
                    {
                        name: "frontend/",
                        code: 20,
                        test: 9,
                        add: 1148,
                        del: 777,
                        top: [
                            { name: "app/view/agents", files: 24 },
                            { name: "+ 2 more", files: 0 },
                        ],
                        paths: ["frontend/app/view/agents/a.tsx"],
                    },
                    {
                        name: "(root)",
                        code: 2,
                        test: 0,
                        add: 17,
                        del: 17,
                        top: [{ name: "package.json", files: 1 }],
                        paths: ["package.json", "Taskfile.yml"],
                    },
                ],
            });
            const r = report(effort(data()), { kind: "ok", map });
            expect(r.changes).toMatchObject({
                kind: "ok",
                groups: [
                    {
                        name: "frontend/",
                        color: 0,
                        code: 20,
                        test: 9,
                        split: "20 code · 9 test",
                        add: "1,148",
                        del: "777",
                        top: ["app/view/agents 24", "+ 2 more"],
                        paths: ["frontend/app/view/agents/a.tsx"],
                    },
                    { name: "(root)", color: 1, split: "2 code", top: ["package.json"] },
                ],
            });
        });
    });

    describe("What did it take?", () => {
        it("answers the spend, with the budget, duration and jobs under it", () => {
            const took = q(report(effort(data({ spend: { usd: 177.47, budget: 200 }, jobs: 23 }))), "took");
            expect([took.answer, took.sub]).toEqual(["$177.47", "of $200 · 47m · 23 jobs"]);
        });

        it("answers the duration without spend, with runs and workers under it", () => {
            const e = effort(data(), {}, [chunk("A", "done", { workrefs: [runRef("r1", 1), runRef("r2", 2)] })]);
            const took = q(report(e), "took");
            expect([took.answer, took.sub]).toEqual(["47m", "2 runs, 0 workers"]);
        });

        it("lines each worked chunk by its cost, else its work time, largest first, three to a line", () => {
            const chunks = ["A", "B", "C", "D"].map((l, i) =>
                chunk(l, "done", { workrefs: [runRef(`r${i}`, FINISH - (i + 1) * 10 * MIN)] })
            );
            const events = chunks.map((c) => doneEv(c.label, FINISH));
            const e = effort(
                data({
                    chunks: [
                        { n: 1, name: "Alpha", usd: 8.91 },
                        { n: 2, name: "Beta", usd: 80.96 },
                    ],
                }),
                {},
                chunks,
                events
            );
            expect(q(report(e), "took").lines.map((l) => l.text)).toEqual([
                "Beta $80.96 · Alpha $8.91 · D 40m",
                "C 30m",
            ]);
        });
    });

    describe("What's left?", () => {
        const left = (chunks: EffortChunk[], notes: EffortReportNote[]) =>
            q(report(effort(data({ left: notes }), {}, chunks)), "left");

        it("counts deferred chunks and plain notes, sub-lines the first note, ambers a warn note", () => {
            const l = left(
                [chunk("Done", "done"), chunk("Lock costs", "deferred")],
                [{ text: "reaches Arc at the next tauri:build", warn: true }]
            );
            expect([l.answer, l.tone, l.sub]).toEqual(["1 follow-up", "plain", "reaches Arc at the next tauri:build"]);
            expect(l.lines.map((x) => [x.text, x.tone, x.refs.map((r) => r.text)])).toEqual([
                ["Lock costs", "plain", ["#2"]],
                ["reaches Arc at the next tauri:build", "warn", []],
            ]);
        });

        it("says deferred, out of scope with no note", () => {
            const l = left([chunk("A", "deferred"), chunk("B", "deferred")], []);
            expect([l.answer, l.sub]).toEqual(["2 follow-ups", "deferred, out of scope"]);
        });

        it("answers 0 follow-ups in amber when only warn notes are left", () => {
            const l = left([chunk("A", "done")], [{ text: "run tauri:build", warn: true }]);
            expect([l.answer, l.tone]).toEqual(["0 follow-ups", "warn"]);
        });

        it("answers Nothing in green with nothing left", () => {
            const l = left([chunk("A", "done")], []);
            expect([l.answer, l.tone, l.lines]).toEqual(["Nothing", "ok", []]);
        });
    });

    describe("footer", () => {
        it.each<[string, Partial<EffortAutonomy>, ChangeMapState, ConductorReport["footer"], string]>([
            [
                "a branch in review",
                { state: "review", landing: "branch", branch: "wave/init-dc4f8b66" },
                OK,
                { landing: "wave/init-dc4f8b66 → main", canMerge: true, landed: false },
                "review",
            ],
            [
                "a held merge",
                {
                    state: "review",
                    landing: "branch",
                    branch: "wave/x",
                    merge: { state: "held", reason: "main has uncommitted changes" },
                },
                OK,
                { landing: "wave/x → main · held: main has uncommitted changes", canMerge: true, landed: false },
                "review",
            ],
            [
                "a merged branch",
                { state: "done", landing: "branch", branch: "wave/x", merge: { state: "landed", commit: "abc1234" } },
                OK,
                { landing: "merged wave/x → main", canMerge: false, landed: true },
                "done",
            ],
            [
                "a main landing",
                {},
                OK,
                { landing: "landed on main · 6 commits", canMerge: false, landed: true },
                "done",
            ],
            [
                "a main landing while the map loads",
                {},
                { kind: "loading" },
                { landing: "landed on main", canMerge: false, landed: true },
                "done",
            ],
        ])("%s", (_name, autonomy, map, footer, badge) => {
            const r = report(effort(data(), autonomy), map);
            expect(r.footer).toEqual(footer);
            expect(r.header.badge).toBe(badge);
        });
    });
});

describe("hasRange", () => {
    const map = (base: string, head: string): EffortChangeMap => ({
        cwd: "/repo",
        base,
        head,
        form: "merge-base",
        commits: 0,
        files: 0,
        add: 0,
        del: 0,
        groups: [],
    });
    it.each([
        ["both refs", "main", "wave/x", true],
        ["no base", "", "wave/x", false],
        ["no head", "main", "", false],
        ["neither", "", "", false],
    ])("%s", (_, base, head, want) => {
        expect(hasRange(map(base, head))).toBe(want);
    });
});

describe("parseReportRef", () => {
    it.each([
        ["#3", { kind: "chunk", n: 3, text: "#3" }],
        ["run:ff7791a0", { kind: "run", id: "ff7791a0", text: "run:ff7791a0" }],
        ["98bcb592b", { kind: "commit", sha: "98bcb592b", text: "98bcb592b" }],
        ["13:23", null],
        ["#x", null],
        ["#0", null],
        ["abc12", null],
    ])("%s", (s, want) => {
        expect(parseReportRef(s)).toEqual(want);
    });
});
