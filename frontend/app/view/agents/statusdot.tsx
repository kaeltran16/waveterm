// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { cn } from "@/util/util";
import { agentRunDone, type AgentState, type AgentVM } from "./agentsviewmodel";
import { CommitTick } from "./committick";
import type { AgentStanding } from "./statuswords";

// Single source of truth for the in-view dot. Colors mirror the sidebar STATUS_COLOR map (Wave @theme tokens). A bare
// report (AgentState) reads as the standing of the same name.
const COLOR: Record<AgentStanding | AgentState, string> = {
    asking: "var(--color-warning)",
    "your-turn": "var(--color-warning)",
    watching: "var(--color-accent)",
    working: "var(--color-working)",
    idle: "var(--color-muted)",
};

// the pulse is reserved for a turn going on and an open ask: your turn, watching and idle are still
const PULSES = new Set<AgentStanding | AgentState>(["asking", "working"]);

export function StatusDot({
    state,
    quiet,
    pulse,
    className,
}: {
    state: AgentStanding | AgentState;
    quiet?: boolean;
    pulse?: boolean;
    className?: string;
}) {
    const hollow = state === "working" && quiet;
    return (
        <span
            data-status-dot={state}
            className={cn(
                "h-2 w-2 shrink-0 rounded-full transition-colors duration-200",
                hollow ? "border border-muted bg-transparent" : "",
                pulse && !hollow && PULSES.has(state) ? "pulse-dot" : "",
                className
            )}
            style={hollow ? undefined : { backgroundColor: COLOR[state] }}
        />
    );
}

// an agent's dot by its standing, or the done tick in its place once its quick run is done
export function AgentStateMark({
    agent,
    standing,
    className,
}: {
    agent: Pick<AgentVM, "state" | "runDone">;
    standing: AgentStanding;
    className?: string;
}) {
    return agentRunDone(agent, standing === "watching") ? (
        <CommitTick runDone />
    ) : (
        <StatusDot state={standing} pulse className={className} />
    );
}
