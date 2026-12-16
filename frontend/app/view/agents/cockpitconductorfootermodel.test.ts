// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { chunkTail, conductorFooter, workCount } from "./cockpitconductorfootermodel";
import type { RunRead, RunWait } from "./cockpitsessionmodel";

const NOW = new Date(2026, 11, 3, 17, 0, 0).getTime();
const MIN = 60_000;

const chunk = (label: string, status: string, over: Partial<EffortChunkSummary> = {}): EffortChunkSummary => ({
    label,
    status,
    ...over,
});
const runRef = (id: string, ts = NOW): ChunkWorkRef => ({ kind: "run", oref: `run:${id}`, ts });
const agentRef = (id: string, ts = NOW): ChunkWorkRef => ({ kind: "agent", oref: `agent:${id}`, ts });

const effort = (chunks: EffortChunkSummary[]): EffortSummary => ({
    oref: "effort:e1",
    title: "Detector on ClickHouse",
    status: "active",
    chunks,
    done: chunks.filter((c) => c.status === "done").length,
    total: chunks.length,
    updatedts: NOW,
});

const run = (id: string, over: Partial<Run> = {}): Run =>
    ({ oid: id, id, version: 1, status: "running", createdts: NOW - 10 * MIN, ...over }) as Run;

const yours = (runId: string): RunWait => ({
    runId,
    key: `k-${runId}`,
    item: { kind: "dag-blocked", key: `k-${runId}` } as AttentionItem,
    short: "Final failed",
    label: "The final stage failed",
    owner: "you",
    why: "timer",
    minutesLeft: null,
    conductorName: null,
    since: 0,
});

const dag = (...states: string[]): TaskGroup =>
    ({ tasks: states.map((state, i) => ({ id: `t-${i}`, state })) }) as unknown as TaskGroup;

describe("conductorFooter: Now", () => {
    it.each<[string, EffortChunkSummary[], Run[], Record<string, RunRead>, string | null, string | null, number]>([
        [
            "the active chunk whose run waits on you, over an earlier one with a live run",
            [
                chunk("Bench", "active", { workrefs: [runRef("r1")] }),
                chunk("Restore", "active", { workrefs: [runRef("r2")] }),
                chunk("Alerts", "active"),
            ],
            [run("r1"), run("r2")],
            {
                r1: { wait: null, dag: dag(...Array(5).fill("done"), "running", "running", "pending", "pending") },
                r2: { wait: yours("r2") },
            },
            "Restore",
            "Final failed · waits on you",
            2,
        ],
        [
            "the first active chunk with a live run, over an earlier one without, its stage from its dag",
            [
                chunk("Alerts", "active", { workrefs: [agentRef("a1")] }),
                chunk("Bench", "active", { workrefs: [runRef("r1")] }),
            ],
            [run("r1")],
            { r1: { wait: null, dag: dag(...Array(5).fill("done"), "running", "running", "pending", "pending") } },
            "Bench",
            "Running · 5/9 tasks",
            1,
        ],
        [
            "an agent's chunk with no run: worker agent",
            [chunk("Alerts", "active", { workrefs: [runRef("old", NOW - 9 * MIN), agentRef("a1")] })],
            [run("old", { status: "done", land: { state: "landed" } as RunLand })],
            {},
            "Alerts",
            "worker agent",
            0,
        ],
        [
            "a chunk whose run has landed and no agent: no stage",
            [chunk("Alerts", "active", { workrefs: [runRef("old")] })],
            [run("old", { status: "done", land: { state: "landed" } as RunLand })],
            {},
            "Alerts",
            null,
            0,
        ],
        [
            "nothing active: nothing in progress",
            [chunk("Bench", "done"), chunk("Alerts", "pending")],
            [],
            {},
            null,
            null,
            0,
        ],
    ])("%s", (_name, chunks, runs, reads, label, stage, more) => {
        const m = conductorFooter({ effort: effort(chunks), runs, reads, helpers: 0, now: NOW });
        expect(m.now?.label ?? null).toBe(label);
        expect(m.now?.stage?.text ?? null).toBe(stage);
        expect(m.now?.more ?? 0).toBe(more);
    });

    it("a stage that waits on you is in the waiting tone, and the footer says a run waits on you", () => {
        const m = conductorFooter({
            effort: effort([chunk("Bench", "active", { workrefs: [runRef("r1")] })]),
            runs: [run("r1")],
            reads: { r1: { wait: yours("r1") } },
            helpers: 0,
            now: NOW,
        });
        expect(m.now?.stage?.tone).toBe("yours");
        expect(m.yours).toBe(true);
    });
});

