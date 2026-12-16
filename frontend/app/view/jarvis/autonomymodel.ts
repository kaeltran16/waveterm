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
import { waitsText, type InitiativeWait } from "./initiativewaits";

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

// the conductor's tab was closed here: the record keeps the workspace it ran in, and no tab
export const conductorClosed = (a: EffortAutonomy): boolean => !a.conductor && !!a.workspace;

// the closed conductor's own talk can be brought back; without its session Arc can only start another
export const canReopen = (a: EffortAutonomy): boolean => conductorClosed(a) && !!a.session;

// a kickoff has no file yet to report against or continue from: Make manual ends it
export const canStop = (a: EffortAutonomy): boolean =>
    a.state === "auto" || (a.state === "paused" && a.pausedfrom !== "kickoff");

export const canContinue = (a: EffortAutonomy): boolean =>
    a.state === "stopped" || a.state === "review" || a.state === "done";

// an auto initiative whose idle conductor's tab was closed: Arc opens a new one for the next event
const waiting = (a: EffortAutonomy) => a.state === "auto" && conductorClosed(a);

// a stopped initiative whose closed conductor nothing replaces: Arc opens one only for a line owed, Arc's own or the
// user's (mirrors deliverLocked, pkg/conductor deliver.go)
const unreported = (a: EffortAutonomy) => conductorClosed(a) && !a.pending?.length && !a.personheld?.length;

const RESOURCE_NAMES: Record<string, string> = { cpu: "CPU" };
const resourceName = (w: EffortGateWait) => RESOURCE_NAMES[w.resource] ?? w.resource;
const roomText = (resource: string) => `waiting for ${resource}`;

// what an auto initiative waits for at the CPU and memory gate, null when nothing it asked to start was refused; a
// record outside auto keeps its wait, which shows once it is back
export function gateResource(a: EffortAutonomy | undefined): string | null {
    return a?.state === "auto" && a.gatewait?.resource ? resourceName(a.gatewait) : null;
}

