// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What the Judge tab, the Terminal Judge view and the transcript cards draw of a /judge record (pkg/minijudge): its
// steps, which view it shows, the verdict's claims, chip, edits and folded pick, what a fresh list of the session's
// records opens, and where and how each card sits in the transcript. Pure.

import type { AgentEntry } from "./agentsviewmodel";
import { anchorMarks, entryTime } from "./permissionmodel";
import { addTab, openTab, type WorkspaceState } from "./workspacemodel";

// the wire's enums (pkg/wshrpc/wshrpctypes_judge.go)
export const JUDGE_PICKING = "picking";
export const JUDGE_CHECKING = "checking";
export const JUDGE_DONE = "done";
export const JUDGE_FAILED = "failed";
export const CLAIM_ORDER = ["wrong", "unverified", "held"] as const;
export const DIRECTION_SAME = "same";

const WORKING = new Set([JUDGE_PICKING, JUDGE_CHECKING]);

export function isJudgeWorking(r: JudgeRecord): boolean {
    return WORKING.has(r.state);
}

export type JudgeStep = {
    key: "pick" | "check";
    status: "done" | "active" | "pending";
    // the active step's start, which its clock counts from; null for the others
    since: number | null;
};

// the judge forms its pick (picking), then checks the proposal against it (checking); a landed judge did both
export function judgeSteps(r: JudgeRecord): JudgeStep[] {
    if (r.state === JUDGE_PICKING) {
        return [
            { key: "pick", status: "active", since: r.startedts },
            { key: "check", status: "pending", since: null },
        ];
    }
    if (r.state === JUDGE_CHECKING) {
        return [
            { key: "pick", status: "done", since: null },
            { key: "check", status: "active", since: r.pickts ?? r.startedts },
        ];
    }
    return [
        { key: "pick", status: "done", since: null },
        { key: "check", status: "done", since: null },
    ];
}

export type JudgeView = "working" | "verdict" | "failed";

export function judgeView(r: JudgeRecord): JudgeView {
    if (isJudgeWorking(r)) {
        return "working";
    }
    return r.state === JUDGE_DONE && r.verdict != null ? "verdict" : "failed";
}

const claimRank = (c: JudgeClaim) => {
    const at = CLAIM_ORDER.indexOf(c.status as (typeof CLAIM_ORDER)[number]);
    return at < 0 ? CLAIM_ORDER.length : at;
};

// doubts first, since they are what the user acts on; stable within a status
export function sortClaims(claims: JudgeClaim[]): JudgeClaim[] {
    return [...claims].sort((a, b) => claimRank(a) - claimRank(b));
}

export function claimCountLabel(claims: JudgeClaim[]): string {
    const parts = CLAIM_ORDER.map((s) => [claims.filter((c) => c.status === s).length, s] as const)
        .filter(([n]) => n > 0)
        .map(([n, s]) => `${n} ${s}`);
    return parts.length > 0 ? parts.join(" · ") : "none";
}

export const EDIT_KEEP = "keep";
export const NO_EDITS = "no edits";

// the counted kinds, in the stat's order; a keep is no edit
const STAT_SIGNS = [
    ["add", "+"],
    ["drop", "−"],
    ["change", "~"],
] as const;

export type DiffStat = { parts: { kind: (typeof STAT_SIGNS)[number][0]; text: string }[]; label: string };

// "+3 −1 ~2" over the edits box, zeros left out; "no edits" when nothing is added, dropped or changed
export function diffStat(edits: JudgeEdit[]): DiffStat {
    const parts = STAT_SIGNS.map(([kind, sign]) => ({ kind, sign, n: edits.filter((e) => e.kind === kind).length }))
        .filter((p) => p.n > 0)
        .map((p) => ({ kind: p.kind, text: `${p.sign}${p.n}` }));
    return { parts, label: parts.length > 0 ? parts.map((p) => p.text).join(" ") : NO_EDITS };
}

// a row opens at first when a claim under it is not held: doubts are what the user acts on
export function editsOpenAtFirst(edits: JudgeEdit[]): boolean[] {
    return edits.map((e) => (e.claims ?? []).some((c) => c.status !== "held"));
}

// every step kept: the rows carry no action and the box says so. A verdict stored before edits has none, which is not
// a judge that kept everything
export function allKept(edits: JudgeEdit[]): boolean {
    return edits.length > 0 && edits.every((e) => e.kind === EDIT_KEEP);
}

const HEADING_LINE = /^\s*#{1,6}\s.*$/;
const LEAD_BOLD = /^(\*\*|__)(.+?)\1/;
const FIRST_SENTENCE = /^(.+?[.!?])(?=\s|$)/;

