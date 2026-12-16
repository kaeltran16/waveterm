// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { HubTimeline, PinnedLine, TimelineEntry } from "@/app/view/jarvis/hubtimelinemodel";
import { describe, expect, it } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import { conductorTab, type ConductorTabInput } from "./conductortabmodel";
import type { InitiativeOverview } from "./initiativeoverviewmodel";

const at = (h: number, m: number) => new Date(2026, 11, 7, h, m, 0).getTime();
const NOW = at(14, 0);
const MIN = 60_000;

const chunk = (label: string, status = "pending", over: Partial<EffortChunk> = {}): EffortChunk => ({
    label,
    status,
    updatedts: 0,
    ...over,
});
const CHUNKS = [chunk("Bench", "done"), chunk("Producers", "active"), chunk("Capture", "active")];

const effort = (autonomy: Partial<EffortAutonomy> = {}, chunks = CHUNKS): Effort =>
    ({
        oid: "e1",
        otype: "effort",
        version: 1,
        title: "Detector",
        status: "active",
        chunks,
        createdts: 0,
        updatedts: 0,
        autonomy: { state: "auto", conductor: "tab:con", ...autonomy },
    }) as Effort;

const overview = (over: Partial<InitiativeOverview> = {}): InitiativeOverview => ({
    title: "Detector",
    badge: "autonomous",
    progress: "1 of 3 chunks done",
    live: "1 run and 1 agent working",
    word: null,
    branch: "wave/init-6d17",
    bar: { kind: "segments", segments: [] },
    cards: [],
    report: null,
    groups: [],
    ...over,
});

const agent = (id: string, state: AgentVM["state"], over: Partial<AgentVM> = {}): AgentVM => ({
    id,
    name: id,
    task: "",
    state,
    ...over,
});
const pinRun = (id: string, chunkN: number | null, since: number, over: Partial<PinnedLine> = {}): PinnedLine => ({
    kind: "run",
    id,
    work: `run ${id} goal`,
    chunk: chunkN,
    state: "Tasks 2/4",
    since,
    ...over,
});
const pinAgent = (id: string, chunkN: number | null, since: number, over: Partial<PinnedLine> = {}): PinnedLine => ({
    kind: "agent",
    id,
    work: `${id} task`,
    chunk: chunkN,
    state: "Working",
    since,
    ...over,
});

const call = (ts: number, text: string, why: string | null = null, chunkN: number | null = null): TimelineEntry => ({
    kind: "call",
    ts,
    text,
    why,
    chunk: chunkN,
});
const runEv = (ts: number, runId: string, state: string, chunkN: number | null = null): TimelineEntry =>
    ({ kind: "run", ts, runId, title: `run ${runId} goal`, state, reason: null, chunk: chunkN }) as TimelineEntry;
const workerEv = (ts: number, tabId: string, state: string, chunkN: number | null = null): TimelineEntry =>
    ({ kind: "worker", ts, tabId, name: `name-${tabId}`, state, reason: null, chunk: chunkN }) as TimelineEntry;

// splits entries at the seen mark as Hub's Timeline does
const timeline = (entries: TimelineEntry[], seenTs: number | null, pinned: PinnedLine[] = []): HubTimeline => {
    const sorted = [...entries].sort((a, b) => b.ts - a.ts);
    const fresh = sorted.filter((x) => seenTs == null || x.ts > seenTs).map((x) => ({ ...x, isNew: true as const }));
    return { pinned, fresh, seen: sorted.filter((x) => !fresh.some((f) => f.ts === x.ts)), newCount: fresh.length };
};

const input = (over: Partial<ConductorTabInput> = {}): ConductorTabInput => ({
    effort: effort(),
    overview: overview(),
    timeline: timeline([], null),
    conductor: agent("con", "idle"),
    workers: [],
    dags: {},
    seenTs: null,
    now: NOW,
    ...over,
});

const GATE: EffortGateWait = { resource: "cpu", project: "c:\\arc", role: "worker", ts: at(13, 52) };

