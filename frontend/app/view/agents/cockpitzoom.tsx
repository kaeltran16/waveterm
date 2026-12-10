// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Cockpit's zoomed view's body: one session's Rendered transcript and composer in the middle, its own workspace
// pane on the right. The zoomed tile draws it under its header (cockpitboard.tsx). Its keys (Esc, [ ], d, Shift+Enter)
// are bindings.ts' cockpit:zoom-*, its transcript's (j/k, Enter, Shift+G) the transcript:* keys, its docked question's
// (digits, and Enter with no cursor) agent:permission-choice-N and agent:ask-submit, and Space the board's
// (usecockpitkeyboard.ts); which tabs a zoom adds is cockpitzoommodel.ts'.

import { useDimensionsWithCallbackRef } from "@/app/hook/useDimensions";
import { globalStore } from "@/app/store/jotaiStore";
import { effortDetailAtom, loadEffortDetail } from "@/app/view/jarvis/effortstore";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import { AnimatePresence } from "motion/react";
import { useEffect } from "react";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import { cockpitViewAtomFor, runWaitAtom } from "./cockpitsessionstore";
import { zoomTabs, type ZoomTabs } from "./cockpitzoommodel";
import { conductorsAtom } from "./conductorstore";
import { bareEffortId } from "./initiativecards";
import { useKeyboardSide } from "./panehost";
import { canRender } from "./renderedmode";
import { RenderedView } from "./renderedview";
import { isEndedWorkerId } from "./runlineage";
import { handedOff, paneShape, tabKey, type WorkspaceTab } from "./workspacemodel";
import { markedSide, SideMarker, takeSide, WorkspacePane } from "./workspacepane";
import {
    activateWorkspaceTab,
    openWorkspaceTab,
    pushWorkspaceTab,
    seedConductorRow,
    updateWorkspaceTab,
    workspaceAtom,
    workspaceWidthAtom,
} from "./workspacestore";

export function CockpitZoom({
    model,
    agent,
    tab,
}: {
    model: AgentsViewModel;
    agent: AgentVM;
    // the tab to show, over the default run's
    tab: WorkspaceTab | null;
}) {
    useZoomTabs(model, agent.id, tab);
    return <ZoomBody model={model} agent={agent} />;
}

// On zoom: the session's runs and initiatives join its pane and the default run, or the tab asked for, shows. Applied at once
// from what is cached, then once more after the initiatives load, so a chunk unknown at first is still marked; the
// second pass never moves the shown tab.
function useZoomTabs(model: AgentsViewModel, agentId: string, tab: WorkspaceTab | null): void {
    useEffect(() => {
        let live = true;
        const decide = (): ZoomTabs | null => {
            const view = globalStore.get(cockpitViewAtomFor(model));
            const session = [...view.sessions, ...view.idle].find((s) => s.agent.id === agentId);
            if (session == null) {
                return null;
            }
            const waits = Object.fromEntries(session.runs.map((r) => [r.id, globalStore.get(runWaitAtom(r.id))]));
            return zoomTabs(session, waits, globalStore.get(effortDetailAtom), globalStore.get(workspaceAtom(agentId)));
        };
        const first = decide();
        if (first == null) {
            return;
        }
        // a conductor zoomed before its first focus on the Agent surface: its initiative still comes first
        const conducted = globalStore.get(conductorsAtom)[agentId];
        if (conducted != null) {
            seedConductorRow(agentId, bareEffortId(conducted.oref), handedOff(conducted));
        }
        applyZoomTabs(agentId, first, tab == null);
        if (tab != null) {
            openWorkspaceTab(agentId, tab);
        }
        const efforts = [...new Set(first.tabs.flatMap((t) => (t.kind === "initiative" ? [t.effortId] : [])))];
        void Promise.allSettled(efforts.map((id) => loadEffortDetail(`effort:${id}`))).then(() => {
            const again = live ? decide() : null;
            if (again != null) {
                applyZoomTabs(agentId, again, false);
            }
        });
        return () => {
            live = false;
        };
    }, [model, agentId]);
}

function applyZoomTabs(agentId: string, z: ZoomTabs, activate: boolean): void {
    for (const t of z.tabs) {
        pushWorkspaceTab(agentId, t);
        if (t.kind === "initiative" && t.open !== undefined) {
            updateWorkspaceTab(agentId, tabKey(t), { open: t.open });
        }
    }
    if (activate && z.activate != null) {
        activateWorkspaceTab(agentId, z.activate);
    }
}

// the transcript and composer in the middle, the session's own pane on the right while it has tabs
function ZoomBody({ model, agent }: { model: AgentsViewModel; agent: AgentVM }) {
    const ws = useAtomValue(workspaceAtom(agent.id));
    const shape = paneShape(ws);
    const [rowRef, , rowRect] = useDimensionsWithCallbackRef<HTMLDivElement>();
    const renders = canRender(agent, { ended: isEndedWorkerId(agent.id), stage: false });
    const side = useKeyboardSide(model, agent.id);
    const marked = markedSide(side, shape);
    return (
        <div ref={rowRef} data-keyboard-side={side} className="relative flex min-w-0 flex-1">
            <div
                data-cockpit-zoom-center
                className={cn(
                    "flex min-w-0 flex-col",
                    shape === "expanded" ? "invisible absolute inset-0" : "relative flex-1"
                )}
                {...takeSide(null)}
            >
                <SideMarker side="left" on={marked === "left"} />
                {renders ? (
                    <RenderedView key={agent.id} model={model} agent={agent} />
                ) : (
                    <div className="flex flex-1 items-center justify-center text-[13px] text-muted">
                        This session has no Rendered view. Shift+Enter opens it on the Agent surface.
                    </div>
                )}
            </div>
            <AnimatePresence>
                {shape !== "none" ? (
                    <WorkspacePane
                        key="workspace"
                        model={model}
                        paneKey={agent.id}
                        agent={agent}
                        ws={ws}
                        availablePx={rowRect?.width ?? null}
                        widthAtom={workspaceWidthAtom}
                        marked={marked === "pane"}
                    />
                ) : null}
            </AnimatePresence>
        </div>
    );
}
