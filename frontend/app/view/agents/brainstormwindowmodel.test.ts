// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { AnswerOption, BrainstormFile, BrainstormQuestion, HistoryEntry } from "./brainstormmodel";
import {
    partOpenBoard,
    questionScope,
    scopeOpenBoard,
    windowBasis,
    windowScope,
    type WindowBasis,
} from "./brainstormwindowmodel";
import type { CanvasBoard } from "./canvasmodel";
import { windowTabs, type WindowScope } from "./canvaswindowmodel";

const file = (over: Partial<BrainstormFile> = {}): BrainstormFile => ({
    v: 1,
    title: "Lag alerts",
    spec: "",
    canvas: "topic",
    question: null,
    working: null,
    parts: [],
    history: [],
    done: false,
    check: null,
    run: null,
    ...over,
});

const opt = (label: string, boards?: string[], over: Partial<AnswerOption> = {}): AnswerOption => ({
    label,
    detail: `${label} detail`,
    ...(boards ? { boards } : {}),
    ...over,
});

const asked = (
    options: AnswerOption[] | undefined,
    partBoards: string[],
    over: Partial<BrainstormQuestion> = {},
    fileOver: Partial<BrainstormFile> = {}
): BrainstormFile =>
    file({
        parts: [{ id: "layout", title: "Layout", state: "asked", body: "", boards: partBoards }],
        question: { n: 3, text: "Which layout?", part: "layout", options, ...over },
        ...fileOver,
    });

const tabLabels = (s: WindowScope | null) => s?.tabs.map((t) => [t.board, t.label]);

describe("questionScope tabs", () => {
    const L = "Left-rail.dc.html";
    const P = "Page.dc.html";
    const T = "Top.dc.html";

    it.each([
        ["an answer's only board is named by the answer", [opt("Rail", [L]), opt("Strip")], [L], [[L, "1 · Rail"]]],
        [
            "an answer with several boards labels each by its board",
            [opt("Rail", [L, T]), opt("Strip")],
            [L, T],
            [
                [L, "1 · Left-rail"],
                [T, "1 · Top"],
            ],
        ],
        [
            "a board two answers share is one tab listing both numbers",
            [opt("Rail", [L]), opt("Strip"), opt("Both", [L])],
            [L],
            [[L, "1, 3 · Left-rail"]],
        ],
        ["one board no answer names is Every answer", [opt("A"), opt("B")], [P], [[P, "Every answer"]]],
        [
            "several Every answer boards keep their names, in the part's order",
            [opt("A"), opt("B")],
            [T, P],
            [
                [T, "Every answer · Top"],
                [P, "Every answer · Page"],
            ],
        ],
        [
            "answers first in answer order, a shared board at its first answer, Every answer last",
            [opt("A", [T]), opt("B", [L, T])],
            [P, L, T],
            [
                [T, "1, 2 · Top"],
                [L, "2 · Left-rail"],
                [P, "Every answer"],
            ],
        ],
        [
            "a question with no options shows the part's boards as Every answer",
            undefined,
            [L, P],
            [
                [L, "Every answer · Left-rail"],
                [P, "Every answer · Page"],
            ],
        ],
    ])("%s", (_name, options, partBoards, expected) => {
        const scope = questionScope(asked(options, partBoards), partBoards, false);
        expect(tabLabels(scope)).toEqual(expected);
    });

    it("leaves out boards that are not on the canvas, and relabels by what is left", () => {
        const f = asked([opt("Rail", [L, T]), opt("Strip")], [P]);
        expect(tabLabels(questionScope(f, [L, P], false))).toEqual([
            [L, "1 · Rail"],
            [P, "Every answer"],
        ]);
    });

    it("names an answer's boards that sit outside the asked part", () => {
        expect(tabLabels(questionScope(asked([opt("Rail", [L])], [P]), [L, P], false))).toEqual([
            [L, "1 · Rail"],
            [P, "Every answer"],
        ]);
    });
});

