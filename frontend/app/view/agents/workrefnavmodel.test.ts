// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";

const openTarget = vi.fn();
vi.mock("@/app/view/jarvis/openref", () => ({ openTarget: (...a: any[]) => openTarget(...a) }));

import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom } from "jotai";
import type { AgentsViewModel, SurfaceKey } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import { cockpitViewAtomFor, cockpitZoomAtom, sessionSightAtom } from "./cockpitsessionstore";
import { devMockEffortsAtom } from "./devmock";
import type { Lineage, RunInfo } from "./runlineage";
import { treeFoldsAtom } from "./runlineagestore";
import { openWorkRef } from "./workrefnav";
import { cockpitTileOf, workRowOf } from "./workrefnavmodel";

const EFFORT = {
    oref: "effort:e-1",
    title: "Initiative",
    status: "active",
    done: 0,
    total: 0,
    autonomy: { state: "running", conductor: "tab:cond" },
} as EffortSummary;
const CONDUCTORS = { cond: EFFORT };

const agent = (id: string, extra: Partial<AgentVM> = {}): AgentVM => ({
    id,
    name: id,
    task: "",
    state: "working",
    agent: "claude",
    blockId: `block-${id}`,
    ...extra,
});
const dag = (runId: string, status: string) =>
    ({ oid: `dag-${runId}`, runid: runId, tasks: [{ id: "t-1", state: status }], status }) as TaskGroup;
const live = (runId: string, extra: Partial<RunInfo> = {}): RunInfo => ({
    runId,
    channelId: "ch",
    title: runId,
    project: "waveterm",
    conductorEffort: "e-1",
    dag: dag(runId, "running"),
    ...extra,
});
const landed = (runId: string): RunInfo =>
    live(runId, { status: "done", land: { state: "landed" } as RunLand, dag: dag(runId, "done") });

// a conductor with a live run and a landed one, a user's own run, a quick run's agent, and an agent the conductor
// started
const ROSTER = [
    agent("cond"),
    agent("lead1"),
    agent("lead2", { state: "idle" }),
    agent("ulead"),
    agent("quick", { runId: "run-q" }),
    agent("started", { parentTabId: "cond" }),
    agent("solo"),
];
const LINEAGE: Lineage = {
    roles: {
        lead1: { kind: "lead", runId: "run-1" },
        lead2: { kind: "lead", runId: "run-2" },
        ulead: { kind: "lead", runId: "run-3" },
    },
    runs: {
        "run-1": live("run-1"),
        "run-2": landed("run-2"),
        "run-3": live("run-3", { conductorEffort: undefined }),
    },
};

const runRef = (id: string): ChunkWorkRef => ({ kind: "run", oref: `run:${id}`, ts: 1 });
const agentRef = (id: string): ChunkWorkRef => ({ kind: "agent", oref: `agent:${id}`, ts: 1 });

describe("workRowOf", () => {
    it.each([
        {
            name: "a conductor's live run opens its lead under the conductor",
            ref: runRef("run-1"),
            want: { kind: "row", agentId: "lead1", reveal: { conductorId: "cond", landed: false } },
        },
        {
            name: "a conductor's landed run opens its lead in the landed fold",
            ref: runRef("run-2"),
            want: { kind: "row", agentId: "lead2", reveal: { conductorId: "cond", landed: true } },
        },
        {
            name: "a run no conductor started opens its lead where it is",
            ref: runRef("run-3"),
            want: { kind: "row", agentId: "ulead", reveal: null },
        },
        {
            name: "a quick run opens its agent",
            ref: runRef("run-q"),
            want: { kind: "row", agentId: "quick", reveal: null },
        },
        {
            name: "a run with no lead and no agent in the roster goes to the router",
            ref: runRef("run-gone"),
            want: { kind: "router", target: { kind: "run", runId: "run-gone" } },
        },
        {
            name: "an agent in the roster opens its row",
            ref: agentRef("solo"),
            want: { kind: "row", agentId: "solo", reveal: null },
        },
        {
            name: "an agent the conductor started opens under the conductor",
            ref: agentRef("started"),
            want: { kind: "row", agentId: "started", reveal: { conductorId: "cond", landed: false } },
        },
        {
            name: "an agent not in the roster goes to the router",
            ref: agentRef("gone"),
            want: { kind: "router", target: { kind: "agent", tabId: "gone" } },
        },
    ])("$name", ({ ref, want }) => {
        expect(workRowOf(ref, LINEAGE, ROSTER, CONDUCTORS)).toEqual(want);
    });

    it("names no conductor while the conductor's tab is not in the roster", () => {
        const roster = ROSTER.filter((a) => a.id !== "cond");
        expect(workRowOf(runRef("run-2"), LINEAGE, roster, CONDUCTORS)).toEqual({
            kind: "row",
            agentId: "lead2",
            reveal: null,
        });
    });
});

