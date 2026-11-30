// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { PI_HARNESS } from "./picommands";
import {
    categoryRows,
    contextTotals,
    parseSessionSnapshot,
    SESSION_ANSWER_MS,
    sessionSection,
    sessionView,
} from "./sessiontabmodel";

describe("sessionSection", () => {
    it.each([
        ["/context", "context"],
        ["/usage", "usage"],
        ["/cost", "cost"],
        ["/status", "status"],
        ["/mcp", "mcp"],
        ["  /skills  ", "skills"],
    ])("maps %j to %s for claude", (text, section) => {
        expect(sessionSection(text, "claude")).toBe(section);
        expect(sessionSection(text, undefined)).toBe(section);
    });

    it.each(["/context foo", "/config", "/compact", "show me the context"])("maps %j to null", (text) => {
        expect(sessionSection(text, "claude")).toBeNull();
    });

    it("maps every one to null under pi", () => {
        for (const text of ["/context", "/usage", "/cost", "/status", "/mcp", "/skills"]) {
            expect(sessionSection(text, PI_HARNESS)).toBeNull();
        }
    });
});

describe("sessionView", () => {
    const at = 1_000_000;

    it("is unanswered when the request was not taken", () => {
        expect(sessionView(at, false, 0, at)).toBe("unanswered");
        expect(sessionView(at, false, at - 5, at + 10)).toBe("unanswered");
    });

    it("waits on an older snapshot until the answer time runs out, then is unanswered", () => {
        expect(sessionView(at, true, at - 5, at + 10)).toBe("waiting");
        expect(sessionView(at, true, 0, at + 14_999)).toBe("waiting");
        expect(sessionView(at, true, at - 5, at + SESSION_ANSWER_MS)).toBe("unanswered");
    });

    it("is ready with a snapshot stamped at or after the request", () => {
        expect(sessionView(at, true, at, at + 10)).toBe("ready");
        expect(sessionView(at, true, at + 400, at + 20_000)).toBe("ready");
    });
});

describe("parseSessionSnapshot", () => {
    it.each(["", "{", "[]", "null"])("is null for %j", (text) => {
        expect(parseSessionSnapshot(text)).toBeNull();
    });

    it("keeps a snapshot with no context breakdown", () => {
        const text = JSON.stringify({
            usage: { startedAt: 5, context: { window: 200_000 } },
            model: "claude-opus-5-5",
            version: "2.1.332",
            cwd: "C:/w",
            skills: [],
            mcp: [],
        });
        const s = parseSessionSnapshot(text);
        expect(s?.model).toBe("claude-opus-5-5");
        expect(s?.usage.context.window).toBe(200_000);
        expect(s?.usage.context.breakdown).toBeUndefined();
    });
});

describe("contextTotals", () => {
    const snap = (context: object) =>
        parseSessionSnapshot(JSON.stringify({ usage: { startedAt: 1, context }, skills: [], mcp: [] }))!;

    it("takes the breakdown's totals and percentage over agent.usage's", () => {
        const s = snap({ window: 1, breakdown: { totalTokens: 50_000, rawMaxTokens: 200_000, percentage: 25 } });
        expect(contextTotals(s, 90)).toEqual({ tokens: 50_000, window: 200_000, pct: 25 });
    });

    it("reads agent.usage's percent before the session's first response", () => {
        const s = snap({ window: 200_000, breakdown: { categories: [] } });
        expect(contextTotals(s, 6.4)).toEqual({ tokens: null, window: 200_000, pct: 6 });
        expect(contextTotals(s, undefined).pct).toBeNull();
    });
});

describe("categoryRows", () => {
    it("sets deferred, buffer and free rows apart after the used ones, with their share of the window", () => {
        const rows = categoryRows(
            [
                { name: "Free space", tokens: 100, color: "promptBorder", kind: "free" },
                { name: "System prompt", tokens: 50, color: "promptBorder", kind: "used" },
                { name: "MCP tools (deferred)", tokens: 20, color: "inactive", isDeferred: true, kind: "deferred" },
                { name: "Messages", tokens: 30, color: "claude", kind: "used" },
            ],
            200
        );
        expect(rows.map((r) => [r.name, r.apart, r.share])).toEqual([
            ["System prompt", false, 25],
            ["Messages", false, 15],
            ["Free space", true, 50],
            ["MCP tools (deferred)", true, 10],
        ]);
    });
});
