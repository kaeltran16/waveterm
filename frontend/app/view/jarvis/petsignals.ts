// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Every signal the avatar reads, gathered from the stores' current values. Pure, so the main window's
// avatar and the popup's show payload derive the face from one function: the poller mounts before PetView
// and emits on the attention list it was just handed, so a face read back from anything PetView wrote
// would be the one from before the item.

import { linkLostSince, type WsLink } from "@/app/store/wslink";
import { liveWindowAgents, providerPlanUsage, type AgentVM } from "@/app/view/agents/agentsviewmodel";
import { isAgentPrompt } from "@/app/view/agents/cockpitsessionmodel";
import { mergeRateLimitWindows, topProviderUsage, type SavedSnapshot } from "@/app/view/agents/ratelimitstore";
import { heldLandFrom, type PetSignals } from "./petcondition";

// the kinds the avatar's posture reads, pkg/jarvis/attention.go's and the window's brainstorm. Named here rather than
// inlined so the mapping to its posture vocabulary is one line to check against the server. An agent at a prompt of
// its own, or whose brainstorm waits, is stopped on an answer as one with a question is.
const isEscalation = (i: AttentionItem) => i.kind === "escalation";
const isAgentWaiting = (i: AttentionItem) => i.kind === "ask" || i.kind === "brainstorm" || isAgentPrompt(i);

export type PetSources = {
    agents: AgentVM[];
    savedRateLimits: Record<string, SavedSnapshot>;
    claudeApiKey: boolean;
    // epoch ms
    now: number;
    attention: AttentionItem[];
    link: WsLink;
};

export function petSignalsFrom({
    agents,
    savedRateLimits,
    claudeApiKey,
    now,
    attention,
    link,
}: PetSources): PetSignals {
    const lostAt = linkLostSince(link, now);
    const donuts = mergeRateLimitWindows(
        providerPlanUsage(liveWindowAgents(agents)),
        savedRateLimits,
        now,
        claudeApiKey
    );
    const top = topProviderUsage(donuts);
    const rateLimit =
        top != null
            ? {
                  provider: top.provider,
                  pct: top.pct,
                  resetAt: donuts.find((d) => d.provider === top.provider)?.fivehour.reset,
              }
            : undefined;

    return {
        link: lostAt != null ? { lostAt } : undefined,
        heldLand: heldLandFrom(attention),
        rateLimit,
        attention: {
            escalations: attention.filter(isEscalation).length,
            blockedWorkers: attention.filter(isAgentWaiting).length,
        },
    };
}
