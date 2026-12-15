// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./ws", () => ({ addWSReconnectHandler: vi.fn(), initGlobalWS: vi.fn(), globalWS: undefined }));
vi.mock("@/app/store/wps", () => ({ setWpsRpcClient: vi.fn(), wpsReconnectHandler: vi.fn() }));
vi.mock("@/util/endpoints", () => ({ getWSServerEndpoint: () => "" }));

import { WshClient } from "./wshclient";
import { sendRpcCommand, setDefaultRouter } from "./wshrpcutil-base";

class FakeRouter {
    sent: RpcMessage[] = [];
    recvRpcMessage(msg: RpcMessage): void {
        this.sent.push(msg);
    }
}

let router: FakeRouter;

beforeEach(() => {
    router = new FakeRouter();
    setDefaultRouter(router as any);
});

describe("sendRpcCommand", () => {
    it("forwards the message to the default router", () => {
        const openRpcs = new Map<string, ClientRpcEntry>();
        sendRpcCommand(openRpcs, { command: "x", reqid: "r1" });
        expect(router.sent).toEqual([{ command: "x", reqid: "r1" }]);
    });

    it("returns null when the message has no reqid (fire-and-forget)", () => {
        const openRpcs = new Map<string, ClientRpcEntry>();
        const gen = sendRpcCommand(openRpcs, { command: "x" });
        expect(gen).toBeNull();
    });
});

describe("rpcResponseGenerator (via sendRpcCommand)", () => {
    it("registers an open rpc, yields response data, then terminates on a non-cont message", async () => {
        const openRpcs = new Map<string, ClientRpcEntry>();
        const gen = sendRpcCommand(openRpcs, { command: "x", reqid: "r1" });
        expect(openRpcs.has("r1")).toBe(true);
        openRpcs.get("r1")!.msgFn({ resid: "r1", data: "hello" });
        const first = await gen.next(false);
        expect(first.value).toBe("hello");
        const done = await gen.next(false);
        expect(done.done).toBe(true);
        expect(openRpcs.has("r1")).toBe(false);
    });

    it("throws when a response carries an error", async () => {
        const openRpcs = new Map<string, ClientRpcEntry>();
        const gen = sendRpcCommand(openRpcs, { command: "x", reqid: "r2" });
        openRpcs.get("r2")!.msgFn({ resid: "r2", error: "boom" });
        await expect(gen.next(false)).rejects.toThrow("boom");
        expect(openRpcs.has("r2")).toBe(false);
    });

    it("cancels and stops when the consumer signals termination", async () => {
        const openRpcs = new Map<string, ClientRpcEntry>();
        const gen = sendRpcCommand(openRpcs, { command: "x", reqid: "r3" });
        router.sent = [];
        openRpcs.get("r3")!.msgFn({ resid: "r3", data: "d1", cont: true });
        await gen.next(false);
        openRpcs.get("r3")!.msgFn({ resid: "r3", data: "d2", cont: true });
        const res = await gen.next(true);
        expect(res.done).toBe(true);
        expect(router.sent.some((m) => m.reqid === "r3" && m.cancel === true)).toBe(true);
        expect(openRpcs.has("r3")).toBe(false);
    });

    it("does not send a cancel when the stream completes naturally (no return() on normal end)", async () => {
        const openRpcs = new Map<string, ClientRpcEntry>();
        const gen = sendRpcCommand(openRpcs, { command: "x", reqid: "r6" });
        router.sent = [];
        openRpcs.get("r6")!.msgFn({ resid: "r6", data: "d1", cont: false }); // final chunk
        await gen.next(false); // yields d1
        const done = await gen.next(false); // sees !cont -> returns (natural completion)
        expect(done.done).toBe(true);
        expect(router.sent.some((m) => m.cancel === true)).toBe(false);
    });

    it("keeps yielding a stream until a chunk without cont ends it", async () => {
        const openRpcs = new Map<string, ClientRpcEntry>();
        const gen = sendRpcCommand(openRpcs, { command: "x", reqid: "r7" });
        const msgFn = openRpcs.get("r7")!.msgFn;
        msgFn({ resid: "r7", data: "d1", cont: true });
        msgFn({ resid: "r7", data: "d2", cont: true });
        msgFn({ resid: "r7", data: "d3" });
        expect(await gen.next(false)).toStrictEqual({ value: "d1", done: false });
        expect(await gen.next(false)).toStrictEqual({ value: "d2", done: false });
        expect(await gen.next(false)).toStrictEqual({ value: "d3", done: false });
        expect(await gen.next(false)).toStrictEqual({ value: undefined, done: true });
    });

    it("wakes for a chunk that arrives while the stream is parked", async () => {
        const openRpcs = new Map<string, ClientRpcEntry>();
        const gen = sendRpcCommand(openRpcs, { command: "x", reqid: "r8" });
        const msgFn = openRpcs.get("r8")!.msgFn;
        msgFn({ resid: "r8", data: "d1", cont: true });
        await gen.next(false);
        const parked = gen.next(false); // queue empty: waits for the next chunk
        msgFn({ resid: "r8", data: "d2", cont: true });
        const stillParked = new Promise((r) => setTimeout(() => r("still parked"), 50));
        expect(await Promise.race([parked, stillParked])).toStrictEqual({ value: "d2", done: false });
    });

    it("ends without yielding on a final message that carries no data", async () => {
        const openRpcs = new Map<string, ClientRpcEntry>();
        const gen = sendRpcCommand(openRpcs, { command: "x", reqid: "r9" });
        openRpcs.get("r9")!.msgFn({ resid: "r9" });
        expect(await gen.next(false)).toStrictEqual({ value: undefined, done: true });
    });

    describe("timeout path", () => {
        beforeEach(() => vi.useFakeTimers());
        afterEach(() => vi.useRealTimers());

        it("injects a timeout error when no response arrives", async () => {
            const openRpcs = new Map<string, ClientRpcEntry>();
            const gen = sendRpcCommand(openRpcs, { command: "x", reqid: "r4", timeout: 1000 });
            vi.advanceTimersByTime(1000);
            await expect(gen.next(false)).rejects.toThrow(/EC-TIME/);
        });

        it("sets no timeout when the bound is zero", async () => {
            const openRpcs = new Map<string, ClientRpcEntry>();
            const gen = sendRpcCommand(openRpcs, { command: "x", reqid: "r10" }, 0);
            vi.advanceTimersByTime(1000);
            openRpcs.get("r10")!.msgFn({ resid: "r10", data: "late" });
            expect(await gen.next(false)).toStrictEqual({ value: "late", done: false });
        });

        it("clears its timeout once the response lands", async () => {
            const openRpcs = new Map<string, ClientRpcEntry>();
            const gen = sendRpcCommand(openRpcs, { command: "x", reqid: "r11", timeout: 1000 });
            openRpcs.get("r11")!.msgFn({ resid: "r11", data: "v" });
            await gen.next(false);
            expect(await gen.next(false)).toStrictEqual({ value: undefined, done: true });
            expect(vi.getTimerCount()).toBe(0);
        });
    });
});

