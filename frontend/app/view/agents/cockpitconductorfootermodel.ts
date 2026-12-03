// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What a conductor's Cockpit footer says (cockpitconductorfooter.tsx): Now, the chunk in progress with its run's stage;
// Next, the chunk after it with its wake; and the counts beside them. It reads two lines whatever the initiative's size,
// so other chunks in progress become a count.

import { isLiveRun, runLineFace, runStage, runWorkers, type RunLineTone, type RunWait } from "./cockpitsessionmodel";
import { plural } from "./cockpitsurfacemodel";

const RUN_PREFIX = "run:";
const AGENT_KIND = "agent";
const WORKER_AGENT = "worker agent";

// what the footer reads of one of the conductor's runs
export interface FooterRunRead {
    wait: RunWait | null;
    digest?: DagStatusDigest;
    dag?: TaskGroup;
}

export interface ConductorFooterInput {
    effort: EffortSummary;
    runs: Run[];
    reads: Record<string, FooterRunRead>;
    // the agents the conductor started that are at work
    helpers: number;
    now: number;
}

export interface FooterStage {
    text: string;
    tone: RunLineTone;
}

export interface ConductorFooterModel {
    // null: nothing in progress
    now: { label: string; stage: FooterStage | null; more: number } | null;
    next: { label: string; wake: number | null } | null;
    done: number;
    total: number;
    runs: number;
    workers: number;
    // a run of the conductor's waits on you
    yours: boolean;
}

const newest = (refs: ChunkWorkRef[] | undefined): ChunkWorkRef | undefined =>
    [...(refs ?? [])].sort((a, b) => b.ts - a.ts)[0];

// the live run working a chunk: its newest run ref's, while that run is live
function chunkRun(chunk: EffortChunkSummary, runs: Run[]): Run | undefined {
    const ref = newest(chunk.workrefs?.filter((r) => r.oref.startsWith(RUN_PREFIX)));
    const run = ref && runs.find((r) => r.id === ref.oref.slice(RUN_PREFIX.length));
    return run != null && isLiveRun(run) ? run : undefined;
}

function stageOf(chunk: EffortChunkSummary, run: Run | undefined, i: ConductorFooterInput): FooterStage | null {
    if (run != null) {
        const read = i.reads[run.id];
        return runLineFace(run, runStage(run, read?.digest, i.now), read?.wait ?? null);
    }
    return newest(chunk.workrefs)?.kind === AGENT_KIND ? { text: WORKER_AGENT, tone: "live" } : null;
}

const unfinished = (c: EffortChunkSummary) => c.status !== "done" && c.status !== "skipped";

// the first pending chunk with no wake still ahead, else the unfinished chunk that wakes first
function nextChunk(chunks: EffortChunkSummary[], shown: EffortChunkSummary | undefined, now: number) {
    const rest = chunks.filter((c) => c !== shown);
    const ready = rest.find((c) => c.status === "pending" && !((c.wakets ?? 0) > now));
    if (ready != null) {
        return { label: ready.label, wake: null };
    }
    const waking = rest
        .filter((c) => unfinished(c) && c.status !== "active" && (c.wakets ?? 0) > now)
        .sort((a, b) => a.wakets! - b.wakets!)[0];
    return waking != null ? { label: waking.label, wake: waking.wakets! } : null;
}

export function conductorFooter(i: ConductorFooterInput): ConductorFooterModel {
    const chunks = i.effort.chunks ?? [];
    const live = i.runs.filter(isLiveRun);
    const waitsOnYou = (r: Run | undefined) => r != null && i.reads[r.id]?.wait?.owner === "you";
    const active = chunks.filter((c) => c.status === "active").map((c) => ({ c, run: chunkRun(c, i.runs) }));
    // a wait on you must not hide behind the count
    const shown = active.find((a) => waitsOnYou(a.run)) ?? active.find((a) => a.run != null) ?? active[0];
    return {
        now: shown ? { label: shown.c.label, stage: stageOf(shown.c, shown.run, i), more: active.length - 1 } : null,
        next: nextChunk(chunks, shown?.c, i.now),
        done: i.effort.done,
        total: i.effort.total,
        runs: live.length,
        workers: live.reduce((n, r) => n + runWorkers(i.reads[r.id]?.dag), 0) + i.helpers,
        yours: live.some(waitsOnYou),
    };
}

// what follows the ticking done count: "/40 chunks", narrow "/40"
export function chunkTail(total: number, narrow: boolean): string {
    return narrow ? `/${total}` : `/${total} chunks`;
}

// "2 runs · 3 workers", either part dropped at zero; narrow, the workers alone, or the runs when no worker is at work
export function workCount(runs: number, workers: number, narrow: boolean): string {
    const parts = [runs > 0 ? plural(runs, "run") : "", workers > 0 ? plural(workers, "worker") : ""];
    if (narrow) {
        return parts[1] || parts[0];
    }
    return parts.filter(Boolean).join(" · ");
}
