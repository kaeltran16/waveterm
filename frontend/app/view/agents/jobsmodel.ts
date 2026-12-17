// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure view-model logic for the jobs an agent starts with `wsh job start` (pkg/jobs): which rows show, where each
// sits in the Agent tree, its progress and ETA, and the worker parked on one. No React, no Wave runtime imports.

import type { AgentVM } from "./agentsviewmodel";
import { bareEffortId } from "./initiativecards";
import type { WshCall } from "./wshcall";

const UNREAD = new Set(["held", "notified"]);

/** Pure: an ended job's line waits unread on its row: held for an agent Arc could not reach, or notified. */
export function jobUnread(job: Job): boolean {
    return !!job.end && UNREAD.has(job.linestate ?? "");
}

/** Pure: the job ran to its own end and exited 0, which the record omits; a kill and a restart's cutoff leave the code
 *  unset too, so how it ended is read first. */
export function jobSucceeded(job: Job): boolean {
    return job.end === "exited" && !job.exitcode;
}

/** Pure: a job has a row while it runs, or while its line is unread (JobListCommand's rule). */
export function jobShows(job: Job): boolean {
    return !job.end || jobUnread(job);
}

// jobWaitSlice in cmd/wsh/cmd/wshcmd-job.go: an attached job's first wait starts with the job and lasts this long
export const JOB_WAIT_SLICE_MS = 270_000;

// a running job its worker waits on, whose first wait shows in the worker's own call
const attachedRunning = (job: Job) => !job.end && !!job.owned && !!job.attached;

/** Pure: a job has a row now: as jobShows has it, except a worker's attached job, which gets one once its first wait
 *  is over (the server cannot see that wait end, so it is read from the elapsed time). */
export function jobHasRow(job: Job, now: number): boolean {
    if (attachedRunning(job)) {
        return now - job.startedts >= JOB_WAIT_SLICE_MS;
    }
    return jobShows(job);
}

/** Pure: the next time a job without a row gains one, if any will. */
export function nextRowAt(jobs: readonly Job[], now: number): number | undefined {
    let next: number | undefined;
    for (const job of jobs) {
        const at = job.startedts + JOB_WAIT_SLICE_MS;
        if (attachedRunning(job) && at > now && (next == null || at < next)) {
            next = at;
        }
    }
    return next;
}

/** Pure: a job:update upserted into the store's map. An older version (an event the list read overtook) is ignored,
 *  and a job that no longer shows leaves. */
export function mergeJob(map: Readonly<Record<string, Job>>, job: Job): Record<string, Job> {
    const cur = map[job.oid];
    if (cur != null && cur.version > job.version) {
        return map as Record<string, Job>;
    }
    if (!jobShows(job)) {
        if (cur == null) {
            return map as Record<string, Job>;
        }
        const { [job.oid]: _, ...rest } = map;
        return rest;
    }
    return { ...map, [job.oid]: job };
}

export type JobPlace = { kind: "agent"; tabId: string } | { kind: "top" } | { kind: "chunk" };

/** Pure: where a job's row sits, the rule the backend routes its line by. Under the starting tab while it is open;
 *  else a plain job under its parent while that is open, else at the top level; a running chunk job under its
 *  initiative's conductor while that is open, else only on its chunk. An unread chunk job's line went down the plain
 *  chain, so its row follows that chain to where the line waits. `conductorTabs` is bare initiative oid -> tab. */
export function jobPlacement(
    job: Job,
    open: ReadonlySet<string>,
    conductorTabs: Readonly<Record<string, string>>
): JobPlace {
    if (open.has(job.tabid)) {
        return { kind: "agent", tabId: job.tabid };
    }
    if (job.effortoid && !jobUnread(job)) {
        const conductor = conductorTabs[bareEffortId(job.effortoid)];
        return conductor != null && open.has(conductor) ? { kind: "agent", tabId: conductor } : { kind: "chunk" };
    }
    if (job.parenttabid && open.has(job.parenttabid)) {
        return { kind: "agent", tabId: job.parenttabid };
    }
    return { kind: "top" };
}

/** Pure: how long the job has run, or ran. */
export function jobElapsedMs(job: Job, now: number): number {
    return Math.max(0, (job.endedts || now) - job.startedts);
}

/** Pure: the done/total fraction, for a job started with a total. */
export function jobFraction(job: Job): number | undefined {
    return job.total ? Math.min(1, (job.done ?? 0) / job.total) : undefined;
}

/** Pure: the time left at the rate done so far, while the job runs and 0 < done < total. */
export function jobEtaMs(job: Job, now: number): number | undefined {
    const done = job.done ?? 0;
    if (job.end || !job.total || done <= 0 || done >= job.total) {
        return undefined;
    }
    return ((job.total - done) * jobElapsedMs(job, now)) / done;
}

/** Pure: the running plain job a stopped worker is parked on, if any. */
export function parkedOn(agent: AgentVM, jobs: readonly Job[]): Job | undefined {
    if (!agent.stopped) {
        return undefined;
    }
    return jobs.find((j) => j.tabid === agent.id && !j.effortoid && !j.end);
}

/** Pure: the conductor tabs by bare initiative oid, from the conductors by tab. */
export function conductorTabsByEffort(conductors: Readonly<Record<string, EffortSummary>>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [tabId, effort] of Object.entries(conductors)) {
        out[bareEffortId(effort.oref)] = tabId;
    }
    return out;
}

/** Pure: the first line of the job's end line, which names how it ended; the tail follows on the next lines. */
export function jobLineHead(job: Job): string {
    return (job.line ?? "").split("\n", 1)[0];
}

/** Pure: the job a transcript's `wsh job start` row draws: the store's record while it holds the job, else (it ended and
 *  its line was heard, or it was dismissed) one read from the call, left: its command, the words after a --chunk
 *  label, as wsh joins them, and the output path its result named. */
export function transcriptJob(
    call: WshCall,
    started: { oid: string; outputPath: string },
    startedTs: number | undefined,
    jobs: readonly Job[]
): { job: Job; left: boolean } {
    const held = jobs.find((j) => j.oid === started.oid);
    if (held != null) {
        return { job: held, left: false };
    }
    const words = call.flags["chunk"] != null ? call.args.slice(1) : call.args;
    return {
        job: {
            otype: "job",
            oid: started.oid,
            version: 0,
            meta: {},
            command: words.join(" "),
            cwd: "",
            outputpath: started.outputPath,
            tabid: "",
            startedts: startedTs ?? 0,
        },
        left: true,
    };
}
