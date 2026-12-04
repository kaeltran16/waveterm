// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Whose terminal a steer of a run reaches: its live lead, when it has one to write to.

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { steerTarget } from "@/app/view/agents/runmodel";

/** Pure: the run's live lead a steer reaches, or undefined when there is none to write to. */
export function runSteerLead(run: Run, agents: AgentVM[]): AgentVM | undefined {
    const lead = steerTarget(run, agents);
    // a worker with no blockId has no terminal to write to, so steerWorker would no-op: a steer that silently does
    // nothing is worse than none.
    return lead?.blockId ? lead : undefined;
}