describe("WshClient open rpcs", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    const cases: [string, Partial<RpcMessage>, { value?: any; error?: string }][] = [
        ["data", { data: "v" }, { value: "v" }],
        ["an error", { error: "boom" }, { error: "boom" }],
        ["an empty final response", {}, { value: undefined }],
    ];
    it.each(cases)("holds no entry or timer after a one-shot call answered with %s", async (_what, answer, want) => {
        const client = new WshClient("tab:me");
        const call = client.wshRpcCall("x", {}, undefined);
        const settled =
            want.error != null ? expect(call).rejects.toThrow(want.error) : expect(call).resolves.toBe(want.value);
        client.recvRpcMessage({ resid: router.sent[0].reqid, ...answer });
        await settled;
        expect(client.openRpcs.size).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });

    // a lost response (a dropped link, a stale queued command) must not leave the call pending forever:
    // pollers gate on an in-flight flag and would never poll again
    it("rejects an unanswered call at the client-side safety bound, without a timeout on the wire", async () => {
        const client = new WshClient("tab:me");
        const call = client.wshRpcCall("x", {}, undefined);
        const settled = expect(call).rejects.toThrow(/EC-TIME/);
        await vi.advanceTimersByTimeAsync(60000);
        await settled;
        expect(router.sent[0].timeout).toBeUndefined();
        expect(client.openRpcs.size).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("ends a parked stream's consumer on return() and drops a chunk that arrives late", async () => {
        const client = new WshClient("tab:me");
        const gen = client.wshRpcStream("x", {}, { timeout: 60000 });
        const reqid = router.sent[0].reqid;
        const got: string[] = [];
        let finished = false;
        const loop = (async () => {
            for await (const chunk of gen) {
                got.push(chunk);
            }
            finished = true;
        })();
        client.recvRpcMessage({ resid: reqid, data: "d1", cont: true });
        await vi.advanceTimersByTimeAsync(0);
        expect(got).toEqual(["d1"]); // the loop is now parked on the next chunk

        const returned = gen.return(undefined);
        client.recvRpcMessage({ resid: reqid, data: "same tick", cont: true });
        await vi.advanceTimersByTimeAsync(0);
        expect(finished).toBe(true);
        await Promise.all([loop, returned]);
        await gen.return(undefined);
        client.recvRpcMessage({ resid: reqid, data: "late", cont: true });
        await vi.advanceTimersByTimeAsync(0);

        expect(got).toEqual(["d1"]);
        expect(router.sent.slice(1)).toEqual([{ reqid, cancel: true }]);
        expect(client.openRpcs.size).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("holds no entry or timer for a stream returned before it was read", async () => {
        const client = new WshClient("tab:me");
        const gen = client.wshRpcStream("x", {}, { timeout: 60000 });
        await gen.return(undefined);
        expect(client.openRpcs.size).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
});
