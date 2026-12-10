// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ASK_STOP, cursorStop, lastInView, openOutcome, stepCursor, stepFrom } from "./transcriptcursormodel";

const stops = ["a", "b", "c", "d"];

describe("cursorStop", () => {
    it.each([
        ["a drawn key", stops, "b", false, "b"],
        ["a drawn key while released", stops, "b", true, "b"],
        ["following draws on the newest", stops, null, false, "d"],
        ["following while released draws nothing", stops, null, true, null],
        ["a key no longer drawn follows", stops, "gone", false, "d"],
        ["a key no longer drawn while released draws nothing", stops, "gone", true, null],
        ["no stops while following", [], null, false, null],
        ["no stops with a key", [], "a", false, null],
    ] as const)("%s", (_name, s, key, released, want) => {
        expect(cursorStop([...s], key, released)).toBe(want);
    });
});

describe("stepCursor", () => {
    it.each([
        ["j from a key moves down", stops, "b", null, 1, "c"],
        ["k from a key moves up", stops, "c", null, -1, "b"],
        ["k clamps at the oldest", stops, "a", null, -1, "a"],
        ["j clamps at the newest", stops, "d", null, 1, "d"],
        ["k from following lands before the newest", stops, null, null, -1, "c"],
        ["j from following stays following", stops, null, null, 1, null],
        ["k from following with one stop clamps onto it", ["a"], null, null, -1, "a"],
        ["k from following lands on the anchor", stops, null, "b", -1, "b"],
        ["j from following lands on the anchor", stops, null, "b", 1, "b"],
        ["an anchor not among the stops is ignored", stops, null, "gone", -1, "c"],
        ["a drawn key ignores the anchor", stops, "c", "a", 1, "d"],
        ["a key not among the stops counts as following (k)", stops, "gone", null, -1, "c"],
        ["a key not among the stops counts as following (j)", stops, "gone", null, 1, null],
        ["no stops: k", [], null, null, -1, null],
        ["no stops: j", [], null, null, 1, null],
        ["no stops with a key and an anchor", [], "a", "a", -1, null],
    ] as const)("%s", (_name, s, key, anchor, delta, want) => {
        expect(stepCursor([...s], key, anchor, delta)).toBe(want);
    });
});

describe("stepFrom", () => {
    it.each([
        ["k from following lands before the newest", stops, null, null, -1, false, "c"],
        ["j onto the newest while released holds it", stops, "c", null, 1, true, "d"],
        ["k onto the only stop while stuck stays following", ["a"], null, null, -1, false, null],
        ["k onto the only stop while released holds it", ["a"], null, null, -1, true, "a"],
        ["j from following stays following", stops, null, null, 1, false, null],
        ["from following while released lands on the anchor", stops, null, "b", 1, true, "b"],
    ] as const)("%s", (_name, s, key, anchor, delta, released, want) => {
        expect(stepFrom([...s], key, anchor, delta, released)).toBe(want);
    });
});

describe("lastInView", () => {
    const boxes = [
        { key: "a", top: -200, bottom: -10 },
        { key: "b", top: -10, bottom: 40 },
        { key: "c", top: 40, bottom: 90 },
        { key: "d", top: 100, bottom: 300 },
    ];
    it.each([
        ["the last stop overlapping the viewport", boxes, 0, 120, "d"],
        ["a stop starting at the viewport's bottom is out", boxes, 0, 100, "c"],
        ["a stop ending at the viewport's top is out", boxes, 300, 400, null],
        ["no boxes", [], 0, 100, null],
    ] as const)("%s", (_name, list, top, bottom, want) => {
        expect(lastInView([...list], top, bottom)).toBe(want);
    });
});

describe("openOutcome", () => {
    it.each([
        ["no cursor drawn passes", null, false, "pass"],
        ["the ask card passes", ASK_STOP, true, "pass"],
        ["an entry with no action does nothing", "m3", false, "none"],
        ["an entry with an action acts", "s4", true, "acted"],
    ] as const)("%s", (_name, cursor, hasAction, want) => {
        expect(openOutcome(cursor, hasAction)).toBe(want);
    });
});
