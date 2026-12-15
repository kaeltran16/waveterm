// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/store/wshclientapi", () => ({ RpcApi: { ListChannelRunsCommand: vi.fn() } }));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));
vi.mock("@/app/view/agents/runeventstore", () => ({ ensureRunEvents: vi.fn() }));

import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { ensureRunEvents } from "@/app/view/agents/runeventstore";
import { allRunsAtom, loadAllRuns, mergeChannelRuns, palettePickChannel, runsFailedAtom } from "./palette-data";

describe("mergeChannelRuns", () => {
    const r = (id: string) => ({ id }) as Run;
    it("replaces each read channel's runs, keeps an unread one's and drops a channel no longer listed", () => {
        const prev = [
            { channelId: "a", run: r("old") },
            { channelId: "b", run: r("kept") },
            { channelId: "gone", run: r("x") },
        ];
        const out = mergeChannelRuns(prev, ["a", "b"], new Map([["a", [r("new")]]]));
        expect(out.map((p) => p.run.id)).toEqual(["new", "kept"]);
    });
    it("leaves out the runs the engine started for a task or a stage", () => {
        const runs = [
            r("lead"),
            { id: "worker", taskid: "1" } as Run,
            { id: "reviewer", taskid: "1", review: true } as Run,
            { id: "verifier", stagerole: "verifier" } as Run,
            { id: "planreview", stagerole: "plan-reviewer" } as Run,
            r("quick"),
        ];
        const out = mergeChannelRuns([], ["a"], new Map([["a", runs]]));
        expect(out.map((p) => p.run.id)).toEqual(["lead", "quick"]);
    });
    it("lists newest first across projects, a kept project's runs among them", () => {
        const at = (id: string, createdts: number) => ({ id, createdts }) as Run;
        const prev = [
            { channelId: "kept", run: at("k-5", 5) },
            { channelId: "kept", run: at("k-2", 2) },
        ];
        const fresh = new Map([
            ["a", [at("a-4", 4), at("a-1", 1)]],
            ["b", [at("b-6", 6), at("b-3", 3)]],
        ]);
        const out = mergeChannelRuns(prev, ["a", "kept", "b"], fresh);
        expect(out.map((p) => p.run.id)).toEqual(["b-6", "k-5", "a-4", "b-3", "k-2", "a-1"]);
    });
});

