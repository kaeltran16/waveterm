// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: a finished initiative's report, six fixed questions drawn from the data its conductor filed at finish
// (autonomy.reportdata) and the change map read from git. Every answer is computed by rule, so the wording stays true
// for any initiative; the conductor files facts, not the report's prose.

import { clauseCount, clauseMet, clausesMetText } from "@/app/view/jarvis/autonomymodel";
import { workerStarts } from "@/app/view/jarvis/hubtimelinemodel";
import { fmtGap } from "./arcmessagemodel";
import { plural } from "./cockpitsurfacemodel";
import { agentIdOf, runIdOf, workSpan } from "./initiativeoverviewmodel";
import { eventTime } from "./sessionstime";

export type ReportTone = "ok" | "warn" | "plain";
export type ReportRef =
    | { kind: "chunk"; n: number; text: string }
    | { kind: "run"; id: string; text: string }
    | { kind: "commit"; sha: string; text: string };
export type ReportLine = { text: string; tone: ReportTone; refs: ReportRef[] };
export type ReportQuestionKey = "asked" | "landed" | "decided" | "break" | "took" | "left";
export type ReportQuestion = {
    key: ReportQuestionKey;
    question: string;
    answer: string;
    tone: ReportTone;
    sub: string;
    lines: ReportLine[];
};
export type ReportGuard = { risk: string; text: string; tone: ReportTone; refs: ReportRef[] };
export type ChangeGroupView = {
    name: string;
    // into the six area colors, in order
    color: number;
    code: number;
    test: number;
    split: string;
    add: string;
    del: string;
    top: string[];
    paths: string[];
};
export type ChangeMapState =
    | { kind: "loading" }
    | { kind: "ok"; map: EffortChangeMap }
    | { kind: "error"; message: string };
export type ReportChanges =
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "ok"; map: EffortChangeMap; groups: ChangeGroupView[] };
export type ConductorReport = {
    header: { title: string; badge: "done" | "review"; summary: string; meta: string; report: string | null };
    questions: ReportQuestion[];
    guards: ReportGuard[];
    changes: ReportChanges;
    // a branch with nothing to merge keeps Merge, but not as the primary button
    footer: { landing: string; canMerge: boolean; mergePrimary: boolean; landed: boolean };
};

const AREA_COLORS = 6;
const TAKE_PER_LINE = 3;
const SUB_CALLS = 2;
const SHORT_ID = 8;
const MINUS = "−";
const DONE_STATE = "done";
const DEFERRED = "deferred";
const SKIPPED = "skipped";
const LANDED = "landed";
const HELD = "held";
const GUARD_OK = "ok";
const ROOT_GROUP = "(root)";
const MAIN = "main";

const CHUNK_REF = /^#([1-9]\d*)$/;
const RUN_REF = /^run:([A-Za-z0-9-]+)$/;
const COMMIT_REF = /^[0-9a-f]{7,40}$/i;

export function parseReportRef(s: string): ReportRef | null {
    const chunk = CHUNK_REF.exec(s);
    if (chunk) {
        return { kind: "chunk", n: Number(chunk[1]), text: s };
    }
    const run = RUN_REF.exec(s);
    if (run) {
        return { kind: "run", id: run[1], text: s };
    }
    return COMMIT_REF.test(s) ? { kind: "commit", sha: s, text: s } : null;
}

const refsOf = (refs: string[] | undefined): ReportRef[] => (refs ?? []).map(parseReportRef).filter((r) => r != null);
const line = (text: string, tone: ReportTone, refs?: string[]): ReportLine => ({ text, tone, refs: refsOf(refs) });

const num = (n: number) => n.toLocaleString("en-US");
const usd = (n: number, cents: boolean) =>
    `$${n.toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 })}`;
const signed = (n: number) => (n > 0 ? `+${num(n)}` : n < 0 ? `${MINUS}${num(-n)}` : "0");

