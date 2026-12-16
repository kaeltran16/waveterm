// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { toastsAtom } from "@/app/cockpit/notificationstore";
import { ClientModel } from "@/app/store/client-model";
import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import type { PrimitiveAtom } from "jotai";
import { describe, expect, it, vi } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import {
    filterByProject,
    filterByStatus,
    groupByRecency,
    isTranscriptPinned,
    loadSessionsArchive,
    mergedFeed,
    overlayLive,
    pageFeed,
    pageGroups,
    resolveSelectedSession,
    SESSIONS_WINDOW_DAYS,
    sessionsArchiveAtom,
    sessionsPinnedAtom,
    setTranscriptPinned,
    shouldPrunePins,
    totalEvents,
    type RecencyGroup,
} from "./sessionsarchivestore";

vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: { GetSessionsActivityCommand: vi.fn(), SetMetaCommand: vi.fn() },
}));
// the client object as WOS holds it: null until it loads
vi.mock("@/app/store/client-model", async () => {
    const { atom } = await import("jotai");
    const clientAtom = atom<Client | null>(null);
    return { ClientModel: { getInstance: () => ({ clientAtom, clientId: "client-1" }) } };
});

const ev = (type: string, ts: number, text = ""): SessionEvent => ({ type, ts, text });

const mk = (over: Partial<SessionActivity> = {}): SessionActivity => ({
    id: "x",
    runtime: "claude",
    projectpath: "/p",
    projectname: "proj",
    branch: "main",
    task: "do the thing",
    model: "claude",
    tokenstotal: 0,
    lastactivets: 0,
    resumecommand: "claude --resume x",
    transcriptpath: "/home/me/.claude/projects/p/x.jsonl",
    status: "done",
    startedts: 0,
    durationms: 0,
    events: [ev("started", 1), ev("finished", 2)],
    ...over,
});

const mkAgent = (over: Partial<AgentVM> = {}): AgentVM =>
    ({ id: "t1", state: "working", transcriptPath: "/home/me/.claude/projects/p/x.jsonl", ...over }) as AgentVM;

describe("overlayLive", () => {
    it("flags a session live when its transcript path matches a roster agent, stripping finished", () => {
        const [s] = overlayLive([mk()], [mkAgent()]);
        expect(s.live).toBe(true);
        expect(s.liveId).toBe("t1");
        expect(s.events.some((e) => e.type === "finished")).toBe(false);
    });
    it("marks needsAttention for a live asking agent", () => {
        const [s] = overlayLive([mk()], [mkAgent({ state: "asking" })]);
        expect(s.needsAttention).toBe(true);
    });
    it("gives a live session its agent's name and standing, and an ended one neither", () => {
        const [live] = overlayLive([mk()], [mkAgent({ name: "Fix the flake", state: "idle" })], { t1: "your-turn" });
        expect(live).toMatchObject({ name: "Fix the flake", standing: "your-turn", needsAttention: false });
        const [ended] = overlayLive([mk()], [], { t1: "your-turn" });
        expect([ended.name, ended.standing]).toEqual([undefined, undefined]);
    });
    it("marks needsAttention by the standing, so a conductor at a check-in needs you", () => {
        const [s] = overlayLive([mk()], [mkAgent({ state: "idle" })], { t1: "asking" });
        expect(s.needsAttention).toBe(true);
    });
    it("marks needsAttention for an ended waiting session", () => {
        const [s] = overlayLive([mk({ status: "waiting" })], []);
        expect(s.live).toBe(false);
        expect(s.needsAttention).toBe(true);
    });
});