// the module remembers the channel version it read each channel's runs at, so each test names its own channels
describe("loadAllRuns", () => {
    const ch = (oid: string, version = 1) => ({ oid, version }) as Channel;
    const runIds = () => globalStore.get(allRunsAtom).map((p) => p.run.id);
    const readChannelIds = () => vi.mocked(RpcApi.ListChannelRunsCommand).mock.calls.map((c) => c[1].channelid);
    beforeEach(() => {
        vi.mocked(RpcApi.ListChannelRunsCommand).mockReset();
    });

    it("a superseded load writes nothing, even when it answers first", async () => {
        const pending: ((runs: Run[]) => void)[] = [];
        vi.mocked(RpcApi.ListChannelRunsCommand).mockImplementation(
            () => new Promise((resolve) => pending.push((runs) => resolve({ runs } as any)))
        );
        globalStore.set(allRunsAtom, []);
        const first = loadAllRuns([ch("s")]);
        const second = loadAllRuns([ch("s", 2)]);
        pending[0]([{ id: "stale" } as Run]);
        await first;
        expect(globalStore.get(allRunsAtom)).toEqual([]);
        pending[1]([{ id: "fresh" } as Run]);
        await second;
        expect(runIds()).toEqual(["fresh"]);
    });
    it("reads again only a channel whose version moved, and a run started there is listed", async () => {
        vi.mocked(RpcApi.ListChannelRunsCommand).mockImplementation(
            async (_c, { channelid }) => ({ runs: [{ id: `${channelid}-1` } as Run] }) as any
        );
        await loadAllRuns([ch("v-a"), ch("v-b")]);
        vi.mocked(RpcApi.ListChannelRunsCommand).mockClear();
        await loadAllRuns([ch("v-a"), ch("v-b")]);
        expect(readChannelIds()).toEqual([]);

        vi.mocked(RpcApi.ListChannelRunsCommand).mockResolvedValue({
            runs: [{ id: "v-b-1" } as Run, { id: "v-b-2" } as Run],
        } as any);
        await loadAllRuns([ch("v-a"), ch("v-b", 2)]);
        expect(readChannelIds()).toEqual(["v-b"]);
        expect(runIds()).toEqual(["v-a-1", "v-b-1", "v-b-2"]);
    });
    it("asks for every top-level run, with no limit and no bound", async () => {
        vi.mocked(RpcApi.ListChannelRunsCommand).mockResolvedValue({ runs: [] } as any);
        await loadAllRuns([ch("q")]);
        expect(vi.mocked(RpcApi.ListChannelRunsCommand).mock.calls.map((c) => c[1])).toEqual([{ channelid: "q" }]);
    });
    it("keeps a failed channel's runs, names it until it is read, and reads it again next time", async () => {
        vi.mocked(RpcApi.ListChannelRunsCommand).mockResolvedValue({ runs: [{ id: "f-1" } as Run] } as any);
        await loadAllRuns([ch("f")]);
        vi.mocked(RpcApi.ListChannelRunsCommand).mockRejectedValue(new Error("down"));
        await loadAllRuns([ch("f", 2)]);
        expect(runIds()).toEqual(["f-1"]);
        expect(globalStore.get(runsFailedAtom)).toEqual(["f"]);
        vi.mocked(RpcApi.ListChannelRunsCommand).mockReset();
        vi.mocked(RpcApi.ListChannelRunsCommand).mockResolvedValue({ runs: [{ id: "f-2" } as Run] } as any);
        await loadAllRuns([ch("f", 2)]);
        expect(readChannelIds()).toEqual(["f"]);
        expect(runIds()).toEqual(["f-2"]);
        expect(globalStore.get(runsFailedAtom)).toEqual([]);
    });
    it("lists the other channels' runs when one that was never read fails", async () => {
        vi.mocked(RpcApi.ListChannelRunsCommand).mockImplementation(async (_c, { channelid }) => {
            if (channelid === "n-bad") {
                throw new Error("down");
            }
            return { runs: [{ id: `${channelid}-1` } as Run] } as any;
        });
        await loadAllRuns([ch("n-bad"), ch("n-ok")]);
        expect(runIds()).toEqual(["n-ok-1"]);
        expect(globalStore.get(runsFailedAtom)).toEqual(["n-bad"]);
    });
    it("loads the events of every unfinished run, which Relaunch reads", async () => {
        vi.mocked(RpcApi.ListChannelRunsCommand).mockResolvedValue({
            runs: [
                { id: "live", status: "executing" } as Run,
                { id: "over", status: "done" } as Run,
                { id: "worker", status: "executing", taskid: "1" } as Run,
            ],
        } as any);
        vi.mocked(ensureRunEvents).mockClear();
        await loadAllRuns([ch("e")]);
        expect(vi.mocked(ensureRunEvents).mock.calls).toEqual([["live", "e"]]);
    });
});

describe("palettePickChannel", () => {
    const c = (oid: string) => ({ oid }) as Channel;
    const row = (name: string, channel?: Channel) => ({ name, path: `/${name}`, channel });
    it("prefers the active channel", () =>
        expect(palettePickChannel(c("a"), [row("a", c("a")), row("b", c("b"))], "b")?.oid).toBe("a"));
    it("falls back to the most recently used project", () =>
        expect(palettePickChannel(null, [row("a", c("a")), row("b", c("b"))], "b")?.oid).toBe("b"));
    it("falls back to the only project", () =>
        expect(palettePickChannel(null, [row("a", c("a"))], null)?.oid).toBe("a"));
    it("picks nothing among several with no memory", () =>
        expect(palettePickChannel(null, [row("a", c("a")), row("b", c("b"))], null)).toBeNull());
    it("picks nothing before channels load", () => expect(palettePickChannel(null, [row("a")], "a")).toBeNull());
    it("ignores a recent project that is no longer registered", () =>
        expect(palettePickChannel(null, [row("a", c("a")), row("b", c("b"))], "gone")).toBeNull());
});
