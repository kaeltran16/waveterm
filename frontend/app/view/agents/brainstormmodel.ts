// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Pure: everything the brainstorm pane, tree, popup, roster and approve flow derive from the agent's
// brainstorm.json. The agent writes the file; Arc only reads it and types one line back.

import type { NewRunPrefill } from "@/app/view/jarvis/newrun";
import { turnOpen, type AgentVM } from "./agentsviewmodel";
import { canvasDir, canvasProjectDir, join } from "./canvasmodel";

export const BRAINSTORM_POLL_MS = 3000;
export const BUILDER_PART = "builder";

const FILE_VERSION = 1;
const RUN_ID_CHARS = 8;
const PART_STATES = ["yours", "guess", "asked", "open"] as const;

export type PartState = (typeof PART_STATES)[number];
// a note is background the decisions stand on (recon, research, a trade-off write-up): nothing to confirm, so every
// count, gate and confirm leaves it out, whatever state it carries
export type BrainstormPart = {
    id: string;
    title: string;
    state: PartState;
    kind?: "note";
    from?: string;
    gist?: string;
    body: string;
    boards?: string[];
    // throwaway live pages, as paths under the canvas folder
    spikes?: string[];
    was?: string;
    why?: string;
};
// an answer the agent offers; pick marks the one it recommends, pros and cons are its reasons for and against, boards
// are the mockups (file names under the canvas's project/) and spikes the live pages (as on a part) showing this answer
export type AnswerOption = {
    label: string;
    detail: string;
    pick?: boolean;
    pros?: string[];
    cons?: string[];
    boards?: string[];
    spikes?: string[];
};
// what the agent lists for the judge on an approach question: facts only, no odds or pick; boards and spikes show the
// approach, as on an option
export type Approach = { name: string; description: string; facts: string[]; boards?: string[]; spikes?: string[] };
// Arc's account of the judge's work: what it added and dropped, or why it failed and left the agent's options standing
export type JudgeRecord =
    | { kind: "weighed"; added: string[]; dropped: { name: string; reason: string }[] }
    | { kind: "failed"; reason: string };
// read is the one-line comparison of the options: the judge's on a weighed question, else the agent's
export type BrainstormQuestion = {
    n: number;
    text: string;
    part: string;
    why?: string;
    read?: string;
    options?: AnswerOption[];
    approaches?: Approach[];
    judge?: JudgeRecord;
};
// picked is the option's index, absent when the answer was typed in the user's own words. A superseded question was
// dropped after pushback, unanswered: part is the part it was asked for, which stays open
export type HistoryEntry = {
    kind: "question" | "recon";
    n?: number;
    q: string;
    // why the question was asked, kept so the rail can show it again
    why?: string;
    a: string;
    into: string[];
    options?: AnswerOption[];
    picked?: number;
    part?: string;
    superseded?: true;
    judge?: JudgeRecord;
};
// a question the builder check left for the user. into is every decision its answer changed; label is the rail's
// short line for it, the full q when absent
export type BuilderQuestion = {
    q: string;
    label?: string;
    why?: string;
    a?: string;
    into?: string[];
    part?: string;
    options?: AnswerOption[];
};
export type BuilderCall = { text: string; part?: string };
export type BuilderCheck = { yours: BuilderQuestion[]; calls: BuilderCall[]; answered: string[]; touched?: string[] };
// an autonomous initiative's kickoff, written by its conductor; landing is null until the landing question is answered
export type KickoffLanding = "branch" | "main";
export type Kickoff = {
    effort: string;
    done: string;
    notdoing: string;
    failedif: string;
    landing: KickoffLanding | null;
};
export type BrainstormFile = {
    v: 1;
    title: string;
    spec: string;
    canvas?: string;
    question: BrainstormQuestion | null;
    working: string | null;
    parts: BrainstormPart[];
    history: HistoryEntry[];
    done: boolean;
    check: BuilderCheck | null;
    run: string | null;
    compacted?: number;
    kickoff?: Kickoff;
    // Arc's, never the agent's: the tab's judge record says the judge is weighing, set only by shownFile
    judging?: true;
};
export type ParseResult = { ok: true; file: BrainstormFile } | { ok: false; error: string };

type Rec = Record<string, unknown>;

function isRecord(v: unknown): v is Rec {
    return v != null && typeof v === "object" && !Array.isArray(v);
}

function str(v: unknown): string | undefined {
    return typeof v === "string" ? v : undefined;
}

// a string with something in it: the agent writes "" where it means unset, and every reader tests != null
function filled(v: unknown): string | undefined {
    const s = str(v);
    return s != null && s.trim() !== "" ? s : undefined;
}

function strings(v: unknown): string[] {
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
}

function lines(v: unknown): string[] {
    return strings(v).filter((s) => s.trim() !== "");
}

// a path under the canvas folder, with / between its segments; anything that could leave the folder is dropped
function spikePaths(v: unknown): string[] {
    return strings(v)
        .map((s) =>
            s
                .trim()
                .replace(/\\/g, "/")
                .replace(/^(\.\/)+/, "")
        )
        .filter((s) => s !== "" && !s.startsWith("/") && !/^[a-z]:/i.test(s) && !s.split("/").includes(".."));
}

class FieldError extends Error {}

function parsePart(raw: unknown, i: number): BrainstormPart {
    if (!isRecord(raw) || typeof raw.id !== "string" || raw.id === "") {
        throw new FieldError(`parts[${i}] has no id`);
    }
    const id = raw.id;
    const note = raw.kind === "note";
    const known = PART_STATES.includes(raw.state as PartState);
    if (!note && !known) {
        throw new FieldError(`part "${id}" has an unknown state "${String(raw.state)}"`);
    }
    const boards = strings(raw.boards);
    const spikes = spikePaths(raw.spikes);
    return {
        id,
        title: str(raw.title) ?? id,
        state: known ? (raw.state as PartState) : "yours",
        ...(note ? { kind: "note" as const } : {}),
        body: str(raw.body) ?? "",
        ...(str(raw.from) != null ? { from: str(raw.from) } : {}),
        ...(str(raw.gist) ? { gist: str(raw.gist) } : {}),
        ...(boards.length > 0 ? { boards } : {}),
        ...(spikes.length > 0 ? { spikes } : {}),
        ...(str(raw.was) != null ? { was: str(raw.was) } : {}),
        ...(str(raw.why) != null ? { why: str(raw.why) } : {}),
    };
}

function hasLabel(o: unknown): o is Rec {
    return isRecord(o) && typeof o.label === "string" && o.label.trim() !== "";
}

// the agent's picked index counts its options as written, so it moves down by each label-less one parseOptions drops
// before it; one naming a dropped or missing option reads as an answer in the user's own words
function parsePicked(rawOptions: unknown, picked: unknown): number | null {
    if (!Array.isArray(rawOptions) || !Number.isInteger(picked)) {
        return null;
    }
    const i = picked as number;
    return i >= 0 && hasLabel(rawOptions[i]) ? rawOptions.slice(0, i).filter(hasLabel).length : null;
}

// an option with no label is dropped, not an error: the question still reads with the rest and the answer box
function parseOptions(raw: unknown): AnswerOption[] {
    return (Array.isArray(raw) ? raw : []).filter(hasLabel).map((o) => {
        const pros = lines(o.pros);
        const cons = lines(o.cons);
        const boards = [...new Set(lines(o.boards))];
        const spikes = [...new Set(spikePaths(o.spikes))];
        return {
            label: o.label as string,
            detail: str(o.detail) ?? "",
            ...(o.pick === true ? { pick: true } : {}),
            ...(pros.length > 0 ? { pros } : {}),
            ...(cons.length > 0 ? { cons } : {}),
            ...(boards.length > 0 ? { boards } : {}),
            ...(spikes.length > 0 ? { spikes } : {}),
        };
    });
}

// an approach with no name is dropped, as the server leaves it out of the five it counts
function parseApproaches(raw: unknown): Approach[] {
    return (Array.isArray(raw) ? raw : [])
        .filter((a): a is Rec => isRecord(a) && typeof a.name === "string" && a.name.trim() !== "")
        .map((a) => {
            const boards = [...new Set(lines(a.boards))];
            const spikes = [...new Set(spikePaths(a.spikes))];
            return {
                name: a.name as string,
                description: str(a.description) ?? "",
                facts: lines(a.facts),
                ...(boards.length > 0 ? { boards } : {}),
                ...(spikes.length > 0 ? { spikes } : {}),
            };
        });
}

// a judge of any other shape is no record, so the question draws as the agent wrote it. dropped may be absent: a
// judge that dropped nothing can leave it out
function parseJudge(raw: unknown): JudgeRecord | null {
    if (!isRecord(raw)) {
        return null;
    }
    if (typeof raw.failed === "string" && raw.failed.trim() !== "") {
        return { kind: "failed", reason: raw.failed };
    }
    if (!Array.isArray(raw.added) || (raw.dropped != null && !Array.isArray(raw.dropped))) {
        return null;
    }
    const dropped = (Array.isArray(raw.dropped) ? raw.dropped : [])
        .filter((d): d is Rec => isRecord(d) && typeof d.name === "string" && d.name.trim() !== "")
        .map((d) => ({ name: d.name as string, reason: str(d.reason) ?? "" }));
    return { kind: "weighed", added: lines(raw.added), dropped };
}

function parseQuestion(raw: unknown): BrainstormQuestion | null {
    if (raw == null) {
        return null;
    }
    if (!isRecord(raw) || typeof raw.n !== "number" || typeof raw.text !== "string") {
        throw new FieldError("question needs a numeric n and a text");
    }
    const options = parseOptions(raw.options);
    const approaches = parseApproaches(raw.approaches);
    const judge = parseJudge(raw.judge);
    return {
        n: raw.n,
        text: raw.text,
        part: str(raw.part) ?? "",
        ...(str(raw.why) ? { why: str(raw.why) } : {}),
        ...(str(raw.read) ? { read: str(raw.read) } : {}),
        ...(options.length > 0 ? { options } : {}),
        ...(approaches.length > 0 ? { approaches } : {}),
        ...(judge != null ? { judge } : {}),
    };
}

