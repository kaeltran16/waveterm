// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Rendered view's workspace pane: the tabs an agent opened beside its transcript, which one is active, and
// whether the pane is collapsed to its strip or expanded over the center. Pure, so the store and the views share one
// set of transitions.

import { ASK_OWNER_USER } from "./childaskmodel";
import { finalStageRunId } from "./finalstage";
import { AUTONOMY_KICKOFF } from "./kickoffmodel";
import { endedVerifierOf, isEndedWorkerId, type Lineage } from "./runlineage";
import type { SessionSection } from "./sessiontabmodel";

export type RunView = "tasks" | "activity" | "graph" | "settings";

// Hub's pane, which has no agent: its tabs live under this key beside every agent's
export const HUB_PANE = "hub";

// the Graph view's mode, its one selected task, and the Focus back trail; kept on the tab so a view swap keeps it
export type RunGraphState = { mode: "lanes" | "focus"; focus: string | null; trail: string[] };

// a drawn board, by its project's channel and its id
export type BoardRef = { channelId: string; boardId: string };

export type WorkspaceTab =
    | { kind: "run"; runId: string; view: RunView; graph?: RunGraphState }
    | { kind: "changes"; selected: string | null }
    | { kind: "file"; path: string; line: number | null }
    // selected: the absolute path of the shown doc; null is the newest
    | { kind: "docs"; selected: string | null }
    // open: the 1-based chunk whose notes are open; undefined is the first active chunk, null is none. Hub's tab only:
    // view, undefined being Timeline with a conductor and Plan without; showAdded marks on Plan the chunks added since
    // handoff (the band's "what it added")
    | { kind: "initiative"; effortId: string; open?: number | null; view?: "timeline" | "plan"; showAdded?: boolean }
    // a handed-off conductor's own account of its initiative (conductortab.tsx)
    | { kind: "conductor"; effortId: string }
    | { kind: "brainstorm" }
    | { kind: "canvas" }
    // the newest /judge of the agent's session (judgepane.tsx)
    | { kind: "judge" }
    // one row per board that drew for this agent since Arc started; closing the tab drops them all
    | { kind: "board"; boards: BoardRef[] }
    // a finished task, read from its lead's run
    | { kind: "task"; runId: string; taskId: string }
    // the run's Final verification. round: the one shown, null for the dag's current round; session: the ended
    // verifier's run id whose row opened it, which marks its round as that session's
    | { kind: "final"; runId: string; round: number | null; session?: string }
    // Claude's session dialogs, one tab per agent, on the section shown
    | { kind: "session"; section: SessionSection }
    // Hub's rest tab: what moved since you last looked
    | { kind: "history" }
    | { kind: "record"; dossierId: string }
    // a channel's new-run launcher, while it has no run
    | { kind: "launcher"; channelId: string }
    // a user note (workspacenotetab.tsx). ref: the note's id, or NEW_NOTE_REF + n for one not saved yet
    | { kind: "note"; ref: string };

export const NEW_NOTE_REF = "new:";

// unseen: the keys of tabs that joined behind the active one and have not been shown since
export type WorkspaceState = {
    tabs: WorkspaceTab[];
    active: string | null;
    collapsed: boolean;
    expanded: boolean;
    unseen: string[];
};

export const EMPTY_WORKSPACE: WorkspaceState = {
    tabs: [],
    active: null,
    collapsed: false,
    expanded: false,
    unseen: [],
};

function seen(state: WorkspaceState, key: string): string[] {
    return state.unseen.includes(key) ? state.unseen.filter((k) => k !== key) : state.unseen;
}

export const DEFAULT_PANE_PX = 600;
export const MIN_PANE_PX = 360;
export const MIN_TRANSCRIPT_PX = 360;
export const STRIP_PX = 44;

// one tab per key, so a second click on the same link activates its tab rather than piling up a duplicate
export function tabKey(tab: WorkspaceTab): string {
    switch (tab.kind) {
        case "run":
            return `run:${tab.runId}`;
        case "file":
            return `file:${tab.path}`;
        case "initiative":
            return `initiative:${tab.effortId}`;
        case "conductor":
            return `conductor:${tab.effortId}`;
        case "task":
            return `task:${tab.runId}:${tab.taskId}`;
        case "final":
            return `final:${tab.runId}`;
        case "record":
            return `record:${tab.dossierId}`;
        case "launcher":
            return `launcher:${tab.channelId}`;
        case "note":
            return `note:${tab.ref}`;
        default:
            return tab.kind;
    }
}

// the transcript keeps its minimum until the pane reaches its own, which then wins: a pane under 360 holds no tab
export function paneWidth(stored: number, availablePx: number): number {
    const want = Number.isFinite(stored) ? stored : DEFAULT_PANE_PX;
    return Math.max(MIN_PANE_PX, Math.min(want, availablePx - MIN_TRANSCRIPT_PX));
}

