// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { readChannels, staleChannels } from "@/app/view/agents/channelsstore";
import { rowsWithChannel, type ProjectRow } from "@/app/view/agents/projectsstore";
import { ensureRunEvents } from "@/app/view/agents/runeventstore";
import { isTerminal } from "@/app/view/agents/runmodel";
import { atom, type PrimitiveAtom } from "jotai";

export interface ProjectRun {
    channelId: string;
    run: Run;
}

// every channel's runs; the palette lists runs outside the active project too
export const allRunsAtom = atom<ProjectRun[]>([]) as PrimitiveAtom<ProjectRun[]>;

// the channels whose last read failed: their runs above are the ones read before it, or none
export const runsFailedAtom = atom<string[]>([]) as PrimitiveAtom<string[]>;

let latestAllRunsLoad = 0;
let runsReadAt = new Map<string, number>();

// a run the engine started for a dag task or stage (worker, reviewer, plan reviewer, verifier). It is part of its
// lead's run, which the palette lists, and its goal is the engine's prompt rather than anything the user wrote.
export function isEngineChild(run: Run): boolean {
    return !!run.taskid || !!run.stagerole;
}

// the runs of channelIds, newest first across them: a channel with a fresh read takes it, any other keeps its previous
// runs (an unchanged channel, or a failed read: dropping them on one bad request would make live runs vanish from the
// palette). engine children are left out here, so no palette row, run action or event load ever sees them.
export function mergeChannelRuns(prev: ProjectRun[], channelIds: string[], fresh: Map<string, Run[]>): ProjectRun[] {
    const out: ProjectRun[] = [];
    for (const channelId of channelIds) {
        const runs = fresh.get(channelId);
        if (runs == null) {
            out.push(...prev.filter((p) => p.channelId === channelId));
            continue;
        }
        for (const run of runs) {
            if (!isEngineChild(run)) {
                out.push({ channelId, run });
            }
        }
    }
    return out.sort((a, b) => b.run.createdts - a.run.createdts);
}

// reads only the channels whose version moved since their runs were read (staleChannels), so an open costs the
// projects that changed rather than one request per project, and a run started since the last read is still listed
export async function loadAllRuns(channels: Channel[]): Promise<void> {
    const stale = staleChannels(channels, runsReadAt);
    if (stale == null) {
        return;
    }
    const loadId = ++latestAllRunsLoad;
    const reads = await readChannels(channels, stale, "runs", async (c) => {
        const rtn = await RpcApi.ListChannelRunsCommand(TabRpcClient, { channelid: c.oid });
        return rtn.runs ?? [];
    });
    if (loadId !== latestAllRunsLoad) {
        return;
    }
    const runs = mergeChannelRuns(
        globalStore.get(allRunsAtom),
        channels.map((c) => c.oid),
        reads.fresh
    );
    globalStore.set(allRunsAtom, runs);
    globalStore.set(runsFailedAtom, reads.failed);
    runsReadAt = reads.readAt;
    // Relaunch reads a run's events to see its lead is down, and only the grid loads them for its own runs
    for (const p of runs) {
        if (!isTerminal(p.run.status)) {
            ensureRunEvents(p.run.id, p.channelId);
        }
    }
}

// the channel launch rows start in: the active one, else the most recently used project's, else the only project's
export function palettePickChannel(
    active: Channel | null,
    rows: ProjectRow[],
    lastPicked: string | null
): Channel | null {
    if (active != null) {
        return active;
    }
    const ready = rowsWithChannel(rows);
    const picked = ready.find((r) => r.name === lastPicked);
    if (picked != null) {
        return picked.channel;
    }
    return ready.length === 1 ? ready[0].channel : null;
}
