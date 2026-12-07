// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { atoms } from "@/app/store/global-atoms";
import { globalStore } from "@/app/store/jotaiStore";
import * as WOS from "@/app/store/wos";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { atom, type PrimitiveAtom } from "jotai";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
    getAgentStatusAtom,
    isPromptBoundary,
    mergeAgentStatusData,
    normalizeAgentUsage,
    seedAgentStatus,
    seededOrefsAtom,
    setupAgentStatusSubscription,
} from "./agentstatusstore";
import { loadCockpitSeed, loadedTabIdsAtom, setupLoadedTabsSubscription, watchFocusJoins } from "./loadedtabsstore";

vi.mock("@/app/store/wps", () => ({ waveEventSubscribeSingle: vi.fn() }));
vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: { EventReadHistoryCommand: vi.fn(), GetCockpitSeedCommand: vi.fn() },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));
vi.mock("@/app/store/global-atoms", async () => ({ atoms: { workspace: (await import("jotai")).atom(null) } }));
vi.mock("@/app/store/wos", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/store/wos")>()),
    getObjectValue: vi.fn(),
    loadAndPinWaveObject: vi.fn(),
}));

// the mock above makes the workspace atom writable; its real type is read-only
const workspaceAtom = atoms.workspace as unknown as PrimitiveAtom<Workspace>;

function status(over: Partial<AgentStatusData>): AgentStatusData {
    return { oref: "block:uuid-1", state: "working", ts: 1, ...over };
}

describe("normalizeAgentUsage", () => {
    it("keeps Claude used percentages unchanged", () => {
        expect(normalizeAgentUsage("claude", { contextpct: 30, fivehourpct: 40, weekpct: 50 })).toEqual({
            contextpct: 30,
            fivehourpct: 40,
            weekpct: 50,
        });
    });

    it("converts Codex remaining percentages to used percentages", () => {
        expect(normalizeAgentUsage("codex", { contextpct: 100, fivehourpct: 75, weekpct: 0 })).toEqual({
            contextpct: 0,
            fivehourpct: 25,
            weekpct: 100,
        });
    });
});

describe("mergeAgentStatusData", () => {
    it("passes the first event through unchanged", () => {
        const ev = status({ title: "fix the bug", agent: "claude", model: "sonnet" });
        expect(mergeAgentStatusData(null, ev)).toEqual(ev);
    });

    it("retains the title when a state event omits it (the ask/notification flicker)", () => {
        const prev = status({ state: "working", title: "fix the bug", agent: "claude", ts: 1 });
        const asking = status({ state: "asking", ts: 2 }); // AskUserQuestion event: no title
        const merged = mergeAgentStatusData(prev, asking);
        expect(merged.title).toBe("fix the bug");
        expect(merged.state).toBe("asking");
        expect(merged.ts).toBe(2);
    });

    it("a newer explicit title replaces the retained one", () => {
        const prev = status({ title: "old title", ts: 1 });
        const next = status({ title: "new title", ts: 2 });
        expect(mergeAgentStatusData(prev, next).title).toBe("new title");
    });

    it("retains the model across title-less events but clears the transient detail", () => {
        const prev = status({
            title: "t",
            model: "sonnet",
            detail: "editing foo.go",
            transcriptpath: "T",
            sessionid: "s1",
            ts: 1,
        });
        const merged = mergeAgentStatusData(prev, status({ state: "waiting", ts: 2 }));
        expect(merged.model).toBe("sonnet");
        expect(merged.transcriptpath).toBe("T");
        expect(merged.sessionid).toBe("s1");
        expect(merged.detail).toBeUndefined();
    });

    it("a title-less stream never invents a title out of nothing", () => {
        const ev = status({ state: "idle", ts: 9 });
        expect(mergeAgentStatusData(null, ev).title).toBeUndefined();
    });

    it("holds the label steady across a full working→asking→working turn", () => {
        let cur: AgentStatusData | null = null;
        const events = [
            status({ state: "working", title: "fix the bug", agent: "claude", ts: 1 }),
            status({ state: "asking", ts: 2 }),
            status({ state: "working", detail: "editing foo.go", title: "fix the bug", ts: 3 }),
        ];
        for (const ev of events) {
            cur = mergeAgentStatusData(cur, ev);
        }
        expect(cur?.title).toBe("fix the bug");
        expect(cur?.state).toBe("working");
    });
});

describe("seedAgentStatus", () => {
    it("fills an empty atom from the block's retained last event", () => {
        expect(seedAgentStatus(null, status({ state: "working", title: "t" }))).toEqual(
            status({ state: "working", title: "t" })
        );
    });
    it("never replaces a live event that arrived before the read returned", () => {
        const live = status({ state: "asking", ts: 9 });
        expect(seedAgentStatus(live, status({ state: "working", ts: 1 }))).toBe(live);
    });
    it("seeds nothing from a missing or stateless event", () => {
        expect(seedAgentStatus(null, undefined)).toBeNull();
        expect(seedAgentStatus(null, status({ state: "" }))).toBeNull();
    });
});

