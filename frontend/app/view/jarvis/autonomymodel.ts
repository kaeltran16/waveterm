// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// How Hub reads an initiative the conductor drives: its row's state word and the line under its title, and
// the four initiative cards Waiting on you draws with their buttons (Arc's attention kinds, pkg/jarvis).
//
// Pure: no React.

import { formatAge } from "@/app/view/agents/agentsviewmodel";
import { plural } from "@/app/view/agents/cockpitsurfacemodel";
import { eventTime } from "@/app/view/agents/sessionstime";
import { bucketSpend, usd } from "@/app/view/agents/usagestats";
import type { QueueAct } from "./briefingmodel";
import type { LineTone } from "./briefrows";

export type AutonomyFace = {
    state: string;
    tone: LineTone;
    // what the state word wears: the live dot, the pause bars, or nothing
    mark: "live" | "paused" | null;
    // the line under the title: who acted, when, and what
    who: string;
    when: string;
    text: string;
};

const STATES: Record<string, { state: string; tone: LineTone; mark: AutonomyFace["mark"] }> = {
    kickoff: { state: "kickoff", tone: "active", mark: null },
    auto: { state: "auto", tone: "active", mark: "live" },
    paused: { state: "paused", tone: "muted", mark: "paused" },
    checkin: { state: "check-in", tone: "asking", mark: null },
    usage: { state: "usage", tone: "muted", mark: "paused" },
    stopped: { state: "stopped", tone: "muted", mark: null },
    review: { state: "review", tone: "asking", mark: null },
    done: { state: "done", tone: "ok", mark: null },
};

const NOTHING_STARTS = "nothing new starts";

// "" for a time not kept
const timeOf = (ts: number | undefined, now: number) => (ts ? eventTime(ts, now) : "");

// the next time Arc wakes the conductor for a chunk, null when none is set
export function nextWake(chunks: { status: string; wakets?: number }[]): number | null {
    const wakes = chunks.filter((c) => c.wakets && c.status !== "done" && c.status !== "skipped").map((c) => c.wakets!);
    return wakes.length > 0 ? Math.min(...wakes) : null;
}

// an auto initiative whose idle conductor's tab was closed: Arc opens a new one for the next event
const waiting = (a: EffortAutonomy) => a.state === "auto" && !a.conductor && !!a.workspace;

const RESOURCE_NAMES: Record<string, string> = { cpu: "CPU" };

// what an auto initiative waits for at the CPU and memory gate, null when nothing it asked to start was refused; a
// record outside auto keeps its wait, which shows once it is back
export function gateWaitText(a: EffortAutonomy | undefined): string | null {
    const resource = a?.state === "auto" ? a.gatewait?.resource : undefined;
    return resource ? `waiting for ${RESOURCE_NAMES[resource] ?? resource}` : null;
}

// a filed clause whose reading starts so is not met (mirrors readingNotMet, pkg/jarvis attentioninitiative.go)
const NOT_MET = "not met";

export const clauseMet = (c: EffortReportClause): boolean => !c.reading?.toLowerCase().startsWith(NOT_MET);

export function clauseCount(d: EffortReport | undefined): { met: number; total: number } {
    const done = d?.done ?? [];
    return { met: done.filter(clauseMet).length, total: done.length };
}

export const clausesMetText = ({ met, total }: { met: number; total: number }) =>
    `${met} of ${plural(total, "done clause")} met`;

// how a finished initiative was stopped or fell short of its done line, as its waiting card says it; null for any
// other
function shortfall(a: EffortAutonomy): string | null {
    const count = clauseCount(a.reportdata);
    const ended = a.stoppedts ? "Stopped" : count.met < count.total ? "Finished" : null;
    return ended == null || count.total === 0 ? ended : `${ended}, ${clausesMetText(count)}`;
}

const wakeText = (wake: number | null, now: number) =>
    wake != null ? `next wake ${eventTime(wake, now)}` : "no wake date set";

