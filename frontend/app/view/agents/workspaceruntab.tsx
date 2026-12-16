// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The workspace pane's Run tab: a run's head (title, state, the Tasks | Activity | Graph | Settings control, the facts
// and spend lines, Cancel run while there is one to cancel, the task strip), then the chosen view, the choice kept on
// the tab. Each view is its own file (workspaceruntasks, workspacerunactivity, workspacerungraph,
// workspacerunsettings); workspaceruntabmodel.ts derives what the head says. A run with no Tasks view has its stopped
// agent's card (workspacerunstopped) between the head and the view.

import { CrossFade } from "@/app/element/crossfade";
import { useLastShown } from "@/app/element/motionhooks";
import { composerReveal, errorNudge, microFade, morphTransition } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { TickNumber } from "@/app/element/ticknumber";
import { ViewSwap } from "@/app/element/viewswap";
import { openTarget } from "@/app/view/jarvis/openref";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { ArrowUpRight } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import { runAtom } from "./channelsstore";
import { useChildAskRefresh } from "./childaskcard";
import { cancellingRunIdsAtom, confirmCancelRun } from "./runactions";
import type { RunInfo } from "./runlineage";
import { useRunInfo } from "./runlineagestore";
import { runLiveWorkers } from "./runmodel";
import { useRunAsks } from "./runrailsections";
import { useRunUsage } from "./runtokenstore";
import type { WordTone } from "./statuswords";
import { tabKey, type RunView, type WorkspaceTab } from "./workspacemodel";
import { ActivityView } from "./workspacerunactivity";
import { GraphView } from "./workspacerungraph";
import { dagFocusTask } from "./workspacerungraphmodel";
import { RunSettingsView } from "./workspacerunsettings";
import { DOT_MORPH, RunStopped } from "./workspacerunstopped";
import {
    headStrip,
    runHead,
    runTabCounts,
    runViews,
    shownView,
    spendLine,
    STRIP_FILL,
    type RunHeadView,
    type RunTabCounts,
} from "./workspaceruntabmodel";
import { TasksView } from "./workspaceruntasks";
import { updateWorkspaceTab } from "./workspacestore";

// agent: the agent whose pane holds the tab, null in Hub's, where nothing opens that agent's Changes tab
type RunTabProps = {
    model: AgentsViewModel;
    paneKey: string;
    agent: AgentVM | null;
    tab: Extract<WorkspaceTab, { kind: "run" }>;
};

// what every view gets, so a view's body changes without touching the shell
export type RunViewProps = RunTabProps & { run: RunInfo; asks: DagAskItem[]; events: RunEvent[] };

const VIEWS: { view: RunView; label: string; count?: keyof RunTabCounts }[] = [
    { view: "tasks", label: "Tasks", count: "tasks" },
    { view: "activity", label: "Activity", count: "activity" },
    { view: "graph", label: "Graph" },
    { view: "settings", label: "Settings" },
];

const HEAD_DOT: Record<WordTone, string> = {
    working: "bg-working",
    warning: "bg-warning",
    error: "bg-error",
    success: "bg-success",
    muted: "bg-muted",
};

const FACT_LINE = "truncate font-mono text-[11px] text-muted";

// the run by its id: loading and not-found say so, rather than an empty tab
export function RunTab({ model, paneKey, agent, tab }: RunTabProps) {
    const { run, loaded } = useRunInfo(tab.runId);
    if (run == null) {
        return (
            <div data-workspace-run-missing className="p-[18px] text-[12.5px] text-muted">
                {loaded ? `Arc cannot find run ${tab.runId}.` : "Loading the run…"}
            </div>
        );
    }
    return <RunTabBody model={model} paneKey={paneKey} agent={agent} tab={tab} run={run} />;
}

