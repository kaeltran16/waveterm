// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: what an initiative's overview draws in every Initiative tab: the header, the cards for what waits on you, and
// the chunks in three groups with the runs and agents working each. It reads the initiative, not the pane it is in, so
// every agent's tab draws the same view. Run lines take the Cockpit's words (runLineFace), so one run reads one way.

import { chunkTone, type ChunkTone } from "@/app/view/jarvis/effortmodel";
import { isInitiativeWorker } from "@/app/view/jarvis/initiativewaits";
import type { AgentVM } from "./agentsviewmodel";
import { isLiveRun, runLineFace, runWorkers, type RunRead, type RunWait } from "./cockpitsessionmodel";
import { plural } from "./cockpitsurfacemodel";
import { autonomyWord } from "./conductortile";
import { fmtElapsed } from "./dagcards";
import { tabBadge } from "./kickoffmodel";
import { STRIP_MAX } from "./runstrip";
import { eventTime } from "./sessionstime";
import { runLive, sentence, STANDING_WORDS, type AgentStanding } from "./statuswords";
import { initiativeChunkRows, type InitiativeNote } from "./workspaceinitiativemodel";

const RUN_PREFIX = "run:";
const AGENT_PREFIX = "agent:";
const CHUNK_DONE = "chunk-done";
// the note setChunkStatus writes when it blocks a chunk (pkg/jarvis/effortops.go), as jarvisstate's blockedOf reads it
const BLOCKED_NOTE = "marked blocked";
const DONE_STATE = "done";
// a long plan's Next shows this many rows until expanded
const NEXT_SHOWN = 5;

export type OverviewRunRead = RunRead & { run: Run };
export type OverviewInput = {
    effort: Effort;
    runs: Record<string, OverviewRunRead>;
    agents: AgentVM[];
    // by agent id (standingsAtomFor)
    standings: Record<string, AgentStanding>;
    now: number;
};
export type OverviewMarker = "dot" | "amber" | "ring" | "check" | "dash";
export type WorkLine = { ref: ChunkWorkRef; kind: "run" | "agent"; text: string; since: number | null; asks: boolean };
export type OverviewRow = {
    // 1-based, the plan's order
    n: number;
    label: string;
    marker: OverviewMarker;
    aside: string;
    // newest first
    work: WorkLine[];
    // a done chunk's newest run ref
    landed: ChunkWorkRef | null;
    notes: InitiativeNote[];
    older: number;
    openable: boolean;
};
export type OverviewGroupName = "In progress" | "Next" | "Done";
export type OverviewGroup = {
    name: OverviewGroupName;
    count: number;
    // every row; the first `shown` draw until the group is expanded, and `more` counts the rest
    rows: OverviewRow[];
    shown: number;
    more: number;
    // drawn as one line with its count until opened
    folded: boolean;
};
export type WaitCard =
    | { kind: "ask"; n: number | null; chunk: string | null; text: string; since: number; ref: ChunkWorkRef }
    | { kind: "paused"; since: number | null }
    // since: when its chunk was marked blocked, null when no note records it
    | { kind: "parked"; n: number; chunk: string; text: string; since: number | null }
    | { kind: "agent-ask"; agentId: string; n: number | null; chunk: string | null; text: string; since: number | null }
    | { kind: "checkin"; from: number; to: number }
    | { kind: "review"; summary: string; report: string | null; mergePrimary: boolean };
export type OverviewBar =
    | { kind: "segments"; segments: ChunkTone[] }
    | { kind: "plain"; donePct: number; activePct: number };
export type InitiativeOverview = {
    title: string;
    badge: string;
    progress: string;
    live: string;
    // the autonomy state's word, where the badge does not say it
    word: string | null;
    branch: string | null;
    bar: OverviewBar;
    cards: WaitCard[];
    report: { summary: string; path: string | null } | null;
    groups: OverviewGroup[];
};

