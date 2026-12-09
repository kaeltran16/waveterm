// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: which of the Rendered transcript's prompts draw as a brainstorm row. A prompt that is an answer Arc sent (an
// answer record, decision 3) folds to its question and pick with where it was picked; one the brainstorm file's
// history knows but no record does reads as answered, claiming no place; a canvas mark line is the mark bubble.

import type { AgentEntry } from "./agentsviewmodel";
import { answeredQuestions, type AnswerOption, type BrainstormFile, type HistoryEntry } from "./brainstormmodel";
import type { AnswerOrigin, AnswerRecord } from "./brainstormstore";

// a record is written as the line is sent and the transcript stamps the prompt as it lands, so the prompt is never
// older than its record; this allows for the two clocks' rounding
const RECORD_SKEW_MS = 2_000;
// sendLine puts waiting picks before the line they ride with
const CARRIED = /^brainstorm: settle .*?; then: /;
const BRAINSTORM_HEAD = "brainstorm:";
// canvasHandoffLine: "look at <crop> — mark on <board>: <note>", the crop under the canvas's feedback folder
const MARK_LINE = /^look at (\.superpowers\/design\/([^/]+)\/feedback\/([^/\s]+)) — mark on (.+?): (.*)$/;
const NO_NOTE = "(no note)";

export type RowOption = { label: string; detail?: string; picked: boolean };

export type EntryRowView =
    | {
          kind: "answer";
          origin: AnswerOrigin;
          // the talk question's number; null for the builder's question
          n: number | null;
          builder: boolean;
          question: string;
          why?: string;
          answer: string;
          options: RowOption[];
          // the answer when it was typed rather than picked from the options
          ownWords: string | null;
      }
    | { kind: "answered"; n: number; answer: string }
    | { kind: "mark"; crop: string; canvas: string; file: string; board: string; note: string | null };

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

// the latest record of this line sent before the prompt landed; a prompt with no time takes the latest
function recordFor(text: string, ts: number | undefined, records: AnswerRecord[]): AnswerRecord | null {
    let found: AnswerRecord | null = null;
    for (const r of records) {
        if (oneLine(r.line) !== text || (ts != null && r.at > ts + RECORD_SKEW_MS)) continue;
        if (found == null || r.at >= found.at) found = r;
    }
    return found;
}

function rowOptions(options: AnswerOption[] | undefined, picked: (o: AnswerOption, i: number) => boolean): RowOption[] {
    return (options ?? []).map((o, i) => ({ label: o.label, detail: o.detail || undefined, picked: picked(o, i) }));
}

function answerView(r: AnswerRecord, f: BrainstormFile): EntryRowView {
    const answer = r.answer;
    if (r.builder != null) {
        const y = f.check?.yours.find((q) => q.q === r.builder);
        const options = rowOptions(y?.options, (o) => o.label === answer);
        return {
            kind: "answer",
            origin: r.origin,
            n: null,
            builder: true,
            question: r.builder,
            why: y?.why,
            answer,
            options,
            ownWords: options.some((o) => o.picked) ? null : answer,
        };
    }
    // answered: the history entry; still being written up: the open question
    const h = answeredQuestions(f).find((e) => e.n === r.question);
    const q = h == null && f.question?.n === r.question ? f.question : null;
    const options = h
        ? rowOptions(h.options, (o, i) => (h.picked != null ? i === h.picked : o.label === answer))
        : rowOptions(q?.options, (o) => o.label === answer);
    return {
        kind: "answer",
        origin: r.origin,
        n: r.question,
        builder: false,
        question: h?.q ?? q?.text ?? "",
        why: h?.why ?? q?.why,
        answer,
        options,
        ownWords: options.some((o) => o.picked) ? null : answer,
    };
}

// the prompt's text as an answer: the line after any picks it carried; null for one of the brainstorm's own lines
function answerText(text: string): string | null {
    const answer = text.replace(CARRIED, "");
    return answer.startsWith(BRAINSTORM_HEAD) ? null : answer;
}

// the agent's record of the answer, or the option it picked
function answers(h: HistoryEntry, answer: string): boolean {
    return oneLine(h.a) === answer || (h.picked != null && oneLine(h.options?.[h.picked]?.label ?? "") === answer);
}

// an action's target names only the file's base name, so the write is matched by its diff's path: project-relative
// from Claude, as given from pi
function writesFile(e: AgentEntry, path: string): boolean {
    if (e.kind !== "action" || e.detail?.kind !== "edit") return false;
    const key = (p: string) =>
        p
            .replace(/[\\/]+/g, "/")
            .replace(/^\.\//, "")
            .toLowerCase();
    const whole = key(path);
    return e.detail.files.some((f) => {
        const p = key(f.path);
        return p !== "" && (whole === p || whole.endsWith("/" + p));
    });
}

// the history has no times, so each answered question claims one prompt by place: the first with its answer after the
// prompt the question before it claimed, and the first after the brainstorm file's first write when the transcript
// holds it. A prompt with that text sent before, or again after, is the person's own
function historyClaims(entries: AgentEntry[], f: BrainstormFile, path: string | null): Map<AgentEntry, EntryRowView> {
    const start = path != null ? entries.findIndex((e) => writesFile(e, path)) : -1;
    const prompts = entries
        .slice(start + 1)
        .filter((e) => e.kind === "user")
        .map((e) => ({ entry: e, answer: answerText(oneLine(e.text)) }));
    const claims = new Map<AgentEntry, EntryRowView>();
    let from = 0;
    for (const h of answeredQuestions(f)) {
        const at = prompts.findIndex((p, i) => i >= from && p.answer != null && answers(h, p.answer));
        if (h.n == null || at < 0) continue;
        claims.set(prompts[at].entry, { kind: "answered", n: h.n, answer: prompts[at].answer! });
        from = at + 1;
    }
    return claims;
}

// which of a transcript's prompts draw as a brainstorm row, looked up by entry. The history claims prompts only from
// entries that hold the whole transcript: a tail's first same-text prompt is rarely the real answer, which sits before
// it. path: the brainstorm file's, whose first write bounds the claims
export function entryRowViews(
    entries: AgentEntry[],
    records: AnswerRecord[],
    f: BrainstormFile | null,
    transcript: { whole: boolean; path: string | null }
): (entry: AgentEntry) => EntryRowView | null {
    const claims =
        f != null && transcript.whole
            ? historyClaims(entries, f, transcript.path)
            : new Map<AgentEntry, EntryRowView>();
    return (entry) => entryRowView(entry, records, f, claims);
}

function entryRowView(
    entry: AgentEntry,
    records: AnswerRecord[],
    f: BrainstormFile | null,
    claims: Map<AgentEntry, EntryRowView>
): EntryRowView | null {
    if (entry.kind !== "user") return null;
    const text = oneLine(entry.text);
    const mark = MARK_LINE.exec(text);
    if (mark) {
        const note = mark[5].trim();
        return {
            kind: "mark",
            crop: mark[1],
            canvas: mark[2],
            file: mark[3],
            board: mark[4],
            note: note === NO_NOTE || note === "" ? null : note,
        };
    }
    if (f == null) return null;
    const r = recordFor(text, entry.ts, records);
    return r != null ? answerView(r, f) : (claims.get(entry) ?? null);
}
