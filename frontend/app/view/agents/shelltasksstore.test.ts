// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: {
        GetAgentTranscriptCommand: vi.fn(),
        FileInfoCommand: vi.fn(async () => null),
    },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));

import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import type { AgentVM } from "./agentsviewmodel";
import { agentTransitions, type AgentSnap } from "./cockpitevents";
import { isStandingBy, SHELL_TAIL_LINES, type ShellTask } from "./shelltasks";
import {
    dropShellTasks,
    readShellTaskOutput,
    refreshShellTasks,
    scheduleShellTasks,
    shellReadAtByIdAtom,
    shellReadPending,
    shellTaskPeekAtom,
    shellTaskPollIds,
    shellTasksByIdAtom,
} from "./shelltasksstore";
import { subagentsByIdAtom } from "./subagentsstore";

const transcript = vi.mocked(RpcApi.GetAgentTranscriptCommand);

const task = (id: string): ShellTask => ({ id, kind: "shell", description: id });

afterEach(() => {
    transcript.mockReset();
    vi.useRealTimers();
});

describe("readShellTaskOutput", () => {
    it("resolves to no lines when the file cannot be read", async () => {
        transcript.mockRejectedValue(new Error("reading agent transcript: open x.output: no such file"));
        await expect(readShellTaskOutput("C:/tmp/tasks/x.output")).resolves.toEqual({ lines: [] });
    });

    it("reads a file that no longer exists as gone", async () => {
        transcript.mockRejectedValue(new Error("reading agent transcript: open x.output: no such file"));
        vi.mocked(RpcApi.FileInfoCommand).mockResolvedValueOnce({ notfound: true } as FileInfo);
        await expect(readShellTaskOutput("C:/tmp/tasks/x.output")).resolves.toEqual({ lines: [], gone: true });
    });

    it("returns the last 64 KB of the last 1000 lines, dropping a cut leading line, with the file's last write", async () => {
        const lines = ["a".repeat(40000), "b".repeat(40000), "tail"];
        transcript.mockResolvedValue({ lines, modts: 1234 });
        const out = await readShellTaskOutput("C:/tmp/tasks/x.output");
        expect(out).toEqual({ lines: ["b".repeat(40000), "tail"], modTs: 1234 });
        expect(transcript).toHaveBeenCalledWith({}, { path: "C:/tmp/tasks/x.output", maxlines: 1000 });
    });

    it("returns short output unchanged", async () => {
        transcript.mockResolvedValue({ lines: ["[exited with code 0]"] });
        await expect(readShellTaskOutput("C:/tmp/tasks/x.output")).resolves.toEqual({
            lines: ["[exited with code 0]"],
        });
    });

    it("strips ANSI escapes and keeps a redrawn line's last state", async () => {
        transcript.mockResolvedValue({ lines: ["\x1b[32m✓\x1b[39m a.test.ts \x1b[2m>\x1b[22m ok", "10%\r50%\r100%"] });
        await expect(readShellTaskOutput("C:/tmp/tasks/x.output")).resolves.toEqual({
            lines: ["✓ a.test.ts > ok", "100%"],
        });
    });
});

