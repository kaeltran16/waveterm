// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import type { RunWait } from "./cockpitsessionmodel";
import { initiativeOverview, type OverviewInput, type OverviewRunRead } from "./initiativeoverviewmodel";

const NOW = new Date(2026, 11, 4, 15, 0, 0).getTime();
const MIN = 60_000;
const WAKE = new Date(2026, 11, 4, 14, 20, 0).getTime();

const chunk = (label: string, status: string, over: Partial<EffortChunk> = {}): EffortChunk => ({
    label,
    status,
    updatedts: 0,
    ...over,
});
const runRef = (id: string, ts = NOW): ChunkWorkRef => ({ kind: "run", oref: `run:${id}`, ts });
const agentRef = (id: string, ts = NOW): ChunkWorkRef => ({ kind: "agent", oref: `agent:${id}`, ts });

const effort = (chunks: EffortChunk[], autonomy: Partial<EffortAutonomy> = {}, over: Partial<Effort> = {}): Effort =>
    ({
        oid: "e1",
        otype: "effort",
        version: 1,
        title: "Hub polish",
        project: "waveterm",
        status: "active",
        chunks,
        createdts: 0,
        updatedts: 0,
        autonomy: { state: "auto", conductor: "tab:con", ...autonomy },
        ...over,
    }) as Effort;

const run = (id: string, over: Partial<Run> = {}): Run =>
    ({ oid: id, id, version: 1, status: "running", createdts: NOW - 42 * MIN, ...over }) as Run;
const read = (r: Run, over: Partial<OverviewRunRead> = {}): OverviewRunRead => ({ run: r, wait: null, ...over });
const yours = (runId: string, over: Partial<RunWait> = {}): RunWait => ({
    runId,
    key: `k-${runId}`,
    item: { kind: "ask", key: `k-${runId}` } as AttentionItem,
    short: "Plan to approve",
    label: "Plan review: keep it in the band?",
    owner: "you",
    why: "turn",
    minutesLeft: null,
    conductorName: null,
    since: NOW - 3 * MIN,
    ...over,
});
const dag = (...states: string[]): TaskGroup =>
    ({ tasks: states.map((state, i) => ({ id: `t-${i}`, state })) }) as unknown as TaskGroup;
const agent = (id: string, state: AgentVM["state"], over: Partial<AgentVM> = {}): AgentVM => ({
    id,
    name: id,
    task: "",
    state,
    ...over,
});

const input = (e: Effort, over: Partial<OverviewInput> = {}): OverviewInput => ({
    effort: e,
    runs: {},
    agents: [],
    standings: {},
    now: NOW,
    ...over,
});

const labels = (i: OverviewInput) =>
    initiativeOverview(i).groups.map((g) => [g.name, g.count, g.rows.map((r) => `${r.n} ${r.label}`)]);

describe("initiativeOverview: groups", () => {
    it("puts active and blocked In progress, pending and deferred Next, done and skipped Done, in plan order", () => {
        const e = effort([
            chunk("A", "active"),
            chunk("B", "pending"),
            chunk("C", "done"),
            chunk("D", "blocked"),
            chunk("E", "deferred"),
            chunk("F", "skipped"),
        ]);
        expect(labels(input(e))).toEqual([
            ["In progress", 2, ["1 A", "4 D"]],
            ["Next", 2, ["2 B", "5 E"]],
            ["Done", 2, ["3 C", "6 F"]],
        ]);
    });

    it("leaves an empty group out", () => {
        expect(labels(input(effort([chunk("A", "pending"), chunk("B", "deferred")])))).toEqual([
            ["Next", 2, ["1 A", "2 B"]],
        ]);
    });
});

