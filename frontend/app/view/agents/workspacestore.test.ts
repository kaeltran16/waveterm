// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { openHubTab } from "@/app/view/jarvis/jarvisstore";
import { atom } from "jotai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentsViewModel, SurfaceKey } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import type { Arrival } from "./autoopenmodel";
import { cockpitZoomAtom } from "./cockpitsessionstore";
import { devMockEffortsAtom } from "./devmock";
import { finalStageId } from "./finalstage";
import { pickerFlipAtom, viewModeAtom } from "./renderedmode";
import { endedWorkerId, type Lineage } from "./runlineage";
import { focusSubagentAtom } from "./subagentsstore";
import { EMPTY_WORKSPACE, tabKey, type WorkspaceTab } from "./workspacemodel";
import {
    addArrivals,
    closeWorkspaceTab,
    joinWorkspaceBoard,
    keyboardSideAtom,
    openBeside,
    openWorkspaceTab,
    pushWorkspaceTab,
    rendersNow,
    seedConductorRow,
    seedFinishedRow,
    setKeyboardSide,
    setWorkspaceCollapsed,
    toggleWorkspaceCollapsed,
    workspaceAtom,
} from "./workspacestore";

const RUN: WorkspaceTab = { kind: "run", runId: "r1", view: "tasks" };
const CHANGES: WorkspaceTab = { kind: "changes", selected: null };

let seq = 0;
// every test gets fresh agent ids, since the per-agent atoms live for the module's lifetime
const freshId = (tag: string) => `${tag}-${++seq}`;

const claude = (id: string, over: Partial<AgentVM> = {}): AgentVM => ({
    id,
    name: id,
    task: "",
    state: "idle",
    agent: "claude",
    blockId: `block-${id}`,
    ...over,
});

const EMPTY_LINEAGE = { roles: {}, runs: {} } as unknown as Lineage;

function fakeModel(agents: AgentVM[], surface: SurfaceKey = "agent", lineage = EMPTY_LINEAGE): AgentsViewModel {
    return {
        agentsAtom: atom(agents),
        surfaceAtom: atom<SurfaceKey>(surface),
        focusIdAtom: atom<string | undefined>(undefined),
        lineageAtom: atom(lineage),
    } as unknown as AgentsViewModel;
}

beforeEach(() => {
    globalStore.set(focusSubagentAtom, null);
});

describe("workspace store", () => {
    it("keeps one agent's tabs apart from another's actions", () => {
        const a = freshId("a");
        const b = freshId("b");
        openWorkspaceTab(a, RUN);
        openWorkspaceTab(b, CHANGES);
        setWorkspaceCollapsed(b, true);
        closeWorkspaceTab(b, "changes");
        expect(globalStore.get(workspaceAtom(a)).tabs).toEqual([RUN]);
        expect(globalStore.get(workspaceAtom(a)).collapsed).toBe(false);
        expect(globalStore.get(workspaceAtom(b))).toBe(EMPTY_WORKSPACE);
    });

    it("toggles collapse only with tabs, and says whether it did", () => {
        const a = freshId("a");
        expect(toggleWorkspaceCollapsed(a)).toBe(false);
        expect(globalStore.get(workspaceAtom(a))).toBe(EMPTY_WORKSPACE);
        openWorkspaceTab(a, RUN);
        expect(toggleWorkspaceCollapsed(a)).toBe(true);
        expect(globalStore.get(workspaceAtom(a)).collapsed).toBe(true);
    });
});

