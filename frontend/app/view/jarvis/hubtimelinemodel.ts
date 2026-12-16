// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: what an initiative's Timeline draws in Hub: its live runs and workers pinned, then one newest-first feed of
// the conductor's calls, its runs and workers starting and ending, and the moves of its plan, split at the seen mark.
// Calls are the chunk notes someone wrote; the trail notes effortops stamps are dropped, since the run, worker and
// plan entries tell them, except a status mark's or reopen's reason, which is the call explaining the move. A call's
// why is the text after the skill's `Why:` marker. A worker's question (its turn end) and the conductor's answer read
// as one ask entry. The conductor-only events are written by Arc as `<kind>` + `text` (pkg/jarvis); a text that does
// not parse yields no entry rather than a wrong one.

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { isLiveRun, runLineFace, runStage, type RunWait } from "@/app/view/agents/cockpitsessionmodel";
import { isTerminal } from "@/app/view/agents/runmodel";
import { plainSummary } from "./briefrows";
import { isInitiativeWorker, ofInitiative } from "./initiativewaits";

export type TimelineInput = {
    effort: Effort;
    runs: Run[];
    workers: AgentVM[];
    seenTs: number | null;
    now: number;
    runWaits: Record<string, RunWait | null>;
    // by run id; a run with none yet reads from its own record
    digests: Record<string, DagStatusDigest>;
};
export type PinnedLine = {
    kind: "run" | "agent";
    id: string;
    work: string;
    chunk: number | null;
    state: string;
    since: number;
};
export type RunEndState = "landed" | "held" | "failed" | "cancelled" | "done";
export type WorkerEndState = "done" | "exited" | "orphaned" | "closed";
// cleared: the plan shrank back, or nothing was left open, so nobody had to answer
export type CheckinAnswer = "keep going" | "stop" | "cleared";
export type TimelineEntry =
    | { kind: "call"; ts: number; text: string; why: string | null; chunk: number | null }
    // question: the paired worker-ended's reason, null when the conductor wrote with no unanswered turn end before it
    | {
          kind: "ask";
          ts: number;
          tabId: string;
          name: string;
          question: string | null;
          answer: string;
          chunk: number | null;
      }
    | {
          kind: "run";
          ts: number;
          runId: string;
          title: string;
          state: "started" | RunEndState;
          reason: string | null;
          chunk: number | null;
      }
    | {
          kind: "worker";
          ts: number;
          tabId: string;
          name: string;
          state: "started" | WorkerEndState;
          reason: string | null;
          chunk: number | null;
      }
    | { kind: "chunks-added"; ts: number; count: number; chunk: number | null }
    | { kind: "done-line"; ts: number; done: number; total: number; chunk: number | null }
    | { kind: "parked"; ts: number; chunk: number; label: string }
    | { kind: "checkin"; ts: number; answer: "raised" | CheckinAnswer; from?: number; to?: number }
    | { kind: "paused" | "resumed" | "stopped"; ts: number }
    // next: what the user asked for with it
    | { kind: "continued"; ts: number; next: string | null };
export type HubTimeline = {
    pinned: PinnedLine[];
    fresh: (TimelineEntry & { isNew: true })[];
    seen: TimelineEntry[];
    newCount: number;
};

const RUN_PREFIX = "run:";
const AGENT_PREFIX = "agent:";
const DONE = "done";
const BLOCKED = "blocked";
const EV = {
    chunkAdded: "chunk-added",
    chunkDone: "chunk-done",
    chunkStatus: "chunk-status",
    paused: "auto-paused",
    resumed: "auto-resumed",
    stopped: "auto-stopped",
    continued: "auto-continued",
    checkinRaised: "checkin-raised",
    checkinAnswered: "checkin-answered",
    workerStarted: "worker-started",
    workerEnded: "worker-ended",
    workerAnswered: "worker-answered",
} as const;
const CHECKIN_ANSWERS: ReadonlySet<string> = new Set<CheckinAnswer>(["keep going", "stop", "cleared"]);
const AGENT_TEXT: Record<AgentVM["state"], string> = { working: "Working", asking: "Asks you", idle: "Idle" };

// the trail notes effortops stamps on a chunk (pkg/jarvis/effortops.go, jarvisstate.RunFinishedPrefix)
const TRAIL_NOTE =
    /^(?:Run finished\b[\s\S]*|\S+ \S+ (?:attached|detached)|activated|renamed from [\s\S]*|moved to position \d+|(?:stage|owner|wake) set to [\s\S]*)$/;