describe("initiativeOverview: a row's marker and aside", () => {
    it.each<[string, EffortChunk, Partial<OverviewInput>, Partial<Effort>, string, string]>([
        ["active", chunk("A", "active"), {}, {}, "dot", ""],
        ["blocked", chunk("A", "blocked"), {}, {}, "amber", ""],
        [
            "active with a run that asks you",
            chunk("A", "active", { workrefs: [runRef("r1")] }),
            { runs: { r1: read(run("r1"), { wait: yours("r1") }) } },
            {},
            "amber",
            "",
        ],
        [
            "active with an asking agent",
            chunk("A", "active", { workrefs: [agentRef("w1")] }),
            { agents: [agent("w1", "asking")] },
            {},
            "amber",
            "",
        ],
        ["pending", chunk("A", "pending"), {}, {}, "ring", ""],
        ["deferred: its wake", chunk("A", "deferred", { wakets: WAKE }), {}, {}, "ring", "wakes 14:20"],
        [
            "deferred to another day: its wake's date too",
            chunk("A", "deferred", { wakets: new Date(2026, 11, 19, 3, 0).getTime() }),
            {},
            {},
            "ring",
            "wakes Dec 19 03:00",
        ],
        [
            "done: first work ref to its newest chunk-done",
            chunk("A", "done", { workrefs: [runRef("r2", NOW - 2 * 60 * MIN), runRef("r1", NOW - 3 * 60 * MIN)] }),
            {},
            {
                events: [
                    { ts: NOW - 3 * 60 * MIN + 30 * MIN, kind: "chunk-done", label: "A" },
                    { ts: NOW - 3 * 60 * MIN + 72 * MIN, kind: "chunk-done", label: "A" },
                    { ts: NOW, kind: "chunk-done", label: "B" },
                ],
            },
            "check",
            "1h 12m",
        ],
        ["done with no chunk-done event", chunk("A", "done", { workrefs: [runRef("r1")] }), {}, {}, "check", ""],
        ["skipped", chunk("A", "skipped"), {}, {}, "dash", "skipped"],
    ])("%s", (_, c, over, effortOver, marker, aside) => {
        const row = initiativeOverview(input(effort([c], {}, effortOver), over)).groups[0].rows[0];
        expect([row.marker, row.aside]).toEqual([marker, aside]);
    });
});

describe("initiativeOverview: work lines", () => {
    it("lists each live run and roster agent its refs name, newest first", () => {
        const c = chunk("A", "active", {
            workrefs: [
                runRef("r1", NOW - 42 * MIN),
                runRef("landed", NOW - 30 * MIN),
                agentRef("w1", NOW - 8 * MIN),
                agentRef("gone", NOW - 1 * MIN),
            ],
        });
        const o = initiativeOverview(
            input(effort([c]), {
                runs: {
                    r1: read(run("r1"), { dag: dag("done", "done", "running", "running", "running") }),
                    landed: read(run("landed", { status: "done", land: { state: "landed" } as RunLand })),
                },
                agents: [agent("w1", "working", { activeMs: 8 * MIN })],
            })
        );
        expect(o.groups[0].rows[0].work).toEqual([
            { ref: agentRef("w1", NOW - 8 * MIN), kind: "agent", text: "Working", since: NOW - 8 * MIN, asks: false },
            {
                ref: runRef("r1", NOW - 42 * MIN),
                kind: "run",
                text: "Running · 2/5 tasks · 3 workers",
                since: NOW - 42 * MIN,
                asks: false,
            },
        ]);
    });

    it.each<
        [string, OverviewRunRead | null, AgentVM | null, Partial<{ text: string; since: number | null; asks: boolean }>]
    >([
        [
            "a run whose wait is yours asks, aged by its wait",
            read(run("r1"), { wait: yours("r1") }),
            null,
            { text: "Plan to approve · waits on you", since: NOW - 3 * MIN, asks: true },
        ],
        [
            "a run whose wait the conductor has does not ask",
            read(run("r1"), { wait: yours("r1", { owner: "conductor" }) }),
            null,
            { text: "Plan to approve · conductor has it", asks: false },
        ],
        ["a run with no worker running", read(run("r1")), null, { text: "Running" }],
        [
            "an asking agent",
            null,
            agent("r1", "asking", { blockedMs: 2 * MIN }),
            { text: "Asking", since: NOW - 2 * MIN, asks: true },
        ],
        [
            "an idle agent",
            null,
            agent("r1", "idle", { idleSince: NOW - 5 * MIN }),
            { text: "Idle", since: NOW - 5 * MIN },
        ],
        [
            "an agent whose job will wake it, by its standing",
            null,
            agent("watched", "idle"),
            { text: "Watching", since: null },
        ],
        ["an agent with no age", null, agent("r1", "working"), { text: "Working", since: null }],
    ])("%s", (_, r, a, want) => {
        const ref = r ? runRef("r1") : agentRef(a.id);
        const o = initiativeOverview(
            input(effort([chunk("A", "active", { workrefs: [ref] })]), {
                runs: r ? { r1: r } : {},
                agents: a ? [a] : [],
                standings: { watched: "watching" },
            })
        );
        expect(o.groups[0].rows[0].work[0]).toMatchObject(want);
    });

    it("gives Next and Done rows no work lines, and a done row its newest run ref as landed", () => {
        const o = initiativeOverview(
            input(
                effort([
                    chunk("A", "done", {
                        workrefs: [runRef("old", NOW - 90 * MIN), runRef("new", NOW - 60 * MIN), agentRef("w1", NOW)],
                    }),
                    chunk("B", "done", { workrefs: [agentRef("w2")] }),
                    chunk("C", "pending", { workrefs: [runRef("r9")] }),
                ]),
                { runs: { r9: read(run("r9")) }, agents: [agent("w1", "working")] }
            )
        );
        const rows = o.groups.flatMap((g) => g.rows);
        expect(rows.map((r) => [r.label, r.work.length, r.landed])).toEqual([
            ["C", 0, null],
            ["A", 0, runRef("new", NOW - 60 * MIN)],
            ["B", 0, null],
        ]);
    });
});

