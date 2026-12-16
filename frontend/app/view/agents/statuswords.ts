// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The words every surface uses for a run, an agent and a chunk, and which runs count as live. A surface may add detail
// after a word and never replaces it. docs/reference/status-words.md lists them. Pure: no React, no Wave runtime.

import { finalStageHold } from "./finalstage";
import { FAILED_ENDED, type RunInfo } from "./runlineage";
import { isTerminal } from "./runmodel";
import { runStopped, type StoppedAgent } from "./runstopped";

export type WordTone = "working" | "warning" | "error" | "success" | "muted";
export type WaitOwner = "you" | "lead" | "conductor";
export type AgentStanding = "asking" | "your-turn" | "watching" | "working" | "idle";
export type RunWordKey =
    | "planning"
    | "reviewing-plan"
    | "plan-review-failed"
    | "plan-to-approve"
    | "running"
    | "blocked"
    | "stopped"
    | "verifying"
    | "final-failed"
    | "wrapping-up"
    | "landing"
    | "land-held"
    | "landed"
    | "done"
    | "failed"
    | "cancelled";

type Word = { text: string; tone: WordTone };

// what a run's word is read from; a surface passes what it has loaded
export type RunFacts = {
    mode?: string;
    status?: string;
    land?: RunLand;
    dag?: TaskGroup;
    // the run names a dag, so a plan is in even while that dag has not loaded
    planIn?: boolean;
    final?: FinalStage;
    stopped?: StoppedAgent | null;
};

export function runFacts(run: Run, dag?: TaskGroup, digest?: DagStatusDigest): RunFacts {
    return {
        mode: run.mode,
        status: run.status,
        land: run.land,
        dag,
        planIn: !!run.dagoref,
        final: dag?.final ?? digest?.final,
        stopped: runStopped(run),
    };
}

export function runInfoFacts(run: RunInfo): RunFacts {
    return {
        mode: run.mode,
        status: run.status,
        land: run.land,
        dag: run.dag,
        planIn: run.planIn,
        final: run.dag?.final ?? run.digest?.final,
        stopped: run.stopped,
    };
}

export const RUN_WORDS: Record<Exclude<RunWordKey, "stopped">, Word> = {
    planning: { text: "planning", tone: "working" },
    "reviewing-plan": { text: "reviewing plan", tone: "working" },
    "plan-review-failed": { text: "plan review failed", tone: "error" },
    "plan-to-approve": { text: "plan to approve", tone: "warning" },
    running: { text: "running", tone: "working" },
    blocked: { text: "blocked", tone: "warning" },
    verifying: { text: "verifying", tone: "working" },
    "final-failed": { text: "final failed", tone: "error" },
    "wrapping-up": { text: "lead wrapping up", tone: "working" },
    landing: { text: "landing", tone: "working" },
    "land-held": { text: "land held", tone: "warning" },
    landed: { text: "landed", tone: "success" },
    done: { text: "done", tone: "success" },
    failed: { text: "failed", tone: "error" },
    cancelled: { text: "cancelled", tone: "muted" },
};

const FINAL_AT_WORK = new Set(["checking", "final", "verifying"]);
const FINAL_SETTLED = new Set(["passed", "unverified"]);

// the word of a run that has ended, from its own status: completing a run past a failed final stage cancels its dag
// alone, and that run is done
function endKey({ status, land }: RunFacts): RunWordKey {
    if (status !== "done") {
        return status === "failed" ? "failed" : "cancelled";
    }
    if (land?.state === "pending") {
        return "landing";
    }
    if (land?.state === "held" && !land.dismissed) {
        return "land-held";
    }
    return land?.state === "landed" ? "landed" : "done";
}

