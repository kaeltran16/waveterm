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

    // the waiting card draws the same cases (pkg/jarvis attentioninitiative_test.go) and must agree on the counts
    const STOPPED = { stoppedts: FINISH - MIN };
    it.each<[string, string[], Partial<EffortAutonomy>, string, string, string]>([
        ["all met", ["", ""], {}, "Yes", "ok", "2 of 2 done clauses met"],
        [
            'a reading that is not "not met"',
            ["", "noted, met on staging"],
            {},
            "Yes",
            "ok",
            "2 of 2 done clauses met · 1 reading",
        ],
        ["some met", ["", "not met: no time", ""], {}, "Partly", "warn", "2 of 3 done clauses met"],
        ["none met, in another case", ["Not met: no time"], {}, "No", "warn", "0 of 1 done clause met"],
        ["stopped with all met", [""], STOPPED, "Stopped", "warn", "1 of 1 done clause met"],
        ["stopped with some met", ["not met", ""], STOPPED, "Stopped", "warn", "1 of 2 done clauses met"],
        [
            "stopped with none met",
            ["not met", "NOT MET: cut", "not met"],
            STOPPED,
            "Stopped",
            "warn",
            "0 of 3 done clauses met",
        ],
    ])("answers Did it do what I asked? %s", (_name, readings, autonomy, answer, tone, sub) => {
        const done = readings.map((reading) => ({ text: "clause", reading }));
        for (const state of ["review", "done"]) {
            const asked = q(report(effort(data({ done }), { ...autonomy, state })), "asked");
            expect([asked.answer, asked.tone, asked.sub]).toEqual([answer, tone, sub]);
        }
    });

    it("lines each done clause, amber with how it was read or why it is not met", () => {
        const done = [
            { text: "Leftovers removed", refs: ["#1", "#2"] },
            { text: "dag lock no longer waits on git", reading: "all git work under it" },
            { text: "Docs fixed", reading: "Not met: no time" },
        ];
        const asked = q(report(effort(data({ done }))), "asked");
        expect(asked.lines.map((l) => [l.text, l.tone, l.refs.map((x) => x.text)])).toEqual([
            ["Leftovers removed", "ok", ["#1", "#2"]],
            ["dag lock no longer waits on git: read as all git work under it", "warn", []],
            ["Docs fixed: Not met: no time", "warn", []],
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

        it("counts a closed worker by its start, once its chunk has dropped it", () => {
            const started: EffortEvent = { kind: "worker-started", text: "06fbc91e9999 Measure", ts: 3 };
            const chunks = [
                chunk("Measure", "done", { workrefs: [agentRef("06fbc91e9999", 3)] }),
                chunk("Cut", "done"),
            ];
            const closed = { kind: "worker-started", text: "7a7a7a7a0000 Cut", ts: 4 };
            const e = effort(data(), {}, chunks, [started, closed]);
            expect(q(report(e, { kind: "loading" }), "landed").sub).toBe("0 runs, 2 workers");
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

        it("lists the open chunks by name and number first, and counts the follow-ups under the answer", () => {
            const e = effort(
                data({
                    chunks: [{ n: 4, name: "Report" }],
                    left: [{ text: "reaches Arc at the next build", warn: true }],
                }),
                STOPPED,
                [chunk("A", "done"), chunk("Lock costs", "deferred"), chunk("Merge", "blocked"), chunk("D", "active")]
            );
            const l = q(report(e), "left");
            expect([l.answer, l.tone, l.sub]).toEqual(["2 chunks open", "plain", "1 follow-up"]);
            expect(l.lines.map((x) => [x.text, x.tone, x.refs.map((r) => r.text)])).toEqual([
                ["Merge", "plain", ["#3"]],
                ["Report", "plain", ["#4"]],
                ["Lock costs", "plain", ["#2"]],
                ["reaches Arc at the next build", "warn", []],
            ]);
        });

        const NOTE = { text: "try the other parser" };
        const WARN = { text: "run tauri:build", warn: true };
        it.each<[string, string[], EffortReportNote[], string, string, string]>([
            ["open chunks", ["done", "pending", "active"], [], "2 chunks open", "plain", ""],
            ["one open chunk and a note", ["done", "blocked"], [NOTE], "1 chunk open", "plain", "1 follow-up"],
            ["an open chunk and a warn note", ["pending"], [WARN], "1 chunk open", "plain", "run tauri:build"],
            ["every chunk done or skipped", ["done", "skipped"], [], "Nothing", "ok", ""],
            ["done or skipped, with a note", ["done", "skipped"], [NOTE], "1 follow-up", "plain", NOTE.text],
            ["done or skipped, with a warn note", ["done", "skipped"], [WARN], "0 follow-ups", "warn", WARN.text],
            [
                "deferred chunks and no note",
                ["done", "skipped", "deferred", "deferred"],
                [],
                "2 follow-ups",
                "plain",
                "deferred, out of scope",
            ],
        ])("answers %s, stopped or not", (_name, statuses, notes, answer, tone, sub) => {
            const chunks = statuses.map((s, i) => chunk(`C${i + 1}`, s));
            for (const autonomy of [{}, STOPPED]) {
                const l = q(report(effort(data({ left: notes }), autonomy, chunks)), "left");
                expect([l.answer, l.tone, l.sub]).toEqual([answer, tone, sub]);
            }
        });
    });

    describe("footer", () => {
        it.each<[string, Partial<EffortAutonomy>, ChangeMapState, ConductorReport["footer"], string]>([
            [
                "a branch in review",
                { state: "review", landing: "branch", branch: "wave/init-dc4f8b66" },
                OK,
                { landing: "wave/init-dc4f8b66 → main", canMerge: true, mergePrimary: true, landed: false },
                "review",
            ],
            [
                "a branch with no commits",
                { state: "review", landing: "branch", branch: "wave/x", nocommits: true },
                OK,
                { landing: "wave/x → main", canMerge: true, mergePrimary: false, landed: false },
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
                {
                    landing: "wave/x → main · held: main has uncommitted changes",
                    canMerge: true,
                    mergePrimary: true,
                    landed: false,
                },
                "review",
            ],
            [
                "a merged branch",
                { state: "done", landing: "branch", branch: "wave/x", merge: { state: "landed", commit: "abc1234" } },
                OK,
                { landing: "merged wave/x → main", canMerge: false, mergePrimary: false, landed: true },
                "done",
            ],
            [
                "a main landing",
                {},
                OK,
                { landing: "landed on main · 6 commits", canMerge: false, mergePrimary: false, landed: true },
                "done",
            ],
            [
                "a main landing while the map loads",
                {},
                { kind: "loading" },
                { landing: "landed on main", canMerge: false, mergePrimary: false, landed: true },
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
