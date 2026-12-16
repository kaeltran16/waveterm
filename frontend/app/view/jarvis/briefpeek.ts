// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What the record peek says: what is running against a record, what you set it to, and its decision log.
// The peek is a record's only home (openref.ts openRecordPeek), so the log is shown and added to here.
//
// Pure: DossierDetail + the runs attributed to it + the fleet rollup in, strings and rows out. Every
// number here is derived from the rows beneath it (invariant 5), and nothing claims a reading the record
// does not carry (invariant 7) — see updatedLabel.

import { runTitle as runName } from "@/app/view/agents/runlineage";
import { runFacts, runUnfinished, runWord, type WordTone } from "@/app/view/agents/statuswords";
import type { RunRead } from "./briefrows";
import { headline, kilo } from "./effortfeed";
import { fleetCountsLine, type RecordFleet } from "./fleetscope";
import { ageLabel } from "./recallderive";
import { runRow } from "./recordrunrow";
import { runTitle } from "./runreport";
import { allowedTransitions, isTerminalTransition } from "./tasksderive";

export interface PeekStatusRow {
    status: string;
    label: string;
    note: string;
    // the row naming the status the record is already in: marked, and inert. A control that does nothing
    // dressed as one that does is the same lie as a label dressed as a control (invariant 4).
    current: boolean;
    terminal: boolean;
}

export interface PeekRunRow {
    runId: string;
    shortId: string;
    headline: string;
    meta: string;
    state: string;
    tone: WordTone;
}

export interface RecordPeek {
    title: string;
    // the record has no objective, so the title is its id: drawn in mono, as an id rather than a sentence
    titleIsId: boolean;
    // NOT the mockup's freshness word. A DossierDetail carries no freshness reading of any kind — no
    // gardener flag, no verification timestamp — so printing one would assert a check nobody ran, which is
    // the fabrication the Drew band's `unverified` exists to prevent. The record's own updated stamp is
    // what this slot can honestly say.
    updatedLabel: string;
    statusLabel: string;
    statusRows: PeekStatusRow[];
    // null when the objective is one sentence: the title already says all of it
    body: string | null;
    // the body is the stated absence, not content: drawn muted
    bodyIsAbsence: boolean;
    // the link that opens a clamped body, or null when the body is short enough to show whole
    bodyMore: string | null;
    fleetMeta: string;
    runs: PeekRunRow[];
    // the scope read has not landed: the rows draw as skeletons, and nothing is claimed absent yet
    runsLoading: boolean;
    // absence is a written sentence, never an empty frame (invariant 3); null while loading or when there are runs
    runsAbsent: string | null;
    // the label of the footer toggle that shows the record's decision log
    logLine: string;
}

// What each status changes about where the record turns up. Deliberately about listing and focus rather
// than about the queue: status does not filter what reaches you — `listDossiers` (the focus-target list) is
// active|paused only, and the palette sorts archived last, and that is the whole of its effect.
const STATUS_NOTE: Record<string, string> = {
    active: "The default. Offered as a focus target, listed under Active.",
    paused: "Still live, just not now. Still offered as a focus target, listed under Paused.",
    completed: "The work is done. Listed under Done, no longer offered as a focus target.",
    archived: "Out of the way. Reachable only through the palette, sorted last.",
};

const STATUS_ORDER = ["active", "paused", "completed", "archived"];

// past this many characters the body is clamped behind a link to the rest; 20 of the user's records cross it
const BODY_CLAMP_CHARS = 400;

const BODY_ABSENT = "This record states no objective yet.";

const RUNS_ABSENT = "No session has ever been attributed to this record.";

// statusPickerRows is the current status as a marked inert row, plus one control per legal transition. The
// mockup draws four fixed rows; allowedTransitions forbids paused-from-completed, so a fixed four would
// render a button that cannot do anything. An unknown stored status yields transitions but no current row,
// which is the honest reading of a value this build does not have a note for.
export function statusPickerRows(status: string): PeekStatusRow[] {
    const legal = new Set(allowedTransitions(status));
    const rows: PeekStatusRow[] = [];
    for (const s of STATUS_ORDER) {
        const current = s === status;
        if (!current && !legal.has(s)) {
            continue;
        }
        rows.push({
            status: s,
            label: s.charAt(0).toUpperCase() + s.slice(1),
            note: STATUS_NOTE[s] ?? "",
            current,
            terminal: isTerminalTransition(s),
        });
    }
    return rows;
}

export interface ObjectiveParts {
    headline: string;
    // what the objective says past its headline: null when the headline is all of it
    body: string | null;
    // the link that opens a clamped body, or null when the body is short enough to show whole
    bodyMore: string | null;
}