// what the facts below are read from, once
type Ctx = {
    e: Effort;
    d: EffortReport;
    map: ChangeMapState;
    runs: number;
    workers: number;
    duration: number | null;
    nameOf: (n: number) => string;
};

const runsWorkers = (c: Ctx) => `${plural(c.runs, "run")}, ${plural(c.workers, "worker")}`;

function asked(c: Ctx): ReportQuestion {
    const count = clauseCount(c.d);
    const read = c.d.done.filter((x) => x.reading && clauseMet(x)).length;
    const answer = askedAnswer(c.e.autonomy?.stoppedts != null, count);
    return {
        key: "asked",
        question: "Did it do what I asked?",
        answer,
        tone: answer === "Yes" ? "ok" : "warn",
        sub: clausesMetText(count) + (read > 0 ? ` · ${plural(read, "reading")}` : ""),
        lines: c.d.done.map((x) => {
            if (!x.reading) {
                return line(x.text, "ok", x.refs);
            }
            return line(`${x.text}: ${clauseMet(x) ? "read as " : ""}${x.reading}`, "warn", x.refs);
        }),
    };
}

function askedAnswer(stopped: boolean, { met, total }: { met: number; total: number }): string {
    if (stopped) {
        return "Stopped";
    }
    if (met === total) {
        return "Yes";
    }
    return met > 0 ? "Partly" : "No";
}

function metricDelta(m: EffortReportMetric): string | null {
    if (m.before === 0) {
        return null;
    }
    const pct = Math.round((100 * (m.after - m.before)) / m.before);
    return `${m.label} ${signed(pct)}%`;
}

// a chunk's newest work, "(run ff7791a0)" or "(worker 06fbc91e)"
function workTag(ch: EffortChunk): string {
    const newest = [...(ch.workrefs ?? [])].sort((x, y) => y.ts - x.ts)[0];
    const run = newest && runIdOf(newest);
    const agent = newest && agentIdOf(newest);
    if (run) {
        return ` (run ${run.slice(0, SHORT_ID)})`;
    }
    return agent ? ` (worker ${agent.slice(0, SHORT_ID)})` : "";
}

function landed(c: Ctx): ReportQuestion {
    const metrics = c.d.metrics ?? [];
    const filed = new Map((c.d.chunks ?? []).map((x) => [x.n, x]));
    const commits = c.map.kind === "ok" ? ` · ${plural(c.map.map.commits, "commit")}` : "";
    const deltas = metrics.map(metricDelta).filter((x) => x != null);
    const doneChunks = c.e.chunks.map((ch, k) => ({ ch, n: k + 1 })).filter((x) => x.ch.status === DONE_STATE);
    return {
        key: "landed",
        question: "What landed?",
        answer: `${doneChunks.length} of ${plural(c.e.chunks.length, "chunk")}`,
        tone: "plain",
        sub: deltas.length > 0 ? deltas.join(" · ") : runsWorkers(c) + commits,
        lines: [
            ...metrics.map((m) =>
                line(`${m.label} ${num(m.before)} → ${num(m.after)}${m.unit ? ` ${m.unit}` : ""}`, "ok", m.refs)
            ),
            ...doneChunks.map(({ ch, n }) => line(c.nameOf(n) + workTag(ch), "ok", filed.get(n)?.refs)),
        ],
    };
}

function decided(c: Ctx): ReportQuestion {
    const calls = c.d.calls ?? [];
    return {
        key: "decided",
        question: "What did it decide alone?",
        answer: calls.length > 0 ? plural(calls.length, "call") : "None",
        tone: "plain",
        sub: calls
            .slice(0, SUB_CALLS)
            .map((x) => x.text)
            .join(", "),
        lines: calls.map((x) => line(x.why ? `${x.text}: ${x.why}` : x.text, "plain", x.refs)),
    };
}

