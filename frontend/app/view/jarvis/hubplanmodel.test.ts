// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { addTarget, followOpen, planLocked, planNotes, planOpen, stageOf } from "./hubplanmodel";

const NOW = new Date(2026, 11, 4, 15, 0, 0).getTime();
const MIN = 60_000;

describe("planLocked", () => {
    it.each([
        ["a manual initiative", undefined, false],
        ["a conductor working", "auto", true],
        ["a conductor in its kickoff", "kickoff", true],
        ["a conductor at its check-in", "checkin", true],
        ["a paused conductor", "paused", false],
        ["a finished initiative", "done", false],
    ])("%s", (_name, state, locked) => {
        const autonomy = state != null ? ({ state } as EffortAutonomy) : undefined;
        expect(planLocked(autonomy)).toBe(locked);
    });
});

describe("planOpen", () => {
    const chunks = [{ status: "done" }, { status: "active" }, { status: "pending" }];
    it.each([
        ["no choice yet opens the first active chunk", undefined, 2],
        ["a closed tab stays closed", null, null],
        ["the tab's choice", 3, 3],
        ["a choice past the plan's end", 9, null],
    ])("%s", (_name, open, want) => {
        expect(planOpen(chunks, open)).toBe(want);
    });

    it("no choice and nothing active opens nothing", () => {
        expect(planOpen([{ status: "pending" }], undefined)).toBe(null);
    });
});

describe("planNotes", () => {
    const notes: EffortNote[] = [
        { ts: NOW - 5 * MIN, text: "first" },
        { ts: NOW - 4 * MIN, text: "second", author: "agent" },
        { ts: NOW - 3 * MIN, text: "third" },
        { ts: NOW - 2 * MIN, text: "posted", jirapost: "https://jira/c/1" },
        { ts: NOW, text: "newest", author: "you" },
    ];

    it("shows the newest three newest first and folds the rest, each keeping its place in the trail", () => {
        const { shown, earlier } = planNotes(notes);
        expect(shown.map((n) => [n.at, n.text])).toEqual([
            [5, "newest"],
            [4, "posted"],
            [3, "third"],
        ]);
        expect(earlier.map((n) => [n.at, n.text])).toEqual([
            [2, "second"],
            [1, "first"],
        ]);
        expect(shown[0].stamp).toBe("12-04 15:00");
    });

    it("an agent's note and a Jira post's are not editable, yours and legacy ones are", () => {
        const all = [...planNotes(notes).shown, ...planNotes(notes).earlier];
        expect(Object.fromEntries(all.map((n) => [n.text, n.editable]))).toEqual({
            newest: true,
            posted: false,
            third: true,
            second: false,
            first: true,
        });
    });

    it("a chunk with no notes has none to fold", () => {
        expect(planNotes(undefined)).toEqual({ shown: [], earlier: [] });
    });
});

describe("addTarget", () => {
    it.each([
        ["an empty plan appends", [], { stage: "", runAt: null }],
        [
            "a flat plan ends its one run",
            [
                { label: "a", stage: "" },
                { label: "b", stage: "" },
            ],
            { stage: "", runAt: 0 },
        ],
        [
            "a staged plan ends its last stage's run",
            [
                { label: "a", stage: "S1" },
                { label: "b", stage: "S2" },
                { label: "c", stage: "S2" },
            ],
            { stage: "S2", runAt: 1 },
        ],
    ])("%s", (_name, chunks, want) => {
        expect(addTarget(chunks)).toEqual(want);
    });
});

describe("stageOf", () => {
    const chunks = [
        { label: "a", stage: "S1" },
        { label: "b", stage: "" },
        { label: "c", stage: "S1" },
    ];
    it.each([
        ["the first run", "a", { stage: "S1", at: 0 }],
        ["an unstaged run between two", "b", { stage: "", at: 1 }],
        ["a second run of a reused name", "c", { stage: "S1", at: 2 }],
        ["a chunk not in the plan", "x", null],
    ])("%s", (_name, label, want) => {
        expect(stageOf(chunks, label)).toEqual(want);
    });
});

describe("followOpen", () => {
    it.each([
        ["the open chunk stayed put", ["a", "b", "c"], 2, { n: 2, label: "b" }, 2],
        ["the open chunk moved up", ["b", "a", "c"], 2, { n: 2, label: "b" }, 1],
        ["the open chunk moved down", ["a", "c", "b"], 2, { n: 2, label: "b" }, 3],
        ["the open chunk was renamed in place", ["a", "B", "c"], 2, { n: 2, label: "b" }, 2],
        ["you opened another chunk", ["a", "b", "c"], 3, { n: 2, label: "b" }, 3],
        ["nothing open", ["a", "b"], null, null, null],
    ])("%s", (_name, labels, open, last, want) => {
        expect(followOpen(labels, open, last)).toBe(want);
    });
});