describe("conductorFooter: Next", () => {
    it.each<[string, EffortChunkSummary[], string | null, number | null]>([
        [
            "the first pending chunk with no future wake, past one that wakes later",
            [
                chunk("Bench", "active"),
                chunk("Thresholds", "pending", { wakets: NOW + 90 * MIN }),
                chunk("First-seen", "pending", { wakets: NOW - 5 * MIN }),
                chunk("Alerts", "pending"),
            ],
            "First-seen",
            null,
        ],
        [
            "every pending chunk waits on a wake: the unfinished one with the earliest wake",
            [
                chunk("Bench", "done"),
                chunk("Thresholds", "pending", { wakets: NOW + 90 * MIN }),
                chunk("History", "blocked", { wakets: NOW + 30 * MIN }),
                chunk("Skipped", "skipped", { wakets: NOW + 10 * MIN }),
            ],
            "History",
            NOW + 30 * MIN,
        ],
        [
            "the chunk Now shows is not also next",
            [
                chunk("Bench", "active", { wakets: NOW + 10 * MIN }),
                chunk("Alerts", "pending", { wakets: NOW + 20 * MIN }),
            ],
            "Alerts",
            NOW + 20 * MIN,
        ],
        ["nothing left", [chunk("Bench", "done"), chunk("Alerts", "active")], null, null],
    ])("%s", (_name, chunks, label, wake) => {
        const m = conductorFooter({ effort: effort(chunks), runs: [], reads: {}, helpers: 0, now: NOW });
        expect(m.next?.label ?? null).toBe(label);
        expect(m.next?.wake ?? null).toBe(wake);
    });
});

describe("conductorFooter: counts", () => {
    it("chunks done of all, live runs, and the live runs' running tasks with the agents the conductor started", () => {
        const m = conductorFooter({
            effort: effort([chunk("A", "done"), chunk("B", "done"), chunk("C", "active"), chunk("D", "pending")]),
            runs: [run("r1"), run("r2"), run("r3", { status: "done", land: { state: "landed" } as RunLand })],
            reads: {
                r1: { wait: null, dag: dag("running", "running", "done") },
                r2: { wait: null, dag: dag("pending") },
                r3: { wait: null, dag: dag("running") },
            },
            helpers: 1,
            now: NOW,
        });
        expect([m.done, m.total, m.runs, m.workers, m.yours]).toEqual([2, 4, 2, 3, false]);
    });
});

describe("conductorFooter: what its counts leave out", () => {
    const WEEK = 7 * 24 * 60 * MIN;
    it("a skipped chunk, and a run quiet for over seven days unless it waits on you", () => {
        const old = { createdts: NOW - WEEK - MIN };
        const m = conductorFooter({
            effort: effort([chunk("A", "done"), chunk("B", "skipped"), chunk("C", "done")]),
            runs: [run("r1"), run("quiet", old), run("asks", old)],
            reads: { asks: { wait: yours("asks") } },
            helpers: 0,
            now: NOW,
        });
        expect([m.done, m.total, m.runs, m.yours]).toEqual([2, 2, 2, true]);
    });
});

describe("chunkTail", () => {
    it.each<[boolean, string]>([
        [false, "/40 chunks"],
        [true, "/40"],
    ])("narrow %s", (narrow, want) => {
        expect(chunkTail(40, narrow)).toBe(want);
    });
});

describe("workCount", () => {
    it.each<[number, number, boolean, string]>([
        [2, 3, false, "2 runs · 3 workers"],
        [1, 0, false, "1 run"],
        [0, 1, false, "1 worker"],
        [0, 0, false, ""],
        [2, 3, true, "3 workers"],
        [1, 0, true, "1 run"],
    ])("%i runs, %i workers, narrow %s", (runs, workers, narrow, want) => {
        expect(workCount(runs, workers, narrow)).toBe(want);
    });
});
