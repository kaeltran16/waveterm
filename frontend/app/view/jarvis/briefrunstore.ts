// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What Hub says of a run, read off the run the app holds: its name, its word (docs/reference/status-words.md) and who
// has its wait.

import { cockpitRunsAtom, runIndexAtom, runWaitAtom } from "@/app/view/agents/cockpitsessionstore";
import { runTitle } from "@/app/view/agents/runlineage";
import { runInfoAtom } from "@/app/view/agents/runlineagestore";
import { runFacts, runInfoFacts, runWord, type WaitOwner } from "@/app/view/agents/statuswords";
import { atom, type Atom, type Getter } from "jotai";
import type { RunRead } from "./briefrows";

// live with its dag; undefined until both have loaded, and for a run Arc cannot find
function readRun(get: Getter, id: string): RunRead | undefined {
    const { run, loaded } = get(runInfoAtom(id));
    return run != null && loaded ? { title: run.title, word: runWord(runInfoFacts(run)) } : undefined;
}

function readsOf(ids: string[], read: (id: string) => RunRead | undefined): Map<string, RunRead> {
    return new Map(
        ids.flatMap((id) => {
            const r = read(id);
            return r != null ? [[id, r] as const] : [];
        })
    );
}

export function runReadsAtom(runIds: string[]): Atom<Map<string, RunRead>> {
    return atom((get) => readsOf(runIds, (id) => readRun(get, id)));
}

// The same for runs that ended, from the runs the shell keeps: History lists a week of them, and each would be a load
// of its own. One the shell does not keep is loaded, once the shell has its list.
export function endedRunReadsAtom(runIds: string[]): Atom<Map<string, RunRead>> {
    return atom((get) => {
        const { byId } = get(runIndexAtom);
        const listed = get(cockpitRunsAtom).loadedAt != null;
        return readsOf(runIds, (id) => {
            const run = byId.get(id);
            if (run?.id === id) {
                return { title: runTitle(run, undefined), word: runWord(runFacts(run)) };
            }
            return listed ? readRun(get, id) : undefined;
        });
    });
}

// who has each run's wait, by run id: the one owner the tree and the run rail name. Yours too, since a wait of yours that
// holds no run (an unverified check) leaves the run out of the needs-you rows, and its word would name no owner
export function runHoldersAtom(runIds: string[]): Atom<Map<string, WaitOwner>> {
    return atom(
        (get) =>
            new Map(
                runIds.flatMap((id) => {
                    const owner = get(runWaitAtom(id))?.owner;
                    return owner != null ? [[id, owner] as const] : [];
                })
            )
    );
}