describe("initiativeOverview: cards", () => {
    it("orders what waits on you: paused, run asks, parked chunks, the conductor's asking agents", () => {
        const e = effort(
            [
                chunk("Footer", "active", { workrefs: [runRef("r2")] }),
                chunk("Manual", "active", { workrefs: [runRef("r1"), agentRef("w1")] }),
                chunk("Resmon", "blocked", {
                    notes: [
                        { ts: NOW - 20 * MIN, text: "older" },
                        { ts: NOW - 10 * MIN, text: "Parked: needs your call on the layout" },
                    ],
                }),
            ],
            { state: "paused", pausedts: NOW - 30 * MIN }
        );
        const o = initiativeOverview(
            input(e, {
                runs: {
                    r1: read(run("r1"), { wait: yours("r1") }),
                    r2: read(run("r2"), { wait: yours("r2", { owner: "conductor" }) }),
                },
                agents: [
                    agent("w1", "asking", {
                        parentTabId: "con",
                        blockedMs: MIN,
                        ask: { questions: [{ question: "Allow the migration?" }] },
                    }),
                    agent("w2", "asking", { parentTabId: "someone-else" }),
                    agent("con", "working"),
                ],
            })
        );
        expect(o.cards).toEqual([
            { kind: "paused", since: NOW - 30 * MIN },
            {
                kind: "ask",
                n: 2,
                chunk: "Manual",
                text: "Plan review: keep it in the band?",
                since: NOW - 3 * MIN,
                ref: runRef("r1"),
            },
            { kind: "parked", n: 3, chunk: "Resmon", text: "Parked: needs your call on the layout", since: null },
            { kind: "agent-ask", agentId: "w1", n: 2, chunk: "Manual", text: "Allow the migration?", since: NOW - MIN },
        ]);
    });

    it("cards an asking worker of the initiative once its conductor's tab is closed", () => {
        const o = initiativeOverview(
            input(effort([chunk("A", "active")], { conductor: undefined, workspace: "ws-1" }), {
                agents: [
                    agent("w1", "asking", { parentTabId: "con", initiativeId: "e1", activity: "Allow it?" }),
                    agent("w2", "asking", { parentTabId: "con", initiativeId: "e2" }),
                ],
            })
        );
        expect(o.cards).toEqual([
            { kind: "agent-ask", agentId: "w1", n: null, chunk: null, text: "Allow it?", since: null },
        ]);
    });

    it("reads a parked card from the newest note that marked its chunk blocked", () => {
        const e = effort([
            chunk("Resmon", "blocked", {
                notes: [
                    { ts: NOW - 50 * MIN, text: "marked blocked · the first time" },
                    { ts: NOW - 40 * MIN, text: "reopened" },
                    { ts: NOW - 30 * MIN, text: "marked blocked · needs the live collector" },
                    { ts: NOW - 5 * MIN, text: "still waiting" },
                ],
            }),
        ]);
        expect(initiativeOverview(input(e)).cards).toEqual([
            { kind: "parked", n: 1, chunk: "Resmon", text: "needs the live collector", since: NOW - 30 * MIN },
        ]);
    });

    it("cards a run of the conductor's that no chunk names, with no chunk", () => {
        const o = initiativeOverview(
            input(effort([chunk("A", "active")]), {
                runs: { r1: read(run("r1", { createdts: NOW - 9 * MIN }), { wait: yours("r1") }) },
            })
        );
        expect(o.cards).toEqual([
            {
                kind: "ask",
                n: null,
                chunk: null,
                text: "Plan review: keep it in the band?",
                since: NOW - 3 * MIN,
                ref: { kind: "run", oref: "run:r1", ts: NOW - 9 * MIN },
            },
        ]);
    });

    it.each<[string, Partial<EffortAutonomy>, unknown[], string | null]>([
        ["auto with nothing waiting", { state: "auto" }, [], null],
        ["usage: no card, the tile's word", { state: "usage" }, [], "Usage limit"],
        ["stopped: no card, the tile's word", { state: "stopped" }, [], "Stopping"],
        ["check-in: baseline to total", { state: "checkin", baseline: 2 }, [{ kind: "checkin", from: 2, to: 3 }], null],
        [
            "review: the report",
            { state: "review", summary: "All landed.", report: "C:/r/report.md" },
            [{ kind: "review", summary: "All landed.", report: "C:/r/report.md", mergePrimary: true }],
            "Review",
        ],
        [
            "review of a branch with no commits",
            { state: "review", nocommits: true },
            [{ kind: "review", summary: "", report: null, mergePrimary: false }],
            "Review",
        ],
    ])("%s", (_, autonomy, cards, word) => {
        const o = initiativeOverview(
            input(effort([chunk("A", "done"), chunk("B", "active"), chunk("C", "pending")], autonomy))
        );
        expect([o.cards, o.word]).toEqual([cards, word]);
    });
});