// null outside the mode, where the row offers Run autonomously instead
export function autonomyFace(
    a: EffortAutonomy | undefined,
    i: { lastnote?: EffortLastNote; finishing: string[]; wake: number | null; now: number }
): AutonomyFace | null {
    if (a == null) {
        return null;
    }
    const look = STATES[a.state] ?? { state: a.state, tone: "muted" as const, mark: null };
    if (a.state === "paused") {
        const text = i.finishing.length > 0 ? `${i.finishing.join(", ")} finishing; ${NOTHING_STARTS}` : NOTHING_STARTS;
        return { ...look, who: "paused by you", when: timeOf(a.pausedts, i.now), text };
    }
    if (a.state === "usage") {
        const resets = timeOf(a.usageresetts, i.now);
        return { ...look, who: "usage limit", when: resets !== "" ? `resets ${resets}` : "", text: NOTHING_STARTS };
    }
    const gate = gateWaitText(a);
    if (gate != null) {
        return {
            state: "queued",
            tone: "muted",
            mark: null,
            who: "conductor",
            when: formatAge(i.now - a.gatewait!.ts),
            text: gate,
        };
    }
    if (waiting(a)) {
        return {
            state: "asleep",
            tone: "muted",
            mark: null,
            who: "tab closed",
            when: "",
            text: wakeText(i.wake, i.now),
        };
    }
    const note = i.lastnote;
    const fallback = a.state === "kickoff" ? "kickoff with you" : "";
    return {
        ...look,
        who: "conductor",
        when: note != null ? formatAge(i.now - note.ts) : "",
        text: (a.state === "done" ? a.summary : undefined) || note?.text || fallback,
    };
}

// four characters, as the band's "what finishes" reads; a run's id is eight everywhere else (shortId)
const short = (oref: string) => oref.replace(/^[a-z]+:/, "").slice(0, 4);

// what a pause lets finish: the newest run or worker on each active chunk
export function finishingWork(chunks: EffortChunkSummary[]): string[] {
    return chunks
        .filter((c) => c.status === "active" && (c.workrefs?.length ?? 0) > 0)
        .map((c) => {
            const ref = [...c.workrefs!].sort((a, b) => b.ts - a.ts)[0];
            return `${ref.kind === "run" ? "run" : "worker"} ${short(ref.oref)}`;
        });
}

export const INITIATIVE_CHECKIN_KIND = "initiative-checkin";
export const INITIATIVE_REVIEW_KIND = "initiative-review";
export const INITIATIVE_HELD_KIND = "initiative-held";
export const INITIATIVE_DONE_KIND = "initiative-done";

export type InitiativeCardWord = "check-in" | "review" | "held" | "done";

const CARDS: Record<string, { word: InitiativeCardWord; acts: QueueAct[] }> = {
    [INITIATIVE_CHECKIN_KIND]: {
        word: "check-in",
        acts: [
            { label: "Keep going", kind: "keep-going" },
            { label: "Stop", kind: "stop-initiative" },
        ],
    },
    [INITIATIVE_REVIEW_KIND]: {
        word: "review",
        acts: [
            { label: "Report", kind: "open-report" },
            { label: "Merge", kind: "merge-initiative", primary: true },
        ],
    },
    [INITIATIVE_HELD_KIND]: {
        word: "held",
        acts: [
            { label: "Open", kind: "open" },
            { label: "Retry", kind: "merge-initiative" },
        ],
    },
    [INITIATIVE_DONE_KIND]: {
        word: "done",
        acts: [
            { label: "Report", kind: "open-report" },
            { label: "Ack", kind: "ack-initiative" },
        ],
    },
};

// Report in Merge's place, for a branch with no commits to merge
const REPORT_FIRST: QueueAct[] = [
    { label: "Report", kind: "open-report", primary: true },
    { label: "Merge", kind: "merge-initiative" },
];

// an initiative card's kind word and buttons; null for every other attention kind
export function initiativeCard(kind: string, noCommits = false): { word: InitiativeCardWord; acts: QueueAct[] } | null {
    const card = CARDS[kind] ?? null;
    return card != null && noCommits && kind === INITIATIVE_REVIEW_KIND ? { ...card, acts: REPORT_FIRST } : card;
}

// --- the opened plan: its band and who works each chunk ---------------------------------------------------

export type BandControlKind = "pause" | "resume" | "what-it-added" | "stop" | "keep-going" | "report" | "merge";
export type BandControl = { label: string; kind: BandControlKind; primary?: boolean };

export type AutonomyBand = {
    tone: "live" | "muted" | "asking" | "ok";
    // the live ring, the pause bars, a plain dot, or nothing
    mark: "live" | "paused" | "dot" | null;
    text: string;
    when: string;
    // the one control the state needs (a check-in needs three)
    controls: BandControl[];
    // where the work lands, null before the kickoff settles it
    lands: string | null;
    meta: string[];
};

const PAUSE: BandControl = { label: "Pause", kind: "pause" };
const REPORT: BandControl = { label: "Report", kind: "report" };

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function pausedText(finishing: string[]): string {
    if (finishing.length === 0) {
        return "Paused by you. Nothing new starts.";
    }
    const verb = finishing.length === 1 ? "finishes" : "finish";
    return `Paused by you. ${capitalize(finishing.join(", "))} ${verb}; ${NOTHING_STARTS}.`;
}

