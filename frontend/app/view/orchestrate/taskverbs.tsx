// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// What can be done to a DAG task: its action buttons, why one was refused, and Escalate's route picker. The DAG's
// peek and a dead worker's page both draw it, so the two cannot offer different things. The state lives with the
// caller, which mounts it per task.

import { CrossFade } from "@/app/element/crossfade";
import { useLastShown } from "@/app/element/motionhooks";
import { composerReveal, errorNudge } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { modalsModel } from "@/app/store/modalmodel";
import * as WOS from "@/app/store/wos";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { cn } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import { CircleAlert } from "lucide-react";
import { motion } from "motion/react";
import { useMemo, useState, type ReactNode } from "react";
import { runAtom } from "../agents/channelsstore";
import { RoutePicker } from "../agents/routepicker";
import { peekActions, type PeekAction } from "./dagpeek";
import { PEEK_BTN, PEEK_BTN_ACCENT, PEEK_BTN_ACCENT_OPEN, PEEK_BTN_PRIMARY } from "./dagpeekcard";
import { dagActionError, dagActionRoute } from "./dagstore";
import { escalatePayload } from "./escalate";

// a task by its dag: the run and channel are the dag's owner's, never the task's own child run's
export type TaskRef = { channelid: string; runid: string; taskid: string };

// taskStateAtom is the task's state in its owner run's dag, which words its actions; undefined until both load
function taskStateAtom(runId: string, taskId: string) {
    return atom((get) => {
        const dagoref = get(runAtom(runId))?.dagoref;
        const dag = dagoref ? get(WOS.getWaveObjectAtom<TaskGroup>(WOS.makeORef("dag", dagoref))) : undefined;
        return dag?.tasks?.find((t) => t.id === taskId)?.state;
    });
}

// useTaskVerbs is the buttons for a task's actions and the panel under them, for a host to place
export function useTaskVerbs(task: TaskRef, actions: string[]): { buttons: ReactNode; panel: ReactNode } {
    const state = useAtomValue(useMemo(() => taskStateAtom(task.runid, task.taskid), [task.runid, task.taskid]));
    const [escalating, setEscalating] = useState(false);
    const [route, setRoute] = useState<RoutePin | null>(null);
    const [error, setError] = useState<string | null>(null);
    const shownError = useLastShown(error);

    // a refusal is shown instead of vanishing into an unhandled rejection
    const send = (action: string, sent: Promise<unknown>) => {
        setError(null);
        sent.catch((e) => setError(dagActionError(action, task.taskid, e)));
    };
    const toggleEscalate = (open: boolean) => {
        setEscalating(open);
        setRoute(null);
    };
    // escalate opens the route picker, skip asks first; every other action is sent
    const onAction = (a: PeekAction) => {
        if (a.picker) {
            toggleEscalate(!escalating);
            return;
        }
        if (a.action === SKIP) {
            confirmSkip(task.taskid, () => send(SKIP, runAction(task, SKIP)));
            return;
        }
        send(a.action, runAction(task, a.action));
    };
    const onRequeue = () => {
        if (route == null) return;
        send("escalate", runEscalate(task, route));
        toggleEscalate(false);
    };

    const buttons = peekActions(actions, state).map((a) => (
        <button
            key={a.action}
            type="button"
            title={a.title}
            data-dag-peek-action={a.action}
            aria-expanded={a.picker ? escalating : undefined}
            onClick={() => onAction(a)}
            className={actionClass(a, escalating)}
        >
            {a.label}
        </button>
    ));
    const panel = (
        <CrossFade swapKey={escalating ? "escalate" : "error"} className="flex w-full flex-col items-stretch">
            {escalating ? (
                <EscalatePanel
                    taskId={task.taskid}
                    route={route}
                    onRoute={setRoute}
                    onCancel={() => toggleEscalate(false)}
                    onRequeue={onRequeue}
                />
            ) : (
                <PaneReveal open={error != null} variants={composerReveal}>
                    <motion.div
                        role="alert"
                        variants={errorNudge}
                        initial="initial"
                        animate="animate"
                        className="flex items-center gap-1.5 border-t border-border px-[13px] py-[7px] text-[12px] text-error"
                    >
                        <CircleAlert size={12} aria-hidden className="flex-none" />
                        {shownError}
                    </motion.div>
                </PaneReveal>
            )}
        </CrossFade>
    );
    return { buttons, panel };
}

