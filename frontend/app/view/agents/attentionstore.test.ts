import { globalStore } from "@/app/store/jotaiStore";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attentionAtom, loadAttention, reloadAttentionOnEvents, taskbarSignal } from "./attentionstore";

vi.mock("@/app/store/wps", () => ({ waveEventSubscribeSingle: vi.fn() }));
vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: { GetAttentionCommand: vi.fn() },
}));

const item = (over: Partial<AttentionItem>): AttentionItem =>
    ({ kind: "ask", key: "k", source: "s", text: "t", action: "Answer", waitingsince: 0, ...over }) as AttentionItem;

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

describe("loadAttention", () => {
    beforeEach(() => {
        vi.mocked(RpcApi.GetAttentionCommand).mockReset();
        globalStore.set(attentionAtom, []);
    });

    it("ignores an older response that finishes after a newer load", async () => {
        const older = deferred<{ items: AttentionItem[] }>();
        const newer = deferred<{ items: AttentionItem[] }>();
        vi.mocked(RpcApi.GetAttentionCommand).mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);

        const olderLoad = loadAttention();
        const newerLoad = loadAttention();
        newer.resolve({ items: [item({ key: "newer" })] });
        await newerLoad;
        older.resolve({ items: [item({ key: "older" })] });
        await olderLoad;

        expect(globalStore.get(attentionAtom).map((entry) => entry.key)).toEqual(["newer"]);
    });
});

describe("taskbarSignal", () => {
    it("flashes for an item that was not in the previous list while Arc is unfocused", () => {
        expect(taskbarSignal([item({ key: "a" })], [item({ key: "a" }), item({ key: "b" })], false)).toBe("flash");
    });

    it("flashes when an item is replaced by another, though the count is unchanged", () => {
        expect(taskbarSignal([item({ key: "a" })], [item({ key: "b" })], false)).toBe("flash");
    });

    it("does not flash again for an item it already flashed for", () => {
        expect(taskbarSignal([item({ key: "a" })], [item({ key: "a" })], false)).toBeNull();
    });

    it("does not flash while Arc has focus", () => {
        expect(taskbarSignal([], [item({ key: "a" })], true)).toBeNull();
    });

    it("clears once the list empties, and only then", () => {
        expect(taskbarSignal([item({ key: "a" })], [], false)).toBe("clear");
        expect(taskbarSignal([], [], false)).toBeNull();
    });
});

describe("reloadAttentionOnEvents", () => {
    const loads = () => vi.mocked(RpcApi.GetAttentionCommand).mock.calls.length;
    const unsubscribed = vi.fn();
    const fire = (eventType: string) =>
        vi
            .mocked(waveEventSubscribeSingle)
            .mock.calls.filter(([s]) => s.eventType === eventType)
            .forEach(([s]) => s.handler({ event: eventType } as never));
    let stop: () => void;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.mocked(RpcApi.GetAttentionCommand).mockReset().mockResolvedValue({ items: [] });
        vi.mocked(waveEventSubscribeSingle).mockReset().mockReturnValue(unsubscribed.mockReset());
        stop = reloadAttentionOnEvents();
    });
    afterEach(() => {
        stop();
        vi.useRealTimers();
    });

    it.each(["agent:permission", "agent:ask", "run:event", "blockclose"])("reloads at once on %s", (eventType) => {
        fire(eventType);
        expect(loads()).toBe(1);
    });

    it("reloads at most once a second through a burst, and once more after it", () => {
        for (let ms = 0; ms < 2_500; ms += 100) {
            fire(ms % 200 === 0 ? "run:event" : "agent:ask");
            vi.advanceTimersByTime(100);
        }
        expect(loads()).toBe(3);
        vi.advanceTimersByTime(5_000);
        expect(loads()).toBe(4);
    });

    it("stops with its reader, a reload it still owes included", () => {
        fire("run:event");
        fire("run:event");
        stop();
        vi.advanceTimersByTime(5_000);
        expect(loads()).toBe(1);
        expect(unsubscribed).toHaveBeenCalledTimes(4);
    });
});