// what the band says and offers in each state; `latest` is the conductor's latest move as the row reads it
export function autonomyBand(
    a: EffortAutonomy,
    i: {
        latest?: { text: string; when: string };
        finishing: string[];
        wake: number | null;
        total: number;
        spent: number | null;
        now: number;
    }
): AutonomyBand {
    const latest = (fallback: string) => ({
        text: i.latest?.text ? capitalize(i.latest.text) : fallback,
        when: i.latest?.when ?? "",
    });
    const report = a.report ? [REPORT] : [];
    const missed = shortfall(a);
    const endTone = a.stoppedts ? "muted" : "ok";
    const finished = (fallback: string) => {
        const said = a.summary || (missed == null ? fallback : "");
        return [missed, said && capitalize(said)].filter(Boolean).join(". ");
    };
    const gate = gateWaitText(a);
    const face = ((): Pick<AutonomyBand, "tone" | "mark" | "text" | "when" | "controls"> => {
        switch (a.state) {
            case "kickoff":
                return { tone: "live", mark: "live", ...latest("Kickoff with you"), controls: [PAUSE] };
            case "auto":
                if (gate != null) {
                    const when = formatAge(i.now - a.gatewait!.ts);
                    return { tone: "muted", mark: "dot", text: capitalize(gate), when, controls: [PAUSE] };
                }
                if (waiting(a)) {
                    const text = `Waiting, conductor tab closed: ${wakeText(i.wake, i.now)}`;
                    return { tone: "muted", mark: "dot", text, when: "", controls: [PAUSE] };
                }
                return { tone: "live", mark: "live", ...latest("Working"), controls: [PAUSE] };
            case "paused":
                return {
                    tone: "muted",
                    mark: "paused",
                    text: pausedText(i.finishing),
                    when: timeOf(a.pausedts, i.now),
                    controls: [{ label: "Resume", kind: "resume", primary: true }],
                };
            case "usage": {
                const resets = timeOf(a.usageresetts, i.now);
                return {
                    tone: "muted",
                    mark: "paused",
                    text: "Usage limit reached. Nothing new starts until it resets.",
                    when: resets !== "" ? `resets ${resets}` : "",
                    controls: [PAUSE],
                };
            }
            case "checkin":
                return {
                    tone: "asking",
                    mark: "dot",
                    text: `The plan grew from ${a.baseline ?? 0} to ${i.total} chunks. Keep going?`,
                    when: a.checkints ? formatAge(i.now - a.checkints) : "",
                    controls: [
                        { label: "What it added", kind: "what-it-added" },
                        { label: "Stop", kind: "stop" },
                        { label: "Keep going", kind: "keep-going", primary: true },
                    ],
                };
            case "stopped":
                return {
                    tone: "muted",
                    mark: null,
                    text: "Stopped. The conductor is writing its final report.",
                    when: "",
                    controls: [],
                };
            case "review": {
                const held = a.merge != null && a.merge.state !== "landed";
                return {
                    tone: endTone,
                    mark: "dot",
                    text: held
                        ? `Merge held: ${a.merge!.reason ?? a.merge!.state}`
                        : finished(`all ${i.total} chunks landed`),
                    when: i.latest?.when ?? "",
                    controls: a.nocommits
                        ? [...report.map((c) => ({ ...c, primary: true })), { label: "Merge", kind: "merge" }]
                        : [...report, { label: "Merge", kind: "merge", primary: true }],
                };
            }
            case "done":
                return {
                    tone: endTone,
                    mark: "dot",
                    text: finished("done"),
                    when: i.latest?.when ?? "",
                    controls: report,
                };
            default:
                return { tone: "muted", mark: null, text: a.state, when: "", controls: [] };
        }
    })();
    const meta: string[] = [];
    if (a.state === "auto" && i.wake != null && (gate != null || !waiting(a))) {
        meta.push(wakeText(i.wake, i.now));
    }
    if ((a.baseline ?? 0) > 0) {
        meta.push(`checks in past ${2 * a.baseline!} chunks`);
    }
    if (i.spent != null) {
        meta.push(`${usd(i.spent)} spent so far`);
    }
    const lands =
        a.landing === "branch" ? "lands on the initiative branch" : a.landing === "main" ? "lands on main" : null;
    return { ...face, lands, meta };
}

export type ChunkWorker = { text: string; tone: "live" | "muted" | "warn" };