describe("conductorTab: the state line", () => {
    const wake = { effort: effort({}, [chunk("Bench", "deferred", { wakets: at(14, 30) })]) };
    it.each<[string, Partial<ConductorTabInput>, { tone: string; text: string; time: string | null }]>([
        [
            "asking you",
            { conductor: agent("con", "asking", { blockedMs: 5 * MIN }) },
            { tone: "asks", text: "Asks you", time: "since 13:55" },
        ],
        [
            "in its turn, its activity",
            { conductor: agent("con", "working", { activeMs: 12 * MIN, activity: "Read the run report" }) },
            { tone: "working", text: "Read the run report", time: "since 13:48" },
        ],
        [
            "in its turn with no activity",
            { conductor: agent("con", "working", { activeMs: 12 * MIN }) },
            { tone: "working", text: "Working", time: "since 13:48" },
        ],
        [
            "watching a run and a worker by chunk, with its wake",
            { ...wake, timeline: timeline([], null, [pinRun("r1", 2, NOW), pinAgent("w1", 3, NOW)]) },
            { tone: "watching", text: "Watching run 2 and worker 3", time: "wakes 14:30" },
        ],
        [
            "its start refused: waits for room since then, over the work it watches and its wake",
            {
                effort: effort({ gatewait: GATE }, wake.effort.chunks),
                timeline: timeline([], null, [pinRun("r1", 2, NOW)]),
            },
            { tone: "idle", text: "Waiting for CPU", time: "since 13:52" },
        ],
        [
            "its start refused, in its turn",
            {
                effort: effort({ gatewait: GATE }),
                conductor: agent("con", "working", { activeMs: 12 * MIN, activity: "Read the run report" }),
            },
            { tone: "working", text: "Read the run report", time: "since 13:48" },
        ],
        [
            "its start refused, asking you",
            { effort: effort({ gatewait: GATE }), conductor: agent("con", "asking", { blockedMs: 5 * MIN }) },
            { tone: "asks", text: "Asks you", time: "since 13:55" },
        ],
        [
            "watching work no chunk names",
            { timeline: timeline([], null, [pinRun("3e91b0ff", null, NOW)]), workers: [] },
            { tone: "watching", text: "Watching run 3e91b0", time: null },
        ],
        [
            "watching more than two: counts",
            {
                timeline: timeline([], null, [
                    pinRun("r1", 1, NOW),
                    pinRun("r2", 2, NOW),
                    pinAgent("w1", 3, NOW),
                    pinAgent("w2", null, NOW),
                    pinAgent("w3", null, NOW),
                ]),
            },
            { tone: "watching", text: "Watching 2 runs and 3 workers", time: null },
        ],
        ["idle with its wake", wake, { tone: "idle", text: "Idle", time: "wakes 14:30" }],
        [
            "idle with a wake days away: its date too",
            {
                effort: effort({}, [chunk("Bench", "deferred", { wakets: new Date(2026, 11, 19, 3, 0).getTime() })]),
            },
            { tone: "idle", text: "Idle", time: "wakes Dec 19 03:00" },
        ],
        [
            "asking you since yesterday",
            { conductor: agent("con", "asking", { blockedMs: 15 * 60 * MIN }) },
            { tone: "asks", text: "Asks you", time: "since Dec 6 23:00" },
        ],
        ["idle with no wake", {}, { tone: "idle", text: "Idle", time: null }],
    ])("%s", (_, over, want) => {
        const { tone, text, time } = conductorTab(input(over)).line;
        expect({ tone, text, time }).toEqual(want);
    });

    it.each([
        ["auto", "auto"],
        ["paused", "paused"],
        ["checkin", "check-in"],
        ["review", "review"],
        ["done", "done"],
    ])("words the %s state %s", (state, word) => {
        expect(conductorTab(input({ effort: effort({ state }) })).line.word).toBe(word);
    });
});