// a status mark or reopen, and the reason the op note gave it
const REASONED_NOTE = /^(?:marked \w+|reopened)(?: · ([\s\S]+))?$/;
const STATUS_NOTE = /^marked (\w+)\b/;
const CHECKIN_RAISED = /^(\d+) (\d+)$/;
const WORKER_STARTED = /^(\S+) (\S[\s\S]*)$/;
const WORKER_ENDED = /^(\S+) (done|exited|orphaned|closed)(?: · ([\s\S]+))?$/;
const WORKER_ANSWERED = /^(\S+) (\S[\s\S]*)$/;
// the arc:conductor skill's call note, "<decision>. Why: <reason>"
const CALL_WHY = /^([\s\S]*?\S)\s+Why:\s+(\S[\s\S]*)$/;

const newestFirst = (a: { ts: number }, b: { ts: number }) => b.ts - a.ts;

function chunkNumber(e: Effort, label: string | undefined): number | null {
    const k = label ? e.chunks.findIndex((c) => c.label === label) : -1;
    return k < 0 ? null : k + 1;
}

// the chunk whose work refs name an oref
function chunkOfRef(e: Effort, oref: string): number | null {
    const k = e.chunks.findIndex((c) => (c.workrefs ?? []).some((r) => r.oref === oref));
    return k < 0 ? null : k + 1;
}

// the text a chunk note reads as a call, or null for a trail note
function callText(text: string): string | null {
    if (TRAIL_NOTE.test(text)) {
        return null;
    }
    const reasoned = REASONED_NOTE.exec(text);
    if (reasoned) {
        return reasoned[1]?.trim() || null;
    }
    return text;
}

function splitWhy(text: string): { text: string; why: string | null } {
    const m = CALL_WHY.exec(text);
    return m ? { text: m[1], why: m[2].trim() } : { text, why: null };
}

function calls(e: Effort): TimelineEntry[] {
    return e.chunks.flatMap((c, k) =>
        (c.notes ?? []).flatMap((n) => {
            const text = callText(n.text);
            return text != null ? [{ kind: "call" as const, ts: n.ts, ...splitWhy(text), chunk: k + 1 }] : [];
        })
    );
}

/** Pure: the initiative's live runs no chunk's work refs name. The overview beside the timeline loads the digests of
 *  those the refs name, so the timeline loads only these. */
export function unnamedLiveRuns(e: Effort, runs: Run[]): Run[] {
    return runs.filter((r) => ofInitiative(r, e.oid) && isLiveRun(r) && chunkOfRef(e, RUN_PREFIX + r.id) == null);
}

const runEnded = (run: Run) => isTerminal(run.status) && run.land?.state !== "pending";

function runChunk(e: Effort, run: Run): number | null {
    const byRef = run.effortref?.effortoid === e.oid ? chunkNumber(e, run.effortref.chunklabel) : null;
    return byRef ?? chunkOfRef(e, RUN_PREFIX + run.id);
}