describe("questionScope answers and source", () => {
    const L = "Left-rail.dc.html";
    const P = "Page.dc.html";

    it("an answer tab carries the 0-based numbers of the answers that own it, an Every answer tab none", () => {
        const f = asked([opt("Rail", [L]), opt("Strip"), opt("Both", [L])], [L, P]);
        expect(questionScope(f, [L, P], false)?.tabs.map((t) => [t.board, t.answers])).toEqual([
            [L, [0, 2]],
            [P, []],
        ]);
    });

    it("the source carries the question's n and text", () => {
        expect(questionScope(asked([opt("A", [L])], [L]), [L], false)?.source).toEqual({
            kind: "question",
            n: 3,
            text: "Which layout?",
            judging: false,
        });
    });

    it("while the judge weighs, the approaches are the answers", () => {
        const f = asked([opt("Ignored", [P])], [L, P], {
            approaches: [
                { name: "Rail", description: "a rail", facts: ["f"], boards: [L] },
                { name: "Strip", description: "a strip", facts: [] },
            ],
        });
        const scope = questionScope({ ...f, working: "Weighing." }, [L, P], true);
        expect(scope?.source).toMatchObject({ judging: true });
        expect(scope?.tabs).toEqual([
            { board: L, label: "1 · Rail", answers: [0] },
            { board: P, label: "Every answer", answers: [] },
        ]);
    });

    it("is null with no question, with no canvas, with nothing on the canvas to draw", () => {
        const f = asked([opt("A", [L])], [L]);
        expect(questionScope({ ...f, question: null }, [L], false)).toBeNull();
        expect(questionScope({ ...f, canvas: undefined }, [L], false)).toBeNull();
        expect(questionScope(f, [], false)).toBeNull();
    });

    it("is null while the agent writes over the question, except in the judge's wait", () => {
        const f = asked([opt("A", [L])], [L], { approaches: [{ name: "X", description: "", facts: [], boards: [L] }] });
        expect(questionScope({ ...f, working: "Writing up your answer." }, [L], false)).toBeNull();
        expect(questionScope({ ...f, working: "Weighing." }, [L], true)).not.toBeNull();
    });
});

