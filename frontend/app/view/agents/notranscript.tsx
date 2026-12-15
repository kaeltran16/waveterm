// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Rendered view of an agent with no transcript yet: starting (its elapsed time and a peek at its terminal) or
// exited before it started a session (why, and a restart of the same launch, or for a run's task worker its task's
// actions). What it shows is noTranscriptView's.

import { errorNudge, microFade } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { ViewSwap } from "@/app/element/viewswap";
import { screenRows } from "@/app/view/term/termscreen";
import { cn, fireAndForget } from "@/util/util";
import { atom, useAtomValue, type Atom } from "jotai";
import { RotateCcw, SquareTerminal, X } from "lucide-react";
import { AnimatePresence, motion, useAnimationControls } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { wordOf } from "../orchestrate/dagcanvas";
import { workerPageTask, type WorkerPageTask } from "../orchestrate/dagstore";
import { TaskVerbs, type TaskRef } from "../orchestrate/taskverbs";
import {
    getControllerStatusAtom,
    getLastOutputAtom,
    getStartErrorAtom,
    restartController,
    seedControllerStatus,
} from "./agentcontrollerstore";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import { runAtom } from "./channelsstore";
import { noTranscriptView, type NoTranscriptView } from "./notranscriptmodel";
import { PI_HARNESS } from "./picommands";
import { toggleViewMode } from "./renderedmode";
import { agentProject } from "./runlineage";
import { RuntimeMark } from "./runtimemark";
import { BODY_BUTTON } from "./tooldetailbody";

const SHOW_TERMINAL_TITLE = "Show terminal (V)";
const sep = (i: number) => (
    <span key={`sep-${i}`} className="text-ink-faint">
        ·
    </span>
);

// the line under the title: the project, then the elapsed time, or the exit and how long the process ran
function metaFacts(view: NoTranscriptView, project: string): ReactNode[] {
    const facts: ReactNode[] = [];
    if (project) {
        facts.push(
            <span key="project" className="min-w-0 truncate">
                {project}
            </span>
        );
    }
    if (view.exit) {
        facts.push(
            <span key="exit" data-no-transcript-exit className="shrink-0 text-error-soft">
                {view.exit}
            </span>
        );
    }
    // elapsed is set only while starting, after only once exited
    for (const [key, text] of Object.entries({ elapsed: view.elapsed, after: view.after })) {
        if (text) {
            facts.push(
                <span key={key} {...{ [`data-no-transcript-${key}`]: "" }} className="shrink-0">
                    {text}
                </span>
            );
        }
    }
    return facts;
}

function Mark({ view }: { view: NoTranscriptView }) {
    const exited = view.phase === "exited";
    return (
        <div
            data-no-transcript-mark={view.phase}
            className="relative mb-3.5 flex h-11 w-11 items-center justify-center rounded-[12px] border border-edge-mid bg-surface-raised"
        >
            <RuntimeMark
                runtime={view.runtime === "pi" ? PI_HARNESS : "claude"}
                imageClassName={cn("h-[22px] w-[22px]", exited && "opacity-55")}
            />
            {exited ? (
                <span
                    aria-hidden
                    data-no-transcript-badge
                    className="absolute -right-1 -bottom-1 flex h-3.5 w-3.5 items-center justify-center rounded-full border-2 border-background bg-error"
                >
                    <X size={8} strokeWidth={4} className="text-background" />
                </span>
            ) : (
                <span
                    aria-hidden
                    data-no-transcript-dot
                    className="pulse-dot absolute -right-[3px] -bottom-[3px] h-2.5 w-2.5 rounded-full border-2 border-background bg-success ring-[3px] ring-success/20"
                />
            )}
        </div>
    );
}

// the process's own last lines; a long line wraps, so the box shows the end of what overflows it
function TerminalPeek({ view, onShow }: { view: NoTranscriptView; onShow: () => void }) {
    const body = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (body.current) {
            body.current.scrollTop = body.current.scrollHeight;
        }
    }, [view.peek]);
    return (
        <div
            data-no-transcript-peek
            className="mt-4 w-full overflow-hidden rounded-[10px] border border-edge-mid bg-surface-code text-left"
        >
            <div className="flex items-center gap-2 border-b border-edge-faint bg-surface-raised py-[7px] pr-2 pl-3 text-[12px]">
                <SquareTerminal size={13} aria-hidden className="text-ink-mid" />
                <span className="text-ink-mid">Terminal</span>
                <span data-no-transcript-peek-label className="text-ink-faint">{`· ${view.peekLabel}`}</span>
                <span className="flex-1" />
                <button
                    type="button"
                    data-rendered-show-terminal
                    title={SHOW_TERMINAL_TITLE}
                    onClick={onShow}
                    className="cursor-pointer rounded-[6px] bg-accentbg px-2.5 py-1 font-semibold text-accent-soft hover:text-accent-100"
                >
                    Show terminal
                </button>
            </div>
            {/* six 20px lines, the board's fixed body; a short peek leaves the rest empty */}
            <div
                ref={body}
                data-no-transcript-peek-body
                className="h-[146px] overflow-hidden px-3.5 pt-3 pb-3.5 font-mono text-[12.5px] leading-5 whitespace-pre-wrap text-secondary"
            >
                {view.peek.map((row, i) => (
                    <div key={i}>{row === "" ? " " : row}</div>
                ))}
            </div>
        </div>
    );
}