describe("initiativeOverview: header", () => {
    it("names the badge, progress, what is working and the branch", () => {
        const e = effort(
            [
                chunk("A", "done"),
                chunk("B", "done"),
                chunk("C", "active", { workrefs: [runRef("r1"), runRef("r-done")] }),
                chunk("D", "active", { workrefs: [agentRef("w1"), agentRef("w-idle")] }),
                chunk("E", "active", { workrefs: [runRef("r2")] }),
                chunk("F", "pending"),
                chunk("G", "pending"),
            ],
            { branch: "arc/hub-polish" }
        );
        const o = initiativeOverview(
            input(e, {
                runs: {
                    r1: read(run("r1")),
                    r2: read(run("r2")),
                    "r-done": read(run("r-done", { status: "done" })),
                },
                agents: [agent("w1", "working"), agent("w-idle", "idle")],
            })
        );
        expect([o.title, o.badge, o.progress, o.live, o.branch]).toEqual([
            "Hub polish",
            "autonomous",
            "2 of 7 chunks done",
            "2 runs and 1 agent working",
            "arc/hub-polish",
        ]);
    });

    it.each<[string, Record<string, OverviewRunRead>, AgentVM[], string]>([
        ["one run", { r1: read(run("r1")) }, [], "1 run working"],
        // Hub's live rule: a run quiet for a week leaves the count, unless it waits on you
        ["a run quiet for eight days", { r1: read(run("r1", { createdts: NOW - 8 * 24 * 60 * MIN })) }, [], ""],
        [
            "a quiet run that waits on you",
            { r1: read(run("r1", { createdts: NOW - 8 * 24 * 60 * MIN }), { wait: yours("r1") }) },
            [],
            "1 run working",
        ],
        ["one agent", {}, [agent("w1", "working")], "1 agent working"],
        ["nothing", {}, [], ""],
    ])("live line: %s", (_, runs, agents, live) => {
        const e = effort([chunk("A", "active", { workrefs: [runRef("r1"), agentRef("w1")] })]);
        expect(initiativeOverview(input(e, { runs, agents })).live).toBe(live);
    });

    const keptbranch: EffortKeptBranch = { branch: "arc/kept", keptts: NOW };
    it.each<[string, Partial<Effort>, string]>([
        ["the conductor's branch", { autonomy: { state: "auto", branch: "arc/live" }, keptbranch }, "arc/live"],
        ["the kept branch of a manual initiative", { autonomy: undefined, keptbranch }, "arc/kept"],
        ["the kept branch beside a conductor on main", { keptbranch }, "arc/kept"],
        ["the project with neither", {}, "waveterm"],
    ])("names %s", (_name, over, want) => {
        expect(initiativeOverview(input(effort([chunk("A", "active")], {}, over))).branch).toBe(want);
    });
});

