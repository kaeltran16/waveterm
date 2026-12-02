// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The decisions behind a conductor's Cockpit tile: a session bound to an autonomous initiative shows the initiative's
// title and project, a state word for where the initiative stands, the one header control that state allows, and
// the card under its transcript while it is paused or at its check-in. The tile (cockpitthumbnail.tsx) draws them.

import { shortRunId } from "./brainstormrunmodel";
import { isLiveRun, type SessionState } from "./cockpitsessionmodel";
import { fmtClock } from "./runcompletion";

const TAB_PREFIX = "tab:";

// the chip faces a conductor's state word draws with: the session faces, plus paused
export type ConductorFace = SessionState | "paused";

export type ConductorControl = "pause" | "resume";

export type ConductorCard =
    | { kind: "paused"; title: string; detail: string }
    | { kind: "checkin"; title: string; detail: string };

export interface ConductorTileModel {
    title: string;
    project: string | undefined;
    // the chunk the footer names
    chunk: string | undefined;
    // null: the session's own chip shows (the kickoff is an ordinary session with the human)
    chip: { word: string; face: ConductorFace } | null;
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

const neutral = (word: string) => ({ word, face: "watching" as const });

export function conductorTile(effort: EffortSummary, session: SessionState, runs: Run[]): ConductorTileModel {
    const a = effort.autonomy;
    const base: ConductorTileModel = {
        title: effort.title,
        project: effort.project,
        chunk: effort.activechunk,
        chip: null,
        since: null,
        control: null,
        card: null,
    };
    switch (a?.state) {
        case "auto":
            // a conductor's own question to the human still reads as one
            return {
                ...base,
                chip: session === "asks" ? null : { word: "Working", face: "working" },
                control: "pause",
            };
        case "usage":
            return { ...base, chip: neutral("Usage limit"), control: "pause" };
        case "paused":
            return {
                ...base,
                chip: { word: "Paused", face: "paused" },
                since: a.pausedts ?? null,
                control: "resume",
                card: {
                    kind: "paused",
                    title: `Paused by you at ${fmtClock(a.pausedts ?? 0)}`,
                    detail: pausedDetail(runs),
                },
            };
        case "checkin":
            return {
                ...base,
                chip: { word: "Asks you", face: "asks" },
                since: a.checkints ?? null,
                card: {
                    kind: "checkin",
                    title: `The plan grew from ${a.baseline ?? 0} to ${effort.total} chunks. Keep going?`,
                    detail: `check-in · ${effort.title}`,
                },
            };
        case "stopped":
            return { ...base, chip: neutral("Stopping") };
        case "review":
            return { ...base, chip: neutral("Review") };
        case "done":
            return { ...base, chip: neutral("Done") };
    }
    return base;
}
