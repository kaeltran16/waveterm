// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Cockpit's conductor binding: each autonomous initiative by its conductor's tab id, so a session bound to one
// is a conductor before it starts any run. Read from the effort list while a reader is mounted and re-read on each
// effort:update (one read per burst). In dev a cockpit fixture's efforts (devmock.ts) stand in for the list.

import { globalStore } from "@/app/store/jotaiStore";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { stateRpcTimeoutMs } from "@/app/view/jarvis/briefingstore";
import { EFFORT_SYNC_WINDOW_MS } from "@/app/view/jarvis/effortsync";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
import { throttle } from "throttle-debounce";
import { conductorsByTab } from "./conductortile";
import { devMockEffortsAtom } from "./devmock";

const liveEffortsAtom = atom<EffortSummary[]>([]) as PrimitiveAtom<EffortSummary[]>;

async function loadEfforts(): Promise<void> {
    try {
        const rtn = await RpcApi.EffortListCommand(TabRpcClient, {}, { timeout: stateRpcTimeoutMs });
        globalStore.set(liveEffortsAtom, rtn.efforts ?? []);
    } catch (e) {
        console.error("cockpit: loading the initiatives for conductor tiles failed", e);
    }
}

liveEffortsAtom.onMount = () => {
    void loadEfforts();
    const poke = throttle(EFFORT_SYNC_WINDOW_MS, () => void loadEfforts(), { noLeading: true });
    const unsubscribe = waveEventSubscribeSingle({ eventType: "effort:update", handler: poke });
    return () => {
        unsubscribe();
        poke.cancel();
    };
};

// every initiative the list holds; the fixture's efforts short-circuit the live list, so a fixture never mounts (and
// never loads) it
export const effortsAtom: Atom<EffortSummary[]> = atom(
    (get) => (import.meta.env.DEV ? get(devMockEffortsAtom) : null) ?? get(liveEffortsAtom)
);

export const conductorsAtom: Atom<Record<string, EffortSummary>> = atom((get) => conductorsByTab(get(effortsAtom)));
