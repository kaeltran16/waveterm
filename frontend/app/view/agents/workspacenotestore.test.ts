// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: {
        NoteListCommand: vi.fn(),
        NoteAddCommand: vi.fn(),
        NoteUpdateCommand: vi.fn(),
    },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));

import { NOTE_GONE_ON_SAVE, noteTitleError, OVERWRITE_ARM } from "@/app/cockpit/palette-notes";
import { paletteNotesAtom } from "@/app/cockpit/palette-notesstore";
import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { tabKey } from "./workspacemodel";
import {
    editNoteDraft,
    editNoteTab,
    noteFieldLeft,
    noteKeyUp,
    noteTabAtom,
    noteTabBack,
    noteTabCloses,
    openNewNoteTab,
    openNoteTab,
    resumeNoteTab,
    saveNoteTab,
    takeEditorFocus,
} from "./workspacenotestore";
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
            draft: { id: null, title: "shelf tags", body: "", saved: { title: "shelf tags", body: "" } },
            armed: null,
        });
        expect(stateOf(p, refs[1]).draft?.title).toBe("");
    });
});

// a note tab in the editor with its body changed to "edited"
function changed(p: string, id = "n1"): void {
    openNoteTab(p, note(id), true);
    editNoteDraft(p, id, { body: "edited" });
}

const newRef = (p: string): string => {
    const t = globalStore.get(workspaceAtom(p)).tabs.at(-1)!;
    return t.kind === "note" ? t.ref : "";
};

describe("editNoteTab", () => {
    beforeEach(() => globalStore.set(paletteNotesAtom, [note("n1", "Restart checklist", "as listed now")]));

    it("switches a reading tab to the editor on the note as the list now holds it", () => {
        const p = pane();
        openNoteTab(p, note("n1"), false);
        expect(editNoteTab(p, "n1")).toBe(true);
        expect(stateOf(p, "n1")).toMatchObject({ mode: "edit", draft: { id: "n1", body: "as listed now" } });
    });

    it("declines a note no longer in the list, leaving the tab reading", () => {
        const p = pane();
        openNoteTab(p, note("gone"), false);
        expect(editNoteTab(p, "gone")).toBe(false);
        expect(stateOf(p, "gone").mode).toBe("read");
    });
});

describe("resumeNoteTab", () => {
    // setSelectionRange clamps an index past the text to its end
    const END = Number.MAX_SAFE_INTEGER;

    it("puts the caret back where it left its field, and only for the next draw", () => {
        const p = pane();
        openNoteTab(p, note("n1"), true);
        takeEditorFocus(p, "n1");
        editNoteDraft(p, "n1", { title: "Restart list" });
        noteFieldLeft(p, "n1", { field: "title", start: 3, end: 7 });
        expect(resumeNoteTab(p, "n1")).toBe(true);
        expect(takeEditorFocus(p, "n1")).toEqual({ field: "title", start: 3, end: 7 });
        expect(takeEditorFocus(p, "n1")).toBeNull();
        // the draft is the one typed, nothing lost
        expect(stateOf(p, "n1").draft).toMatchObject({ title: "Restart list" });
    });

    it("puts it at the body's end when no field has let go of it", () => {
        const p = pane();
        openNoteTab(p, note("n1"), true);
        takeEditorFocus(p, "n1");
        expect(resumeNoteTab(p, "n1")).toBe(true);
        expect(takeEditorFocus(p, "n1")).toEqual({ field: "body", start: END, end: END });
    });

    it("declines in the reading view", () => {
        const p = pane();
        openNoteTab(p, note("n1"), false);
        expect(resumeNoteTab(p, "n1")).toBe(false);
        expect(takeEditorFocus(p, "n1")).toBeNull();
    });

    it("forgets the caret of an edit left for reading, so the next edit starts at the body's end", () => {
        const p = pane();
        globalStore.set(paletteNotesAtom, [note("n1")]);
        openNoteTab(p, note("n1"), true);
        noteFieldLeft(p, "n1", { field: "title", start: 1, end: 1 });
        noteTabBack(p, "n1", "key");
        editNoteTab(p, "n1");
        expect(takeEditorFocus(p, "n1")).toEqual({ field: "body", start: END, end: END });
        expect(resumeNoteTab(p, "n1")).toBe(true);
        expect(takeEditorFocus(p, "n1")).toEqual({ field: "body", start: END, end: END });
    });

    it("starts a new note untitled in its title", () => {
        const p = pane();
        openNewNoteTab(p, "");
        expect(takeEditorFocus(p, newRef(p))).toEqual({ field: "title", start: END, end: END });
    });
});

