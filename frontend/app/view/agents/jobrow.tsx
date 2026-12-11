// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A job an agent started (`wsh job start`) as a tree row beside its background shell tasks: its command, its newest
// output line and elapsed time, and with a total a done/total bar and an ETA. A click opens its output in the shell
// task peek; a running job is killed from its X or right-click. An ended job whose line nobody could hear keeps its
// row, unread, with that line, until dismissed.

import { barFillClass } from "@/app/element/motiontokens";
import { TickNumber } from "@/app/element/ticknumber";
import { ContextMenuModel } from "@/app/store/contextmenu";
import { globalStore } from "@/app/store/jotaiStore";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { Check, Copy, Timer, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { AgentsViewModel } from "./agents";
import { Guides, levelPad, Slot } from "./agenttree";
import { jobElapsedMs, jobEtaMs, jobLineHead, jobUnread } from "./jobsmodel";
import { dismissJob, killJob } from "./jobsstore";
import { fmtDuration } from "./runcompletion";
import { ShellTaskPeek } from "./shelltaskpeek";
import type { ShellTask } from "./shelltasks";
import { shellTaskPeekAtom } from "./shelltasksstore";

// the shell task peek's parent key for a job, which no agent row's id can equal; the scope keeps a job drawn in two
// places (the tree and its chunk) from opening its peek in both
const peekKey = (job: Job, scope: string) => `${scope}:${job.oid}`;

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
}: {
    model: AgentsViewModel;
    job: Job;
    depth: number;
    scope?: string;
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
    const running = !job.end;
    const unread = jobUnread(job);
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
                data-job-state={running ? "running" : job.linestate}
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
                style={{ paddingLeft: levelPad(depth) }}
            >
                <Guides depth={depth} />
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
                            className="mt-[3px] truncate font-mono text-[10.5px] text-warning"
                        >
                            {jobLineHead(job)}
                        </div>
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
                    state={running ? "running" : job.end}
                />
            ) : null}
        </>
    );
}
