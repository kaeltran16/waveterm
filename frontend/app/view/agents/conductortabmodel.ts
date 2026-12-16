// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: everything a conductor's Conductor tab draws: its state line, the status it wrote (Where it stands) and
// whether something happened since, the chunk bar's footer, what waits on you and the report (the overview's), the
// live work (Working now) and the fresh feed (Since you looked), both from Hub's Timeline model. It reads the seen
// mark and never moves it.

import { autonomyFace, capitalize, gateWaitText } from "@/app/view/jarvis/autonomymodel";
import { chunkTone, nextWake, type ChunkTone } from "@/app/view/jarvis/effortmodel";
import type { HubTimeline, PinnedLine, TimelineEntry } from "@/app/view/jarvis/hubtimelinemodel";
import { formatAge, formatAgeShort, type AgentVM } from "./agentsviewmodel";
import { plural } from "./cockpitsurfacemodel";
import { fmtElapsed } from "./dagcards";
import type { InitiativeOverview, WaitCard } from "./initiativeoverviewmodel";
import { eventTime } from "./sessionstime";

export type ConductorTabInput = {
    effort: Effort;
    overview: InitiativeOverview;
    timeline: HubTimeline;
    // the pane's agent
    conductor: AgentVM;
    // the roster, for the pinned workers' activity
    workers: AgentVM[];
    // by run id, for the pinned runs
    dags: Record<string, TaskGroup | undefined>;
    seenTs: number | null;
    now: number;
};
export type ConductorLineTone = "working" | "watching" | "asks" | "idle";
export type ConductorLine = { tone: ConductorLineTone; text: string; time: string | null; word: string | null };
export type ConductorStanding =
    | { kind: "none" }
    | {
          kind: "status";
          headline: string;
          points: EffortStandingPoint[];
          risk: string | null;
          age: string;
          // what happened after it was written, null while it is current
          stale: string | null;
      };
export type ConductorFooter = { segments: ChunkTone[]; progress: string; live: string; branch: string | null };
export type WorkingRow = {
    kind: "run" | "agent";
    id: string;
    n: number | null;
    title: string;
    who: string;
    // a run's share of its dag's tasks done, null without a dag
    progress: number | null;
    text: string;
    age: string;
};
export type FeedTone = "live" | "ok" | "held" | "failed" | "quiet";
export type FeedRow = {
    kind: "call" | "ask" | "run" | "worker";
    ts: number;
    clock: string;
    tone: FeedTone;
    who: string;
    text: string;
    why: string | null;
    chunk: number | null;
};
export type ConductorFeed = { rows: FeedRow[]; newCount: number; seenClock: string | null; more: number };
export type ConductorTabModel = {
    line: ConductorLine;
    standing: ConductorStanding;
    footer: ConductorFooter;
    cards: WaitCard[];
    report: InitiativeOverview["report"];
    working: WorkingRow[];
    feed: ConductorFeed;
};

const FEED_MAX = 12;
const SHORT_ID = 6;
// as much of what to do next as the stale note quotes; the timeline has it whole
const NEXT_MAX = 60;
// past this many live runs and workers the line counts them instead of naming them
const NAMED_MAX = 2;
const NOTHING_LIVE = "nothing working yet";
const ALL_DONE = "all chunks done";
// statuses a chunk is finished in, as the bar's count reads them
const FINISHED = new Set(["done", "skipped"]);
const UNDER_FEED = "Newer events are under Since you looked.";
const CONDUCTOR = "Conductor";
const DONE_TASK = "done";

type FeedEntry = Extract<TimelineEntry, { kind: FeedRow["kind"] }>;
const FEED_KINDS = new Set<string>(["call", "ask", "run", "worker"]);
const isFeedEntry = <T extends TimelineEntry>(e: T): e is T & FeedEntry => FEED_KINDS.has(e.kind);

// as Hub's feed tones a run or worker state
const STATE_TONE: Record<string, FeedTone> = {
    started: "live",
    landed: "ok",
    held: "held",
    orphaned: "held",
    failed: "failed",
};
// a run or worker state as a verb in the stale note
const STATE_VERB: Record<string, string> = { done: "finished" };

const shortId = (id: string) => id.slice(0, SHORT_ID);
const sinceClock = (ago: number | undefined, now: number) =>
    ago != null ? `since ${eventTime(now - ago, now)}` : null;
const wakeClock = (e: Effort, now: number) => {
    const wake = nextWake(e.chunks);
    return wake != null ? `wakes ${eventTime(wake, now)}` : null;
};

function watchingText(pinned: PinnedLine[], workers: AgentVM[]): string {
    const runs = pinned.filter((p) => p.kind === "run");
    const agents = pinned.filter((p) => p.kind === "agent");
    if (pinned.length > NAMED_MAX) {
        const counts = [
            runs.length > 0 ? plural(runs.length, "run") : "",
            agents.length > 0 ? plural(agents.length, "worker") : "",
        ];
        return `Watching ${counts.filter(Boolean).join(" and ")}`;
    }
    const names = [
        ...runs.map((p) => `run ${p.chunk ?? shortId(p.id)}`),
        ...agents.map((p) => `worker ${p.chunk ?? workers.find((a) => a.id === p.id)?.name ?? p.work}`),
    ];
    return `Watching ${names.join(" and ")}`;
}

