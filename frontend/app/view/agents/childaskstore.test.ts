// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { waveEventSubscribeSingle } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { bindChildAsks, setupChildAskSubscription } from "./childaskstore";

vi.mock("@/app/store/wps", () => ({ waveEventSubscribeSingle: vi.fn() }));
vi.mock("@/app/store/wshclientapi", () => ({ RpcApi: { DagAsksCommand: vi.fn() } }));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));

function fireChildAskEvent() {
    const sub = vi
        .mocked(waveEventSubscribeSingle)
        .mock.calls.map(([request]) => request)
        .find((request) => request.eventType === "dag:child-ask");
    sub!.handler({ event: "dag:child-ask" } as WaveEvent);
}

const refreshedRuns = () => vi.mocked(RpcApi.DagAsksCommand).mock.calls.map(([, data]) => data.runid);

describe("bindChildAsks", () => {
    beforeAll(() => setupChildAskSubscription());

    beforeEach(() => {
        vi.mocked(RpcApi.DagAsksCommand).mockReset();
        vi.mocked(RpcApi.DagAsksCommand).mockResolvedValue({ asks: [] });
    });

    it("keeps refreshing a run until its last binder unbinds", () => {
        const unbindCard = bindChildAsks("ch-1", "run-1");
        const unbindRail = bindChildAsks("ch-1", "run-1");

        unbindCard();
        vi.mocked(RpcApi.DagAsksCommand).mockClear();
        fireChildAskEvent();
        expect(refreshedRuns()).toEqual(["run-1"]);

        unbindRail();
        vi.mocked(RpcApi.DagAsksCommand).mockClear();
        fireChildAskEvent();
        expect(refreshedRuns()).toEqual([]);
    });
});
