// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { describe, expect, it } from "vitest";
import { tabKey } from "./workspacemodel";
import { noteTabAtom, openNewNoteTab, openNoteTab } from "./workspacenotestore";
import { closeWorkspaceTab, workspaceAtom } from "./workspacestore";

let seq = 0;
const pane = () => `note-pane-${++seq}`;
const note = (id: string, title = "Restart checklist", body = "1. Close Arc"): UserNote => ({
    id,
    title,
    body,
    day: "2026-10-08",
    rev: "r1",
});
const keys = (paneKey: string) => globalStore.get(workspaceAtom(paneKey)).tabs.map(tabKey);
const stateOf = (paneKey: string, ref: string) => globalStore.get(noteTabAtom(paneKey, ref));

describe("openNoteTab", () => {
    it("opens the note's tab shown, in the reading view", () => {
        const p = pane();
        openNoteTab(p, note("n1"), false);
        expect(keys(p)).toEqual(["note:n1"]);
        expect(globalStore.get(workspaceAtom(p)).active).toBe("note:n1");
        expect(stateOf(p, "n1")).toEqual({ mode: "read", draft: null, armed: null });
    });

    it("opens it in the editor on the note's text when asked to edit", () => {
        const p = pane();
        openNoteTab(p, note("n1"), true);
        expect(stateOf(p, "n1")).toEqual({
            mode: "edit",
            draft: {
                id: "n1",
                title: "Restart checklist",
                body: "1. Close Arc",
                saved: { title: "Restart checklist", body: "1. Close Arc" },
                rev: "r1",
            },
            armed: null,
        });
    });

    it("shows the open tab again rather than adding a second, keeping a draft it holds", () => {
        const p = pane();
        openNoteTab(p, note("n1"), true);
        const draft = { ...stateOf(p, "n1").draft!, body: "edited" };
        globalStore.set(noteTabAtom(p, "n1"), { ...stateOf(p, "n1"), draft });
        openNoteTab(p, note("n2"), false);
        openNoteTab(p, note("n1"), false);
        openNoteTab(p, note("n1"), true);
        expect(keys(p)).toEqual(["note:n1", "note:n2"]);
        expect(globalStore.get(workspaceAtom(p)).active).toBe("note:n1");
        expect(stateOf(p, "n1")).toMatchObject({ mode: "edit", draft: { body: "edited" } });
    });

    it("switches a shown reading tab to the editor when asked to edit", () => {
        const p = pane();
        openNoteTab(p, note("n1"), false);
        openNoteTab(p, note("n1"), true);
        expect(stateOf(p, "n1")).toMatchObject({ mode: "edit", draft: { id: "n1", body: "1. Close Arc" } });
    });

    it("starts a closed tab over in the reading view when it opens again", () => {
        const p = pane();
        openNoteTab(p, note("n1"), true);
        closeWorkspaceTab(p, "note:n1");
        openNoteTab(p, note("n1"), false);
        expect(stateOf(p, "n1")).toEqual({ mode: "read", draft: null, armed: null });
    });

    it("keeps each pane's tab state apart", () => {
        const a = pane();
        const b = pane();
        openNoteTab(a, note("n1"), true);
        openNoteTab(b, note("n1"), false);
        expect(stateOf(a, "n1").mode).toBe("edit");
        expect(stateOf(b, "n1").mode).toBe("read");
    });
});

describe("openNewNoteTab", () => {
    it("opens a new note's tab in the editor, titled with the trimmed query, each under a ref of its own", () => {
        const p = pane();
        openNewNoteTab(p, "  shelf tags  ");
        openNewNoteTab(p, "");
        const [first, second] = globalStore.get(workspaceAtom(p)).tabs;
        expect(first.kind === "note" && second.kind === "note").toBe(true);
        const refs = [first, second].map((t) => (t.kind === "note" ? t.ref : ""));
        expect(refs[0]).toMatch(/^new:/);
        expect(refs[1]).toMatch(/^new:/);
        expect(refs[0]).not.toBe(refs[1]);
        expect(globalStore.get(workspaceAtom(p)).active).toBe(`note:${refs[1]}`);
        expect(stateOf(p, refs[0])).toEqual({
            mode: "edit",
            draft: { id: null, title: "shelf tags", body: "", saved: { title: "", body: "" } },
            armed: null,
        });
        expect(stateOf(p, refs[1]).draft?.title).toBe("");
    });
});