function lineOf(i: ConductorTabInput): ConductorLine {
    const a = i.effort.autonomy;
    // the badge is the mode's own word: the line says what the conductor waits for
    const mode = a != null ? { ...a, gatewait: undefined } : undefined;
    const word = autonomyFace(mode, { waits: [], wake: null, now: i.now })?.state ?? null;
    const c = i.conductor;
    if (c.state === "asking") {
        return { tone: "asks", text: "Asks you", time: sinceClock(c.blockedMs, i.now), word };
    }
    if (c.state === "working") {
        return { tone: "working", text: c.activity || "Working", time: sinceClock(c.activeMs, i.now), word };
    }
    const gate = gateWaitText(a);
    if (gate != null) {
        return { tone: "idle", text: capitalize(gate), time: `since ${eventTime(a!.gatewait!.ts, i.now)}`, word };
    }
    const time = wakeClock(i.effort, i.now);
    if (i.timeline.pinned.length > 0) {
        return { tone: "watching", text: watchingText(i.timeline.pinned, i.workers), time, word };
    }
    return { tone: "idle", text: "Idle", time, word };
}

// a newer entry as the stale note says it: like entries share a key and count together, one alone is named
type Happening = { key: string; weight: number; one: string; many: (n: number) => string };

const clipNext = (s: string) => (s.length > NEXT_MAX ? `${s.slice(0, NEXT_MAX).trimEnd()}…` : s);

// a chunk's number names its run or worker, as a chunk: a bare "5 held" reads as five holds
const byChunk = (chunk: number | null, noun: string, id: string) =>
    chunk != null ? `chunk ${chunk}` : `${noun} ${id}`;

function happening(e: TimelineEntry): Happening {
    switch (e.kind) {
        case "run": {
            const verb = STATE_VERB[e.state] ?? e.state;
            const one = `${byChunk(e.chunk, "run", shortId(e.runId))} ${verb}`;
            return { key: `run ${verb}`, weight: 1, one, many: (n) => `${plural(n, "run")} ${verb}` };
        }
        case "worker": {
            const verb = STATE_VERB[e.state] ?? e.state;
            const one = `${byChunk(e.chunk, "worker", e.name)} ${verb}`;
            return { key: `worker ${verb}`, weight: 1, one, many: (n) => `${plural(n, "worker")} ${verb}` };
        }
        case "ask": {
            const one = `${byChunk(e.chunk, "worker", e.name)} was answered`;
            return { key: "ask", weight: 1, one, many: (n) => `${plural(n, "worker")} were answered` };
        }
        case "parked":
            return {
                key: "parked",
                weight: 1,
                one: `chunk ${e.chunk} parked`,
                many: (n) => `${plural(n, "chunk")} parked`,
            };
        case "chunks-added":
            return { key: "added", weight: e.count, one: "a chunk added", many: (n) => `${plural(n, "chunk")} added` };
        case "done-line":
            return { key: "done-line", weight: 1, one: "a chunk done", many: (n) => `${plural(n, "chunk")} done` };
        case "checkin": {
            if (e.answer === "cleared") {
                const many = (n: number) => `${plural(n, "check-in")} cleared`;
                return { key: "checkin cleared", weight: 1, one: "a check-in cleared", many };
            }
            return { key: "checkin", weight: 1, one: "a check-in", many: (n) => plural(n, "check-in") };
        }
        case "paused":
            return { key: "paused", weight: 1, one: "a pause", many: (n) => plural(n, "pause") };
        case "resumed":
            return { key: "resumed", weight: 1, one: "a resume", many: (n) => plural(n, "resume") };
        case "stopped":
            return { key: "stopped", weight: 1, one: "a stop", many: (n) => plural(n, "stop") };
        case "continued": {
            const one = e.next != null ? `a continue (“${clipNext(e.next)}”)` : "a continue";
            return { key: "continued", weight: 1, one, many: (n) => plural(n, "continue") };
        }
        case "call":
            return { key: "call", weight: 1, one: "a call", many: (n) => plural(n, "call") };
    }
}

const joinAnd = (parts: string[]) =>
    parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;

// what the newer entries were, oldest first
function whatHappened(newer: TimelineEntry[]): string {
    const groups = new Map<string, { h: Happening; count: number }>();
    for (const e of [...newer].sort((a, b) => a.ts - b.ts)) {
        const h = happening(e);
        const g = groups.get(h.key);
        if (g) {
            g.count += h.weight;
        } else {
            groups.set(h.key, { h, count: h.weight });
        }
    }
    return joinAnd([...groups.values()].map(({ h, count }) => (count === 1 ? h.one : h.many(count))));
}

