// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The workspace pane the keymap acts on, whichever host draws it (the Agent surface's Rendered view, the Cockpit zoom,
// Hub), and which side of it has the keyboard. The bindings and each host's marker read this one model, so a tab's
// keys work wherever the tab shows.

import { globalStore } from "@/app/store/jotaiStore";
import type { KeyContext } from "@/app/store/keybindings/types";
import { hubPaneNarrow, stepHubTab, toggleHubPane } from "@/app/view/jarvis/jarvisstore";
import { useAtomValue } from "jotai";
import type { AgentsViewModel, SurfaceKey } from "./agents";
import { cockpitZoomAtom } from "./cockpitsessionstore";
import { stepTab } from "./cockpitzoommodel";
import { conductorsAtom } from "./conductorstore";
import { bareEffortId } from "./initiativecards";
import type { PageMove } from "./transcriptcursormodel";
import { pageWithin } from "./usetranscriptcursor";
import { HUB_PANE, paneShape, tabFixed, tabKey, type WorkspaceState, type WorkspaceTab } from "./workspacemodel";
import { noteTabCloses } from "./workspacenotestore";
import {
    activateWorkspaceTab,
    closeWorkspaceTab,
    keyboardSideAtom,
    rendersNow,
    setKeyboardSide,
    setWorkspaceCollapsed,
    setWorkspaceExpanded,
    toggleWorkspaceCollapsed,
    workspaceAtom,
} from "./workspacestore";

export type PaneHost = { kind: "agent" | "zoom" | "hub"; paneKey: string; agentId: string | null };

export type KeyboardSide = "left" | "pane";

// the pane the surface draws, tabs or not; none for Terminal's canvas, brainstorm or judge center, which is not the pane
function hostOn(model: AgentsViewModel, surface: SurfaceKey): PaneHost | null {
    switch (surface) {
        case "agent": {
            const id = globalStore.get(model.focusIdAtom);
            return id != null && rendersNow(model, id) ? { kind: "agent", paneKey: id, agentId: id } : null;
        }
        case "cockpit": {
            const id = globalStore.get(cockpitZoomAtom);
            return id != null ? { kind: "zoom", paneKey: id, agentId: id } : null;
        }
        case "jarvis":
            return { kind: "hub", paneKey: HUB_PANE, agentId: null };
        default:
            return null;
    }
}

const paneOf = (host: PaneHost): WorkspaceState => globalStore.get(workspaceAtom(host.paneKey));

// a pane with no tabs is not drawn, so it has no keys
export function shownPaneHost(model: AgentsViewModel, surface: SurfaceKey): PaneHost | null {
    const host = hostOn(model, surface);
    return host != null && paneOf(host).tabs.length > 0 ? host : null;
}

// strip: the host draws the pane as its strip unless expanded (Hub, narrow). An expanded pane covers the left side, so
// it has the keyboard whoever holds it; a strip or a collapsed pane never does
export function sideOf(held: string | null, paneKey: string, ws: WorkspaceState, strip: boolean): KeyboardSide {
    switch (paneShape(ws)) {
        case "expanded":
            return "pane";
        case "open":
            return !strip && held === paneKey ? "pane" : "left";
        default:
            return "left";
    }
}

const stripOf = (host: PaneHost): boolean => host.kind === "hub" && hubPaneNarrow();

function sideFor(host: PaneHost, held: string | null): KeyboardSide {
    return sideOf(held, host.paneKey, paneOf(host), stripOf(host));
}

export function keyboardSide(model: AgentsViewModel, surface: SurfaceKey): KeyboardSide {
    const host = shownPaneHost(model, surface);
    return host == null ? "left" : sideFor(host, globalStore.get(keyboardSideAtom));
}

export function onLeftSide(model: AgentsViewModel, ctx: KeyContext): boolean {
    return keyboardSide(model, ctx.surface) === "left";
}

export function onPaneSide(model: AgentsViewModel, ctx: KeyContext): boolean {
    return keyboardSide(model, ctx.surface) === "pane";
}