describe("refreshShellTasks", () => {
    it("keeps the last known list when a transcript read fails", async () => {
        const known = [task("t1")];
        globalStore.set(shellTasksByIdAtom, { a1: known });
        transcript.mockRejectedValue(new Error("timeout"));
        await refreshShellTasks("a1", "C:/tmp/a1.jsonl");
        expect(globalStore.get(shellTasksByIdAtom).a1).toBe(known);
    });

    it("drops the entry when a read finds no running tasks", async () => {
        globalStore.set(shellTasksByIdAtom, { a1: [task("t1")] });
        transcript.mockResolvedValue({ lines: [] });
        await refreshShellTasks("a1", "C:/tmp/a1.jsonl");
        expect("a1" in globalStore.get(shellTasksByIdAtom)).toBe(false);
    });

    const startWait = [
        JSON.stringify({
            type: "assistant",
            timestamp: "2026-10-06T08:55:38.000Z",
            message: {
                role: "assistant",
                content: [
                    {
                        type: "tool_use",
                        id: "toolu_01",
                        name: "Bash",
                        input: { run_in_background: true, command: "sleep 30", description: "wait" },
                    },
                ],
            },
        }),
        JSON.stringify({
            type: "user",
            timestamp: "2026-10-06T08:55:39.000Z",
            message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_01", content: "started" }] },
            toolUseResult: { backgroundTaskId: "bg1" },
        }),
    ];

    it("reads the tail of the transcript and stores the running tasks it finds", async () => {
        transcript.mockResolvedValue({ lines: startWait });
        await refreshShellTasks("store1", "C:/tmp/store1.jsonl");
        expect(transcript).toHaveBeenCalledWith(
            {},
            { path: "C:/tmp/store1.jsonl", maxlines: SHELL_TAIL_LINES, omitimages: true }
        );
        expect(globalStore.get(shellTasksByIdAtom).store1.map((t) => t.id)).toEqual(["bg1"]);
    });

    it("a re-read that finds the same tasks leaves the map as it is", async () => {
        transcript.mockResolvedValue({ lines: startWait });
        await refreshShellTasks("same1", "C:/tmp/same1.jsonl");
        const before = globalStore.get(shellTasksByIdAtom);
        await refreshShellTasks("same1", "C:/tmp/same1.jsonl");
        expect(before.same1).toHaveLength(1);
        expect(globalStore.get(shellTasksByIdAtom)).toBe(before);
    });

    it("an agent with no transcript drops its list and records the read without calling the RPC", async () => {
        vi.useFakeTimers({ now: 4000 });
        globalStore.set(shellTasksByIdAtom, { nopath: [task("t1")] });
        await refreshShellTasks("nopath", undefined);
        expect(transcript).not.toHaveBeenCalled();
        expect("nopath" in globalStore.get(shellTasksByIdAtom)).toBe(false);
        expect(globalStore.get(shellReadAtByIdAtom).nopath).toBe(4000);
    });

    // each test below holds one call open so a later call or a drop supersedes it
    const deferred = () => {
        let resolve: (v: { lines: string[] }) => void = () => {};
        let reject: (e: Error) => void = () => {};
        const promise = new Promise<{ lines: string[] }>((res, rej) => {
            resolve = res;
            reject = rej;
        });
        return { promise, resolve, reject };
    };

    it("discards a slower older read once a newer one has been made", async () => {
        const older = deferred();
        transcript.mockReturnValueOnce(older.promise as any).mockResolvedValueOnce({ lines: [] });
        globalStore.set(shellTasksByIdAtom, {});
        const first = refreshShellTasks("race1", "C:/tmp/race1.jsonl");
        await refreshShellTasks("race1", "C:/tmp/race1.jsonl");
        older.resolve({ lines: startWait });
        await first;
        expect("race1" in globalStore.get(shellTasksByIdAtom)).toBe(false);
    });

    it("discards a read that was in flight when the agent was dropped and read again", async () => {
        const older = deferred();
        transcript.mockReturnValueOnce(older.promise as any).mockResolvedValueOnce({ lines: [] });
        const first = refreshShellTasks("race2", "C:/tmp/race2.jsonl");
        dropShellTasks("race2");
        await refreshShellTasks("race2", "C:/tmp/race2.jsonl");
        older.resolve({ lines: startWait });
        await first;
        expect("race2" in globalStore.get(shellTasksByIdAtom)).toBe(false);
    });

    it("a superseded read that fails does not overwrite the newer read's start time", async () => {
        vi.useFakeTimers({ now: 1000 });
        const older = deferred();
        transcript.mockReturnValueOnce(older.promise as any).mockResolvedValueOnce({ lines: [] });
        const first = refreshShellTasks("race3", "C:/tmp/race3.jsonl");
        vi.setSystemTime(2000);
        await refreshShellTasks("race3", "C:/tmp/race3.jsonl");
        older.reject(new Error("timeout"));
        await first;
        expect(globalStore.get(shellReadAtByIdAtom).race3).toBe(2000);
    });

    it("cancels a debounced read armed before it, so the old transcript's tasks never land after the switch", async () => {
        vi.useFakeTimers();
        transcript.mockImplementation((_c, { path }) =>
            Promise.resolve({ lines: path === "C:/tmp/old.jsonl" ? startWait : [] })
        );
        scheduleShellTasks("switch1", "C:/tmp/old.jsonl");

        await refreshShellTasks("switch1", "C:/tmp/new.jsonl");
        await vi.advanceTimersByTimeAsync(4000);

        expect(transcript.mock.calls.map((c) => c[1].path)).toEqual(["C:/tmp/new.jsonl"]);
        expect("switch1" in globalStore.get(shellTasksByIdAtom)).toBe(false);
    });
});

