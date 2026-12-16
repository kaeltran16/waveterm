// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The decisions behind a conductor's Cockpit tile: a session bound to an autonomous initiative shows the initiative's
// title and project, its state's word where the tile's own would not say it, the one header control that state allows,
// the card under its transcript while it is paused or at its check-in, and a bar part per chunk. The tile
// (cockpitthumbnail.tsx) and its footer draw them.

import { capitalize, gateWaitText } from "@/app/view/jarvis/autonomymodel";
import { shortRunId } from "./brainstormrunmodel";
import { isLiveRun, type SessionState } from "./cockpitsessionmodel";
import { eventTime } from "./sessionstime";
import type { RowDot } from "./workspaceruntabmodel";

const TAB_PREFIX = "tab:";

export type ConductorControl = "pause" | "resume";

export type ConductorCard =
    | { kind: "paused"; title: string; detail: string }
    | { kind: "checkin"; title: string; detail: string };

export interface ConductorTileModel {
    title: string;
    project: string | undefined;
    // null: the word of the state the tile shows
    word: string | null;
    // what the header's age counts from; null: the session's own age
    since: number | null;
    control: ConductorControl | null;
    card: ConductorCard | null;
}

// each initiative with a conductor, by the conductor's tab id
export function conductorsByTab(efforts: EffortSummary[]): Record<string, EffortSummary> {
    const out: Record<string, EffortSummary> = {};
    for (const e of efforts) {
        const c = e.autonomy?.conductor;
        if (c?.startsWith(TAB_PREFIX)) {
            out[c.slice(TAB_PREFIX.length)] = e;
        }
    }
    return out;
}

// what a pause lets finish: the session's live runs
function pausedDetail(runs: Run[]): string {
    const ids = runs.filter(isLiveRun).map((r) => shortRunId(r.id));
    const rest = "nothing new starts until you resume.";
    if (ids.length === 0) {
        return "Nothing new starts until you resume.";
    }
    if (ids.length === 1) {
        return `Run ${ids[0]} finishes; ${rest}`;
    }
    return `Runs ${ids.slice(0, -1).join(", ")} and ${ids[ids.length - 1]} finish; ${rest}`;
}

// a skipped chunk has no part, as it is in neither number of the count beside the bar (chunkCount)
export function chunkParts(effort: EffortSummary): RowDot[] {
    return (effort.chunks ?? [])
        .filter((c) => c.status !== "skipped")
        .map((c) => (c.status === "done" ? "merged" : c.status === "active" ? "working" : "waits"));
}

const AUTONOMY_WORDS: Record<string, string> = {
    usage: "Usage limit",
    stopped: "Stopping",
    review: "Review",
    done: "Done",
};

// the word an autonomy state puts in a header where the session's own would not say it; null for the rest
export function autonomyWord(state: string | undefined): string | null {
    return AUTONOMY_WORDS[state ?? ""] ?? null;
}

// what a conductor's tile says in its state's place: the room a refused start waits for, only while nothing of it works
// and nothing of it waits on you, else its initiative's own word. What asks you always keeps its word
function tileWord(a: EffortAutonomy | undefined, state: SessionState): string | null {
    if (state === "asks") {
        return null;
    }
    const gate = state === "watching" ? gateWaitText(a) : null;
    return gate != null ? capitalize(gate) : autonomyWord(a?.state);
}

// state is the tile's (cockpitView)
export function conductorTile(
    effort: EffortSummary,
    runs: Run[],
    state: SessionState,
    now: number
): ConductorTileModel {
    const a = effort.autonomy;
    const base: ConductorTileModel = {
        title: effort.title,
        project: effort.project,
        word: tileWord(a, state),
        since: null,
        control: null,
        card: null,
    };
    switch (a?.state) {
        case "auto":
        case "usage":
            return { ...base, control: "pause" };
        case "paused":
            return {
                ...base,
                since: a.pausedts ?? null,
                control: "resume",
                card: {
                    kind: "paused",
                    title: a.pausedts ? `Paused by you ${eventTime(a.pausedts, now)}` : "Paused by you",
                    detail: pausedDetail(runs),
                },
            };
        case "checkin":
            return {
                ...base,
                since: a.checkints ?? null,
                card: {
                    kind: "checkin",
                    title: `The plan grew from ${a.baseline ?? 0} to ${effort.total} chunks. Keep going?`,
                    detail: `check-in · ${effort.title}`,
                },
            };
    }
    return base;
}
