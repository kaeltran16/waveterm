// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A conductor's agent tree row: its compass mark, the autonomy word beside its title, and the line under it, per
// the initiative's autonomy state. The tree's ParentRow draws them (conductorrow.tsx). Pure: no React.

import type { AgentVM } from "./agentsviewmodel";

type MarkTone = "accent" | "warning" | "muted" | "success";

export type ConductorRowView = {
    // tone names are LEAD_MARK_CLASS keys
    mark: { tone: MarkTone; pulse: boolean };
    word?: { text: string; tone: "warning" | "muted" };
    // done: the line leads with a check
    line: { text: string; tone: "muted" | "warning" | "success"; done: boolean };
    // tinted like an asking row
    tint: boolean;
};

const STILL_MUTED = { tone: "muted", pulse: false } as const;

const WORDS: Record<string, string> = {
    paused: "paused",
    usage: "usage limit",
    stopped: "stopping",
    review: "review",
};

// kickoff and auto follow the session, the way leadMark tones a lead
function sessionMark(
    session: { state: AgentVM["state"]; acting: boolean },
    runsLive: boolean
): ConductorRowView["mark"] {
    if (session.state === "asking") {
        return { tone: "warning", pulse: true };
    }
    if (session.acting) {
        return { tone: "accent", pulse: true };
    }
    return runsLive ? { tone: "accent", pulse: false } : STILL_MUTED;
}

function chunksLine(effort: EffortSummary): ConductorRowView["line"] {
    const count = `${effort.done}/${effort.total} chunks`;
    const text = effort.activechunk ? `${count} · ${effort.activechunk}` : count;
    return { text, tone: "muted", done: false };
}

export function conductorRow(
    effort: EffortSummary,
    session: { state: AgentVM["state"]; acting: boolean },
    runsLive: boolean
): ConductorRowView {
    const state = effort.autonomy?.state;
    // the conductor's own question wins over its autonomy word
    const word = (text: string, tone: "warning" | "muted") =>
        session.state === "asking" ? {} : { word: { text, tone } };
    switch (state) {
        case "kickoff":
            return {
                mark: sessionMark(session, runsLive),
                line: { text: "kickoff", tone: "muted", done: false },
                tint: false,
            };
        case "checkin":
            return {
                mark: { tone: "warning", pulse: false },
                ...word("check-in", "warning"),
                line: {
                    text: `plan grew from ${effort.autonomy?.baseline ?? 0} to ${effort.total} chunks`,
                    tone: "warning",
                    done: false,
                },
                tint: true,
            };
        case "done":
            return {
                mark: { tone: "success", pulse: false },
                line: { text: `${effort.done}/${effort.total} chunks done`, tone: "success", done: true },
                tint: false,
            };
    }
    if (state != null && WORDS[state] != null) {
        return { mark: STILL_MUTED, ...word(WORDS[state], "muted"), line: chunksLine(effort), tint: false };
    }
    return { mark: sessionMark(session, runsLive), line: chunksLine(effort), tint: false };
}
