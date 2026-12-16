import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attach, waitBooted, waitFor } from "./attach.mjs";

// an ev that answers from a script of results, one per call; an Error entry throws like a destroyed context
const scripted = (answers) => {
    let calls = 0;
    const ev = async () => {
        const a = answers[Math.min(calls++, answers.length - 1)];
        if (a instanceof Error) throw a;
        return a;
    };
    return { ev, calls: () => calls };
};

// a page whose nav is rendered from the start and whose rpc client is set after `clientAfter` ms; the ev answers the
// way the page would to the boot expression: truthy only when both parts hold
const fakePage = (clientAfter) => {
    const start = Date.now();
    const ev = async (expr) => {
        const nav = expr.includes("nav button");
        const client = expr.includes("TabRpcClient") ? Date.now() - start >= clientAfter : true;
        return nav && client;
    };
    return ev;
};

describe("waitBooted", () => {
    it("stays pending while the nav is rendered but the rpc client is unset, then resolves true", async () => {
        const ev = fakePage(60);
        let settled = false;
        const p = waitBooted(ev, 2000).then((v) => ((settled = true), v));
        await new Promise((r) => setTimeout(r, 30));
        expect(settled).toBe(false);
        expect(await p).toBe(true);
    });

    it("is false past ms when the rpc client never appears", async () => {
        expect(await waitBooted(fakePage(Infinity), 40)).toBe(false);
    });
});

describe("waitFor", () => {
    it("keeps polling through a reload's destroyed context until the expression holds", async () => {
        const s = scripted([new Error("Execution context was destroyed"), false, true]);
        expect(await waitFor(s.ev, "x", 1000, 1)).toBe(true);
        expect(s.calls()).toBe(3);
    });

    it("is false once the time runs out on an expression that never holds", async () => {
        const s = scripted([false]);
        expect(await waitFor(s.ev, "x", 20, 5)).toBe(false);
        expect(s.calls()).toBeGreaterThan(1);
    });

    it("answers at once when the expression already holds", async () => {
        const s = scripted([true]);
        expect(await waitFor(s.ev, "x", 0)).toBe(true);
        expect(s.calls()).toBe(1);
    });
});

// an app on the CDP port: a booted page whose rpc client hands each call to wshRpcCall, behind a socket drop() cuts
function stubApp(wshRpcCall) {
    let drop;
    vi.stubGlobal("fetch", async () => ({
        json: async () => [{ type: "page", url: "http://localhost:5174/", webSocketDebuggerUrl: "ws://app" }],
    }));
    vi.stubGlobal(
        "WebSocket",
        class extends EventTarget {
            constructor() {
                super();
                drop = () => this.dispatchEvent(new Event("close"));
                queueMicrotask(() => this.dispatchEvent(new Event("open")));
            }
            async send(frame) {
                // a real reply never lands inside send(), before the caller has registered the command
                await null;
                const { id, method, params } = JSON.parse(frame);
                const reply = (body) =>
                    this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify({ id, ...body }) }));
                if (method !== "Runtime.evaluate") return reply({ result: {} });
                const run = new Function("window", "document", `return (${params.expression})`);
                try {
                    const value = await run({ TabRpcClient: { wshRpcCall } }, { querySelector: () => ({}) });
                    reply({ result: { result: { value } } });
                } catch (e) {
                    reply({ result: { exceptionDetails: { exception: { description: String(e) } } } });
                }
            }
            close() {}
        }
    );
    return { drop: () => drop() };
}

const hang = () => new Promise(() => {});

// what a call settled to, null while it is pending
function watch(call) {
    const seen = { error: null };
    call.catch((e) => (seen.error = e.message));
    return seen;
}

describe("h.rpc", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it.each([
        ["createrun with no options waits as long as the app does", "createrun", undefined, { timeout: 180_000 }],
        ["createrun keeps its other options", "createrun", { route: "r" }, { route: "r", timeout: 180_000 }],
        ["createrun keeps a caller's own timeout", "createrun", { timeout: 60_000 }, { timeout: 60_000 }],
        ["another command's timeout stays the server's", "createchannel", undefined, {}],
    ])("%s", async (_name, command, opts, sent) => {
        const calls = [];
        stubApp(async (...args) => (calls.push(args), "made"));
        const h = await attach();
        expect(await h.rpc(command, { goal: "g" }, opts)).toBe("made");
        expect(calls).toEqual([[command, { goal: "g" }, sent]]);
    });

    it.each([
        ["createrun", undefined, 180_000],
        ["createrun", { timeout: 60_000 }, 60_000],
        ["searchsessions", { timeout: 30_000 }, 30_000],
    ])("%s with %o fails with the rpc's own error at %i ms", async (command, opts, at) => {
        stubApp(
            (_command, _data, { timeout }) =>
                new Promise((_res, rej) => setTimeout(() => rej(new Error("EC-TIME")), timeout))
        );
        const seen = watch((await attach()).rpc(command, null, opts));
        await vi.advanceTimersByTimeAsync(at - 1);
        expect(seen.error).toBe(null);
        await vi.advanceTimersByTimeAsync(1);
        expect(seen.error).toBe("Error: EC-TIME");
    });

    it.each([
        ["an rpc with no timeout", (h) => h.rpc("createchannel", null)],
        ["an rpc with a timeout under 30 s", (h) => h.rpc("createchannel", null, { timeout: 29_000 })],
        ["an evaluate that is no h.rpc", (h) => h.ev("window.TabRpcClient.wshRpcCall()")],
    ])("gives up on a page that never answers %s at 30 s", async (_name, call) => {
        stubApp(hang);
        const seen = watch(call(await attach()));
        await vi.advanceTimersByTimeAsync(29_999);
        expect(seen.error).toBe(null);
        await vi.advanceTimersByTimeAsync(1);
        expect(seen.error).toContain("timed out after 30000ms");
    });

    it("gives up on a page that never answers a createrun, past the rpc's own timeout", async () => {
        stubApp(hang);
        const seen = watch((await attach()).rpc("createrun", null));
        await vi.advanceTimersByTimeAsync(180_000);
        expect(seen.error).toBe(null);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(seen.error).toContain("timed out after");
    });

    it("rejects a pending createrun as soon as the socket drops", async () => {
        const app = stubApp(hang);
        const call = (await attach()).rpc("createrun", null);
        app.drop();
        await expect(call).rejects.toThrow("CDP socket closed");
    });
});
