// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A job an agent started (`wsh job start`) as a tree row beside its background shell tasks: its command, its newest
// output line and elapsed time, and with a total a done/total bar and an ETA. A click opens its output in the shell
// task peek; a running job is killed from its X or right-click. An ended job whose line nobody could hear keeps its
// row, unread, with that line, until dismissed. The agent's `wsh job start` call draws the same row in its transcript,
// a stop of the transcript's cursor whose Enter opens the peek, and which stays once the job has left the store.

import { barFillClass } from "@/app/element/motiontokens";
import { TickNumber } from "@/app/element/ticknumber";
import { ContextMenuModel } from "@/app/store/contextmenu";
import { globalStore } from "@/app/store/jotaiStore";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { Check, Copy, Timer, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AgentsViewModel } from "./agents";
import { Guides, levelPad, Slot } from "./agenttree";
import { jobElapsedMs, jobEtaMs, jobLineHead, jobSucceeded, jobUnread, transcriptJob } from "./jobsmodel";
import { dismissJob, jobsAtom, killJob } from "./jobsstore";
import { fmtDuration } from "./runcompletion";
import { ShellTaskPeek } from "./shelltaskpeek";
import type { ShellTask } from "./shelltasks";
import { shellTaskPeekAtom } from "./shelltasksstore";
import { startedJob } from "./wshcall";
import { WshChangeRow } from "./wshchangerow";
import type { WshRendererProps } from "./wshrenderers";

// the shell task peek's parent key for a job, which no agent row's id can equal; the scope keeps a job drawn in two
// places (the tree and its chunk) from opening its peek in both
const peekKey = (job: Job, scope: string) => `${scope}:${job.oid}`;

// a transcript row has no tree level, so it pads as a level-0 tree row's content does
const PAD_PX = 11;
// a job that left the store ended, and how it ended went with it
const ENDED = "ended";

// the peek reads the job's output file as it reads a background shell task's
function peekTask(job: Job): ShellTask {
    return {
        id: job.oid,
        kind: "shell",
        description: job.command,
        command: job.command,
        outputPath: job.outputpath,
        startedTs: job.startedts,
    };
}

function JobBar({ job, now }: { job: Job; now: number }) {
    const done = Math.min(job.done ?? 0, job.total);
    const eta = jobEtaMs(job, now);
    return (
        <div data-job-bar className="mt-[6px] flex min-w-0 items-center gap-[6px] font-mono text-[10.5px] text-muted">
            <div
                role="img"
                aria-label={`${done} of ${job.total} done`}
                className="flex h-[3px] min-w-0 flex-1 overflow-hidden rounded-[1.5px] bg-edge-strong"
            >
                <span className={cn("min-w-0 bg-accent", barFillClass)} style={{ flexGrow: done }} />
                <span className={cn("min-w-0", barFillClass)} style={{ flexGrow: job.total - done }} />
            </div>
            <span data-job-done className="flex flex-none items-center">
                <TickNumber value={done} />/{job.total}
            </span>
            {eta != null ? (
                <span data-job-eta className="flex-none">
                    {`${fmtDuration(eta)} left`}
                </span>
            ) : null}
        </div>
    );
}

