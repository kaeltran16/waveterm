import { beforeEach, describe, expect, it, vi } from "vitest";

const agentPrompt = vi.fn();
vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: { AgentPromptCommand: (...a: any[]) => agentPrompt(...a) },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));

import { toastsAtom } from "@/app/cockpit/notificationstore";
import { globalStore } from "@/app/store/jotaiStore";
import { canSendComposer, composerKeyDown, submitComposer } from "./agentcomposer";
import type { AgentVM } from "./agentsviewmodel";
import type { Attachment } from "./composerattachments";
import { boxEscape, composerBox } from "./renderedmode";

beforeEach(() => {
    agentPrompt.mockReset();
    agentPrompt.mockResolvedValue(undefined);
});

describe("submitComposer", () => {
    it("sends through the given send only", async () => {
        const send = vi.fn(async () => {});
        const clear = vi.fn();
        await submitComposer("ls", "block:1", clear, send);
        expect(send).toHaveBeenCalledWith("block:1", "ls");
        expect(agentPrompt).not.toHaveBeenCalled();
        expect(clear).toHaveBeenCalledWith("ls");
    });
    it("with no send given, sends the text as a prompt typed into the box", async () => {
        const clear = vi.fn();
        await submitComposer("hello", "block:1", clear);
        expect(agentPrompt).toHaveBeenCalledTimes(1);
        expect(agentPrompt.mock.calls[0][1]).toEqual({ blockid: "block:1", text: "hello", person: true });
        expect(clear).toHaveBeenCalledWith("hello");
    });
    it("clears with the sent text only after the send resolves", async () => {
        let resolve: () => void;
        const send = vi.fn(() => new Promise<void>((r) => (resolve = r)));
        const clear = vi.fn();
        const p = submitComposer("hello", "block:1", clear, send);
        expect(send).toHaveBeenCalledWith("block:1", "hello");
        await Promise.resolve();
        expect(clear).not.toHaveBeenCalled();
        resolve!();
        await p;
        expect(clear).toHaveBeenCalledWith("hello");
    });
    it("hands the text to onLanded only once the send lands", async () => {
        let resolve: () => void;
        const send = vi.fn(() => new Promise<void>((r) => (resolve = r)));
        const onLanded = vi.fn();
        const p = submitComposer("/config", "block:1", () => {}, send, onLanded);
        await Promise.resolve();
        expect(onLanded).not.toHaveBeenCalled();
        resolve!();
        await p;
        expect(onLanded).toHaveBeenCalledWith("/config");
    });
    it("keeps the text and shows the refusal in an error toast when the send fails", async () => {
        const err = vi.spyOn(console, "error").mockImplementation(() => {});
        globalStore.set(toastsAtom, []);
        const clear = vi.fn();
        const onLanded = vi.fn();
        const refusal = "send to block block:1: block block:1 has no live terminal: nothing was sent";
        await submitComposer("hello", "block:1", clear, () => Promise.reject(new Error(refusal)), onLanded);
        expect(clear).not.toHaveBeenCalled();
        expect(onLanded).not.toHaveBeenCalled();
        expect(globalStore.get(toastsAtom)).toMatchObject([{ level: "error", message: refusal }]);
        err.mockRestore();
    });
});

describe("canSendComposer", () => {
    it("is false when block-less (idle composer with no live terminal — T4)", () => {
        expect(canSendComposer("hello", undefined)).toBe(false);
    });
    it("is false when text is empty or whitespace", () => {
        expect(canSendComposer("", "block:1")).toBe(false);
        expect(canSendComposer("   ", "block:1")).toBe(false);
    });
    it("is true with non-empty text and a live block", () => {
        expect(canSendComposer("hi", "block:1")).toBe(true);
    });
    it("is false while an attachment is still uploading, even with text", () => {
        expect(canSendComposer("hi", "block:1", [att("uploading")])).toBe(false);
    });
    it("is false while an attachment has failed, even with text", () => {
        expect(canSendComposer("hi", "block:1", [att("ready", "C:/t/a.png"), att("error")])).toBe(false);
    });
    it("is true with blank text and a ready attachment", () => {
        expect(canSendComposer("  ", "block:1", [att("ready", "C:/t/a.png")])).toBe(true);
    });
    it("is false with blank text and no attachments", () => {
        expect(canSendComposer("", "block:1", [])).toBe(false);
    });
    it("is false with no block, whatever is attached", () => {
        expect(canSendComposer("hi", undefined, [att("ready", "C:/t/a.png")])).toBe(false);
    });
});

describe("composerKeyDown", () => {
    // Shift+Esc is the registry's leave, so mid-turn it must never reach the box's Esc and interrupt
    it.each<[string, boolean, number]>([
        ["Escape", false, 1],
        ["Shift+Escape", true, 0],
    ])("%s in a working agent's box", (_, shiftKey, calls) => {
        const working = { id: "t1", name: "Q", task: "", state: "working", agent: "claude", blockId: "b1" } as AgentVM;
        const interrupt = vi.fn();
        const onEscape = vi.fn(boxEscape(composerBox(working, true), interrupt, () => {}));
        composerKeyDown({ key: "Escape", shiftKey, preventDefault() {} }, () => {}, onEscape);
        expect(onEscape).toHaveBeenCalledTimes(calls);
        expect(interrupt).toHaveBeenCalledTimes(calls);
    });
});

function att(status: Attachment["status"], path?: string): Attachment {
    return { id: crypto.randomUUID(), name: "a.png", kind: "image", status, path };
}
