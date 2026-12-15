// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What is typed in a brainstorm's answer fields, outside the components: the pane remounts per agent, per tab and
// with its surface, and each would drop text held in component state. Keyed on the brainstorm's file, so the Agent
// pane and the Cockpit zoom share it.

import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom } from "jotai";
import { atomFamily } from "jotai/utils";

export type AnswerDraftOf =
    // the judging view and the question that follows it have one n, and so one draft
    | { kind: "question"; n: number }
    // by its text too: a later check's question 1 is another question
    | { kind: "builder"; index: number; text: string }
    // the line typed while no question is open
    | { kind: "line" };

export const answerDraftAtom = atomFamily((_key: string) => atom("") as PrimitiveAtom<string>);

export function answerDraftKey(path: string, of: AnswerDraftOf): string {
    switch (of.kind) {
        case "question":
            return JSON.stringify([path, of.kind, of.n]);
        case "builder":
            return JSON.stringify([path, of.kind, of.index, of.text]);
        case "line":
            return JSON.stringify([path, of.kind]);
    }
}

// typed: the draft as it was when the send went out; text typed since stays
export function clearSentAnswer(key: string, typed: string): void {
    globalStore.set(answerDraftAtom(key), (cur) => (cur === typed ? "" : cur));
}
