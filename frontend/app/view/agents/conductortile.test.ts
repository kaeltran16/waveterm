// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { SessionState } from "./cockpitsessionmodel";
import { conductorsByTab, conductorTile, type ConductorTileModel } from "./conductortile";

const NOW = new Date(2026, 11, 2, 15, 0, 0).getTime();
const PAUSED_AT = new Date(2026, 11, 2, 14, 21, 0).getTime();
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

type Want = Pick<ConductorTileModel, "chip" | "since" | "control" | "card">;
const none: Want = { chip: null, since: null, control: null, card: null };

describe("conductorTile", () => {
    it.each<[string, Partial<EffortAutonomy>, SessionState, Run[], Want]>([
        ["kickoff: the session's own chip, no control", { state: "kickoff" }, "turn", [], none],
        [
            "auto: Working with Pause",
            { state: "auto" },
            "turn",
            [],
            { ...none, chip: { word: "Working", face: "working" }, control: "pause" },
        ],
        [
            "auto while its session asks: the session's own chip, Pause",
            { state: "auto" },
            "asks",
            [],
            { ...none, control: "pause" },
        ],
        [
            "usage: waits on the limit with Pause",
            { state: "usage" },
            "turn",
            [],
            { ...none, chip: { word: "Usage limit", face: "watching" }, control: "pause" },
        ],
        [
            "paused with one live run: Paused with its age, Resume, the run that finishes",
            { state: "paused", pausedts: PAUSED_AT },
            "turn",
            [run(RUN_A), run(RUN_B, { status: "done", land: { state: "landed" } as RunLand })],
            {
                chip: { word: "Paused", face: "paused" },
                since: PAUSED_AT,
                control: "resume",
                card: {
                    kind: "paused",
                    title: "Paused by you at 14:21",
                    detail: "Run 77a0c1d2 finishes; nothing new starts until you resume.",
                },
            },
        ],
        [
            "paused with two live runs",
            { state: "paused", pausedts: PAUSED_AT },
            "turn",
            [run(RUN_A), run(RUN_B)],
            {
                chip: { word: "Paused", face: "paused" },
                since: PAUSED_AT,
                control: "resume",
                card: {
                    kind: "paused",
                    title: "Paused by you at 14:21",
                    detail: "Runs 77a0c1d2 and 3b90e4f5 finish; nothing new starts until you resume.",
                },
            },
        ],
        [
            "paused with nothing live",
            { state: "paused", pausedts: PAUSED_AT },
            "turn",
            [],
            {
                chip: { word: "Paused", face: "paused" },
                since: PAUSED_AT,
                control: "resume",
                card: {
                    kind: "paused",
                    title: "Paused by you at 14:21",
                    detail: "Nothing new starts until you resume.",
                },
            },
        ],
        [
            "check-in: Asks you with its age and the card, no header control",
            { state: "checkin", baseline: 12, checkints: CHECKIN_AT },
            "working",
            [],
            {
                chip: { word: "Asks you", face: "asks" },
                since: CHECKIN_AT,
                control: null,
                card: {
                    kind: "checkin",
                    title: "The plan grew from 12 to 24 chunks. Keep going?",
                    detail: "check-in · Conductor mode",
                },
            },
        ],
        [
            "stopped: writing its report",
            { state: "stopped" },
            "working",
            [],
            { ...none, chip: { word: "Stopping", face: "watching" } },
        ],
        [
            "review: waits on the merge",
            { state: "review" },
            "turn",
            [],
            { ...none, chip: { word: "Review", face: "watching" } },
        ],
        ["done", { state: "done" }, "turn", [], { ...none, chip: { word: "Done", face: "watching" } }],
    ])("%s", (_, autonomy, state, runs, want) => {
        const t = conductorTile(effort(autonomy), state, runs);
        expect({ chip: t.chip, since: t.since, control: t.control, card: t.card }).toEqual(want);
    });

    it("names the initiative, its project and its active chunk", () => {
        const t = conductorTile(effort({}), "working", []);
        expect([t.title, t.project, t.chunk]).toEqual([
            "Conductor mode",
            "waveterm",
            "Pause gate on run and worker starts",
        ]);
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
