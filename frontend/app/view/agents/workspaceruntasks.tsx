// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Run tab's Tasks view: the run's own agent when it stopped, with its way back, and the run's wait: whose it is and
// why, with Answer for an ask and the avatar's acts for a held land; a finished run's report or evidence
// (workspacerundone.tsx); then one box of step rows, Plan review, a row per task in plan order, Final verification. A
// task's row opens to its body: what it came to, its open question, its files and answered questions, a running
// worker's latest steps, and Open agent / Open changes.
// What each says is workspaceruntabmodel.ts'.

import { askAgent } from "@/app/cockpit/palette-needs";
import { CrossFade } from "@/app/element/crossfade";
import { useChangeFlash, useLastShown } from "@/app/element/motionhooks";
import {
    changeFlashClass,
    composerReveal,
    easeFluidCss,
    errorNudge,
    microFade,
    MOTION,
} from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { TickNumber } from "@/app/element/ticknumber";
import { globalStore } from "@/app/store/jotaiStore";
import * as WOS from "@/app/store/wos";
import { runAct } from "@/app/view/jarvis/petactrun";
import { petActStateAtom } from "@/app/view/jarvis/petstore";
import { openTaskWorker, resolveTaskWorker, type TaskWorkerView } from "@/app/view/orchestrate/taskcorrelate";
import { cn, fireAndForget } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import { ArrowUpRight, LoaderCircle } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { openAgentDiff, openRunDiff } from "./agentdiffnav";
import type { AgentsViewModel } from "./agents";
import { formatAgo, type AgentVM } from "./agentsviewmodel";
import { runAtom } from "./channelsstore";
import { ChildAskEntry } from "./childaskcard";
import { ASK_OWNER_USER, childAskKey } from "./childaskmodel";
import { childAskErrorAtom, takeOverChildAsk } from "./childaskstore";
import { stoppedTitle, type RunWait } from "./cockpitsessionmodel";
import { runWaitAtom } from "./cockpitsessionstore";
import { noteParts, waitAnchor } from "./cockpitzoommodel";
import { parseDocReview } from "./docreview";
import { startTranscriptStream, stopTranscriptStream } from "./livetranscript";
import { entriesAtomFor } from "./livetranscriptatoms";
import { openAsk } from "./openask";
import { moveKeyboard } from "./panehost";
import { runFinished, type RunInfo } from "./runlineage";
import { loadRunTranscriptPath, runTranscriptPathsAtom } from "./runlineagestore";
import { runLiveWorkers } from "./runmodel";
import { RunWayBack } from "./runwayback";
import { ownedWord, type WaitOwner } from "./statuswords";
import { AddsDels, StepBox } from "./steprows";
import { TurnChevron } from "./tooldetailbody";
import { RunDoneBody } from "./workspacerundone";
import type { RunViewProps } from "./workspaceruntab";
import {
    finalRow,
    latestSteps,
    leadAskView,
    openChangesTarget,
    planReviewRow,
    ROW_DOT,
    taskBody,
    taskRows,
    waitActs,
    waitFailure,
    type RowDot,
    type StageRowView,
    type TaskBodyView,
    type TaskEvidence,
    type TaskRowView,
} from "./workspaceruntabmodel";
import { openBeside } from "./workspacestore";

// a dot changing state morphs its colour (moment 17)
export const DOT_MORPH = { transitionDuration: `${MOTION.durMacro}s`, transitionTimingFunction: easeFluidCss };

export const STATE_TEXT: Record<RowDot, string> = {
    merged: "text-muted",
    working: "text-working",
    asked: "text-warning",
    failed: "text-error",
    waits: "text-muted",
};

const META = "font-mono text-[11px] text-muted";
const ACTION =
    "inline-flex cursor-pointer items-center gap-[5px] whitespace-nowrap rounded-[6px] border border-edge-mid px-[9px] py-[3px] text-[12px] text-secondary hover:border-edge-strong";

// each task's worker run, by task id; a task not dispatched yet has none. One atom over the dag's run ids, so the
// hook count stays fixed as tasks dispatch.
export function useChildRuns(dag: TaskGroup | undefined): Record<string, Run | undefined> {
    const key = JSON.stringify((dag?.tasks ?? []).filter((t) => t.runid).map((t) => [t.id, t.runid]));
    const runsAtom = useMemo(() => {
        const pairs: [string, string][] = JSON.parse(key);
        return atom((get) => Object.fromEntries(pairs.map(([id, runId]) => [id, get(runAtom(runId))])));
    }, [key]);
    return useAtomValue(runsAtom);
}

