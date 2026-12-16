// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A conductor's agent tree row: its compass mark, the word beside its title when it wants you, and the line under
// it, per the initiative's autonomy state. The tree's ParentRow draws them (conductorrow.tsx). Pure: no React.

import { gateWaitText } from "@/app/view/jarvis/autonomymodel";
import { chunkCount, type AgentStanding } from "./statuswords";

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

export interface ConductorSession {
    // standingsAtomFor's: a conductor works while its runs or agents do, and asks while it has a check-in open
    standing: AgentStanding;
    // the conductor's own session is in a turn
    acting: boolean;
    // the conductor's own question or prompt is open
    asks: boolean;
}

// kickoff and auto follow the standing, as leadMark does a lead's; the pulse is the conductor's own turn or an ask
function sessionMark({ standing, acting }: ConductorSession, runsLive: boolean): ConductorRowView["mark"] {
    if (standing === "asking" || standing === "your-turn") {
        return { tone: "warning", pulse: standing === "asking" };
    }
    if (acting) {
        return { tone: "accent", pulse: true };
    }
    return standing !== "idle" || runsLive ? { tone: "accent", pulse: false } : STILL_MUTED;
}

function chunksText(effort: EffortSummary): string {
    const { done, total } = chunkCount(effort);
    return `${done}/${total} chunks`;
}

function chunksLine(effort: EffortSummary): ConductorRowView["line"] {
    const line: ConductorRowView["line"] = { text: chunksText(effort), tone: "muted", done: false };
    return effort.activechunk ? { ...line, detail: effort.activechunk } : line;
}

export function conductorRow(effort: EffortSummary, session: ConductorSession, runsLive: boolean): ConductorRowView {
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
                ...(session.asks ? {} : { word: { text: "check-in", tone: "warning" as const } }),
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
                line: { text: `${chunksText(effort)} done`, tone: "success", done: true },
                tint: false,
            };
    }
    // paused, usage, stopped and review hold still with no word: none wants you from the tree (paused has its card
    // under the transcript, a held review its attention item)
    if (state === "paused" || state === "usage" || state === "stopped" || state === "review") {
        return { mark: STILL_MUTED, line: chunksLine(effort), tint: false };
    }
    // a conductor with a start refused waits for room only while nothing of it works; else its row reads as ever
    const busy = session.standing === "working" || session.standing === "asking";
    const gate = busy ? null : gateWaitText(effort.autonomy);
    const chunks = chunksLine(effort);
    const line: ConductorRowView["line"] =
        gate != null ? { text: gate, tone: "muted", done: false, detail: chunks.text } : chunks;
    return { mark: sessionMark(session, runsLive), line, tint: false };
}
