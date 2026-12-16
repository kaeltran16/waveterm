// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { conductorRow, type ConductorRowView } from "./conductorrowmodel";
import type { AgentStanding } from "./statuswords";

const effort = (autonomy: Partial<EffortAutonomy>, over: Partial<EffortSummary> = {}): EffortSummary => ({
    oref: "effort:e1",
    title: "Conductor mode",
    project: "waveterm",
    status: "active",
    done: 3,
    total: 9,
    activechunk: "Pause gate",
    updatedts: 0,
    autonomy: { state: "auto", conductor: "tab:t1", ...autonomy },
    ...over,
});

const at = (standing: AgentStanding, over: { acting?: boolean; asks?: boolean } = {}) => ({
    standing,
    acting: false,
    asks: false,
    ...over,
});
const idle = at("idle");
const acting = at("working", { acting: true });
const asking = at("asking", { asks: true });

const muted = { tone: "muted", pulse: false } as const;
const chunks = { text: "3/9 chunks", tone: "muted", done: false, detail: "Pause gate" } as const;

const chunkStates = (...statuses: string[]) => statuses.map((status) => ({ status }) as EffortChunkSummary);

const CPU: EffortGateWait = { resource: "cpu", project: "c:\\arc", role: "worker", ts: 1 };
const MEMORY: EffortGateWait = { ...CPU, resource: "memory" };

describe("conductorRow", () => {
    it.each<[string, Partial<EffortAutonomy>, Partial<EffortSummary>, ConductorRowView]>([
        [
            "kickoff",
            { state: "kickoff" },
            {},
            { mark: muted, line: { text: "kickoff", tone: "muted", done: false }, tint: false },
        ],
        ["auto", { state: "auto" }, {}, { mark: muted, line: chunks, tint: false }],
        [
            "checkin",
            { state: "checkin", baseline: 6 },
            {},
            {
                mark: { tone: "warning", pulse: false },
                word: { text: "check-in", tone: "warning" },
                line: { text: "plan grew from 6 to 9 chunks", tone: "warning", done: false },
                tint: true,
            },
        ],
        [
            "auto waiting for room: its line says so, the chunks in its tooltip",
            { state: "auto", gatewait: CPU },
            {},
            {
                mark: muted,
                line: { text: "waiting for CPU", tone: "muted", done: false, detail: "3/9 chunks" },
                tint: false,
            },
        ],
        ["paused", { state: "paused" }, {}, { mark: muted, line: chunks, tint: false }],
        [
            "paused with a start refused before",
            { state: "paused", gatewait: CPU },
            {},
            { mark: muted, line: chunks, tint: false },
        ],
        ["usage", { state: "usage" }, {}, { mark: muted, line: chunks, tint: false }],
        ["stopped", { state: "stopped" }, {}, { mark: muted, line: chunks, tint: false }],
        ["review", { state: "review" }, {}, { mark: muted, line: chunks, tint: false }],
        [
            "done",
            { state: "done" },
            { done: 9, activechunk: undefined },
            {
                mark: { tone: "success", pulse: false },
                line: { text: "9/9 chunks done", tone: "success", done: true },
                tint: false,
            },
        ],
        [
            "no active chunk drops it from the chunks line",
            { state: "auto" },
            { activechunk: undefined },
            { mark: muted, line: { text: "3/9 chunks", tone: "muted", done: false }, tint: false },
        ],
        // W2-14: a plan finished by skipping a chunk never read whole
        [
            "a skipped chunk leaves the total",
            { state: "auto" },
            { chunks: chunkStates("done", "done", "done", "skipped"), done: 3, total: 4 },
            { mark: muted, line: { ...chunks, text: "3/3 chunks" }, tint: false },
        ],
        [
            "done with a skipped chunk",
            { state: "done" },
            { chunks: chunkStates("done", "skipped"), done: 1, total: 2 },
            {
                mark: { tone: "success", pulse: false },
                line: { text: "1/1 chunks done", tone: "success", done: true },
                tint: false,
            },
        ],
    ])("%s", (_name, autonomy, over, want) => {
        expect(conductorRow(effort(autonomy, over), idle, false)).toEqual(want);
    });

    it.each<[string, string, typeof idle, boolean, ConductorRowView["mark"]]>([
        ["auto acting pulses accent", "auto", acting, false, { tone: "accent", pulse: true }],
        ["auto asking pulses warning", "auto", asking, true, { tone: "warning", pulse: true }],
        ["auto idle with a live run is accent still", "auto", idle, true, { tone: "accent", pulse: false }],
        ["auto idle without a live run is muted still", "auto", idle, false, { tone: "muted", pulse: false }],
        ["auto watching is accent still", "auto", at("watching"), false, { tone: "accent", pulse: false }],
        ["auto with its runs at work is accent still", "auto", at("working"), true, { tone: "accent", pulse: false }],
        [
            "a run's wait that is yours is warning still",
            "auto",
            at("your-turn"),
            true,
            { tone: "warning", pulse: false },
        ],
        ["kickoff acting pulses accent", "kickoff", acting, false, { tone: "accent", pulse: true }],
        ["kickoff asking pulses warning", "kickoff", asking, false, { tone: "warning", pulse: true }],
        ["paused ignores a live run", "paused", idle, true, { tone: "muted", pulse: false }],
        ["paused ignores an acting session", "paused", acting, true, { tone: "muted", pulse: false }],
    ])("%s", (_name, state, session, runsLive, want) => {
        expect(conductorRow(effort({ state }), session, runsLive).mark).toEqual(want);
    });

    it.each([
        ["idle waits for CPU", idle, CPU, "waiting for CPU"],
        ["watching waits for memory", at("watching"), MEMORY, "waiting for memory"],
        ["whose runs are at work reads its chunks", at("working"), CPU, chunks.text],
        ["acting reads its chunks", acting, CPU, chunks.text],
        ["asking reads its chunks", asking, CPU, chunks.text],
    ])("a conductor %s", (_name, session, gatewait, want) => {
        expect(conductorRow(effort({ gatewait }), session, true).line.text).toBe(want);
    });

    // a check-in is an ask of its own, so its standing is asking either way
    it("the conductor's own question gives no check-in word, the check-in alone does", () => {
        const checkin = effort({ state: "checkin", baseline: 6 });
        expect(conductorRow(checkin, asking, false).word).toBeUndefined();
        expect(conductorRow(checkin, at("asking"), false).word?.text).toBe("check-in");
    });
});