describe("conductorTab: where it stands", () => {
    const WRITTEN = at(13, 0);
    const standing: EffortStanding = {
        headline: "Close. Passes the bench on DEV.",
        points: [{ label: "Bench", text: "21 of 21 plants seen." }],
        risk: "49 alarms against a budget of 50.",
        ts: WRITTEN,
    };
    const withStanding = (entries: TimelineEntry[], seenTs: number | null) =>
        input({ effort: effort({ standing }), timeline: timeline(entries, seenTs), seenTs });

    it("is none before the conductor writes a status", () => {
        expect(conductorTab(input()).standing).toEqual({ kind: "none" });
    });

    it("draws the status with its age, fresh when only calls came after it", () => {
        expect(conductorTab(withStanding([call(at(13, 30), "started 3 as a worker.")], null)).standing).toEqual({
            kind: "status",
            headline: "Close. Passes the bench on DEV.",
            points: [{ label: "Bench", text: "21 of 21 plants seen." }],
            risk: "49 alarms against a budget of 50.",
            age: "updated 1h ago",
            stale: null,
        });
    });

    it.each<[string, TimelineEntry[], number | null, string | null]>([
        [
            "names what happened after it, and points at the feed",
            [
                runEv(at(12, 0), "r0", "landed", 1),
                runEv(at(13, 10), "r1", "landed", 1),
                runEv(at(13, 20), "r2", "landed", 2),
                workerEv(at(13, 30), "w3", "started", 3),
                call(at(13, 40), "a call"),
            ],
            at(12, 30),
            "Written before 2 runs landed and chunk 3 started. Newer events are under Since you looked.",
        ],
        [
            "has no pointer once you have looked past them",
            [runEv(at(13, 10), "abcdef123", "started")],
            at(13, 50),
            "Written before run abcdef started.",
        ],
        [
            "names a worker with no chunk by its name",
            [workerEv(at(13, 10), "w9", "done")],
            null,
            "Written before worker name-w9 finished. Newer events are under Since you looked.",
        ],
        [
            "names a held run by its chunk",
            [runEv(at(13, 10), "r5", "held", 5)],
            at(13, 50),
            "Written before chunk 5 held.",
        ],
        ["is fresh when nothing came after it", [runEv(at(12, 0), "r0", "landed", 1)], null, null],
    ])("stale: %s", (_, entries, seenTs, note) => {
        const s = conductorTab(withStanding(entries, seenTs)).standing;
        expect(s.kind === "status" && s.stale).toBe(note ?? null);
    });

    const continued = (m: number, next: string | null): TimelineEntry => ({ kind: "continued", ts: at(13, m), next });
    const doneLine = (m: number, done: number): TimelineEntry => ({
        kind: "done-line",
        ts: at(13, m),
        done,
        total: 3,
        chunk: done,
    });
    it.each<[string, TimelineEntry[], string]>([
        ["a parked chunk", [{ kind: "parked", ts: at(13, 10), chunk: 2, label: "Producers" }], "chunk 2 parked"],
        ["a ticked chunk", [doneLine(10, 1)], "a chunk done"],
        ["two ticked chunks", [doneLine(10, 1), doneLine(20, 2)], "2 chunks done"],
        [
            "a stop, then a continue with what to do next",
            [{ kind: "stopped", ts: at(13, 10) }, continued(20, "fix the pager first")],
            "a stop and a continue (“fix the pager first”)",
        ],
        ["a continue with nothing said", [continued(10, null)], "a continue"],
        ["a continue with a long line", [continued(10, "x".repeat(200))], `a continue (“${"x".repeat(60)}…”)`],
        ["several continues", [continued(10, "one"), continued(20, "two")], "2 continues"],
        [
            "a check-in that cleared",
            [
                { kind: "checkin", ts: at(13, 10), answer: "raised", from: 2, to: 4 },
                { kind: "checkin", ts: at(13, 20), answer: "cleared" },
            ],
            "a check-in and a check-in cleared",
        ],
    ])("counts as newer, though the feed leaves it out: %s", (_, entries, what) => {
        const s = conductorTab(withStanding(entries, at(12, 0))).standing;
        expect(s.kind === "status" && s.stale).toBe(`Written before ${what}.`);
    });
});

describe("conductorTab: footer, cards and report", () => {
    it("draws one tone per chunk at any count and the overview's strings", () => {
        const many = Array.from({ length: 30 }, (_, k) => chunk(`c${k}`, k === 0 ? "done" : "pending"));
        const t = conductorTab(input({ effort: effort({}, many) }));
        expect(t.footer.segments).toHaveLength(30);
        expect([t.footer.segments[0], t.footer.segments[1]]).toEqual(["done", "pending"]);
        expect([t.footer.progress, t.footer.live, t.footer.branch]).toEqual([
            "1 of 3 chunks done",
            "1 run and 1 agent working",
            "wave/init-6d17",
        ]);
    });

    it.each<[string, string, EffortChunk[], string]>([
        ["nothing working yet with no live work and a chunk open", "", CHUNKS, "nothing working yet"],
        ["nothing working yet with no chunks", "", [], "nothing working yet"],
        [
            "all chunks done when every chunk is done or skipped",
            "",
            [chunk("Bench", "done"), chunk("Producers", "skipped")],
            "all chunks done",
        ],
        ["the live work while it lasts, every chunk done", "1 run working", [chunk("Bench", "done")], "1 run working"],
    ])("reads %s", (_, live, chunks, want) => {
        expect(conductorTab(input({ effort: effort({}, chunks), overview: overview({ live }) })).footer.live).toBe(
            want
        );
    });

    it("passes the overview's cards and report through", () => {
        const cards = [{ kind: "paused" as const, since: NOW }];
        const report = { summary: "All landed.", path: null };
        const t = conductorTab(input({ overview: overview({ cards, report }) }));
        expect([t.cards, t.report]).toEqual([cards, report]);
    });
});