// a task's Open changes, from the Tasks view or the Graph's Focus card: openChangesTarget picks the read. The Diff
// surface follows focus, so a worker takes it first, as the cockpit's Review changes does
export function openTaskChanges(
    model: AgentsViewModel,
    holderId: string,
    runId: string,
    worker: TaskWorkerView,
    selected: string
): void {
    const holder = globalStore.get(model.lineageAtom).roles[holderId];
    const target = openChangesTarget(holder, runId, selected, worker.agent != null);
    if (target === "tab") {
        openBeside(model, holderId, { kind: "changes", selected });
    } else if (target === "worker") {
        globalStore.set(model.focusIdAtom, worker.agent.id);
        openAgentDiff(model, worker.agent);
    } else {
        fireAndForget(() => openRunRange(model, runId, selected));
    }
}

async function openRunRange(model: AgentsViewModel, runId: string, file: string): Promise<void> {
    const run = await WOS.loadAndPinWaveObject<Run>(WOS.makeORef("run", runId));
    if (run == null) {
        console.warn("opening the changes of run", runId, ": the run is not found");
        return;
    }
    await openRunDiff(model, run, file || undefined);
}

// the tasks whose open question has not opened its row yet, marked as opened. A taken-over question keeps its key, so
// it does not reopen a row the user closed; one forwarded to you opens like the lead's, since it lives in the body
function arrivedAsks(asks: DagAskItem[], seen: Set<string>): string[] {
    const fresh = asks.filter((a) => !seen.has(childAskKey(a)));
    fresh.forEach((a) => seen.add(childAskKey(a)));
    return fresh.map((a) => a.taskid);
}

// Answer on the run's card. A question's card is in its agent's transcript, so an expanded pane makes way for it and
// the keys go there; a review opens over the pane
function answerAsk(model: AgentsViewModel, asker: AgentVM): void {
    openAsk(model, asker);
    if (parseDocReview(asker.ask) == null) {
        moveKeyboard(model, "agent", "left");
    }
}