describe("shell-task read hold", () => {
    const idle = { id: "a1", name: "a1", task: "t", state: "idle", idleSince: 1000 } as AgentVM;
    const working: Record<string, AgentSnap> = { a1: { state: "working", standingBy: false, held: false } };
    // what the rail decides from the store, as useRailTracking derives it
    const decide = (prev: Record<string, AgentSnap>, now: number) => {
        const tasks = globalStore.get(shellTasksByIdAtom).a1 ?? [];
        const pending = shellReadPending(idle, globalStore.get(shellReadAtByIdAtom).a1);
        return agentTransitions(
            prev,
            [idle],
            now,
            new Set(isStandingBy(idle.state, tasks, globalStore.get(subagentsByIdAtom).a1 ?? []) ? ["a1"] : []),
            new Set(pending ? ["a1"] : [])
        );
    };

    it("is pending for an idle agent until a read that started at or after the Stop completes", () => {
        expect(shellReadPending(idle, 999)).toBe(true);
        expect(shellReadPending(idle, 1000)).toBe(false);
        expect(shellReadPending({ ...idle, state: "working" }, 999)).toBe(false);
        // nothing reads an untracked agent, so nothing holds it
        expect(shellReadPending(idle, undefined)).toBe(false);
        expect(shellReadPending({ ...idle, idleSince: undefined }, 999)).toBe(false);
    });

    it("records a completed read's start, success or failure, and forgets it on drop", async () => {
        vi.useFakeTimers({ now: 2000 });
        transcript.mockResolvedValue({ lines: [] });
        await refreshShellTasks("a1", "C:/tmp/a1.jsonl");
        expect(globalStore.get(shellReadAtByIdAtom).a1).toBe(2000);
        vi.setSystemTime(3000);
        transcript.mockRejectedValue(new Error("timeout"));
        await refreshShellTasks("a1", "C:/tmp/a1.jsonl");
        expect(globalStore.get(shellReadAtByIdAtom).a1).toBe(3000);
        dropShellTasks("a1");
        expect("a1" in globalStore.get(shellReadAtByIdAtom)).toBe(false);
    });

    it("a failed read releases the hold onto a last known running task: standing by, no finish", async () => {
        globalStore.set(shellTasksByIdAtom, { a1: [task("t1")] });
        globalStore.set(shellReadAtByIdAtom, { a1: 900 });
        const stop = decide(working, 1100);
        expect(stop.events).toEqual([]);
        expect(stop.next.a1.held).toBe(true);
        vi.useFakeTimers({ now: 1050 });
        transcript.mockRejectedValue(new Error("timeout"));
        await refreshShellTasks("a1", "C:/tmp/a1.jsonl");
        const landed = decide(stop.next, 1200);
        expect(landed.events).toEqual([]);
        expect(landed.next.a1).toEqual({ state: "idle", standingBy: true, held: false });
    });

    it("a failed read releases the hold onto a last known empty list: one finish at the Stop", async () => {
        globalStore.set(shellTasksByIdAtom, {});
        globalStore.set(shellReadAtByIdAtom, { a1: 900 });
        const stop = decide(working, 1100);
        expect(stop.events).toEqual([]);
        vi.useFakeTimers({ now: 1050 });
        transcript.mockRejectedValue(new Error("timeout"));
        await refreshShellTasks("a1", "C:/tmp/a1.jsonl");
        const landed = decide(stop.next, 1200);
        expect(landed.events.map((e) => [e.kind, e.ts])).toEqual([["finished", 1000]]);
        expect(decide(landed.next, 1300).events).toEqual([]);
    });
});

