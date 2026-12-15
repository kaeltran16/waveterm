// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What the peek's body shows: one row per waiting item the creature can act on, and the spoken updates that
// are not already one of those rows. Pure, like petcondition.ts — petpeek.tsx is a renderer, not the thing
// that decides.

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { actsForAttention, type PetAct, type PetTarget } from "./petacts";
import { conditionsFor, type PetExpression, type PetSignals } from "./petcondition";
import { askAgent } from "./petjoin";
import type { PetEvent, PetEventSource } from "./petvoice";

export interface PeekRow {
    key: string;
    kind: string;
    source: string;
    // null when the kind's text is a constant the verb already implies — see DETAIL_KINDS.
    detail: string | null;
    waitingsince: number;
    // the row's button, labelled with the item's own verb: an unverified run's in-place ack, a held land's
    // retry or its agent, otherwise the escort. null when nothing is addressable behind the item.
    primary: PetAct | null;
    // the acts beside the button: the escort, so settling a row in place does not cost the way to read it
    // first, and a held land's agent and Dismiss
    links: PetAct[];
}

const WORKER_ORPHAN_KIND = "worker-orphan";
const RUN_STOPPED_KIND = "run-stopped";

// pkg/jarvis/attention.go writes Text per kind, and only these put anything in it that the row's own verb
// does not already say: an escalation's and an ask's question (askText), a blocked dag's reason. A held land's
// reason is what says whether to retry or dismiss; an orphaned worker's is its answer; a stopped run's is who stopped.
const DETAIL_KINDS = new Set([
    "escalation",
    "dag-blocked",
    "ask",
    "run-land-held",
    WORKER_ORPHAN_KIND,
    RUN_STOPPED_KIND,
]);

// kinds whose action is done elsewhere (the Brief's Acknowledge, a stopped run's Relaunch lead or Resume): here the
// button only opens, so it keeps Open
const OPENS_ONLY = new Set([WORKER_ORPHAN_KIND, RUN_STOPPED_KIND]);

// A row names its kind in a word beside its dot, so the kind never rides on colour alone.
const ROW_KIND_LABEL: Record<string, string> = {
    escalation: "Escalation",
    "dag-blocked": "Blocked",
    ask: "Question",
    "run-land-held": "Land held",
    "workflow-scan": "Workflow scan",
    "run-unverified": "Unverified",
    [WORKER_ORPHAN_KIND]: "Orphaned",
    [RUN_STOPPED_KIND]: "Stopped",
};

export function rowKindLabel(kind: string): string {
    return ROW_KIND_LABEL[kind] ?? kind;
}

// The pet counts runs and questions, which is not the Brief's "things waiting on you", so it says what it counts.
export function peekTitle(n: number): string {
    if (n === 0) {
        return "No runs or questions waiting";
    }
    return `${n} ${n === 1 ? "run or question" : "runs or questions"} waiting`;
}

// An ask with no run behind it is still answerable where it was raised: the agent's terminal, found by the
// ask's block oref (the item key is "ask:<block oref>") in the roster.
function answerInAgent(item: AttentionItem, agents: ReadonlyArray<AgentVM>): PetAct | null {
    if (item.kind !== "ask") {
        return null;
    }
    const agent = askAgent(agents, item.key.slice("ask:".length));
    if (agent == null) {
        return null;
    }
    return {
        id: `${item.key}:open`,
        verb: "open",
        label: item.action,
        target: { kind: "oref", ref: `agent:${agent.id}` },
    };
}

export function queueRows(items: AttentionItem[], agents: ReadonlyArray<AgentVM> = []): PeekRow[] {
    return (items ?? []).map((item) => {
        // actsForAttention returns [] with no runid, [ack, escort] for an unverified run, [land, fix, dismiss,
        // escort] for a held land (fix in place of land after a failed final stage), [escort] otherwise
        const [first, ...links] = actsForAttention(item);
        return {
            key: item.key,
            kind: item.kind,
            source: item.source,
            detail: DETAIL_KINDS.has(item.kind) ? item.text : null,
            waitingsince: item.waitingsince,
            // "Review" / "Decide" / "Answer" is the same navigation as "Open", named by what it is for. An
            // act that is not a navigation keeps its own name.
            primary:
                first == null
                    ? answerInAgent(item, agents)
                    : first.verb === "open" && !OPENS_ONLY.has(item.kind)
                      ? { ...first, label: item.action }
                      : first,
            links,
        };
    });
}

// An ask waiting on the user is both an AttentionItem keyed "ask:<block oref>" and a PetEvent carrying that
// oref in `ref`. The queue row is the actionable one, so the utterance yields to it — the pet design's
// crossing rule, applied to the only pair that can currently collide.
export function dedupeUpdates(events: PetEvent[], items: AttentionItem[]): PetEvent[] {
    const queued = new Set((items ?? []).filter((item) => item.kind === "ask").map((item) => item.key));
    return (events ?? []).filter(
        (event) => !(event.kind === "ask" && event.ref != null && queued.has(`ask:${event.ref}`))
    );
}

export type PeekKeyCommand = "next" | "previous" | "open" | "peek" | "composer" | "close";

export function peekKeyCommand(key: string): PeekKeyCommand | null {
    switch (key) {
        case "j":
        case "ArrowDown":
            return "next";
        case "k":
        case "ArrowUp":
            return "previous";
        case "Enter":
            return "open";
        case " ":
            return "peek";
        case "/":
            return "composer";
        case "Escape":
            return "close";
        default:
            return null;
    }
}

export function peekActForCommand(row: PeekRow | undefined, command: PeekKeyCommand): PetAct | null {
    if (row == null) {
        return null;
    }
    return command === "open" ? row.primary : null;
}

// What a click on an update shows in the popup: the first thing it carries. An update with nothing to open has
// nothing to peek either.
export function eventPeekTarget(event: { sources?: PetEventSource[] } | undefined): PetTarget | null {
    const source = event?.sources?.[0];
    return source != null ? { kind: "oref", ref: source.ref } : null;
}

// What Space on a queue row shows: where its escort would land, without landing there.
export function rowPeekTarget(row: PeekRow | undefined): PetTarget | null {
    const escort = [row?.primary, ...(row?.links ?? [])].find((act) => act?.verb === "open");
    return escort?.verb === "open" ? escort.target : null;
}

// The Enter hint names what Enter does to the focused row, which is not always a navigation.
export function enterHintLabel(act: PetAct | null): string {
    if (act?.verb === "ack") {
        return "acknowledge";
    }
    if (act?.verb === "fix-land") {
        return "fix with agent";
    }
    return act?.verb === "land" ? "retry land" : "open";
}

export interface PeekCondition {
    expr: PetExpression;
    // true only where the KIND has no remedy to offer
    readout: boolean;
}

// The rate-limit countdown and a lost link have genuinely nothing to do here (petacts.ts header). Naming
// them rather than inferring it keeps "no remedy" and "no remedy yet" distinguishable. A held land is not
// one: its Retry land and Dismiss act on its own queue row.
const READOUT_KINDS = new Set<PetExpression["kind"]>(["tired", "link-lost"]);

// Every standing condition in rank order, each marked readout or not.
export function peekConditions(signals: PetSignals): PeekCondition[] {
    return conditionsFor(signals).map((expr) => ({
        expr,
        readout: READOUT_KINDS.has(expr.kind),
    }));
}