function RunTabBody({ model, paneKey, agent, tab, run }: RunTabProps & { run: RunInfo }) {
    const now = useAtomValue(model.nowAtom);
    const asks = useRunAsks(run);
    const events = useChildAskRefresh(run.channelId, run.runId);
    const counts = runTabCounts(run, events);
    const pick = (view: RunView) => updateWorkspaceTab(paneKey, tabKey(tab), { view });
    const props: RunViewProps = { model, paneKey, agent, tab, run, asks, events };
    const view = shownView(run, tab.view);
    const dag = run.dag;
    // on the focused task while the graph is in Focus, else a child run's own task. Through the router: the modal is mounted on Jarvis, not here,
    // so setting its state alone opened nothing
    const openDag = dag
        ? () =>
              fireAndForget(() =>
                  openTarget(model, { kind: "dag", dagId: dag.oid, taskId: dagFocusTask(tab.graph) ?? run.taskId })
              )
        : undefined;
    return (
        <div data-workspace-run={run.runId} className="flex min-h-0 flex-1 flex-col">
            <RunHead
                key={run.runId}
                model={model}
                run={run}
                head={runHead(run, now)}
                counts={counts}
                view={view}
                onPick={pick}
                onOpenDag={openDag}
            />
            {runViews(run).includes("tasks") ? null : (
                <div className="flex-none px-[18px]">
                    <RunStopped key={run.runId} model={model} run={run} />
                </div>
            )}
            <ViewSwap swapKey={view} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                {view === "tasks" ? (
                    <TasksView {...props} />
                ) : view === "activity" ? (
                    <ActivityView {...props} />
                ) : view === "graph" ? (
                    <GraphView {...props} />
                ) : (
                    <RunSettingsView {...props} />
                )}
            </ViewSwap>
        </div>
    );
}

// Cancel run as the head offers it: whether one is under way, why the last was refused, and the press
function useCancelRun(model: AgentsViewModel, run: RunInfo, offered: boolean) {
    const agents = useAtomValue(model.agentsAtom);
    const lineage = useAtomValue(model.lineageAtom);
    const runObj = useAtomValue(runAtom(run.runId));
    const cancelling = useAtomValue(cancellingRunIdsAtom).has(run.runId);
    const [refusal, setRefusal] = useState<string | null>(null);
    // a run that ended anyway leaves the refusal behind
    useEffect(() => {
        if (!offered) {
            setRefusal(null);
        }
    }, [offered]);
    const cancel = () => {
        setRefusal(null);
        const live = runObj != null ? runLiveWorkers(runObj, agents, lineage).length : 0;
        confirmCancelRun(run.channelId, run.runId, live, setRefusal);
    };
    return { cancelling, refusal, cancel };
}

