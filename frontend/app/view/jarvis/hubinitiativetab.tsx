// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Hub's Initiative tab: the initiative's head, then its Timeline or its Plan. The Agent surface and the Cockpit zoom
// draw the conductor overview instead (workspaceinitiativetab.tsx).

import { cardVariants, indicatorSlide } from "@/app/element/motiontokens";
import { TickNumber } from "@/app/element/ticknumber";
import { ViewSwap } from "@/app/element/viewswap";
import { atoms } from "@/app/store/global";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import type { WaitCard } from "@/app/view/agents/initiativeoverviewmodel";
import { HUB_PANE, tabKey, type WorkspaceTab } from "@/app/view/agents/workspacemodel";
import { Header, useOverview } from "@/app/view/agents/workspaceoverview";
import { openWorkspaceTab, updateWorkspaceTab } from "@/app/view/agents/workspacestore";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { AnimatePresence, motion, type Transition } from "motion/react";
import { useEffect, useState } from "react";
import { AutonomyBandView } from "./autonomyband";
import { SMALL_BTN } from "./briefstyle";
import { briefUndo } from "./briefundo";
import { effortDetailAtom, loadEffortDetail, setChunkStatus } from "./effortstore";
import { HubPlanView } from "./hubplanview";
import { PinnedLines, TimelineFeed, useHubTimeline, type TimelineActions } from "./hubtimeline";
import { openTarget } from "./openref";
import { ALWAYS_REFETCH } from "./peek/peekeffort";

type InitiativeTab = Extract<WorkspaceTab, { kind: "initiative" }>;
type View = NonNullable<InitiativeTab["view"]>;

const INSTANT: Transition = { duration: 0 };
const PAUSED = "paused";
const BLOCKED = "blocked";
const PENDING = "pending";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type HubInitiativeTabProps = {
    model: AgentsViewModel;
    tab: InitiativeTab;
};

// the effort:update sync mounted in the shell keeps the cached detail current; the tab loads it once, past any cache
export function HubInitiativeTab({ model, tab }: HubInitiativeTabProps) {
    const oref = "effort:" + tab.effortId;
    const effort = useAtomValue(effortDetailAtom).get(oref);
    const [failed, setFailed] = useState<string | null>(null);
    useEffect(() => {
        setFailed(null);
        loadEffortDetail(oref, ALWAYS_REFETCH).catch((e) => setFailed(message(e)));
    }, [oref]);
    if (effort == null) {
        return (
            <div data-hub-initiative={tab.effortId} className="flex min-h-0 flex-1 flex-col">
                {failed != null ? (
                    <span className="p-5 text-[12.5px] text-muted">Couldn’t load this initiative · {failed}</span>
                ) : null}
            </div>
        );
    }
    return <Loaded model={model} effort={effort} tab={tab} />;
}

function Loaded({ model, effort, tab }: { model: AgentsViewModel; effort: Effort; tab: InitiativeTab }) {
    const o = useOverview(model, effort);
    const timeline = useHubTimeline(model, effort);
    const now = useAtomValue(model.structuralNowAtom);
    const conducted = effort.autonomy != null;
    const view: View = tab.view ?? (conducted ? "timeline" : "plan");
    const key = tabKey(tab);
    const oref = "effort:" + effort.oid;
    const actions: TimelineActions = {
        onChunk: (n) => updateWorkspaceTab(HUB_PANE, key, { view: "plan", open: n }),
        onOpenRun: (runId) => openWorkspaceTab(HUB_PANE, { kind: "run", runId, view: "activity" }),
        onOpenAgent: (tabId) => fireAndForget(() => openTarget(model, { kind: "agent", tabId })),
    };
    const done = effort.chunks.filter((c) => c.status === "done").length;
    return (
        <div
            data-hub-initiative={effort.oid}
            data-hub-initiative-view={view}
            className="@container flex min-h-0 flex-1 flex-col"
        >
            <div className="flex min-h-0 flex-1 flex-col gap-[14px] overflow-y-auto px-[18px] py-[16px]">
                <Header o={o} />
                {conducted ? (
                    <AutonomyBandView
                        model={model}
                        effort={effort}
                        onWhatItAdded={() =>
                            updateWorkspaceTab(HUB_PANE, key, { view: "plan", showAdded: !tab.showAdded })
                        }
                    />
                ) : null}
                {conducted ? <ParkedCards oref={oref} cards={o.cards} /> : null}
                <PinnedLines pinned={timeline.pinned} now={now} actions={actions} />
                <ViewSwitch
                    effortId={effort.oid}
                    view={view}
                    newCount={timeline.newCount}
                    plan={`${done}/${effort.chunks.length}`}
                    onPick={(next) => updateWorkspaceTab(HUB_PANE, key, { view: next })}
                />
                <ViewSwap swapKey={view} className="flex flex-none flex-col">
                    {view === "timeline" ? (
                        <TimelineFeed
                            effortId={effort.oid}
                            timeline={timeline}
                            paused={effort.autonomy?.state === PAUSED}
                            actions={actions}
                        />
                    ) : (
                        <HubPlanView model={model} effort={effort} tab={tab} />
                    )}
                </ViewSwap>
            </div>
        </div>
    );
}