describe("windowScope", () => {
    const L = "Left-rail.dc.html";
    const LF = "Left-rail-failed.dc.html";
    const T = "Top-strip.dc.html";
    const R = "Title-row.dc.html";
    const S = "Run-sheet-today.dc.html";
    const D = "Dense.dc.html";
    const A = "Airy.dc.html";
    const M = "Main.dc.html";
    const TL = "Timeline.dc.html";
    const B = "Spare.dc.html";
    const board = (name: string, title?: string): CanvasBoard => ({
        name,
        x: 0,
        y: 0,
        w: 1440,
        h: 900,
        ...(title ? { title } : {}),
    });
    const BOARDS = [M, D, A, S, L, LF, T, R, TL].map((n) => board(n));
    // question 1 decided Dense over Airy; question 2 asks where the run's status sits
    const decided: HistoryEntry = {
        kind: "question",
        n: 1,
        q: "How dense?",
        a: "Dense",
        into: ["density"],
        options: [opt("Dense", [D]), opt("Airy", [A])],
        picked: 0,
    };
    const run = file({
        parts: [
            { id: "density", title: "Density", state: "yours", gist: "Dense rows.", body: "", boards: [D] },
            { id: "status", title: "Run status", state: "asked", body: "", boards: [S] },
            { id: "timeline", title: "Timeline", state: "yours", gist: "A timeline.", body: "", boards: [TL] },
        ],
        history: [decided],
        question: {
            n: 2,
            text: "Where should a run's status sit on the run sheet?",
            part: "status",
            options: [opt("Left rail", [L, LF]), opt("Top strip", [T]), opt("Title row", [R])],
        },
    });
    const labels = (basis: WindowBasis, boards = BOARDS) =>
        windowTabs(windowScope(basis, boards), boards).map((t) => t.label);

    it("with a question open, its answers by number, Every answer, then the rest as Other mockups", () => {
        expect(labels(windowBasis(run, "topic", false))).toEqual([
            "1 · Left-rail",
            "1 · Left-rail-failed",
            "2 · Top strip",
            "3 · Title row",
            "Every answer",
            "Other mockups · 4",
        ]);
    });

    it("with no question open, every mockup in canvas order, named by its answer, its part, its title, else its file", () => {
        const after = { ...run, question: null };
        const boards = [board(M, "Today's screen"), board(D), board(A), board(TL), board(B)];
        const scope = windowScope(windowBasis(after, "topic", false), boards);
        expect(scope.source).toEqual({ kind: "canvas" });
        expect(windowTabs(scope, boards).map((t) => t.label)).toEqual([
            "Today's screen",
            "1 · Dense",
            "2 · Airy",
            "Timeline",
            "Spare",
        ]);
        expect(scope.tabs.every((t) => t.answers.length === 0)).toBe(true);
    });

    it("the agent writing over the question reads as no question open, its answers still naming their mockups", () => {
        const writing = { ...run, working: "Writing up your answer." };
        expect(labels(windowBasis(writing, "topic", false), [board(L), board(T), board(S)])).toEqual([
            "1 · Left rail",
            "2 · Top strip",
            "Run status",
        ]);
    });

    it("a part with several mockups adds each one's file to its title", () => {
        const f = file({ parts: [{ id: "p", title: "Layout", state: "yours", body: "", boards: [L, T] }] });
        expect(labels(windowBasis(f, "topic", false), [board(L), board(T)])).toEqual([
            "Layout · Left-rail",
            "Layout · Top-strip",
        ]);
    });

    it("a canvas that is not the brainstorm's, or no brainstorm, names every mockup by its title or file", () => {
        const boards = [board(L, "The rail"), board(T)];
        expect(labels(windowBasis(run, "another", false), boards)).toEqual(["The rail", "Top-strip"]);
        expect(labels(windowBasis(null, "topic", false), boards)).toEqual(["The rail", "Top-strip"]);
    });

    it("the judge's wait opens on the approaches", () => {
        const weighing = {
            ...run,
            working: "Weighing.",
            question: { ...run.question!, approaches: [{ name: "Rail", description: "", facts: [], boards: [L] }] },
        };
        const basis = windowBasis({ ...weighing, judging: true }, "topic", false);
        expect(basis.judging).toBe(true);
        expect(windowBasis(weighing, "topic", false).judging).toBe(false);
        expect(windowScope(basis, BOARDS).source).toMatchObject({ kind: "question", judging: true });
        expect(labels(basis)[0]).toBe("1 · Rail");
    });
});

describe("partOpenBoard", () => {
    const f = file({
        parts: [{ id: "layout", title: "Layout", state: "yours", body: "", boards: ["Gone.dc.html", "A.dc.html"] }],
    });

    it("is the part's first mockup on the canvas, else null", () => {
        expect(partOpenBoard(f, "layout", ["A.dc.html"])).toBe("A.dc.html");
        expect(partOpenBoard(f, "layout", [])).toBeNull();
        expect(partOpenBoard(f, "nope", ["A.dc.html"])).toBeNull();
    });
});

describe("scopeOpenBoard", () => {
    const scope: WindowScope = {
        source: { kind: "question", n: 1, text: "q", judging: false },
        tabs: [
            { board: "a.dc.html", label: "", answers: [0, 2] },
            { board: "b.dc.html", label: "", answers: [1] },
            { board: "c.dc.html", label: "", answers: [] },
        ],
    };

    it.each([
        ["the answer's first tab", 1, "b.dc.html"],
        ["the first tab that lists a shared answer", 2, "a.dc.html"],
        ["the first tab with no answer focused", null, "a.dc.html"],
        ["the first tab for an answer with no board", 5, "a.dc.html"],
    ])("%s", (_name, answer, expected) => {
        expect(scopeOpenBoard(scope, answer)).toBe(expected);
    });

    it("is null for a scope with no tabs", () => {
        expect(scopeOpenBoard({ ...scope, tabs: [] }, 0)).toBeNull();
    });
});
