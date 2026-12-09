// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: where a chunk's work ref opens. A run opens on its lead's row, else a quick run's agent; an agent on its own
// row. A row nested under a conductor names it, so the tree can unfold what hides the row before the focus lands. A
// ref with no row in the roster goes to the router, which says why when it cannot open.

import { bareEffortId } from "./initiativecards";
import { leadAgentOf, runAgentOf, type Lineage } from "./runlineage";
import { runComplete } from "./runmodel";

const AGENT_KIND = "agent";

export type WorkRow =
    | { kind: "row"; agentId: string; reveal: { conductorId: string; landed: boolean } | null }
    | { kind: "router"; target: { kind: "run"; runId: string } | { kind: "agent"; tabId: string } };

type RosterAgent = { id: string; runId?: string; parentTabId?: string };

// a work ref's oref is "run:<oid>" or "agent:<tabid>"
function refId(ref: ChunkWorkRef): string {
    const i = ref.oref.indexOf(":");
    return i < 0 ? ref.oref : ref.oref.slice(i + 1);
}

// the roster's conductor of the initiative, the first in roster order as the tree nests its runs
function conductorOfEffort(
    effortId: string,
    agents: RosterAgent[],
    conductors: Record<string, EffortSummary>
): string | undefined {
    return agents.find((a) => conductors[a.id] != null && bareEffortId(conductors[a.id].oref) === effortId)?.id;
}

// the conductor an agent nests under through the agents that started it, if one did
function conductorAbove(
    agent: RosterAgent,
    agents: RosterAgent[],
    conductors: Record<string, EffortSummary>
): string | undefined {
    const byId = new Map(agents.map((a) => [a.id, a]));
    const seen = new Set([agent.id]);
    let up = agent.parentTabId != null ? byId.get(agent.parentTabId) : undefined;
    while (up != null && !seen.has(up.id)) {
        if (conductors[up.id] != null) {
            return up.id;
        }
        seen.add(up.id);
        up = up.parentTabId != null ? byId.get(up.parentTabId) : undefined;
    }
    return undefined;
}

function agentRow(agent: RosterAgent, agents: RosterAgent[], conductors: Record<string, EffortSummary>): WorkRow {
    const conductorId = conductorAbove(agent, agents, conductors);
    return { kind: "row", agentId: agent.id, reveal: conductorId != null ? { conductorId, landed: false } : null };
}

type CockpitSessions = { sessions: { agent: { id: string } }[]; idle: { agent: { id: string } }[] };

// where an agent sits on the Cockpit: a tile on the board, the Idle line (which must return it to the board before a
// zoom can show it), or nowhere
export function cockpitTileOf(view: CockpitSessions, agentId: string): "board" | "idle" | null {
    if (view.sessions.some((s) => s.agent.id === agentId)) {
        return "board";
    }
    return view.idle.some((s) => s.agent.id === agentId) ? "idle" : null;
}

export function workRowOf(
    ref: ChunkWorkRef,
    lineage: Lineage,
    agents: RosterAgent[],
    conductors: Record<string, EffortSummary>
): WorkRow {
    const id = refId(ref);
    if (ref.kind === AGENT_KIND) {
        const agent = agents.find((a) => a.id === id);
        return agent != null
            ? agentRow(agent, agents, conductors)
            : { kind: "router", target: { kind: "agent", tabId: id } };
    }
    const lead = leadAgentOf(lineage, agents, id);
    if (lead != null) {
        const run = lineage.runs[id];
        const conductorId = run?.conductorEffort
            ? conductorOfEffort(run.conductorEffort, agents, conductors)
            : undefined;
        return {
            kind: "row",
            agentId: lead.id,
            reveal: conductorId != null ? { conductorId, landed: runComplete(run) } : null,
        };
    }
    const own = runAgentOf(lineage, agents, id);
    return own != null ? agentRow(own, agents, conductors) : { kind: "router", target: { kind: "run", runId: id } };
}
