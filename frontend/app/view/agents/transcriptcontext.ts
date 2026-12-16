// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What a transcript's host knows about the agent it shows, handed to NarrationTimeline so wsh cards can link through
// the router and Arc's messages can tell a run's brief from a plain prompt.

import { useAtomValue } from "jotai";
import { useMemo } from "react";
import type { AgentsViewModel } from "./agents";
import type { AgentActionEntry, AgentVM } from "./agentsviewmodel";
import { conductorsAtom } from "./conductorstore";
import { earlierAtomFor, type EarlierTurns } from "./livetranscriptatoms";
import { roleRunId, type RunRole } from "./runlineage";

export interface TranscriptContext {
    model?: AgentsViewModel;
    agentId?: string;
    role?: RunRole;
    channelId?: string;
    effortId?: string;
    brainstormFile?: string;
    // the Rendered view's last canvas reveal, whose row draws as the Mockup card; only that view sets it, so the
    // cockpit's narrow hosts keep the plain reveal row
    canvasReveal?: AgentActionEntry;
    // the initiative this session conducts (its conductor binding), whose kickoff its first prompt is
    conductorOf?: { effortId: string; title: string };
    // the entries do not reach the transcript's start, so the oldest prompt among them is not the session's first
    startMissing?: boolean;
    // the reader follows the newest (the Rendered view's stick-to-bottom); false holds a turn that ends open until they
    // follow again. Only the Rendered view sets it, so other hosts fold a turn as it ends
    following?: boolean;
}

export function transcriptContextFor(input: {
    model?: AgentsViewModel;
    agent?: AgentVM;
    role?: RunRole;
    channelId?: string;
    conductor?: EffortSummary;
    earlier?: EarlierTurns;
}): TranscriptContext {
    const c = input.conductor;
    return {
        model: input.model,
        agentId: input.agent?.id,
        role: input.role,
        channelId: input.channelId,
        effortId: input.agent?.effortId,
        brainstormFile: input.agent?.brainstormFile,
        conductorOf: c != null ? { effortId: c.oref.replace(/^effort:/, ""), title: c.title } : undefined,
        startMissing: input.earlier === "hidden" || input.earlier === "loading",
    };
}

/** A host's context for an agent: its role and channel from the run lineage. Memoised on values, since the lineage
 *  and the AgentVM are rebuilt on every agent:status and a new ctx would re-render the memoised timeline. */
export function useTranscriptContext(model: AgentsViewModel, agent: AgentVM): TranscriptContext {
    const lineage = useAtomValue(model.lineageAtom);
    const role = lineage.roles[agent.id];
    const channelId = role ? lineage.runs[roleRunId(role)]?.channelId : undefined;
    const roleKey = role ? JSON.stringify(role) : "";
    // the binding is by the agent's tab, which is its id
    const conductor = useAtomValue(conductorsAtom)[agent.id];
    const earlier = useAtomValue(earlierAtomFor(agent.id));
    // only the fields transcriptContextFor copies are deps
    return useMemo(
        () => transcriptContextFor({ model, agent, role, channelId, conductor, earlier }),
        [
            model,
            agent.id,
            agent.effortId,
            agent.brainstormFile,
            roleKey,
            channelId,
            conductor?.oref,
            conductor?.title,
            earlier,
        ]
    );
}