function parseHistory(raw: unknown): HistoryEntry[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw.filter(isRecord).map((h) => {
        const options = parseOptions(h.options);
        const picked = parsePicked(h.options, h.picked);
        const recon = h.kind === "recon";
        const judge = parseJudge(h.judge);
        return {
            kind: recon ? "recon" : "question",
            ...(typeof h.n === "number" ? { n: h.n } : {}),
            q: str(h.q) ?? "",
            ...(str(h.why) ? { why: str(h.why) } : {}),
            a: str(h.a) ?? "",
            into: strings(h.into),
            ...(options.length > 0 ? { options } : {}),
            ...(picked != null ? { picked } : {}),
            ...(str(h.part) ? { part: str(h.part) } : {}),
            ...(!recon && h.superseded === true ? { superseded: true as const } : {}),
            ...(judge != null ? { judge } : {}),
        };
    });
}

function parseCheck(raw: unknown): BuilderCheck | null {
    if (raw == null) {
        return null;
    }
    if (!isRecord(raw)) {
        throw new FieldError("check must be an object");
    }
    const yours = (Array.isArray(raw.yours) ? raw.yours : []).filter(isRecord).map((y): BuilderQuestion => {
        // a file written before into became a list names its one part as a string
        const into = lines(typeof y.into === "string" ? [y.into] : y.into);
        const options = parseOptions(y.options);
        return {
            q: str(y.q) ?? "",
            ...(str(y.label) ? { label: str(y.label) } : {}),
            ...(str(y.why) != null ? { why: str(y.why) } : {}),
            ...(filled(y.a) != null ? { a: filled(y.a) } : {}),
            ...(into.length > 0 ? { into } : {}),
            ...(str(y.part) ? { part: str(y.part) } : {}),
            ...(options.length > 0 ? { options } : {}),
        };
    });
    const calls: BuilderCall[] = [];
    for (const c of Array.isArray(raw.calls) ? raw.calls : []) {
        if (typeof c === "string") {
            calls.push({ text: c });
        } else if (isRecord(c) && typeof c.text === "string") {
            calls.push({ text: c.text, ...(str(c.part) != null ? { part: str(c.part) } : {}) });
        }
    }
    return {
        yours,
        calls,
        answered: strings(raw.answered),
        ...(Array.isArray(raw.touched) ? { touched: strings(raw.touched) } : {}),
    };
}

const LANDINGS: readonly KickoffLanding[] = ["branch", "main"];

// without an effort there is no initiative to hand off to; any landing but the two reads as not yet answered
function parseKickoff(raw: unknown): Kickoff | undefined {
    if (raw == null) {
        return undefined;
    }
    if (!isRecord(raw)) {
        throw new FieldError("kickoff must be an object");
    }
    const effort = filled(raw.effort);
    if (effort == null) {
        throw new FieldError("kickoff has no effort");
    }
    return {
        effort,
        done: str(raw.done) ?? "",
        notdoing: str(raw.notdoing) ?? "",
        failedif: str(raw.failedif) ?? "",
        landing: LANDINGS.includes(raw.landing as KickoffLanding) ? (raw.landing as KickoffLanding) : null,
    };
}

// once an answer picks one option, the mockups only the others showed are out of the design: the agent keeps them on
// the part (its boards stay the full set), so they are dropped here. An answer in the user's own words drops nothing
function withoutPassedOver(parts: BrainstormPart[], history: HistoryEntry[]): BrainstormPart[] {
    const answered = history.filter((h) => h.picked != null && h.options != null && !h.superseded);
    const mockups = (o: AnswerOption) => [...(o.boards ?? []), ...(o.spikes ?? [])];
    const keep = new Set(answered.flatMap((h) => mockups(h.options[h.picked])));
    const drop = new Set(
        answered
            .flatMap((h) => h.options.filter((_, i) => i !== h.picked))
            .flatMap(mockups)
            .filter((m) => !keep.has(m))
    );
    if (drop.size === 0) {
        return parts;
    }
    return parts.map(({ boards = [], spikes = [], ...rest }) => {
        const b = boards.filter((x) => !drop.has(x));
        const s = spikes.filter((x) => !drop.has(x));
        return { ...rest, ...(b.length > 0 ? { boards: b } : {}), ...(s.length > 0 ? { spikes: s } : {}) };
    });
}

function buildFile(j: Rec): BrainstormFile {
    if (j.v !== FILE_VERSION) {
        throw new FieldError(
            `unsupported brainstorm.json version ${String(j.v)}; this Arc reads version ${FILE_VERSION}`
        );
    }
    if (typeof j.title !== "string") {
        throw new FieldError("brainstorm.json has no title");
    }
    if (!Array.isArray(j.parts)) {
        throw new FieldError("brainstorm.json has no parts array");
    }
    const parts = j.parts.map(parsePart);
    const seen = new Set<string>();
    for (const p of parts) {
        if (seen.has(p.id)) {
            throw new FieldError(`duplicate part id "${p.id}"`);
        }
        seen.add(p.id);
    }
    const history = parseHistory(j.history);
    const kickoff = parseKickoff(j.kickoff);
    return {
        v: FILE_VERSION,
        title: j.title,
        spec: str(j.spec) ?? "",
        ...(str(j.canvas) ? { canvas: str(j.canvas) } : {}),
        question: parseQuestion(j.question),
        working: filled(j.working) ?? null,
        parts: withoutPassedOver(parts, history),
        history,
        done: j.done === true,
        check: parseCheck(j.check),
        run: filled(j.run) ?? null,
        ...(typeof j.compacted === "number" ? { compacted: j.compacted } : {}),
        ...(kickoff != null ? { kickoff } : {}),
    };
}

export function parseBrainstorm(text: string): ParseResult {
    let json: unknown;
    try {
        json = JSON.parse(text);
    } catch (e) {
        return { ok: false, error: `brainstorm.json is not valid JSON: ${(e as Error).message}` };
    }
    if (!isRecord(json)) {
        return { ok: false, error: "brainstorm.json is not a JSON object" };
    }
    try {
        return { ok: true, file: buildFile(json) };
    } catch (e) {
        if (e instanceof FieldError) {
            return { ok: false, error: e.message };
        }
        throw e;
    }
}

// one file spelled two ways: a project registered as C:/x and a terminal's C:\x, on a case-blind file system
export function samePath(a: string, b: string): boolean {
    const key = (p: string) => p.replace(/[\\/]+/g, "/").toLowerCase();
    return key(a) === key(b);
}

export function brainstormsDir(cwd: string): string {
    return join(cwd, ".superpowers", "brainstorm");
}

export function brainstormFilePath(cwd: string, topic: string): string {
    return join(brainstormsDir(cwd), topic, "brainstorm.json");
}

const BRAINSTORM_PATH = /^(.+?)[\\/]\.superpowers[\\/]brainstorm[\\/]([^\\/]+)[\\/]brainstorm\.json$/i;

export function parseBrainstormPath(path: string): { cwd: string; topic: string } | null {
    const m = BRAINSTORM_PATH.exec(path);
    return m ? { cwd: m[1], topic: m[2] } : null;
}

export function isNote(p: BrainstormPart): boolean {
    return p.kind === "note";
}

export function brainstormCounts(f: BrainstormFile): { yours: number; guesses: number; open: number } {
    const n = (...states: PartState[]) => decisionParts(f).filter((p) => states.includes(p.state)).length;
    return { yours: n("yours"), guesses: n("guess"), open: n("asked", "open") };
}

// a question still open (one about no part can come after done) waits for its answer first. A kickoff settles intent,
// not a design a run builds, so it is never checked
export function canCheck(f: BrainstormFile): boolean {
    const parts = decisionParts(f);
    return (
        f.kickoff == null && f.done && f.question == null && parts.length > 0 && parts.every((p) => p.state === "yours")
    );
}

// a done kickoff goes straight to its approve bar, whose Hand off replaces the builder check and the run
export function kickoffReady(f: BrainstormFile): boolean {
    return f.kickoff != null && f.done && f.question == null && f.run == null;
}

const AGENT = "Agent’s";
const JUDGE = "Judge’s";
const CONDUCTOR = "Conductor’s";
export const AGENT_PICK = `${AGENT} pick`;
export const JUDGE_PICK = `${JUDGE} pick`;
export const CONDUCTOR_PICK = `${CONDUCTOR} pick`;

// whose a question's read and marked option are: the judge's when it weighed the question, else the conductor's on a
// kickoff
export function pickOwner(judged: boolean, kickoff: boolean): string {
    return judged ? JUDGE : kickoff ? CONDUCTOR : AGENT;
}

export function pickLabel(judged: boolean, kickoff: boolean): string {
    return `${pickOwner(judged, kickoff)} pick`;
}

const LANDING_ROW: Record<KickoffLanding, string> = {
    branch: "The initiative branch, merged once at the end.",
    main: "Main, each chunk as it lands.",
};
export const LANDING_LINE: Record<KickoffLanding, string> = {
    branch: "lands on the initiative branch",
    main: "lands on main",
};
const NO_LANDING = "not chosen yet";

// the four lines over the kickoff's approve bar
export function kickoffRows(k: Kickoff): { label: string; text: string }[] {
    return [
        { label: "Done when", text: k.done },
        { label: "Not doing", text: k.notdoing },
        { label: "Failed if", text: k.failedif },
        { label: "Lands on", text: k.landing != null ? LANDING_ROW[k.landing] : capitalize(NO_LANDING) },
    ];
}

// the approve bar's line: the project, who takes it over, and where the work lands
export function kickoffLine(project: string, landing: KickoffLanding | null): string {
    return `${project} · conductor · ${landing != null ? LANDING_LINE[landing] : `landing ${NO_LANDING}`}`;
}

export function handoffData(k: Kickoff): CommandEffortAutoData {
    return {
        effortoid: k.effort,
        action: "handoff",
        landing: k.landing ?? undefined,
        done: k.done,
        notdoing: k.notdoing,
        failedif: k.failedif,
    };
}

// a line Arc sent, which the agent has not answered yet: modifiedMs is the file's when it was sent. An answer closes
// the question, a check hands the design to a builder (its send time outlives the line, sentCheckAt), any other line
// is a change. judged is the judge's result, which Arc delivers itself (terminalAnswer)
export type SentKind = "answer" | "check" | "line" | "judged";
// picks are the ones the line carried: their parts read as picked until the agent has taken it
export type SentLine = { at: number; modifiedMs: number | null; kind: SentKind; picks?: Picks };

export function sentKind(a: BrainstormAction): SentKind {
    return a.kind === "answer" || a.kind === "check" ? a.kind : "line";
}