describe("noteTabBack", () => {
    it("returns an unchanged draft to the reading view at once", () => {
        const p = pane();
        openNoteTab(p, note("n1"), true);
        expect(noteTabBack(p, "n1", "key")).toBe(true);
        expect(stateOf(p, "n1")).toEqual({ mode: "read", draft: null, armed: null });
    });

    it("asks once over unsaved changes, then discards them on the second press", () => {
        const p = pane();
        changed(p);
        noteTabBack(p, "n1", "key");
        expect(stateOf(p, "n1")).toMatchObject({ mode: "edit", draft: { body: "edited" }, armed: { key: "esc" } });
        noteKeyUp(p, "n1", "Escape");
        noteTabBack(p, "n1", "key");
        expect(stateOf(p, "n1")).toEqual({ mode: "read", draft: null, armed: null });
    });

    it("never takes a held key's repeat for the second press", () => {
        const p = pane();
        changed(p);
        noteTabBack(p, "n1", "key");
        noteTabBack(p, "n1", "key");
        noteTabBack(p, "n1", "key");
        expect(stateOf(p, "n1")).toMatchObject({ mode: "edit", armed: { key: "esc" } });
    });

    it("lets a click's arm be confirmed by the next press", () => {
        const p = pane();
        changed(p);
        noteTabBack(p, "n1", "click");
        noteTabBack(p, "n1", "click");
        expect(stateOf(p, "n1").mode).toBe("read");
    });

    it("declines in the reading view, so Esc goes on to the pane's own", () => {
        const p = pane();
        openNoteTab(p, note("n1"), false);
        expect(noteTabBack(p, "n1", "key")).toBe(false);
    });

    it("closes a new note's tab, at once untyped and on the second press once typed", () => {
        const p = pane();
        openNewNoteTab(p, "shelf tags");
        noteTabBack(p, newRef(p), "key");
        expect(keys(p)).toEqual([]);
        openNewNoteTab(p, "shelf tags");
        const ref = newRef(p);
        editNoteDraft(p, ref, { body: "x" });
        noteTabBack(p, ref, "key");
        expect(keys(p)).toEqual([`note:${ref}`]);
        noteKeyUp(p, ref, "Escape");
        noteTabBack(p, ref, "key");
        expect(keys(p)).toEqual([]);
    });
});

describe("noteKeyUp", () => {
    it("disarms on any other key coming up, but not on a modifier", () => {
        const p = pane();
        changed(p);
        noteTabBack(p, "n1", "key");
        noteKeyUp(p, "n1", "Control");
        expect(stateOf(p, "n1").armed).toEqual({ key: "esc", target: "" });
        noteKeyUp(p, "n1", "j");
        expect(stateOf(p, "n1").armed).toBeNull();
    });
});

describe("noteTabCloses", () => {
    it("lets an unchanged tab close at once", () => {
        const p = pane();
        openNoteTab(p, note("n1"), true);
        expect(noteTabCloses(p, "n1", "key")).toBe(true);
    });

    it("asks once over unsaved changes, by x or by its close button", () => {
        const p = pane();
        changed(p);
        expect(noteTabCloses(p, "n1", "key")).toBe(false);
        expect(noteTabCloses(p, "n1", "key")).toBe(false);
        noteKeyUp(p, "n1", "x");
        expect(noteTabCloses(p, "n1", "key")).toBe(true);
        changed(p, "n2");
        expect(noteTabCloses(p, "n2", "click")).toBe(false);
        expect(noteTabCloses(p, "n2", "click")).toBe(true);
    });

    it("lets a click confirm its own arm though a key armed another one just before", () => {
        const p = pane();
        changed(p);
        noteTabBack(p, "n1", "key");
        expect(noteTabCloses(p, "n1", "click")).toBe(false);
        expect(noteTabCloses(p, "n1", "click")).toBe(true);
    });
});

