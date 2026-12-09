// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: what every kickoff view reads. The four lines come from the conductor's brainstorm.json kickoff record, the
// chunks and removed-chunk notes from the effort.

import {
    kickoffReady,
    kickoffRows,
    LANDING_LINE,
    partView,
    plural,
    type BrainstormFile,
    type KickoffLanding,
} from "./brainstormmodel";

export type KickoffLineKey = "done" | "notdoing" | "failedif" | "landing";
export type KickoffLine = {
    key: KickoffLineKey;
    label: string;
    text: string;
    // guess: the conductor wrote the line and you have not confirmed it; changed: it rewrote one that was yours
    state: "settled" | "guess" | "changed" | "asked" | "open";
    note: string | null;
};
export type KickoffView = {
    phase: "asking" | "writing" | "ready";
    lines: KickoffLine[];
    settled: number;
    asked: KickoffLineKey | null;
    openLine: string;
};

// kickoffRows' order, which is also the order the conductor asks them in
const LINE_KEYS: readonly KickoffLineKey[] = ["done", "notdoing", "failedif", "landing"];
const ASKED_NEXT = "Asked next";
const ASKED_LAST = "Asked last";
const NOT_ASKED = "Not asked yet";
// EffortAutonomy.state while the conductor drafts the kickoff with you
export const AUTONOMY_KICKOFF = "kickoff";
const REMOVED_PREFIX = "chunk removed: ";
// effortops' noteSuffix: the batch note a chunk op folds into its trail note
const NOTE_SUFFIX = " · ";

function isLineKey(s: string): s is KickoffLineKey {
    return (LINE_KEYS as readonly string[]).includes(s);
}

function openNote(key: KickoffLineKey, askedNext: boolean): string {
    return askedNext ? ASKED_NEXT : key === "landing" ? ASKED_LAST : NOT_ASKED;
}

function joinLabels(labels: string[]): string {
    return labels.length < 2 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

function openLineOf(open: string[], unconfirmed: string[]): string {
    if (open.length === 0) {
        return unconfirmed.length > 0 ? `Confirm ${joinLabels(unconfirmed)}` : "";
    }
    if (open.length === LINE_KEYS.length) {
        return "All four lines are still open";
    }
    return `${joinLabels(open)} ${open.length === 1 ? "is" : "are"} still open`;
}

export function kickoffView(f: BrainstormFile): KickoffView | null {
    const k = f.kickoff;
    if (k == null) {
        return null;
    }
    const rows = kickoffRows(k);
    const filled = LINE_KEYS.map((key) => (key === "landing" ? k.landing != null : k[key].trim() !== ""));
    const phase = kickoffReady(f) ? "ready" : f.question != null && f.working == null ? "asking" : "writing";
    const firstOpen = LINE_KEYS.find((_, i) => !filled[i]) ?? null;
    const part = f.question?.part ?? "";
    const asked = phase !== "asking" ? null : isLineKey(part) ? part : firstOpen;
    const lines = LINE_KEYS.map((key, i): KickoffLine => {
        const state = key === asked ? "asked" : filled[i] ? filledState(f, key) : "open";
        return {
            key,
            label: rows[i].label,
            text: filled[i] ? rows[i].text : "",
            state,
            note: state === "open" ? openNote(key, asked == null && key === firstOpen) : null,
        };
    });
    return {
        phase,
        lines,
        settled: lines.filter((l) => l.state === "settled").length,
        asked,
        openLine: openLineOf(
            lines.filter((l) => l.state === "asked" || l.state === "open").map((l) => l.label),
            lines.filter((l) => l.state === "guess" || l.state === "changed").map((l) => l.label)
        ),
    };
}

// a written line is settled once its part is yours; a part the conductor guessed or rewrote waits on you, as in any
// brainstorm (approveBlocker holds Hand off until it is confirmed)
function filledState(f: BrainstormFile, key: KickoffLineKey): KickoffLine["state"] {
    const part = f.parts.find((p) => p.id === key);
    const view = part != null ? partView(f, part) : null;
    return view === "guess" || view === "changed" ? view : "settled";
}

// the working field is a sentence ("Sizing the chunks."); the row and the conductor's line read it without the stop
function workingPhrase(working: string): string {
    return working.trim().replace(/\.$/, "");
}

function settledOf(v: KickoffView): string {
    return `${v.settled} of ${v.lines.length} settled`;
}

export function kickoffCardStatus(v: KickoffView, working: string | null, chunks: number): string {
    if (v.phase === "ready") {
        const lead = v.openLine !== "" ? v.openLine : `All ${v.lines.length} settled`;
        return `${lead} · ${plural(chunks, "chunk", "chunks")}`;
    }
    const lead =
        v.phase === "asking"
            ? v.lines.find((l) => l.key === v.asked)?.label
            : working != null
              ? workingPhrase(working)
              : undefined;
    return lead != null ? `${lead} · ${settledOf(v)}` : settledOf(v);
}

export function workingLine(working: string): string {
    const phrase = workingPhrase(working);
    return `The conductor is ${phrase.charAt(0).toLowerCase()}${phrase.slice(1)}`;
}

function doneCount(effort: Effort): number {
    return effort.chunks.filter((c) => c.status === "done").length;
}

export function whatsLeft(effort: Effort): { done: number; total: number } | null {
    const done = doneCount(effort);
    return done > 0 ? { done, total: effort.chunks.length } : null;
}

export function kickoffChunkHead(effort: Effort): string {
    const left = whatsLeft(effort);
    if (left == null) {
        return `${plural(effort.chunks.length, "chunk", "chunks")} drafted · none started`;
    }
    return `${left.done} of ${plural(left.total, "chunk", "chunks")} done · the conductor takes the rest`;
}

// the chunk is gone from the list, so its removal note since the kickoff began is its only record
export function removedChunks(effort: Effort): string[] {
    const since = effort.autonomy?.startedts ?? 0;
    return (effort.notes ?? [])
        .filter((n) => n.ts >= since && n.text.startsWith(REMOVED_PREFIX))
        .map((n) => n.text.slice(REMOVED_PREFIX.length).split(NOTE_SUFFIX)[0]);
}

// Arc raises the check-in once the chunk count reaches twice the kickoff's
export function checkInAt(chunks: number): number {
    return chunks * 2;
}

export function handedOffLine(chunks: number, landing: KickoffLanding): string {
    return `${plural(chunks, "chunk", "chunks")} · ${LANDING_LINE[landing]}`;
}

export function tabBadge(effort: Effort): string {
    const state = effort.autonomy?.state;
    if (state == null) {
        return effort.status;
    }
    return state === AUTONOMY_KICKOFF ? "kickoff" : "autonomous";
}