const GROUP_OF: Record<ChunkTone, OverviewGroupName> = {
    active: "In progress",
    blocked: "In progress",
    pending: "Next",
    deferred: "Next",
    done: "Done",
    skipped: "Done",
};
const GROUP_ORDER: OverviewGroupName[] = ["In progress", "Next", "Done"];
const MARKER: Record<ChunkTone, OverviewMarker> = {
    active: "dot",
    blocked: "amber",
    pending: "ring",
    deferred: "ring",
    done: "check",
    skipped: "dash",
};

const newestFirst = (a: ChunkWorkRef, b: ChunkWorkRef) => b.ts - a.ts;
export const runIdOf = (ref: ChunkWorkRef) =>
    ref.oref.startsWith(RUN_PREFIX) ? ref.oref.slice(RUN_PREFIX.length) : null;
export const agentIdOf = (ref: ChunkWorkRef) =>
    ref.oref.startsWith(AGENT_PREFIX) ? ref.oref.slice(AGENT_PREFIX.length) : null;
const yours = (wait: RunWait | null) => wait?.owner === "you";

function runLine(ref: ChunkWorkRef, r: OverviewRunRead, now: number): WorkLine {
    const face = runLineFace(r.run, r, now);
    const workers = runWorkers(r.dag);
    const asks = yours(r.wait);
    return {
        ref,
        kind: "run",
        text: workers > 0 ? `${face.text} · ${plural(workers, "worker")}` : face.text,
        since: asks ? r.wait!.since : r.run.createdts,
        asks,
    };
}

// how long the agent has been in its state, when the roster says
function agentSince(a: AgentVM, now: number): number | null {
    switch (a.state) {
        case "asking":
            return a.blockedMs != null ? now - a.blockedMs : null;
        case "working":
            return a.activeMs != null ? now - a.activeMs : null;
    }
    return a.idleSince ?? null;
}

function agentLine(ref: ChunkWorkRef, a: AgentVM, { standings, now }: OverviewInput): WorkLine {
    const text = sentence(STANDING_WORDS[standings[a.id] ?? a.state].text);
    return { ref, kind: "agent", text, since: agentSince(a, now), asks: a.state === "asking" };
}

// the live runs and roster agents a chunk's refs name, newest first
function workLines(c: EffortChunk, i: OverviewInput): WorkLine[] {
    const lines: WorkLine[] = [];
    for (const ref of [...(c.workrefs ?? [])].sort(newestFirst)) {
        const r = i.runs[runIdOf(ref) ?? ""];
        const a = i.agents.find((x) => x.id === agentIdOf(ref));
        if (r != null && isLiveRun(r.run)) {
            lines.push(runLine(ref, r, i.now));
        } else if (a != null) {
            lines.push(agentLine(ref, a, i));
        }
    }
    return lines;
}

const newestChunkDone = (e: Effort, labels: Set<string>): number | null =>
    (e.events ?? [])
        .filter((ev) => ev.kind === CHUNK_DONE && labels.has(ev.label ?? ""))
        .reduce<number | null>((max, ev) => Math.max(max ?? ev.ts, ev.ts), null);

// from the earliest work ref to the newest chunk-done; null with either missing
export function workSpan(e: Effort, chunks: EffortChunk[]): number | null {
    const refs = chunks.flatMap((c) => c.workrefs ?? []);
    const end = newestChunkDone(e, new Set(chunks.map((c) => c.label)));
    if (refs.length === 0 || end == null) {
        return null;
    }
    return end - Math.min(...refs.map((r) => r.ts));
}

function asideOf(e: Effort, c: EffortChunk, tone: ChunkTone, now: number): string {
    switch (tone) {
        case "skipped":
            return "skipped";
        case "deferred":
            return c.wakets ? `wakes ${eventTime(c.wakets, now)}` : "";
        case "done": {
            const span = workSpan(e, [c]);
            return span != null ? fmtElapsed(span) : "";
        }
    }
    return "";
}