function liveKey({ mode, status, dag, planIn }: RunFacts, final: FinalStage | undefined): RunWordKey {
    if (dag?.status === "plan-review") {
        return dag.planreview?.state === "failed" ? "plan-review-failed" : "reviewing-plan";
    }
    // a failed stage blocks its dag, and a fix round gives the stage a fresh state
    if (final?.state === "failed") {
        return "final-failed";
    }
    if (dag?.status === "finalizing" || FINAL_AT_WORK.has(final?.state)) {
        return "verifying";
    }
    if (dag?.status === "done" || FINAL_SETTLED.has(final?.state)) {
        return "wrapping-up";
    }
    if (dag?.status === "blocked" || status === "blocked") {
        return "blocked";
    }
    if (status === "awaiting-review") {
        return "plan-to-approve";
    }
    const noPlan = dag == null && !planIn;
    return noPlan && (status === "planning" || mode === "orchestrator") ? "planning" : "running";
}

export function runWord(f: RunFacts): { key: RunWordKey; text: string; tone: WordTone } {
    if (isTerminal(f.status)) {
        const key = endKey(f);
        return { key, ...RUN_WORDS[key] };
    }
    if (f.dag?.status === "cancelled") {
        return { key: "cancelled", ...RUN_WORDS.cancelled };
    }
    if (f.stopped != null) {
        return { key: "stopped", text: f.stopped.word, tone: f.stopped.returning ? "muted" : "warning" };
    }
    const final = f.final ?? f.dag?.final;
    const key = liveKey(f, final);
    const word = RUN_WORDS[key];
    return { key, ...word, text: (key === "verifying" && finalStageHold(final)) || word.text };
}

const OWNER_WORDS: Record<WaitOwner, string> = {
    you: "waits on you",
    lead: "lead has it",
    conductor: "conductor has it",
};

export function ownedWord(text: string, owner: WaitOwner | null): string {
    return owner == null ? text : `${text} · ${OWNER_WORDS[owner]}`;
}

// not finished: no end status yet, or its land still pending or held and not dismissed
export function runUnfinished(run: { status?: string; land?: RunLand }): boolean {
    const { status, land } = run;
    return !isTerminal(status) || land?.state === "pending" || (land?.state === "held" && !land.dismissed);
}

const QUIET_MS = 7 * 24 * 60 * 60 * 1000;

// Hub's rule, which dates a run by when it was created (isStale in briefrunrows.ts): reading another time here would
// make its count and the Cockpit's disagree again
export function runLive(run: Run, now: number, needsYou: boolean): boolean {
    return runUnfinished(run) && (needsYou || now - run.createdts <= QUIET_MS);
}

export const STANDING_WORDS: Record<AgentStanding, { text: string; tone: WordTone }> = {
    asking: { text: "asking", tone: "warning" },
    "your-turn": { text: "your turn", tone: "warning" },
    watching: { text: "watching", tone: "muted" },
    working: { text: "working", tone: "working" },
    idle: { text: "idle", tone: "muted" },
};

// an ended worker reads as its task. A failure comes before the merge: a task can merge and then fail its Verify
export function taskEndWord(task: TaskNode): { text: string; tone: WordTone } {
    if (FAILED_ENDED.has(task.state)) {
        return { text: "failed", tone: "error" };
    }
    if (task.merged) {
        return { text: "merged", tone: "success" };
    }
    return { text: task.state, tone: task.state === "done" ? "success" : "muted" };
}

const CHUNK_TONES: Record<string, WordTone> = { active: "working", blocked: "warning", done: "success" };

// a chunk's stored status is its word
export function chunkWord(status: string): { text: string; tone: WordTone } {
    return { text: status, tone: CHUNK_TONES[status] ?? "muted" };
}

// skipped chunks leave the total, so a plan finished by skipping reads whole
export function chunkCount(e: { done: number; total: number; chunks?: { status: string }[] }): {
    done: number;
    total: number;
} {
    const skipped = (e.chunks ?? []).filter((c) => c.status === "skipped").length;
    return { done: e.done, total: e.total - skipped };
}

// the first letter capitalized, for a word that starts a line
export function sentence(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
}
