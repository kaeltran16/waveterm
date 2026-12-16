// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: what the details rail's Run section (for a lead) and Task section (for a worker) say about an
// orchestrator run. Read from the dag, the engine's digest and the run's event rows; no React.

import { formatAgeShort } from "./agentsviewmodel";
import { ASK_OWNER_USER } from "./childaskmodel";
import { mergeGateLine, planMerges, taskStateLabel, workerAsk, type RunInfo } from "./runlineage";
import { finalFailedWait } from "./runmodel";
import { eventText } from "./runtimeline";
import {
    ownedWord,
    runInfoFacts,
    runWord,
    sentence,
    type RunWordKey,
    type WaitOwner,
    type WordTone,
} from "./statuswords";

// LaneState is where a lane's task in play stands; it picks the lane row's dot and the colour of its state text.
export type LaneState = "done" | "working" | "asking" | "lead" | "pending" | "failed" | "muted";

export interface LaneRow {
    // the lane's first task, which keys the row
    key: string;
    // the task in play, which a click on the row lands on
    taskId: string;
    name: string;
    // what came before it in the lane, and for a lane not started yet what it waits on
    hist: string;
    state: LaneState;
    text: string;
}

const FINISHED = new Set(["done", "skipped", "cancelled"]);
const NOT_STARTED = new Set(["pending", "ready"]);
const FAILING = new Set(["stalled", "failed", "verify-failed", "blocked-merge", "review-failed"]);

// a task's work is merged; landed is its run's word (docs/reference/status-words.md)
const MERGED = "merged";

// COMMIT_CHARS is how much of a merged commit's hash a line shows, as git's short form does.
const COMMIT_CHARS = 7;

function mergedCommit(digest: DagStatusDigest | undefined, taskId: string): string | undefined {
    return digest?.report?.commits?.find((c) => c.taskid === taskId)?.commit.slice(0, COMMIT_CHARS);
}

function outcome(task: TaskNode): string {
    return task.merged ? MERGED : task.state;
}

// landingBranch is the branch a run's lanes land on: its own tree's wave/<full run id>, the name pkg/orchestrate
// gives it, else the base it lands straight into. Unknown for a run that recorded neither.
export function landingBranch(run: Pick<RunInfo, "runId" | "landPath" | "base">): string | undefined {
    return run.landPath ? `wave/${run.runId}` : run.base || undefined;
}

// endedLine is the banner over an ended task's transcript: what the task came to, and that its session is over.
export function endedLine(
    task: TaskNode,
    run: Pick<RunInfo, "runId" | "landPath" | "base" | "digest"> | undefined
): string {
    const name = task.label ? `${task.id} · ${task.label}` : task.id;
    const commit = mergedCommit(run?.digest, task.id);
    const branch = run ? landingBranch(run) : undefined;
    const result = task.merged
        ? [MERGED, branch ? `into ${branch}` : "", commit ? `as ${commit}` : ""].filter(Boolean).join(" ")
        : task.state.replace(/-/g, " ");
    return `${name} ${result} · session ended`;
}

function taskName(task: TaskNode): string {
    return task.label ? `${task.id} · ${task.label}` : task.id;
}

function runningFor(task: TaskNode, now: number): string {
    return task.firstactivity ? formatAgeShort(now - task.firstactivity) : task.state;
}

// segmentState is one task's slot in the Run section's progress bar. A done task still to merge waits, as its lane does
// and as runProgress leaves it uncounted.
function segmentState(task: TaskNode, digest: DagStatusDigest | undefined, merges: boolean): LaneState {
    if (task.state === "done") {
        return merges && !task.merged ? "pending" : "done";
    }
    if (FINISHED.has(task.state)) {
        return "muted";
    }
    if (NOT_STARTED.has(task.state)) {
        return "pending";
    }
    if (FAILING.has(task.state)) {
        return "failed";
    }
    return workerAsk(digest, task.id)?.owner === "you" ? "asking" : "working";
}

// thenTask names the first task not started yet: what the run moves on to once whatever holds it is settled.
export function thenTask(dag: TaskGroup | undefined): string | undefined {
    const t = (dag?.tasks ?? []).find((x) => NOT_STARTED.has(x.state));
    return t ? taskName(t) : undefined;
}