function rowsOf(i: OverviewInput): { tone: ChunkTone; row: OverviewRow }[] {
    const base = initiativeChunkRows(i.effort);
    return i.effort.chunks.map((c, k) => {
        const tone = chunkTone(c.status);
        const inProgress = GROUP_OF[tone] === "In progress";
        const work = inProgress ? workLines(c, i) : [];
        const runRefs = (c.workrefs ?? []).filter((r) => runIdOf(r) != null).sort(newestFirst);
        const { n, label, notes, older, openable } = base[k];
        return {
            tone,
            row: {
                n,
                label,
                marker: work.some((w) => w.asks) ? "amber" : MARKER[tone],
                aside: asideOf(i.effort, c, tone, i.now),
                work,
                landed: tone === "done" ? (runRefs[0] ?? null) : null,
                notes,
                older,
                openable,
            },
        };
    });
}

function groupsOf(rows: { tone: ChunkTone; row: OverviewRow }[], done: boolean, long: boolean): OverviewGroup[] {
    return GROUP_ORDER.flatMap((name) => {
        const inGroup = rows.filter((r) => (done ? "Done" : GROUP_OF[r.tone]) === name).map((r) => r.row);
        if (inGroup.length === 0) {
            return [];
        }
        const shown = long && name === "Next" ? Math.min(NEXT_SHOWN, inGroup.length) : inGroup.length;
        return [
            {
                name,
                count: inGroup.length,
                rows: inGroup,
                shown,
                more: inGroup.length - shown,
                folded: long && name === "Done",
            },
        ];
    });
}

// the chunk whose refs name a work ref's run or agent
function chunkOf(e: Effort, oref: string): { n: number; chunk: string } | null {
    const k = e.chunks.findIndex((c) => (c.workrefs ?? []).some((r) => r.oref === oref));
    return k < 0 ? null : { n: k + 1, chunk: e.chunks[k].label };
}

function askCards(i: OverviewInput): WaitCard[] {
    return Object.values(i.runs)
        .filter((r) => isLiveRun(r.run) && yours(r.wait))
        .map((r) => {
            const oref = RUN_PREFIX + r.run.id;
            const at = chunkOf(i.effort, oref);
            const ref = i.effort.chunks
                .flatMap((c) => c.workrefs ?? [])
                .filter((x) => x.oref === oref)
                .sort(newestFirst)[0] ?? { kind: "run", oref, ts: r.run.createdts };
            return { r, at, ref };
        })
        .sort((a, b) => (a.at?.n ?? Infinity) - (b.at?.n ?? Infinity))
        .map(({ r, at, ref }) => ({
            kind: "ask" as const,
            n: at?.n ?? null,
            chunk: at?.chunk ?? null,
            text: r.wait!.label,
            since: r.wait!.since,
            ref,
        }));
}

// the newest note that marked a chunk blocked, and the reason it gave
function blockedMark(c: EffortChunk): { ts: number; reason: string } | null {
    const mark = (c.notes ?? []).filter((n) => n.text.startsWith(BLOCKED_NOTE)).sort((a, b) => b.ts - a.ts)[0];
    return mark == null ? null : { ts: mark.ts, reason: mark.text.slice(BLOCKED_NOTE.length).replace(/^ · /, "") };
}

function parkedCards(e: Effort, rows: { tone: ChunkTone; row: OverviewRow }[]): WaitCard[] {
    return rows
        .filter((r) => r.tone === "blocked")
        .map(({ row }) => {
            const mark = blockedMark(e.chunks[row.n - 1]);
            return {
                kind: "parked" as const,
                n: row.n,
                chunk: row.label,
                // a chunk parked with no reason, or before statuses were noted, has only its newest note to show
                text: mark?.reason || (row.notes[0]?.text ?? ""),
                since: mark?.ts ?? null,
            };
        });
}