// reopening a key keeps the tab's sub-state (a Run tab's view, the Changes selection), except a File tab's line,
// which is what the new link cites, a Docs tab's selection when the new open names a doc, and a Session tab's section
export function openTab(state: WorkspaceState, tab: WorkspaceTab): WorkspaceState {
    const key = tabKey(tab);
    const at = state.tabs.findIndex((t) => tabKey(t) === key);
    const replaces = tab.kind === "file" || tab.kind === "session" || (tab.kind === "docs" && tab.selected != null);
    const tabs = at < 0 ? [...state.tabs, tab] : replaces ? state.tabs.map((t, i) => (i === at ? tab : t)) : state.tabs;
    return { ...state, tabs, active: key, collapsed: false, unseen: seen(state, key) };
}

// joins the pane without taking it over: behind the active tab, marked unseen, a collapsed pane left collapsed. With no
// pane yet there is nothing to take over, so the tab opens it
export function addTab(state: WorkspaceState, tab: WorkspaceTab): WorkspaceState {
    if (state.tabs.length === 0) {
        return openTab(state, tab);
    }
    const key = tabKey(tab);
    if (state.active === key) {
        return state;
    }
    const has = state.tabs.some((t) => tabKey(t) === key);
    const unseen = state.unseen.includes(key) ? state.unseen : [...state.unseen, key];
    return { ...state, tabs: has ? state.tabs : [...state.tabs, tab], unseen };
}

const HISTORY_KEY = "history";

// closing the active tab activates its right neighbour, else its left; the pane goes with its last tab. History never
// closes: it is what Hub's pane falls back to
export function closeTab(state: WorkspaceState, key: string): WorkspaceState {
    const at = state.tabs.findIndex((t) => tabKey(t) === key);
    if (at < 0 || key === HISTORY_KEY) {
        return state;
    }
    const tabs = state.tabs.filter((_, i) => i !== at);
    if (tabs.length === 0) {
        return EMPTY_WORKSPACE;
    }
    const active = state.active === key ? tabKey(tabs[Math.min(at, tabs.length - 1)]) : state.active;
    return { ...state, tabs, active, unseen: state.unseen.filter((k) => k !== key && k !== active) };
}

export function activateTab(state: WorkspaceState, key: string): WorkspaceState {
    if (state.active === key || !state.tabs.some((t) => tabKey(t) === key)) {
        return state;
    }
    return { ...state, active: key, unseen: seen(state, key) };
}

const BOARD_KEY = "board";

function boardsOf(state: WorkspaceState): BoardRef[] {
    const tab = state.tabs.find((t) => t.kind === "board");
    return tab?.kind === "board" ? tab.boards : [];
}

// a board that drew joins the Board tab as addTab joins a tab: its row stays where it is when it draws again, and a new
// board's row goes after the others
export function joinBoard(state: WorkspaceState, ref: BoardRef): WorkspaceState {
    const rows = boardsOf(state);
    const boards = rows.some((b) => b.boardId === ref.boardId) ? rows : [...rows, ref];
    return updateTab(addTab(state, { kind: "board", boards }), BOARD_KEY, { boards });
}

// a board has one home: its row leaves this Board tab, and a tab left with no rows closes
export function dropBoard(state: WorkspaceState, boardId: string): WorkspaceState {
    const rows = boardsOf(state);
    if (!rows.some((b) => b.boardId === boardId)) {
        return state;
    }
    const boards = rows.filter((b) => b.boardId !== boardId);
    return boards.length === 0 ? closeTab(state, BOARD_KEY) : updateTab(state, BOARD_KEY, { boards });
}

// a patch only changes a tab's sub-state: one that would change its kind or key is refused
export function updateTab(state: WorkspaceState, key: string, patch: Partial<WorkspaceTab>): WorkspaceState {
    const at = state.tabs.findIndex((t) => tabKey(t) === key);
    if (at < 0) {
        return state;
    }
    const next = { ...state.tabs[at], ...patch } as WorkspaceTab;
    if (next.kind !== state.tabs[at].kind || tabKey(next) !== key) {
        return state;
    }
    return { ...state, tabs: state.tabs.map((t, i) => (i === at ? next : t)) };
}

// a tab that becomes another in place (a new note's first save gives it the note's id): its position, and whether it is
// active or unseen, carry over. Refused when the new key is already in the pane, which would make two tabs of one key
export function rekeyTab(state: WorkspaceState, key: string, tab: WorkspaceTab): WorkspaceState {
    const at = state.tabs.findIndex((t) => tabKey(t) === key);
    const next = tabKey(tab);
    if (at < 0 || state.tabs.some((t) => tabKey(t) === next)) {
        return state;
    }
    return {
        ...state,
        tabs: state.tabs.map((t, i) => (i === at ? tab : t)),
        active: state.active === key ? next : state.active,
        unseen: state.unseen.map((k) => (k === key ? next : k)),
    };
}