describe("overlayLive: what the overlay keeps and decides", () => {
    it("keeps a live session's other events, in order, and drops only the finished one", () => {
        const events = [ev("started", 1, "go"), ev("committed", 2, "c1"), ev("finished", 3)];
        const [s] = overlayLive([mk({ events })], [mkAgent()]);
        expect(s.events).toEqual([ev("started", 1, "go"), ev("committed", 2, "c1")]);
    });
    it("leaves an ended session's events as scanned, finished included", () => {
        const events = [ev("started", 1), ev("finished", 2)];
        const [s] = overlayLive([mk({ events, transcriptpath: "/other.jsonl" })], [mkAgent()]);
        expect(s.events).toEqual(events);
    });
    it("does not flag a live session that is not asking", () => {
        const [s] = overlayLive([mk()], [mkAgent({ state: "working" })]);
        expect(s.live).toBe(true);
        expect(s.needsAttention).toBe(false);
    });
    it("does not flag an ended session that finished", () => {
        const [s] = overlayLive([mk({ status: "done" })], []);
        expect(s.needsAttention).toBe(false);
    });
    it("ignores a roster agent with no transcript path, and still matches the others", () => {
        const roster = [mkAgent({ id: "t0", transcriptPath: undefined }), mkAgent()];
        const [s] = overlayLive([mk()], roster);
        expect(s.liveId).toBe("t1");
    });
});

describe("session filters and selection", () => {
    const list = overlayLive(
        [
            mk({ id: "a", projectname: "alpha", status: "done", transcriptpath: "/other.jsonl" }),
            mk({ id: "b", projectname: "beta", status: "waiting", transcriptpath: "/nope.jsonl" }),
            mk({ id: "c", projectname: "alpha" }), // live (matches mkAgent path)
        ],
        [mkAgent()]
    );

    it("filters by the session's existing project name", () => {
        expect(filterByProject(list, "alpha").map((s) => s.id)).toEqual(["a", "c"]);
        expect(filterByProject(list, "all")).toBe(list);
    });

    it("live keeps only live sessions", () => {
        expect(filterByStatus(list, "live").map((s) => s.id)).toEqual(["c"]);
    });

    it("done excludes live and non-done", () => {
        expect(filterByStatus(list, "done").map((s) => s.id)).toEqual(["a"]);
    });

    it("needs keeps waiting/asking", () => {
        expect(filterByStatus(list, "needs").map((s) => s.id)).toEqual(["b"]);
    });

    it("resolves an explicit detail selection from the unfiltered set", () => {
        const shown = filterByProject(list, "alpha");
        expect(shown.map((s) => s.id)).not.toContain("b");
        expect(resolveSelectedSession(list, "claude:b")?.id).toBe("b");
        expect(resolveSelectedSession(list, "all")).toBeUndefined();
    });
});

describe("groupByRecency", () => {
    it("splits into live / today / earlier and drops empties", () => {
        const now = new Date("2026-07-10T12:00:00Z").getTime();
        const startToday = new Date("2026-07-10T01:00:00Z").getTime();
        const yesterday = new Date("2026-07-09T12:00:00Z").getTime();
        const list = overlayLive(
            [
                mk({ id: "live", transcriptpath: "/home/me/.claude/projects/p/x.jsonl" }),
                mk({ id: "today", lastactivets: startToday, transcriptpath: "/t.jsonl" }),
                mk({ id: "old", lastactivets: yesterday, transcriptpath: "/o.jsonl" }),
            ],
            [mkAgent()]
        );
        const groups = groupByRecency(list, now);
        expect(groups.map((g) => g.key)).toEqual(["live", "today", "earlier"]);
        expect(groups[0].items.map((s) => s.id)).toEqual(["live"]);
    });
});