describe("isPromptBoundary", () => {
    // the states a run of reports passes through, and which of them land on a prompt boundary
    const boundaries = (states: string[]) =>
        states.map((next, i) => isPromptBoundary(i === 0 ? undefined : states[i - 1], next));

    it("is an idle report: a settled turn, a picker's choice applied, a new session", () => {
        expect(isPromptBoundary("working", "idle")).toBe(true);
        expect(isPromptBoundary("idle", "idle")).toBe(true);
        expect(isPromptBoundary(undefined, "idle")).toBe(true);
    });
    it("is a working report after a state that was not working: a new prompt", () => {
        expect(isPromptBoundary("idle", "working")).toBe(true);
        expect(isPromptBoundary("asking", "working")).toBe(true);
        expect(isPromptBoundary(undefined, "working")).toBe(true);
    });
    it("is no working report mid-turn (a tool start, a message end)", () => {
        expect(isPromptBoundary("working", "working")).toBe(false);
        expect(boundaries(["idle", "working", "working", "working", "idle"])).toEqual([true, true, false, false, true]);
    });
    it("is no asking report", () => {
        expect(isPromptBoundary("working", "asking")).toBe(false);
    });
});

describe("retained status seeding", () => {
    beforeAll(() => setupAgentStatusSubscription());

    it("settles an oref whose read found a status", async () => {
        vi.mocked(RpcApi.EventReadHistoryCommand).mockResolvedValueOnce([
            { data: { oref: "block:a", state: "working", ts: 1 } },
        ] as any);
        getAgentStatusAtom("block:a");
        await vi.waitFor(() => expect(globalStore.get(seededOrefsAtom).has("block:a")).toBe(true));
        expect(globalStore.get(getAgentStatusAtom("block:a"))?.state).toBe("working");
    });

    it("settles an oref whose read failed, so the roster gate cannot hang on it", async () => {
        vi.mocked(RpcApi.EventReadHistoryCommand).mockRejectedValueOnce(new Error("EC-TIME"));
        getAgentStatusAtom("block:b");
        await vi.waitFor(() => expect(globalStore.get(seededOrefsAtom).has("block:b")).toBe(true));
        expect(globalStore.get(getAgentStatusAtom("block:b"))).toBeNull();
    });
});

describe("boot from the cockpit seed", () => {
    const tabIds = ["t-live", "t-dead", "t-term", "t-quiet"];

    beforeAll(async () => {
        setupAgentStatusSubscription();
        setupLoadedTabsSubscription();
        globalStore.set(workspaceAtom, { oid: "ws1", tabids: tabIds } as Workspace);
        vi.mocked(RpcApi.GetCockpitSeedCommand).mockResolvedValueOnce({
            tabids: ["t-live", "t-term"],
            blockorefs: ["block:live", "block:term"],
            statuses: [{ oref: "block:live", state: "working", ts: 5 }],
        });
        vi.mocked(RpcApi.EventReadHistoryCommand).mockClear();
        vi.mocked(WOS.getObjectValue).mockClear();
        await loadCockpitSeed("ws1", tabIds);
    });

    it("loads only the seed's tabs and reads no retained status for their blocks", () => {
        expect(globalStore.get(loadedTabIdsAtom)).toEqual(["t-live", "t-term"]);
        expect(vi.mocked(WOS.getObjectValue).mock.calls.map((c) => c[0])).toEqual(["tab:t-live", "tab:t-term"]);
        expect(globalStore.get(getAgentStatusAtom("block:live"))?.state).toBe("working");
        expect(globalStore.get(getAgentStatusAtom("block:term"))).toBeNull();
        expect(globalStore.get(seededOrefsAtom).has("block:term")).toBe(true);
        expect(RpcApi.EventReadHistoryCommand).not.toHaveBeenCalled();
    });

    it("joins the tab a focus names", () => {
        const focusAtom = atom<string | undefined>(undefined) as PrimitiveAtom<string | undefined>;
        const stop = watchFocusJoins(focusAtom);
        globalStore.set(focusAtom, "t-dead");
        stop();
        expect(globalStore.get(loadedTabIdsAtom)).toContain("t-dead");
    });

    it("joins the tab of a block that reports a status", async () => {
        vi.mocked(WOS.loadAndPinWaveObject).mockResolvedValueOnce({ oid: "quiet", parentoref: "tab:t-quiet" } as Block);
        const subs = vi
            .mocked(waveEventSubscribeSingle)
            .mock.calls.map((c) => c[0])
            .filter((sub) => sub.eventType === "agent:status");
        for (const sub of subs) {
            sub.handler({ event: "agent:status", data: { oref: "block:quiet", state: "idle", ts: 6 } } as WaveEvent);
        }
        await vi.waitFor(() => expect(globalStore.get(loadedTabIdsAtom)).toContain("t-quiet"));
    });
});
