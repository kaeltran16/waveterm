// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// DEV-ONLY runtime roster source. When public/cockpit-fixtures/active.json exists
// (written by scripts/gen-cockpit-fixtures.mjs, Vite's publicDir served at "/"), the cockpit uses it
// instead of the live roster, its efforts, if any, instead of the live effort list, and its runs and dags go into
// the object store. Reload the dev app to pick up a newly-written fixture. The module ships (cockpitRosterAtom is
// imported unconditionally), but the mock state is inert in a production build: import.meta.env.DEV picks
// liveAgentsAtom there, and nothing loads a fixture.

import { globalStore } from "@/app/store/jotaiStore";
import * as WOS from "@/app/store/wos";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
import type { AgentVM } from "./agentsviewmodel";
import { liveAgentsAtom } from "./liveagents";

const FIXTURE_URL = "/cockpit-fixtures/active.json";

// null = no fixture loaded -> fall through to the live roster. A non-null array (INCLUDING []) means
// a fixture is active and fully replaces the live roster, so the "empty" scenario renders the empty state.
// Cast to PrimitiveAtom matches the repo convention (see agents.tsx) so globalStore.set typechecks.
export const devMockAgentsAtom = atom<AgentVM[] | null>(null) as PrimitiveAtom<AgentVM[] | null>;
// a fixture's initiatives, which bind conductors to its agents (conductorstore.ts); null = the live effort list
export const devMockEffortsAtom = atom<EffortSummary[] | null>(null) as PrimitiveAtom<EffortSummary[] | null>;

export function chooseRoster(devMock: AgentVM[] | null, live: AgentVM[]): AgentVM[] {
    return devMock != null ? devMock : live;
}

export const devRosterAtom: Atom<AgentVM[]> = atom((get) => chooseRoster(get(devMockAgentsAtom), get(liveAgentsAtom)));

// The cockpit's base roster, for views with no AgentsViewModel (the DAG modal) as well as the view model itself.
export const cockpitRosterAtom: Atom<AgentVM[]> = import.meta.env.DEV ? devRosterAtom : liveAgentsAtom;

// Fetch the active fixture once at boot. Absent file / parse error / SPA fallback -> leave the atom
// null (live path). Safe to call unconditionally in dev; it no-ops when no fixture is present.
export async function loadDevMockRoster(): Promise<void> {
    try {
        const res = await fetch(FIXTURE_URL, { cache: "no-store" });
        if (!res.ok) {
            return;
        }
        const data = await res.json();
        // a roster array, or { agents, efforts, runs, dags } when the fixture binds initiatives to conductors
        if (Array.isArray(data)) {
            globalStore.set(devMockAgentsAtom, data as AgentVM[]);
        } else if (Array.isArray(data?.agents)) {
            // before the roster, so the tree's lineage reads its agents' runs from their first frame
            for (const obj of [...((data.dags ?? []) as TaskGroup[]), ...((data.runs ?? []) as Run[])]) {
                WOS.updateWaveObject({ updatetype: "update", otype: obj.otype, oid: obj.oid, obj });
            }
            globalStore.set(devMockAgentsAtom, data.agents as AgentVM[]);
            globalStore.set(devMockEffortsAtom, (data.efforts ?? []) as EffortSummary[]);
        }
    } catch {
        // no fixture served (or the dev server returned index.html) -> stay on the live roster
    }
}

// the fixture roster is read once at boot, so a scenario that drives a state change (working -> idle at a
// Stop) patches the loaded roster in place; a no-op when no fixture is active
if (import.meta.env.DEV && typeof window !== "undefined") {
    window.__cockpitRosterFixture = {
        patch: (id, fields) => {
            const cur = globalStore.get(devMockAgentsAtom);
            if (cur != null) {
                globalStore.set(
                    devMockAgentsAtom,
                    cur.map((a) => (a.id === id ? { ...a, ...fields } : a))
                );
            }
        },
    };
}

declare global {
    interface Window {
        __cockpitRosterFixture?: {
            patch: (id: string, fields: Partial<AgentVM>) => void;
        };
    }
}