describe("groupByRecency: ordering and membership", () => {
    const now = new Date("2026-07-10T12:00:00Z").getTime();
    const startOfToday = new Date(now).setHours(0, 0, 0, 0);
    const item = (id: string, lastactivets: number, live = false) => ({ id, live, lastactivets });
    const ids = (g: { items: { id: string }[] }) => g.items.map((i) => i.id);

    it("orders each group newest-first whatever order the list came in", () => {
        const groups = groupByRecency(
            [
                item("l1", 10, true),
                item("l2", 30, true),
                item("t1", startOfToday + 10),
                item("t2", startOfToday + 30),
                item("e1", startOfToday - 30),
                item("e2", startOfToday - 10),
            ],
            now
        );
        expect(groups.map((g) => [g.key, g.label, ids(g)])).toEqual([
            ["live", "Live now", ["l2", "l1"]],
            ["today", "Today", ["t2", "t1"]],
            ["earlier", "Earlier", ["e2", "e1"]],
        ]);
    });

    it("counts activity at the first instant of today as today, and the instant before as earlier", () => {
        const groups = groupByRecency([item("edge", startOfToday), item("before", startOfToday - 1)], now);
        expect(groups.map((g) => [g.key, ids(g)])).toEqual([
            ["today", ["edge"]],
            ["earlier", ["before"]],
        ]);
    });

    it("holds only the groups that have sessions, and nothing for an empty list", () => {
        expect(groupByRecency([item("l", 5, true)], now).map((g) => [g.key, ids(g)])).toEqual([["live", ["l"]]]);
        expect(groupByRecency([item("e", 5)], now).map((g) => [g.key, ids(g)])).toEqual([["earlier", ["e"]]]);
        expect(groupByRecency([item("t", startOfToday + 5)], now).map((g) => [g.key, ids(g)])).toEqual([
            ["today", ["t"]],
        ]);
        expect(groupByRecency([], now)).toEqual([]);
    });
});

describe("groupByRecency: pinned", () => {
    const now = new Date("2026-07-10T12:00:00Z").getTime();
    const startOfToday = new Date(now).setHours(0, 0, 0, 0);
    const item = (id: string, lastactivets: number, live = false) => ({ id, live, lastactivets });
    type Item = ReturnType<typeof item>;
    const ids = (g: { items: { id: string }[] }) => g.items.map((i) => i.id);
    const list = [
        item("pl", 10, true),
        item("pe", 5),
        item("l", 20, true),
        item("t", startOfToday + 5),
        item("e", startOfToday - 5),
    ];
    const isPinned = (i: Item) => i.id.startsWith("p");

    it("puts pinned items, live or old, first and newest first, out of their usual groups", () => {
        const groups = groupByRecency(list, now, isPinned);
        expect(groups.map((g) => [g.key, g.label, ids(g)])).toEqual([
            ["pinned", "Pinned", ["pl", "pe"]],
            ["live", "Live now", ["l"]],
            ["today", "Today", ["t"]],
            ["earlier", "Earlier", ["e"]],
        ]);
    });

    it("drops a group emptied by pinning", () => {
        const groups = groupByRecency([item("pl", 10, true), item("e", 5)], now, isPinned);
        expect(groups.map((g) => [g.key, ids(g)])).toEqual([
            ["pinned", ["pl"]],
            ["earlier", ["e"]],
        ]);
    });

    it("groups as before with no predicate or one that matches nothing", () => {
        const plain = groupByRecency(list, now);
        expect(groupByRecency(list, now, () => false)).toEqual(plain);
        expect(plain.map((g) => g.key)).toEqual(["live", "today", "earlier"]);
    });

    it("pageGroups cuts across the pinned group first", () => {
        const paged = pageGroups(groupByRecency(list, now, isPinned), 3);
        expect(paged.map((g) => [g.key, ids(g), g.total])).toEqual([
            ["pinned", ["pl", "pe"], 2],
            ["live", ["l"], 1],
        ]);
    });
});

