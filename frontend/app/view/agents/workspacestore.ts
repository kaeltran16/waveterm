// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The workspace pane's state: one in-memory record per agent, so its tabs survive switching agents and a flip to the
// terminal, and one persisted width, a layout preference like the window's other splits.

import { globalStore } from "@/app/store/jotaiStore";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import type { AgentsViewModel } from "./agents";
import { applyArrivals, type Arrival } from "./autoopenmodel";
import { cockpitZoomAtom } from "./cockpitsessionstore";
import { conductorsAtom } from "./conductorstore";
import { canRender, effectiveViewMode, pickerFlipAtom, transcriptLook, viewModeAtom } from "./renderedmode";
import type { Lineage } from "./runlineage";
import { focusSubagentAtom } from "./subagentsstore";
import { openWorkRef } from "./workrefnav";
import {
    activateTab,
    addTab,
    closeTab,
    conductorRefuses,
    DEFAULT_PANE_PX,
    dropBoard,
    EMPTY_WORKSPACE,
    finishedRowTabs,
    joinBoard,
    openTab,
    seedConductor,
    setCollapsed,
    setExpanded,
    tabKey,
    toggleCollapsed,
    updateTab,
    type BoardRef,
    type WorkspaceState,
    type WorkspaceTab,
} from "./workspacemodel";

const workspaceAtoms = new Map<string, PrimitiveAtom<WorkspaceState>>();

function stateAtom(agentId: string): PrimitiveAtom<WorkspaceState> {
    let a = workspaceAtoms.get(agentId);
    if (a == null) {
        a = atom(EMPTY_WORKSPACE);
        workspaceAtoms.set(agentId, a);
    }
    return a;
}

// read-only to callers: every change goes through a transition below
export function workspaceAtom(agentId: string): Atom<WorkspaceState> {
    return stateAtom(agentId);
}

// getOnInit: the pane's first frame reads the stored width rather than jumping to it from the default
export const workspaceWidthAtom = atomWithStorage<number>("agent.workspace.width", DEFAULT_PANE_PX, undefined, {
    getOnInit: true,
});

function apply(agentId: string, step: (s: WorkspaceState) => WorkspaceState): void {
    const a = stateAtom(agentId);
    globalStore.set(a, step(globalStore.get(a)));
}

// a transition decided elsewhere (judgemodel's applyJudgeArrival)
export function stepWorkspace(agentId: string, step: (s: WorkspaceState) => WorkspaceState): void {
    apply(agentId, step);
}

// a conductor's pane refuses a run's own views (conductorRefuses), whoever opens them
function refused(agentId: string, tab: WorkspaceTab): boolean {
    return conductorRefuses(tab) && isConductor(agentId);
}

function isConductor(agentId: string): boolean {
    return globalStore.get(conductorsAtom)[agentId] != null;
}

export function openWorkspaceTab(agentId: string, tab: WorkspaceTab): void {
    if (!refused(agentId, tab)) {
        apply(agentId, (s) => openTab(s, tab));
    }
}

// what auto-open brings at a turn's end (autoopenmodel.ts); returns the pane it leaves
export function addArrivals(agentId: string, arrived: Arrival[]): WorkspaceState {
    const allowed = arrived.filter((a) => !refused(agentId, a.tab));
    apply(agentId, (s) => applyArrivals(s, allowed));
    return globalStore.get(stateAtom(agentId));
}

// a board lives in one Board tab: a join takes its row out of every other agent's and adds it to this agent's, which
// joins behind the active tab, unseen. State only, so an agent shown as Terminal joins too and the pane shows it in
// Rendered. Nothing remembers a closed tab, so the next join brings it back with that board alone
export function joinWorkspaceBoard(agentId: string, ref: BoardRef): void {
    for (const other of workspaceAtoms.keys()) {
        if (other !== agentId) {
            apply(other, (s) => dropBoard(s, ref.boardId));
        }
    }
    apply(agentId, (s) => joinBoard(s, ref));
}

// a join from outside the pane (`wsh view`): behind the active tab, unseen. A doc pushed to an existing Docs tab is
// also its selection, even while that tab is active, since the push is what asks to show it
export function pushWorkspaceTab(agentId: string, tab: WorkspaceTab): void {
    if (refused(agentId, tab)) {
        return;
    }
    apply(agentId, (s) => addTab(s, tab));
    if (tab.kind === "docs" && tab.selected != null) {
        apply(agentId, (s) => updateTab(s, tabKey(tab), { selected: tab.selected }));
    }
}

