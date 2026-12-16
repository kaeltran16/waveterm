// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Pure model for the palette's Needs you scope: the needs-you list grouped by what each item asks of the user, with
// an ask resolved to its roster agent so its options can be answered inline.

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { isAgentPrompt, itemAgentId } from "@/app/view/agents/cockpitsessionmodel";
import { parseDocReview } from "@/app/view/agents/docreview";
import { parseAddress, type OpenTarget } from "@/app/view/jarvis/address";

export type NeedsGroup = "asks" | "reviews" | "blocked";

export const NEEDS_GROUP_LABELS: Record<NeedsGroup, string> = { asks: "Asks", reviews: "Reviews", blocked: "Blocked" };

const GROUP_ORDER: NeedsGroup[] = ["asks", "reviews", "blocked"];

// anything not named here lands in Blocked, so nothing the badge counts is missing from the scope
const KIND_GROUP: Record<string, NeedsGroup> = {
    ask: "asks",
    escalation: "asks",
    "agent-permission": "asks",
    "agent-trust": "asks",
    "agent-dialog": "asks",
    brainstorm: "asks",
    "workflow-scan": "reviews",
};

// pkg/jarvis/attention.go keys an ask as "ask:" + its block oref, standalone or in a channel
const ASK_BLOCK_PREFIX = "ask:block:";

export interface NeedsRow {
    item: AttentionItem;
    group: NeedsGroup;
    agent?: AgentVM; // an ask or an agent's own prompt, resolved to its roster agent
    review: boolean; // the agent's ask is a doc review (parseDocReview)
    options: string[]; // inline answer labels; [] = no inline answer, Enter opens the agent at its question
}

export function askAgent(item: AttentionItem, agents: AgentVM[]): AgentVM | undefined {
    if (item.kind !== "ask" || !item.key.startsWith(ASK_BLOCK_PREFIX)) {
        return undefined;
    }
    const blockId = item.key.slice(ASK_BLOCK_PREFIX.length);
    return agents.find((a) => a.blockId === blockId);
}

// a multi-question or multi-select ask can't be answered by one digit; it opens the agent instead
function inlineOptions(agent: AgentVM | undefined): string[] {
    const qs = agent?.ask?.questions ?? [];
    if (qs.length !== 1 || qs[0].multiSelect) {
        return [];
    }
    return (qs[0].options ?? []).map((o) => o.label);
}

export function needsRows(items: AttentionItem[], agents: AgentVM[]): NeedsRow[] {
    return items.map((item) => {
        // a prompt is answered in the terminal, so none of its row's options are read off the agent
        if (isAgentPrompt(item)) {
            const id = itemAgentId(item, agents);
            const agent = agents.find((a) => a.id === id);
            return { item, group: KIND_GROUP[item.kind], agent, review: false, options: [] };
        }
        const agent = askAgent(item, agents);
        const review = agent != null && parseDocReview(agent.ask) != null;
        const group = review ? "reviews" : (KIND_GROUP[item.kind] ?? "blocked");
        return { item, group, agent, review, options: review ? [] : inlineOptions(agent) };
    });
}

export function needsGroups(rows: NeedsRow[]): { group: NeedsGroup; rows: NeedsRow[] }[] {
    return GROUP_ORDER.map((group) => ({ group, rows: rows.filter((r) => r.group === group) })).filter(
        (g) => g.rows.length > 0
    );
}

export type NeedsTarget =
    | { kind: "agent"; agentId: string } // at its question or prompt
    | { kind: "review"; agentId: string } // the agent, with its doc review open
    | { kind: "dag"; channelId: string; runId: string; dagId: string; taskId?: string }
    | { kind: "run"; channelId: string; runId: string }
    | { kind: "channel"; channelId: string }
    | { kind: "open"; target: OpenTarget }; // through the router, by the item's oref or its initiative

// where an item's own oref opens: its agent's tab, a scan's picks (never its run, which is its agent's), a brainstorm
export function orefTarget(item: AttentionItem): OpenTarget | null {
    const parsed = item.oref ? parseAddress(item.oref) : null;
    return parsed == null || parsed.kind === "unsupported" ? null : parsed;
}

// an item that names only its initiative opens it, at the chunk when it names one
export function initiativeTarget({ effortoid, chunklabel }: AttentionItem): OpenTarget | null {
    return effortoid ? { kind: "effort", effortId: effortoid, ...(chunklabel ? { chunk: chunklabel } : {}) } : null;
}

// Where Enter on a Needs you row lands. A dag item's key names its dag ("dag-blocked:<dag>",
// pkg/jarvis/attention.go); an ask whose agent left the roster falls back to its
// channel, or to nothing, rather than guessing at an agent. null: the item names nowhere to go.
export function needsTarget(row: NeedsRow): NeedsTarget | null {
    if (row.agent != null) {
        return { kind: row.review ? "review" : "agent", agentId: row.agent.id };
    }
    const { kind, key, channelid, runid, taskid } = row.item;
    const own = orefTarget(row.item) ?? (channelid ? null : initiativeTarget(row.item));
    if (own != null) {
        return { kind: "open", target: own };
    }
    if (!channelid) {
        return null;
    }
    if (!runid) {
        return { kind: "channel", channelId: channelid };
    }
    const dagId = kind.startsWith("dag-") ? key.split(":")[1] : "";
    if (dagId) {
        return { kind: "dag", channelId: channelid, runId: runid, dagId, ...(taskid ? { taskId: taskid } : {}) };
    }
    return { kind: "run", channelId: channelid, runId: runid };
}

export function inlineSelections(row: NeedsRow, optionIndex: number): Record<number, Set<number>> | null {
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= row.options.length) {
        return null;
    }
    return { 0: new Set([optionIndex]) };
}
