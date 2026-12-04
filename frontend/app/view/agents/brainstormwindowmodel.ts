// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// The brainstorm side of the canvas window: the tabs it opens with, however it is opened.

import {
    judgeWait,
    optionNumber,
    questionBoardLayout,
    type AnswerOption,
    type BrainstormFile,
    type BrainstormPart,
    type BrainstormQuestion,
} from "./brainstormmodel";
import { boardLabel, type CanvasBoard } from "./canvasmodel";
import type { ScopeSource, ScopeTab, WindowScope } from "./canvaswindowmodel";

const EVERY_ANSWER = "Every answer";

// questionBoardLayout only asks whether the canvas is served, which a scope does not need
const SERVED = "";

// while the judge weighs, the approaches are the answers
function answerLabels(q: BrainstormQuestion, judging: boolean): string[] {
    return judging ? (q.approaches ?? []).map((a) => a.name) : (q.options ?? []).map((o) => o.label);
}

// the answers' boards in answer order, a board several answers name once, at its first answer
function answerBoards(rows: string[][]): Map<string, number[]> {
    const named = new Map<string, number[]>();
    rows.forEach((row, i) => row.forEach((b) => named.set(b, [...(named.get(b) ?? []), i])));
    return named;
}

// a board one answer names, and that answer names no other, takes the answer's label; any other answer board keeps
// its own name behind the numbers of the answers that name it
function answerTabLabel(board: string, owners: number[], rows: string[][], labels: string[]): string {
    if (owners.length === 1 && rows[owners[0]].length === 1) {
        return `${optionNumber(owners[0])} · ${labels[owners[0]]}`;
    }
    return `${owners.map(optionNumber).join(", ")} · ${boardLabel(board)}`;
}

export function questionScope(f: BrainstormFile, onCanvas: string[], judging: boolean): WindowScope | null {
    const q = f.question;
    if (q == null || (f.working != null && !judging)) {
        return null;
    }
    const layout = questionBoardLayout(f, SERVED, onCanvas, judging);
    if (layout == null) {
        return null;
    }
    const labels = answerLabels(q, judging);
    const tabs: ScopeTab[] = [...answerBoards(layout.rows)].map(([board, owners]) => ({
        board,
        label: answerTabLabel(board, owners, layout.rows, labels),
        answers: owners,
    }));
    const shared = layout.shared.filter((b) => onCanvas.includes(b));
    for (const board of shared) {
        const label = shared.length === 1 ? EVERY_ANSWER : `${EVERY_ANSWER} · ${boardLabel(board)}`;
        tabs.push({ board, label, answers: [] });
    }
    if (tabs.length === 0) {
        return null;
    }
    const source: ScopeSource = { kind: "question", n: q.n, text: q.text, judging };
    return { source, tabs };
}

// what the window's tabs are read from, taken when it opens so they stay put while the brainstorm moves on: the
// brainstorm's file while it draws on this canvas, else none
export type WindowBasis = { file: BrainstormFile | null; judging: boolean };

export function windowBasis(f: BrainstormFile | null, topic: string, linePending: boolean): WindowBasis {
    return f != null && f.canvas === topic
        ? { file: f, judging: judgeWait(f, linePending) }
        : { file: null, judging: false };
}

// The window's tabs, the one place they are decided: the open question's answers, else every mockup on the canvas in
// canvas order, named by the answer or part it belongs to. boards is the canvas as it is now, so a mockup written
// while the window is open still shows
export function windowScope(basis: WindowBasis, boards: CanvasBoard[]): WindowScope {
    const f = basis.file;
    const onCanvas = boards.map((b) => b.name);
    const asked = f != null ? questionScope(f, onCanvas, basis.judging) : null;
    if (asked != null) {
        return asked;
    }
    const tabs: ScopeTab[] = boards.map((b) => {
        const p = f != null ? owningPart(f, b.name) : undefined;
        const named = f != null ? (answerName(f, b.name, onCanvas) ?? partName(p, b.name, onCanvas)) : null;
        return { board: b.name, label: named ?? b.title ?? boardLabel(b.name), answers: [] };
    });
    return { source: { kind: "canvas" }, tabs };
}

function owningPart(f: BrainstormFile, board: string): BrainstormPart | undefined {
    return f.parts.find((p) => p.boards?.includes(board));
}

// the newest answer that names the board: the question the agent is writing over, then the decided ones, newest first
function answerName(f: BrainstormFile, board: string, onCanvas: string[]): string | null {
    const decided = f.history.filter((h) => h.kind === "question" && h.superseded !== true).map((h) => h.options);
    const asked: (AnswerOption[] | undefined)[] = [f.question?.options, ...decided.reverse()];
    for (const options of asked) {
        const rows = (options ?? []).map((o) => [...new Set(o.boards ?? [])].filter((b) => onCanvas.includes(b)));
        const owners = rows.flatMap((r, i) => (r.includes(board) ? [i] : []));
        if (owners.length > 0) {
            return answerTabLabel(
                board,
                owners,
                rows,
                options!.map((o) => o.label)
            );
        }
    }
    return null;
}

// a part's only mockup on the canvas takes its title; several keep their names behind it
function partName(p: BrainstormPart | undefined, board: string, onCanvas: string[]): string | null {
    if (p == null) {
        return null;
    }
    const shown = (p.boards ?? []).filter((b) => onCanvas.includes(b));
    return shown.length > 1 ? `${p.title} · ${boardLabel(board)}` : p.title;
}

// where `o` opens the window from a part: its first mockup on the canvas
export function partOpenBoard(f: BrainstormFile, partId: string, onCanvas: string[]): string | null {
    return f.parts.find((p) => p.id === partId)?.boards?.find((b) => onCanvas.includes(b)) ?? null;
}

// where `o` opens on a question: the focused answer's first tab, else the scope's first
export function scopeOpenBoard(scope: WindowScope, answer: number | null): string | null {
    const named = answer == null ? undefined : scope.tabs.find((t) => t.answers.includes(answer));
    return (named ?? scope.tabs[0])?.board ?? null;
}