const firstLine = (s: string | undefined): string | null =>
    (s ?? "")
        .split("\n")
        .map((l) => l.trim().replace(/^#+\s*/, ""))
        .find((l) => l !== "") ?? null;

const runTitle = (run: Run): string => run.title || firstLine(run.goal) || run.id;

// as runStage words an ended run: a done run with no land, or a landed one, landed
function runEndState(run: Run): RunEndState {
    if (run.status === "failed" || run.status === "cancelled") {
        return run.status;
    }
    if (run.land?.state === "held") {
        return "held";
    }
    return run.land == null || run.land.state === "landed" ? "landed" : DONE;
}

function runEntries(e: Effort, run: Run): TimelineEntry[] {
    const base = { kind: "run" as const, runId: run.id, title: runTitle(run), chunk: runChunk(e, run) };
    const started: TimelineEntry = { ...base, ts: run.createdts, state: "started", reason: null };
    if (!runEnded(run)) {
        return [started];
    }
    const ts = run.completedts || run.statusts || run.createdts;
    const reason = run.land?.reason || plainSummary(run.report ?? "") || null;
    return [started, { ...base, ts, state: runEndState(run), reason }];
}

function runPin(e: Effort, run: Run, i: TimelineInput): PinnedLine {
    const wait = i.runWaits[run.id] ?? null;
    const face = runLineFace(run, runStage(run, i.digests[run.id], i.now), wait);
    return {
        kind: "run",
        id: run.id,
        work: runTitle(run),
        chunk: runChunk(e, run),
        state: face.text,
        since: wait?.owner === "you" ? wait.since : run.createdts,
    };
}

type WorkerStart = { ts: number; tabId: string; name: string; label?: string };

function workerStarts(events: EffortEvent[]): WorkerStart[] {
    return events.flatMap((ev) => {
        const m = ev.kind === EV.workerStarted ? WORKER_STARTED.exec(ev.text ?? "") : null;
        return m ? [{ ts: ev.ts, tabId: m[1], name: m[2].trim(), label: ev.label }] : [];
    });
}

// a worker's turn end, or the conductor's answer that started its next turn
type WorkerTurn =
    | { kind: "ended"; ts: number; tabId: string; state: WorkerEndState; reason: string | null; label?: string }
    | { kind: "answered"; ts: number; tabId: string; answer: string; label?: string };

// the worker-ended and worker-answered events that parse, oldest first
function workerTurns(events: EffortEvent[]): WorkerTurn[] {
    const turns = events.flatMap((ev): WorkerTurn[] => {
        const text = ev.text ?? "";
        if (ev.kind === EV.workerEnded) {
            const m = WORKER_ENDED.exec(text);
            return m
                ? [
                      {
                          kind: "ended",
                          ts: ev.ts,
                          tabId: m[1],
                          state: m[2] as WorkerEndState,
                          reason: m[3]?.trim() || null,
                          label: ev.label,
                      },
                  ]
                : [];
        }
        if (ev.kind === EV.workerAnswered) {
            const m = WORKER_ANSWERED.exec(text);
            return m ? [{ kind: "answered", ts: ev.ts, tabId: m[1], answer: m[2].trim(), label: ev.label }] : [];
        }
        return [];
    });
    return turns.sort((a, b) => a.ts - b.ts);
}

type WorkerEntry = Extract<TimelineEntry, { kind: "worker" }>;

// each answer pairs with the newest unpaired done end of its tab before it: the two read as one ask
function workerEntries(e: Effort, turns: WorkerTurn[], starts: WorkerStart[]): TimelineEntry[] {
    const nameOf = (tabId: string) => starts.find((s) => s.tabId === tabId)?.name ?? tabId;
    const entries: TimelineEntry[] = starts.map((s) => ({
        kind: "worker",
        ts: s.ts,
        tabId: s.tabId,
        name: s.name,
        state: "started",
        reason: null,
        chunk: chunkNumber(e, s.label),
    }));
    const unpaired = new Map<string, WorkerEntry[]>();
    const paired = new Set<TimelineEntry>();
    for (const t of turns) {
        const chunk = chunkNumber(e, t.label);
        if (t.kind === "ended") {
            const end: WorkerEntry = {
                kind: "worker",
                ts: t.ts,
                tabId: t.tabId,
                name: nameOf(t.tabId),
                state: t.state,
                reason: t.reason,
                chunk,
            };
            entries.push(end);
            if (t.state === DONE) {
                unpaired.set(t.tabId, [...(unpaired.get(t.tabId) ?? []), end]);
            }
            continue;
        }
        const end = unpaired.get(t.tabId)?.pop();
        if (end != null) {
            paired.add(end);
        }
        const question = end?.reason ?? null;
        entries.push({
            kind: "ask",
            ts: t.ts,
            tabId: t.tabId,
            name: nameOf(t.tabId),
            question,
            answer: t.answer,
            chunk,
        });
    }
    return entries.filter((x) => !paired.has(x));
}

// how long the worker has been in its state, when the roster says
function agentSince(a: AgentVM, now: number): number | null {
    switch (a.state) {
        case "asking":
            return a.blockedMs != null ? now - a.blockedMs : null;
        case "working":
            return a.activeMs != null ? now - a.activeMs : null;
    }
    return a.idleSince ?? null;
}

// a worker is live until its newest turn event is an end: an answer starts its next turn
function workerPins(i: TimelineInput, turns: WorkerTurn[], starts: WorkerStart[]): PinnedLine[] {
    const { oid, autonomy } = i.effort;
    const newest = new Map(turns.map((t) => [t.tabId, t.kind]));
    return i.workers
        .filter((a) => isInitiativeWorker(a, oid, autonomy?.conductor) && newest.get(a.id) !== "ended")
        .map((a) => {
            const start = starts.find((s) => s.tabId === a.id);
            return {
                kind: "agent" as const,
                id: a.id,
                work: a.task,
                chunk: chunkOfRef(i.effort, AGENT_PREFIX + a.id) ?? chunkNumber(i.effort, start?.label),
                state: AGENT_TEXT[a.state],
                since: agentSince(a, i.now) ?? start?.ts ?? i.now,
            };
        });
}

// the status a chunk-status event moved its chunk to, from the status note written beside it
function statusOf(e: Effort, ev: EffortEvent): string | null {
    const c = e.chunks.find((x) => x.label === ev.label);
    const n = (c?.notes ?? []).find((x) => x.ts === ev.ts && STATUS_NOTE.test(x.text));
    return n ? STATUS_NOTE.exec(n.text)![1] : null;
}

// chunks added (one entry per batch), done-line moves and parked chunks, replaying status changes in order so each
// move of the done line counts what was done then
function planEntries(e: Effort, events: EffortEvent[]): TimelineEntry[] {
    const entries: TimelineEntry[] = [];
    const done = new Map<string, boolean>();
    const chronological = [...events].sort((a, b) => a.ts - b.ts);
    for (const ev of chronological) {
        if (ev.kind === EV.chunkAdded) {
            const batch = entries.find((x) => x.kind === "chunks-added" && x.ts === ev.ts);
            if (batch?.kind === "chunks-added") {
                batch.count++;
            } else {
                entries.push({ kind: "chunks-added", ts: ev.ts, count: 1, chunk: chunkNumber(e, ev.label) });
            }
        } else if (ev.kind === EV.chunkDone && ev.label) {
            done.set(ev.label, true);
            const doneCount = [...done.values()].filter(Boolean).length;
            const addedLater = events.filter((x) => x.kind === EV.chunkAdded && x.ts > ev.ts).length;
            const total = Math.max(e.chunks.length - addedLater, doneCount);
            entries.push({ kind: "done-line", ts: ev.ts, done: doneCount, total, chunk: chunkNumber(e, ev.label) });
        } else if (ev.kind === EV.chunkStatus && ev.label) {
            const status = statusOf(e, ev);
            if (status != null) {
                done.set(ev.label, status === DONE);
            }
            const n = chunkNumber(e, ev.label);
            if (status === BLOCKED && n != null) {
                entries.push({ kind: "parked", ts: ev.ts, chunk: n, label: ev.label });
            }
        }
    }
    return entries;
}

function autonomyEntries(events: EffortEvent[]): TimelineEntry[] {
    return events.flatMap((ev): TimelineEntry[] => {
        const text = ev.text ?? "";
        switch (ev.kind) {
            case EV.paused:
                return [{ kind: "paused", ts: ev.ts }];
            case EV.resumed:
                return [{ kind: "resumed", ts: ev.ts }];
            case EV.stopped:
                return [{ kind: "stopped", ts: ev.ts }];
            case EV.continued:
                return [{ kind: "continued", ts: ev.ts, next: text.trim() || null }];
            case EV.checkinRaised: {
                const m = CHECKIN_RAISED.exec(text);
                return m
                    ? [{ kind: "checkin", ts: ev.ts, answer: "raised", from: Number(m[1]), to: Number(m[2]) }]
                    : [];
            }
            case EV.checkinAnswered:
                return CHECKIN_ANSWERS.has(text) ? [{ kind: "checkin", ts: ev.ts, answer: text as CheckinAnswer }] : [];
        }
        return [];
    });
}

export function hubTimeline(i: TimelineInput): HubTimeline {
    const e = i.effort;
    const events = e.events ?? [];
    const runs = i.runs.filter((r) => ofInitiative(r, e.oid));
    const entries = [...calls(e), ...runs.flatMap((r) => runEntries(e, r))];
    const pinned = runs.filter((r) => !runEnded(r)).map((r) => runPin(e, r, i));
    // a manual initiative's timeline holds its notes and its runs only; a closed conductor leaves its entries
    if (e.autonomy != null) {
        const starts = workerStarts(events);
        const turns = workerTurns(events);
        entries.push(...workerEntries(e, turns, starts), ...planEntries(e, events), ...autonomyEntries(events));
        pinned.push(...workerPins(i, turns, starts));
    }
    entries.sort(newestFirst);
    const isFresh = (x: TimelineEntry) => i.seenTs == null || x.ts > i.seenTs;
    const fresh = entries.filter(isFresh).map((x) => ({ ...x, isNew: true as const }));
    return { pinned, fresh, seen: entries.filter((x) => !isFresh(x)), newCount: fresh.length };
}