function agentAskCards(i: OverviewInput): WaitCard[] {
    const autonomy = i.effort.autonomy;
    if (autonomy == null) {
        return [];
    }
    return i.agents
        .filter((a) => a.state === "asking" && isInitiativeWorker(a, i.effort.oid, autonomy.conductor))
        .map((a) => {
            const at = chunkOf(i.effort, AGENT_PREFIX + a.id);
            return {
                kind: "agent-ask" as const,
                agentId: a.id,
                n: at?.n ?? null,
                chunk: at?.chunk ?? null,
                text: a.ask?.questions[0]?.question ?? a.activity ?? a.task,
                since: agentSince(a, i.now),
            };
        });
}

function cardsOf(i: OverviewInput, rows: { tone: ChunkTone; row: OverviewRow }[]): WaitCard[] {
    const a = i.effort.autonomy;
    const cards: WaitCard[] = [];
    if (a?.state === "paused") {
        cards.push({ kind: "paused", since: a.pausedts ?? null });
    }
    cards.push(...askCards(i), ...parkedCards(i.effort, rows), ...agentAskCards(i));
    if (a?.state === "checkin") {
        cards.push({ kind: "checkin", from: a.baseline ?? 0, to: i.effort.chunks.length });
    }
    if (a?.state === "review") {
        cards.push({
            kind: "review",
            summary: a.summary ?? "",
            report: a.report ?? null,
            mergePrimary: !a.nocommits,
        });
    }
    return cards;
}

const joinCounts = (runs: number, agents: number, sep: string): string =>
    [runs > 0 ? plural(runs, "run") : "", agents > 0 ? plural(agents, "agent") : ""].filter(Boolean).join(sep);

// while it works, the live runs and working agents its chunks name; once done, every run and agent attached and how
// long it took
function liveLine(i: OverviewInput, done: boolean): string {
    const refs = i.effort.chunks.flatMap((c) => c.workrefs ?? []);
    const runIds = new Set(refs.map(runIdOf).filter((id) => id != null));
    const agentIds = new Set(refs.map(agentIdOf).filter((id) => id != null));
    if (done) {
        const span = workSpan(i.effort, i.effort.chunks);
        const counts = joinCounts(runIds.size, agentIds.size, ", ");
        return span != null && counts ? `${counts} · ${fmtElapsed(span)}` : counts;
    }
    const runs = [...runIds].filter((id) => {
        const r = i.runs[id];
        return r != null && runLive(r.run, i.now, yours(r.wait));
    }).length;
    const agents = i.agents.filter((a) => agentIds.has(a.id) && a.state === "working").length;
    const counts = joinCounts(runs, agents, " and ");
    return counts ? `${counts} working` : "";
}

function barOf(chunks: EffortChunk[], long: boolean): OverviewBar {
    const tones = chunks.map((c) => chunkTone(c.status));
    if (!long) {
        return { kind: "segments", segments: tones };
    }
    const pct = (tone: ChunkTone) => (100 * tones.filter((t) => t === tone).length) / tones.length;
    return { kind: "plain", donePct: pct("done"), activePct: pct("active") };
}

export function initiativeOverview(i: OverviewInput): InitiativeOverview {
    const e = i.effort;
    const a = e.autonomy;
    const done = a?.state === DONE_STATE;
    const long = e.chunks.length > STRIP_MAX;
    const rows = rowsOf(i);
    const doneCount = e.chunks.filter((c) => c.status === "done").length;
    return {
        title: e.title,
        badge: done ? DONE_STATE : tabBadge(e),
        progress: `${doneCount} of ${plural(e.chunks.length, "chunk")} done`,
        live: liveLine(i, done),
        word: done ? null : autonomyWord(a?.state),
        branch: a?.branch || e.keptbranch?.branch || e.project || null,
        bar: barOf(e.chunks, long),
        cards: cardsOf(i, rows),
        report: done ? { summary: a.summary ?? "", path: a.report ?? null } : null,
        groups: groupsOf(rows, done, long),
    };
}
