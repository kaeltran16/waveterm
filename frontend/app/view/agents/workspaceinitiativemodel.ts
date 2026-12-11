// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: the workspace pane's Initiative tab: its chunk list, and the kickoff it holds in the conductor's session. Chunk
// state comes from effortChunkRows and the kickoff's lines from kickoffmodel; nothing here derives either again.

import type { ChunkTone } from "@/app/view/jarvis/effortmodel";
import { effortChunkRows } from "@/app/view/jarvis/effortstore";
import { noteStamp } from "@/app/view/jarvis/initiativework";
import {
    kickoffLine,
    kickoffRows,
    OPTION_KEYS,
    plural,
    type BrainstormFile,
    type KickoffLanding,
} from "./brainstormmodel";
import { bareEffortId } from "./initiativecards";
import { AUTONOMY_KICKOFF, checkInAt, kickoffView, removedChunks, whatsLeft, type KickoffView } from "./kickoffmodel";

// an open chunk shows this many of its newest notes; the rest stay in Hub
export const NOTES_SHOWN = 3;

export type InitiativeNote = { at: string; text: string };

export type InitiativeChunkRow = {
    // 1-based, the plan's order
    n: number;
    label: string;
    status: string;
    tone: ChunkTone;
    // newest first
    notes: InitiativeNote[];
    older: number;
    // a chunk with no notes has nothing to open
    openable: boolean;
};

export function initiativeChunkRows(effort: Effort): InitiativeChunkRow[] {
    return effortChunkRows(effort).map((r, i) => {
        const newest = [...r.trail].reverse();
        return {
            n: i + 1,
            label: r.label,
            status: r.status,
            tone: r.tone,
            notes: newest.slice(0, NOTES_SHOWN).map((n) => ({ at: noteStamp(n.ts), text: n.text })),
            older: Math.max(0, newest.length - NOTES_SHOWN),
            openable: newest.length > 0,
        };
    });
}

// a chunk's running jobs: an ended one's line went to its conductor or down the plain chain, so it leaves the chunk
export function chunkJobs(jobs: readonly Job[], effortOid: string, chunk: string): Job[] {
    const oid = bareEffortId(effortOid);
    return jobs.filter((j) => !j.end && j.chunk === chunk && !!j.effortoid && bareEffortId(j.effortoid) === oid);
}

// the chunk whose notes show: the tab's choice, or the first active chunk while the tab has made none (undefined)
export function openChunk(rows: InitiativeChunkRow[], open: number | null | undefined): number | null {
    const n = open === undefined ? rows.find((r) => r.tone === "active")?.n : open;
    return rows.find((r) => r.n === n)?.openable ? n : null;
}

const LANDINGS: readonly string[] = ["branch", "main"] satisfies KickoffLanding[];

// the tab holds the kickoff only in the conductor's own session, and only while the initiative is in it
export function showsKickoff(file: BrainstormFile | null, effort: Effort): boolean {
    return file?.kickoff?.effort === effort.oid && effort.autonomy?.state === AUTONOMY_KICKOFF;
}

// the gone notice shows only while the effort is absent: after a failed load, or once the sync drops an entry the tab
// drew (a deletion); a failed load the cache later fills draws the tab
export function initiativeGone(effort: Effort | undefined, failed: boolean, shown: boolean): boolean {
    return effort == null && (failed || shown);
}

// how many of the asked question's answers a digit picks while the tab holds the kickoff
export function kickoffPickable(file: BrainstormFile | null, effort: Effort): number {
    // digits claim only a question the tab draws: none while the conductor writes
    if (file == null || !showsKickoff(file, effort) || kickoffView(file)?.phase !== "asking") {
        return 0;
    }
    return Math.min(file.question?.options?.length ?? 0, OPTION_KEYS.length);
}

// warn: a question waits on you, which is when the reason Hand off is shut matters
export type KickoffFooter = { line: string; warn: boolean; ready: boolean };

export function kickoffFooter(v: KickoffView, project: string, landing: KickoffLanding | null): KickoffFooter {
    if (v.phase === "ready") {
        return { line: kickoffLine(project, landing), warn: false, ready: true };
    }
    return { line: v.openLine, warn: v.phase === "asking", ready: false };
}

// the chunks removed since the kickoff began that the plan no longer holds: the note trail is their only record
export function goneChunks(effort: Effort): string[] {
    const live = new Set(effort.chunks.map((c) => c.label));
    return [...new Set(removedChunks(effort))].filter((label) => !live.has(label));
}

// beside the chunk head: the check-in once the kickoff is ready, else the project; a kickoff for what is left has its
// count in the head instead
export function chunkAside(phase: KickoffView["phase"], effort: Effort): string | null {
    if (phase === "ready") {
        return `check-in at ${checkInAt(effort.chunks.length)}`;
    }
    return whatsLeft(effort) == null && effort.project ? effort.project : null;
}

export function whatsLeftLine(effort: Effort): string | null {
    const left = whatsLeft(effort);
    if (left == null) {
        return null;
    }
    const verb = left.done === 1 ? "is" : "are";
    return `A kickoff for what is left: ${left.done} of ${plural(left.total, "chunk", "chunks")} ${verb} already done.`;
}

export type HeldTo = { lead: string; lines: { label: string; text: string }[]; kickoff: string | null };

// what the conductor was handed, from the record the hand off kept; null during the kickoff and for an initiative
// handed off before the record kept its lines
export function heldTo(effort: Effort): HeldTo | null {
    const a = effort.autonomy;
    if (a == null || a.state === AUTONOMY_KICKOFF || !a.done) {
        return null;
    }
    const landing = LANDINGS.includes(a.landing ?? "") ? (a.landing as KickoffLanding) : null;
    const rows = kickoffRows({
        effort: effort.oid,
        done: a.done,
        notdoing: a.notdoing ?? "",
        failedif: a.failedif ?? "",
        landing,
    });
    return { lead: a.done, lines: rows, kickoff: a.kickoff || null };
}
