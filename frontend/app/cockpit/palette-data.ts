// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { readChannels, staleChannels } from "@/app/view/agents/channelsstore";
import { rowsWithChannel, type ProjectRow } from "@/app/view/agents/projectsstore";
import { runTitle } from "@/app/view/agents/runlineage";
import { isEngineChild } from "@/app/view/agents/runstopped";
import { atom, type PrimitiveAtom } from "jotai";

export { isEngineChild };

export interface ProjectRun {
    channelId: string;
    run: Run;
}

// a run as its row and its action list name it
export function projectRunTitle(run: Run, dag: TaskGroup | undefined): string {
    return run.title || run.goal ? runTitle(run, dag) : "(untitled run)";
}

// every channel's runs; the palette lists runs outside the active project too
export const allRunsAtom = atom<ProjectRun[]>([]) as PrimitiveAtom<ProjectRun[]>;

// the channels whose last read failed: their runs above are the ones read before it, or none
export const runsFailedAtom = atom<string[]>([]) as PrimitiveAtom<string[]>;

let latestAllRunsLoad = 0;
let runsReadAt = new Map<string, number>();

// the runs of channelIds, newest first across them: a channel with a fresh read takes it, any other keeps its previous
// runs (an unchanged channel, or a failed read: dropping them on one bad request would make live runs vanish from the
// palette). engine children are left out here, so no palette row or run action ever sees them.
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
