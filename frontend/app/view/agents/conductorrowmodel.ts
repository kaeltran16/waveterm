// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A conductor's agent tree row: its compass mark, the word beside its title when it wants you, and the line under
// it, per the initiative's autonomy state. The tree's ParentRow draws them (conductorrow.tsx). Pure: no React.

import { gateWaitText } from "@/app/view/jarvis/autonomymodel";
import type { AgentVM } from "./agentsviewmodel";

type MarkTone = "accent" | "warning" | "muted" | "success";

export type ConductorRowView = {
    // tone names are LEAD_MARK_CLASS keys
    mark: { tone: MarkTone; pulse: boolean };
    word?: { text: string; tone: "warning" };
    // done: the line leads with a check; detail is its tooltip: the active chunk, too long for the row, or the chunk
    // count a wait for room stands in for
    line: { text: string; tone: "muted" | "warning" | "success"; done: boolean; detail?: string };
    // tinted like an asking row
    tint: boolean;
};

const STILL_MUTED = { tone: "muted", pulse: false } as const;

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
    const line: ConductorRowView["line"] = {
        text: `${effort.done}/${effort.total} chunks`,
        tone: "muted",
        done: false,
    };
    return effort.activechunk ? { ...line, detail: effort.activechunk } : line;
}

export function conductorRow(
    effort: EffortSummary,
    session: { state: AgentVM["state"]; acting: boolean },
    runsLive: boolean
): ConductorRowView {
    const state = effort.autonomy?.state;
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
                // the conductor's own question wins over the check-in word
                ...(session.state === "asking" ? {} : { word: { text: "check-in", tone: "warning" as const } }),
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
    // paused, usage, stopped and review hold still with no word: none wants you from the tree (paused has its card
    // under the transcript, a held review its attention item)
    if (state === "paused" || state === "usage" || state === "stopped" || state === "review") {
        return { mark: STILL_MUTED, line: chunksLine(effort), tint: false };
    }
    // a conductor at rest with a start refused waits for room; at work, its row reads as ever
    const gate = session.state === "working" || session.state === "asking" ? null : gateWaitText(effort.autonomy);
    const chunks = chunksLine(effort);
    const line: ConductorRowView["line"] =
        gate != null ? { text: gate, tone: "muted", done: false, detail: chunks.text } : chunks;
    return { mark: sessionMark(session, runsLive), line, tint: false };
}