describe("saveNoteTab", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.mocked(RpcApi.NoteListCommand).mockResolvedValue([]);
    });

    it("saves against the rev it was opened at and stays in the editor, nothing left unsaved", async () => {
        const p = pane();
        changed(p);
        vi.mocked(RpcApi.NoteUpdateCommand).mockResolvedValue({ rev: "r2" });
        await saveNoteTab(p, "n1");
        expect(RpcApi.NoteUpdateCommand).toHaveBeenCalledWith(
            {},
            { id: "n1", title: "Restart checklist", body: "edited", baserev: "r1" }
        );
        expect(stateOf(p, "n1")).toEqual({
            mode: "edit",
            draft: {
                id: "n1",
                title: "Restart checklist",
                body: "edited",
                saved: { title: "Restart checklist", body: "edited" },
                rev: "r2",
            },
            armed: null,
        });
    });

    it("refuses a title the title rule refuses, naming it and keeping the text", async () => {
        const p = pane();
        changed(p);
        editNoteDraft(p, "n1", { title: "  " });
        await saveNoteTab(p, "n1");
        expect(RpcApi.NoteUpdateCommand).not.toHaveBeenCalled();
        expect(stateOf(p, "n1")).toMatchObject({ error: noteTitleError("  "), draft: { body: "edited" } });
    });

    it("says a note deleted elsewhere is gone, and keeps the text", async () => {
        const p = pane();
        changed(p);
        vi.mocked(RpcApi.NoteUpdateCommand).mockRejectedValue(new Error("note n1: not found"));
        await saveNoteTab(p, "n1");
        expect(stateOf(p, "n1")).toMatchObject({ mode: "edit", error: NOTE_GONE_ON_SAVE, draft: { body: "edited" } });
    });

    it("arms the overwrite on a conflict, and the next save sends no base rev", async () => {
        const p = pane();
        changed(p);
        vi.mocked(RpcApi.NoteUpdateCommand).mockRejectedValueOnce(new Error("note n1 changed since it was opened"));
        await saveNoteTab(p, "n1");
        expect(stateOf(p, "n1")).toMatchObject({ armed: OVERWRITE_ARM, draft: { body: "edited" } });
        expect(stateOf(p, "n1").error).toBeUndefined();
        vi.mocked(RpcApi.NoteUpdateCommand).mockResolvedValueOnce({ rev: "r3" });
        await saveNoteTab(p, "n1");
        expect(vi.mocked(RpcApi.NoteUpdateCommand).mock.calls[1][1]).toMatchObject({ baserev: undefined });
        expect(stateOf(p, "n1")).toMatchObject({ armed: null, draft: { rev: "r3" } });
    });

    it("gives a new note's tab the saved note's key in place, still shown and editing", async () => {
        const p = pane();
        openNoteTab(p, note("n0"), false);
        openNewNoteTab(p, "shelf tags");
        const ref = newRef(p);
        editNoteDraft(p, ref, { body: "b" });
        vi.mocked(RpcApi.NoteAddCommand).mockResolvedValue({ ...note("n5", "shelf tags", "b"), rev: "r5" });
        await saveNoteTab(p, ref);
        expect(keys(p)).toEqual(["note:n0", "note:n5"]);
        expect(globalStore.get(workspaceAtom(p)).active).toBe("note:n5");
        expect(stateOf(p, "n5")).toMatchObject({ mode: "edit", draft: { id: "n5", rev: "r5", body: "b" } });
    });
});
