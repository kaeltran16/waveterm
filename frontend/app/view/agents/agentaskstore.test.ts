import { globalStore } from "@/app/store/jotaiStore";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAgentAskAtom, sentAskIdsAtom, setupAgentAskSubscription } from "./agentaskstore";
import { attentionAtom } from "./attentionstore";

vi.mock("@/app/store/wps", () => ({ waveEventSubscribeSingle: vi.fn() }));
vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: { GetAttentionCommand: vi.fn(), EventReadHistoryCommand: vi.fn() },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));

const staleAttention = {
    kind: "ask",
    key: "ask:block:worker",
    source: "worker",
    text: "Waiting on your reply",
    action: "Answer",
    waitingsince: 1,
} as AttentionItem;

describe("agent ask events", () => {
    beforeAll(() => setupAgentAskSubscription());

    beforeEach(() => {
        vi.mocked(RpcApi.GetAttentionCommand).mockReset();
        globalStore.set(attentionAtom, [staleAttention]);
    });

    it("refreshes cockpit attention when an ask is cleared", async () => {
        vi.mocked(RpcApi.GetAttentionCommand).mockResolvedValue({ items: [] });
        const subscription = vi
            .mocked(waveEventSubscribeSingle)
            .mock.calls.map(([request]) => request)
            .find((request) => request.eventType === "agent:ask");
        expect(subscription).toBeDefined();

        subscription!.handler({
            data: { oref: "block:worker", askid: "ask-1", cleared: true },
        } as WaveEvent);

        await vi.waitFor(() => expect(globalStore.get(attentionAtom)).toEqual([]));
    });

    it("does not clear a replacement ask with an older ask id", () => {
        vi.mocked(RpcApi.GetAttentionCommand).mockResolvedValue({ items: [] });
        const subscription = vi
            .mocked(waveEventSubscribeSingle)
            .mock.calls.map(([request]) => request)
            .find((request) => request.eventType === "agent:ask");
        expect(subscription).toBeDefined();
        const replacement = { oref: "block:worker", askid: "ask-b", cleared: false } as AgentAskData;

        subscription!.handler({ data: replacement } as WaveEvent);
        subscription!.handler({
            data: { oref: "block:worker", askid: "ask-a", cleared: true },
        } as WaveEvent);

        expect(globalStore.get(getAgentAskAtom("block:worker"))).toEqual(replacement);
    });

    // A restored ask keeps its original id, so the submit lock taken when the answer was sent would
    // otherwise leave the answer bar stuck on "Answered" with no way to answer the question again.
    it("releases the submit lock when an unanswered ask comes back", () => {
        vi.mocked(RpcApi.GetAttentionCommand).mockResolvedValue({ items: [] });
        globalStore.set(sentAskIdsAtom, new Set(["ask-1"]));
        const subscription = vi
            .mocked(waveEventSubscribeSingle)
            .mock.calls.map(([request]) => request)
            .find((request) => request.eventType === "agent:ask");

        subscription!.handler({
            data: {
                oref: "block:worker",
                askid: "ask-1",
                cleared: false,
                note: "answer was sent but never confirmed",
            },
        } as WaveEvent);

        expect(globalStore.get(sentAskIdsAtom).has("ask-1")).toBe(false);
    });

    // without a note the raise is the original ask redelivered (persisted event, reconnect); releasing
    // the lock there would re-open the answer bar on an answer that is still on its way
    it("keeps the submit lock on a raise with no note", () => {
        vi.mocked(RpcApi.GetAttentionCommand).mockResolvedValue({ items: [] });
        globalStore.set(sentAskIdsAtom, new Set(["ask-2"]));
        const subscription = vi
            .mocked(waveEventSubscribeSingle)
            .mock.calls.map(([request]) => request)
            .find((request) => request.eventType === "agent:ask");

        subscription!.handler({
            data: { oref: "block:worker", askid: "ask-2", cleared: false },
        } as WaveEvent);

        expect(globalStore.get(sentAskIdsAtom).has("ask-2")).toBe(true);
    });

    it("drops the submit lock once the agent clears the ask", () => {
        vi.mocked(RpcApi.GetAttentionCommand).mockResolvedValue({ items: [] });
        globalStore.set(sentAskIdsAtom, new Set(["ask-3"]));
        const subscription = vi
            .mocked(waveEventSubscribeSingle)
            .mock.calls.map(([request]) => request)
            .find((request) => request.eventType === "agent:ask");

        subscription!.handler({
            data: { oref: "block:worker", askid: "ask-3", cleared: true },
        } as WaveEvent);

        expect(globalStore.get(sentAskIdsAtom).has("ask-3")).toBe(false);
    });

    it("refreshes cockpit attention when an agent block closes", async () => {
        vi.mocked(RpcApi.GetAttentionCommand).mockResolvedValue({ items: [] });
        const subscription = vi
            .mocked(waveEventSubscribeSingle)
            .mock.calls.map(([request]) => request)
            .find((request) => request.eventType === "blockclose");
        expect(subscription).toBeDefined();

        subscription!.handler({ data: "worker" } as WaveEvent);

        await vi.waitFor(() => expect(globalStore.get(attentionAtom)).toEqual([]));
    });
});

