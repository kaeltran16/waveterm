// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { launchAgent } from "@/app/cockpit/cockpit-actions";
import { globalStore } from "@/app/store/jotaiStore";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { atom } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fixLand, landFixPrompt } from "./landfix";
import { FINAL_FAILED_HOLD } from "./landhold";
import { openTarget } from "./openref";

const reload = vi.fn();
vi.mock("@/app/store/wos", () => ({
    makeORef: (otype: string, oid: string) => `${otype}:${oid}`,
    reloadWaveObject: (oref: string) => reload(oref),
}));
vi.mock("@/app/cockpit/cockpit-actions", () => ({ launchAgent: vi.fn() }));
vi.mock("./initiativeworkaction", () => ({
    briefLaunchCommand: () => ({ runtime: "claude", startupCommand: "claude" }),
}));
vi.mock("./openref", () => ({ openTarget: vi.fn() }));

const runOf = (id: string, reason: string) =>
    ({
        id,
        title: "Memory tab",
        goal: "build it",
        channeloid: "ch1",
        basebranch: "main",
        projectpath: "C:/src/wave",
        landpath: "C:/arc-wt/r1",
        land: { state: "held", reason },
    }) as Run;

const agentsAtom = atom<AgentVM[]>([]);
const model = { agentsAtom } as unknown as AgentsViewModel;

describe("landFixPrompt", () => {
    // forcing is the human's call, so it is offered only where a plain land can never pass
    it.each([
        [FINAL_FAILED_HOLD, true],
        ["the merge conflicts with main in pkg/x.go", false],
    ])("held by %s: names the run, its tree and the reason, forced %s", (reason, forced) => {
        const prompt = landFixPrompt(runOf("r1", reason));
        for (const value of [reason, "wave/r1", "main", "C:/arc-wt/r1", "C:/src/wave", "wsh runs land r1"]) {
            expect(prompt).toContain(value);
        }
        expect(prompt.includes("wsh runs land r1 --force")).toBe(forced);
    });
});

describe("fixLand", () => {
    beforeEach(() => {
        vi.mocked(launchAgent).mockReset();
        vi.mocked(openTarget).mockReset();
        globalStore.set(agentsAtom, []);
        reload.mockImplementation(async (oref: string) =>
            oref.startsWith("channel:") ? { name: "waveterm" } : runOf(oref.slice("run:".length), FINAL_FAILED_HOLD)
        );
    });

    it("starts in the run's project, and a second press goes to that agent while it is open", async () => {
        vi.mocked(launchAgent).mockResolvedValue("tab-1");
        await fixLand(model, "open");
        expect(launchAgent).toHaveBeenCalledWith(
            model,
            expect.objectContaining({ projectPath: "C:/src/wave", projectName: "waveterm", label: "Land: Memory tab" })
        );
        globalStore.set(agentsAtom, [{ id: "tab-1" } as AgentVM]);
        await fixLand(model, "open");
        expect(launchAgent).toHaveBeenCalledTimes(1);
        expect(openTarget).toHaveBeenCalledWith(model, { kind: "agent", tabId: "tab-1" });

        globalStore.set(agentsAtom, []);
        await fixLand(model, "open");
        expect(launchAgent).toHaveBeenCalledTimes(2);
    });

    it("throws a refused launch, and the next press tries again", async () => {
        vi.mocked(launchAgent).mockRejectedValueOnce(new Error("no active workspace"));
        await expect(fixLand(model, "refused")).rejects.toThrow("no active workspace");
        vi.mocked(launchAgent).mockResolvedValue("tab-2");
        await fixLand(model, "refused");
        expect(launchAgent).toHaveBeenCalledTimes(2);
    });
});