function staleNote(s: EffortStanding, t: HubTimeline): string | null {
    const newer = [...t.fresh, ...t.seen].filter((e) => e.kind !== "call" && e.ts > s.ts);
    if (newer.length === 0) {
        return null;
    }
    const note = `Written before ${whatHappened(newer)}.`;
    const inFeed = t.fresh.some((e) => isFeedEntry(e) && e.kind !== "call" && e.ts > s.ts);
    return inFeed ? `${note} ${UNDER_FEED}` : note;
}

function standingOf(i: ConductorTabInput): ConductorStanding {
    const s = i.effort.autonomy?.standing;
    if (s == null) {
        return { kind: "none" };
    }
    const age = formatAge(Math.max(0, i.now - s.ts));
    return {
        kind: "status",
        headline: s.headline,
        points: s.points ?? [],
        risk: s.risk || null,
        age: age === "just now" ? "updated just now" : `updated ${age} ago`,
        stale: staleNote(s, i.timeline),
    };
}

function footerOf(i: ConductorTabInput): ConductorFooter {
    const chunks = i.effort.chunks;
    const allDone = chunks.length > 0 && chunks.every((c) => FINISHED.has(c.status));
    return {
        segments: chunks.map((c) => chunkTone(c.status)),
        progress: i.overview.progress,
        live: i.overview.live || (allDone ? ALL_DONE : NOTHING_LIVE),
        branch: i.overview.branch,
    };
}

function dagProgress(dag: TaskGroup | undefined): number | null {
    const tasks = dag?.tasks ?? [];
    return tasks.length > 0 ? tasks.filter((t) => t.state === DONE_TASK).length / tasks.length : null;
}

function workingRow(p: PinnedLine, i: ConductorTabInput): WorkingRow {
    const label = p.chunk != null ? i.effort.chunks[p.chunk - 1]?.label : undefined;
    const run = p.kind === "run";
    return {
        kind: p.kind,
        id: p.id,
        n: p.chunk,
        title: label ?? p.work,
        who: run ? `Run ${shortId(p.id)}` : "Agent",
        progress: run ? dagProgress(i.dags[p.id]) : null,
        text: run ? p.state : i.workers.find((a) => a.id === p.id)?.activity || p.state,
        age: formatAgeShort(Math.max(0, i.now - p.since)),
    };
}

const workerWho = (chunk: number | null, name: string) => `Worker ${chunk ?? name}`;

// a run's start to its end, when its start is in the timeline
function runSpan(e: Extract<TimelineEntry, { kind: "run" }>, t: HubTimeline): string | null {
    const start = [...t.fresh, ...t.seen].find((x) => x.kind === "run" && x.runId === e.runId && x.state === "started");
    return start != null && e.ts > start.ts ? fmtElapsed(e.ts - start.ts) : null;
}

function feedRow(e: FeedEntry, t: HubTimeline, now: number): FeedRow {
    const base = { kind: e.kind, ts: e.ts, clock: eventTime(e.ts, now), chunk: e.chunk };
    switch (e.kind) {
        case "call":
            return { ...base, tone: "live", who: CONDUCTOR, text: e.text, why: e.why };
        case "ask":
            return {
                ...base,
                tone: "live",
                who: workerWho(e.chunk, e.name),
                text: e.question != null ? `asked: ${e.question}` : "was answered",
                why: `${CONDUCTOR}: ${e.answer}`,
            };
        case "run": {
            if (e.state === "started") {
                return {
                    ...base,
                    tone: "live",
                    who: `Run ${shortId(e.runId)}`,
                    text: `started: ${e.title}`,
                    why: null,
                };
            }
            const what = e.state === "landed" && e.chunk != null ? `landed chunk ${e.chunk}` : e.state;
            const span = runSpan(e, t);
            return {
                ...base,
                tone: STATE_TONE[e.state] ?? "quiet",
                who: `Run ${shortId(e.runId)}`,
                text: span != null ? `${what} · ${span}` : what,
                why: e.state === "landed" ? null : e.reason,
            };
        }
        case "worker":
            return {
                ...base,
                tone: STATE_TONE[e.state] ?? "quiet",
                who: workerWho(e.chunk, e.name),
                text: STATE_VERB[e.state] ?? e.state,
                why: e.reason,
            };
    }
}

function feedOf(i: ConductorTabInput): ConductorFeed {
    const entries = i.timeline.fresh.filter(isFeedEntry);
    return {
        rows: entries.slice(0, FEED_MAX).map((e) => feedRow(e, i.timeline, i.now)),
        newCount: entries.length,
        seenClock: i.seenTs != null ? eventTime(i.seenTs, i.now) : null,
        more: Math.max(0, entries.length - FEED_MAX),
    };
}

export function conductorTab(i: ConductorTabInput): ConductorTabModel {
    return {
        line: lineOf(i),
        standing: standingOf(i),
        footer: footerOf(i),
        cards: i.overview.cards,
        report: i.overview.report,
        working: [...i.timeline.pinned].sort((a, b) => b.since - a.since).map((p) => workingRow(p, i)),
        feed: feedOf(i),
    };
}
