// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: which runs and workers are an initiative's, and the live work it waits for. Hub's row and band and the
// conductor's close dialog all read it here, so they cannot name different work.

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { runTitle } from "@/app/view/agents/runlineage";
import { isTerminal } from "@/app/view/agents/runmodel";

export type InitiativeWait = { kind: "run" | "worker" | "job"; id: string; name: string };

const TAB_PREFIX = "tab:";
const HELD_RUN = "blocked";

export const ofInitiative = (run: Run, effortOid: string) =>
    run.conductoreffort === effortOid || run.effortref?.effortoid === effortOid;

// a worker started before Arc stamped workers with their initiative is found by its conductor's tab alone
export function isInitiativeWorker(
    a: Pick<AgentVM, "initiativeId" | "parentTabId">,
    effortOid: string,
    conductor: string | undefined
): boolean {
    if (a.initiativeId != null) {
        return a.initiativeId === effortOid;
    }
    return a.parentTabId != null && conductor === TAB_PREFIX + a.parentTabId;
}

// a held run, or a held land, waits on someone itself, so nothing comes of waiting for it
const runWaited = (r: Run) => (isTerminal(r.status) ? r.land?.state === "pending" : r.status !== HELD_RUN);

// live runs first, then workers, then running chunk jobs, oldest first in each: the roster carries no start time, and
// lists its tabs in the order they opened
export function initiativeWaits(i: {
    effortOid: string;
    conductor?: string;
    runs: Run[];
    agents: AgentVM[];
    jobs: Job[];
}): InitiativeWait[] {
    const runs = i.runs
        .filter((r) => ofInitiative(r, i.effortOid) && runWaited(r))
        .sort((a, b) => a.createdts - b.createdts)
        .map((r) => ({ kind: "run" as const, id: r.id, name: runTitle(r, undefined) }));
    const workers = i.agents
        .filter((a) => !a.stopped && isInitiativeWorker(a, i.effortOid, i.conductor))
        .map((a) => ({ kind: "worker" as const, id: a.id, name: a.name }));
    const jobs = i.jobs
        .filter((j) => !j.end && !!j.chunk && j.effortoid?.replace(/^effort:/, "") === i.effortOid)
        .sort((a, b) => a.startedts - b.startedts)
        .map((j) => ({ kind: "job" as const, id: j.oid, name: j.chunk! }));
    return [...runs, ...workers, ...jobs];
}

// "run “Fix pager”", "worker “Bench: worker” and 2 more"; "" for none
export function waitsText(waits: InitiativeWait[]): string {
    if (waits.length === 0) {
        return "";
    }
    const [first, ...rest] = waits;
    return `${first.kind} “${first.name}”${rest.length > 0 ? ` and ${rest.length} more` : ""}`;
}
