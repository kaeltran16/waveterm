// the pi side of the cache band: pi's session entries and a turn's messages read through the arc mod's
// cache core, which claude/arc-mod/hooks/cache-core.test.ts covers
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerCacheMiss } from "./waveterm-cache";

const FLASH = { provider: "opencode-go", model: "deepseek-v4.1-flash" };
const PRO = { provider: "opencode-go", model: "deepseek-v4.1-pro" };
const CLAUDE = { provider: "anthropic", model: "claude-opus-5-5" };

const at = (minute: number) => Date.UTC(2026, 11, 9, 9, minute);

const user = (minute = 0) => ({ role: "user", content: "go on", timestamp: at(minute) });

// one request: `input` uncached tokens, `cacheRead` read from the cache the previous request warmed
function reply(minute: number, input: number, cacheRead: number, via = FLASH) {
    return {
        role: "assistant",
        ...via,
        timestamp: at(minute),
        usage: { input, output: 200, cacheRead, cacheWrite: 0, totalTokens: input + cacheRead + 200 },
    };
}

const entry = (message: any) => ({ type: "message", timestamp: new Date(message.timestamp).toISOString(), message });

function fakePi() {
    const handlers = new Map<string, (event: any, ctx: any) => any>();
    const pi = {
        on: (name: string, fn: (event: any, ctx: any) => any) => handlers.set(name, fn),
        exec: vi.fn(async () => ({ stdout: "", stderr: "", code: 0, killed: false })),
    };
    return { pi, handlers };
}

function fakeCtx(branch: any[]) {
    return { sessionManager: { getBranch: () => branch }, ui: { setWidget: vi.fn(), notify: vi.fn() } };
}

// ends a turn of `turn` messages after `history`; `appended` is whether pi had written the turn to the session
async function endTurn(history: any[], turn: any[], appended = true) {
    const { pi, handlers } = fakePi();
    registerCacheMiss(pi, "wsh");
    const ctx = fakeCtx([...history, ...(appended ? turn.map(entry) : [])]);
    await handlers.get("agent_end")!({ type: "agent_end", messages: turn }, ctx);
    const shown = ctx.ui.setWidget.mock.calls.filter(([, content]) => content !== undefined);
    return { pi, shown };
}

const warmed = [entry(user(0)), entry(reply(0, 1_000, 99_000))];

beforeEach(() => {
    process.env.WAVETERM_BLOCKID = "block";
    process.env.WAVETERM_JWT = "jwt";
});
afterEach(() => {
    delete process.env.WAVETERM_BLOCKID;
    delete process.env.WAVETERM_JWT;
    delete process.env.PI_CACHE_RETENTION;
});

