// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What a transcript's host knows about the agent it shows, handed to NarrationTimeline so wsh cards can link through
// the router and Arc's messages can tell a run's brief from a plain prompt.

import { atom, useAtomValue } from "jotai";
import { useMemo } from "react";
import type { AgentsViewModel } from "./agents";
import type { AgentActionEntry, AgentVM } from "./agentsviewmodel";
import { runAtom } from "./channelsstore";
import { conductorsAtom } from "./conductorstore";
import { earlierAtomFor, type EarlierTurns } from "./livetranscriptatoms";
import { roleRunId, type RunRole } from "./runlineage";
import { QUICK_MODE } from "./workspaceruntabmodel";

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
    // the quick run this agent works for, whose brief its first prompt is: the lineage gives a quick run's agent no role
    quickRunId?: string;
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
    // the agent's run, when it is a quick one
    quickRunId?: string;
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
        quickRunId: input.quickRunId,
    };
}

const NO_RUN = atom<Run | null>(null);

/** A host's context for an agent: its role and channel from the run lineage, and its run when that is a quick one.
 *  Memoised on values, since the lineage and the AgentVM are rebuilt on every agent:status and a new ctx would re-render
 *  the memoised timeline. */
export function useTranscriptContext(model: AgentsViewModel, agent: AgentVM): TranscriptContext {
    const lineage = useAtomValue(model.lineageAtom);
    const run = useAtomValue(agent.runId ? runAtom(agent.runId) : NO_RUN);
    const quickRunId = run?.mode === QUICK_MODE ? agent.runId : undefined;
    const role = lineage.roles[agent.id];
    const channelId = role ? lineage.runs[roleRunId(role)]?.channelId : undefined;
    const roleKey = role ? JSON.stringify(role) : "";
    // the binding is by the agent's tab, which is its id
    const conductor = useAtomValue(conductorsAtom)[agent.id];
    const earlier = useAtomValue(earlierAtomFor(agent.id));
    // only the fields transcriptContextFor copies are deps
    return useMemo(
        () => transcriptContextFor({ model, agent, role, channelId, conductor, earlier, quickRunId }),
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
            quickRunId,
        ]
    );
}