export function closeWorkspaceTab(agentId: string, key: string): void {
    apply(agentId, (s) => closeTab(s, key));
}

export function activateWorkspaceTab(agentId: string, key: string): void {
    apply(agentId, (s) => activateTab(s, key));
}

export function updateWorkspaceTab(agentId: string, key: string, patch: Partial<WorkspaceTab>): void {
    apply(agentId, (s) => updateTab(s, key, patch));
}

export function setWorkspaceCollapsed(agentId: string, collapsed: boolean): void {
    apply(agentId, (s) => setCollapsed(s, collapsed));
}

// false, and no change, with no tabs, so a key binding can pass the key on
export function toggleWorkspaceCollapsed(agentId: string): boolean {
    const before = globalStore.get(stateAtom(agentId));
    apply(agentId, toggleCollapsed);
    return globalStore.get(stateAtom(agentId)) !== before;
}

export function setWorkspaceExpanded(agentId: string, expanded: boolean): void {
    apply(agentId, (s) => setExpanded(s, expanded));
}

// whether the agent's center has the workspace pane beside it (transcriptLook): a roster agent that canRender accepts,
// in its effective Rendered view, or a finished row, which the roster never holds; never with a subagent interior
// open over it
export function rendersNow(model: AgentsViewModel, agentId: string): boolean {
    if (globalStore.get(focusSubagentAtom)?.parentId === agentId) {
        return false;
    }
    const agent = globalStore.get(model.agentsAtom).find((a) => a.id === agentId);
    const view = effectiveViewMode(globalStore.get(viewModeAtom(agentId)), globalStore.get(pickerFlipAtom(agentId)));
    const rendered = agent != null && view === "rendered" && canRender(agent, { ended: false, stage: false });
    return transcriptLook(agentId, rendered);
}

// the rows whose pane was seeded this session: a closed tab stays closed, so the app never forgets one
const seededRows = new Set<string>();

// a finished row's first focus opens its tabs (finishedRowTabs) into an empty workspace, the first one active and
// Changes behind it unseen. A row the lineage has not placed yet is tried again on a later call
export function seedFinishedRow(agentId: string, lineage: Lineage): void {
    seedRow(agentId, finishedRowTabs(agentId, lineage));
}

// a conductor's first focus puts its initiative, the work it conducts, first in its pane and drops the run tabs the pane
// held from before it conducted (seedConductor)
export function seedConductorRow(agentId: string, effortId: string): void {
    if (seededRows.has(agentId)) {
        return;
    }
    seededRows.add(agentId);
    apply(agentId, (s) => seedConductor(s, effortId));
}

function seedRow(agentId: string, tabs: WorkspaceTab[]): void {
    if (seededRows.has(agentId)) {
        return;
    }
    const [first, ...rest] = tabs;
    if (first == null) {
        return;
    }
    seededRows.add(agentId);
    if (globalStore.get(stateAtom(agentId)).tabs.length > 0) {
        return;
    }
    apply(agentId, (s) => rest.reduce(addTab, openTab(s, first)));
}

// for the CDP scenarios, which focus the same fixture rows again in one page
export function forgetFinishedRows(agentIds: string[]): void {
    for (const id of agentIds) {
        seededRows.delete(id);
    }
}

// whether the agent's pane is on screen: beside its Rendered view on the Agent surface, or in its Cockpit zoom, which
// draws the pane whatever the agent's view
export function paneShown(model: AgentsViewModel, agentId: string): boolean {
    switch (globalStore.get(model.surfaceAtom)) {
        case "agent":
            return rendersNow(model, agentId);
        case "cockpit":
            return globalStore.get(cockpitZoomAtom) === agentId;
        default:
            return false;
    }
}

// opens the tab beside the transcript when the agent's pane is on screen and Ctrl is not held; false otherwise, and
// the caller keeps its own open or peek. A run's view a conductor's pane refuses opens the run's row instead, where it
// lives
export function openBeside(
    model: AgentsViewModel,
    agentId: string,
    tab: WorkspaceTab,
    event?: { ctrlKey: boolean }
): boolean {
    if (event?.ctrlKey || !paneShown(model, agentId)) {
        return false;
    }
    if (conductorRefuses(tab) && isConductor(agentId)) {
        openWorkRef(model, { kind: "run", oref: `run:${tab.runId}`, ts: 0 });
        return true;
    }
    openWorkspaceTab(agentId, tab);
    return true;
}