function breakSub(map: ChangeMapState): string {
    switch (map.kind) {
        case "loading":
            return "reading the change map…";
        case "error":
            return `change map failed: ${map.message}`;
    }
    const net = map.map.add - map.map.del;
    return `${plural(map.map.files, "file")} · net ${signed(net)} ${Math.abs(net) === 1 ? "line" : "lines"}`;
}

function couldBreak(c: Ctx): ReportQuestion {
    const guards = c.d.guards ?? [];
    const caught = guards.filter((g) => g.status !== GUARD_OK).length;
    const m = guards.length;
    const [answer, tone]: [string, ReportTone] =
        m === 0
            ? ["No guards", "plain"]
            : caught === 0
              ? [`${m} of ${m} guarded`, "ok"]
              : [`${caught} of ${m} caught`, "warn"];
    return { key: "break", question: "What could break?", answer, tone, sub: breakSub(c.map), lines: [] };
}

// each worked chunk's cost when filed, else its work time; costs first, each kind largest first
function takeLines(c: Ctx): ReportLine[] {
    const usdOf = new Map((c.d.chunks ?? []).filter((x) => x.usd).map((x) => [x.n, x.usd!]));
    const items = c.e.chunks
        .map((ch, k) => ({ n: k + 1, usd: usdOf.get(k + 1) ?? null, span: workSpan(c.e, [ch]) }))
        .filter((x) => x.usd != null || x.span != null)
        .sort((x, y) => {
            if ((x.usd != null) !== (y.usd != null)) {
                return x.usd != null ? -1 : 1;
            }
            return x.usd != null ? y.usd! - x.usd : y.span! - x.span!;
        })
        .map((x) => `${c.nameOf(x.n)} ${x.usd != null ? usd(x.usd, true) : fmtGap(x.span!)}`);
    const lines: ReportLine[] = [];
    for (let k = 0; k < items.length; k += TAKE_PER_LINE) {
        lines.push(line(items.slice(k, k + TAKE_PER_LINE).join(" · "), "plain"));
    }
    return lines;
}

function took(c: Ctx): ReportQuestion {
    const dur = c.duration != null ? fmtGap(c.duration) : null;
    const jobs = c.d.jobs ? plural(c.d.jobs, "job") : null;
    const spend = c.d.spend;
    const [answer, sub] = spend
        ? [usd(spend.usd, true), [spend.budget ? `of ${usd(spend.budget, false)}` : null, dur, jobs]]
        : [dur ?? "", [runsWorkers(c), jobs]];
    return {
        key: "took",
        question: "What did it take?",
        answer,
        tone: "plain",
        sub: sub.filter(Boolean).join(" · "),
        lines: takeLines(c),
    };
}

function left(c: Ctx): ReportQuestion {
    const notes = c.d.left ?? [];
    const chunks = c.e.chunks.map((ch, k) => ({ status: ch.status, n: k + 1 }));
    const open = chunks.filter((x) => ![DONE_STATE, SKIPPED, DEFERRED].includes(x.status));
    const deferred = chunks.filter((x) => x.status === DEFERRED);
    const lines = [
        ...[...open, ...deferred].map(({ n }) => line(c.nameOf(n), "plain", [`#${n}`])),
        ...notes.map((x) => line(x.text, x.warn ? "warn" : "plain", x.refs)),
    ];
    if (lines.length === 0) {
        return { key: "left", question: "What's left?", answer: "Nothing", tone: "ok", sub: "", lines };
    }
    // a warn note is the user's to act on, not a follow-up the initiative left
    const count = deferred.length + notes.filter((x) => !x.warn).length;
    if (open.length > 0) {
        return {
            key: "left",
            question: "What's left?",
            answer: `${plural(open.length, "chunk")} open`,
            tone: "plain",
            sub: count > 0 ? plural(count, "follow-up") : (notes[0]?.text ?? ""),
            lines,
        };
    }
    return {
        key: "left",
        question: "What's left?",
        answer: plural(count, "follow-up"),
        tone: count === 0 ? "warn" : "plain",
        sub: notes[0]?.text ?? "deferred, out of scope",
        lines,
    };
}