// Unblock sets the chunk back to pending with the in-place plan's write and Undo (briefmutations.ts onSetStatus)
function unblock(oref: string, label: string) {
    setChunkStatus(oref, label, PENDING).then(
        () =>
            briefUndo.notify(`Marked “${label}” ${PENDING}`, () =>
                setChunkStatus(oref, label, BLOCKED).catch((e) => briefUndo.error(message(e)))
            ),
        (e) => briefUndo.error(`Unblock · ${message(e)}`)
    );
}

// the chunks the conductor parked, as amber cards; one unblocked leaves and the rest close up (moments 1, 2)
function ParkedCards({ oref, cards }: { oref: string; cards: WaitCard[] }) {
    const parked = cards.filter((c): c is Extract<WaitCard, { kind: "parked" }> => c.kind === "parked");
    if (parked.length === 0) {
        return null;
    }
    return (
        <div className="flex flex-none flex-col gap-[6px]">
            <AnimatePresence mode="popLayout" initial={false}>
                {parked.map((c) => (
                    <motion.div
                        key={c.chunk}
                        layout
                        variants={cardVariants}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                    >
                        <div
                            data-hub-initiative-parked={c.n}
                            title={c.text || undefined}
                            className="flex min-w-0 items-center gap-[9px] rounded-[9px] border border-edge-mid bg-warning/12 px-3 py-[9px]"
                        >
                            <span className="h-[7px] w-[7px] flex-none rounded-full bg-warning" />
                            <span className="flex-none font-mono text-[10.5px] font-semibold text-warning-soft">
                                parked
                            </span>
                            <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-hi">
                                #{c.n} {c.chunk}
                            </span>
                            <button
                                type="button"
                                data-hub-initiative-unblock
                                title="Unblock: the conductor picks it up again"
                                onClick={() => unblock(oref, c.chunk)}
                                className={cn(SMALL_BTN, "flex-none")}
                            >
                                Unblock
                            </button>
                        </div>
                    </motion.div>
                ))}
            </AnimatePresence>
        </div>
    );
}

// Timeline / Plan: the indicator slides to the pick (moment 9), the new count ticks (moment 12)
function ViewSwitch({
    effortId,
    view,
    newCount,
    plan,
    onPick,
}: {
    effortId: string;
    view: View;
    newCount: number;
    plan: string;
    onPick: (view: View) => void;
}) {
    const reduce = useAtomValue(atoms.prefersReducedMotionAtom);
    const option = (v: View, label: string, aside: React.ReactNode) => (
        <button
            type="button"
            role="tab"
            aria-selected={view === v}
            data-hub-initiative-switch={v}
            onClick={() => onPick(v)}
            className={cn(
                "relative h-6 cursor-pointer px-[11px] text-[12px] font-semibold",
                view === v ? "text-ink-hi" : "text-ink-mid hover:text-secondary"
            )}
        >
            {view === v ? (
                <motion.span
                    layoutId={`hub-initiative-view:${effortId}`}
                    transition={reduce ? INSTANT : indicatorSlide}
                    className="absolute inset-0 bg-surface-selected"
                />
            ) : null}
            <span className="relative flex items-baseline gap-1">
                {label}
                {aside}
            </span>
        </button>
    );
    return (
        <div className="flex flex-none items-center gap-[10px]">
            <div
                role="tablist"
                aria-label="Initiative view"
                className="flex divide-x divide-edge-mid overflow-hidden rounded-[7px] border border-edge-mid"
            >
                {option(
                    "timeline",
                    "Timeline",
                    newCount > 0 ? (
                        <span data-hub-initiative-new className="font-medium text-accent-soft">
                            <TickNumber value={newCount} /> new
                        </span>
                    ) : null
                )}
                {option("plan", "Plan", <span className="font-medium text-muted">{plan}</span>)}
            </div>
            <span className="flex-1" />
        </div>
    );
}