// runSegments is the Run section's progress bar: one slot per task, in plan order.
export function runSegments(dag: TaskGroup | undefined, digest: DagStatusDigest | undefined): LaneState[] {
    const merges = planMerges(dag);
    return (dag?.tasks ?? []).map((t) => segmentState(t, digest, merges));
}

// a task past its worker, under review or its merge's Verify: the lane says which, as the tree does
const PAST_WORKER = new Set(["reviewing", "verifying"]);

function laneRow(
    key: string,
    tasks: TaskNode[],
    byId: Map<string, TaskNode>,
    run: Pick<RunInfo, "dag" | "digest">,
    now: number
): LaneRow {
    const { digest } = run;
    const i = tasks.findIndex((t) => !FINISHED.has(t.state));
    const current = i === -1 ? tasks[tasks.length - 1] : tasks[i];
    const row = { key, taskId: current.id, name: taskName(current) };
    // what came before task k in the lane
    const priorOf = (k: number) => (k > 0 ? `${tasks[k - 1].id} ${outcome(tasks[k - 1])}` : "");
    if (i === -1) {
        // a done tip waiting on its merge has not landed yet: the lane waits with it
        const gate = mergeGateLine(run, current.id);
        if (gate != null) {
            return { ...row, hist: priorOf(tasks.length - 1), state: "pending", text: gate };
        }
        const done = current.state === "done";
        return {
            ...row,
            hist: mergedCommit(digest, current.id) ?? "",
            state: done ? "done" : "muted",
            text: outcome(current),
        };
    }
    const prior = priorOf(i);
    if (NOT_STARTED.has(current.state)) {
        const waits = (current.deps ?? []).filter((d) => byId.get(d)?.state !== "done");
        const hist = [prior, waits.length > 0 ? `waits on ${waits.join(", ")}` : ""].filter(Boolean).join(" · ");
        return { ...row, hist, state: "pending", text: "queued" };
    }
    if (FAILING.has(current.state)) {
        return { ...row, hist: prior, state: "failed", text: taskStateLabel(current, now) ?? current.state };
    }
    if (PAST_WORKER.has(current.state)) {
        return { ...row, hist: prior, state: "working", text: taskStateLabel(current, now) ?? current.state };
    }
    const ask = workerAsk(digest, current.id);
    if (ask?.owner === "lead") {
        return { ...row, hist: prior, state: "lead", text: "lead" };
    }
    if (ask?.owner === "you") {
        return { ...row, hist: prior, state: "asking", text: "asks you" };
    }
    return { ...row, hist: prior, state: "working", text: "working" };
}

// laneRows is the Run section's lane list: one row per lane naming its task in play and where that task stands.
export function laneRows(dag: TaskGroup | undefined, digest: DagStatusDigest | undefined, now: number): LaneRow[] {
    const byId = new Map((dag?.tasks ?? []).map((t) => [t.id, t] as const));
    return (digest?.lanes ?? []).flatMap((ids) => {
        const tasks = ids.map((id) => byId.get(id)).filter((t): t is TaskNode => t != null);
        return tasks.length === 0 ? [] : [laneRow(ids[0], tasks, byId, { dag, digest }, now)];
    });
}

export interface TaskFacts {
    // the chain of tasks the task shares a lane with, for a lane of more than one task
    laneText?: string;
    depends: string;
    // "Attempt" while the task is in play, "Result" once it is finished
    resultLabel: "Attempt" | "Result";
    result: string;
    merged: boolean;
}