// collapsed and expanded never hold together: collapsing clears expanded, expanding restores the pane
export function setCollapsed(state: WorkspaceState, collapsed: boolean): WorkspaceState {
    if (state.tabs.length === 0 || state.collapsed === collapsed) {
        return state;
    }
    return { ...state, collapsed, expanded: collapsed ? false : state.expanded };
}

export function setExpanded(state: WorkspaceState, expanded: boolean): WorkspaceState {
    if (state.tabs.length === 0 || state.expanded === expanded) {
        return state;
    }
    return { ...state, expanded, collapsed: expanded ? false : state.collapsed };
}

export function toggleCollapsed(state: WorkspaceState): WorkspaceState {
    return setCollapsed(state, !state.collapsed);
}

export type PaneShape = "none" | "open" | "strip" | "expanded";

// what the surface draws: no pane, the pane beside the transcript, the collapsed strip, or the pane over the center
export function paneShape(state: WorkspaceState): PaneShape {
    if (state.tabs.length === 0) {
        return "none";
    }
    return state.collapsed ? "strip" : state.expanded ? "expanded" : "open";
}

// name: the run's title for a Run tab, the topic for Brainstorm and Canvas, the initiative's title; a run not loaded
// yet shows its id
export function tabLabel(tab: WorkspaceTab, name: string | undefined): string {
    switch (tab.kind) {
        case "run":
            return `Run · ${name || tab.runId}`;
        case "changes":
            return "Changes";
        case "file":
            return tab.path.split(/[\\/]/).pop() || tab.path;
        case "docs":
            return "Docs";
        case "initiative":
            return name ? `Initiative · ${name}` : "Initiative";
        case "conductor":
            return "Conductor";
        case "brainstorm":
            return name ? `Brainstorm · ${name}` : "Brainstorm";
        case "canvas":
            return name ? `Mockups · ${name}` : "Mockups";
        case "board":
            return "Boards";
        case "task":
            return `Task · ${tab.taskId}`;
        case "final":
            return "Final";
        case "session":
            return "Session";
        case "judge":
            return "Judge";
        case "history":
            return "History";
        case "record":
            return name ? `Record · ${name}` : "Record";
        case "launcher":
            return name ? `New run · ${name}` : "New run";
        case "note":
            return name ? `Note · ${name}` : tab.ref.startsWith(NEW_NOTE_REF) ? "Note · New note" : "Note";
    }
}

const CHANGES_TAB: WorkspaceTab = { kind: "changes", selected: null };

// the tabs a finished row's pane opens with, the first one shown: a done worker's task, the Final stage's current
// round, an ended verifier's own round. An ended plan reviewer has none, nor does a row the lineage has not placed
export function finishedRowTabs(id: string, lineage: Lineage): WorkspaceTab[] {
    const stageRunId = finalStageRunId(id);
    if (stageRunId != null) {
        return [{ kind: "final", runId: stageRunId, round: null }, CHANGES_TAB];
    }
    const role = isEndedWorkerId(id) ? lineage.roles[id] : undefined;
    if (role?.kind === "worker") {
        return [{ kind: "task", runId: role.leadRunId, taskId: role.taskId }, CHANGES_TAB];
    }
    const run = role?.kind === "stage" ? lineage.runs[role.leadRunId] : undefined;
    const verifierRunId = run ? endedVerifierOf(run, id) : undefined;
    if (run == null || verifierRunId == null) {
        return [];
    }
    return [
        { kind: "final", runId: run.runId, round: run.dag?.final?.round ?? null, session: verifierRunId },
        CHANGES_TAB,
    ];
}

// a conductor's pane holds the initiative it conducts, never a run's own views: those live on the run's lead row
export function conductorRefuses(tab: WorkspaceTab): tab is Extract<WorkspaceTab, { kind: "run" | "task" | "final" }> {
    return tab.kind === "run" || tab.kind === "task" || tab.kind === "final";
}

// a conductor is past its kickoff: the Conductor tab joins its pane
export function handedOff(initiative: EffortSummary | undefined): boolean {
    const state = initiative?.autonomy?.state;
    return state != null && state !== AUTONOMY_KICKOFF;
}

function moveFirst(state: WorkspaceState, key: string): WorkspaceState {
    const at = state.tabs.findIndex((t) => tabKey(t) === key);
    return { ...state, tabs: [state.tabs[at], ...state.tabs.filter((_, i) => i !== at)] };
}