function RestartButton({ label, onRestart }: { label: string; onRestart: () => Promise<void> }) {
    const nudge = useAnimationControls();
    const [busy, setBusy] = useState(false);
    const restart = () => {
        if (busy) {
            return;
        }
        setBusy(true);
        fireAndForget(async () => {
            try {
                await onRestart();
            } catch (e) {
                // the refusal is the agent's start error now; the nudge says this click is what failed
                void nudge.start("animate");
                throw e;
            } finally {
                setBusy(false);
            }
        });
    };
    return (
        <motion.button
            type="button"
            data-no-transcript-restart
            title="Run the same launch again in this tab"
            variants={errorNudge}
            initial={false}
            animate={nudge}
            disabled={busy}
            onClick={restart}
            className="mt-4 inline-flex cursor-pointer items-center gap-[7px] rounded-[8px] bg-accent px-3.5 py-[7px] text-[13px] font-semibold text-background shadow-inset-highlight hover:bg-accenthover disabled:cursor-default"
        >
            <RotateCcw size={14} strokeWidth={2.2} aria-hidden />
            {label}
        </motion.button>
    );
}

const NO_RUN_ATOM = atom<Run | undefined>(undefined) as Atom<Run | undefined>;

type WorkerTask = { page: WorkerPageTask; task: TaskRef; note: string };

// the task a run's worker tab was started for; null for any other agent. A task's reviewer has the same role, but the
// engine replaces a dead one itself, so its page is any agent's
function useWorkerTask(model: AgentsViewModel, agent: AgentVM): WorkerTask | null {
    const lineage = useAtomValue(model.lineageAtom);
    const own = useAtomValue(agent.runId ? (runAtom(agent.runId) as Atom<Run | undefined>) : NO_RUN_ATOM);
    const role = lineage.roles[agent.id];
    if (role?.kind !== "worker" || own?.review) {
        return null;
    }
    const run = lineage.runs[role.leadRunId];
    const page = workerPageTask(run?.dag, role.taskId, agent.runId);
    if (page == null) {
        return null;
    }
    const task = run.dag.tasks.find((t) => t.id === role.taskId);
    return {
        page,
        task: { channelid: run.channelId, runid: run.runId, taskid: role.taskId },
        note: `${role.taskId} · ${wordOf(task)}`,
    };
}

// what a dead worker's page has in place of a restart: its task's actions, or where the task is now
function WorkerTaskFoot({ page, task, note }: WorkerTask) {
    return (
        <>
            <AnimatePresence initial={false}>
                {page.moved ? (
                    <motion.p
                        key="moved"
                        data-no-transcript-moved
                        variants={microFade}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        className="m-0 mt-3 text-[13px] leading-[1.6] text-muted"
                    >
                        {page.moved}
                    </motion.p>
                ) : null}
            </AnimatePresence>
            <TaskVerbs task={task} actions={page.actions} note={note} className="pt-4" />
        </>
    );
}

export function NoTranscript({ model, agent }: { model: AgentsViewModel; agent: AgentVM }) {
    const blockId = agent.blockId ?? "";
    useEffect(() => {
        if (blockId) {
            fireAndForget(() => seedControllerStatus(blockId));
        }
    }, [blockId]);
    const status = useAtomValue(getControllerStatusAtom(blockId));
    const startError = useAtomValue(getStartErrorAtom(blockId));
    const lastOutput = useAtomValue(getLastOutputAtom(blockId));
    const now = useAtomValue(model.nowAtom);
    const project = agentProject(useAtomValue(model.lineageAtom), useAtomValue(model.agentsAtom), agent);
    // the terminal writes without telling React: re-read it on each output stamp and each clock tick
    const screen = useMemo(() => (blockId ? screenRows(blockId) : null), [blockId, lastOutput, now]);
    const worker = useWorkerTask(model, agent);
    const view = noTranscriptView({
        runtime: agent.agent,
        taskWorker: worker != null,
        status,
        startError,
        now,
        screen,
    });
    const exited = view.phase === "exited";
    const showTerminal = () => toggleViewMode(agent.id);
    const hasPeek = view.peek.length > 0;
    // the card keeps what it shows while it leaves
    const shownPeek = useRef(view);
    if (hasPeek) {
        shownPeek.current = view;
    }
    return (
        // top-anchored at the boards' offset (less the scroller's own padding), so the peek grows downward
        <div
            data-rendered-empty="no-transcript"
            data-no-transcript-phase={view.phase}
            className="mx-auto flex w-full max-w-[560px] flex-col items-center pt-[132px] text-center"
        >
            <ViewSwap swapKey={view.phase} className="flex w-full flex-col items-center">
                <Mark view={view} />
                <h2
                    data-no-transcript-title
                    className="m-0 text-[16px] font-semibold tracking-[-0.01em] text-foreground"
                >
                    {view.title}
                </h2>
                <div
                    data-no-transcript-meta
                    className="mt-1 flex max-w-full items-center gap-1.5 font-mono text-[12px] text-muted"
                >
                    {metaFacts(view, project).flatMap((fact, i) => (i === 0 ? [fact] : [sep(i), fact]))}
                </div>
                {exited && worker != null ? (
                    <WorkerTaskFoot {...worker} />
                ) : exited ? (
                    <RestartButton label={view.restartLabel} onRestart={() => restartController(agent.id, blockId)} />
                ) : (
                    <>
                        <p className="m-0 mt-3 text-[13px] leading-[1.6] text-muted">
                            Its transcript appears here once it reports a session.
                        </p>
                        {hasPeek ? null : (
                            <button
                                type="button"
                                data-rendered-show-terminal
                                title={SHOW_TERMINAL_TITLE}
                                onClick={showTerminal}
                                className={cn(BODY_BUTTON, "mt-2.5")}
                            >
                                <SquareTerminal size={13} aria-hidden />
                                Show terminal
                            </button>
                        )}
                    </>
                )}
                <PaneReveal open={hasPeek} className="w-full">
                    <TerminalPeek view={shownPeek.current} onShow={showTerminal} />
                </PaneReveal>
            </ViewSwap>
        </div>
    );
}