describe("the keyboard side", () => {
    beforeEach(() => {
        setKeyboardSide(null);
    });

    it("moves to the pane a user open opens in", () => {
        const a = freshId("a");
        openWorkspaceTab(a, RUN);
        expect(globalStore.get(keyboardSideAtom)).toBe(a);
    });

    it.each([
        { name: "a push", add: (id: string) => pushWorkspaceTab(id, RUN) },
        { name: "an arrival", add: (id: string) => addArrivals(id, [{ kind: "canvas", id: "x", tab: CHANGES }]) },
        { name: "Hub's open", add: () => openHubTab(RUN) },
    ])("stays where it was on $name", ({ add }) => {
        const held = freshId("held");
        setKeyboardSide(held);
        add(freshId("a"));
        expect(globalStore.get(keyboardSideAtom)).toBe(held);
    });

    // the side must not come back with the pane: a push or arrival reopening it is not a user move
    it.each([
        { name: "a push after its last tab closes", lose: closeLast, back: (id: string) => pushWorkspaceTab(id, RUN) },
        {
            name: "an arrival after its last tab closes",
            lose: closeLast,
            back: (id: string) => addArrivals(id, [{ kind: "canvas", id: "x", tab: CHANGES }]),
        },
        {
            name: "an expand after a collapse",
            lose: (id: string) => setWorkspaceCollapsed(id, true),
            back: (id: string) => setWorkspaceCollapsed(id, false),
        },
    ])("lets go of a pane that empties or collapses: $name", ({ lose, back }) => {
        const a = freshId("a");
        openWorkspaceTab(a, RUN);
        lose(a);
        back(a);
        expect(globalStore.get(keyboardSideAtom)).toBeNull();
    });

    it.each([
        {
            name: "a close that leaves tabs",
            write: (a: string) => {
                pushWorkspaceTab(a, CHANGES);
                closeWorkspaceTab(a, tabKey(CHANGES));
            },
        },
        { name: "another pane emptying", write: () => closeLast(freshId("b")) },
        { name: "another pane collapsing", write: () => setWorkspaceCollapsed(freshId("b"), true) },
    ])("keeps the pane it holds on $name", ({ write }) => {
        const a = freshId("a");
        openWorkspaceTab(a, RUN);
        write(a);
        expect(globalStore.get(keyboardSideAtom)).toBe(a);
    });
});

function closeLast(id: string): void {
    pushWorkspaceTab(id, RUN);
    closeWorkspaceTab(id, tabKey(RUN));
}

describe("joinWorkspaceBoard", () => {
    const B1 = { channelId: "c1", boardId: "0a1b2c3d" };
    const B2 = { channelId: "c1", boardId: "9f8e7d6c" };
    const boardTab = (...boards: (typeof B1)[]): WorkspaceTab => ({ kind: "board", boards });

    it("takes the board's row out of every other agent's Board tab, closing a tab left with none", () => {
        const before = freshId("a");
        const kept = freshId("k");
        const after = freshId("b");
        openWorkspaceTab(before, RUN);
        joinWorkspaceBoard(before, B1);
        joinWorkspaceBoard(kept, B1);
        joinWorkspaceBoard(kept, B2);
        openWorkspaceTab(after, CHANGES);
        joinWorkspaceBoard(after, B1);
        expect(globalStore.get(workspaceAtom(before)).tabs).toEqual([RUN]);
        expect(globalStore.get(workspaceAtom(kept)).tabs).toEqual([boardTab(B2)]);
        expect(globalStore.get(workspaceAtom(after)).tabs).toEqual([CHANGES, boardTab(B1)]);
    });

    it("joins an agent shown as Terminal too, where the pane is not drawn", () => {
        const term = freshId("t");
        globalStore.set(viewModeAtom(term), "terminal");
        openWorkspaceTab(term, RUN);
        joinWorkspaceBoard(term, B1);
        const ws = globalStore.get(workspaceAtom(term));
        expect(ws.tabs).toEqual([RUN, boardTab(B1)]);
        expect(ws.unseen).toEqual(["board"]);
    });
});