const plainMarkdown = (s: string) =>
    s
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/\*\*|__|[*`]/g, "")
        .replace(/\s+/g, " ")
        .trim();

// what the folded pick shows: the first paragraph's leading bold span when it opens with one, else its first sentence,
// a leading heading line skipped
export function pickLead(text: string): string {
    const lines = text.trim().split("\n");
    while (lines.length > 0 && (HEADING_LINE.test(lines[0]) || lines[0].trim() === "")) {
        lines.shift();
    }
    const blank = lines.findIndex((l) => l.trim() === "");
    const para = (blank < 0 ? lines : lines.slice(0, blank)).join(" ").trim();
    const bold = LEAD_BOLD.exec(para);
    if (bold != null) {
        return plainMarkdown(bold[2]);
    }
    const plain = plainMarkdown(para);
    return FIRST_SENTENCE.exec(plain)?.[1] ?? plain;
}

export type JudgeTone = "success" | "warning" | "error";

const STANCE_TONE: Record<string, JudgeTone> = { agrees: "success", partly: "warning", disagrees: "error" };

export function stanceTone(stance: string): JudgeTone {
    return STANCE_TONE[stance] ?? "warning";
}

// the pane shows the newest judge; the records come oldest first
export function shownJudge(records: JudgeRecord[]): JudgeRecord | null {
    return records.at(-1) ?? null;
}

export type JudgeArrival = "start" | "land" | null;

// prev: the agent's last list, null before its first (a reload, which opens nothing). A record the last list lacked
// is a judge that started; a working one that ended is a verdict (or a failure) landing
export function judgeArrival(prev: JudgeRecord[] | null, next: JudgeRecord[]): JudgeArrival {
    if (prev == null) {
        return null;
    }
    const before = new Map(prev.map((r) => [r.id, r]));
    if (next.some((r) => !before.has(r.id))) {
        return "start";
    }
    return next.some((r) => isJudgeWorking(before.get(r.id)!) && !isJudgeWorking(r)) ? "land" : null;
}

export type JudgeSendState = "unsent" | "staged" | "sent";

// the action row's state. Staged means the verdict rides with the composer's next message, so a view with no composer
// (Terminal) reads it as unsent
export function judgeSendState(r: JudgeRecord, stagedId: string | null, hasComposer: boolean): JudgeSendState {
    if (r.sentts != null) {
        return "sent";
    }
    return hasComposer && stagedId === r.id ? "staged" : "unsent";
}

// whether a send of the box's text carries the staged verdict: a slash command reads what follows it as its
// arguments, so /compact would take the verdict as its instructions and /clear would drop it as it is stamped sent
export function carriesJudge(text: string): boolean {
    const t = text.trim();
    return t !== "" && !t.startsWith("/");
}

// whether the agent's judge goes to its pane's Judge tab and Rendered composer rather than its Terminal view's center: a
// Rendered agent's pane holds it, and so does a Cockpit zoom, which draws the pane and composer whatever the agent's view
export function judgeInPane(rendered: boolean, paneShown: boolean): boolean {
    return rendered || paneShown;
}

// the agent's staged verdict after a fresh list: the newest verdict landing unsent while the agent's pane holds it
// (judgeInPane) is staged; a newer judge starting, or the staged record sent or gone, clears it
export function stagedAfterList(
    staged: string | null,
    arrival: JudgeArrival,
    records: JudgeRecord[],
    inPane: boolean
): string | null {
    if (arrival === "start") {
        return null;
    }
    const newest = shownJudge(records);
    if (arrival === "land" && inPane && newest != null && judgeView(newest) === "verdict" && newest.sentts == null) {
        return newest.id;
    }
    const kept = records.find((r) => r.id === staged);
    return kept != null && kept.sentts == null ? kept.id : null;
}

const JUDGE_TAB = { kind: "judge" } as const;

// a start shows the Judge tab; a landing joins behind whatever is shown, unseen, and switches nothing
export function applyJudgeArrival(ws: WorkspaceState, arrival: JudgeArrival): WorkspaceState {
    if (arrival === "start") {
        return openTab(ws, JUDGE_TAB);
    }
    return arrival === "land" ? addTab(ws, JUDGE_TAB) : ws;
}

// "29k tokens": the cut's size as the step names it
export function tokenLabel(tokens: number): string {
    return tokens >= 1000 ? `${Math.round(tokens / 1000)}k tokens` : `${tokens} tokens`;
}

// "Opus": the record's model as the header names it
export function modelLabel(model: string): string {
    return model ? model.charAt(0).toUpperCase() + model.slice(1) : "";
}

export type JudgeCardMode = "row" | "full" | "folded";

// the newest card is one row while the Judge tab shows the same record, and the whole verdict while it does not; an
// older card is one row, the tab never showing it, until it is opened in place
export function judgeCardMode(newest: boolean, tabShown: boolean, opened: boolean): JudgeCardMode {
    if (newest) {
        return tabShown ? "row" : "full";
    }
    return opened ? "full" : "folded";
}

// each card sits where its /judge was typed, by the permission marks' rule; one older than every loaded entry goes
// with the entries it followed
export function anchorJudges(entries: AgentEntry[], records: JudgeRecord[]): { afterEntry: number; id: string }[] {
    return anchorMarks(
        entries,
        records.map((r) => ({ ts: r.askedts, id: r.id }))
    );
}

// the judged message's entry: the first stamped at its time (a record split into several entries starts there), else
// the last stamped before it; null when every loaded entry is newer
export function judgedEntryIndex(entries: AgentEntry[], judgedts: number): number | null {
    const times = entries.map(entryTime);
    const exact = times.indexOf(judgedts);
    if (exact >= 0) {
        return exact;
    }
    for (let i = times.length - 1; i >= 0; i--) {
        if (times[i] != null && times[i] < judgedts) {
            return i;
        }
    }
    return null;
}