describe("shellTaskPollIds", () => {
    it("polls an agent with a running task and skips taskless agents", () => {
        const byId = {
            running: [task("t1"), task("t2")],
            empty: [],
        };
        expect(shellTaskPollIds(["running", "empty", "none"], byId)).toEqual(["running"]);
    });

    it("does not poll an agent that is no longer tracked", () => {
        expect(shellTaskPollIds([], { gone: [task("t1")] })).toEqual([]);
    });
});

describe("shellTaskPeekAtom", () => {
    afterEach(() => {
        globalStore.set(shellTaskPeekAtom, null);
    });

    it("dropping the parent closes its task's peek and leaves another parent's open", () => {
        globalStore.set(shellTaskPeekAtom, { parentId: "p1", taskId: "t1" });
        dropShellTasks("p2");
        expect(globalStore.get(shellTaskPeekAtom)).not.toBeNull();
        dropShellTasks("p1");
        expect(globalStore.get(shellTaskPeekAtom)).toBeNull();
    });
});

describe("refreshShellTasks read stamp", () => {
    const working = { state: "working" } as AgentVM;
    const idleAt = (idleSince: number) => ({ state: "idle", idleSince }) as AgentVM;

    it("records the first read of a working agent, then leaves the map alone while it works", async () => {
        vi.useFakeTimers({ now: 2000 });
        transcript.mockResolvedValue({ lines: [] });
        await refreshShellTasks("g1", "C:/tmp/g1.jsonl", () => working);
        const first = globalStore.get(shellReadAtByIdAtom);
        expect(first.g1).toBe(2000);
        vi.setSystemTime(3000);
        await refreshShellTasks("g1", "C:/tmp/g1.jsonl", () => working);
        // the same map object: no subscriber re-renders for a read that decides nothing
        expect(globalStore.get(shellReadAtByIdAtom)).toBe(first);
        dropShellTasks("g1");
    });

    it("records a read that releases an idle agent's held finish", async () => {
        vi.useFakeTimers({ now: 2000 });
        transcript.mockResolvedValue({ lines: [] });
        await refreshShellTasks("g2", "C:/tmp/g2.jsonl", () => working);
        // turned idle at 2500: the 2000 read is older, so the finish is held until a newer read lands
        const agent = idleAt(2500);
        expect(shellReadPending(agent, globalStore.get(shellReadAtByIdAtom).g2)).toBe(true);
        vi.setSystemTime(2600);
        await refreshShellTasks("g2", "C:/tmp/g2.jsonl", () => agent);
        expect(globalStore.get(shellReadAtByIdAtom).g2).toBe(2600);
        expect(shellReadPending(agent, 2600)).toBe(false);
        // released: a later poll writes nothing
        const released = globalStore.get(shellReadAtByIdAtom);
        vi.setSystemTime(8000);
        await refreshShellTasks("g2", "C:/tmp/g2.jsonl", () => agent);
        expect(globalStore.get(shellReadAtByIdAtom)).toBe(released);
        dropShellTasks("g2");
    });

    it("decides at write time: an agent that turned idle while its read was in flight is released", async () => {
        vi.useFakeTimers({ now: 2000 });
        transcript.mockResolvedValue({ lines: [] });
        await refreshShellTasks("g3", "C:/tmp/g3.jsonl", () => working);
        let agent: AgentVM = working;
        vi.setSystemTime(3000);
        const read = refreshShellTasks("g3", "C:/tmp/g3.jsonl", () => agent);
        agent = idleAt(2900);
        await read;
        expect(globalStore.get(shellReadAtByIdAtom).g3).toBe(3000);
        dropShellTasks("g3");
    });
});