describe("rendersNow", () => {
    it("is true for a live claude agent in the Rendered view", () => {
        const id = freshId("c");
        expect(rendersNow(fakeModel([claude(id)]), id)).toBe(true);
    });

    it("is false for an agent the roster does not hold", () => {
        expect(rendersNow(fakeModel([]), freshId("gone"))).toBe(false);
    });

    it("is false for another runtime, a plain terminal, or no block", () => {
        const codex = freshId("codex");
        const term = freshId("term");
        const noBlock = freshId("nb");
        const model = fakeModel([
            claude(codex, { agent: "codex" }),
            claude(term, { kind: "terminal" }),
            claude(noBlock, { blockId: undefined }),
        ]);
        expect(rendersNow(model, codex)).toBe(false);
        expect(rendersNow(model, term)).toBe(false);
        expect(rendersNow(model, noBlock)).toBe(false);
    });

    it("is false in the Terminal view, and while a picker holds the terminal", () => {
        const toggled = freshId("t");
        const flipped = freshId("f");
        globalStore.set(viewModeAtom(toggled), "terminal");
        globalStore.set(pickerFlipAtom(flipped), Date.now());
        const model = fakeModel([claude(toggled), claude(flipped)]);
        expect(rendersNow(model, toggled)).toBe(false);
        expect(rendersNow(model, flipped)).toBe(false);
    });

    it("is true for an ended worker and the final stage, which the roster never holds, in either view", () => {
        const ended = endedWorkerId(freshId("run"), "t1");
        const stage = finalStageId(freshId("run"));
        globalStore.set(viewModeAtom(stage), "terminal");
        const model = fakeModel([]);
        expect(rendersNow(model, ended)).toBe(true);
        expect(rendersNow(model, stage)).toBe(true);
    });

    it("is false while the agent's subagent interior is open, and only that agent's", () => {
        const parent = freshId("p");
        const other = freshId("o");
        globalStore.set(focusSubagentAtom, { parentId: parent, agentId: "sub1", transcriptPath: "/t", label: "x" });
        const model = fakeModel([claude(parent), claude(other)]);
        expect(rendersNow(model, parent)).toBe(false);
        expect(rendersNow(model, other)).toBe(true);
    });
});

describe("openBeside", () => {
    it("opens the tab and returns true for a Rendered agent on the Agent surface", () => {
        const id = freshId("c");
        expect(openBeside(fakeModel([claude(id)]), id, RUN, { ctrlKey: false })).toBe(true);
        expect(globalStore.get(workspaceAtom(id)).tabs).toEqual([RUN]);
        expect(globalStore.get(workspaceAtom(id)).active).toBe("run:r1");
    });

    it("opens with no event given", () => {
        const id = freshId("c");
        expect(openBeside(fakeModel([claude(id)]), id, RUN)).toBe(true);
    });

    it("declines and opens nothing with Ctrl held", () => {
        const id = freshId("c");
        expect(openBeside(fakeModel([claude(id)]), id, RUN, { ctrlKey: true })).toBe(false);
        expect(globalStore.get(workspaceAtom(id))).toBe(EMPTY_WORKSPACE);
    });

    it("declines and opens nothing off the Agent surface", () => {
        const id = freshId("c");
        expect(openBeside(fakeModel([claude(id)], "sessions"), id, RUN)).toBe(false);
        expect(globalStore.get(workspaceAtom(id))).toBe(EMPTY_WORKSPACE);
    });

    it("declines and opens nothing when the agent does not render", () => {
        const id = freshId("c");
        globalStore.set(viewModeAtom(id), "terminal");
        expect(openBeside(fakeModel([claude(id)]), id, RUN)).toBe(false);
        expect(globalStore.get(workspaceAtom(id))).toBe(EMPTY_WORKSPACE);
    });

    // the zoom draws the pane whatever the agent's view, so the Terminal view does not decline there
    it.each([
        { name: "opens in the Cockpit zoom on the agent, in either view", zoomed: true, opens: true },
        { name: "declines on the Cockpit for an agent not zoomed", zoomed: false, opens: false },
    ])("$name", ({ zoomed, opens }) => {
        const id = freshId("c");
        globalStore.set(viewModeAtom(id), "terminal");
        globalStore.set(cockpitZoomAtom, zoomed ? id : freshId("other"));
        expect(openBeside(fakeModel([claude(id)], "cockpit"), id, RUN)).toBe(opens);
        expect(globalStore.get(workspaceAtom(id)).tabs).toEqual(opens ? [RUN] : []);
        globalStore.set(cockpitZoomAtom, null);
    });
});