export function JobRow({
    model,
    job,
    depth,
    scope = "job",
    left = false,
    onAgentSurface = true,
}: {
    model: AgentsViewModel;
    job: Job;
    depth?: number; // the tree's level; none in the transcript, which draws no guides
    scope?: string;
    left?: boolean; // the job has left the store: it ended, and how is no longer known
    onAgentSurface?: boolean; // the row is drawn on the Agent surface (ShellTaskPeek)
}) {
    const now = useAtomValue(model.nowAtom);
    const peek = useAtomValue(shellTaskPeekAtom);
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const key = peekKey(job, scope);
    const open = peek?.parentId === key;
    // a peek whose row went away must not come back, nor hold Esc while nothing shows
    useEffect(
        () => () => {
            if (globalStore.get(shellTaskPeekAtom)?.parentId === key) {
                globalStore.set(shellTaskPeekAtom, null);
            }
        },
        [key]
    );
    const running = !left && !job.end;
    const unread = !left && jobUnread(job);
    const togglePeek = () => globalStore.set(shellTaskPeekAtom, open ? null : { parentId: key, taskId: job.oid });
    const kill = () => fireAndForget(() => killJob(job));
    const dismiss = () => fireAndForget(() => dismissJob(job));
    const onContextMenu = (e: React.MouseEvent) => {
        const items: ContextMenuItem[] = [
            { label: open ? "Hide output" : "Show output", click: togglePeek },
            {
                label: "Copy command",
                icon: <Copy size={15} />,
                click: () => void navigator.clipboard.writeText(job.command),
            },
        ];
        if (unread) {
            items.push({ label: "Dismiss", icon: <Check size={15} />, click: dismiss });
        }
        if (running) {
            items.push({ type: "separator" }, { label: "Kill job", icon: <X size={15} />, danger: true, click: kill });
        }
        ContextMenuModel.getInstance().showContextMenu(items, e);
    };
    const elapsed = fmtDuration(jobElapsedMs(job, now));
    return (
        <>
            <div
                ref={open ? setAnchor : undefined}
                data-job-row={job.oid}
                data-job-state={running ? "running" : left ? "ended" : job.linestate}
                data-job-open={open ? "" : undefined}
                data-stop-action
                title={job.command}
                onClick={togglePeek}
                onContextMenu={onContextMenu}
                className={cn(
                    "group relative flex cursor-pointer items-center gap-[9px] rounded-[9px] py-[6px] pr-[11px]",
                    open
                        ? "bg-accentbg"
                        : unread
                          ? "bg-warning/[0.06] hover:bg-surface-hover"
                          : "hover:bg-surface-hover"
                )}
                style={{ paddingLeft: depth != null ? levelPad(depth) : PAD_PX }}
            >
                {depth != null ? <Guides depth={depth} /> : null}
                <Slot>
                    {unread ? (
                        // moment 3: an unread line asks for the user until dismissed
                        <span
                            data-job-unread
                            aria-label="Unread"
                            className="pulse-glow h-[7px] w-[7px] rounded-full bg-warning"
                        />
                    ) : (
                        <Timer size={12} aria-label="Job" className="shrink-0 text-accent" />
                    )}
                </Slot>
                <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[11.5px] font-medium text-secondary">{job.command}</div>
                    {unread ? (
                        <div
                            data-job-line
                            title={job.line}
                            className={cn(
                                "mt-[3px] truncate font-mono text-[10.5px]",
                                jobSucceeded(job) ? "text-success" : "text-warning"
                            )}
                        >
                            {jobLineHead(job)}
                        </div>
                    ) : left ? (
                        <div className="mt-[3px] font-mono text-[10.5px] text-muted">{ENDED}</div>
                    ) : (
                        <div className="mt-[3px] flex min-w-0 items-center gap-[6px] font-mono text-[10.5px] text-muted">
                            <span data-job-lastline className="min-w-0 flex-1 truncate">
                                {job.lastline || "no output yet"}
                            </span>
                            <span data-job-elapsed className="flex-none">
                                {elapsed}
                            </span>
                        </div>
                    )}
                    {running && job.total ? <JobBar job={job} now={now} /> : null}
                </div>
                {unread ? (
                    <button
                        type="button"
                        data-job-dismiss
                        onClick={(e) => {
                            e.stopPropagation();
                            dismiss();
                        }}
                        aria-label={`Dismiss ${job.command}`}
                        title="Dismiss"
                        className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-muted hover:bg-surface-hover hover:text-secondary"
                    >
                        <Check size={13} aria-hidden />
                    </button>
                ) : running ? (
                    <button
                        type="button"
                        data-job-kill
                        onClick={(e) => {
                            e.stopPropagation();
                            kill();
                        }}
                        aria-label={`Kill ${job.command}`}
                        title="Kill job"
                        className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-muted opacity-0 hover:bg-error/15 hover:text-error focus-visible:opacity-100 group-hover:opacity-100"
                    >
                        <X size={13} aria-hidden />
                    </button>
                ) : null}
            </div>
            {open && anchor != null ? (
                <ShellTaskPeek
                    model={model}
                    task={peekTask(job)}
                    anchor={anchor}
                    state={running ? "running" : left ? ENDED : job.end}
                    ended={!running}
                    onAgentSurface={onAgentSurface}
                />
            ) : null}
        </>
    );
}

// the hosts that draw a transcript: the Agent surface stays mounted off-screen while the Cockpit zoom draws the same
// agent's, so each keys its row's peek apart, or one Enter would open it in both
const ZOOM_HOST = "[data-cockpit-zoom-center]";
const AGENT_HOST = "[data-cockpit-surface-wrap]";
type TranscriptHost = { scope: string; onAgentSurface: boolean };

function hostOf(el: Element | null): TranscriptHost {
    if (el?.closest(ZOOM_HOST) != null) {
        return { scope: "zoom", onAgentSurface: false };
    }
    const onAgentSurface = el?.closest(AGENT_HOST) != null;
    return { scope: onAgentSurface ? "transcript" : "transcript-other", onAgentSurface };
}

/** The wsh renderer for `wsh job start`: the job's row, read from the store while it holds the job, else from the call
 *  and its result, ended. A host with no model (a Cockpit thumbnail) draws the call as the change it was. */
export function JobStartRow({ call, action, ctx, compact }: WshRendererProps) {
    const jobs = useAtomValue(jobsAtom);
    const ref = useRef<HTMLDivElement>(null);
    const [host, setHost] = useState<TranscriptHost>({ scope: "transcript", onAgentSurface: true });
    useLayoutEffect(() => setHost(hostOf(ref.current)), []);
    const started = startedJob(action.detail?.kind === "bash" ? action.detail.output : undefined);
    if (ctx.model == null || started == null) {
        return <WshChangeRow call={call} action={action} compact={compact} />;
    }
    const { job, left } = transcriptJob(call, started, action.ts ?? action.startedTs, jobs);
    return (
        <div ref={ref} data-transcript-job={job.oid}>
            <JobRow model={ctx.model} job={job} scope={host.scope} left={left} onAgentSurface={host.onAgentSurface} />
        </div>
    );
}