export function TasksView({ model, agent, run, asks, events }: RunViewProps) {
    const now = useAtomValue(model.nowAtom);
    const runWait = useAtomValue(runWaitAtom(run.runId));
    const waitItem = runWait?.item;
    // a stopped agent has a card of its own, which the run draws before the list names it; while Arc restarts a lead
    // nothing here waits on you
    const stopWaits = waitItem?.kind === "run-stopped";
    const wait = stopWaits || run.stopped?.returning ? null : runWait;
    const agents = useAtomValue(model.agentsAtom);
    const asker = waitItem != null ? askAgent(waitItem, agents) : undefined;
    const children = useChildRuns(run.dag);
    const evidence: TaskEvidence = Object.fromEntries(Object.entries(children).map(([id, r]) => [id, r?.evidence]));
    // an open question opens its row once, on arrival; closing it after is the user's call
    const [seenAsks] = useState(() => new Set<string>());
    const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(arrivedAsks(asks, seenAsks)));
    useEffect(() => {
        const arrived = arrivedAsks(asks, seenAsks);
        if (arrived.length > 0) {
            setOpen((prev) => new Set([...prev, ...arrived]));
        }
    }, [asks, seenAsks]);
    const rows = taskRows(run.dag, run.digest, now, evidence);
    const review = planReviewRow(run.dag, events, now);
    const final = finalRow(run.dag, events, now);
    const rowIds = [review ? "planreview" : "", ...rows.map((r) => r.id), final ? "final" : ""].filter(Boolean);
    const anchor = wait != null ? waitAnchor(wait, rowIds) : null;
    // the wait's card under the row it sits at; every slot stays mounted, so a handled wait folds away (moment 6b)
    const waitAt = (at: string) => (
        <WaitSlot
            model={model}
            wait={anchor === at ? wait : null}
            failure={wait != null ? waitFailure(wait.item, run) : ""}
            now={now}
            padded={at !== "top"}
            onAnswer={asker != null ? () => answerAsk(model, asker) : undefined}
        />
    );
    const topCards = (
        <>
            <PaneReveal open={run.stopped != null}>
                {run.stopped != null ? (
                    <div className="pb-[10px]">
                        <StoppedCard
                            model={model}
                            run={run}
                            wait={stopWaits ? runWait : null}
                            why={stopWaits ? waitItem.why : undefined}
                            now={now}
                        />
                    </div>
                ) : null}
            </PaneReveal>
            {waitAt("top")}
        </>
    );
    // the row a wait sits at that its lead or conductor has reads muted, saying so
    const heldAt = (at: string) => (anchor === at && wait.owner !== "you" ? wait.owner : null);
    if (rows.length === 0) {
        return (
            <div className="flex flex-col gap-[10px] px-[18px] py-[14px]">
                {topCards}
                <RunDoneBody model={model} info={run} />
                <span className="text-[12.5px] text-muted">No plan submitted yet, so there are no tasks.</span>
            </div>
        );
    }
    const toggle = (id: string) =>
        setOpen((prev) => {
            const next = new Set(prev);
            if (!next.delete(id)) {
                next.add(id);
            }
            return next;
        });
    const ctx = { dag: run.dag, digest: run.digest, evidence, events, now, live: !runFinished(run) };
    return (
        <div className="px-[18px] pb-[18px] pt-[4px]">
            {topCards}
            <RunDoneBody model={model} info={run} />
            <div
                data-workspace-run-tasks
                className="flex flex-col divide-y divide-edge-faint overflow-hidden rounded-[10px] border border-edge-mid"
            >
                {review ? (
                    <div>
                        <StageRow
                            stage="planreview"
                            row={review}
                            held={heldAt("planreview")}
                            open={open.has("planreview")}
                            onToggle={() => toggle("planreview")}
                        />
                        {waitAt("planreview")}
                    </div>
                ) : null}
                {rows.map((r) => {
                    const task = run.dag.tasks.find((t) => t.id === r.id);
                    const body = taskBody(task, ctx);
                    const ask = asks.find((a) => a.taskid === r.id);
                    return (
                        <TaskRow
                            key={r.id}
                            row={r}
                            held={heldAt(r.id)}
                            waitCard={waitAt(r.id)}
                            open={open.has(r.id)}
                            onToggle={() => toggle(r.id)}
                            body={body}
                            ask={ask ? <RowAsk run={run} ask={ask} events={events} now={now} /> : null}
                            steps={
                                task.state === "running" && task.runid ? (
                                    <LatestSteps run={run} task={task} n={LATEST_STEPS} prefix={TASKS_STREAM} />
                                ) : null
                            }
                            actions={
                                <TaskActions
                                    task={task}
                                    changes={body.changes}
                                    onOpenAgent={() =>
                                        openTaskWorker(
                                            resolveTaskWorker(task, children[r.id], globalStore.get(model.agentsAtom)),
                                            model
                                        )
                                    }
                                    onOpenChanges={
                                        agent
                                            ? (selected) =>
                                                  openTaskChanges(
                                                      model,
                                                      agent.id,
                                                      run.runId,
                                                      resolveTaskWorker(
                                                          task,
                                                          children[r.id],
                                                          globalStore.get(model.agentsAtom)
                                                      ),
                                                      selected
                                                  )
                                            : undefined
                                    }
                                />
                            }
                        />
                    );
                })}
                {final ? (
                    <div>
                        <StageRow stage="final" row={final} held={heldAt("final")} />
                        {waitAt("final")}
                    </div>
                ) : null}
            </div>
        </div>
    );
}

function Dot({ dot, size }: { dot: RowDot; size: string }) {
    return (
        <span className="grid h-[14px] w-[14px] flex-none place-items-center">
            <span
                data-row-dot={dot}
                style={DOT_MORPH}
                className={cn("rounded-full transition-colors motion-reduce:transition-none", size, ROW_DOT[dot])}
            />
        </span>
    );
}