describe("pushWorkspaceTab", () => {
    const DOCS: WorkspaceTab = { kind: "docs", selected: "C:\r\spec.md" };

    it("adds the tab behind the active one, unseen", () => {
        const id = freshId("c");
        openWorkspaceTab(id, CHANGES);
        pushWorkspaceTab(id, DOCS);
        const ws = globalStore.get(workspaceAtom(id));
        expect(ws.tabs).toEqual([CHANGES, DOCS]);
        expect(ws.active).toBe("changes");
        expect(ws.unseen).toEqual(["docs"]);
    });

    it("leaves a collapsed pane collapsed", () => {
        const id = freshId("c");
        openWorkspaceTab(id, CHANGES);
        setWorkspaceCollapsed(id, true);
        pushWorkspaceTab(id, DOCS);
        const ws = globalStore.get(workspaceAtom(id));
        expect(ws.collapsed).toBe(true);
        expect(ws.unseen).toEqual(["docs"]);
    });

    it("sets the selection of an existing Docs tab, active or not", () => {
        const id = freshId("c");
        openWorkspaceTab(id, { kind: "docs", selected: "C:\r\old.md" });
        pushWorkspaceTab(id, DOCS);
        expect(globalStore.get(workspaceAtom(id)).tabs).toEqual([DOCS]);
        openWorkspaceTab(id, CHANGES);
        pushWorkspaceTab(id, { kind: "docs", selected: "C:\r\plan.md" });
        expect(globalStore.get(workspaceAtom(id)).tabs[0]).toEqual({ kind: "docs", selected: "C:\r\plan.md" });
    });
});

describe("seedFinishedRow", () => {
    // a run with one done task, t-4, whose worker's row is the ended id; placed: whether the lineage has it yet
    const workerRow = (placed = true) => {
        const runId = freshId("run");
        const id = endedWorkerId(runId, "t-4");
        const lineage = {
            roles: placed ? { [id]: { kind: "worker", leadRunId: runId, taskId: "t-4" } } : {},
            runs: {},
        } as unknown as Lineage;
        return { id, lineage, taskKey: `task:${runId}:t-4` };
    };

    it("opens the row's first tab active with Changes behind it, unseen", () => {
        const { id, lineage, taskKey } = workerRow();
        seedFinishedRow(id, lineage);
        const ws = globalStore.get(workspaceAtom(id));
        expect(ws.tabs.map((t) => t.kind)).toEqual(["task", "changes"]);
        expect(ws.active).toBe(taskKey);
        expect(ws.unseen).toEqual(["changes"]);
    });

    it("seeds only once: after both tabs close, focusing the row again leaves no pane", () => {
        const { id, lineage, taskKey } = workerRow();
        seedFinishedRow(id, lineage);
        closeWorkspaceTab(id, taskKey);
        closeWorkspaceTab(id, "changes");
        seedFinishedRow(id, lineage);
        expect(globalStore.get(workspaceAtom(id))).toBe(EMPTY_WORKSPACE);
    });

    it("seeds only into an empty workspace", () => {
        const { id, lineage } = workerRow();
        openWorkspaceTab(id, RUN);
        seedFinishedRow(id, lineage);
        expect(globalStore.get(workspaceAtom(id)).tabs).toEqual([RUN]);
    });

    it("waits for a lineage that places the row, then seeds", () => {
        const { id, lineage } = workerRow(false);
        seedFinishedRow(id, lineage);
        expect(globalStore.get(workspaceAtom(id))).toBe(EMPTY_WORKSPACE);
        const placed = { ...lineage, roles: { [id]: { kind: "worker", leadRunId: "r", taskId: "t-4" } } } as Lineage;
        seedFinishedRow(id, placed);
        expect(globalStore.get(workspaceAtom(id)).tabs.map((t) => t.kind)).toEqual(["task", "changes"]);
    });

    it("a conductor's first focus in its kickoff opens its initiative active", () => {
        const id = freshId("cond");
        seedConductorRow(id, "e-1", false);
        const ws = globalStore.get(workspaceAtom(id));
        expect(ws.tabs).toEqual([{ kind: "initiative", effortId: "e-1" }]);
        expect(ws.active).toBe("initiative:e-1");
    });

    it("seeds a conductor once per phase: a handoff adds the Conductor tab, a later focus nothing", () => {
        const id = freshId("cond");
        const conductorTab: WorkspaceTab = { kind: "conductor", effortId: "e-1" };
        seedConductorRow(id, "e-1", false);
        seedConductorRow(id, "e-1", true);
        const ws = globalStore.get(workspaceAtom(id));
        expect(ws.tabs).toEqual([conductorTab, { kind: "initiative", effortId: "e-1" }]);
        expect(ws.active).toBe("conductor:e-1");
        closeWorkspaceTab(id, "conductor:e-1");
        seedConductorRow(id, "e-1", true);
        expect(globalStore.get(workspaceAtom(id)).tabs).toEqual([{ kind: "initiative", effortId: "e-1" }]);
    });
});