describe("pins: prune gate and the unloaded client", () => {
    it("prunes only after an ok, complete load", () => {
        expect(shouldPrunePins(true, false)).toBe(true);
        expect(shouldPrunePins(true, true)).toBe(false);
        expect(shouldPrunePins(false, false)).toBe(false);
        expect(shouldPrunePins(false, true)).toBe(false);
    });

    it("reads no pins before the client is loaded", () => {
        expect(globalStore.get(sessionsPinnedAtom)).toEqual([]);
    });

    // a pinned session older than the window comes back only if the scan is told it is pinned
    it("loadSessionsArchive sends the pins", async () => {
        const clientAtom = ClientModel.getInstance().clientAtom as unknown as PrimitiveAtom<Client>;
        globalStore.set(clientAtom, { meta: { "sessions:pinned": ["claude:x", "run:r1"] } } as unknown as Client);
        vi.mocked(RpcApi.GetSessionsActivityCommand).mockResolvedValue({
            sessions: [mk({ id: "x", runid: "r1" })],
            incomplete: false,
        });
        await loadSessionsArchive();
        // the rpc client is not set up in a unit test
        expect(vi.mocked(RpcApi.GetSessionsActivityCommand).mock.calls[0][1]).toEqual({
            windowdays: SESSIONS_WINDOW_DAYS,
            all: true,
            pinned: ["claude:x", "run:r1"],
        });
        expect(SESSIONS_WINDOW_DAYS).toBe(30);
        // both pins are still in the window, so none is pruned
        expect(RpcApi.SetMetaCommand).not.toHaveBeenCalled();
    });

    it("a call during a held load runs the load once more after it, and a pin added meanwhile is kept", async () => {
        const clientAtom = ClientModel.getInstance().clientAtom as unknown as PrimitiveAtom<Client>;
        const setPins = (pins: string[]) =>
            globalStore.set(clientAtom, { meta: { "sessions:pinned": pins } } as unknown as Client);
        const get = vi.mocked(RpcApi.GetSessionsActivityCommand);
        get.mockReset();
        vi.mocked(RpcApi.SetMetaCommand).mockClear();
        let release: () => void;
        const held = new Promise<void>((r) => (release = r));
        get.mockImplementationOnce(async () => {
            await held;
            return { sessions: [mk({ id: "x" })], incomplete: false };
        });
        get.mockResolvedValue({ sessions: [mk({ id: "x" }), mk({ id: "y" })], incomplete: false });
        setPins(["claude:x"]);

        const first = loadSessionsArchive();
        let laterSettled = false;
        const later = Promise.all([loadSessionsArchive(), loadSessionsArchive()]).then(() => (laterSettled = true));
        await new Promise((r) => setTimeout(r, 0));
        expect(get).toHaveBeenCalledTimes(1);
        // a call during a load settles with it, so its caller reads what the load brought
        expect(laterSettled).toBe(false);
        setPins(["claude:x", "claude:y"]);
        release();
        await later;
        await first;

        expect(get).toHaveBeenCalledTimes(2);
        expect(get.mock.calls[1][1].pinned).toEqual(["claude:x", "claude:y"]);
        // the held load was not asked about claude:y, so it does not prune it
        expect(RpcApi.SetMetaCommand).not.toHaveBeenCalled();
    });
});

describe("pinning an agent's transcript from outside the Sessions surface", () => {
    const clientAtom = ClientModel.getInstance().clientAtom as unknown as PrimitiveAtom<Client>;
    const setPins = (pins: string[]) =>
        globalStore.set(clientAtom, { meta: { "sessions:pinned": pins } } as unknown as Client);
    const path = "C:\\Users\\me\\.claude\\projects\\p\\new.jsonl";
    const session = mk({ id: "new", transcriptpath: "c:/users/me/.claude/projects/p/new.jsonl" });
    const get = vi.mocked(RpcApi.GetSessionsActivityCommand);
    const setMeta = vi.mocked(RpcApi.SetMetaCommand);
    const reset = (archive: SessionActivity[] | null, pins: string[]) => {
        get.mockReset();
        setMeta.mockClear();
        globalStore.set(sessionsArchiveAtom, archive);
        globalStore.set(toastsAtom, []);
        setPins(pins);
    };

    it("a pin asked during a load that lacks the session waits for the load and is written", async () => {
        reset([], []);
        let release: () => void;
        const held = new Promise<void>((r) => (release = r));
        get.mockImplementationOnce(async () => {
            await held;
            return { sessions: [], incomplete: false };
        });
        get.mockResolvedValue({ sessions: [session], incomplete: false });

        const load = loadSessionsArchive();
        const pin = setTranscriptPinned(path, true);
        release();
        await pin;
        await load;

        expect(setMeta).toHaveBeenCalledTimes(1);
        expect(setMeta.mock.calls[0][1].meta).toEqual({ "sessions:pinned": ["claude:new"] });
    });

    it("an unloaded archive reads as unknown, and the click resolves it after loading: a pinned session unpins", async () => {
        reset(null, ["claude:new"]);
        get.mockResolvedValue({ sessions: [session], incomplete: false });

        expect(isTranscriptPinned(path)).toBeNull();
        await setTranscriptPinned(path, null);

        expect(setMeta).toHaveBeenCalledTimes(1);
        expect(setMeta.mock.calls[0][1].meta).toEqual({ "sessions:pinned": null });
    });

    it("a session the loaded archive still lacks is reported, and nothing is written", async () => {
        reset([], []);
        get.mockResolvedValue({ sessions: [], incomplete: false });

        await setTranscriptPinned(path, true);

        expect(setMeta).not.toHaveBeenCalled();
        expect(globalStore.get(toastsAtom).map((t) => t.level)).toEqual(["error"]);
    });
});

