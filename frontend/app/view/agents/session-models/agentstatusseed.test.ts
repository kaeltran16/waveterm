// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { atoms } from "@/app/store/global-atoms";
import { globalStore } from "@/app/store/jotaiStore";
import * as WOS from "@/app/store/wos";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { atom, type PrimitiveAtom } from "jotai";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { getAgentStatusAtom, seededOrefsAtom, setupAgentStatusSubscription } from "./agentstatusstore";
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
