// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The live work an initiative waits for, from the loaded runs, the roster and the jobs.

import type { AgentsViewModel } from "@/app/view/agents/agents";
import { runIndexAtom } from "@/app/view/agents/cockpitsessionstore";
import { bareEffortId } from "@/app/view/agents/initiativecards";
import { jobsAtom } from "@/app/view/agents/jobsstore";
import { jsonDeepEqual } from "@/util/util";
import { atom, type Atom } from "jotai";
import { selectAtom } from "jotai/utils";
import { initiativeWaits, type InitiativeWait } from "./initiativewaits";

// a new atom each call, so a component memoizes it. It keeps its value while a roster tick leaves the waits as they are
export function initiativeWaitsAtom(
    model: AgentsViewModel,
    effortOid: string,
    conductor?: string
): Atom<InitiativeWait[]> {
    return selectAtom(
        atom((get) =>
            initiativeWaits({
                effortOid,
                conductor,
                runs: get(runIndexAtom).runs,
                agents: get(model.agentsAtom),
                jobs: get(jobsAtom),
            })
        ),
        (waits) => waits,
        jsonDeepEqual
    );
}

// the waits of each card a conductor drives, by its oref: what Hub's rows read. A new atom each call, as above
export function waitsByCardAtom(
    model: AgentsViewModel,
    cards: { oref: string; autonomy?: EffortAutonomy }[]
): Atom<Map<string, InitiativeWait[]>> {
    const atoms = cards
        .filter((c) => c.autonomy != null)
        .map((c) => [c.oref, initiativeWaitsAtom(model, bareEffortId(c.oref), c.autonomy.conductor)] as const);
    return atom((get) => new Map(atoms.map(([oref, waits]) => [oref, get(waits)])));
}
