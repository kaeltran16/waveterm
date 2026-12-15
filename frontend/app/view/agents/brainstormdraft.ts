// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What is typed in a brainstorm's answer fields and its parts' edit boxes, outside the components: the pane remounts per agent, per tab and
// with its surface, and each would drop text held in component state. Keyed on the brainstorm's file, so the Agent
// pane and the Cockpit zoom share it.

import { globalStore } from "@/app/store/jotaiStore";
import { atom, useAtom, type PrimitiveAtom } from "jotai";
import { atomFamily } from "jotai/utils";
import { useState } from "react";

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

// null: no edit is open on the part, which an emptied box is not
export const partEditAtom = atomFamily((_key: string) => atom(null) as PrimitiveAtom<string | null>);

export function partEditKey(path: string, part: string): string {
    return JSON.stringify([path, part]);
}

// typed: the edit as it was when the send went out; text typed since keeps the box open
export function clearSentEdit(key: string, typed: string): void {
    globalStore.set(partEditAtom(key), (cur) => (cur === typed ? null : cur));
}

// a part's edit for a row that draws it. pressed: this row's own Edit opened the box, so it fades in and takes the
// focus; one that came back with the pane does neither
export function usePartEdit(path: string, part: string) {
    const key = partEditKey(path, part);
    const [edit, setEdit] = useAtom(partEditAtom(key));
    const [pressed, setPressed] = useState(false);
    const start = (body: string) => {
        setPressed(true);
        setEdit(body);
    };
    const cancel = () => {
        setPressed(false);
        setEdit(null);
    };
    const sent = (typed: string) => {
        setPressed(false);
        clearSentEdit(key, typed);
    };
    return { edit, pressed, start, type: setEdit, cancel, sent };
}
