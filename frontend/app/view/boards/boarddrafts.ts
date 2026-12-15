// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// What is typed on the Boards surface, outside the components because the surface unmounts on a switch: each board's
// ask box, and each ask form's name and question, with the Escape that asks before it drops them.

import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom } from "jotai";
import { atomFamily } from "jotai/utils";
import type { BoardFormRequest } from "./boardformrequest";
import { askTextAfter } from "./boardtalkmodel";

export const askDraftAtom = atomFamily((_boardId: string) => atom("") as PrimitiveAtom<string>);

export function settleAskDraft(boardId: string, asked: string, ok: boolean): void {
    globalStore.set(askDraftAtom(boardId), (cur) => askTextAfter(cur, asked, ok));
}

export interface FormFields {
    name: string;
    question: string;
    // Escape was pressed once over typed text: the next one drops it
    armed: boolean;
}

// null = nothing typed, so the form shows what its request starts it with
export const formDraftAtom = atomFamily(
    (_key: string) => atom<FormFields | null>(null) as PrimitiveAtom<FormFields | null>
);

// by the request that opened the form. A thing goes by its ids, not its title, which a rename changes
export function formDraftKey(req: BoardFormRequest): string {
    switch (req.kind) {
        case "about": {
            const { kind, ref, channelid, path } = req.about;
            return JSON.stringify([req.kind, req.channelId, kind, ref, channelid ?? "", path ?? ""]);
        }
        case "handoff":
            return JSON.stringify([req.kind, req.channelId, req.fromBoardId]);
        case "briefing":
            return JSON.stringify([req.kind, req.channelId, req.fromBoardId, req.turnId]);
        case "new":
            return JSON.stringify([req.kind, req.channelId]);
    }
}

export function initialQuestion(req: BoardFormRequest): string {
    return req.kind === "briefing" ? req.ask : "";
}

export function formFields(req: BoardFormRequest, draft: FormFields | null): FormFields {
    return draft ?? { name: "", question: initialQuestion(req), armed: false };
}

const draftOf = (req: BoardFormRequest) => formDraftAtom(formDraftKey(req));

export function typeInForm(req: BoardFormRequest, patch: Partial<Pick<FormFields, "name" | "question">>): void {
    globalStore.set(draftOf(req), (cur) => ({ ...formFields(req, cur), ...patch, armed: false }));
}

export function clearFormDraft(req: BoardFormRequest): void {
    globalStore.set(draftOf(req), null);
}

export function disarmForm(req: BoardFormRequest): void {
    globalStore.set(draftOf(req), (cur) => (cur?.armed ? { ...cur, armed: false } : cur));
}

// whether the form closes: over typed text the first press only arms
export function escapeForm(req: BoardFormRequest): boolean {
    const cur = formFields(req, globalStore.get(draftOf(req)));
    const typed = cur.name.trim() !== "" || (cur.question.trim() !== "" && cur.question !== initialQuestion(req));
    if (typed && !cur.armed) {
        globalStore.set(draftOf(req), { ...cur, armed: true });
        return false;
    }
    clearFormDraft(req);
    return true;
}
