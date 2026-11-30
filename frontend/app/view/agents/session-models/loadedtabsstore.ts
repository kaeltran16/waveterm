// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The tabs the cockpit loads (loadedtabsmodel.ts): the backend's boot seed, tabs created after boot, and tabs that
// join because their block reported a status or the app focused them. Every walk of the workspace's tabs for the
// roster goes through loadedTabIdsAtom instead of ws.tabids.

import { atoms } from "@/app/store/global-atoms";
import { globalStore } from "@/app/store/jotaiStore";
import * as WOS from "@/app/store/wos";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { fireAndForget } from "@/util/util";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
import { applyStatusSeed } from "./agentstatusstore";
import { loadedTabIds, type CockpitSeedState } from "./loadedtabsmodel";

// null until the seed lands; the roster's first-load gate waits on it
export const cockpitSeedAtom = atom<CockpitSeedState | null>(null) as PrimitiveAtom<CockpitSeedState | null>;

const joinedTabIdsAtom = atom<ReadonlySet<string>>(new Set<string>()) as PrimitiveAtom<ReadonlySet<string>>;

export const loadedTabIdsAtom: Atom<string[]> = atom((get) =>
    loadedTabIds(get(atoms.workspace)?.tabids ?? [], get(cockpitSeedAtom), get(joinedTabIdsAtom))
);

function joinTab(tabId: string | null | undefined) {
    if (!tabId || globalStore.get(joinedTabIdsAtom).has(tabId)) {
        return;
    }
    globalStore.set(joinedTabIdsAtom, (prev) => new Set(prev).add(tabId));
}

/** Boot: read which of the workspace's tabs to load, fill their statuses, and start loading them. bootTabIds is the
 *  workspace's tab list as boot saw it, read before the seed, so a tab created in between counts as new. A failed
 *  read loads every tab, as before the seed existed, rather than hide a session. */
export async function loadCockpitSeed(workspaceId: string, bootTabIds: string[]): Promise<void> {
    let seededTabIds: string[] = bootTabIds;
    try {
        const seed = await RpcApi.GetCockpitSeedCommand(TabRpcClient, { workspaceid: workspaceId });
        applyStatusSeed(seed?.statuses ?? [], seed?.blockorefs ?? []);
        seededTabIds = seed?.tabids ?? [];
    } catch (err) {
        console.warn(`reading the cockpit seed of workspace ${workspaceId} failed; loading every tab`, err);
    }
    for (const tabId of seededTabIds) {
        WOS.getObjectValue<Tab>(WOS.makeORef("tab", tabId));
    }
    globalStore.set(cockpitSeedAtom, { bootTabIds: new Set(bootTabIds), seededTabIds: new Set(seededTabIds) });
}

// a status from a block no loaded tab holds is a session coming alive: load the block and join its tab
function joinTabOfBlock(blockOref: string) {
    fireAndForget(async () => {
        const block = await WOS.loadAndPinWaveObject<Block>(blockOref);
        const parent = block?.parentoref ?? "";
        if (parent.startsWith("tab:")) {
            joinTab(parent.slice("tab:".length));
        }
    });
}

let subscribed = false;
export function setupLoadedTabsSubscription() {
    if (subscribed) {
        return;
    }
    subscribed = true;
    waveEventSubscribeSingle({
        eventType: "agent:status",
        handler: (event) => {
            const oref = (event.data as AgentStatusData)?.oref;
            if (oref?.startsWith("block:")) {
                joinTabOfBlock(oref);
            }
        },
    });
}

/** Joins whatever tab focusAtom names: many views open a session by setting the model's focus directly. */
export function watchFocusJoins(focusAtom: Atom<string | null | undefined>): () => void {
    joinTab(globalStore.get(focusAtom));
    return globalStore.sub(focusAtom, () => joinTab(globalStore.get(focusAtom)));
}