// held: who has the run's wait at this row when it is not you, so the row reads muted and says so. A row with
// findings opens to them, as a task's row opens to its body
function StageRow({
    stage,
    row,
    held,
    open = false,
    onToggle,
}: {
    stage: "planreview" | "final";
    row: StageRowView;
    held: WaitOwner | null;
    open?: boolean;
    onToggle?: () => void;
}) {
    const word = ownedWord(row.word, held);
    const shown = useLastShown(row.findings || null);
    const line = (
        <>
            <Dot dot={held ? "waits" : row.dot} size="h-[8px] w-[8px]" />
            <span>{row.label}</span>
            <span className="flex-1" />
            <span data-stage-word className="relative text-[12px] text-muted">
                <CrossFade swapKey={word}>{word}</CrossFade>
            </span>
            {row.time ? <span className="font-mono text-[11px] text-muted">{row.time}</span> : null}
        </>
    );
    const rowClass = "flex items-center gap-[10px] bg-surface px-[14px] py-[9px] text-[12.5px] text-ink-mid";
    if (!row.findings || onToggle == null) {
        return (
            <div data-workspace-run-stage={stage} className={rowClass}>
                {line}
            </div>
        );
    }
    return (
        <div data-workspace-run-stage={stage}>
            <button
                type="button"
                aria-expanded={open}
                onClick={onToggle}
                className={cn(rowClass, "w-full cursor-pointer text-left hover:bg-surface-hover")}
            >
                {line}
                <span className="flex flex-none text-muted">
                    <TurnChevron open={open} size={12} strokeWidth={2.2} />
                </span>
            </button>
            <PaneReveal open={open}>
                <div className="bg-surface pb-[14px] pl-[38px] pr-[14px]">
                    <div
                        data-stage-findings
                        className="whitespace-pre-wrap rounded-[8px] border border-edge-mid bg-surface-code px-[10px] py-[8px] font-mono text-[11.5px] leading-[1.55] text-ink-mid"
                    >
                        {shown}
                    </div>
                </div>
            </PaneReveal>
        </div>
    );
}

function StateWord({ row, held }: { row: TaskRowView; held: WaitOwner | null }) {
    if (!row.state) {
        return null;
    }
    if (held) {
        return (
            <span data-task-state className="truncate text-[12px] text-muted">
                {ownedWord(row.state, held)}
            </span>
        );
    }
    if (row.dot === "failed") {
        return (
            <span data-task-state className="rounded-[4px] bg-error/15 px-[6px] py-px font-mono text-[11px] text-error">
                {row.state}
            </span>
        );
    }
    return (
        <span data-task-state className={cn("truncate text-[12px]", STATE_TEXT[row.dot])}>
            {row.state}
        </span>
    );
}

function TaskRow({
    row,
    held,
    waitCard,
    open,
    onToggle,
    body,
    ask,
    steps,
    actions,
}: {
    row: TaskRowView;
    held: WaitOwner | null;
    waitCard: ReactNode;
    open: boolean;
    onToggle: () => void;
    body: TaskBodyView;
    ask: ReactNode;
    steps: ReactNode;
    actions: ReactNode;
}) {
    return (
        <div data-workspace-run-task={row.id}>
            <button
                type="button"
                aria-expanded={open}
                onClick={onToggle}
                className="flex w-full cursor-pointer items-center gap-[10px] px-[14px] py-[10px] text-left text-[13.5px] text-secondary hover:bg-surface-hover"
            >
                <Dot dot={held ? "waits" : row.dot} size="h-[8px] w-[8px]" />
                <span className="min-w-0 truncate">{row.name}</span>
                {row.sub ? <span className="flex-none font-mono text-[12px] text-muted">{row.sub}</span> : null}
                <span className="flex-1" />
                <StateWord row={row} held={held} />
                {row.adds != null ? <AddsDels adds={row.adds} dels={row.dels} compact /> : null}
                {row.time ? <span className="flex-none font-mono text-[11px] text-muted">{row.time}</span> : null}
                <span className="flex flex-none text-muted">
                    <TurnChevron open={open} size={12} strokeWidth={2.2} />
                </span>
            </button>
            {waitCard}
            <PaneReveal open={open}>
                <TaskBody body={body} ask={ask} steps={steps} actions={actions} />
            </PaneReveal>
        </div>
    );
}

// A run's wait at its row: who has it and why, and while the conductor watches, how long until it comes to you. It
// recolors and flashes once when it becomes yours (moment 14), its minutes roll (12), and it folds away once handled
// (6b).
function WaitSlot({
    model,
    wait,
    failure,
    now,
    padded,
    onAnswer,
}: {
    model: AgentsViewModel;
    wait: RunWait | null;
    failure: string;
    now: number;
    padded: boolean;
    onAnswer?: () => void;
}) {
    const shown = useLastShown(wait != null ? { wait, failure } : null);
    return (
        <PaneReveal open={wait != null}>
            {shown != null ? (
                <div className={padded ? "pb-[12px] pl-[38px] pr-[14px] pt-[2px]" : "pb-[10px]"}>
                    <WaitCard model={model} {...shown} now={now} onAnswer={onAnswer} />
                </div>
            ) : null}
        </PaneReveal>
    );
}