function RunHead({
    model,
    run,
    head,
    counts,
    view,
    onPick,
    onOpenDag,
}: {
    model: AgentsViewModel;
    run: RunInfo;
    head: RunHeadView;
    counts: RunTabCounts;
    view: RunView;
    onPick: (view: RunView) => void;
    onOpenDag?: () => void;
}) {
    const usage = useRunUsage(run.channelId, run.runId);
    const spend = spendLine(usage?.rows, run.digest?.report?.workerms);
    const strip = headStrip(run.dag, run.digest);
    const { cancelling, refusal, cancel } = useCancelRun(model, run, head.cancel);
    const shownRefusal = useLastShown(refusal);
    return (
        <div data-workspace-run-head className="flex flex-none flex-col gap-[8px] px-[18px] pb-[12px] pt-[16px]">
            <div className="flex items-center gap-[10px]">
                <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-primary">{head.title}</span>
                <span
                    data-workspace-run-state={head.state.tone}
                    className="relative inline-flex flex-none items-center gap-[5px] text-[12px] text-secondary"
                >
                    <span
                        style={DOT_MORPH}
                        className={cn(
                            "h-[6px] w-[6px] rounded-full transition-colors motion-reduce:transition-none",
                            HEAD_DOT[head.state.tone]
                        )}
                    />
                    <CrossFade swapKey={head.state.text}>{head.state.text}</CrossFade>
                </span>
                <div
                    role="tablist"
                    aria-label="Run views"
                    className="flex flex-none overflow-hidden rounded-[6px] border border-edge-mid text-[12px]"
                >
                    {VIEWS.filter((v) => runViews(run).includes(v.view)).map((v) => (
                        <ViewButton
                            key={v.view}
                            label={v.label}
                            view={v.view}
                            count={v.count ? counts[v.count] : undefined}
                            active={view === v.view}
                            onPick={onPick}
                        />
                    ))}
                </div>
            </div>
            <div data-workspace-run-line className={FACT_LINE}>
                {head.line}
            </div>
            {spend || onOpenDag || head.cancel ? (
                <div className="flex items-center gap-[10px]">
                    {spend ? (
                        <div data-workspace-run-spend className={cn(FACT_LINE, "min-w-0 flex-1")}>
                            {spend}
                        </div>
                    ) : (
                        <span className="flex-1" />
                    )}
                    <AnimatePresence initial={false}>
                        {head.cancel ? (
                            <motion.button
                                key="cancel"
                                type="button"
                                data-workspace-run-cancel
                                title="End this run; its finished work, transcripts and changes are kept"
                                disabled={cancelling}
                                aria-busy={cancelling}
                                variants={microFade}
                                initial="initial"
                                animate="animate"
                                exit="exit"
                                onClick={cancel}
                                className="flex-none cursor-pointer rounded-[6px] border border-edge-mid px-[10px] py-[4px] text-[12px] text-secondary enabled:hover:border-error/50 enabled:hover:text-error disabled:cursor-default disabled:opacity-60"
                            >
                                {cancelling ? "Cancelling…" : "Cancel run"}
                            </motion.button>
                        ) : null}
                    </AnimatePresence>
                    {onOpenDag ? (
                        <button
                            type="button"
                            data-workspace-run-open-dag
                            title="Open the run's DAG (on the focused task when the graph is in Focus)"
                            onClick={onOpenDag}
                            className="inline-flex flex-none cursor-pointer items-center gap-[5px] rounded-[6px] border border-accent/45 bg-accentbg px-[10px] py-[4px] text-[12px] font-semibold text-accent-soft"
                        >
                            Open DAG
                            <ArrowUpRight size={11} strokeWidth={2.2} aria-hidden />
                        </button>
                    ) : null}
                </div>
            ) : null}
            <PaneReveal open={refusal != null} variants={composerReveal}>
                <motion.div
                    role="alert"
                    data-workspace-run-cancel-error
                    variants={errorNudge}
                    className="text-[12px] leading-[1.45] break-words text-error"
                >
                    {shownRefusal}
                </motion.div>
            </PaneReveal>
            {strip ? (
                <div data-workspace-run-strip className="flex h-[4px] gap-[3px]">
                    {strip.kind === "segments" ? (
                        strip.dots.map((d, i) => (
                            <span
                                key={i}
                                data-strip-dot={d}
                                className={cn("min-w-[2px] flex-1 rounded-[2px]", STRIP_FILL[d])}
                            />
                        ))
                    ) : (
                        <>
                            <span className="min-w-0 rounded-[2px] bg-success" style={{ flexGrow: strip.done }} />
                            <span
                                className="min-w-0 rounded-[2px] bg-edge-strong"
                                style={{ flexGrow: strip.total - strip.done }}
                            />
                        </>
                    )}
                </div>
            ) : null}
        </div>
    );
}

// a segment of the head's control; the active fill is one shared layoutId, so a pick moves it (moment 17)
function ViewButton({
    label,
    view,
    count,
    active,
    onPick,
}: {
    label: string;
    view: RunView;
    count: number | undefined;
    active: boolean;
    onPick: (view: RunView) => void;
}) {
    return (
        <button
            type="button"
            role="tab"
            aria-selected={active}
            data-run-view={view}
            onClick={() => onPick(view)}
            className={cn(
                "relative inline-flex cursor-pointer items-baseline gap-[5px] px-[10px] py-[4px]",
                active ? "text-primary" : "text-muted hover:text-secondary"
            )}
        >
            {active ? (
                <motion.span
                    layoutId="workspace-run-view-indicator"
                    data-run-view-indicator
                    aria-hidden
                    transition={morphTransition}
                    className="absolute inset-0 bg-surface-selected"
                />
            ) : null}
            <span className="relative">{label}</span>
            {count != null ? (
                <span className="relative font-mono text-[11px] text-muted">
                    <TickNumber value={count} />
                </span>
            ) : null}
        </button>
    );
}
