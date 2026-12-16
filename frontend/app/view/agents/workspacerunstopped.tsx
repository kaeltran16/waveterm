// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The run's own agent when it stopped: its card with the way back, the split of the run's wait between that card and
// the wait's own, and the card shell both wear. The Tasks view draws the stopped card over its rows, and the Run tab's
// shell over the views of a run that has no Tasks.

import { useChangeFlash } from "@/app/element/motionhooks";
import { changeFlashClass, easeFluidCss, MOTION } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { TickNumber } from "@/app/element/ticknumber";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import type { ReactNode } from "react";
import type { AgentsViewModel } from "./agents";
import { formatAgo } from "./agentsviewmodel";
import { runAtom } from "./channelsstore";
import { stoppedTitle, type RunWait } from "./cockpitsessionmodel";
import { runWaitAtom } from "./cockpitsessionstore";
import { noteParts } from "./cockpitzoommodel";
import type { RunInfo } from "./runlineage";
import { runLiveWorkers } from "./runmodel";
import { RunWayBack } from "./runwayback";

// a dot changing state morphs its colour (moment 17)
export const DOT_MORPH = { transitionDuration: `${MOTION.durMacro}s`, transitionTimingFunction: easeFluidCss };

export const ASK_HEAD = "flex items-center gap-[7px] font-mono text-[11px] text-muted";

export const CARD_TEXT = "text-[13.5px] leading-[1.45] text-primary";

// a stopped agent has a card of its own, which the run draws before the list names it; while Arc restarts a lead
// nothing here waits on you
export function useRunWaits(run: RunInfo): { wait: RunWait | null; stopWait: RunWait | null } {
    const runWait = useAtomValue(runWaitAtom(run.runId));
    const stopWaits = runWait?.item.kind === "run-stopped";
    return {
        wait: stopWaits || run.stopped?.returning ? null : runWait,
        stopWait: stopWaits ? runWait : null,
    };
}

// A card of the run's own over its views: amber while it is yours to act on
export function RunCard({
    mine,
    head,
    since,
    now,
    flash,
    children,
    ...data
}: {
    mine: boolean;
    head: string;
    since: number | undefined;
    now: number;
    flash?: boolean;
    children: ReactNode;
    [data: `data-${string}`]: string | undefined;
}) {
    return (
        <div
            {...data}
            style={DOT_MORPH}
            className={cn(
                "flex flex-col gap-[8px] rounded-[10px] border px-[14px] py-[12px] transition-colors motion-reduce:transition-none",
                mine ? "border-warning/45 bg-warning/[0.08]" : "border-edge-mid bg-surface-raised",
                flash && changeFlashClass
            )}
        >
            <div className={ASK_HEAD}>
                <span
                    style={DOT_MORPH}
                    className={cn(
                        "h-[6px] w-[6px] flex-none rounded-full transition-colors motion-reduce:transition-none",
                        mine ? "bg-asking" : "bg-ink-faint"
                    )}
                />
                <span data-card-head className="text-secondary">
                    {head}
                </span>
                {since ? <span>· {formatAgo(now - since)}</span> : null}
            </div>
            {children}
        </div>
    );
}

export function WaitNote({ wait, mine }: { wait: RunWait; mine: boolean }) {
    const note = noteParts(wait);
    return (
        <span
            data-wait-note
            style={DOT_MORPH}
            className={cn(
                "text-[12px] leading-[1.45] transition-colors motion-reduce:transition-none",
                mine ? "text-warning" : "text-muted"
            )}
        >
            {note.before}
            {note.minutes != null ? <TickNumber value={note.minutes} /> : null}
            {note.after}
        </span>
    );
}

// the stopped agent's card, grown in and folded away with the stop; it renders unconditionally, so it can do both
export function RunStopped({ model, run }: { model: AgentsViewModel; run: RunInfo }) {
    const now = useAtomValue(model.nowAtom);
    const { stopWait } = useRunWaits(run);
    return (
        <PaneReveal open={run.stopped != null}>
            {run.stopped != null ? (
                <div className="pb-[10px]">
                    <StoppedCard model={model} run={run} wait={stopWait} now={now} />
                </div>
            ) : null}
        </PaneReveal>
    );
}

// who stopped, what it leaves standing and the way back, whoever has the wait. wait is the attention list's, which can
// name the stop a poll after the run does. While Arc restarts a lead it asks nothing
function StoppedCard({
    model,
    run,
    wait,
    now,
}: {
    model: AgentsViewModel;
    run: RunInfo;
    wait: RunWait | null;
    now: number;
}) {
    const { stopped } = run;
    const agents = useAtomValue(model.agentsAtom);
    const lineage = useAtomValue(model.lineageAtom);
    const runObj = useAtomValue(runAtom(run.runId));
    const mine = wait?.owner === "you" && !stopped.returning;
    const flash = useChangeFlash(mine);
    const why = wait?.item.why;
    return (
        <RunCard
            data-workspace-run-stopped={stopped.returning ? "restarting" : stopped.who}
            mine={mine}
            head={stoppedTitle(stopped)}
            since={stopped.since}
            now={now}
            flash={flash}
        >
            {stopped.returning ? (
                <span className="text-[12px] leading-[1.45] text-muted">
                    Arc is starting a new lead, which takes over the run where it stands.
                </span>
            ) : (
                <>
                    {why ? (
                        <span data-stopped-why className={CARD_TEXT}>
                            {why}
                        </span>
                    ) : null}
                    {wait != null ? <WaitNote wait={wait} mine={mine} /> : null}
                </>
            )}
            {/* it stays mounted with nothing drawn while Arc restarts the lead, so it gives back the card's gap */}
            <div className="-mt-[8px] flex has-[button]:mt-0">
                <RunWayBack
                    channelId={run.channelId}
                    runId={run.runId}
                    stopped={stopped}
                    liveCount={runObj != null ? runLiveWorkers(runObj, agents, lineage).length : 0}
                    cancel
                />
            </div>
        </RunCard>
    );
}
