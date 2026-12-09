// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The one opener for a chunk's work: the initiative overview's lines, its cards and a refused Run tab all land a run
// or an agent through it, on the row workRowOf names.

import { globalStore } from "@/app/store/jotaiStore";
import { openTarget } from "@/app/view/jarvis/openref";
import { fireAndForget } from "@/util/util";
import type { AgentsViewModel } from "./agents";
import { jumpToAgent } from "./channelsprimitives";
import { cockpitViewAtomFor, cockpitZoomAtom, undismissSession } from "./cockpitsessionstore";
import { conductorsAtom } from "./conductorstore";
import { revealUnderConductor } from "./runlineagestore";
import { cockpitTileOf, workRowOf } from "./workrefnavmodel";

export function openWorkRef(model: AgentsViewModel, ref: ChunkWorkRef): void {
    const row = workRowOf(
        ref,
        globalStore.get(model.lineageAtom),
        globalStore.get(model.agentsAtom),
        globalStore.get(conductorsAtom)
    );
    if (row.kind === "router") {
        fireAndForget(() => openTarget(model, row.target));
        return;
    }
    // the Cockpit keeps the user there when the row has a session to zoom onto, as its Idle-line chip does
    const tile =
        globalStore.get(model.surfaceAtom) === "cockpit"
            ? cockpitTileOf(globalStore.get(cockpitViewAtomFor(model)), row.agentId)
            : null;
    if (tile != null) {
        if (tile === "idle") {
            undismissSession(row.agentId);
        }
        globalStore.set(cockpitZoomAtom, row.agentId);
        return;
    }
    if (row.reveal != null) {
        revealUnderConductor(row.reveal.conductorId, row.reveal.landed);
    }
    jumpToAgent(model, row.agentId);
}