// A card of the run's own over its rows: amber while it is yours to act on
function RunCard({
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

const CARD_TEXT = "text-[13.5px] leading-[1.45] text-primary";

function WaitNote({ wait, mine }: { wait: RunWait; mine: boolean }) {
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

const ACT_PRIMARY =
    "border-accent/50 bg-accent/12 font-semibold text-accent-soft hover:border-accent/50 enabled:hover:bg-accent/20";

// the avatar's acts for a wait, run from its card, with the last refusal under them
function WaitActs({ model, item }: { model: AgentsViewModel; item: AttentionItem }) {
    const states = useAtomValue(petActStateAtom);
    const acts = waitActs(item);
    const refusals = acts.map((a) => states[a.id]).filter((s) => s?.status === "error");
    const refusal = refusals.length > 0 ? refusals.map((s) => s.text).join(" · ") : null;
    const shown = useLastShown(refusal);
    if (acts.length === 0) {
        return null;
    }
    return (
        <div data-wait-acts className="flex flex-col">
            <div className="flex flex-wrap items-center gap-[6px]">
                {acts.map((a, i) => {
                    const running = states[a.id]?.status === "running";
                    return (
                        <button
                            key={a.id}
                            type="button"
                            data-wait-act={a.verb}
                            disabled={running}
                            aria-busy={running}
                            onClick={() => fireAndForget(() => runAct(model, a))}
                            className={cn(
                                ACTION,
                                "disabled:cursor-default disabled:opacity-60",
                                i === 0 && ACT_PRIMARY
                            )}
                        >
                            {running ? `${a.label}…` : a.label}
                        </button>
                    );
                })}
            </div>
            <PaneReveal open={refusal != null} variants={composerReveal}>
                <motion.div
                    role="alert"
                    data-wait-refusal
                    variants={errorNudge}
                    className="pt-[6px] text-[12px] leading-[1.45] break-words text-error"
                >
                    {shown}
                </motion.div>
            </PaneReveal>
        </div>
    );
}

function WaitCard({
    model,
    wait,
    failure,
    now,
    onAnswer,
}: {
    model: AgentsViewModel;
    wait: RunWait;
    failure: string;
    now: number;
    onAnswer?: () => void;
}) {
    const mine = wait.owner === "you";
    const flash = useChangeFlash(mine);
    return (
        <RunCard
            data-workspace-run-wait={wait.owner}
            mine={mine}
            head={wait.short}
            since={wait.since}
            now={now}
            flash={flash}
        >
            <span data-wait-label className={CARD_TEXT}>
                {wait.label}
            </span>
            {failure ? (
                <span data-wait-failure className="font-mono text-[11.5px] leading-[1.55] break-words text-ink-mid">
                    {failure}
                </span>
            ) : null}
            {wait.item.why ? (
                <span data-wait-why className="text-[12.5px] leading-[1.45] text-ink-mid">
                    {wait.item.why}
                </span>
            ) : null}
            <div className="flex items-center gap-[10px]">
                <AnimatePresence initial={false}>
                    {onAnswer != null ? (
                        <motion.button
                            key="answer"
                            type="button"
                            data-wait-answer
                            variants={microFade}
                            initial="initial"
                            animate="animate"
                            exit="exit"
                            onClick={onAnswer}
                            className="flex-none cursor-pointer rounded-[6px] border border-asking/35 bg-asking/12 px-[9px] py-[3px] text-[12px] font-semibold text-asking hover:bg-asking/20"
                        >
                            Answer
                        </motion.button>
                    ) : null}
                </AnimatePresence>
                <WaitNote wait={wait} mine={mine} />
            </div>
            <WaitActs model={model} item={wait.item} />
        </RunCard>
    );
}

// The run's own agent stopped: who, what it leaves standing and the way back, whoever has the wait. wait and why are
// the attention list's, which can name it a poll after the run does. While Arc restarts a lead it asks nothing
function StoppedCard({
    model,
    run,
    wait,
    why,
    now,
}: {
    model: AgentsViewModel;
    run: RunInfo;
    wait: RunWait | null;
    why: string | undefined;
    now: number;
}) {
    const { stopped } = run;
    const agents = useAtomValue(model.agentsAtom);
    const lineage = useAtomValue(model.lineageAtom);
    const runObj = useAtomValue(runAtom(run.runId));
    const mine = wait?.owner === "you" && !stopped.returning;
    const flash = useChangeFlash(mine);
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

function TaskBody({
    body,
    ask,
    steps,
    actions,
}: {
    body: TaskBodyView;
    ask: ReactNode;
    steps: ReactNode;
    actions: ReactNode;
}) {
    return (
        <div data-task-body className="flex flex-col gap-[10px] pb-[14px] pl-[38px] pr-[14px]">
            {body.lead ? (
                <span data-body-lead className="text-[13px] leading-[1.55] text-ink-mid">
                    {body.lead}
                </span>
            ) : null}
            {ask}
            {body.ran ? <RanStep ran={body.ran} /> : null}
            {body.files.length > 0 ? (
                <div className="flex flex-col gap-[4px]">
                    {body.files.map((f) => (
                        <div key={f.path} data-body-file={f.path} className="flex gap-[8px] font-mono text-[11.5px]">
                            <span className="min-w-0 flex-1 truncate text-ink-mid">{f.path}</span>
                            <AddsDels adds={f.add} dels={f.del} compact />
                        </div>
                    ))}
                </div>
            ) : null}
            {body.asked.map((a) => (
                <div
                    key={a.key}
                    data-body-asked
                    className="flex flex-col gap-[3px] rounded-[8px] border border-edge-faint px-[10px] py-[8px]"
                >
                    <span className={META}>{a.line}</span>
                    <span className="text-[12.5px] leading-[1.45] text-secondary">{a.question}</span>
                </div>
            ))}
            {body.failure ? (
                <div
                    data-body-failure
                    className="whitespace-pre-wrap rounded-[8px] border border-edge-mid bg-surface-code px-[10px] py-[8px] font-mono text-[11.5px] leading-[1.55] text-ink-mid"
                >
                    {body.failure}
                </div>
            ) : null}
            {body.deciding ? (
                <span data-body-deciding className="text-[13px] leading-[1.55] text-ink-mid">
                    The lead is deciding: retry, escalate, skip or send back.
                </span>
            ) : null}
            {body.reviewer ? (
                <span data-body-reviewer className={META}>
                    {body.reviewer}
                </span>
            ) : null}
            {body.merged ? (
                <span data-body-merged className={META}>
                    {body.merged}
                </span>
            ) : null}
            {body.depends ? (
                <span data-body-depends className={META}>
                    {body.depends}
                </span>
            ) : null}
            {steps}
            {actions}
        </div>
    );
}

const ASK_HEAD = "flex items-center gap-[7px] font-mono text-[11px] text-muted";
const ASK_DOT = "h-[7px] w-[7px] flex-none rounded-full bg-warning";

// an open question in its task's row: the lead's, read-only with Take over, or yours, answerable inline
function RowAsk({ run, ask, events, now }: { run: RunInfo; ask: DagAskItem; events: RunEvent[]; now: number }) {
    const error = useAtomValue(childAskErrorAtom)[childAskKey(ask)];
    if (ask.owner === ASK_OWNER_USER) {
        return (
            <div
                data-row-ask="you"
                data-workspace-run-ask={ask.taskid}
                className="rounded-[10px] border border-warning/45 bg-warning/[0.08] px-[14px] py-[12px]"
            >
                <div className={cn(ASK_HEAD, "mb-[4px]")}>
                    <span className={ASK_DOT} />
                    <span className="text-secondary">{ask.taskid} asks you</span>
                </div>
                <ChildAskEntry channelId={run.channelId} runId={run.runId} ask={ask} events={events} />
            </div>
        );
    }
    const v = leadAskView(ask, now);
    return (
        <div
            data-row-ask="lead"
            className="flex flex-col gap-[9px] rounded-[10px] border border-edge-mid bg-surface-raised px-[14px] py-[12px]"
        >
            <div className={ASK_HEAD}>
                <span className={ASK_DOT} />
                <span className="text-secondary">{v.who}</span> <span data-ask-when>· {v.when}</span>
            </div>
            {v.questions.map((q, i) => (
                <div key={i} className="flex flex-col gap-[9px]">
                    {q.header ? (
                        <span
                            data-ask-header
                            className="font-mono text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink-mid"
                        >
                            {q.header}
                        </span>
                    ) : null}
                    <span data-ask-question className="text-[13.5px] leading-[1.45] text-primary">
                        {q.question}
                    </span>
                    {q.options ? (
                        <span data-ask-options className="text-[12.5px] text-muted">
                            {q.options}
                        </span>
                    ) : null}
                </div>
            ))}
            <div className="flex items-center gap-[8px]">
                <span data-ask-until className="flex-1 font-mono text-[11px] text-muted">
                    {v.until}
                </span>
                <button
                    type="button"
                    data-take-over
                    title="Answer it yourself; the lead leaves it to you"
                    onClick={() => takeOverChildAsk(run.channelId, run.runId, ask)}
                    className={ACTION}
                >
                    Take over
                </button>
            </div>
            {error ? <span className="text-[11px] text-warning">{error}</span> : null}
        </div>
    );
}

const LATEST_STEPS = 3;
const TASKS_STREAM = "runtab-steps";
const NO_CTX = {};

// a running task's worker, its last n steps, through a stream the caller owns under its own id prefix, so closing a
// row or swapping views never stops the worker's stream in another view. Unmounting stops it.
export function LatestSteps({ run, task, n, prefix }: { run: RunInfo; task: TaskNode; n: number; prefix: string }) {
    const id = `${prefix}:${run.runId}:${task.id}`;
    const path = useAtomValue(runTranscriptPathsAtom)[task.runid];
    const entries = useAtomValue(entriesAtomFor(id));
    const steps = useMemo(() => latestSteps(entries, n), [entries, n]);
    const runtime = task.runspec?.runtime;
    useEffect(() => {
        loadRunTranscriptPath(run.channelId, task.runid);
    }, [run.channelId, task.runid]);
    useEffect(() => {
        if (!path) {
            return;
        }
        startTranscriptStream(id, path, runtime);
        return () => stopTranscriptStream(id);
    }, [id, path, runtime]);
    if (steps.length === 0) {
        return null;
    }
    return (
        <div data-body-steps className="[&>[data-steps]]:my-0">
            <StepBox steps={steps} latest={false} ctx={NO_CTX} compact />
        </div>
    );
}

// a merged task's running Verify, in the transcript's step-row look
function RanStep({ ran }: { ran: NonNullable<TaskBodyView["ran"]> }) {
    return (
        <div data-body-ran className="flex flex-col overflow-hidden rounded-[8px] border border-edge-faint">
            <div className="flex items-center gap-[8px] px-[10px] py-[6px] text-[12.5px] text-secondary">
                <LoaderCircle
                    size={14}
                    strokeWidth={2.2}
                    role="img"
                    aria-label="Running"
                    className="flex-none animate-spin text-ink-mid"
                />
                <span>Ran</span>
                <span data-ran-command className="min-w-0 truncate font-mono text-[11px] text-muted">
                    {ran.command}
                </span>
                <span className="flex-1" />
                {ran.time ? <span className="font-mono text-[11px] text-muted">{ran.time}</span> : null}
            </div>
            {ran.lastLine ? (
                <div className="truncate border-t border-edge-faint px-[10px] py-[6px] font-mono text-[11px] text-muted">
                    {ran.lastLine}
                </div>
            ) : null}
        </div>
    );
}

// trailing, when given, sits right-aligned after a spacer
export function TaskActions({
    task,
    changes,
    onOpenAgent,
    onOpenChanges,
    trailing,
}: {
    task: TaskNode;
    changes: string | null;
    onOpenAgent: () => void;
    // absent where no agent's Changes tab can open (Hub's pane)
    onOpenChanges?: (selected: string) => void;
    trailing?: ReactNode;
}) {
    // a task not dispatched has no agent to open
    if (!task.runid) {
        return null;
    }
    return (
        <div className="flex items-center gap-[6px]">
            <button
                type="button"
                data-open-agent
                title={`Opens ${task.id}'s agent on the Agent surface`}
                onClick={onOpenAgent}
                className={ACTION}
            >
                Open agent <ArrowUpRight size={11} strokeWidth={2.2} aria-hidden />
            </button>
            {changes != null && onOpenChanges != null ? (
                <button type="button" data-open-changes onClick={() => onOpenChanges(changes)} className={ACTION}>
                    Open changes
                </button>
            ) : null}
            {trailing != null ? (
                <>
                    <span className="flex-1" />
                    {trailing}
                </>
            ) : null}
        </div>
    );
}