// Run.Status as the stage a chunk row names; a run in no listed status shows its id alone
const RUN_STAGE: Record<string, string> = {
    planning: "planning",
    "awaiting-review": "reviewing",
    executing: "building",
    blocked: "blocked",
};
const STATUS_PREFIX = "status: ";

// each live run's stage, read from the briefing's active work (pkg/jarvisstate writes "status: <Run.Status>")
export function runStages(state: WorkState | undefined): Map<string, string> {
    const out = new Map<string, string>();
    for (const p of state?.projects ?? []) {
        for (const a of p.active ?? []) {
            if (a.kind !== "run" || a.navtarget == null || !a.detail?.startsWith(STATUS_PREFIX)) {
                continue;
            }
            const stage = RUN_STAGE[a.detail.slice(STATUS_PREFIX.length)];
            if (stage != null) {
                out.set(a.navtarget, stage);
            }
        }
    }
    return out;
}

// the newest ts of each chunk's event of one kind, by the label it carried then
function eventTs(e: Effort, kind: string): Map<string, number> {
    const out = new Map<string, number>();
    for (const ev of e.events ?? []) {
        if (ev.kind === kind && ev.label != null) {
            out.set(ev.label, Math.max(out.get(ev.label) ?? 0, ev.ts));
        }
    }
    return out;
}

// the chunks the conductor added after hand-off: what "What it added" marks
export function addedChunks(e: Effort): Set<string> {
    const handoff = e.autonomy?.handoffts;
    if (!handoff) {
        return new Set();
    }
    const added = eventTs(e, "chunk-added");
    return new Set((e.chunks ?? []).filter((c) => (added.get(c.label) ?? 0) > handoff).map((c) => c.label));
}

// who works each chunk of an autonomous initiative: its newest run (with the live run's stage) or worker, its
// owner (the conductor names a fork there), "added <time>" for one added after hand-off, "kickoff" for one done
// before it. A chunk with none of these is absent; the map is empty outside the mode.
export function chunkWorkers(e: Effort, stages: Map<string, string>, now: number): Map<string, ChunkWorker> {
    const out = new Map<string, ChunkWorker>();
    const a = e.autonomy;
    if (a == null) {
        return out;
    }
    const handoff = a.handoffts ?? 0;
    const added = eventTs(e, "chunk-added");
    const done = eventTs(e, "chunk-done");
    for (const c of e.chunks ?? []) {
        const w = chunkWorker(c, { handoff, added: added.get(c.label), done: done.get(c.label), stages, now });
        if (w != null) {
            out.set(c.label, w);
        }
    }
    return out;
}

const RUN_ID_CHARS = 8;
const shortId = (oref: string) => oref.replace(/^[a-z]+:/, "").slice(0, RUN_ID_CHARS);

function chunkWorker(
    c: EffortChunk,
    i: { handoff: number; added?: number; done?: number; stages: Map<string, string>; now: number }
): ChunkWorker | null {
    if (c.status === "blocked") {
        return { text: "parked", tone: "warn" };
    }
    const ref = [...(c.workrefs ?? [])].sort((x, y) => y.ts - x.ts)[0];
    if (ref?.kind === "run") {
        const stage = i.stages.get(ref.oref);
        return stage != null
            ? { text: `run ${shortId(ref.oref)} · ${stage}`, tone: "live" }
            : { text: `run ${shortId(ref.oref)}`, tone: "muted" };
    }
    if (ref != null) {
        return { text: `worker ${shortId(ref.oref)}`, tone: c.status === "active" ? "live" : "muted" };
    }
    if (c.owner) {
        return { text: c.owner, tone: "muted" };
    }
    if (i.handoff > 0 && (i.added ?? 0) > i.handoff) {
        return { text: `added ${timeOf(i.added, i.now)}`, tone: "muted" };
    }
    if (i.handoff > 0 && c.status === "done" && i.done != null && i.done <= i.handoff) {
        return { text: "kickoff", tone: "muted" };
    }
    return null;
}

// "spent so far" (decision 8): the spend of every session the usage attribution names the initiative on
export function spentSoFar(reply: { buckets?: UsageBucket[]; sessions?: UsageSession[] }, effortOid: string): number {
    const key = (harness: string, session: string | undefined) => `${harness}\u0000${session ?? ""}`;
    const mine = new Set(
        (reply.sessions ?? []).filter((s) => s.effort === effortOid).map((s) => key(s.harness, s.session))
    );
    return (reply.buckets ?? [])
        .filter((b) => mine.has(key(b.harness, b.session)))
        .reduce((sum, b) => sum + bucketSpend(b), 0);
}