const PENDING_ANSWER = "Writing up your answer.";
const PENDING_CHECK = "A builder is reading the design.";
const PENDING_LINE = "Taking in your change.";
const PENDING_JUDGED = "Taking in the judge’s result.";

// the agent has taken a line delivered at `at` once its turn ends after it, or its file changed while it is not at
// work. A write mid-turn settles nothing: a line sent before that turn ends would join it, not start the next
function lineTaken(
    at: number,
    written: boolean,
    agent: Pick<AgentVM, "state" | "idleSince" | "midTurn"> | undefined
): boolean {
    const turnEnded = agent?.state === "idle" && agent.idleSince != null && agent.idleSince > at;
    return turnEnded || (written && (agent == null || !turnOpen(agent)));
}

export function settleSent(
    sent: SentLine | null,
    modifiedMs: number | null,
    agent: Pick<AgentVM, "state" | "idleSince" | "midTurn"> | undefined
): SentLine | null {
    if (sent == null) {
        return null;
    }
    return lineTaken(sent.at, modifiedMs !== sent.modifiedMs, agent) ? null : sent;
}

// Arc's record of the builder check, from the agent's tab meta (brainstorm:check*); only the server writes it
export type BuilderCheckRecord = {
    state: "reading" | "answered" | "failed" | "stopped";
    ts: number;
    runId?: string;
    reason?: string;
};

// a pending check is the builder reading, then the agent taking in the builder's questions
export type BuilderCheckView =
    | { kind: "none" }
    | { kind: "pending"; stage: "reading" | "taking-in"; text: string }
    | { kind: "failed"; reason: string };

const CHECK_TAKING_IN = "Taking in the builder's questions.";
const CHECK_NOT_STARTED = "The agent ended its turn without starting the builder check.";

// the send time of the last `brainstorm: check`, kept once the agent has taken it (settled), until a record newer
// than it says the check started
export function nextSentCheckAt(
    prev: number | null,
    sent: SentLine | null,
    settled: SentLine | null,
    record: BuilderCheckRecord | undefined
): number | null {
    const at = sent?.kind === "check" && settled == null ? sent.at : prev;
    return at != null && record != null && record.ts >= at ? null : at;
}

// whether the agent has taken in the answered check's questions: its turn ended after the delivery, or the file was
// written since and the agent is not working, or a turn started after that write (a later turn, not the taking in)
function checkTaken(
    record: BuilderCheckRecord,
    modifiedMs: number | null,
    agent: Pick<AgentVM, "state" | "idleSince"> | undefined,
    turnStartMs: number | undefined
): boolean {
    const written = modifiedMs != null && modifiedMs > record.ts;
    const laterTurn = written && turnStartMs != null && turnStartMs > modifiedMs;
    return laterTurn || lineTaken(record.ts, written, agent);
}

// the answered record's ts once its questions were taken in, kept: a later turn that writes the file itself moves the
// last write past its own start, which would otherwise read as the taking in again
export function nextCheckTakenTs(
    prev: number | null,
    record: BuilderCheckRecord | undefined,
    modifiedMs: number | null,
    agent: Pick<AgentVM, "state" | "idleSince"> | undefined,
    turnStartMs: number | undefined
): number | null {
    if (record?.state !== "answered") {
        return null;
    }
    return prev === record.ts || checkTaken(record, modifiedMs, agent, turnStartMs) ? record.ts : null;
}

// the builder check as the pane shows it. Once the agent takes the delivered questions the record is inert and the
// file's check drives the view; a failure shows only while the file has no check. turnStartMs is when the agent's
// current turn started: one that started after the agent wrote the questions in is a later turn, not the taking in.
// takenTs is nextCheckTakenTs as the poller keeps it
export function builderCheckView(
    record: BuilderCheckRecord | undefined,
    sentCheckAt: number | null,
    f: BrainstormFile | null,
    modifiedMs: number | null,
    agent: Pick<AgentVM, "state" | "idleSince"> | undefined,
    turnStartMs?: number,
    takenTs: number | null = null
): BuilderCheckView {
    const unchecked = f?.check == null;
    if (sentCheckAt != null && (record == null || record.ts < sentCheckAt)) {
        return unchecked ? { kind: "failed", reason: CHECK_NOT_STARTED } : { kind: "none" };
    }
    if (record?.state === "reading") {
        return { kind: "pending", stage: "reading", text: PENDING_CHECK };
    }
    if (record?.state === "answered") {
        const taken = takenTs === record.ts || checkTaken(record, modifiedMs, agent, turnStartMs);
        return taken ? { kind: "none" } : { kind: "pending", stage: "taking-in", text: CHECK_TAKING_IN };
    }
    if (record?.state === "failed" && unchecked) {
        return { kind: "failed", reason: record.reason ?? "" };
    }
    return { kind: "none" };
}

// an answer typed in the terminal never passes through Arc: a turn that started after the file last asked is one,
// pending like a sent answer until that turn ends. A turn that wrote the question itself started before the write.
// The judge's result, delivered after that write, starts such a turn too: it is the agent taking that result in
export function terminalAnswer(
    f: BrainstormFile,
    modifiedMs: number | null,
    agent: Pick<AgentVM, "state" | "brainstormJudge" | "midTurn"> | undefined,
    turnStartMs: number | undefined
): SentLine | null {
    if (f.question == null || agent == null || !turnOpen(agent) || modifiedMs == null || turnStartMs == null) {
        return null;
    }
    if (turnStartMs <= modifiedMs) {
        return null;
    }
    const judge = agent.brainstormJudge;
    const delivered = (judge?.state === "answered" || judge?.state === "failed") && judge.ts > modifiedMs;
    return { at: turnStartMs, modifiedMs, kind: delivered ? "judged" : "answer" };
}

// the file as Arc shows it: the agent writes once per turn, so while a sent line is pending Arc says the agent is
// writing, as a `working` the file sets itself would. judging is the tab's judge record reading (agent.brainstormJudge)
// A line sent during the judge's wait reads as it does with no `working` at all: the judge's own `working` would
// otherwise hide that Arc sent it. That `working` is read from the file's shape, as the line may have stopped the judge
export function shownFile(f: BrainstormFile, sent: SentLine | null, judging: boolean): BrainstormFile {
    const marked = (f.judging === true) === judging ? f : withJudging(f, judging);
    const judgeShaped = f.working != null && (f.question?.approaches?.length ?? 0) > 0;
    if (sent == null || (f.working != null && !judgeShaped)) {
        return marked;
    }
    if (sent.kind === "answer") {
        return { ...marked, working: PENDING_ANSWER, question: null };
    }
    if (sent.kind === "judged") {
        return { ...marked, working: PENDING_JUDGED, question: null };
    }
    return { ...marked, working: sent.kind === "check" ? PENDING_CHECK : PENDING_LINE };
}

function withJudging(f: BrainstormFile, judging: boolean): BrainstormFile {
    const { judging: _, ...rest } = f;
    return judging ? { ...rest, judging: true } : rest;
}

// why a line is not sent, for the file as Arc shows it: a check while the agent is at work, one already underway
// included, would start a second builder
export function sendBlocker(a: BrainstormAction, shown: BrainstormFile | null): string | null {
    return a.kind === "check" && shown?.working != null
        ? "The agent is still working; check with a builder once it is done"
        : null;
}

export function isAsking(f: BrainstormFile): boolean {
    return f.question != null && f.working == null;
}

// what a brainstorm before its run waits on the user for: a question, the builder's or the talk's, or a press only
// the user makes. key tells one wait from the next, so the popup raises each once; line is the tree row's
export type BrainstormWait = { key: string; text: string; reason: string; line: string };

export function brainstormWait(f: BrainstormFile, check: BuilderCheckView): BrainstormWait | null {
    if (f.run != null || f.working != null || check.kind === "pending") {
        return null;
    }
    const q = f.question;
    if (q != null) {
        // a question outside the design (a choice the agent needs to go on) is for no part
        const reason = q.part ? `For “${partTitle(f, q.part)}” · question ${q.n}` : `Question ${q.n}`;
        return { key: `${q.n}`, text: q.text, reason, line: `asking question ${q.n}` };
    }
    const yours = f.check?.yours ?? [];
    const open = yours.findIndex((y) => y.a == null);
    if (open >= 0) {
        const reason = `Builder question ${open + 1} of ${yours.length}`;
        return { key: `check:${open}`, text: yours[open].q, reason, line: "builder asking" };
    }
    if (check.kind === "failed") {
        const text = check.reason || "The builder check did not finish.";
        return { key: "check-failed", text, reason: "Builder check failed", line: "builder check failed" };
    }
    if (f.check != null) {
        const blocker = approveBlocker(f);
        return blocker == null
            ? { key: "approve", text: f.title, reason: "Ready to approve", line: "ready to approve" }
            : { key: "check-review", text: blocker, reason: "Builder check", line: "review before approving" };
    }
    if (kickoffReady(f)) {
        const blocker = approveBlocker(f);
        return blocker == null
            ? { key: "handoff", text: f.title, reason: "Ready to hand off", line: "ready to hand off" }
            : { key: "handoff-blocked", text: blocker, reason: "Kickoff", line: "review before handing off" };
    }
    if (canCheck(f)) {
        const reason = "Ready for the builder check";
        return { key: "ready", text: f.title, reason, line: "ready for the builder check" };
    }
    const guesses = confirmableGuesses(f);
    const changed = decisionParts(f).filter((p) => partView(f, p) === "changed").length;
    const said = [
        guesses > 0 ? `${plural(guesses, "guess", "guesses")} to confirm` : null,
        changed > 0 ? `${plural(changed, "change", "changes")} to review` : null,
    ].filter((s): s is string => s != null);
    if (said.length === 0) {
        return null;
    }
    const line = said.join(", ");
    return { key: `confirm:${line}`, text: reviewHead(f).line, reason: capitalize(line), line };
}

export function asksUser(wait: BrainstormWait | null, agent: Pick<AgentVM, "state" | "atPrompt">): boolean {
    return wait != null && (agent.state === "idle" || agent.atPrompt === true);
}

// the file knows a wait the agent's own status does not: its turn ended on a question or a press that is the user's
export function withBrainstorm(agent: AgentVM, wait: BrainstormWait | null, now: number): AgentVM {
    if (!asksUser(wait, agent)) {
        return agent;
    }
    return {
        ...agent,
        state: "asking",
        activeMs: undefined,
        blockedMs: agent.idleSince != null ? Math.max(0, now - agent.idleSince) : agent.blockedMs,
    };
}