describe("cockpitTileOf", () => {
    const view = { sessions: [{ agent: agent("tiled") }], idle: [{ agent: agent("dismissed") }] };
    it.each([
        ["a board tile", "tiled", "board"],
        ["an Idle-line session", "dismissed", "idle"],
        ["no Cockpit session", "solo", null],
    ])("names %s", (_, id, want) => {
        expect(cockpitTileOf(view, id)).toBe(want);
    });
});

describe("openWorkRef", () => {
    const CLOSED = {
        collapsed: new Set(["cond"]),
        doneOpen: new Map(),
        queuedOpen: new Set<string>(),
        extrasOpen: new Set<string>(),
        landedOpen: new Set<string>(),
    };

    function fakeModel(surface: SurfaceKey) {
        const surfaceAtom = atom<SurfaceKey>(surface) as PrimitiveAtom<SurfaceKey>;
        const focusIdAtom = atom<string | undefined>(undefined) as PrimitiveAtom<string | undefined>;
        const model = {
            agentsAtom: atom(ROSTER),
            baseRosterAtom: atom(ROSTER),
            terminalsAtom: atom<AgentVM[]>([]),
            lineageAtom: atom(LINEAGE),
            surfaceAtom,
            focusIdAtom,
            structuralNowAtom: atom(Date.now()),
        } as unknown as AgentsViewModel;
        return {
            model,
            surface: () => globalStore.get(surfaceAtom),
            focus: () => globalStore.get(focusIdAtom),
        };
    }

    afterEach(() => {
        globalStore.set(devMockEffortsAtom, null);
        globalStore.set(cockpitZoomAtom, null);
        globalStore.set(sessionSightAtom, {});
        openTarget.mockReset();
    });

    it("unfolds the conductor and its landed fold, then focuses the lead on the Agent surface", () => {
        globalStore.set(devMockEffortsAtom, [EFFORT]);
        globalStore.set(treeFoldsAtom, CLOSED);
        const m = fakeModel("agent");
        openWorkRef(m.model, runRef("run-2"));
        const folds = globalStore.get(treeFoldsAtom);
        expect(folds.collapsed.has("cond")).toBe(false);
        expect(folds.landedOpen.has("cond")).toBe(true);
        expect(m.focus()).toBe("lead2");
        expect(m.surface()).toBe("agent");
    });

    it("leaves the landed fold as it was for a live run", () => {
        globalStore.set(devMockEffortsAtom, [EFFORT]);
        globalStore.set(treeFoldsAtom, CLOSED);
        openWorkRef(fakeModel("agent").model, runRef("run-1"));
        const folds = globalStore.get(treeFoldsAtom);
        expect(folds.collapsed.has("cond")).toBe(false);
        expect(folds.landedOpen.has("cond")).toBe(false);
    });

    it("zooms onto the tile of a row with a Cockpit session", () => {
        const m = fakeModel("cockpit");
        openWorkRef(m.model, agentRef("solo"));
        expect(globalStore.get(cockpitZoomAtom)).toBe("solo");
        expect(m.surface()).toBe("cockpit");
    });

    it("returns an Idle-line session to the board to zoom onto it", () => {
        globalStore.set(sessionSightAtom, { solo: { dismissedAt: Date.now(), prompted: true, state: null } });
        const m = fakeModel("cockpit");
        openWorkRef(m.model, agentRef("solo"));
        expect(globalStore.get(cockpitZoomAtom)).toBe("solo");
        expect(globalStore.get(cockpitViewAtomFor(m.model)).sessions.map((s) => s.agent.id)).toContain("solo");
        expect(m.surface()).toBe("cockpit");
    });

    it("sends a row with no Cockpit session from the Cockpit to the Agent surface", () => {
        const m = fakeModel("cockpit");
        openWorkRef(m.model, agentRef("started"));
        expect(globalStore.get(cockpitZoomAtom)).toBeNull();
        expect(m.focus()).toBe("started");
        expect(m.surface()).toBe("agent");
    });

    it("hands a run with no row to the router", () => {
        const m = fakeModel("agent");
        openWorkRef(m.model, runRef("run-gone"));
        expect(openTarget).toHaveBeenCalledWith(m.model, { kind: "run", runId: "run-gone" });
        expect(m.focus()).toBeUndefined();
    });
});
