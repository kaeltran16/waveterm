import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registerWavetermControl } from "./waveterm-control";

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn: spawnMock }));

type Handler = (event: any, ctx: any) => unknown;

// `wsh agentctl` as the extension sees it: the cockpit's lines arrive on its stdout
function fakeStream() {
    const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: vi.fn(),
    });
    const send = async (msg: object) => {
        child.stdout.write(JSON.stringify(msg) + "\n");
        await new Promise((r) => setImmediate(r));
    };
    return { child, send };
}

// one pi session: what the extension registered and what it handed pi
function fakePi(state: { idle: boolean; streaming: boolean }) {
    const handlers = new Map<string, Handler>();
    const sent: { text: string; deliverAs: string }[] = [];
    const pi = {
        on: (event: string, fn: Handler) => handlers.set(event, fn),
        exec: vi.fn(async () => ({ stdout: "" })),
        sendUserMessage: (text: string, opts: { deliverAs: string }) => sent.push({ text, deliverAs: opts.deliverAs }),
    };
    const ctx = {
        isIdle: () => state.idle,
        get signal() {
            return state.streaming ? new AbortController().signal : undefined;
        },
        compact: vi.fn(),
        getContextUsage: () => undefined,
    };
    registerWavetermControl(pi, "wsh");
    const fire = (event: string, payload: object = {}) => handlers.get(event)?.(payload, ctx);
    return { fire, sent };
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    spawnMock.mockReset();
    process.env.WAVETERM_BLOCKID = "block-1";
});
afterEach(() => {
    vi.useRealTimers();
    delete process.env.WAVETERM_BLOCKID;
});

it("hands each streamed prompt to pi once, the second only after the first one's run started", async () => {
    const { child, send } = fakeStream();
    spawnMock.mockReturnValue(child);
    const state = { idle: true, streaming: false };
    const { fire, sent } = fakePi(state);
    fire("session_start");
    expect(spawnMock).toHaveBeenCalledWith("wsh", ["agentctl"], expect.anything());

    await send({ text: "wake one" });
    await send({ text: "wake two", midturn: true });
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual([{ text: "wake one", deliverAs: "followUp" }]);

    Object.assign(state, { idle: false, streaming: true });
    fire("agent_start");
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual([
        { text: "wake one", deliverAs: "followUp" },
        { text: "wake two", deliverAs: "steer" },
    ]);
});

it.each([
    ["reload", ["held"]],
    ["quit", []],
])("a %s hands what is held to the next session's instance: %j", async (reason, want) => {
    const first = fakeStream();
    spawnMock.mockReturnValueOnce(first.child);
    const between = { idle: false, streaming: false };
    const old = fakePi(between);
    old.fire("session_start");
    await first.send({ text: "held" });
    expect(old.sent).toEqual([]);
    await old.fire("session_shutdown", { reason });
    expect(first.child.kill).toHaveBeenCalled();

    spawnMock.mockReturnValueOnce(fakeStream().child);
    const next = fakePi({ idle: true, streaming: false });
    next.fire("session_start");
    expect(next.sent.map((s) => s.text)).toEqual(want);
});
