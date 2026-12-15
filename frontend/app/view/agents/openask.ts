// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Where an agent's open question is answered from any surface: a plan review or approval in the review dialog, which
// opens over the surface you are on, and every other ask on the agent's own page, where its card is.

import { globalStore } from "@/app/store/jotaiStore";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import { jumpToAgent } from "./channelsprimitives";
import { docReviewAtom, parseDocReview } from "./docreview";

export function openAsk(model: AgentsViewModel, agent: AgentVM): void {
    if (parseDocReview(agent.ask) != null) {
        globalStore.set(docReviewAtom, agent.id);
        return;
    }
    jumpToAgent(model, agent.id);
}