describe("registerCacheMiss", () => {
    it.each([
        {
            name: "a request that overlaps the last one but reads less of it from cache",
            history: warmed,
            turn: [user(1), reply(1, 60_000, 40_000)],
            want: "Cache miss: 60k re-billed",
        },
        { name: "a full cache hit", history: warmed, turn: [user(1), reply(1, 1_000, 100_000)], want: null },
        { name: "a first request", history: [], turn: [user(0), reply(0, 100_000, 0)], want: null },
        {
            name: "a miss under the noise floor",
            history: warmed,
            turn: [user(1), reply(1, 1_000, 99_000)],
            want: null,
        },
        // a request counted twice is its own previous request, so the switch would go unnamed
        {
            name: "a model switch, once pi has appended the turn",
            history: warmed,
            turn: [user(1), reply(1, 100_000, 0, PRO)],
            want: "Cache miss: 100k re-billed, model switch",
        },
        {
            name: "a model switch, before pi has appended the turn",
            history: warmed,
            turn: [user(1), reply(1, 100_000, 0, PRO)],
            appended: false,
            want: "Cache miss: 100k re-billed, model switch",
        },
        {
            name: "an idle gap on a provider whose cache window is unknown",
            history: warmed,
            turn: [user(12), reply(12, 100_000, 0)],
            want: "Cache miss: 100k re-billed",
        },
        {
            name: "an idle gap past Anthropic's five minutes",
            history: [entry(user(0)), entry(reply(0, 1_000, 99_000, CLAUDE))],
            turn: [user(12), reply(12, 100_000, 0, CLAUDE)],
            want: "Cache miss: 100k re-billed, 12m idle",
        },
        {
            name: "an idle gap inside Anthropic's long retention",
            history: [entry(user(0)), entry(reply(0, 1_000, 99_000, CLAUDE))],
            turn: [user(12), reply(12, 100_000, 0, CLAUDE)],
            env: { PI_CACHE_RETENTION: "long" },
            want: "Cache miss: 100k re-billed",
        },
        {
            name: "a compaction since the last request",
            history: [...warmed, { type: "compaction", timestamp: new Date(at(1)).toISOString() }],
            turn: [user(2), reply(2, 50_000, 0)],
            want: null,
        },
        {
            name: "a cache warm-up since the last request",
            history: [
                entry(user(0)),
                entry(reply(0, 100_000, 0, CLAUDE)),
                {
                    type: "usage",
                    kind: "cache_warm",
                    timestamp: new Date(at(4)).toISOString(),
                    ...CLAUDE,
                    usage: { input: 0, output: 0, cacheRead: 100_000, cacheWrite: 0 },
                },
            ],
            turn: [user(8), reply(8, 100_000, 0, CLAUDE)],
            want: "Cache miss: 100k re-billed",
        },
    ])("$name", async ({ history, turn, appended, env, want }) => {
        Object.assign(process.env, env);
        const { pi, shown } = await endTurn(history, turn, appended);
        if (want === null) {
            expect(shown).toEqual([]);
            expect(pi.exec).not.toHaveBeenCalled();
            return;
        }
        expect(shown).toEqual([["arc-cache-miss", [want]]]);
        expect(pi.exec).toHaveBeenCalledWith("wsh", ["notify", want, "--level", "warn", "--transient"], {
            timeout: expect.any(Number),
        });
    });

    it("notifies once for a turn whose first request missed, and clears it when the next turn starts", async () => {
        const { pi, handlers } = fakePi();
        registerCacheMiss(pi, "wsh");
        const first = [
            user(1),
            reply(1, 60_000, 40_000),
            { role: "toolResult", timestamp: at(2) },
            reply(2, 1_000, 100_000),
        ];
        const branch = [...warmed, ...first.map(entry)];
        const ctx = fakeCtx(branch);
        await handlers.get("agent_start")!({ type: "agent_start" }, ctx);
        await handlers.get("agent_end")!({ type: "agent_end", messages: first }, ctx);
        expect(pi.exec).toHaveBeenCalledTimes(1);

        const second = [user(3), reply(3, 1_000, 101_000)];
        branch.push(...second.map(entry));
        await handlers.get("agent_start")!({ type: "agent_start" }, ctx);
        await handlers.get("agent_end")!({ type: "agent_end", messages: second }, ctx);
        expect(pi.exec).toHaveBeenCalledTimes(1);
        expect(ctx.ui.setWidget.mock.calls).toEqual([
            ["arc-cache-miss", undefined],
            ["arc-cache-miss", ["Cache miss: 60k re-billed"]],
            ["arc-cache-miss", undefined],
        ]);
    });

    it("shows the notice outside an Arc block without sending it to the cockpit", async () => {
        delete process.env.WAVETERM_JWT;
        const { pi, shown } = await endTurn(warmed, [user(1), reply(1, 60_000, 40_000)]);
        expect(shown).toEqual([["arc-cache-miss", ["Cache miss: 60k re-billed"]]]);
        expect(pi.exec).not.toHaveBeenCalled();
    });

    it("warns in pi when the cockpit could not be told", async () => {
        const { pi, handlers } = fakePi();
        pi.exec.mockResolvedValue({ stdout: "", stderr: "no route", code: 1, killed: false });
        registerCacheMiss(pi, "wsh");
        const turn = [user(1), reply(1, 60_000, 40_000)];
        const ctx = fakeCtx([...warmed, ...turn.map(entry)]);
        await handlers.get("agent_end")!({ type: "agent_end", messages: turn }, ctx);
        expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("no route"), "warning");
    });
});
