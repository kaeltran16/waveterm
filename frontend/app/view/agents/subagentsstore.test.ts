// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => ({ GetSubagentsCommand: vi.fn(), GetAgentTranscriptCommand: vi.fn() }));
vi.mock("@/app/store/wshclientapi", () => ({ RpcApi: rpc }));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));
vi.mock("@/app/store/wps", () => ({ waveEventSubscribeSingle: vi.fn() }));

import { globalStore } from "@/app/store/jotaiStore";
import { getProcExitAtom } from "./agentcontrollerstore";
import type { SubagentVM } from "./session-models/sessionviewmodel";
import {
    dropSubagents,
    focusSubagentAtom,
    openSubagent,
    refreshSubagents,
    scheduleSubagents,
    SUBAGENT_POLL_MS,
    subagentsByIdAtom,
} from "./subagentsstore";

const file = (over: Partial<SubagentFileInfo>): SubagentFileInfo => ({
    agentid: "c1",
    transcriptpath: "/t/subagents/agent-c1.jsonl",
    firstprompt: "find the parser",
    startedatms: 1,
    done: false,
    toolcount: 3,
    ...over,
});
// the parent's Agent call for the file above, so a correlated child takes its type
const spawnLines = [
    JSON.stringify({
        type: "assistant",
        message: {
            content: [
                { type: "tool_use", id: "tu1", name: "Agent", input: { subagent_type: "Explore", prompt: "find the parser" } },
            ],
        },
    }),
];

afterEach(() => {
    dropSubagents("a1");
    vi.useRealTimers();
    rpc.GetSubagentsCommand.mockReset();
    rpc.GetAgentTranscriptCommand.mockReset();
});

describe("subagent polling", () => {
    it("re-reads only the listing every poll while a child works, keeping the last refresh's spawns", async () => {
        vi.useFakeTimers();
        rpc.GetSubagentsCommand.mockResolvedValue({ subagents: [file({})] });
        rpc.GetAgentTranscriptCommand.mockResolvedValue({ lines: spawnLines });
        await refreshSubagents("a1", "/t.jsonl");
        expect(rpc.GetSubagentsCommand).toHaveBeenCalledWith({}, { path: "/t.jsonl" }, { timeout: 30_000 });
        expect(rpc.GetAgentTranscriptCommand).toHaveBeenCalledWith(
            {},
            { path: "/t.jsonl", maxlines: 1000, omitimages: true }
        );

        rpc.GetSubagentsCommand.mockResolvedValue({ subagents: [file({ toolcount: 4 })] });
        await vi.advanceTimersByTimeAsync(SUBAGENT_POLL_MS);
        await vi.advanceTimersByTimeAsync(SUBAGENT_POLL_MS);

        expect(rpc.GetSubagentsCommand).toHaveBeenCalledTimes(3);
        expect(rpc.GetAgentTranscriptCommand).toHaveBeenCalledTimes(1);
        const [child] = globalStore.get(subagentsByIdAtom).a1;
        expect([child.type, child.toolCount]).toEqual(["Explore", 4]);
    });

    it("runs no poll when no child works", async () => {
        vi.useFakeTimers();
        rpc.GetSubagentsCommand.mockResolvedValue({ subagents: [file({ done: true })] });
        rpc.GetAgentTranscriptCommand.mockResolvedValue({ lines: [] });
        await refreshSubagents("a1", "/t.jsonl");

        await vi.advanceTimersByTimeAsync(SUBAGENT_POLL_MS * 3);

        expect(rpc.GetSubagentsCommand).toHaveBeenCalledTimes(1);
    });

    it("turns an unfinished child stopped once the parent's process exited, and stops polling", async () => {
        vi.useFakeTimers();
        rpc.GetSubagentsCommand.mockResolvedValue({ subagents: [file({})] });
        rpc.GetAgentTranscriptCommand.mockResolvedValue({ lines: [] });
        await refreshSubagents("a1", "/t.jsonl", "blk1");
        expect(globalStore.get(subagentsByIdAtom).a1[0].state).toBe("working");

        globalStore.set(getProcExitAtom("blk1"), { code: 0, at: 1 });
        await vi.advanceTimersByTimeAsync(SUBAGENT_POLL_MS);
        await vi.advanceTimersByTimeAsync(SUBAGENT_POLL_MS * 3);

        expect(globalStore.get(subagentsByIdAtom).a1[0].state).toBe("stopped");
        expect(rpc.GetSubagentsCommand).toHaveBeenCalledTimes(2);
        globalStore.set(getProcExitAtom("blk1"), undefined);
    });
});