describe("mergedFeed + totalEvents", () => {
    it("interleaves events newest-first with session context", () => {
        const list = overlayLive(
            [
                mk({ id: "a", task: "A task", events: [ev("started", 10, "a-start")] }),
                mk({ id: "b", task: "B task", transcriptpath: "/b.jsonl", events: [ev("committed", 20, "b-commit")] }),
            ],
            []
        );
        const feed = mergedFeed(list);
        expect(feed[0].ts).toBe(20);
        expect(feed[0].sessionTitle).toBe("B task");
        expect(totalEvents(list)).toBe(2);
    });
});

describe("pageGroups + pageFeed", () => {
    const now = new Date("2026-07-10T12:00:00Z").getTime();
    const startOfToday = new Date(now).setHours(0, 0, 0, 0);
    const item = (id: string, lastactivets: number, live = false) => ({ id, live, lastactivets });
    // live l1 l2, today t1 t2 t3, earlier e1 e2
    const groups = groupByRecency(
        [
            item("l1", 20, true),
            item("l2", 10, true),
            item("t1", startOfToday + 30),
            item("t2", startOfToday + 20),
            item("t3", startOfToday + 10),
            item("e1", 20),
            item("e2", 10),
        ],
        now
    );
    const view = (gs: RecencyGroup<{ id: string }>[]) => gs.map((g) => [g.key, g.items.map((i) => i.id)]);

    it("pageGroups cuts across groups in order", () => {
        expect(view(pageGroups(groups, 4))).toEqual([
            ["live", ["l1", "l2"]],
            ["today", ["t1", "t2"]],
        ]);
        expect(view(pageGroups(groups, 60))).toEqual(view(groups));
    });

    it("pageGroups keeps a group's full count", () => {
        const paged = pageGroups(groups, 3);
        expect(paged.map((g) => [g.key, g.items.length, g.total])).toEqual([
            ["live", 2, 2],
            ["today", 1, 3],
        ]);
    });

    it("pageGroups drops a group with no rendered item", () => {
        expect(pageGroups(groups, 2).map((g) => g.key)).toEqual(["live"]);
        expect(pageGroups(groups, 0)).toEqual([]);
    });

    it("pageFeed keeps the newest count events", () => {
        const list = overlayLive(
            [
                mk({ id: "a", events: [ev("started", 10), ev("asked", 40)] }),
                mk({ id: "b", transcriptpath: "/b.jsonl", events: [ev("started", 20), ev("committed", 30)] }),
            ],
            []
        );
        const feed = mergedFeed(list);
        expect(pageFeed(feed, 3).map((e) => e.ts)).toEqual([40, 30, 20]);
        expect(pageFeed(feed, 200)).toHaveLength(4);
    });
});
