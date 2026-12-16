import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registerWavetermSessionTab } from "./waveterm-sessiontab";

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn: spawnMock }));

type Handler = (event: any, ctx: any) => unknown;

// one `wsh claudesession set`: what it was handed, and its exit
function fakePublish() {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stderr: new PassThrough() });
    const text = () => String(child.stdin.read());
    return { child, text, close: () => child.emit("close", 0) };
}

const flush = () => new Promise((r) => setImmediate(r));

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    spawnMock.mockReset();
    process.env.WAVETERM_BLOCKID = "block-1";
    // no user config: an empty agent dir
    process.env.PI_CODING_AGENT_DIR = mkdtempSync(join(tmpdir(), "arc-sessiontab-"));
});
afterEach(() => {
    vi.useRealTimers();
    delete process.env.WAVETERM_BLOCKID;
    rmSync(process.env.PI_CODING_AGENT_DIR!, { recursive: true, force: true });
    delete process.env.PI_CODING_AGENT_DIR;
});

// an older snapshot landing after a newer one would stay on the tab, since nothing republishes an unchanged one
it("publishes a newer snapshot only after the one before it landed", async () => {
    const first = fakePublish();
    const second = fakePublish();
    spawnMock.mockReturnValueOnce(first.child).mockReturnValueOnce(second.child);
    const handlers = new Map<string, Handler>();
    registerWavetermSessionTab({ on: (event: string, fn: Handler) => handlers.set(event, fn) }, "wsh");
    const ctx = { cwd: "" };

    handlers.get("session_start")?.({}, ctx);
    await flush();
    expect(first.text()).not.toContain("review");
    handlers.get("before_agent_start")?.({ systemPromptOptions: { skills: [{ name: "review" }] } }, ctx);
    await flush();
    expect(spawnMock).toHaveBeenCalledTimes(1);

    first.close();
    await flush();
    expect(spawnMock).toHaveBeenCalledTimes(2);
    expect(second.text()).toContain("review");
});
