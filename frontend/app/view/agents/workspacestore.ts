// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The workspace pane's state: one in-memory record per pane key (an agent's id, or HUB_PANE for Hub's), so its tabs
// survive switching agents, surfaces and a flip to the terminal, and a persisted width per host, a layout preference
// like the window's other splits.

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

function stateAtom(paneKey: string): PrimitiveAtom<WorkspaceState> {
    let a = workspaceAtoms.get(paneKey);
    if (a == null) {
        a = atom(EMPTY_WORKSPACE);
        workspaceAtoms.set(paneKey, a);
    }
    return a;
}

// read-only to callers: every change goes through a transition below
export function workspaceAtom(paneKey: string): Atom<WorkspaceState> {
    return stateAtom(paneKey);
}

// getOnInit: the pane's first frame reads the stored width rather than jumping to it from the default
export const workspaceWidthAtom = atomWithStorage<number>("agent.workspace.width", DEFAULT_PANE_PX, undefined, {
    getOnInit: true,
});

// apart from the Agent pane's: that one is fitted against a transcript, Hub's against the index
export const hubWorkspaceWidthAtom = atomWithStorage<number>("hub.workspace.width", DEFAULT_PANE_PX, undefined, {
    getOnInit: true,
});

function apply(paneKey: string, step: (s: WorkspaceState) => WorkspaceState): void {
    const a = stateAtom(paneKey);
    const next = step(globalStore.get(a));
    globalStore.set(a, next);
    if (globalStore.get(keyboardSideAtom) === paneKey && (next.tabs.length === 0 || next.collapsed)) {
        setKeyboardSide(null);
    }
}

// a transition decided elsewhere (judgemodel's applyJudgeArrival)
export function stepWorkspace(paneKey: string, step: (s: WorkspaceState) => WorkspaceState): void {
    apply(paneKey, step);
}

// a conductor's pane refuses a run's own views (conductorRefuses), whoever opens them
function refused(paneKey: string, tab: WorkspaceTab): boolean {
    return conductorRefuses(tab) && isConductor(paneKey);
}

function isConductor(paneKey: string): boolean {
    return globalStore.get(conductorsAtom)[paneKey] != null;
}

// the pane key whose pane has the keyboard, null for the side left of it. Held, not derived: panehost.ts's sideOf
// decides whether it shows. apply lets go of it when its pane empties or collapses, so a push or arrival that
// reopens the pane does not hand it the keyboard
export const keyboardSideAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;

export function setKeyboardSide(paneKey: string | null): void {
    globalStore.set(keyboardSideAtom, paneKey);
}

// every user open, so the keyboard follows the tab the user asked for; arrivals, pushes and joins leave it
export function openWorkspaceTab(paneKey: string, tab: WorkspaceTab): void {
    if (!refused(paneKey, tab)) {
        apply(paneKey, (s) => openTab(s, tab));
        setKeyboardSide(paneKey);
    }
}

// what auto-open brings at a turn's end (autoopenmodel.ts); returns the pane it leaves
export function addArrivals(paneKey: string, arrived: Arrival[]): WorkspaceState {
    const allowed = arrived.filter((a) => !refused(paneKey, a.tab));
    apply(paneKey, (s) => applyArrivals(s, allowed));
    return globalStore.get(stateAtom(paneKey));
}

// a board lives in one Board tab: a join takes its row out of every other pane's and adds it to this agent's, which
// joins behind the active tab, unseen. State only, so an agent shown as Terminal joins too and the pane shows it in
// Rendered. Nothing remembers a closed tab, so the next join brings it back with that board alone
export function joinWorkspaceBoard(paneKey: string, ref: BoardRef): void {
    for (const other of workspaceAtoms.keys()) {
        if (other !== paneKey) {
            apply(other, (s) => dropBoard(s, ref.boardId));
        }
    }
    apply(paneKey, (s) => joinBoard(s, ref));
}

// a join from outside the pane (`wsh view`): behind the active tab, unseen. A doc pushed to an existing Docs tab is
// also its selection, even while that tab is active, since the push is what asks to show it
export function pushWorkspaceTab(paneKey: string, tab: WorkspaceTab): void {
    if (refused(paneKey, tab)) {
        return;
    }
    apply(paneKey, (s) => addTab(s, tab));
    if (tab.kind === "docs" && tab.selected != null) {
        apply(paneKey, (s) => updateTab(s, tabKey(tab), { selected: tab.selected }));
    }
}

export function closeWorkspaceTab(paneKey: string, key: string): void {
    apply(paneKey, (s) => closeTab(s, key));
}

export function activateWorkspaceTab(paneKey: string, key: string): void {
    apply(paneKey, (s) => activateTab(s, key));
}

export function updateWorkspaceTab(paneKey: string, key: string, patch: Partial<WorkspaceTab>): void {
    apply(paneKey, (s) => updateTab(s, key, patch));
}

export function setWorkspaceCollapsed(paneKey: string, collapsed: boolean): void {
    apply(paneKey, (s) => setCollapsed(s, collapsed));
}

// false, and no change, with no tabs, so a key binding can pass the key on
export function toggleWorkspaceCollapsed(paneKey: string): boolean {
    const before = globalStore.get(stateAtom(paneKey));
    apply(paneKey, toggleCollapsed);
    return globalStore.get(stateAtom(paneKey)) !== before;
}

export function setWorkspaceExpanded(paneKey: string, expanded: boolean): void {
    apply(paneKey, (s) => setExpanded(s, expanded));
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

// the rows whose pane was seeded this session: a closed tab stays closed, so the app never forgets one. A conductor's
// row is seeded once per phase, its kickoff and after handoff (conductorPhaseKey)
const seededRows = new Set<string>();
const HANDED_OFF = ":handed-off";
const conductorPhaseKey = (agentId: string, handedOff: boolean) => (handedOff ? agentId + HANDED_OFF : agentId);

// a finished row's first focus opens its tabs (finishedRowTabs) into an empty workspace, the first one active and
// Changes behind it unseen. A row the lineage has not placed yet is tried again on a later call
export function seedFinishedRow(agentId: string, lineage: Lineage): void {
    seedRow(agentId, finishedRowTabs(agentId, lineage));
}

// a conductor's first focus puts its initiative, the work it conducts, first in its pane and drops the run tabs the pane
// held from before it conducted; its first focus once handed off, the Conductor tab before it (seedConductor)
export function seedConductorRow(agentId: string, effortId: string, handedOff: boolean): void {
    const key = conductorPhaseKey(agentId, handedOff);
    if (seededRows.has(key)) {
        return;
    }
    seededRows.add(key);
    apply(agentId, (s) => seedConductor(s, effortId, handedOff));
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
        seededRows.delete(conductorPhaseKey(id, true));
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
