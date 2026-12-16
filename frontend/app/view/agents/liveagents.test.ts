import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getControllerStatusAtom } from "./agentcontrollerstore";
import type { AgentVM } from "./agentsviewmodel";
import {
    ensurePreviousInfo,
    openPermissionAtom,
    overlayPreviousInfo,
    previousInfoByIdAtom,
    prunePreviousInfo,
} from "./liveagents";
import { getAgentPermissionsAtom } from "./permissionstore";

vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: { GetAgentTranscriptCommand: vi.fn() },
}));

const titled = (title: string) => ({ lines: [JSON.stringify({ type: "ai-title", aiTitle: title })] });
const read = vi.mocked(RpcApi.GetAgentTranscriptCommand);

describe("openPermissionAtom", () => {
    const request = (toolname: string, ts: number) =>
        ({ permid: `${toolname}${ts}`, toolname, ts }) as AgentPermissionData;
    const proc = (shellprocstatus: string, shellprocstartts?: number) =>
        ({ blockid: "b", version: 1, shellprocstatus, shellprocstartts }) as BlockControllerRuntimeStatus;

    it.each<[string, AgentPermissionData[], BlockControllerRuntimeStatus | undefined, number | null]>([
        ["no request", [], undefined, null],
        ["the oldest of two", [request("Bash", 5), request("Edit", 9)], undefined, 5],
        ["a question's own request aside", [request("AskUserQuestion", 5)], undefined, null],
        ["one the running process raised", [request("Bash", 5)], proc("running", 4), 5],
        ["one left by a killed process, run again since", [request("Bash", 5)], proc("running", 6), null],
        ["one left by a process that ended", [request("Bash", 5)], proc("done", 4), null],
    ])("%s", (_, requests, status, want) => {
        globalStore.set(getAgentPermissionsAtom("block:b"), requests);
        globalStore.set(getControllerStatusAtom("b"), status);
        expect(globalStore.get(openPermissionAtom("block:b"))).toBe(want);
    });
});

describe("ensurePreviousInfo", () => {
    beforeEach(() => {
        read.mockReset();
        globalStore.set(previousInfoByIdAtom, {});
    });

    it("refetches when the tab's transcript path changes", async () => {
        read.mockResolvedValueOnce(titled("first") as any).mockResolvedValueOnce(titled("second") as any);
        await ensurePreviousInfo("tab", "/p1.jsonl");
        await ensurePreviousInfo("tab", "/p2.jsonl");
        expect(read).toHaveBeenCalledTimes(2);
        expect(globalStore.get(previousInfoByIdAtom).tab).toMatchObject({ path: "/p2.jsonl", title: "second" });
    });

    it("does not refetch the same path", async () => {
        read.mockResolvedValue(titled("first") as any);
        await ensurePreviousInfo("tab", "/p1.jsonl");
        await ensurePreviousInfo("tab", "/p1.jsonl");
        expect(read).toHaveBeenCalledTimes(1);
    });

    it("does not cache a failed read", async () => {
        read.mockRejectedValueOnce(new Error("rpc down")).mockResolvedValueOnce(titled("later") as any);
        await ensurePreviousInfo("tab", "/p1.jsonl");
        expect(globalStore.get(previousInfoByIdAtom).tab).toBeUndefined();
        await ensurePreviousInfo("tab", "/p1.jsonl");
        expect(globalStore.get(previousInfoByIdAtom).tab).toMatchObject({ title: "later" });
    });
});

describe("prunePreviousInfo", () => {
    it("drops the entries of agents no longer asking", () => {
        globalStore.set(previousInfoByIdAtom, {
            a: { path: "/a", entries: [] },
            b: { path: "/b", entries: [] },
        });
        prunePreviousInfo(["b"]);
        expect(Object.keys(globalStore.get(previousInfoByIdAtom))).toEqual(["b"]);
    });
});

describe("overlayPreviousInfo", () => {
    const agent = (state: string, transcriptPath: string) =>
        ({ id: "tab", state, task: "live", transcriptPath }) as AgentVM;
    const info = { tab: { path: "/p1", entries: [], title: "cached" } };

    it.each([
        ["an asking agent on the cached path", agent("asking", "/p1"), "cached"],
        ["an asking agent on another path", agent("asking", "/p2"), "live"],
        ["an agent not asking", agent("working", "/p1"), "live"],
    ])("%s", (_, a, task) => {
        expect(overlayPreviousInfo([a], info)[0].task).toBe(task);
    });
});