function topLabel(g: EffortChangeGroup, sub: EffortChangeSub): string {
    const prefix = g.name === ROOT_GROUP ? "" : g.name;
    const isFile = (g.paths ?? []).includes(prefix + sub.name);
    return sub.files === 0 || isFile ? sub.name : `${sub.name} ${sub.files}`;
}

function changesOf(map: ChangeMapState): ReportChanges {
    if (map.kind !== "ok") {
        return map;
    }
    const groups = (map.map.groups ?? []).map((g, k) => ({
        name: g.name,
        color: k % AREA_COLORS,
        code: g.code,
        test: g.test,
        split: [g.code ? `${g.code} code` : "", g.test ? `${g.test} test` : ""].filter(Boolean).join(" · "),
        add: num(g.add),
        del: num(g.del),
        top: (g.top ?? []).map((s) => topLabel(g, s)),
        paths: g.paths ?? [],
    }));
    return { kind: "ok", map: map.map, groups };
}

function footerOf(a: EffortAutonomy, map: ChangeMapState): ConductorReport["footer"] {
    if (a.landing === MAIN) {
        const commits = map.kind === "ok" ? ` · ${plural(map.map.commits, "commit")}` : "";
        return { landing: `landed on main${commits}`, canMerge: false, mergePrimary: false, landed: true };
    }
    const branch = a.branch ?? "";
    if (a.merge?.state === LANDED || a.state === DONE_STATE) {
        return { landing: `merged ${branch} → main`, canMerge: false, mergePrimary: false, landed: true };
    }
    const held = a.merge?.state === HELD ? ` · held: ${a.merge.reason ?? ""}` : "";
    return { landing: `${branch} → main${held}`, canMerge: true, mergePrimary: !a.nocommits, landed: false };
}

// a main landing whose runs recorded no commits comes back with no range to compare
export function hasRange(map: EffortChangeMap): boolean {
    return !!map.base && !!map.head;
}

export function conductorReport(i: { effort: Effort; map: ChangeMapState; now: number }): ConductorReport | null {
    const e = i.effort;
    const a = e.autonomy;
    const d = a?.reportdata;
    if (a == null || d == null) {
        return null;
    }
    const refs = e.chunks.flatMap((ch) => ch.workrefs ?? []);
    const names = new Map((d.chunks ?? []).map((x) => [x.n, x.name]));
    const finished = d.ts || i.now;
    const c: Ctx = {
        e,
        d: { ...d, done: d.done ?? [] },
        map: i.map,
        runs: new Set(refs.map(runIdOf).filter((x) => x != null)).size,
        // a closed worker leaves its chunk (conductor.go detachWorker), but its start stays on the initiative
        workers: new Set([
            ...refs.map(agentIdOf).filter((x) => x != null),
            ...workerStarts(e.events ?? []).map((w) => w.tabId),
        ]).size,
        duration: a.handoffts ? finished - a.handoffts : null,
        nameOf: (n) => names.get(n) ?? e.chunks[n - 1]?.label ?? `#${n}`,
    };
    return {
        header: {
            title: e.title,
            badge: a.state === DONE_STATE ? "done" : "review",
            summary: a.summary ?? "",
            meta: `Finished ${eventTime(finished, i.now)}` + (c.duration != null ? ` · ${fmtGap(c.duration)}` : ""),
            report: a.report ?? null,
        },
        questions: [asked(c), landed(c), decided(c), couldBreak(c), took(c), left(c)],
        guards: (d.guards ?? []).map((g) => ({
            risk: g.clause,
            text: g.guard,
            tone: g.status === GUARD_OK ? "ok" : "warn",
            refs: refsOf(g.refs),
        })),
        changes: changesOf(i.map),
        footer: footerOf(a, i.map),
    };
}