export type TreeLine = { text: string; runId?: string };

// runText is what Arc knows of the brainstorm's run; wait is set only while the agent waits on the user
export function treeLine(f: BrainstormFile, wait: BrainstormWait | null, runText?: string): TreeLine {
    if (f.run != null) {
        return { text: runText ?? `run ${f.run.slice(0, RUN_ID_CHARS)}`, runId: f.run };
    }
    if (wait != null) {
        return { text: wait.line };
    }
    if (f.check != null) {
        return { text: "builder check" };
    }
    if (judgeWait(f, false)) {
        return { text: `judge weighing question ${f.question!.n}` };
    }
    if (f.working === PENDING_JUDGED) {
        return { text: "taking in the judge’s result" };
    }
    // only a closed question means the agent is writing up an answer; a kept one is a change being taken in
    if (f.working != null) {
        return { text: f.question == null ? "writing up your answer" : "working" };
    }
    const guesses = confirmableGuesses(f);
    return { text: guesses > 0 ? `${plural(guesses, "guess", "guesses")} to confirm` : "in progress" };
}

export type BrainstormAction =
    | { kind: "answer"; text: string }
    | { kind: "guess" }
    | { kind: "skip" }
    | { kind: "confirm-all" }
    | { kind: "edit"; part: string; text: string }
    | { kind: "keep-all" }
    // the picks waiting in the pane, on their own
    | { kind: "settle" }
    | { kind: "check" }
    | { kind: "builder-answer"; text: string }
    | { kind: "builder-decide" }
    | { kind: "approved" }
    | { kind: "keep-talking" }
    | { kind: "run"; runId: string };

// a typed line is one line: every run of whitespace, newlines included, becomes one space
function oneLine(text: string): string {
    return text.replace(/\s+/g, " ").trim();
}

export function brainstormLine(a: BrainstormAction): string | null {
    switch (a.kind) {
        case "answer":
            return oneLine(a.text) || null;
        case "edit": {
            const t = oneLine(a.text);
            return t ? `brainstorm: edit ${a.part}: ${t}` : null;
        }
        case "builder-answer": {
            const t = oneLine(a.text);
            return t ? `brainstorm: builder answer: ${t}` : null;
        }
        case "guess":
            return "brainstorm: guess";
        case "skip":
            return "brainstorm: skip questions";
        case "confirm-all":
            return "brainstorm: confirm every guess";
        case "keep-all":
            return "brainstorm: keep every change";
        // its line is the picks', which sendLine writes
        case "settle":
            return null;
        case "builder-decide":
            return "brainstorm: builder decide";
        case "check":
            return "brainstorm: check";
        case "approved":
            return "brainstorm: approved";
        case "keep-talking":
            return "brainstorm: keep talking";
        case "run":
            return `brainstorm: run ${a.runId}`;
    }
}

// a choice on a part, held in the pane until it is sent: keeping or putting back a change, confirming a guess. One line
// then settles them all, so a review costs the agent one turn rather than one per part
export type PartPick = "keep" | "restore" | "confirm";
export type Picks = Record<string, PartPick>;

const PICK_ORDER: PartPick[] = ["keep", "restore", "confirm"];

// the parts a pick settles, in the design's order: what the agent changed after you confirmed it, and its plain guesses
export function pickableParts(f: BrainstormFile): BrainstormPart[] {
    return decisionParts(f).filter((p) => {
        const v = partView(f, p);
        return v === "changed" || v === "guess";
    });
}

// a pick holds only while it fits the part: a change takes keep or restore, a guess confirm. A part the agent has since
// rewritten (made yours, changed again, asked about) drops it
export function livePicks(f: BrainstormFile, picks: Picks): Picks {
    const live: Picks = {};
    for (const p of pickableParts(f)) {
        const k = picks[p.id];
        if (k != null && (partView(f, p) === "changed" ? k !== "confirm" : k === "confirm")) {
            live[p.id] = k;
        }
    }
    return live;
}

// pressing the pick a part already has takes it back
export function togglePick(picks: Picks, part: string, pick: PartPick): Picks {
    if (picks[part] !== pick) {
        return { ...picks, [part]: pick };
    }
    const { [part]: _gone, ...rest } = picks;
    return rest;
}

export type PickCount = { picked: number; open: number };

export function pickCount(f: BrainstormFile, picks: Picks): PickCount {
    const picked = Object.keys(livePicks(f, picks)).length;
    return { picked, open: pickableParts(f).length - picked };
}

// once every part that takes a pick has one there is nothing left to wait for, so the picks go without a Send
export function allPicked(f: BrainstormFile, picks: Picks): boolean {
    const c = pickCount(f, picks);
    return c.picked > 0 && c.open === 0;
}

export function picksLine(c: PickCount): string {
    const ready = `${plural(c.picked, "choice", "choices")} ready to send`;
    return c.open > 0 ? `${ready} · ${plural(c.open, "decision", "decisions")} still to settle` : ready;
}

// `brainstorm: settle keep a, b; restore c; confirm d`, each verb's parts in the design's order
export function settleLine(f: BrainstormFile, picks: Picks): string | null {
    const live = livePicks(f, picks);
    const ids = pickableParts(f).map((p) => p.id);
    const groups = PICK_ORDER.flatMap((k) => {
        const of = ids.filter((id) => live[id] === k);
        return of.length > 0 ? [`${k} ${of.join(", ")}`] : [];
    });
    return groups.length > 0 ? `brainstorm: settle ${groups.join("; ")}` : null;
}

// the picks a line carries: the ones that still fit, less an edit's own part, since the edit says what the user wants
// of that part
export function carriedPicks(a: BrainstormAction, f: BrainstormFile | null, picks: Picks): Picks {
    if (f == null) {
        return {};
    }
    const live = livePicks(f, picks);
    if (a.kind === "edit") {
        delete live[a.part];
    }
    return live;
}

// a line sent while picks wait carries them first, so the agent settles them in the same turn
export function sendLine(a: BrainstormAction, f: BrainstormFile | null, picks: Picks): string | null {
    const own = brainstormLine(a);
    const settle = f != null ? settleLine(f, carriedPicks(a, f, picks)) : null;
    if (a.kind === "settle") {
        return settle;
    }
    if (own == null) {
        return null;
    }
    return settle == null ? own : `${settle}; then: ${own}`;
}

// a part id the file names but does not define shows as the raw id
export function partTitle(f: BrainstormFile, id: string): string {
    return f.parts.find((p) => p.id === id)?.title ?? id;
}

// a part's mockups draw once the brainstorm names its canvas and the canvas is served (base)
export function partBoards(f: BrainstormFile, p: BrainstormPart | undefined, base: string | null): string[] | null {
    return p?.boards != null && p.boards.length > 0 && f.canvas != null && base != null ? p.boards : null;
}

// a part's spikes, like its boards, open once the canvas is named and served
export function partSpikes(f: BrainstormFile, p: BrainstormPart | undefined, base: string | null): string[] | null {
    return p?.spikes != null && p.spikes.length > 0 && f.canvas != null && base != null ? p.spikes : null;
}

// whether a part has anything to open: a review row with nothing else under it still opens for this
export function hasMockups(f: BrainstormFile, p: BrainstormPart | undefined, base: string | null): boolean {
    return partBoards(f, p, base) != null || partSpikes(f, p, base) != null;
}

