// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import type { SessionState } from "./cockpitsessionmodel";
import { chunkParts, conductorsByTab, conductorTile, type ConductorTileModel } from "./conductortile";

const NOW = new Date(2026, 11, 2, 15, 0, 0).getTime();
const PAUSED_AT = new Date(2026, 11, 2, 14, 21, 0).getTime();
const PAUSED_YESTERDAY = new Date(2026, 11, 1, 9, 31, 0).getTime();
const CHECKIN_AT = NOW - 4 * 60_000;
const RUN_A = "77a0c1d2-1a2b-4c3d-8e4f-5a6b7c8d9e01";
const RUN_B = "3b90e4f5-1a2b-4c3d-8e4f-5a6b7c8d9e02";

const effort = (autonomy: Partial<EffortAutonomy>, over: Partial<EffortSummary> = {}): EffortSummary => ({
    oref: "effort:e1",
    title: "Conductor mode",
    project: "waveterm",
    status: "active",
    done: 3,
    total: 24,
    activechunk: "Pause gate on run and worker starts",
    updatedts: NOW,
    autonomy: { state: "auto", conductor: "tab:t1", ...autonomy },
    ...over,
});

const run = (id: string, over: Partial<Run> = {}): Run =>
    ({ oid: id, id, version: 1, status: "executing", ...over }) as Run;

type Want = Pick<ConductorTileModel, "word" | "since" | "control" | "card">;
const none: Want = { word: null, since: null, control: null, card: null };

describe("conductorTile", () => {
    it.each<[string, Partial<EffortAutonomy>, Run[], Want]>([
        ["kickoff: the tile's own word, no control", { state: "kickoff" }, [], none],
        ["auto: the tile's own word with Pause", { state: "auto" }, [], { ...none, control: "pause" }],
        [
            "usage: waits on the limit with Pause",
            { state: "usage" },
            [],
            { ...none, word: "Usage limit", control: "pause" },
        ],
        [
            "paused with one live run: its age, Resume, the run that finishes",
            { state: "paused", pausedts: PAUSED_AT },
            [run(RUN_A), run(RUN_B, { status: "done", land: { state: "landed" } as RunLand })],
            {
                word: null,
                since: PAUSED_AT,
                control: "resume",
                card: {
                    kind: "paused",
                    title: "Paused by you 14:21",
                    detail: "Run 77a0c1d2 finishes; nothing new starts until you resume.",
                },
            },
        ],
        [
            "paused with two live runs",
            { state: "paused", pausedts: PAUSED_AT },
            [run(RUN_A), run(RUN_B)],
            {
                word: null,
                since: PAUSED_AT,
                control: "resume",
                card: {
                    kind: "paused",
                    title: "Paused by you 14:21",
                    detail: "Runs 77a0c1d2 and 3b90e4f5 finish; nothing new starts until you resume.",
                },
            },
        ],
        [
            "paused with nothing live",
            { state: "paused", pausedts: PAUSED_AT },
            [],
            {
                word: null,
                since: PAUSED_AT,
                control: "resume",
                card: {
                    kind: "paused",
                    title: "Paused by you 14:21",
                    detail: "Nothing new starts until you resume.",
                },
            },
        ],
        [
            "paused on another day: its date too",
            { state: "paused", pausedts: PAUSED_YESTERDAY },
            [],
            {
                word: null,
                since: PAUSED_YESTERDAY,
                control: "resume",
                card: {
                    kind: "paused",
                    title: "Paused by you Dec 1 09:31",
                    detail: "Nothing new starts until you resume.",
                },
            },
        ],
        [
            "check-in: its age and the card, no header control",
            { state: "checkin", baseline: 12, checkints: CHECKIN_AT },
            [],
            {
                word: null,
                since: CHECKIN_AT,
                control: null,
                card: {
                    kind: "checkin",
                    title: "The plan grew from 12 to 24 chunks. Keep going?",
                    detail: "check-in · Conductor mode",
                },
            },
        ],
        ["stopped: writing its report", { state: "stopped" }, [], { ...none, word: "Stopping" }],
        ["review: waits on the merge", { state: "review" }, [], { ...none, word: "Review" }],
        ["done", { state: "done" }, [], { ...none, word: "Done" }],
    ])("%s", (_, autonomy, runs, want) => {
        const t = conductorTile(effort(autonomy), runs, { state: "idle" }, "watching", NOW);
        expect({ word: t.word, since: t.since, control: t.control, card: t.card }).toEqual(want);
    });

    it("names the initiative and its project", () => {
        const t = conductorTile(effort({}), [], { state: "idle" }, "watching", NOW);
        expect([t.title, t.project]).toEqual(["Conductor mode", "waveterm"]);
    });

    const CPU: EffortGateWait = { resource: "cpu", project: "c:\\arc", role: "worker", ts: NOW };
    it.each<[string, Partial<EffortAutonomy>, Pick<AgentVM, "state" | "booting">, SessionState, string | null]>([
        ["watching: waits for CPU", { gatewait: CPU }, { state: "idle" }, "watching", "Waiting for CPU"],
        [
            "watching: waits for memory",
            { gatewait: { ...CPU, resource: "memory" } },
            { state: "idle" },
            "watching",
            "Waiting for memory",
        ],
        [
            "its run at work, its own turn over: waits",
            { gatewait: CPU },
            { state: "idle" },
            "working",
            "Waiting for CPU",
        ],
        ["on you: the tile's own word", { gatewait: CPU }, { state: "idle" }, "turn", null],
        ["working: the tile's own word", { gatewait: CPU }, { state: "working" }, "working", null],
        ["starting: the tile's own word", { gatewait: CPU }, { state: "idle", booting: true }, "working", null],
        ["asking: the tile's own word", { gatewait: CPU }, { state: "asking" }, "asks", null],
        [
            "outside auto: the state's word",
            { state: "usage", gatewait: CPU },
            { state: "idle" },
            "watching",
            "Usage limit",
        ],
    ])("a refused start, %s", (_, autonomy, session, state, word) => {
        const t = conductorTile(effort(autonomy), [], session, state, NOW);
        expect([t.word, t.control]).toEqual([word, "pause"]);
    });
});

describe("chunkParts", () => {
    it("is one part per chunk, at work only while the chunk is", () => {
        const chunks = ["done", "active", "blocked", "pending", "skipped"].map((status) => ({ label: status, status }));
        expect(chunkParts(effort({}, { chunks }))).toEqual(["merged", "working", "waits", "waits", "waits"]);
        expect(chunkParts(effort({}))).toEqual([]);
    });
});

describe("conductorsByTab", () => {
    it("keys each initiative by its conductor's tab and skips one with no conductor", () => {
        const bound = effort({ conductor: "tab:t1" });
        const unbound = effort({ conductor: undefined }, { oref: "effort:e2" });
        const ordinary = effort({}, { oref: "effort:e3", autonomy: undefined });
        expect(conductorsByTab([bound, unbound, ordinary])).toEqual({ t1: bound });
    });
});