describe("retained ask after a reload", () => {
    const raise = (oref: string, askid: string) =>
        ({ oref, askid, ts: 1, questions: [{ question: "A or B?" }] }) as AgentAskData;
    const clear = (oref: string, askid: string) => ({ oref, askid, cleared: true }) as AgentAskData;

    // a read the test settles itself, so a live event can land on either side of it
    const pendingRead = () => {
        let resolve: (events: WaveEvent[]) => void;
        vi.mocked(RpcApi.EventReadHistoryCommand).mockReturnValueOnce(new Promise((r) => (resolve = r)));
        return async (data: AgentAskData) => {
            resolve([{ event: "agent:ask", data } as WaveEvent]);
            await new Promise((r) => setTimeout(r));
        };
    };
    const live = (data: AgentAskData) =>
        vi
            .mocked(waveEventSubscribeSingle)
            .mock.calls.map(([request]) => request)
            .find((request) => request.eventType === "agent:ask")!
            .handler({ event: "agent:ask", data } as WaveEvent);

    beforeAll(() => setupAgentAskSubscription());
    beforeEach(() => {
        vi.mocked(RpcApi.GetAttentionCommand).mockResolvedValue({ items: [] });
        vi.mocked(RpcApi.EventReadHistoryCommand).mockReset();
    });

    it.each([
        ["restores a raise", raise("block:r1", "a"), raise("block:r1", "a")],
        ["restores nothing from a clear", clear("block:r2", "a"), null],
    ])("%s", async (_name, retained, want) => {
        const settle = pendingRead();
        const askAtom = getAgentAskAtom(retained.oref);
        await settle(retained);
        expect(RpcApi.EventReadHistoryCommand).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ event: "agent:ask", scope: retained.oref })
        );
        expect(globalStore.get(askAtom)).toEqual(want);
    });

    it.each([
        ["a raise", raise("block:l1", "new"), raise("block:l1", "new")],
        // the read was answered before the clear was published: its raise is already closed
        ["a clear", clear("block:l2", "old"), null],
    ])("keeps %s that arrived live before the read returned", async (_name, event, want) => {
        const settle = pendingRead();
        const askAtom = getAgentAskAtom(event.oref);
        live(event);
        await settle(raise(event.oref, "old"));
        expect(globalStore.get(askAtom)).toEqual(want);
    });

    it.each([
        ["a newer raise", raise("block:s1", "new"), raise("block:s1", "new")],
        ["its clear", clear("block:s2", "old"), null],
    ])("gives way to %s that arrives after the read", async (_name, event, want) => {
        const settle = pendingRead();
        const askAtom = getAgentAskAtom(event.oref);
        await settle(raise(event.oref, "old"));
        live(event);
        expect(globalStore.get(askAtom)).toEqual(want);
    });

    it("keeps the submit lock of a restored ask whose answer was sent", async () => {
        globalStore.set(sentAskIdsAtom, new Set(["sent"]));
        const settle = pendingRead();
        getAgentAskAtom("block:lock");
        await settle(raise("block:lock", "sent"));
        expect(globalStore.get(getAgentAskAtom("block:lock"))?.askid).toBe("sent");
        expect(globalStore.get(sentAskIdsAtom).has("sent")).toBe(true);
    });
});