// a conductor's pane: its initiative first (a held one moved there, keeping its open chunk), its run, task and final
// tabs gone. The initiative shows when the pane showed nothing or a dropped tab, else joins unseen. Once handed off, the
// Conductor tab goes before it, and shows when the initiative would show or already did: during the kickoff the
// Initiative tab holds the kickoff, so it alone is seeded
export function seedConductor(state: WorkspaceState, effortId: string, handedOff: boolean): WorkspaceState {
    const kept = state.tabs.filter(conductorRefuses).reduce((s, t) => closeTab(s, tabKey(t)), state);
    const tab: WorkspaceTab = { kind: "initiative", effortId };
    const key = tabKey(tab);
    const held = kept.tabs.some((t) => tabKey(t) === key);
    const s = moveFirst(kept.active !== state.active ? openTab(kept, tab) : held ? kept : addTab(kept, tab), key);
    if (!handedOff) {
        return s;
    }
    const conductor: WorkspaceTab = { kind: "conductor", effortId };
    const conductorKey = tabKey(conductor);
    const has = s.tabs.some((t) => tabKey(t) === conductorKey);
    return moveFirst(s.active === key ? openTab(s, conductor) : has ? s : addTab(s, conductor), conductorKey);
}

// the conductor's own Initiative and Conductor tabs stay while it conducts, and Hub's History always: the pane has no
// close for them
export function tabFixed(tab: WorkspaceTab, conductorEffortId: string | null): boolean {
    if (tab.kind === "history") {
        return true;
    }
    const own = tab.kind === "initiative" || tab.kind === "conductor";
    return own && conductorEffortId != null && tab.effortId === conductorEffortId;
}

export const TAB_GAP_PX = 2;

// decided from every tab's full width, never the compacted ones, so dropping to icons cannot flip the decision back;
// shown is the active tab's index (-1 for none), which always keeps its label
export function iconOnlyTabs(fullWidths: number[], roomPx: number, shown: number): boolean[] {
    const need = fullWidths.reduce((sum, w) => sum + w, 0) + TAB_GAP_PX * Math.max(0, fullWidths.length - 1);
    return fullWidths.map((_, i) => need > roomPx && i !== shown);
}

export type TabBox = { x: number; w: number };

// where each tab sits once the strip settles, from every tab's full and icon-only width and which draw icon-only
// (iconOnlyTabs). Still short of room, the shown tab gives up label as the strip's flex shrinks it, never below its
// icon. The highlight heads here, so a tab still opening or narrowing never drags it along
export function settledTabBoxes(
    fullWidths: number[],
    iconWidths: number[],
    iconOnly: boolean[],
    roomPx: number,
    shown: number
): TabBox[] {
    const widths = fullWidths.map((w, i) => (iconOnly[i] ? iconWidths[i] : w));
    const need = widths.reduce((sum, w) => sum + w, 0) + TAB_GAP_PX * Math.max(0, widths.length - 1);
    if (need > roomPx && shown >= 0) {
        widths[shown] = Math.max(iconWidths[shown], widths[shown] - (need - roomPx));
    }
    let x = 0;
    return widths.map((w) => {
        const box = { x, w };
        x += w + TAB_GAP_PX;
        return box;
    });
}

export type WaitInput = {
    // each run's dag asks, as childAsksAtom holds them
    runAsks: Record<string, { owner?: string }[]>;
    // the agent's brainstorm waits on the user
    brainstormAsking: boolean;
    // the runs whose current Final round failed
    failedFinals: string[];
    // the initiative the agent's brainstorm is the kickoff of, whose tab holds the kickoff and its wait
    kickoffEffort: string | null;
    // the wait cards of the initiative the pane's agent conducts (its overview's), 0 when none or not loaded
    conductorWaits: number;
};

function userAsks(input: WaitInput, runId: string): number {
    return (input.runAsks[runId] ?? []).filter((a) => a.owner === ASK_OWNER_USER).length;
}

// what a tab holds that waits on you: a Run tab's user-owned asks, one for an asking Brainstorm tab (on the initiative's
// tab instead when the brainstorm is its kickoff), and one for a Final tab whose current round failed while its run asks
// you something, and the Conductor tab's wait cards
export function tabWaiting(tab: WorkspaceTab, input: WaitInput): number {
    switch (tab.kind) {
        case "run":
            return userAsks(input, tab.runId);
        case "final":
            return input.failedFinals.includes(tab.runId) && userAsks(input, tab.runId) > 0 ? 1 : 0;
        case "brainstorm":
            return input.brainstormAsking && input.kickoffEffort == null ? 1 : 0;
        case "initiative":
            return input.brainstormAsking && input.kickoffEffort === tab.effortId ? 1 : 0;
        case "conductor":
            return input.conductorWaits;
        default:
            return 0;
    }
}