// a spike is served from the canvas folder itself, where boards are served from its project/ (boardUrl)
export function spikeUrl(base: string, canvas: string, path: string): string {
    return `${base}/${encodeURIComponent(canvas)}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

export type QuestionBoardLayout = {
    // rows[i] is row i's boards to draw: option i's, or approach i's while the judge weighs
    rows: string[][];
    // the asked part's boards that no option names
    shared: string[];
};

function askedPartBoards(f: BrainstormFile): string[] {
    const id = f.question?.part;
    return [...new Set((id ? f.parts.find((x) => x.id === id)?.boards : undefined) ?? [])];
}

// the mockups of each row the pane draws: the approaches while the judge weighs them (judgeWait), else the options
function answerRows(q: BrainstormQuestion, judging: boolean): { boards?: string[]; spikes?: string[] }[] {
    return (judging ? q.approaches : q.options) ?? [];
}

// only an option's own boards put a board in its row; the rest of the asked part's boards are shared. onCanvas is the
// canvas's board names: a board an answer names that is not on disk draws nothing. null when nothing would draw
export function questionBoardLayout(
    f: BrainstormFile,
    base: string | null,
    onCanvas: string[],
    judging = false
): QuestionBoardLayout | null {
    const q = f.question;
    if (q == null || f.canvas == null || base == null) {
        return null;
    }
    const options = answerRows(q, judging);
    const named = new Set(options.flatMap((o) => o.boards ?? []));
    const rows = options.map((o) => [...new Set(o.boards ?? [])].filter((b) => onCanvas.includes(b)));
    const shared = askedPartBoards(f).filter((b) => !named.has(b));
    return rows.every((r) => r.length === 0) && shared.length === 0 ? null : { rows, shared };
}

// the spikes the open question draws, as questionBoardLayout lays out its boards: rows[i] is row i's own, shared the
// asked part's that no row names. null when the canvas is not named and served, or nothing would draw
export function questionSpikes(f: BrainstormFile, base: string | null, judging = false): QuestionBoardLayout | null {
    const q = f.question;
    if (q == null || f.canvas == null || base == null) {
        return null;
    }
    const rows = answerRows(q, judging).map((r) => r.spikes ?? []);
    const named = new Set(rows.flat());
    const id = q.part;
    const shared = [...new Set((id ? f.parts.find((x) => x.id === id)?.spikes : undefined) ?? [])].filter(
        (s) => !named.has(s)
    );
    return rows.every((r) => r.length === 0) && shared.length === 0 ? null : { rows, shared };
}

export type HiddenMockups = { parts: string[]; label: string };

// the parts whose boards or spikes the open question does not draw: while it is open the pane shows only the
// question, so these are reachable only through a link over it. The question draws its rows' own and the asked
// part's (questionBoardLayout, questionSpikes); null when nothing is left behind or nothing would draw
export function hiddenMockups(f: BrainstormFile, base: string | null, judging = false): HiddenMockups | null {
    const q = f.question;
    if (q == null || f.canvas == null || base == null) {
        return null;
    }
    const rows = answerRows(q, judging);
    const asked = f.parts.find((p) => p.id === q.part);
    const shownBoards = new Set([...rows.flatMap((r) => r.boards ?? []), ...(asked?.boards ?? [])]);
    const shownSpikes = new Set([...rows.flatMap((r) => r.spikes ?? []), ...(asked?.spikes ?? [])]);
    const boards = new Set<string>();
    const spikes = new Set<string>();
    const parts = orderedParts(f).filter((p) => {
        const b = (p.boards ?? []).filter((x) => !shownBoards.has(x));
        const s = (p.spikes ?? []).filter((x) => !shownSpikes.has(x));
        b.forEach((x) => boards.add(x));
        s.forEach((x) => spikes.add(x));
        return b.length > 0 || s.length > 0;
    });
    if (parts.length === 0) {
        return null;
    }
    const spikeWord = spikes.size === 1 ? "Live spike" : "Live spikes";
    const boardWord = boards.size === 1 ? "board" : "boards";
    const what =
        spikes.size === 0 ? capitalize(boardWord) : boards.size === 0 ? spikeWord : `${spikeWord} and ${boardWord}`;
    return { parts: parts.map((p) => p.id), label: `${what} in ${plural(parts.length, "part", "parts")}` };
}

export type HistoryRow = {
    // the entry's place in the history: entries only append, so a new one leaves the others' keys alone
    key: string;
    kind: "question" | "recon";
    // a question dropped after pushback: nothing was decided by it
    dropped: boolean;
    label: string;
    q: string;
    // every option the question offered, the picked one and the agent's recommendation marked
    options: { label: string; detail: string; picked: boolean; agentPick: boolean }[];
    // the judge weighed the question, so the marked recommendation is the judge's
    judged: boolean;
    why: string | null;
    // the reasoning toggle has something to show: why it was asked, or an option not picked that says what it is
    reasons: boolean;
    // the answer as said, drawn after the options; null when it was one of them
    answer: string | null;
    // the question offered options and the user answered in their own words instead
    ownWords: boolean;
    into: { id: string; title: string }[];
    // a recon entry added or changed since the user last saw the design
    unseen: boolean;
};

function historyRow(f: BrainstormFile, h: HistoryEntry, i: number, unseen: Unseen): HistoryRow {
    const options = (h.options ?? []).map((o, j) => ({
        label: o.label,
        detail: o.detail,
        picked: j === h.picked,
        agentPick: o.pick === true,
    }));
    const recon = h.kind === "recon";
    const answer = h.picked != null ? null : (recon ? h.a || h.q : h.a) || null;
    const why = recon ? null : (h.why ?? null);
    return {
        key: `${h.kind}:${i}`,
        kind: h.kind,
        dropped: h.superseded === true,
        label: recon ? "Recon" : `Q${h.n ?? i + 1}`,
        q: h.q,
        options,
        judged: h.judge?.kind === "weighed",
        why,
        reasons: why != null || options.some((o) => !o.picked && o.detail !== ""),
        answer,
        ownWords: answer != null && options.length > 0,
        into: h.into.map((id) => ({ id, title: partTitle(f, id) })),
        unseen: unseen.recon.includes(i),
    };
}

// the questions the user answered: one dropped after pushback was never answered
export function answeredQuestions(f: BrainstormFile): HistoryEntry[] {
    return f.history.filter((h) => h.kind === "question" && h.superseded !== true);
}

// what the rail counts as decided: an answer that went into no part decided nothing (a permission, a clarification),
// so it is listed but not counted
export function decidedCount(f: BrainstormFile): number {
    return answeredQuestions(f).filter((h) => h.into.length > 0).length;
}

// what was decided, oldest first so the newest lands at the bottom; recon is the ground every question stood on, so it
// stays at the top
export function historyRows(f: BrainstormFile, unseen: Unseen = NOTHING_UNSEEN): HistoryRow[] {
    const rows = f.history.map((h, i) => historyRow(f, h, i, unseen));
    return [...rows.filter((r) => r.kind === "recon"), ...rows.filter((r) => r.kind === "question")];
}

// the narrow history shows a question's options whole up to this many; past it, only the pick, the rest folded
export const HISTORY_FOLD_AT = 3;

// folded is how many options hide behind "N other options"; an own-words answer folds them all and stays whole itself
export function foldedHistory(h: HistoryRow, unfolded: boolean): { options: HistoryRow["options"]; folded: number } {
    if (unfolded || h.options.length <= HISTORY_FOLD_AT) {
        return { options: h.options, folded: 0 };
    }
    const options = h.options.filter((o) => o.picked);
    return { options, folded: h.options.length - options.length };
}

export const OPTION_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

// the question carries the agent's reasons, which the pane draws under each answer behind one toggle
export function hasProsCons(q: BrainstormQuestion): boolean {
    return (q.options ?? []).some((o) => o.pros != null || o.cons != null);
}

export function optionNumber(i: number): string {
    return String(i + 1);
}

export type JudgeWork = { line: string; judged: boolean; dropped: { name: string; reason: string }[] };

// "A", "A and B", "A, B and C"
function nameList(names: string[]): string {
    return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// the line under a judged question's options, after "Judge’s work: ": how the judge got to its options, or on a
// failed judge why the read and pick are still the agent's. How many the agent listed is never stored, only counted
export function judgeWork(q: BrainstormQuestion): JudgeWork | null {
    const j = q.judge;
    if (j == null) {
        return null;
    }
    if (j.kind === "failed") {
        return {
            line: `the judge failed, so the read and pick are the agent’s: ${j.reason}`,
            judged: false,
            dropped: [],
        };
    }
    const listed =
        q.approaches != null ? `the ${plural(q.approaches.length, "approach", "approaches")}` : "the approaches";
    const added = j.added.length > 0 ? nameList(j.added) : "none";
    const dropped = j.dropped.length > 0 ? String(j.dropped.length) : "none";
    return {
        line: `weighed ${listed} the agent listed, added ${added}, dropped ${dropped}.`,
        judged: true,
        dropped: j.dropped,
    };
}

// the judge weighing an approach question: Arc's judge record says it weighs (judging, from shownFile) while the file
// works over a question that lists the approaches. A judged question keeps its approaches for a rerun, so the file's
// shape alone is also background work on it. A line Arc sent (linePending) ends the wait: the agent has taken the
// question over
export function judgeWait(f: BrainstormFile, linePending: boolean): boolean {
    return !linePending && f.judging === true && f.working != null && (f.question?.approaches?.length ?? 0) > 0;
}

// a line sent during the wait stops the judge: an answer or Skip, which the agent takes before the judge's options
export function stopsJudge(a: BrainstormAction, f: BrainstormFile | null, linePending: boolean): boolean {
    return f != null && judgeWait(f, linePending) && (a.kind === "answer" || a.kind === "skip");
}

// what the design view's main area holds: the question, or the agent writing, unless the user opened the design
// over it; with neither, the design itself, a pending builder check's clock included. The judge's wait is the
// question with its approaches, "judging"
export type MainView = "question" | "judging" | "working" | "design";

export function mainView(f: BrainstormFile, designOpen: boolean, linePending = false): MainView {
    if (designOpen) {
        return "design";
    }
    if (f.working != null) {
        return judgeWait(f, linePending) ? "judging" : "working";
    }
    return f.question != null ? "question" : "design";
}

// the main view the design was opened over, which the design's back control returns to; the design itself when it
// was not opened over one
export function designUnder(f: BrainstormFile, designOpen: boolean, linePending = false): MainView {
    return designOpen ? mainView(f, false, linePending) : "design";
}

// what the builder check's main area holds. The talk question comes first: the agent waits on it in the terminal, and
// its answer may settle the builder's questions. The design opened over a question is the review
export type CheckMain = "working" | "judging" | "question" | "builder" | "review";

export function checkMain(f: BrainstormFile, designOpen: boolean, linePending = false): CheckMain {
    if (designOpen) {
        return "review";
    }
    if (f.working != null) {
        return judgeWait(f, linePending) ? "judging" : "working";
    }
    if (f.question != null) {
        return "question";
    }
    return openBuilderQuestion(f) != null ? "builder" : "review";
}

// the check's main area the review was opened over, which the review's back control returns to; the review itself
// when it was not opened over one
export function checkUnder(f: BrainstormFile, designOpen: boolean, linePending = false): CheckMain {
    return designOpen ? checkMain(f, false, linePending) : "review";
}

function openBuilderQuestion(f: BrainstormFile): BuilderQuestion | null {
    return f.check?.yours.find((y) => y.a == null) ?? null;
}

// the box for a line of the user's own, which the agent reads as pushback or a question back: offered whenever no
// question (talk or builder) is open and no run has started, locked while the agent writes or a check is pending
export type LineBox = "open" | "locked" | "none";

export function lineBox(f: BrainstormFile, checkPending = false): LineBox {
    if (f.question != null || f.run != null || openBuilderQuestion(f) != null) {
        return "none";
    }
    return f.working != null || checkPending ? "locked" : "open";
}

// why the design's edits are locked: the agent writing, or a builder check pending, since the agent rewrites parts
// while it takes in the builder's questions; null while they are open
export type EditLock = "working" | "check" | null;

export function editLock(f: BrainstormFile, check: BuilderCheckView): EditLock {
    if (f.working != null) {
        return "working";
    }
    return check.kind === "pending" ? "check" : null;
}

// a pending check's start and, once the builder is done, its end (ms). The check's run is the source, the one place
// both survive a reload; until the run loads, a reading check starts at its record's time and a finished one is
// unknown, since the record's time was moved to when the builder finished
export type CheckSpan = { start: number; end: number | null };
type CheckRunTimes = { createdts?: number; completedts?: number };

export function checkSpan(record: BuilderCheckRecord | undefined, run: CheckRunTimes | null): CheckSpan | null {
    if (record?.state === "reading") {
        return { start: run?.createdts || record.ts, end: null };
    }
    if (record?.state === "answered" && run?.createdts && run.completedts) {
        return { start: run.createdts, end: run.completedts };
    }
    return null;
}

// the clock strip over the design while a check is pending: the check's time against how long this machine's past
// checks took. bar is fractions of the longest, null before the first past check or with no time to show; over is
// a reading check past the usual time
export type CheckClock = {
    line: string;
    elapsed: string | null;
    running: boolean;
    bar: { fill: number; usual: number } | null;
    note: string;
    over: boolean;
    times: string | null;
};

// m:ss, the clock's own reading
export function clockText(ms: number): string {
    const secs = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

function aboutText(ms: number): string {
    const mins = Math.round(ms / 60_000);
    return mins < 1 ? "under a minute" : `about ${plural(mins, "minute", "minutes")}`;
}

export function checkClock(
    check: Extract<BuilderCheckView, { kind: "pending" }>,
    span: CheckSpan | null,
    times: BrainstormCheckTimes | null,
    now: number
): CheckClock {
    const ms = span == null ? null : (span.end ?? now) - span.start;
    const elapsed = ms == null ? null : clockText(ms);
    const known = times != null && times.usualms > 0 && times.longestms > 0;
    const bar =
        known && ms != null
            ? { fill: Math.min(1, ms / times.longestms), usual: Math.min(1, times.usualms / times.longestms) }
            : null;
    const clock = { line: check.text, elapsed, running: check.stage === "reading", bar, over: false };
    const timesText = known ? `usual ${clockText(times.usualms)} · longest ${clockText(times.longestms)}` : null;
    if (check.stage === "taking-in") {
        const done = elapsed == null ? "The builder finished." : `The builder finished in ${elapsed}.`;
        return {
            ...clock,
            note: `${done} The agent is sorting its questions into yours, its calls and what the design already answers.`,
            times: timesText,
        };
    }
    if (!known) {
        return { ...clock, note: "You can read the design meanwhile.", times: null };
    }
    const about = aboutText(times.usualms);
    const over = ms != null && ms > times.usualms;
    return {
        ...clock,
        note: over
            ? `Taking longer than usual: most checks here finish in ${about}.`
            : `Checks here usually take ${about}. You can read the design meanwhile.`,
        over,
        times: timesText,
    };
}

// how many of the asked question's options a digit key picks: as many as the pane draws, up to the keys there are.
// During the judge's wait the pane draws the approaches as the rows, so a key picks one of them
export function pickableOptions(
    f: BrainstormFile | null,
    s: { designOpen: boolean; removed: boolean; sent?: SentLine | null }
): number {
    if (f == null || s.removed) {
        return 0;
    }
    const linePending = s.sent != null;
    let options: unknown[] | undefined;
    if (f.check != null) {
        const main = checkMain(f, s.designOpen, linePending);
        options =
            main === "question"
                ? f.question!.options
                : main === "builder"
                  ? openBuilderQuestion(f)!.options
                  : main === "judging"
                    ? f.question!.approaches
                    : [];
    } else if (isAsking(f) && mainView(f, s.designOpen) === "question") {
        options = f.question!.options;
    } else if (mainView(f, s.designOpen, linePending) === "judging") {
        options = f.question!.approaches;
    }
    return Math.min(options?.length ?? 0, OPTION_KEYS.length);
}

// the bar over the question: one segment per question answered, the one asked now, and one per part still open,
// each of which a question is still to fill. The builder part is written last without one
export type TrackSegment = "done" | "now" | "ahead";

export function questionTrack(f: BrainstormFile): TrackSegment[] {
    const done = answeredQuestions(f).length;
    const ahead = decisionParts(f).filter((p) => p.state === "open" && p.id !== BUILDER_PART).length;
    return [
        ...Array<TrackSegment>(done).fill("done"),
        ...(f.question != null ? (["now"] as TrackSegment[]) : []),
        ...Array<TrackSegment>(ahead).fill("ahead"),
    ];
}

export function designLabel(f: BrainstormFile): string {
    const n = decisionParts(f).length;
    if (n === 0) {
        return "The design";
    }
    return `The design · ${brainstormCounts(f).yours} of ${n} yours`;
}

export function orderedParts(f: BrainstormFile): BrainstormPart[] {
    return [...f.parts.filter((p) => p.id !== BUILDER_PART), ...f.parts.filter((p) => p.id === BUILDER_PART)];
}

// what the run builds, each of which has to be yours
export function decisionParts(f: BrainstormFile): BrainstormPart[] {
    return orderedParts(f).filter((p) => !isNote(p));
}

// the decisions as the design draws them: newest first, with the builder part last, since the agent writes it last
export function drawnDecisionParts(f: BrainstormFile): BrainstormPart[] {
    const decisions = decisionParts(f);
    return [
        ...decisions.filter((p) => p.id !== BUILDER_PART).reverse(),
        ...decisions.filter((p) => p.id === BUILDER_PART),
    ];
}

export function noteParts(f: BrainstormFile): BrainstormPart[] {
    return orderedParts(f).filter(isNote);
}

// what the user has seen of a brainstorm: each part's text and each recon entry, as the design last drew them. A
// state change is left out, since the user's own confirm makes it
export type SeenMark = { parts: Record<string, string>; recon: string[] };

function partText(p: BrainstormPart): string {
    return [p.title, p.gist ?? "", p.body].join("\n");
}

function reconText(h: HistoryEntry): string {
    return `${h.q}\n${h.a}`;
}

export function seenMark(f: BrainstormFile): SeenMark {
    return {
        parts: Object.fromEntries(f.parts.map((p) => [p.id, partText(p)])),
        recon: f.history.filter((h) => h.kind === "recon").map(reconText),
    };
}

// what the file holds that the user has not seen: parts added or changed since (notes among them, in the design's
// order) and recon entries, by their index in history. Before the first read there is nothing to compare against
export type Unseen = { parts: string[]; notes: string[]; recon: number[] };

const NOTHING_UNSEEN: Unseen = { parts: [], notes: [], recon: [] };

export function unseenSince(f: BrainstormFile, seen: SeenMark | null): Unseen {
    if (seen == null) {
        return NOTHING_UNSEEN;
    }
    // a decision written from the user's own answer is not news to them: its answer line already says where it came from
    const parts = orderedParts(f).filter(
        (p) => seen.parts[p.id] !== partText(p) && !(p.state === "yours" && partAnswer(f, p) != null)
    );
    const known = new Set(seen.recon);
    return {
        parts: parts.map((p) => p.id),
        notes: parts.filter(isNote).map((p) => p.id),
        recon: f.history.flatMap((h, i) => (h.kind === "recon" && !known.has(reconText(h)) ? [i] : [])),
    };
}

// how a part draws: a guess that was yours reads as changed, an asked part the agent is writing up as writing
export type PartView = "yours" | "guess" | "changed" | "asked" | "writing" | "open";

export function partView(f: BrainstormFile, p: BrainstormPart): PartView {
    if (p.state === "guess") {
        return p.was != null ? "changed" : "guess";
    }
    if (p.state === "asked" && f.working != null && f.question == null) {
        return "writing";
    }
    return p.state;
}

export type Phase = "talk" | "check" | "run";
export type PhaseStep = { phase: Phase; label: string; status: "done" | "current" | "todo" };

const PHASES: { phase: Phase; label: string }[] = [
    { phase: "talk", label: "Talking it through" },
    { phase: "check", label: "Builder check" },
    { phase: "run", label: "Run" },
];

export function brainstormPhase(f: BrainstormFile): Phase {
    if (f.run != null) {
        return "run";
    }
    return f.check != null ? "check" : "talk";
}

// once the run merged nothing is current: every phase is done
export function phaseSteps(f: BrainstormFile, merged = false): PhaseStep[] {
    const at = merged ? PHASES.length : PHASES.findIndex((p) => p.phase === brainstormPhase(f));
    return PHASES.map((p, i) => ({ ...p, status: i < at ? "done" : i === at ? "current" : "todo" }));
}

export type ProgressView = {
    segments: { id: string; title: string; state: PartState }[];
    lead: string;
    rest: string;
};

// one segment per part, in the order the design draws them; the label reads per phase
export function progressView(f: BrainstormFile): ProgressView {
    const parts = drawnDecisionParts(f);
    const { yours, open } = brainstormCounts(f);
    const segments = parts.map((p) => ({ id: p.id, title: p.title, state: p.state }));
    if (brainstormPhase(f) === "talk") {
        return { segments, lead: `${yours} of ${parts.length}`, rest: "parts yours" };
    }
    return { segments, lead: `${yours} yours`, rest: open === 0 ? "· nothing open" : `· ${open} open` };
}

// the answer a part came from, as the user said it, so a part that says more than the answer shows it
export type PartAnswer = { n: number; text: string };

const ANSWER_FROM = /^(?:your )?answer (\d+)/i;

// the answer the part's from names: the answered question with that n whose into lists the part. A from that names
// no answer, or an answer the history does not tie to the part, has none
export function partAnswer(f: BrainstormFile, p: BrainstormPart): PartAnswer | null {
    const m = ANSWER_FROM.exec(p.from ?? "");
    if (m == null) {
        return null;
    }
    const n = Number(m[1]);
    const h = answeredQuestions(f)
        .filter((e) => e.n === n && e.into.includes(p.id))
        .pop();
    const text = h == null ? "" : h.a || (h.picked != null ? h.options![h.picked].label : "");
    return text ? { n, text } : null;
}

// an opened row shows the body only when it says more than the gist the row already reads
export function bodyBeyondGist(f: BrainstormFile, p: BrainstormPart): boolean {
    const body = p.body.trim();
    return body !== "" && body !== partGist(f, p).trim();
}

export function answerLine(a: PartAnswer): string {
    return `answer ${a.n}: “${a.text}”`;
}

// a decision still open because pushback dropped the question asked for it: that question's n. A later question for
// the part makes it asked, so the drop no longer stands
export function droppedQuestion(f: BrainstormFile, p: BrainstormPart): number | null {
    if (isNote(p) || p.state !== "open") {
        return null;
    }
    const h = f.history.filter((e) => e.superseded === true && (e.part === p.id || e.into.includes(p.id))).pop();
    return h?.n ?? null;
}

// the one line a part reads as in the design: the agent's gist, else the body's first sentence, else what the part
// waits on
export function partGist(f: BrainstormFile, p: BrainstormPart): string {
    if (p.gist) {
        return p.gist;
    }
    const first = sentences(p.body.trim())[0];
    if (first) {
        return first;
    }
    switch (partView(f, p)) {
        case "asked":
            return f.question?.part === p.id
                ? `Written from your answer to question ${f.question.n}.`
                : "Waiting on the agent’s question.";
        case "writing":
            return "The agent is writing this from your answer.";
        case "open": {
            const dropped = droppedQuestion(f, p);
            if (dropped != null) {
                return `Question ${dropped} was dropped after your pushback; nothing is decided yet.`;
            }
            return p.id === BUILDER_PART ? "The agent writes this last." : "Not talked through yet.";
        }
        default:
            return "";
    }
}

// the guesses one press confirms: a changed part is left out, since it asks keep or restore
export function confirmableGuesses(f: BrainstormFile): number {
    return decisionParts(f).filter((p) => partView(f, p) === "guess").length;
}

// the head of the design once there is something to review: what stands before the builder check, and the one
// press that moves it on. Confirm all needs two guesses, since one has its own That's right. Check is offered only
// with no check under way: a pending one shows its clock in this head's place, a failed one its Try again
export type ReviewHead = { line: string; action: "confirm-all" | "check" | null; guesses: number };

export function reviewHead(f: BrainstormFile, check: BuilderCheckView = { kind: "none" }): ReviewHead {
    if (canCheck(f)) {
        return {
            line: "Every decision is yours. Next, a fresh agent reads the design as a builder would.",
            action: check.kind === "none" ? "check" : null,
            guesses: 0,
        };
    }
    const guesses = confirmableGuesses(f);
    const changed = decisionParts(f).filter((p) => partView(f, p) === "changed").length;
    const said: string[] = [];
    if (guesses > 0) {
        said.push(`${plural(guesses, "decision is", "decisions are")} still the agent’s guess.`);
    }
    if (changed > 0) {
        said.push(
            `${plural(changed, "decision", "decisions")} changed since you confirmed ${changed === 1 ? "it" : "them"}.`
        );
    }
    if (said.length > 0) {
        said.push("Each reads in one line; open one to read it whole.");
    } else {
        said.push("Nothing to confirm; the agent still has questions.");
    }
    return { line: said.join(" "), action: guesses > 1 ? "confirm-all" : null, guesses };
}

// what the left column holds under the question: the builder check once it is ready, else what stands before it.
// nothing while the agent writes, nor beside the first question, when the list would only repeat it
export function leftPanel(f: BrainstormFile): "ready" | "left" | "none" {
    if (f.working != null || kickoffReady(f)) {
        return "none";
    }
    if (canCheck(f)) {
        return "ready";
    }
    return f.history.length === 0 && f.question != null ? "none" : "left";
}

export type SentenceDiff = { kind: "same" | "added" | "removed"; text: string }[];

function sentences(text: string): string[] {
    return text.split(/(?<=[.!?])\s+/).filter((s) => s !== "");
}

export function sentenceDiff(was: string, now: string): SentenceDiff {
    const a = sentences(was);
    const b = sentences(now);
    // lcs[i][j]: the longest common run of a[i..] and b[j..]
    const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
            lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
        }
    }
    const out: SentenceDiff = [];
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
        if (i < a.length && j < b.length && a[i] === b[j]) {
            out.push({ kind: "same", text: a[i] });
            i++;
            j++;
        } else if (i < a.length && (j === b.length || lcs[i + 1][j] >= lcs[i][j + 1])) {
            out.push({ kind: "removed", text: a[i++] });
        } else {
            out.push({ kind: "added", text: b[j++] });
        }
    }
    return out;
}

export type HandoffView = {
    questions: number;
    open: BuilderQuestion | null;
    answered: BuilderQuestion[];
    calls: BuilderCall[];
    callsByPart: Record<string, string[]>;
    touched: BrainstormPart[];
    untouched: BrainstormPart[];
    // the check's three tiles: the builder's questions for you, the calls the agent made, those already answered
    forYou: number;
    already: number;
};

export function handoffView(f: BrainstormFile): HandoffView {
    const check = f.check ?? { yours: [], calls: [], answered: [] };
    const callsByPart: Record<string, string[]> = {};
    for (const c of check.calls) {
        if (c.part != null) {
            (callsByPart[c.part] ??= []).push(c.text);
        }
    }
    const parts = orderedParts(f);
    const touchedIds = check.touched != null ? new Set(check.touched) : null;
    const isTouched = (p: BrainstormPart) => touchedIds == null || touchedIds.has(p.id);
    const open = openBuilderQuestion(f);
    return {
        questions: check.yours.length + check.calls.length + check.answered.length,
        open,
        answered: check.yours.filter((y) => y.a != null),
        calls: check.calls,
        callsByPart,
        touched: parts.filter(isTouched),
        untouched: parts.filter((p) => !isTouched(p)),
        forYou: check.yours.length,
        already: check.answered.length,
    };
}

export function plural(n: number, one: string, many: string): string {
    return `${n} ${n === 1 ? one : many}`;
}

// what the builder check is, which the ask rail's line and the narrow summary's panel open with
export const CHECK_INTRO = "A fresh agent checked whether it could plan from this without coming back to you.";

// the ask rail's intro to what the builder asked
export function checkRailLine(questions: number): string {
    return `${CHECK_INTRO} It had ${plural(questions, "question", "questions")}.`;
}

// the narrow check's one-line summary, read as lead + yours + rest, yours drawn bold. A count of zero leaves its
// clause out, except yours, which the line always says
export function checkSummaryLine(f: BrainstormFile): { lead: string; yours: string; rest: string } {
    const check = f.check ?? { yours: [], calls: [], answered: [] };
    const questions = check.yours.length + check.calls.length + check.answered.length;
    const forYou = check.yours.length;
    const allAnswered = forYou > 0 && check.yours.every((y) => y.a != null);
    const yours = forYou === 0 ? "none for you" : `${forYou} for you${allAnswered ? ", all answered" : ""}`;
    const rest = [
        check.calls.length > 0 ? `${check.calls.length} the agent decided` : null,
        check.answered.length > 0 ? `${check.answered.length} already in the design` : null,
    ]
        .filter((s) => s != null)
        .map((s) => `, ${s}`)
        .join("");
    return { lead: `A builder read the design: ${plural(questions, "question", "questions")}, `, yours, rest };
}

// the review rail's line, read as lead + answered + rest. answered is the count drawn between them, which only the
// partial line holds; "none for you" and "all answered" carry no number, so lead holds the whole line
export type AnsweredLine = { lead: string; answered: number | null; rest: string };

// the review rail's line: how many questions the builder had, how many were yours, and what the agent decided
export function answeredLine(questions: number, forYou: number, answered: number, calls: number): AnsweredLine {
    const had = `It had ${plural(questions, "question", "questions")}: `;
    const decided = calls > 0 ? `; the agent decided ${calls}, shown under their decisions` : "";
    if (forYou > 0 && answered !== forYou) {
        return { lead: `${had}${forYou} for you, `, answered, rest: ` answered${decided}.` };
    }
    const yours = forYou === 0 ? "none for you" : `${forYou} for you, all answered`;
    return { lead: `${had}${yours}${decided}.`, answered: null, rest: "" };
}

function capitalize(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1);
}

// why Approve is off, said in words beside it; null when it is on. The design is settled only once the builder is
// answered, no talk question is open, and every decision is yours
export function approveBlocker(f: BrainstormFile): string | null {
    if (f.run != null) {
        return null;
    }
    if (f.working != null) {
        return "The agent is writing; this opens when it is done";
    }
    if (f.kickoff != null && f.kickoff.landing == null) {
        return "Answer where the work lands; Hand off opens once it is chosen";
    }
    const asked = f.question != null ? `answer question ${f.question.n}` : null;
    const unanswered = f.check?.yours.filter((y) => y.a == null).length ?? 0;
    if (unanswered > 0) {
        const answer = `Answer the builder’s ${plural(unanswered, "question, then review what it changes", "questions, then review what they change")}`;
        return asked != null ? `${answer}, and ${asked}` : answer;
    }
    const decisions = decisionParts(f);
    const count = (view: PartView) => decisions.filter((p) => partView(f, p) === view).length;
    const changed = count("changed");
    const guesses = count("guess");
    const open = decisions.filter(
        (p) => (p.state === "asked" || p.state === "open") && p.id !== f.question?.part
    ).length;
    const items = [
        changed > 0 ? `review ${plural(changed, "change", "changes")}` : null,
        guesses > 0 ? `confirm ${plural(guesses, "guess", "guesses")}` : null,
        asked,
        open > 0 ? `${plural(open, "decision", "decisions")} still open` : null,
    ].filter((s): s is string => s != null);
    return items.length > 0 ? capitalize(items.join(", ")) : null;
}

// the agent's calls under the part each is about. A call about no part, or one the design does not have, is still
// shown, among the others
function groupCalls(f: BrainstormFile): { byPart: Map<string, string[]>; other: string[] } {
    const ids = new Set(f.parts.map((p) => p.id));
    const byPart = new Map<string, string[]>();
    const other: string[] = [];
    for (const c of f.check?.calls ?? []) {
        if (c.part != null && ids.has(c.part)) {
            byPart.set(c.part, [...(byPart.get(c.part) ?? []), c.text]);
        } else {
            other.push(c.text);
        }
    }
    return { byPart, other };
}

// the builder check while it asks: the open builder question, the rail's queue, and the agent's calls by part
export type AskModel = {
    index: number;
    total: number;
    open: BuilderQuestion | null;
    queue: { label: string; state: "now" | "waiting" | "answered" }[];
    callGroups: { part: string | null; title: string; calls: string[] }[];
    calls: number;
    already: string[];
    questions: number;
};

export function checkAsk(f: BrainstormFile): AskModel {
    const check = f.check ?? { yours: [], calls: [], answered: [] };
    const open = openBuilderQuestion(f);
    const { byPart, other } = groupCalls(f);
    const callGroups: AskModel["callGroups"] = orderedParts(f)
        .filter((p) => byPart.has(p.id))
        .map((p) => ({ part: p.id, title: p.title, calls: byPart.get(p.id)! }));
    if (other.length > 0) {
        callGroups.push({ part: null, title: "Other decisions", calls: other });
    }
    return {
        index: open != null ? check.yours.indexOf(open) + 1 : 0,
        total: check.yours.length,
        open,
        queue: check.yours.map((y) => ({
            label: y.label ?? y.q,
            state: y === open ? "now" : y.a != null ? "answered" : "waiting",
        })),
        callGroups,
        calls: check.calls.length,
        already: check.answered,
        questions: check.yours.length + check.calls.length + check.answered.length,
    };
}

// one decision in the check's review: what caused its change, and the one action it asks for
export type ReviewRow = {
    id: string;
    title: string;
    gist: string;
    cause: string;
    // the answer the part came from, as said; the cause leaves out the from it replaces
    said?: PartAnswer;
    was?: string;
    // whether opening the row shows what it was, or only what it says now
    hasWas: boolean;
    body: string;
    view: PartView;
    action: "keep-restore" | "confirm" | "answer" | null;
    question?: number;
    calls: string[];
};

export type ReviewModel = {
    changed: ReviewRow[];
    fresh: ReviewRow[];
    unchanged: BrainstormPart[];
    notes: BrainstormPart[];
    cursorIds: string[];
    // the changed decisions still waiting on keep or put back
    pending: number;
    // whether any row has a was to open, which the section caption promises
    anyWas: boolean;
    summary: string;
    answered: { q: string; a: string; changed: { id: string; title: string }[] }[];
};

function reviewRow(f: BrainstormFile, p: BrainstormPart, calls: string[]): ReviewRow {
    const view = partView(f, p);
    const asks = p.state === "asked" && f.question?.part === p.id;
    const action = view === "changed" ? "keep-restore" : view === "guess" ? "confirm" : asks ? "answer" : null;
    const said = partAnswer(f, p);
    return {
        id: p.id,
        title: p.title,
        gist: partGist(f, p),
        // the skill names the answer that caused the change in why
        cause: p.why ?? (said != null ? "" : (p.from ?? "")),
        ...(said != null ? { said } : {}),
        ...(p.was != null ? { was: p.was } : {}),
        hasWas: p.was != null,
        body: p.body,
        view,
        action,
        ...(asks ? { question: f.question!.n } : {}),
        calls,
    };
}

// answered is how many of the builder's questions the user answered: with none, the check's own calls made the changes
function reviewSummary(changed: number, fresh: number, pending: number, calls: number, answered: number): string {
    const what: string[] = [];
    if (changed > 0) {
        const by = answered > 0 ? "Your answers to the builder" : "The check";
        what.push(
            `${by} changed ${plural(changed, "decision", "decisions")} you had confirmed` +
                (fresh > 0 ? `, and ${fresh} ${fresh === 1 ? "is" : "are"} new.` : ".")
        );
    } else if (fresh > 0) {
        what.push(`${plural(fresh, "decision is", "decisions are")} new since the check.`);
    } else {
        what.push("The check changed nothing you had confirmed.");
    }
    const callLine =
        calls > 0
            ? `the agent’s ${plural(calls, "call sits under the decision it belongs", "calls sit under the decision they belong")} to.`
            : null;
    if (pending > 0) {
        what.push(
            callLine != null ? `Keep each change or put yours back; ${callLine}` : "Keep each change or put yours back."
        );
    } else if (callLine != null) {
        what.push(capitalize(callLine));
    }
    return what.join(" ");
}

// what the check changed, for the review. Only yours exists when the check starts, so a decision that is a guess
// without was, or asked or open, is new since it; a yours decision the check touched or put a call under is changed,
// though settled
export function checkReview(f: BrainstormFile): ReviewModel {
    const { byPart } = groupCalls(f);
    const touched = new Set(f.check?.touched ?? []);
    const callsOf = (p: BrainstormPart) => byPart.get(p.id) ?? [];
    const changed: ReviewRow[] = [];
    const fresh: ReviewRow[] = [];
    const unchanged: BrainstormPart[] = [];
    for (const p of decisionParts(f)) {
        if (p.was != null || (p.state === "yours" && (touched.has(p.id) || callsOf(p).length > 0))) {
            changed.push(reviewRow(f, p, callsOf(p)));
        } else if (p.state !== "yours") {
            fresh.push(reviewRow(f, p, callsOf(p)));
        } else {
            unchanged.push(p);
        }
    }
    const rows = [...changed, ...fresh];
    const pending = changed.filter((r) => r.action === "keep-restore").length;
    const calls = rows.reduce((n, r) => n + r.calls.length, 0);
    const answered = (f.check?.yours ?? []).filter((y) => y.a != null);
    return {
        changed,
        fresh,
        unchanged,
        notes: noteParts(f),
        cursorIds: rows.map((r) => r.id),
        pending,
        anyWas: rows.some((r) => r.hasWas),
        summary: reviewSummary(changed.length, fresh.length, pending, calls, answered.length),
        answered: answered.map((y) => ({
            q: y.q,
            a: y.a!,
            changed: (y.into ?? []).map((id) => ({ id, title: partTitle(f, id) })),
        })),
    };
}

export function compactedSummary(f: BrainstormFile): string {
    const c = brainstormCounts(f);
    return `The agent compacted its context and re-read its brainstorm file: ${plural(c.yours, "part", "parts")} yours, ${plural(c.guesses, "guess", "guesses")}, ${c.open} open. Nothing was lost.`;
}

// a brainstorm a new agent can carry on: listed by the palette's Resume brainstorm, since one whose tab is gone is
// otherwise lost
export type OpenBrainstorm = {
    topic: string;
    path: string;
    title: string;
    modifiedMs: number;
};

export function resumePrompt(path: string): string {
    return `Resume the brainstorm in ${path} with arc:brainstorm.`;
}

// one an agent still has attached is carried on there, so a second agent would write the same file
export function notAttached<T extends { path: string }>(rows: T[], attachedPaths: string[]): T[] {
    return rows.filter((b) => !attachedPaths.some((p) => samePath(p, b.path)));
}

// An empty file beside brainstorm.json hides it from the open list. It holds only while it is newer than the
// brainstorm, so an agent that carries the brainstorm on brings it back without anyone removing the marker.
export function dismissedMarkerPath(brainstormFile: string): string {
    return brainstormFile.replace(/brainstorm\.json$/i, "dismissed");
}

export function isDismissed(brainstormMs: number, markerMs: number | null): boolean {
    return markerMs != null && markerMs >= brainstormMs;
}

const ABSOLUTE_PATH = /^([a-zA-Z]:[\\/]|[\\/])/;

function absoluteSpec(spec: string, cwd: string): string {
    if (ABSOLUTE_PATH.test(spec)) {
        return spec;
    }
    const sep = cwd.includes("\\") ? "\\" : "/";
    return join(cwd, ...spec.split(/[\\/]+/).filter(Boolean)).replace(/[\\/]/g, sep);
}

// the first board any part lists: a brainstorm's canvas need not have a Main board
function firstBoard(f: BrainstormFile): string | undefined {
    return f.parts.find((p) => p.boards != null && p.boards.length > 0)?.boards?.[0];
}

export function runPrefill(f: BrainstormFile, a: { projectName: string; cwd: string }): NewRunPrefill {
    const board = firstBoard(f);
    const prototype = f.canvas && board ? join(canvasProjectDir(canvasDir(a.cwd, f.canvas)), board) : undefined;
    // the spec is a field, not goal prose: the launcher shows it read-only and the lead's prompt is chosen by it
    return {
        projectName: a.projectName,
        shape: "orchestrator",
        goal: `Build ${f.title}.`,
        ...(f.spec ? { spec: absoluteSpec(f.spec, a.cwd) } : {}),
        ...(prototype != null ? { prototype } : {}),
    };
}

export function runLine(projectName: string): string {
    return `${projectName} · orchestrator · this design attached`;
}

// an item of the needs-you list made in the frontend; the server has none for a brainstorm. since: when the agent
// stopped at its prompt
export function brainstormAttention(
    a: { agentId: string; agentName: string; topic: string; since?: number },
    wait: BrainstormWait
): AttentionItem {
    return {
        kind: "brainstorm",
        key: `brainstorm:${a.agentId}:${wait.key}`,
        source: a.agentName,
        text: wait.text,
        reason: wait.reason,
        action: "brainstorm",
        oref: `brainstorm:${a.topic}`,
        phaseidx: 0,
        waitingsince: a.since ?? 0,
    };
}

// whether the agent's one item in the needs-you list is its brainstorm's, not a question or a prompt of its own
export function brainstormAsks(needsYou: Pick<AttentionItem, "kind" | "key">[], agentId: string): boolean {
    return needsYou.some((i) => i.kind === "brainstorm" && i.key.startsWith(`brainstorm:${agentId}:`));
}

export type PaneView = "error" | "removed" | "run" | "check" | "design";

export function paneView(s: { file: BrainstormFile | null; error: string | null; removed: boolean }): PaneView {
    if (s.removed) {
        return "removed";
    }
    if (s.error != null && s.file == null) {
        return "error";
    }
    if (s.file?.run != null) {
        return "run";
    }
    return s.file?.check != null ? "check" : "design";
}

// a run's worktree under the current or the legacy run-tree root; pkg/wavebase/scratch.go defines the layout
const RUN_WORKTREE = /(?:^|[\\/])(arc-work[\\/]wt|arc-wt)[\\/]([^\\/]+)/;

// why the gone view's file is gone, saying only what the path shows: a run's worktree, once removed, takes it along
export function brainstormGoneText(path: string): string {
    const found = RUN_WORKTREE.exec(path);
    if (found) {
        const root = found[1].replace("/", "\\");
        return `It lived in a run's worktree (${root}\\${found[2]}), which has been removed.`;
    }
    return `It is no longer at ${path}.`;
}

// The one level the pane's back control steps up, or null where it draws none: the narrow history opened over the
// question or the judge's wait goes back to it, and the design opened over the question or the working note goes back
// to it. Esc takes the same step (agent:brainstorm-back), so the key and the controls cannot disagree on when there is
// one
export type PaneBack = "history" | "design";

export function paneBack(
    s: Parameters<typeof paneView>[0] & { designOpen: boolean; historyOpen?: boolean; sent?: SentLine | null },
    f: BrainstormFile | null
): PaneBack | null {
    const view = paneView(s);
    if (f == null) {
        return null;
    }
    if (view === "check") {
        return checkUnder(f, s.designOpen) !== "review" ? "design" : null;
    }
    if (view === "design") {
        const main = mainView(f, s.designOpen, s.sent != null);
        if (s.historyOpen && (main === "question" || main === "judging")) {
            return "history";
        }
        return designUnder(f, s.designOpen) !== "design" ? "design" : null;
    }
    return null;
}
