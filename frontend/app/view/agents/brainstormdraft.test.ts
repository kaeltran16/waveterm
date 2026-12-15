// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { describe, expect, it } from "vitest";
import {
    answerDraftAtom,
    answerDraftKey,
    clearSentAnswer,
    clearSentEdit,
    partEditAtom,
    partEditKey,
    type AnswerDraftOf,
} from "./brainstormdraft";

const PATH = "/repo/.superpowers/brainstorm/lag/brainstorm.json";
const typed = (path: string, of: AnswerDraftOf) => globalStore.get(answerDraftAtom(answerDraftKey(path, of)));
const type = (path: string, of: AnswerDraftOf, text: string) =>
    globalStore.set(answerDraftAtom(answerDraftKey(path, of)), text);

describe("the brainstorm's typed answers", () => {
    it("come back for the same question, and no other field sees them", () => {
        const q1: AnswerDraftOf = { kind: "question", n: 1 };
        type(PATH, q1, "half an answer");
        expect(typed(PATH, { kind: "question", n: 1 })).toBe("half an answer");
        const others: [string, AnswerDraftOf][] = [
            [PATH, { kind: "question", n: 2 }],
            [PATH, { kind: "builder", index: 1, text: "Which shell?" }],
            [PATH, { kind: "line" }],
            ["/repo/.superpowers/brainstorm/other/brainstorm.json", q1],
        ];
        expect(others.map(([path, of]) => typed(path, of))).toEqual(["", "", "", ""]);
    });

    it("keep a later check's question 1 apart from this one's", () => {
        type(PATH, { kind: "builder", index: 1, text: "Which port?" }, "5174");
        expect(typed(PATH, { kind: "builder", index: 1, text: "Which port?" })).toBe("5174");
        expect(typed(PATH, { kind: "builder", index: 1, text: "Which host?" })).toBe("");
        expect(typed(PATH, { kind: "builder", index: 2, text: "Which port?" })).toBe("");
    });

    it("clear only the sent one, and keep what was typed while it went out", () => {
        const q3: AnswerDraftOf = { kind: "question", n: 3 };
        const line: AnswerDraftOf = { kind: "line" };
        type(PATH, q3, "the answer");
        type(PATH, line, "a pushback");
        clearSentAnswer(answerDraftKey(PATH, q3), "the answer");
        expect([typed(PATH, q3), typed(PATH, line)]).toEqual(["", "a pushback"]);
        type(PATH, line, "a pushback, and more");
        clearSentAnswer(answerDraftKey(PATH, line), "a pushback");
        expect(typed(PATH, line)).toBe("a pushback, and more");
    });
});

describe("the edits open on a brainstorm's parts", () => {
    const OTHER = "/repo/.superpowers/brainstorm/other/brainstorm.json";
    const edit = (path: string, part: string) => globalStore.get(partEditAtom(partEditKey(path, part)));
    const setEdit = (path: string, part: string, text: string | null) =>
        globalStore.set(partEditAtom(partEditKey(path, part)), text);

    it("belong to one part of one file, and an emptied one is still open", () => {
        setEdit(PATH, "queue", "oldest first");
        expect([edit(PATH, "queue"), edit(PATH, "banner"), edit(OTHER, "queue")]).toEqual(["oldest first", null, null]);
        setEdit(PATH, "queue", "");
        expect(edit(PATH, "queue")).toBe("");
    });

    it("close when the text they sent went through, and stay open over text typed since", () => {
        setEdit(PATH, "who", "every run");
        setEdit(PATH, "what", "every run");
        clearSentEdit(partEditKey(PATH, "who"), "every run");
        expect([edit(PATH, "who"), edit(PATH, "what")]).toEqual([null, "every run"]);
        setEdit(PATH, "what", "every run, and the Finals");
        clearSentEdit(partEditKey(PATH, "what"), "every run");
        expect(edit(PATH, "what")).toBe("every run, and the Finals");
    });
});