describe("an unchanged re-read", () => {
    const read = async (...files: SubagentFileInfo[]) => {
        // a fresh parse each time, as the rpc delivers it
        rpc.GetSubagentsCommand.mockResolvedValue({ subagents: structuredClone(files) });
        rpc.GetAgentTranscriptCommand.mockResolvedValue({ lines: spawnLines });
        await refreshSubagents("a1", "/t.jsonl");
        return globalStore.get(subagentsByIdAtom);
    };
    const call = { name: "Bash", input: { command: "ls" }, startedatms: 5 };

    it("leaves the map as it is, notifies no subscriber, and polls on", async () => {
        vi.useFakeTimers();
        const before = await read(file({ currentcall: call }));
        const notified = vi.fn();
        const unsub = globalStore.sub(subagentsByIdAtom, notified);

        expect(await read(file({ currentcall: call }))).toBe(before);
        rpc.GetSubagentsCommand.mockClear();
        rpc.GetSubagentsCommand.mockImplementation(async () => ({ subagents: [file({ currentcall: { ...call } })] }));
        await vi.advanceTimersByTimeAsync(SUBAGENT_POLL_MS * 3);

        expect(rpc.GetSubagentsCommand).toHaveBeenCalledTimes(3);
        expect(globalStore.get(subagentsByIdAtom)).toBe(before);
        expect(notified).not.toHaveBeenCalled();
        unsub();
    });

    it("keeps the unchanged children's objects in a list where one changed", async () => {
        const c2 = file({ agentid: "c2", firstprompt: "run the tests" });
        const before = (await read(file({}), c2)).a1;
        const after = (await read(file({}), { ...c2, toolcount: 4 })).a1;
        expect(after).not.toBe(before);
        expect(after[0]).toBe(before[0]);
        expect([before[1].toolCount, after[1].toolCount]).toEqual([3, 4]);
    });

    it("stores a child that came or went", async () => {
        const c2 = file({ agentid: "c2", firstprompt: "run the tests" });
        await read(file({}));
        expect((await read(file({}), c2)).a1.map((s) => s.id)).toEqual(["c1", "c2"]);
        expect((await read(c2)).a1.map((s) => s.id)).toEqual(["c2"]);
    });

    const base = file({ tooluseid: "other", agenttype: "Explore", description: "old", currentcall: call });
    it.each<[keyof SubagentVM, Partial<SubagentFileInfo>, unknown]>([
        ["type", { agenttype: "Plan" }, "Plan"],
        ["state", { done: true }, "done"],
        ["background", { background: true }, true],
        ["transcriptPath", { transcriptpath: "/t/new.jsonl" }, "/t/new.jsonl"],
        ["toolUseId", { tooluseid: "another" }, "another"],
        ["description", { description: "new" }, "new"],
        ["startedAtMs", { startedatms: 2 }, 2],
        ["endedAtMs", { endedatms: 9 }, 9],
        ["toolCount", { toolcount: 4 }, 4],
        [
            "currentCall",
            { currentcall: { ...call, input: { command: "pwd" } } },
            expect.objectContaining({ command: "pwd" }),
        ],
        ["currentCall", { currentcall: { ...call, startedatms: 6 } }, expect.objectContaining({ ts: 6 })],
        ["currentCall", { currentcall: undefined }, undefined],
    ])("stores a changed %s: %o", async (field, change, want) => {
        const before = await read(base);
        expect(before.a1[0][field]).not.toEqual(want);
        expect((await read({ ...base, ...change })).a1[0][field]).toEqual(want);
    });
});

describe("openSubagent", () => {
    it("focuses the child under its parent", () => {
        openSubagent("p1", { id: "c1", type: "Explore", state: "working", transcriptPath: "/c1.jsonl" });
        expect(globalStore.get(focusSubagentAtom)).toEqual({
            parentId: "p1",
            agentId: "c1",
            transcriptPath: "/c1.jsonl",
            label: "Explore",
        });
        globalStore.set(focusSubagentAtom, null);
    });
});

describe("refreshSubagents", () => {
    it("keeps the last known list when a read fails, rather than reading as the subagents finishing", async () => {
        const list = [{ agentId: "s1" }] as unknown as SubagentVM[];
        globalStore.set(subagentsByIdAtom, { a1: list });
        rpc.GetSubagentsCommand.mockRejectedValue(new Error("timeout"));
        rpc.GetAgentTranscriptCommand.mockResolvedValue({ lines: [] });
        vi.spyOn(console, "warn").mockImplementation(() => {});

        await refreshSubagents("a1", "/t.jsonl");

        expect(globalStore.get(subagentsByIdAtom).a1).toBe(list);
    });

    it("clears the list when a read finds no subagents", async () => {
        globalStore.set(subagentsByIdAtom, { a1: [{ agentId: "s1" }] as unknown as SubagentVM[] });
        rpc.GetSubagentsCommand.mockResolvedValue({ subagents: [] });
        rpc.GetAgentTranscriptCommand.mockResolvedValue({ lines: [] });

        await refreshSubagents("a1", "/t.jsonl");

        expect(globalStore.get(subagentsByIdAtom).a1).toBeUndefined();
    });

    it("cancels a debounced read armed before it, so the old transcript's list never lands after the switch", async () => {
        vi.useFakeTimers();
        rpc.GetSubagentsCommand.mockImplementation((_c, { path }) =>
            Promise.resolve({ subagents: path === "/old.jsonl" ? [file({})] : [] })
        );
        rpc.GetAgentTranscriptCommand.mockResolvedValue({ lines: [] });
        scheduleSubagents("a1", "/old.jsonl");

        await refreshSubagents("a1", "/new.jsonl");
        await vi.advanceTimersByTimeAsync(4000);

        expect(rpc.GetSubagentsCommand.mock.calls.map((c) => c[1].path)).toEqual(["/new.jsonl"]);
        expect(globalStore.get(subagentsByIdAtom).a1).toBeUndefined();
    });
});
