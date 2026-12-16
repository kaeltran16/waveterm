// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Hub's Initiative tab: the initiative's head, then its Timeline or its Plan. The Agent surface and the Cockpit zoom
// draw the conductor overview instead (workspaceinitiativetab.tsx).

import { cardVariants, indicatorSlide, microFade } from "@/app/element/motiontokens";
import { TickNumber } from "@/app/element/ticknumber";
import { ViewSwap } from "@/app/element/viewswap";
import { atoms, getApi } from "@/app/store/global";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import type { InitiativeOverview, WaitCard } from "@/app/view/agents/initiativeoverviewmodel";
import { projectListAtom } from "@/app/view/agents/projectsstore";
import { chunkCount } from "@/app/view/agents/statuswords";
import { HUB_PANE, tabKey, type WorkspaceTab } from "@/app/view/agents/workspacemodel";
import { Header, useOverview } from "@/app/view/agents/workspaceoverview";
import { closeWorkspaceTab, updateWorkspaceTab } from "@/app/view/agents/workspacestore";
import { cn, fireAndForget } from "@/util/util";
import { useAtom, useAtomValue } from "jotai";
import { Check, Ellipsis } from "lucide-react";
import { AnimatePresence, motion, type Transition } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { AutonomyBandView } from "./autonomyband";
import { effortOps, moveToProjectItems, mutationRunner, type MutationDeps } from "./briefmutations";
import { showInitiativeMenu } from "./briefprimitives";
import { SMALL_BTN } from "./briefstyle";
import { briefUndo } from "./briefundo";
import { EffortCreateForm } from "./effortcreateform";
import * as effortstore from "./effortstore";
import { effortDetailAtom, loadEffortDetail, setChunkStatus } from "./effortstore";
import { HubPlanView } from "./hubplanview";
import { PinnedLines, TimelineFeed, useHubTimeline, type TimelineActions } from "./hubtimeline";
import { workOnInitiative } from "./initiativeworkaction";
import { hubInitiativeEditAtom, openHubTab } from "./jarvisstore";
import { footerPosted, jiraPostOpenAtom } from "./jirapost";
import { JiraPostDialog } from "./jirapostdialog";
import { KeptBranch } from "./keptbranch";
import { openTarget } from "./openref";
import { ALWAYS_REFETCH } from "./peek/peekeffort";
import { TicketBar } from "./ticketbarview";

type InitiativeTab = Extract<WorkspaceTab, { kind: "initiative" }>;
type View = NonNullable<InitiativeTab["view"]>;

