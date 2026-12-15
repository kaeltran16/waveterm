// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { describe, expect, it } from "vitest";
import {
    askDraftAtom,
    clearFormDraft,
    disarmForm,
    escapeForm,
    formDraftAtom,
    formDraftKey,
    formFields,
    settleAskDraft,
    typeInForm,
} from "./boarddrafts";
import type { BoardFormRequest } from "./boardformrequest";

const AGENT: BoardSource = { kind: "agent", ref: "tab-1", title: "claude · loom" };
const BRIEFING: BoardSource = { kind: "briefing", ref: "", title: "claude · loom" };
const form = (kind: string, channelId: string): BoardFormRequest => {
    switch (kind) {
        case "about":
            return { kind, channelId, about: AGENT };
        case "handoff":
            return { kind, channelId, fromBoardId: "b1" };
        case "briefing":
            return { kind, channelId, fromBoardId: "b1", turnId: "t1", about: BRIEFING, ask: "how it lands" };
        default:
            return { kind: "new", channelId };
    }
};
const shown = (req: BoardFormRequest) => formFields(req, globalStore.get(formDraftAtom(formDraftKey(req))));

describe("the ask box's draft", () => {
    it("is its board's own, and only a landed ask clears it", () => {
        globalStore.set(askDraftAtom("b1"), "where does it wait?");
        globalStore.set(askDraftAtom("b2"), "another question");
        settleAskDraft("b1", "where does it wait?", false);
        expect(globalStore.get(askDraftAtom("b1"))).toBe("where does it wait?");
        settleAskDraft("b1", "where does it wait?", true);
        expect([globalStore.get(askDraftAtom("b1")), globalStore.get(askDraftAtom("b2"))]).toEqual([
            "",
            "another question",
        ]);
    });
});

describe("an ask form's draft", () => {
    it.each<[string, BoardFormRequest, BoardFormRequest]>([
        ["another project's new board", form("new", "keys"), form("new", "keys-2")],
        ["a form about a thing", form("new", "keys"), form("about", "keys")],
        [
            "another thing",
            form("about", "keys"),
            { kind: "about", channelId: "keys", about: { ...AGENT, ref: "tab-2" } },
        ],
        [
            "another kind of thing with the same id",
            form("about", "keys"),
            { kind: "about", channelId: "keys", about: { ...AGENT, kind: "run" } },
        ],
        ["a copy of another board", form("handoff", "keys"), { kind: "handoff", channelId: "keys", fromBoardId: "b2" }],
        ["a briefing on the same board", form("handoff", "keys"), form("briefing", "keys")],
        [
            "another turn's briefing",
            form("briefing", "keys"),
            { ...form("briefing", "keys"), turnId: "t2" } as BoardFormRequest,
        ],
    ])("does not show in %s", (_name, mine, other) => {
        typeInForm(mine, { name: "Mine", question: "my question" });
        expect(shown(mine)).toMatchObject({ name: "Mine", question: "my question" });
        expect(shown(other).name).toBe("");
        expect(shown(other).question).not.toBe("my question");
        clearFormDraft(mine);
    });

    it("is the same for a thing that was renamed since", () => {
        typeInForm(form("about", "renamed"), { name: "Mine" });
        expect(shown({ kind: "about", channelId: "renamed", about: { ...AGENT, title: "new name" } }).name).toBe(
            "Mine"
        );
    });

    it("starts a briefing from its question only without a draft, so an emptied one stays empty", () => {
        const req = form("briefing", "initial");
        expect(shown(req).question).toBe("how it lands");
        typeInForm(req, { name: "Landing" });
        expect(shown(req)).toMatchObject({ name: "Landing", question: "how it lands" });
        typeInForm(req, { question: "" });
        expect(shown(req).question).toBe("");
        clearFormDraft(req);
        expect(shown(req)).toMatchObject({ name: "", question: "how it lands" });
    });

    it("clears alone", () => {
        typeInForm(form("new", "a"), { name: "A" });
        typeInForm(form("new", "b"), { name: "B" });
        clearFormDraft(form("new", "a"));
        expect([shown(form("new", "a")).name, shown(form("new", "b")).name]).toEqual(["", "B"]);
    });
});

describe("Escape on an ask form", () => {
    it.each<[string, BoardFormRequest, Partial<{ name: string; question: string }> | null]>([
        ["nothing typed", form("new", "esc-empty"), null],
        ["only spaces", form("new", "esc-spaces"), { name: "  " }],
        ["a briefing's question as it came", form("briefing", "esc-initial"), { question: "how it lands" }],
    ])("closes at once over %s", (_name, req, patch) => {
        if (patch != null) {
            typeInForm(req, patch);
        }
        expect(escapeForm(req)).toBe(true);
    });

    it("keeps typed text on the first press, and drops it on the second", () => {
        const req = form("new", "esc-typed");
        typeInForm(req, { question: "half" });
        expect(escapeForm(req)).toBe(false);
        expect(shown(req)).toEqual({ name: "", question: "half", armed: true });
        expect(escapeForm(req)).toBe(true);
        expect(shown(req)).toEqual({ name: "", question: "", armed: false });
    });

    it.each<[string, (req: BoardFormRequest) => void]>([
        ["typing", (req) => typeInForm(req, { name: "more" })],
        ["leaving", (req) => disarmForm(req)],
    ])("asks again after %s", (what, act) => {
        const req = form("new", `esc-${what}`);
        typeInForm(req, { name: "half" });
        escapeForm(req);
        act(req);
        expect(shown(req).armed).toBe(false);
        expect(escapeForm(req)).toBe(false);
    });
});
