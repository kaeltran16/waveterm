// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listed = vi.hoisted(() => ({ agents: [] as BackgroundAgentData[], calls: 0, fail: false }));

vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: {
        GetBackgroundAgentsCommand: vi.fn(async () => {
            listed.calls++;
            if (listed.fail) {
                throw new Error("listing failed");
            }
            // a fresh array of fresh objects each call, as the RPC decode produces
            return { agents: listed.agents.map((a) => ({ ...a })) };
        }),
    },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));
vi.mock("@/app/view/jarvis/petstore", () => ({ pushPetEvent: vi.fn() }));

import { pushPetEvent } from "@/app/view/jarvis/petstore";
import { loadBackgroundAgents, pollBackgroundAgents } from "./backgroundagentsstore";

function bg(sessionid: string, state: string): BackgroundAgentData {
    return { sessionid, cwd: "C:\\proj", kind: "background", name: "task", state, startedts: 1000 };
}

describe("loadBackgroundAgents", () => {
    const finished = () => vi.mocked(pushPetEvent).mock.calls.map(([ev]) => ev.text);

    beforeEach(async () => {
        listed.agents = [];
        listed.fail = false;
        await loadBackgroundAgents();
        vi.mocked(pushPetEvent).mockClear();
    });

    it("tells the pet when a background agent leaves the listing", async () => {
        listed.agents = [bg("s1", "working")];
        await loadBackgroundAgents();
        expect(finished()).toEqual([]);
        listed.agents = [];
        await loadBackgroundAgents();
        expect(finished()).toEqual(["task finished"]);
    });

    it("keeps the last listing through a failed load, so the failure reads as no finish", async () => {
        listed.agents = [bg("s1", "working")];
        await loadBackgroundAgents();
        listed.fail = true;
        await loadBackgroundAgents();
        expect(finished()).toEqual([]);
        listed.fail = false;
        listed.agents = [];
        await loadBackgroundAgents();
        expect(finished()).toEqual(["task finished"]);
    });
});

describe("pollBackgroundAgents", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("does not list while the window is hidden", async () => {
        vi.stubGlobal("document", { hidden: true });
        listed.calls = 0;
        await pollBackgroundAgents();
        expect(listed.calls).toBe(0);
    });

    it("lists while the window is visible", async () => {
        vi.stubGlobal("document", { hidden: false });
        listed.calls = 0;
        await pollBackgroundAgents();
        expect(listed.calls).toBe(1);
    });
});