describe("conductorTab: working now", () => {
    it("rows each pinned run and worker, newest first, by its chunk", () => {
        const dag = { tasks: [{ state: "done" }, { state: "running" }, { state: "done" }, { state: "pending" }] };
        const t = conductorTab(
            input({
                timeline: timeline([], null, [
                    pinRun("3e91b0ff", 2, NOW - 22 * MIN, { state: "Tasks 2/4" }),
                    pinAgent("w1", 3, NOW - 9 * MIN),
                    pinAgent("w2", null, NOW - 30 * MIN, { state: "Idle" }),
                    pinRun("nodag123", null, NOW - 40 * MIN, { state: "Planning" }),
                ]),
                workers: [agent("w1", "working", { activity: "Edit engine.py" }), agent("w2", "idle")],
                dags: { "3e91b0ff": dag as unknown as TaskGroup },
            })
        );
        expect(t.working).toEqual([
            {
                kind: "agent",
                id: "w1",
                n: 3,
                title: "Capture",
                who: "Agent",
                progress: null,
                text: "Edit engine.py",
                age: "9m",
            },
            {
                kind: "run",
                id: "3e91b0ff",
                n: 2,
                title: "Producers",
                who: "Run 3e91b0",
                progress: 0.5,
                text: "Tasks 2/4",
                age: "22m",
            },
            {
                kind: "agent",
                id: "w2",
                n: null,
                title: "w2 task",
                who: "Agent",
                progress: null,
                text: "Idle",
                age: "30m",
            },
            {
                kind: "run",
                id: "nodag123",
                n: null,
                title: "run nodag123 goal",
                who: "Run nodag1",
                progress: null,
                text: "Planning",
                age: "40m",
            },
        ]);
    });
});

describe("conductorTab: since you looked", () => {
    it("lists fresh calls, asks, runs and workers, newest first, and leaves plan moves out", () => {
        const ask: TimelineEntry = {
            kind: "ask",
            ts: at(13, 41),
            tabId: "w3",
            name: "loom",
            question: "keep top_values for the fallback?",
            answer: "yes, the fallback reads them.",
            chunk: 3,
        };
        const entries: TimelineEntry[] = [
            call(at(12, 20), "parked 2 on you.", "The tests need the live collector.", 2),
            runEv(at(13, 0), "a8f2c1ff", "landed", 1),
            call(at(13, 2), "started 2 as a run.", null, 2),
            workerEv(at(13, 4), "w9", "started"),
            ask,
            { kind: "chunks-added", ts: at(13, 45), count: 2, chunk: 3 },
            { kind: "paused", ts: at(13, 46) },
            call(at(11, 0), "seen before", null, 1),
        ];
        const seenTs = at(12, 15);
        const feed = conductorTab(input({ timeline: timeline(entries, seenTs), seenTs })).feed;
        expect(feed.rows.map((r) => [r.clock, r.who, r.why, r.chunk])).toEqual([
            ["13:41", "Worker 3", "Conductor: yes, the fallback reads them.", 3],
            ["13:04", "Worker name-w9", null, null],
            ["13:02", "Conductor", null, 2],
            ["13:00", "Run a8f2c1", null, 1],
            ["12:20", "Conductor", "The tests need the live collector.", 2],
        ]);
        expect([feed.newCount, feed.seenClock, feed.more]).toEqual([5, "12:15", 0]);
    });

    it("dates an entry and a seen mark from another day, and leaves today's as clocks", () => {
        const yesterday = (h: number, m: number) => new Date(2026, 11, 6, h, m).getTime();
        const seenTs = yesterday(21, 5);
        const entries = [call(at(9, 0), "today"), call(yesterday(22, 30), "yesterday")];
        const feed = conductorTab(input({ timeline: timeline(entries, seenTs), seenTs })).feed;
        expect([feed.rows.map((r) => r.clock), feed.seenClock]).toEqual([["09:00", "Dec 6 22:30"], "Dec 6 21:05"]);
    });

    it("tones a run by how it ended", () => {
        const entries = [
            runEv(at(13, 4), "r4", "failed"),
            runEv(at(13, 3), "r3", "held"),
            runEv(at(13, 2), "r2", "landed"),
            runEv(at(13, 1), "r1", "started"),
        ];
        const feed = conductorTab(input({ timeline: timeline(entries, null) })).feed;
        expect(feed.rows.map((r) => r.tone)).toEqual(["failed", "held", "ok", "live"]);
    });

    it("shows at most 12 and counts the rest, with no seen clock before a first look", () => {
        const entries = Array.from({ length: 15 }, (_, k) => call(NOW - k * MIN, `call ${k}`));
        const feed = conductorTab(input({ timeline: timeline(entries, null) })).feed;
        expect([feed.rows.length, feed.rows[0].text, feed.more, feed.newCount, feed.seenClock]).toEqual([
            12,
            "call 0",
            3,
            15,
            null,
        ]);
    });
});