export function gateWaitText(a: EffortAutonomy | undefined): string | null {
    const resource = gateResource(a);
    return resource != null ? roomText(resource) : null;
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

const CONDUCTOR_WHO = "conductor";
const YOU = "you";
const AGENT = "agent";
const TAB_PREFIX = "tab:";
const SESSION_PREFIX = "agent:";

// a note names another writer only when it says who: Arc writes author-agent notes with no session after a run
// lands, so the session, not the author, tells another agent from the live conductor (its tab:<id> writes as
// agent:<id>)
function noteWriter(a: EffortAutonomy, note: EffortLastNote | undefined): string {
    if (note?.author === YOU) {
        return YOU;
    }
    const own = a.conductor?.startsWith(TAB_PREFIX) ? SESSION_PREFIX + a.conductor.slice(TAB_PREFIX.length) : null;
    return note?.author === AGENT && !!note.session && note.session !== own ? AGENT : CONDUCTOR_WHO;
}

const wakeText = (wake: number | null, now: number) =>
    wake != null ? `next wake ${eventTime(wake, now)}` : "no wake date set";

// null outside the mode, where the row offers Run autonomously instead
export function autonomyFace(
    a: EffortAutonomy | undefined,
    i: { lastnote?: EffortLastNote; waits: InitiativeWait[]; wake: number | null; now: number }
): AutonomyFace | null {
    if (a == null) {
        return null;
    }
    const look = STATES[a.state] ?? { state: a.state, tone: "muted" as const, mark: null };
    if (a.state === "paused") {
        const text = i.waits.length > 0 ? `${waitsText(i.waits)} finishing; ${NOTHING_STARTS}` : NOTHING_STARTS;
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
            text: i.waits.length > 0 ? `waits for ${waitsText(i.waits)}` : wakeText(i.wake, i.now),
        };
    }
    const note = i.lastnote;
    const fallback = a.state === "kickoff" ? "kickoff with you" : "";
    return {
        ...look,
        who: a.state === "done" ? CONDUCTOR_WHO : noteWriter(a, note),
        when: note != null ? formatAge(i.now - note.ts) : "",
        text: (a.state === "done" ? a.summary : undefined) || note?.text || fallback,
    };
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

// --- the opened plan: its band ----------------------------------------------------------------------------

export type BandControlKind =
    | "pause"
    | "resume"
    | "what-it-added"
    | "stop"
    | "keep-going"
    | "report"
    | "continue"
    | "merge";
export type BandControl = { label: string; kind: BandControlKind; primary?: boolean };

export type AutonomyBand = {
    tone: "live" | "muted" | "asking" | "ok";
    // the live ring, the pause bars, a plain dot, or nothing
    mark: "live" | "paused" | "dot" | null;
    text: string;
    when: string;
    // what the state needs, the primary one last
    controls: BandControl[];
    // where the work lands, null before the kickoff settles it
    lands: string | null;
    meta: string[];
};

const PAUSE: BandControl = { label: "Pause", kind: "pause" };
const STOP: BandControl = { label: "Stop", kind: "stop" };
const REPORT: BandControl = { label: "Report", kind: "report" };
const CONTINUE: BandControl = { label: "Continue", kind: "continue" };

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const finishes = (waits: InitiativeWait[]) =>
    `${capitalize(waitsText(waits))} ${waits.length === 1 ? "finishes" : "finish"}`;

const pausedText = (waits: InitiativeWait[]) =>
    waits.length === 0 ? "Paused by you. Nothing new starts." : `Paused by you. ${finishes(waits)}; ${NOTHING_STARTS}.`;

function stoppedText(a: EffortAutonomy, waits: InitiativeWait[]): string {
    if (waits.length > 0) {
        return `Stopped. ${finishes(waits)}, then the conductor writes its report.`;
    }
    return unreported(a)
        ? "Stopped. No conductor is open to write its final report."
        : "Stopped. The conductor is writing its final report.";
}

// what the band says and offers in each state; `latest` is the conductor's latest move as the row reads it
export function autonomyBand(
    a: EffortAutonomy,
    i: {
        latest?: { text: string; when: string };
        waits: InitiativeWait[];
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
    const stop = canStop(a) ? [STOP] : [];
    const report = a.report ? [REPORT] : [];
    const missed = shortfall(a);
    const endTone = a.stoppedts ? "muted" : "ok";
    const finished = (fallback: string) => {
        const said = a.summary || (missed == null ? fallback : "");
        return [missed, said && capitalize(said)].filter(Boolean).join(". ");
    };
    const gate = gateWaitText(a);
    // a start the gate refused, in auto or for the conductor that writes a stopped initiative's report
    const waitsForRoom = (text: string, controls: BandControl[]) => ({
        tone: "muted" as const,
        mark: "dot" as const,
        text: capitalize(text),
        when: formatAge(i.now - a.gatewait!.ts),
        controls,
    });
    const face = ((): Pick<AutonomyBand, "tone" | "mark" | "text" | "when" | "controls"> => {
        switch (a.state) {
            case "kickoff":
                return { tone: "live", mark: "live", ...latest("Kickoff with you"), controls: [PAUSE] };
            case "auto":
                if (gate != null) {
                    return waitsForRoom(gate, [...stop, PAUSE]);
                }
                if (waiting(a)) {
                    const text = `Waiting, conductor tab closed: ${waitsText(i.waits) || wakeText(i.wake, i.now)}`;
                    return { tone: "muted", mark: "dot", text, when: "", controls: [...stop, PAUSE] };
                }
                return { tone: "live", mark: "live", ...latest("Working"), controls: [...stop, PAUSE] };
            case "paused":
                return {
                    tone: "muted",
                    mark: "paused",
                    text: pausedText(i.waits),
                    when: timeOf(a.pausedts, i.now),
                    controls: [...stop, { label: "Resume", kind: "resume", primary: true }],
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
                        STOP,
                        { label: "Keep going", kind: "keep-going", primary: true },
                    ],
                };
            case "stopped":
                if (a.gatewait != null) {
                    return waitsForRoom(roomText(resourceName(a.gatewait)), [CONTINUE]);
                }
                return {
                    tone: "muted",
                    mark: null,
                    text: stoppedText(a, i.waits),
                    when: "",
                    controls: [CONTINUE],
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
                        ? [...report.map((c) => ({ ...c, primary: true })), CONTINUE, { label: "Merge", kind: "merge" }]
                        : [...report, CONTINUE, { label: "Merge", kind: "merge", primary: true }],
                };
            }
            case "done":
                return {
                    tone: endTone,
                    mark: "dot",
                    text: finished("done"),
                    when: i.latest?.when ?? "",
                    controls: [...report, CONTINUE],
                };
            default:
                return { tone: "muted", mark: null, text: a.state, when: "", controls: [] };
        }
    })();
    const meta: string[] = [];
    const textIsWake = gate == null && waiting(a) && i.waits.length === 0;
    if (a.state === "auto" && i.wake != null && !textIsWake) {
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