describe("initiativeOverview: done", () => {
    it("puts every chunk in Done, sets the report, counts all its work and how long it took", () => {
        const start = NOW - (5 * 60 + 40) * MIN;
        const e = effort(
            [
                chunk("A", "done", { workrefs: [runRef("r1", start), agentRef("w1", start + MIN)] }),
                chunk("B", "done", { workrefs: [runRef("r2", start + 60 * MIN)] }),
                chunk("C", "skipped"),
            ],
            { state: "done", summary: "Everything landed.", report: "C:/r/report.md", branch: "arc/x" },
            { events: [{ ts: NOW, kind: "chunk-done", label: "B" }] }
        );
        const o = initiativeOverview(input(e));
        expect(o.groups.map((g) => [g.name, g.count])).toEqual([["Done", 3]]);
        expect([o.badge, o.word, o.live, o.report, o.cards]).toEqual([
            "done",
            null,
            "2 runs, 1 agent · 5h 40m",
            { summary: "Everything landed.", path: "C:/r/report.md" },
            [],
        ]);
    });

    it("has no report before it is done", () => {
        expect(initiativeOverview(input(effort([chunk("A", "active")]))).report).toBeNull();
    });
});

describe("initiativeOverview: plan length", () => {
    it("past 24 chunks: a plain bar, 5 Next rows shown with the rest counted, Done folded", () => {
        const chunks = [
            ...Array.from({ length: 41 }, (_, i) => chunk(`d${i}`, "done")),
            chunk("a", "active"),
            ...Array.from({ length: 22 }, (_, i) => chunk(`p${i}`, "pending")),
        ];
        const o = initiativeOverview(input(effort(chunks)));
        expect(o.bar).toEqual({ kind: "plain", donePct: (41 / 64) * 100, activePct: (1 / 64) * 100 });
        const next = o.groups.find((g) => g.name === "Next")!;
        expect([next.count, next.rows.length, next.shown, next.more, next.folded]).toEqual([22, 22, 5, 17, false]);
        const done = o.groups.find((g) => g.name === "Done")!;
        expect([done.count, done.rows.length, done.folded]).toEqual([41, 41, true]);
    });

    it("at 24 chunks: a segment per chunk, every row shown, nothing folded", () => {
        const chunks = [
            chunk("d", "done"),
            chunk("a", "active"),
            chunk("b", "blocked"),
            ...Array.from({ length: 21 }, (_, i) => chunk(`p${i}`, "pending")),
        ];
        const o = initiativeOverview(input(effort(chunks)));
        expect(o.bar).toEqual({
            kind: "segments",
            segments: ["done", "active", "blocked", ...Array.from({ length: 21 }, () => "pending")],
        });
        expect(o.groups.map((g) => [g.name, g.shown, g.more, g.folded])).toEqual([
            ["In progress", 2, 0, false],
            ["Next", 21, 0, false],
            ["Done", 1, 0, false],
        ]);
    });
});