// TaskVerbs is a worker's page's card of its task's actions, revealed while there are any
export function TaskVerbs({
    task,
    actions,
    note,
    className,
}: {
    task: TaskRef;
    actions: string[];
    // what the card says beside its buttons
    note?: string;
    className?: string;
}) {
    return (
        <PaneReveal open={actions.length > 0} className="w-full flex-none">
            <div className={className}>
                <TaskVerbsCard task={task} actions={actions} note={note} />
            </div>
        </PaneReveal>
    );
}

function TaskVerbsCard({ task, actions, note }: { task: TaskRef; actions: string[]; note?: string }) {
    const { buttons, panel } = useTaskVerbs(task, actions);
    return (
        <section
            data-task-verbs={task.taskid}
            aria-label={`What to do with ${task.taskid}`}
            className="overflow-hidden rounded-[10px] border border-edge-mid bg-surface-raised text-left"
        >
            <div className="flex items-center gap-1.5 px-[13px] py-2">
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-secondary">{note}</span>
                {buttons}
            </div>
            {panel}
        </section>
    );
}

function actionClass(a: PeekAction, escalating: boolean): string {
    if (a.primary) return PEEK_BTN_PRIMARY;
    if (a.picker) return escalating ? PEEK_BTN_ACCENT_OPEN : PEEK_BTN_ACCENT;
    return PEEK_BTN;
}

function EscalatePanel({
    taskId,
    route,
    onRoute,
    onCancel,
    onRequeue,
}: {
    taskId: string;
    route: RoutePin | null;
    onRoute: (r: RoutePin | null) => void;
    onCancel: () => void;
    onRequeue: () => void;
}) {
    return (
        <div
            data-dag-peek-escalate
            className="flex flex-col gap-2 border-t border-accent/35 bg-accent/6 px-[13px] py-2.5"
        >
            <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold text-ink-hi">Re-queue {taskId} on</span>
                <RoutePicker value={route} canInherit={false} onChange={onRoute} placement="top-start" />
            </div>
            <span className="text-[12px] text-ink-mid">One judged hop: a second failure blocks this task for you.</span>
            <div className="flex justify-end gap-1.5">
                <button type="button" onClick={onCancel} className={cn(PEEK_BTN, "font-normal")}>
                    Cancel
                </button>
                <button
                    type="button"
                    disabled={route == null}
                    onClick={onRequeue}
                    className={cn(PEEK_BTN_PRIMARY, "disabled:cursor-not-allowed disabled:opacity-50")}
                >
                    Re-queue on model
                </button>
            </div>
        </div>
    );
}

const SKIP = "skip";

// a skipped task is not run again, and its dependents no longer wait for it
function confirmSkip(taskId: string, onConfirm: () => void) {
    modalsModel.pushModal("ConfirmModal", {
        title: "Skip task",
        message: `Skip ${taskId}? It will not run, and the tasks that depend on it start at once.`,
        confirmLabel: "Skip",
        destructive: true,
        onConfirm,
    });
}

// runEscalate re-queues a failed/stalled task on the exact model the human picked; one judged hop.
function runEscalate(task: TaskRef, route: RoutePin) {
    return RpcApi.DagActionCommand(TabRpcClient, escalatePayload(task.channelid, task.runid, task.taskid, route));
}

// runAction dispatches the task's action to the dag commands; the resulting waveobj update re-derives what it
// offers. "resolve" is merge --continue: it finishes a squash merge the human resolved in the project tree, or
// re-runs a failed Verify after their fix; the remaining actions go through the engine's dag action RPC.
// escalate is never sent from here: it opens the picker before this is called.
function runAction(task: TaskRef, action: string) {
    switch (dagActionRoute(action)) {
        case "merge":
            return RpcApi.DagMergeCommand(TabRpcClient, task);
        case "continue":
            return RpcApi.DagMergeContinueCommand(TabRpcClient, task);
        default:
            return RpcApi.DagActionCommand(TabRpcClient, { ...task, action });
    }
}