describe("a conductor's pane", () => {
    const INITIATIVE: WorkspaceTab = { kind: "initiative", effortId: "e-1" };
    const FILE: WorkspaceTab = { kind: "file", path: "a.ts", line: null };
    const TASK: WorkspaceTab = { kind: "task", runId: "r1", taskId: "t-1" };
    const FINAL: WorkspaceTab = { kind: "final", runId: "r1", round: null };

    // a fresh agent bound to effort e-1 as its conductor when conducts, else a plain agent
    function agentOf(conducts: boolean): string {
        const id = freshId(conducts ? "cond" : "plain");
        if (conducts) {
            const effort = { oref: "effort:e-1", autonomy: { state: "running", conductor: `tab:${id}` } };
            globalStore.set(devMockEffortsAtom, [effort as EffortSummary]);
        }
        return id;
    }

    const tabsOf = (id: string) => globalStore.get(workspaceAtom(id)).tabs;

    afterEach(() => {
        globalStore.set(devMockEffortsAtom, null);
    });

    it.each([
        { name: "opening", add: openWorkspaceTab },
        { name: "pushing", add: pushWorkspaceTab },
    ])("$name adds no run, task or final tab for a conductor, and does for a plain agent", ({ add }) => {
        for (const conducts of [true, false]) {
            const id = agentOf(conducts);
            openWorkspaceTab(id, INITIATIVE);
            for (const t of [RUN, TASK, FINAL]) {
                add(id, t);
            }
            expect(tabsOf(id)).toEqual(conducts ? [INITIATIVE] : [INITIATIVE, RUN, TASK, FINAL]);
        }
    });

    it("lets any other tab join a conductor's pane", () => {
        const id = agentOf(true);
        openWorkspaceTab(id, INITIATIVE);
        pushWorkspaceTab(id, FILE);
        expect(tabsOf(id)).toEqual([INITIATIVE, FILE]);
    });

    it("takes no Run tab from a conductor's arrivals, and the rest", () => {
        const id = agentOf(true);
        const arrived: Arrival[] = [
            { kind: "canvas", id: "t", tab: { kind: "canvas" } },
            { kind: "run", id: "r1", tab: RUN },
        ];
        expect(addArrivals(id, arrived).tabs).toEqual([{ kind: "canvas" }]);
    });

    it.each([
        { name: "a Run tab", tab: RUN },
        { name: "a Task tab", tab: TASK },
        { name: "a Final tab", tab: FINAL },
    ])("openBeside with $name opens its run's lead row instead, and says it opened", ({ tab }) => {
        const id = agentOf(true);
        const lineage = { roles: { lead1: { kind: "lead", runId: "r1" } }, runs: {} } as unknown as Lineage;
        const model = fakeModel([claude(id), claude("lead1")], "agent", lineage);
        openWorkspaceTab(id, INITIATIVE);
        expect(openBeside(model, id, tab)).toBe(true);
        expect(tabsOf(id)).toEqual([INITIATIVE]);
        expect(globalStore.get(model.focusIdAtom)).toBe("lead1");
    });

    it("openBeside still declines with Ctrl held", () => {
        const id = agentOf(true);
        const model = fakeModel([claude(id)]);
        expect(openBeside(model, id, RUN, { ctrlKey: true })).toBe(false);
        expect(globalStore.get(model.focusIdAtom)).toBeUndefined();
    });

    // the tabs it held from before it conducted, which the gate would now refuse
    it("the seed puts the initiative first and drops the run tabs a conductor's pane already held", () => {
        const id = agentOf(false);
        openWorkspaceTab(id, FILE);
        openWorkspaceTab(id, RUN);
        seedConductorRow(id, "e-1", false);
        const ws = globalStore.get(workspaceAtom(id));
        expect(ws.tabs).toEqual([INITIATIVE, FILE]);
        expect(ws.active).toBe("initiative:e-1");
    });
});
