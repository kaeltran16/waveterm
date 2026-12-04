// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Jarvis surface state. The surface UNMOUNTS on nav-switch (only the agent surface stays mounted), so
// every survive-worthy value lives here as a module atom, never component useState.

import { globalStore } from "@/app/store/jotaiStore";
import { stepTab } from "@/app/view/agents/cockpitzoommodel";
import { HUB_PANE, openTab, type WorkspaceState, type WorkspaceTab } from "@/app/view/agents/workspacemodel";
import {
    activateWorkspaceTab,
    closeWorkspaceTab,
    openWorkspaceTab,
    setWorkspaceCollapsed,
    setWorkspaceExpanded,
    stepWorkspace,
    toggleWorkspaceCollapsed,
    workspaceAtom,
} from "@/app/view/agents/workspacestore";
import { atom, type PrimitiveAtom } from "jotai";
import type { EffortIndex } from "./briefrows";
import type { RowRename } from "./sidebarnotes";

// The project the Profile window (run defaults) is open on: null closed, "" on the window's own first pick.
// Module-level for the peek's reason: the palette opens it on a project across the surface flip to Jarvis.
export const briefProfileAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;

// The Brief's inline tracker: the chunk row whose note trail the sidebar is showing, and the keys of the
// note cards toggled open. Here rather than inside briefsurface because Escape has to claim them ahead of
// esc-home (bindings.ts), the same way the Vault's reader overlay does — a single press must close the
// note you are reading, not the note AND the surface.
export const noteChunkAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;
export const readingNoteAtom = atom<Set<string>>(new Set<string>()) as PrimitiveAtom<Set<string>>;
// The last tracker row rename that landed, so the Chunk sidebar can tell its chunk being renamed (keep the
// draft) from a move to another chunk (drop it): a rename changes the row id the sidebar is keyed on.
export const lastRowRenameAtom = atom<RowRename | null>(null) as PrimitiveAtom<RowRename | null>;

// The one open plan-editing menu (a chunk's status menu or a stage's actions), by row id. Here for the
// same reason: it is the innermost Escape layer, and the dispatcher runs on window capture ahead of any
// listener the menu could register itself.
export const trackerMenuAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;

// Alt+↑/↓ moves the chunk under the Brief cursor. The Brief publishes the handler while the cursor is on
// a chunk, because only it holds the plan the move is computed against.
export const chunkMoveAtom = atom<((dir: "up" | "down") => void) | null>(null) as PrimitiveAtom<
    ((dir: "up" | "down") => void) | null
>;

// Opens a chunk in the Brief's inline tracker from outside it (the CDP scenarios). The Brief publishes the
// handler, because only it holds the cursor and the stage overrides the reveal writes to.
export const briefRevealChunkAtom = atom<((effortOref: string, chunk: string) => void) | null>(null) as PrimitiveAtom<
    ((effortOref: string, chunk: string) => void) | null
>;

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

// Hub's workspace pane (HUB_PANE). Every open from Hub or the router goes through openHubTab, so History is always
// its first tab, and an open while the window holds only the pane's strip expands it over the index.

// whether the window leaves the index under its minimum beside the open pane, so the pane draws as its strip. Hub
// sets it from its measured width; module scope so the router's opens read it
export const hubNarrowAtom = atom(false) as PrimitiveAtom<boolean>;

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
    if (globalStore.get(hubNarrowAtom)) {
        setWorkspaceExpanded(HUB_PANE, true);
    } else {
        setWorkspaceCollapsed(HUB_PANE, false);
    }
}

export function openHubTab(tab: WorkspaceTab): void {
    seedHubHistory();
    openWorkspaceTab(HUB_PANE, tab);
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
    if (globalStore.get(hubNarrowAtom)) {
        setWorkspaceExpanded(HUB_PANE, !globalStore.get(workspaceAtom(HUB_PANE)).expanded);
        return true;
    }
    return toggleWorkspaceCollapsed(HUB_PANE);
}
