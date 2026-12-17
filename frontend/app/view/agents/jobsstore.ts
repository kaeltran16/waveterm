// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The jobs agents started (`wsh job start`, `wsh job run`) that have a row: seeded once from JobListCommand and kept
// by the job:update event, whose payload is the whole record, so progress needs no re-read. Subscribed in the
// always-mounted cockpit shell, so a job ending while another surface shows is never missed.

import { pushToast } from "@/app/cockpit/notificationstore";
import { globalStore } from "@/app/store/jotaiStore";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
import { jobHasRow, mergeJob, nextRowAt } from "./jobsmodel";

const jobsByIdAtom = atom<Record<string, Job>>({}) as PrimitiveAtom<Record<string, Job>>;

// bumped when a held job gains its row, so jobsAtom re-derives then rather than on every clock tick
const rowTickAtom = atom(0);

/** The jobs with a row now: the held jobs, less a worker's attached job still in its first wait. */
export const jobsAtom: Atom<Job[]> = atom((get) => {
    get(rowTickAtom);
    const now = Date.now();
    return Object.values(get(jobsByIdAtom)).filter((j) => jobHasRow(j, now));
});

let rowTimer: ReturnType<typeof setTimeout> | undefined;

// a timer fired early finds the job still without its row and sets itself again for the rest
function scheduleNextRow(): void {
    clearTimeout(rowTimer);
    const now = Date.now();
    const at = nextRowAt(Object.values(globalStore.get(jobsByIdAtom)), now);
    rowTimer =
        at == null
            ? undefined
            : setTimeout(() => {
                  globalStore.set(rowTickAtom, (n) => n + 1);
                  scheduleNextRow();
              }, at - now);
}

// the tabs whose jobs the user folded in the tree; open by default, as the shell-task fold is
export const jobsFoldedAtom = atom<ReadonlySet<string>>(new Set<string>()) as PrimitiveAtom<ReadonlySet<string>>;

export function toggleJobsFolded(tabId: string): void {
    globalStore.set(jobsFoldedAtom, (prev) => {
        const next = new Set(prev);
        if (!next.delete(tabId)) {
            next.add(tabId);
        }
        return next;
    });
}

const upsert = (job: Job) => {
    globalStore.set(jobsByIdAtom, mergeJob(globalStore.get(jobsByIdAtom), job));
    scheduleNextRow();
};

async function seedJobs(): Promise<void> {
    try {
        const list = await RpcApi.JobListCommand(TabRpcClient);
        // an event that arrived during the read carries a newer version, which mergeJob keeps
        for (const job of list ?? []) {
            upsert(job);
        }
    } catch (e) {
        console.error("jobs: loading the job rows failed", e);
    }
}

/** Seeds the rows and keeps them from job:update; returns the unsubscribe. */
export function subscribeJobs(): () => void {
    const unsubscribe = waveEventSubscribeSingle({
        eventType: "job:update",
        handler: (event) => {
            if (event.data != null) {
                upsert(event.data);
            }
        },
    });
    void seedJobs();
    return unsubscribe;
}

async function jobAction(what: string, job: Job, call: () => Promise<void>): Promise<void> {
    try {
        await call();
    } catch (e) {
        pushToast({
            title: `Could not ${what} the job`,
            message: `${job.command}: ${e instanceof Error ? e.message : String(e)}`,
            level: "error",
        });
    }
}

/** Kills the job's whole process tree; its row follows the job:update the kill publishes. */
export const killJob = (job: Job) =>
    jobAction("kill", job, () => RpcApi.JobKillCommand(TabRpcClient, { jobid: job.oid }));

/** Marks the job's unread line read, which takes its row away. */
export const dismissJob = (job: Job) =>
    jobAction("dismiss", job, async () => {
        await RpcApi.JobDismissCommand(TabRpcClient, { jobid: job.oid });
        // the event follows, but the row goes on the click
        upsert({ ...job, version: job.version + 1, linestate: "delivered" });
    });
