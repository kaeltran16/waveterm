// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Jarvis surface state. The surface UNMOUNTS on nav-switch (only the agent surface stays mounted), so
// every survive-worthy value lives here as a module atom, never component useState.

import { globalStore } from "@/app/store/jotaiStore";
import { stepTab } from "@/app/view/agents/cockpitzoommodel";
import { HUB_PANE, openTab, tabKey, type WorkspaceState, type WorkspaceTab } from "@/app/view/agents/workspacemodel";
import {
    activateWorkspaceTab,
    closeWorkspaceTab,
    setWorkspaceCollapsed,
    setWorkspaceExpanded,
    stepWorkspace,
    toggleWorkspaceCollapsed,
    workspaceAtom,
} from "@/app/view/agents/workspacestore";
import { atom, type PrimitiveAtom } from "jotai";
import type { EffortIndex } from "./briefrows";

// The project the Profile window (run defaults) is open on: null closed, "" on the window's own first pick.
// Module-level for the peek's reason: the palette opens it on a project across the surface flip to Jarvis.
export const briefProfileAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;

// The one open plan-editing menu (a chunk's status menu or a stage's actions), by row id. Here rather than inside
// Plan because Escape has to claim it ahead of esc-home (bindings.ts): it is the innermost Escape layer, and the
// dispatcher runs on window capture ahead of any listener the menu could register itself.
export const trackerMenuAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;

// Alt+↑/↓ moves Plan's open chunk. Plan publishes the handler while it shows one, because only it holds the plan
// the move is computed against.
export const chunkMoveAtom = atom<((dir: "up" | "down") => void) | null>(null) as PrimitiveAtom<
    ((dir: "up" | "down") => void) | null
>;

// Rename or Details asked of an initiative from outside its tab (the index row's menu): the tab opens, then its head
// starts the edit and clears the request
export type InitiativeEdit = { effortId: string; edit: "rename" | "details" };
export const hubInitiativeEditAtom = atom<InitiativeEdit | null>(null) as PrimitiveAtom<InitiativeEdit | null>;

// The graph peek overlay. Session-scoped, not persisted: a peek is a momentary look at one object's
// neighbourhood, so reopening the app on top of one would be reopening a destination it is not.
export const graphPeekOpenAtom = atom(false);

// The record the Brief's graph peek was opened to focus, or null. Separate from the peek's `record` atom
// because a map button names an object to centre on. Cleared with the peek, so the next unaddressed open
// does not re-centre on a record the user has left.
export const briefGraphRecordAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;

// The one close path for the graph peek (Shift+G, Esc, Close): it forgets the record it was opened on.
export function closeGraphPeek(): void {
    globalStore.set(graphPeekOpenAtom, false);
    globalStore.set(briefGraphRecordAtom, null);
}

export function toggleGraphPeek(): void {
    if (globalStore.get(graphPeekOpenAtom)) closeGraphPeek();
    else globalStore.set(graphPeekOpenAtom, true);
}

// the Brief's effort titles and chunk stages by oid, which History names a run's initiative from
export const briefEffortIndexAtom = atom<EffortIndex>(new Map()) as PrimitiveAtom<EffortIndex>;

// the conductors whose nested work Runs folds away, by tab id; open by default, as the Agent tree's are
export const briefCollapsedConductorsAtom = atom<ReadonlySet<string>>(new Set<string>()) as PrimitiveAtom<
    ReadonlySet<string>
>;

export function toggleBriefConductor(conductorId: string): void {
    globalStore.set(briefCollapsedConductorsAtom, (prev) => {
        const next = new Set(prev);
        if (!next.delete(conductorId)) {
            next.add(conductorId);
        }
        return next;
    });
}

// Hub's workspace pane (HUB_PANE). Every open from Hub or the router goes through openHubTab, so History is always
// its first tab, the item it opened the only other, and an open while the window holds only the pane's strip expands
// it over the index.

// whether the window leaves the index under its minimum beside the open pane, so the pane draws as its strip. Hub
// sets it from its measured width (setHubNarrow), null while Hub is unmounted or unmeasured, so the router's opens
// wait for it
let hubNarrow: boolean | null = null;
// an open made while the width was unknown, revealed once Hub measures it: the last visit's width may be stale
let hubRevealPending = false;

export function setHubNarrow(narrow: boolean | null): void {
    hubNarrow = narrow;
    if (narrow != null && hubRevealPending) {
        hubRevealPending = false;
        revealHubPane();
    }
}

// whether the pane draws as its strip unless expanded; false while unmeasured, as the pane then draws beside the index
export function hubPaneNarrow(): boolean {
    return hubNarrow === true;
}

const HISTORY_TAB: WorkspaceTab = { kind: "history" };

function withHistory(s: WorkspaceState): WorkspaceState {
    if (s.tabs.some((t) => t.kind === "history")) {
        return s;
    }
    return s.tabs.length === 0 ? openTab(s, HISTORY_TAB) : { ...s, tabs: [HISTORY_TAB, ...s.tabs] };
}

// the pane's rest state: History, first, whatever opened before Hub mounted
export function seedHubHistory(): void {
    stepWorkspace(HUB_PANE, withHistory);
}

// narrow, the pane shows a tab only expanded over the index; otherwise a collapsed pane reopens
function revealHubPane(): void {
    if (hubNarrow == null) {
        hubRevealPending = true;
    } else if (hubNarrow) {
        setWorkspaceExpanded(HUB_PANE, true);
    } else {
        setWorkspaceCollapsed(HUB_PANE, false);
    }
}

// Hub's pane holds History and one item: the index already lists everything, so an open replaces the item rather than
// piling up tabs to close. Reopening the item keeps its tab, view and open chunk included. One store write, so Hub
// never renders the pane with the item gone (narrow, a drop in tab count returns the pane to its strip)
function withSoleItem(s: WorkspaceState, tab: WorkspaceTab): WorkspaceState {
    const key = tabKey(tab);
    const kept = tab.kind === "history" ? s.tabs : s.tabs.filter((t) => t.kind === "history" || tabKey(t) === key);
    return openTab(withHistory({ ...s, tabs: kept, unseen: s.unseen.filter((k) => k === key) }), tab);
}

export function openHubTab(tab: WorkspaceTab): void {
    stepWorkspace(HUB_PANE, (s) => withSoleItem(s, tab));
    revealHubPane();
}

export function showHubHistory(): void {
    openHubTab(HISTORY_TAB);
}

// false, with nothing to step to, so the key passes on
export function stepHubTab(delta: number): boolean {
    const key = stepTab(globalStore.get(workspaceAtom(HUB_PANE)), delta);
    if (key == null) {
        return false;
    }
    activateWorkspaceTab(HUB_PANE, key);
    revealHubPane();
    return true;
}

// History never closes, so with it shown the key passes on
export function closeHubActiveTab(): boolean {
    const active = globalStore.get(workspaceAtom(HUB_PANE)).active;
    if (active == null || active === HISTORY_TAB.kind) {
        return false;
    }
    closeWorkspaceTab(HUB_PANE, active);
    return true;
}

// narrow, the strip and the expanded pane trade places; otherwise the pane collapses to its strip and back
export function toggleHubPane(): boolean {
    if (hubNarrow === true) {
        setWorkspaceExpanded(HUB_PANE, !globalStore.get(workspaceAtom(HUB_PANE)).expanded);
        return true;
    }
    return toggleWorkspaceCollapsed(HUB_PANE);
}