// for the host drawing the pane, which already knows it is shown; model keeps the signature the keymap's helpers share
export function useKeyboardSide(_model: AgentsViewModel, paneKey: string, strip = false): KeyboardSide {
    const held = useAtomValue(keyboardSideAtom);
    const ws = useAtomValue(workspaceAtom(paneKey));
    return sideOf(held, paneKey, ws, strip);
}

// l to the pane, which must be open beside the left side; h to the left, restoring an expanded pane to reveal it
export function moveKeyboard(model: AgentsViewModel, surface: SurfaceKey, side: KeyboardSide): boolean {
    const host = shownPaneHost(model, surface);
    if (host == null || keyboardSide(model, surface) === side) {
        return false;
    }
    if (side === "pane") {
        if (sideFor(host, host.paneKey) !== "pane") {
            return false;
        }
        setKeyboardSide(host.paneKey);
        return true;
    }
    setWorkspaceExpanded(host.paneKey, false);
    setKeyboardSide(null);
    return true;
}

// wraps, and shows the tab: a collapsed pane opens, Hub's narrow strip expands. The side stays where it was
export function stepPaneTab(host: PaneHost, delta: 1 | -1): boolean {
    if (host.kind === "hub") {
        return stepHubTab(delta);
    }
    const key = stepTab(paneOf(host), delta);
    if (key == null) {
        return false;
    }
    activateWorkspaceTab(host.paneKey, key);
    setWorkspaceCollapsed(host.paneKey, false);
    return true;
}

function conductorEffortId(paneKey: string): string | null {
    const conducted = globalStore.get(conductorsAtom)[paneKey]?.oref;
    return conducted != null ? bareEffortId(conducted) : null;
}

// the shown tab x closes: a fixed tab (tabFixed) has no close, so neither has the key
export function closableShownTab(host: PaneHost): WorkspaceTab | null {
    const ws = paneOf(host);
    const shown = ws.tabs.find((t) => tabKey(t) === ws.active);
    return shown == null || tabFixed(shown, conductorEffortId(host.paneKey)) ? null : shown;
}

// a note tab with unsaved edits asks for a second press
export function closeShownTab(host: PaneHost): boolean {
    const shown = closableShownTab(host);
    if (shown == null) {
        return false;
    }
    if (shown.kind === "note" && !noteTabCloses(host.paneKey, shown.ref, "key")) {
        return true;
    }
    closeWorkspaceTab(host.paneKey, tabKey(shown));
    return true;
}

const PANE_DOM = "[data-workspace-pane]";

// PgUp, PgDn, Home and End on the shown tab: whatever scrolls in it (a File tab registers its editor). The pane on
// screen is the one drawn: the Agent surface's stays mounted, hidden, while another surface shows
export function pageShownTab(move: PageMove): boolean {
    const pane = Array.from(document.querySelectorAll(PANE_DOM)).find((p) => p.checkVisibility());
    return pane != null && pageWithin(pane, move);
}

// a pane that collapses (Hub narrow: returns to its strip) lets go of the keyboard, so a restore lands left
export function togglePaneCollapsed(host: PaneHost): boolean {
    if (paneOf(host).tabs.length === 0) {
        return false;
    }
    const done = host.kind === "hub" ? toggleHubPane() : toggleWorkspaceCollapsed(host.paneKey);
    if (done && globalStore.get(keyboardSideAtom) === host.paneKey && sideFor(host, host.paneKey) === "left") {
        setKeyboardSide(null);
    }
    return done;
}

// a side held by a pane that leaves the screen is dropped, so coming back lands on the left side. Only a change of what
// is shown checks, never the side's own write: a router open may open B's tab before it lands on B
export function watchPaneHost(model: AgentsViewModel): () => void {
    const check = () => {
        const held = globalStore.get(keyboardSideAtom);
        if (held != null && held !== shownPaneHost(model, globalStore.get(model.surfaceAtom))?.paneKey) {
            setKeyboardSide(null);
        }
    };
    const unsubs = [model.surfaceAtom, model.focusIdAtom, cockpitZoomAtom].map((a) => globalStore.sub(a, check));
    return () => unsubs.forEach((u) => u());
}