// taskFacts is the Task section's rows for one worker's task.
export function taskFacts(
    dag: TaskGroup | undefined,
    digest: DagStatusDigest | undefined,
    taskId: string,
    now: number
): TaskFacts | undefined {
    const task = dag?.tasks?.find((t) => t.id === taskId);
    if (task == null) {
        return undefined;
    }
    const byId = new Map((dag?.tasks ?? []).map((t) => [t.id, t] as const));
    const laneIds = digest?.lanes?.find((l) => l.includes(taskId));
    const depends =
        (task.deps ?? [])
            .map((d) => {
                const dep = byId.get(d);
                return `${d} · ${dep != null ? outcome(dep) : "unknown"}`;
            })
            .join(", ") || "none";
    const facts: TaskFacts = {
        laneText: laneIds && laneIds.length > 1 ? laneIds.join(" → ") : undefined,
        depends,
        resultLabel: "Attempt",
        result: "",
        merged: false,
    };
    if (FINISHED.has(task.state)) {
        const commit = mergedCommit(digest, taskId);
        const merged = task.merged === true;
        return {
            ...facts,
            resultLabel: "Result",
            result: merged ? [MERGED, commit].filter(Boolean).join(" ") : task.state,
            merged,
        };
    }
    // Attempts counts consecutive failures of one kind, so the attempt in play is one past it
    return { ...facts, result: `${(task.attempts ?? 0) + 1} · ${runningFor(task, now)}` };
}

// runElapsedMs is how long the run has gone: the digest's settled figure once it has ended, else a clock
// read from the dag's start, so it keeps moving between digest loads.
export function runElapsedMs(dag: TaskGroup | undefined, digest: DagStatusDigest | undefined, now: number): number {
    if (digest?.next?.kind === "terminal") {
        return digest.durations?.elapsedms ?? 0;
    }
    return dag?.createdts ? Math.max(0, now - dag.createdts) : 0;
}

// questionOrder puts the questions waiting on the human first, then the lead's, each oldest first.
export function questionOrder(asks: DagAskItem[]): DagAskItem[] {
    const yours = (a: DagAskItem) => (a.owner === ASK_OWNER_USER ? 0 : 1);
    return [...asks].sort((a, b) => yours(a) - yours(b) || a.ts - b.ts);
}

export interface RunHeadlineInput {
    // whose the run's open wait or question is
    owner: WaitOwner | null;
    // what else is wrong with it: a stalled task, a worktree not removed
    note?: string;
    // what follows the final stage's running step, "" when nothing does
    finalNext: string;
    // the engine's next step, when its digest is current
    next: string | null;
}

// over: nothing of the run waits on anyone, whatever the polled list still holds of it
const ENDED = new Set<RunWordKey>(["landed", "done", "failed", "cancelled"]);
// past these the engine has no next step to name
const SETTLED = new Set<RunWordKey>([...ENDED, "wrapping-up", "landing", "land-held"]);

function headlineNext(run: RunInfo, key: RunWordKey, { owner, finalNext, next }: RunHeadlineInput): string {
    // a failed stage runs nothing until its fix round, which the lead plans
    if (key === "final-failed") {
        return owner === "you" ? "" : finalFailedWait(true);
    }
    if (SETTLED.has(key)) {
        return "";
    }
    // waiting on you, the engine's next step only repeats that; what the run moves on to afterwards is news
    if (owner === "you") {
        const then = thenTask(run.dag);
        return then ? `then ${then}` : "";
    }
    if (key === "verifying") {
        return finalNext;
    }
    return next ? `next ${next}` : "";
}

// runHeadline is the Run section's status line: the run's word with its wait's owner, then what is wrong with it or
// what comes next.
export function runHeadline(run: RunInfo, input: RunHeadlineInput): { text: string; tone: WordTone; tail: string } {
    const word = runWord(runInfoFacts(run));
    const owner = ENDED.has(word.key) ? null : input.owner;
    const settled = word.tone === "error" || word.tone === "success";
    const tone = settled || owner == null ? word.tone : owner === "you" ? "warning" : "muted";
    return {
        text: sentence(ownedWord(word.text, owner)),
        tone,
        tail: [input.note, headlineNext(run, word.key, input)].filter(Boolean).join(" · "),
    };
}

export const RUN_LOG_LINES = 3;

// runLog is the newest few rows of the run's timeline, newest first.
export function runLog(events: RunEvent[], n = RUN_LOG_LINES): { id: string; ts: number; text: string }[] {
    return [...events]
        .sort((a, b) => b.ts - a.ts)
        .slice(0, n)
        .map((e) => ({ id: e.id, ts: e.ts, text: eventText(e) }));
}