const INSTANT: Transition = { duration: 0 };
const PAUSED = "paused";
const BLOCKED = "blocked";
const PENDING = "pending";
const ARCHIVED = "archived";
const EFFORT_PREFIX = "effort:";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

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
        onOpenRun: (runId) => openHubTab({ kind: "run", runId, view: "activity" }),
        onOpenAgent: (tabId) => fireAndForget(() => openTarget(model, { kind: "agent", tabId })),
    };
    const plan = chunkCount({
        done: effort.chunks.filter((c) => c.status === "done").length,
        total: effort.chunks.length,
        chunks: effort.chunks,
    });
    return (
        <div
            data-hub-initiative={effort.oid}
            data-hub-initiative-view={view}
            className="@container flex min-h-0 flex-1 flex-col"
        >
            <div className="flex min-h-0 flex-1 flex-col gap-[14px] overflow-y-auto px-[18px] py-[16px]">
                <InitiativeHead
                    model={model}
                    effort={effort}
                    o={o}
                    onActivity={() => updateWorkspaceTab(HUB_PANE, key, { view: "timeline" })}
                />
                <TicketBar oref={oref} />
                {conducted ? (
                    <AutonomyBandView
                        model={model}
                        effort={effort}
                        onWhatItAdded={() =>
                            updateWorkspaceTab(HUB_PANE, key, { view: "plan", showAdded: !tab.showAdded })
                        }
                    />
                ) : null}
                {/* keyed, so another initiative's bar neither fades into this one nor shares its pressed Merge */}
                <KeptBranch key={effort.oid} effort={effort} />
                {conducted ? <ParkedCards oref={oref} cards={o.cards} /> : null}
                <PinnedLines pinned={timeline.pinned} now={now} actions={actions} />
                <ViewSwitch
                    effortId={effort.oid}
                    view={view}
                    newCount={timeline.newCount}
                    plan={`${plan.done}/${plan.total}`}
                    onPick={(next) => updateWorkspaceTab(HUB_PANE, key, { view: next })}
                />
                <ViewSwap swapKey={view} className="flex flex-none flex-col">
                    {view === "timeline" ? (
                        <TimelineFeed
                            effortId={effort.oid}
                            timeline={timeline}
                            now={now}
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

// the newest note on any chunk, which Work on's prompt picks up from
function lastNote(effort: Effort): EffortLastNote | undefined {
    let last: EffortLastNote | undefined;
    for (const c of effort.chunks) {
        for (const n of c.notes ?? []) {
            if (last == null || n.ts > last.ts) {
                last = { ts: n.ts, text: n.text, chunk: c.label };
            }
        }
    }
    return last;
}

// The head: the header with its title editable in place and the initiative's menu after the badge (spec decision 11),
// the delete confirm under it, and the Details form and Jira post dialog the menu opens
function InitiativeHead({
    model,
    effort,
    o,
    onActivity,
}: {
    model: AgentsViewModel;
    effort: Effort;
    o: InitiativeOverview;
    onActivity: () => void;
}) {
    const oref = EFFORT_PREFIX + effort.oid;
    const [renaming, setRenaming] = useState<string | null>(null);
    const [details, setDetails] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [postOpen, setPostOpen] = useAtom(jiraPostOpenAtom);
    const [edit, setEdit] = useAtom(hubInitiativeEditAtom);
    const projects = useAtomValue(projectListAtom);
    const run = useMemo(() => mutationRunner(setError), []);
    // a dialog left open would come back the next time any initiative opens
    useEffect(() => () => setPostOpen(null), [setPostOpen]);
    // the index row's menu asks for Rename or Details after opening this tab; one asked of another initiative was left
    // when the user moved on before that tab loaded, so it is dropped rather than kept to surprise them later
    useEffect(() => {
        if (edit == null) {
            return;
        }
        setEdit(null);
        if (edit.effortId !== effort.oid) {
            return;
        }
        if (edit.edit === "rename") {
            setRenaming(effort.title);
        } else {
            setDetails(true);
        }
    }, [edit, effort.oid, effort.title, setEdit]);
    const deps: MutationDeps = {
        store: effortstore,
        undo: briefUndo,
        run,
        setError,
        // a deleted initiative's tab goes with it
        closeInitiative: () => closeWorkspaceTab(HUB_PANE, tabKey({ kind: "initiative", effortId: effort.oid })),
    };
    const commitRename = () => {
        const next = renaming?.trim() ?? "";
        setRenaming(null);
        if (next !== "" && next !== effort.title) {
            run(() => effortstore.renameEffort(oref, next));
        }
    };
    const ops = effortOps(deps, oref, effort);
    const openMenu = (ev: React.MouseEvent) =>
        showInitiativeMenu({ oid: effort.oid, title: effort.title }, ev, {
            work:
                effort.status !== ARCHIVED
                    ? () =>
                          void workOnInitiative(model, {
                              oref,
                              title: effort.title,
                              project: effort.project,
                              lastnote: lastNote(effort),
                          })
                    : undefined,
            openActivity: onActivity,
            rename: () => setRenaming(effort.title),
            details: () => setDetails(true),
            move: moveToProjectItems(
                deps,
                oref,
                effort.project ?? "",
                projects.map((p) => p.name)
            ),
            postToJira: effort.ticket ? () => setPostOpen(oref) : undefined,
            // Delete asks first here: the tab it closes is what the user was reading
            status: { value: effort.status, ops: { ...ops, remove: () => setConfirming(true) } },
        });
    const titleSlot =
        renaming != null ? (
            <input
                autoFocus
                data-jarvis-rename-input
                aria-label="Initiative title"
                value={renaming}
                onChange={(e) => setRenaming(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        e.currentTarget.blur();
                    } else if (e.key === "Escape") {
                        e.stopPropagation();
                        setRenaming(null);
                    }
                }}
                className="min-w-0 flex-1 rounded-[6px] border border-accent/60 bg-background px-[7px] py-0.5 text-[15px] font-semibold text-ink-hi outline-none"
            />
        ) : undefined;
    const menu = (
        <button
            type="button"
            data-hub-initiative-menu
            aria-label="Initiative actions"
            title="Initiative actions"
            onClick={openMenu}
            className={cn(
                "flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded-[6px] border border-transparent text-ink-mid hover:border-edge-mid hover:text-ink-hi",
                FOCUS
            )}
        >
            <Ellipsis size={15} aria-hidden />
        </button>
    );
    const total = effort.chunks.length;
    return (
        <>
            <Header o={o} titleSlot={titleSlot} menu={menu} />
            <JiraPosted lastPost={effort.ticket ? effort.jira?.lastpost : undefined} />
            {error != null ? <p className="text-[11.5px] text-error">{error}</p> : null}
            {confirming ? (
                <div
                    data-jarvis-delete-confirm
                    className="flex flex-none items-center gap-2 rounded-[7px] border border-error/40 bg-error/10 py-[5px] pl-3 pr-1.5"
                >
                    <span className="min-w-0 flex-1 text-[12px] text-error-soft">
                        Delete this initiative, its {total} chunk{total === 1 ? "" : "s"} and their notes?
                    </span>
                    <button
                        type="button"
                        onClick={() => setConfirming(false)}
                        className={cn(
                            "cursor-pointer rounded-[5px] border border-edge-mid bg-surface-raised px-2 py-0.5 font-mono text-[10.5px] text-secondary hover:text-primary",
                            FOCUS
                        )}
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        data-jarvis-delete-confirm-go
                        onClick={() => {
                            setConfirming(false);
                            ops.remove();
                        }}
                        className={cn(
                            "cursor-pointer rounded-[5px] bg-error px-[9px] py-[3px] font-mono text-[10.5px] font-bold text-background",
                            FOCUS
                        )}
                    >
                        Delete
                    </button>
                </div>
            ) : null}
            {details ? (
                <EffortCreateForm
                    model={model}
                    onClose={() => setDetails(false)}
                    edit={{
                        oref,
                        details: {
                            title: effort.title,
                            project: effort.project ?? "",
                            ticket: effort.ticket ?? "",
                            parent: effort.parentoid ?? "",
                        },
                    }}
                />
            ) : null}
            {effort.ticket ? (
                <JiraPostDialog
                    oref={oref}
                    open={postOpen === oref}
                    ticket={effort.ticket}
                    onClose={() => setPostOpen(null)}
                    // lazy, as the in-place plan's was: the settings action pulls the Jira settings view
                    onConnectJira={() =>
                        fireAndForget(() => import("./jiraactions").then((m) => m.openJiraSettings(model)))
                    }
                />
            ) : null}
        </>
    );
}

// the last progress post the menu's Post to Jira made, linking its comment; a later post trades the line in place
function JiraPosted({ lastPost }: { lastPost: EffortJiraPost | undefined }) {
    return (
        <AnimatePresence initial={false} mode="wait">
            {lastPost != null ? (
                <motion.button
                    key={lastPost.ts}
                    type="button"
                    data-jarvis-jira-posted
                    title="Open the comment in Jira"
                    variants={microFade}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    onClick={() => getApi().openExternal(lastPost.commenturl)}
                    className={cn(
                        "flex flex-none cursor-pointer items-center gap-[5px] self-start text-[11.5px] text-secondary hover:text-primary",
                        FOCUS
                    )}
                >
                    <Check size={11} strokeWidth={2.4} aria-hidden className="text-success" />
                    {footerPosted(lastPost, Date.now())}
                </motion.button>
            ) : null}
        </AnimatePresence>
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
