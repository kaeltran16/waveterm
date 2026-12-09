// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Whether an agent's brainstorm, canvas or judge is showing, and the one way to show or hide each. In the Terminal
// view one takes over the center (its `mode`); in Rendered it is the workspace pane's tab, shown while that tab is the
// active tab of an uncollapsed pane. Every key, badge, poller and router asks here, so the two views never drift.

import { globalStore } from "@/app/store/jotaiStore";
import { useAtomValue } from "jotai";
import type { AgentsViewModel } from "./agents";
import { brainstormAtom, openKickoffTab, setBrainstormMode, stampBrainstormViewed } from "./brainstormstore";
import { canvasStateAtom, setCanvasMode, setMarking, stampCanvasViewed } from "./canvasstore";
import { judgeModeAtom, judgeRecordsAtom, setJudgeMode, type JudgeMode } from "./judgestore";
import { canRender, pickerFlipAtom, viewModeAtom } from "./renderedmode";
import { focusSubagentAtom } from "./subagentsstore";
import type { WorkspaceState } from "./workspacemodel";
import { closeWorkspaceTab, openWorkspaceTab, rendersNow, workspaceAtom } from "./workspacestore";

export type PaneKind = "brainstorm" | "canvas" | "judge";

// in Rendered each has its own tab, so an agent with several shows whichever tab is active. In Terminal the Judge view,
// while on, covers the others; an agent with a brainstorm never shows its canvas there: the brainstorm pane opens its
// boards. judge is null for an agent with no judge yet
export function shownPane(
    rendered: boolean,
    brainstorm: { mode: "terminal" | "brainstorm" } | null,
    canvas: { mode: "terminal" | "canvas" } | null,
    judge: { mode: JudgeMode } | null,
    ws: WorkspaceState
): PaneKind | null {
    if (rendered) {
        if (ws.collapsed) {
            return null;
        }
        if (ws.active === "brainstorm" && brainstorm != null) {
            return "brainstorm";
        }
        if (ws.active === "judge" && judge != null) {
            return "judge";
        }
        return ws.active === "canvas" && canvas != null ? "canvas" : null;
    }
    if (judge?.mode === "judge") {
        return "judge";
    }
    const kind: PaneKind | null = brainstorm != null ? "brainstorm" : canvas != null ? "canvas" : null;
    if (kind == null) {
        return null;
    }
    const on = kind === "brainstorm" ? brainstorm!.mode === "brainstorm" : canvas!.mode === "canvas";
    return on ? kind : null;
}

function judgeOf(agentId: string): { mode: JudgeMode } | null {
    return globalStore.get(judgeRecordsAtom(agentId)).length > 0
        ? { mode: globalStore.get(judgeModeAtom(agentId)) }
        : null;
}

// reads the per-agent atoms whenstate.ts's watchFocusedCanvas subscribes, so the key hints follow a change here
export function paneShown(model: AgentsViewModel, agentId: string): PaneKind | null {
    const brainstorm = globalStore.get(brainstormAtom(agentId));
    return shownPane(
        rendersNow(model, agentId),
        kickoffOnTab(model, agentId) ? null : brainstorm,
        globalStore.get(canvasStateAtom(agentId)),
        judgeOf(agentId),
        globalStore.get(workspaceAtom(agentId))
    );
}

// a conductor's kickoff shows on its Initiative tab (openKickoffTab), never as the brainstorm pane. That tab lives only
// in the Rendered view, so an agent that cannot render yet (pi while booting) keeps the pane as its way in
function kickoffOnTab(model: AgentsViewModel, agentId: string): boolean {
    if (globalStore.get(brainstormAtom(agentId))?.file?.kickoff == null) {
        return false;
    }
    const agent = globalStore.get(model.agentsAtom).find((a) => a.id === agentId);
    return agent != null && canRender(agent, { ended: false, stage: false });
}

// paneShown for a component: it subscribes to what paneShown reads, so the caller redraws when any of it changes
export function usePaneShown(model: AgentsViewModel, agentId: string): PaneKind | null {
    useAtomValue(model.agentsAtom);
    useAtomValue(focusSubagentAtom);
    useAtomValue(viewModeAtom(agentId));
    useAtomValue(pickerFlipAtom(agentId));
    useAtomValue(brainstormAtom(agentId));
    useAtomValue(canvasStateAtom(agentId));
    useAtomValue(judgeRecordsAtom(agentId));
    useAtomValue(judgeModeAtom(agentId));
    useAtomValue(workspaceAtom(agentId));
    return paneShown(model, agentId);
}

// the tab beside the transcript, for a Rendered card, which has no model and is Rendered by being drawn
export function openPaneTab(agentId: string, kind: PaneKind, now: number): void {
    if (kind === "brainstorm" && openKickoffTab(agentId, now)) {
        return;
    }
    if (kind === "brainstorm") {
        stampBrainstormViewed(agentId, now);
    } else if (kind === "canvas") {
        stampCanvasViewed(agentId, now);
    }
    openWorkspaceTab(agentId, { kind });
}

// in Terminal: the Judge view goes when another pane is asked for, so the one asked for is the one shown
function setTerminalMode(agentId: string, kind: PaneKind, on: boolean, now: number): void {
    if (kind === "judge") {
        setJudgeMode(agentId, on ? "judge" : "terminal");
        return;
    }
    if (on) {
        setJudgeMode(agentId, "terminal");
    }
    if (kind === "brainstorm") {
        setBrainstormMode(agentId, on ? "brainstorm" : "terminal", now);
    } else {
        setCanvasMode(agentId, on ? "canvas" : "terminal", now);
    }
}

// shows or hides the agent's brainstorm, canvas or judge in the view it is in: its tab in Rendered, the center in
// Terminal
export function showPane(model: AgentsViewModel, agentId: string, kind: PaneKind, on: boolean, now: number): void {
    // asking for a kickoff in Terminal moves to Rendered, where its Initiative tab is
    if (on && kind === "brainstorm" && kickoffOnTab(model, agentId)) {
        globalStore.set(pickerFlipAtom(agentId), null);
        globalStore.set(viewModeAtom(agentId), "rendered");
        openPaneTab(agentId, kind, now);
        return;
    }
    if (!rendersNow(model, agentId)) {
        setTerminalMode(agentId, kind, on, now);
        return;
    }
    if (on) {
        openPaneTab(agentId, kind, now);
        return;
    }
    // a mark is drawn over the board where it sits on screen, so it goes with the tab, as with the center pane
    if (kind === "canvas") {
        setMarking(agentId, false);
    }
    closeWorkspaceTab(agentId, kind);
}
