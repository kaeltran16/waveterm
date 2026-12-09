import { afterEach, beforeEach, describe, expect, it } from "vitest";
import wavetermGuard from "./waveterm-guard";

type ToolCall = (event: unknown) => { block: boolean; reason: string } | undefined;

// the extension's tool_call handler, registered on a stand-in for pi's api
function toolCallHandler(): ToolCall {
    let handler: ToolCall | undefined;
    wavetermGuard({
        on: (event: string, fn: ToolCall) => {
            if (event === "tool_call") handler = fn;
        },
    });
    if (!handler) throw new Error("waveterm-guard registered no tool_call handler");
    return handler;
}

const bash = (command: string) => ({ toolName: "bash", input: { command } });

beforeEach(() => {
    process.env.WAVETERM_BLOCKID = "block:test";
});
afterEach(() => {
    delete process.env.WAVETERM_BLOCKID;
});

describe("waveterm-guard: stopping Arc by image name", () => {
    it.each([
        "taskkill /im wavesrv-guard-probe.exe",
        "taskkill /F /IM wave-tauri.exe",
        "Stop-Process -Name wavesrv.x64 -Force",
        "pkill -f wavesrv",
    ])("blocks %s", (command) => {
        expect(toolCallHandler()(bash(command))).toEqual({
            block: true,
            reason: expect.stringMatching(/^Refused by Arc: this stops Arc by image name/),
        });
    });

    it.each([
        "taskkill /PID 4242 /F",
        "Stop-Process -Id 4242",
        "taskkill /IM node.exe /F",
        'git commit -m "taskkill /im wavesrv.x64.exe kills Arc"',
    ])("lets %s through", (command) => {
        expect(toolCallHandler()(bash(command))).toBeUndefined();
    });

    it("leaves tools other than bash alone", () => {
        const write = { toolName: "write", input: { command: "taskkill /im wavesrv.x64.exe" } };
        expect(toolCallHandler()(write)).toBeUndefined();
    });

    it("refuses nothing outside an Arc block, as the Claude mod does", () => {
        delete process.env.WAVETERM_BLOCKID;
        expect(toolCallHandler()(bash("taskkill /im wavesrv-guard-probe.exe"))).toBeUndefined();
    });
});
