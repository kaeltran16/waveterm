// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { PI_HARNESS } from "./picommands";
import {
    categoryRows,
    contextTotals,
    everyProjectAsk,
    mcpSwitchBlock,
    NO_STREAM_REASON,
    NO_TOGGLE_NAME_REASON,
    parseSessionSnapshot,
    pushedSessionView,
    putChange,
    SCOPE_LOCKED_REASON,
    SESSION_ANSWER_MS,
    sessionSection,
    sessionView,
    settleChanges,
    shownSnapshot,
    skillSwitchBlock,
    toggleAnswer,
    type AgentChanges,
    type HeldSnapshot,
    type RowChange,
    type SessionMcpServer,
    type SessionSkill,
    type SessionSnapshot,
    type ToggleAnswer,
    type ToggleAsk,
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

    it.each([
        ["/mcp", "mcp"],
        ["/skills", "skills"],
        ["/context", null],
        ["/usage", null],
        ["/cost", null],
        ["/status", null],
        ["/mcp reconnect docs", null],
    ])("maps %j to %s under pi, which reports only its MCP servers and skills", (text, section) => {
        expect(sessionSection(text, PI_HARNESS)).toBe(section);
    });
});

describe("pushedSessionView", () => {
    const at = 1_000_000;

    it("is ready with any published snapshot, however old", () => {
        expect(pushedSessionView(at, at - 60_000, at)).toBe("ready");
    });

    it("waits for a first snapshot until the answer time runs out, then is unanswered", () => {
        expect(pushedSessionView(at, 0, at + SESSION_ANSWER_MS - 1)).toBe("waiting");
        expect(pushedSessionView(at, 0, at + SESSION_ANSWER_MS)).toBe("unanswered");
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

describe("toggleAnswer", () => {
    const at = 1_000_000;
    const snap = (extra: object) =>
        parseSessionSnapshot(
            JSON.stringify({ usage: { startedAt: 1, context: { window: 1 } }, skills: [], mcp: [], ...extra })
        )!;
    const skills = (state: string) => snap({ skills: [{ name: "skim", description: "", source: "user", state }] });
    const servers = (reason: string | undefined, refused?: Record<string, { reason: string; at: number }>) =>
        snap({
            mcp: [
                { name: "claude_ai_Docs", toggleName: "claude.ai Docs", connected: reason == null, reason, tools: [] },
            ],
            mcpRefused: refused,
        });
    const skillOn: ToggleAsk = { section: "skills", name: "skim", on: true, at };
    const mcpOff: ToggleAsk = { section: "mcp", name: "claude.ai Docs", on: false, at };

    it.each<[string, ToggleAsk, SessionSnapshot | null, number, number, ToggleAnswer]>([
        ["no snapshot yet", skillOn, null, 0, at + 10, { kind: "pending" }],
        [
            "a snapshot from before the toggle, though it shows the asked state",
            skillOn,
            skills("on"),
            at - 1,
            at + 10,
            { kind: "pending" },
        ],
        ["a newer snapshot still at the old state", skillOn, skills("off"), at + 5, at + 10, { kind: "pending" }],
        ["a newer snapshot at the asked state", skillOn, skills("on"), at, at + 10, { kind: "settled" }],
        ["user-invocable-only is not on", skillOn, skills("user-invocable-only"), at + 5, at + 10, { kind: "pending" }],
        ["a newer snapshot without the row", skillOn, snap({}), at + 5, at + 10, { kind: "pending" }],
        ["the answer time run out", skillOn, skills("off"), at + 5, at + SESSION_ANSWER_MS, { kind: "timedout" }],
        [
            "a server matched by its toggle name, now disabled",
            mcpOff,
            servers("disabled"),
            at + 5,
            at + 10,
            { kind: "settled" },
        ],
        ["a server still on", mcpOff, servers(undefined), at + 5, at + 10, { kind: "pending" }],
        ["a server off for another reason reads on", mcpOff, servers("failed"), at + 5, at + 10, { kind: "pending" }],
        [
            "a newer snapshot refusing it",
            mcpOff,
            servers(undefined, { "claude.ai Docs": { reason: "busy", at: at + 2 } }),
            at + 5,
            at + 10,
            { kind: "refused", reason: "busy" },
        ],
        [
            "a refusal from before the toggle",
            mcpOff,
            servers(undefined, { "claude.ai Docs": { reason: "busy", at: at - 2 } }),
            at - 1,
            at + 10,
            { kind: "pending" },
        ],
        [
            "a newer snapshot still carrying the refusal of the previous toggle",
            mcpOff,
            servers(undefined, { "claude.ai Docs": { reason: "busy", at: at - 2 } }),
            at + 5,
            at + 10,
            { kind: "pending" },
        ],
        [
            "a refusal of another server",
            mcpOff,
            servers(undefined, { other: { reason: "busy", at: at + 2 } }),
            at + 5,
            at + 10,
            { kind: "pending" },
        ],
    ])("is the right answer given %s", (_, ask, snapshot, ts, now, answer) => {
        expect(toggleAnswer(ask, ts, snapshot, now)).toEqual(answer);
    });
});

describe("switch blocks", () => {
    const skill = (scope?: string) =>
        ({ name: "s", description: "", source: "user", state: "on", scope }) as SessionSkill;
    const server = (toggleName?: string) => ({ name: "x", connected: true, toggleName, tools: [] }) as SessionMcpServer;

    it.each([
        [false, undefined, NO_STREAM_REASON],
        [false, "policy", NO_STREAM_REASON],
        [true, "policy", SCOPE_LOCKED_REASON.policy],
        [true, "flag", SCOPE_LOCKED_REASON.flag],
        [null, "flag", SCOPE_LOCKED_REASON.flag],
        [true, "local", null],
        [true, "user", null],
        [true, undefined, null],
        [null, undefined, null],
    ])("a skill with the request taken %j and scope %j is blocked by %j", (taken, scope, reason) => {
        expect(skillSwitchBlock(taken as boolean | null, skill(scope))).toBe(reason);
    });

    it.each([
        [false, "x", NO_STREAM_REASON],
        [true, "x", null],
        [null, "x", null],
        [true, undefined, NO_TOGGLE_NAME_REASON],
        [false, undefined, NO_STREAM_REASON],
    ])("a server with the request taken %j and toggle name %j is blocked by %j", (taken, toggleName, reason) => {
        expect(mcpSwitchBlock(taken as boolean | null, server(toggleName))).toBe(reason);
    });
});

describe("everyProjectAsk", () => {
    it.each([
        ["on", undefined, false],
        ["on", "user", false],
        ["off", "local", false],
        ["user-invocable-only", "user", false],
        ["off", "user", true],
    ])("a %s skill set by %j asks on=%j", (state, scope, on) => {
        expect(everyProjectAsk({ name: "s", description: "", source: "user", state, scope } as SessionSkill).on).toBe(
            on
        );
    });
});

describe("settleChanges", () => {
    const at = 1_000_000;
    const snapshot = parseSessionSnapshot(
        JSON.stringify({
            usage: { startedAt: 1, context: { window: 1 } },
            skills: [{ name: "on-now", description: "", source: "user", state: "on" }],
            mcp: [{ name: "x", toggleName: "x", connected: true, tools: [] }],
            mcpRefused: { x: { reason: "busy", at } },
        })
    )!;
    const pending = (section: "skills" | "mcp", name: string, on: boolean, t = at): RowChange => ({
        phase: "pending",
        ask: { section, name, on, at: t },
    });

    it("drops a settled change, keeps a refusal's reason and a timeout, and leaves the rest", () => {
        const failed: RowChange = { phase: "failed", text: "no such dir" };
        const changes = {
            settled: pending("skills", "on-now", true),
            refused: pending("mcp", "x", false),
            late: pending("skills", "never", true, at - SESSION_ANSWER_MS),
            waiting: pending("skills", "never", true),
            failed,
        };
        expect(settleChanges(changes, at + 5, snapshot, at + 10)).toEqual({
            refused: { phase: "failed", text: "busy" },
            late: { phase: "timedout" },
            waiting: changes.waiting,
            failed,
        });
    });

    it("returns the same object when no change is answered", () => {
        const changes = { waiting: pending("skills", "never", true) };
        expect(settleChanges(changes, at + 5, snapshot, at + 10)).toBe(changes);
    });
});

describe("putChange", () => {
    const failed: RowChange = { phase: "failed", text: "no such dir" };
    const waiting: RowChange = { phase: "pending", ask: { section: "mcp", name: "docs", on: false, at: 1 } };

    it("lands a toggle's result in the changes of the agent it was sent for", () => {
        const held: AgentChanges = { blockId: "a", rows: { "mcp:docs": waiting } };
        expect(putChange(held, "a", "mcp:docs", failed)).toEqual({ blockId: "a", rows: { "mcp:docs": failed } });
    });

    it("drops a late result for another agent, leaving the shown agent's same-named row alone", () => {
        const held: AgentChanges = { blockId: "b", rows: { "mcp:docs": waiting } };
        expect(putChange(held, "a", "mcp:docs", failed)).toBe(held);
    });
});

describe("shownSnapshot", () => {
    const snapshot = parseSessionSnapshot(JSON.stringify({ model: "m", skills: [], mcp: [] }))!;
    const held: HeldSnapshot = { blockId: "a", ts: 5, snapshot };

    it("draws the snapshot read for the shown agent", () => {
        expect(shownSnapshot(held, "a")).toBe(held);
    });

    it.each([
        ["another agent", "b"],
        ["no agent", undefined],
    ])("reads a snapshot read for %s as none yet", (_, blockId) => {
        expect(shownSnapshot(held, blockId)).toEqual({ ts: 0, snapshot: null });
    });
});
