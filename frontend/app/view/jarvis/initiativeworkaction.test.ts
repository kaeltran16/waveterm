// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { launchAgent } from "@/app/cockpit/cockpit-actions";
import { pushToast } from "@/app/cockpit/notificationstore";
import { globalStore } from "@/app/store/jotaiStore";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { atom } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { workOnInitiative } from "./initiativeworkaction";
import { openTarget } from "./openref";

vi.mock("@/app/cockpit/cockpit-actions", () => ({ launchAgent: vi.fn() }));
vi.mock("@/app/cockpit/notificationstore", () => ({ pushToast: vi.fn() }));
vi.mock("./openref", () => ({ openTarget: vi.fn() }));
vi.mock("@/app/view/agents/projectsstore", async () => {
    const { atom } = await import("jotai");
    return { projectsAtom: atom({ waveterm: { path: "C:/src/waveterm" } }) };
});

const TARGET = { oref: "effort:e-1", title: "Conductor mode", project: "waveterm" };

const agentsAtom = atom<AgentVM[]>([]);
const model = { agentsAtom } as unknown as AgentsViewModel;

// the booting row the roster overlays for a launch, which carries no initiative
const booting = (id: string) => ({ id, name: "Conductor mode", state: "working" }) as AgentVM;

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe("workOnInitiative", () => {
    beforeEach(() => {
        vi.mocked(launchAgent).mockReset();
        vi.mocked(openTarget).mockReset();
        vi.mocked(pushToast).mockReset();
        globalStore.set(agentsAtom, []);
    });

    it("does not launch a second agent while the first launch is unresolved", async () => {
        const launch = deferred<string>();
        vi.mocked(launchAgent).mockReturnValue(launch.promise);

        const first = workOnInitiative(model, TARGET);
        await workOnInitiative(model, TARGET);
        launch.resolve("tab-1");
        await first;

        expect(launchAgent).toHaveBeenCalledTimes(1);
    });

    it("goes to the launched tab while the roster lists it only as booting", async () => {
        vi.mocked(launchAgent).mockResolvedValue("tab-1");
        await workOnInitiative(model, TARGET);
        globalStore.set(agentsAtom, [booting("tab-1")]);

        await workOnInitiative(model, TARGET);

        expect(launchAgent).toHaveBeenCalledTimes(1);
        expect(openTarget).toHaveBeenCalledWith(model, { kind: "agent", tabId: "tab-1" });
    });

    it("names the initiative and where to pick its project when it has none", async () => {
        await workOnInitiative(model, { ...TARGET, oref: "effort:e-2", title: "Detector work", project: undefined });

        expect(launchAgent).not.toHaveBeenCalled();
        const toast = vi.mocked(pushToast).mock.calls[0][0];
        const text = `${toast.title} ${toast.message}`;
        expect(text).toContain("Detector work");
        expect(text).toContain("... > Move to project");
    });

    it.each([
        ["the launch failed", (l: ReturnType<typeof deferred<string>>) => l.reject(new Error("no workspace"))],
        [
            "the launched tab closed before the roster listed it",
            (l: ReturnType<typeof deferred<string>>) => l.resolve("tab-1"),
        ],
    ])("starts again once %s", async (_name, settle) => {
        const launch = deferred<string>();
        vi.mocked(launchAgent).mockReturnValueOnce(launch.promise).mockResolvedValueOnce("tab-2");

        const first = workOnInitiative(model, TARGET);
        settle(launch);
        await first;
        await workOnInitiative(model, TARGET);

        expect(launchAgent).toHaveBeenCalledTimes(2);
    });
});