// objectiveParts is the one rule for how an objective is shortened: its first sentence as the headline, and
// the rest as the body, so a host that prints both never says the first sentence twice. A headline that had to
// cut its sentence says only part of it, so then the body is the whole objective. An empty objective is the
// caller's case: each host states that absence its own way.
export function objectiveParts(objective: string): ObjectiveParts {
    const text = objective.trim();
    const head = headline(text);
    let body: string | null = text;
    if (text.startsWith(head)) {
        const rest = text.slice(head.length).trim();
        body = rest === "" ? null : rest;
    }
    return { headline: head, body, bodyMore: body != null ? clampLink(body) : null };
}

function clampLink(body: string): string | null {
    return body.length > BODY_CLAMP_CHARS ? `Show the full objective · ${kilo(body.length)}` : null;
}

export function statusConfirmCopy(status: string): { title: string; body: string } {
    return {
        title: `Mark this record ${status}?`,
        body: `This sets the record's status to "${status}". You can reactivate it later.`,
    };
}

// A record captured from a run carries that run's goal as its objective (jarviscapture), so the run's report
// names the record better than any cut of the objective. runs is undefined while the scope read is in flight.
export function recordTitle(
    objective: string,
    runs: Pick<Run, "goal" | "evidence">[] | undefined
): { title: string; fromRun: boolean } {
    const text = objective.trim();
    const origin = (runs ?? []).find((r) => (r.goal ?? "").trim() === text);
    if (origin != null) {
        return { title: runTitle(origin.goal, origin.evidence?.summary ?? ""), fromRun: true };
    }
    return { title: objectiveParts(text).headline, fromRun: false };
}

// a title taken from a run no longer says the objective's lead sentence, so then the body is all of it
function peekBody(
    detail: DossierDetail,
    titleFromRun: boolean
): { body: string | null; bodyIsAbsence: boolean; bodyMore: string | null } {
    const objective = detail.objective?.trim() ?? "";
    if (objective === "") {
        const notes = detail.notes?.trim() ?? "";
        if (notes === "") {
            return { body: BODY_ABSENT, bodyIsAbsence: true, bodyMore: null };
        }
        return { body: notes, bodyIsAbsence: false, bodyMore: null };
    }
    if (titleFromRun) {
        return { body: objective, bodyIsAbsence: false, bodyMore: clampLink(objective) };
    }
    const { body, bodyMore } = objectiveParts(objective);
    return { body, bodyIsAbsence: false, bodyMore };
}

function logLine(n: number): string {
    if (n === 0) {
        return "No decisions yet";
    }
    return `${n} decision${n === 1 ? "" : "s"}`;
}

export interface RecordPeekInput {
    detail: DossierDetail;
    // undefined while the record's scope read is in flight: not loaded is not "never attributed"
    runs: Run[] | undefined;
    // what each run still going says of itself now, by id; one that has not loaded says nothing
    reads?: ReadonlyMap<string, RunRead>;
    fleet: RecordFleet;
    // the worker counts the fleet rollup produced; passed in rather than recomputed so the meta line and
    // the roster it describes can never disagree
    counts: { working: number; waiting: number };
    harnesses: HarnessInfo[];
    now: number;
}

export function buildRecordPeek(input: RecordPeekInput): RecordPeek {
    const { detail, runs, reads, fleet, counts, harnesses, now } = input;
    const objective = detail.objective?.trim() ?? "";
    const named = recordTitle(objective, runs);
    return {
        title: objective !== "" ? named.title : detail.id,
        titleIsId: objective === "",
        updatedLabel: detail.updated > 0 ? `updated ${ageLabel(Math.max(0, now - detail.updated))}` : "never updated",
        statusLabel: detail.status ?? "",
        statusRows: statusPickerRows(detail.status ?? ""),
        ...peekBody(detail, objective !== "" && named.fromRun),
        // the record variant of the shared line, so the peek counts workers across channels rather than
        // counting the rows below it — a record's fleet crosses channels by construction (spec §4a fidelity
        // note), and the rows are runs, which is a different number on purpose.
        fleetMeta: fleetCountsLine(counts, 0, fleet),
        runs: (runs ?? []).map((r) => {
            const row = runRow(r, now, harnesses);
            const read = reads?.get(r.id);
            const word = read?.word ?? (runUnfinished(r) ? null : runWord(runFacts(r)));
            return {
                runId: r.id,
                shortId: row.shortId,
                headline: read?.title ?? runName(r, undefined),
                meta: row.meta.join(" · "),
                state: word?.text ?? "",
                tone: word?.tone ?? "muted",
            };
        }),
        runsLoading: runs == null,
        runsAbsent: runs != null && runs.length === 0 ? RUNS_ABSENT : null,
        logLine: logLine(detail.decisions?.length ?? 0),
    };
}
