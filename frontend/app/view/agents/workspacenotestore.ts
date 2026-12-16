// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A note tab's own state, by pane and ref: whether it reads or edits, the draft, the armed press and the last error.
// Held here, not in the tab, because tab bodies unmount on switch and a draft must survive switching tabs, agents and
// surfaces. The note itself is read from the one note list (palette-notesstore.ts), and the draft, arm, conflict and
// title rules are the palette's (palette-notes.ts).

import {
    armAfterSave,
    draftDirty,
    draftOf,
    newDraft,
    noteTitleError,
    pressArm,
    saveFailureText,
    type Armed,
    type ArmKey,
    type NoteDraft,
} from "@/app/cockpit/palette-notes";
import { paletteNotesAtom, saveNoteDraft } from "@/app/cockpit/palette-notesstore";
import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom } from "jotai";
import { NEW_NOTE_REF, rekeyTab, tabKey, type WorkspaceTab } from "./workspacemodel";
import { closeWorkspaceTab, openWorkspaceTab, stepWorkspace, workspaceAtom } from "./workspacestore";

export type NoteTabState = { mode: "read" | "edit"; draft: NoteDraft | null; armed: Armed | null; error?: string };

// a key press, or a click: only a key can be held, and a held key's auto-repeat must not confirm its own arm
export type NotePress = "key" | "click";

const READING: NoteTabState = { mode: "read", draft: null, armed: null };

const noteTabAtoms = new Map<string, PrimitiveAtom<NoteTabState>>();

const idOf = (paneKey: string, ref: string) => JSON.stringify([paneKey, ref]);

export function noteTabAtom(paneKey: string, ref: string): PrimitiveAtom<NoteTabState> {
    const key = idOf(paneKey, ref);
    let a = noteTabAtoms.get(key);
    if (a == null) {
        a = atom(READING);
        noteTabAtoms.set(key, a);
    }
    return a;
}

// the tabs holding an arm, by id: every key that comes up releases or disarms each (noteKeyUp)
const armedTabs = new Map<string, { paneKey: string; ref: string }>();
// tabs armed by a key that has not come up since: their next press is that key's repeat
const heldArms = new Set<string>();
// tabs whose save is in flight: a second ctrl ⏎ would add a new note twice
const saving = new Set<string>();
export type NoteCaret = { field: "title" | "body"; start: number; end: number };

// setSelectionRange clamps an index past the text to its end
const AT_END = Number.MAX_SAFE_INTEGER;

// tabs whose editor takes the keyboard when it next draws, and where: the user just asked to edit, or to type again
const focusOnShow = new Map<string, NoteCaret>();
// where each editing tab's caret was when its field let go of focus, so e can put it back
const carets = new Map<string, NoteCaret>();
// bumped by every ask, so an editor already drawn takes the keyboard too, not only one that mounts
export const noteEditorFocusAtom = atom(0);

function askEditorFocus(id: string, caret: NoteCaret): void {
    focusOnShow.set(id, caret);
    globalStore.set(noteEditorFocusAtom, (n) => n + 1);
}

// asked to edit: the caret goes to the end of the body, or to the title while it is empty
const editStart = (draft: NoteDraft): NoteCaret => ({
    field: draft.title === "" ? "title" : "body",
    start: AT_END,
    end: AT_END,
});

// Watched from the first arm on, by the store rather than the tab, so a key that comes up before the tab redraws is
// still seen. Capture, and keyup: the keymap stops the keydowns it takes, never their keyup
let watchingKeyUps = false;

function watchKeyUps(): void {
    if (watchingKeyUps || typeof window === "undefined") {
        return;
    }
    watchingKeyUps = true;
    window.addEventListener(
        "keyup",
        (e) => [...armedTabs.values()].forEach((t) => noteKeyUp(t.paneKey, t.ref, e.key)),
        true
    );
}

function put(paneKey: string, ref: string, next: NoteTabState): void {
    const id = idOf(paneKey, ref);
    if (next.armed != null) {
        armedTabs.set(id, { paneKey, ref });
        watchKeyUps();
    } else {
        armedTabs.delete(id);
        heldArms.delete(id);
    }
    globalStore.set(noteTabAtom(paneKey, ref), next);
}

const stateOf = (paneKey: string, ref: string): NoteTabState => globalStore.get(noteTabAtom(paneKey, ref));

function holds(paneKey: string, tab: WorkspaceTab): boolean {
    const key = tabKey(tab);
    return globalStore.get(workspaceAtom(paneKey)).tabs.some((t) => tabKey(t) === key);
}

function startEditing(paneKey: string, ref: string, draft: NoteDraft): void {
    const id = idOf(paneKey, ref);
    carets.delete(id);
    askEditorFocus(id, editStart(draft));
    put(paneKey, ref, { mode: "edit", draft, armed: null });
}

// a tab already open keeps its state, so a second open never drops a draft; a closed one starts over
export function openNoteTab(paneKey: string, note: UserNote, edit: boolean): void {
    const tab: WorkspaceTab = { kind: "note", ref: note.id };
    const open = holds(paneKey, tab);
    if (edit && (!open || stateOf(paneKey, note.id).mode === "read")) {
        startEditing(paneKey, note.id, draftOf(note));
    } else if (!open) {
        put(paneKey, note.id, READING);
    }
    openWorkspaceTab(paneKey, tab);
}

let newNoteSeq = 0;

export function openNewNoteTab(paneKey: string, title: string): void {
    const ref = `${NEW_NOTE_REF}${++newNoteSeq}`;
    startEditing(paneKey, ref, newDraft(title));
    openWorkspaceTab(paneKey, { kind: "note", ref });
}

// where the editor that drew takes the keyboard, or null when it was not asked to; asked once per ask
export function takeEditorFocus(paneKey: string, ref: string): NoteCaret | null {
    const id = idOf(paneKey, ref);
    const caret = focusOnShow.get(id) ?? null;
    focusOnShow.delete(id);
    return caret;
}

// a field of the editor letting go of focus (Shift+Esc, a click elsewhere, the tab leaving the screen)
export function noteFieldLeft(paneKey: string, ref: string, caret: NoteCaret): void {
    if (stateOf(paneKey, ref).mode === "edit") {
        carets.set(idOf(paneKey, ref), caret);
    }
}

// e in the editor, outside its fields: typing resumes where the caret left, else at the body's end
export function resumeNoteTab(paneKey: string, ref: string): boolean {
    if (stateOf(paneKey, ref).mode !== "edit") {
        return false;
    }
    const id = idOf(paneKey, ref);
    askEditorFocus(id, carets.get(id) ?? { field: "body", start: AT_END, end: AT_END });
    return true;
}

// e and the reading view's Edit: the editor opens on the note as the list now holds it. Declines a note gone from it
export function editNoteTab(paneKey: string, ref: string): boolean {
    const note = globalStore.get(paletteNotesAtom)?.find((n) => n.id === ref);
    if (note == null || stateOf(paneKey, ref).mode !== "read") {
        return false;
    }
    startEditing(paneKey, ref, draftOf(note));
    return true;
}

// typing disarms and clears the last error, as any other key does
export function editNoteDraft(paneKey: string, ref: string, patch: { title?: string; body?: string }): void {
    const s = stateOf(paneKey, ref);
    if (s.draft != null) {
        put(paneKey, ref, { ...s, draft: { ...s.draft, ...patch }, armed: null, error: undefined });
    }
}

export function disarmNoteTab(paneKey: string, ref: string): void {
    const s = stateOf(paneKey, ref);
    if (s.armed != null) {
        put(paneKey, ref, { ...s, armed: null });
    }
}

// the key each arm confirms with; a modifier coming up is part of a chord, never another key
const ARM_KEYS: Record<ArmKey, string[]> = { esc: ["escape"], close: ["x"], save: ["enter"], del: ["delete"] };
const MODIFIERS = new Set(["control", "shift", "alt", "meta"]);

// a key coming up: the arm's own key is released, so its next press confirms; any other key disarms
export function noteKeyUp(paneKey: string, ref: string, key: string): void {
    const armed = stateOf(paneKey, ref).armed;
    const k = key.toLowerCase();
    if (armed == null || MODIFIERS.has(k)) {
        return;
    }
    if (ARM_KEYS[armed.key].includes(k)) {
        heldArms.delete(idOf(paneKey, ref));
    } else {
        disarmNoteTab(paneKey, ref);
    }
}

// Unsaved changes take a second press of the same key. Returns whether this press fires; a press that is the arming
// key's own repeat neither fires nor re-arms
function confirmed(paneKey: string, ref: string, key: ArmKey, press: NotePress): boolean {
    const s = stateOf(paneKey, ref);
    if (s.draft == null || !draftDirty(s.draft)) {
        return true;
    }
    const id = idOf(paneKey, ref);
    if (heldArms.has(id) && s.armed?.key === key) {
        return false;
    }
    const step = pressArm(s.armed, key, "");
    put(paneKey, ref, { ...s, armed: step.armed });
    heldArms.delete(id);
    if (!step.fire && press === "key") {
        heldArms.add(id);
    }
    return step.fire;
}

// Esc in the editor: back to the reading view, or for a new note, which has none, closed. Declines outside the editor
export function noteTabBack(paneKey: string, ref: string, press: NotePress): boolean {
    if (stateOf(paneKey, ref).mode !== "edit") {
        return false;
    }
    if (!confirmed(paneKey, ref, "esc", press)) {
        return true;
    }
    if (ref.startsWith(NEW_NOTE_REF)) {
        closeWorkspaceTab(paneKey, `note:${ref}`);
    }
    put(paneKey, ref, READING);
    return true;
}

// x and the tab's close: whether the tab may close now
export function noteTabCloses(paneKey: string, ref: string, press: NotePress): boolean {
    return confirmed(paneKey, ref, "close", press);
}

// ctrl ⏎: saves and stays in the editor. After a refused conflict, armed, it saves over the note with no base rev.
// What was typed while it saved stays unsaved, so the saved text becomes the baseline but not the draft. A new note's
// first save makes its tab the note's own, in place, still editing
export async function saveNoteTab(paneKey: string, ref: string): Promise<void> {
    const s = stateOf(paneKey, ref);
    const id = idOf(paneKey, ref);
    if (s.mode !== "edit" || s.draft == null || saving.has(id)) {
        return;
    }
    const refused = noteTitleError(s.draft.title);
    if (refused != null) {
        put(paneKey, ref, { ...s, armed: null, error: refused });
        return;
    }
    const overwrite = s.armed?.key === "save";
    put(paneKey, ref, { ...s, armed: null, error: undefined });
    saving.add(id);
    try {
        const saved = await saveNoteDraft(s.draft, overwrite);
        const now = stateOf(paneKey, ref);
        const draft = { ...(now.draft ?? saved), id: saved.id, rev: saved.rev, saved: saved.saved };
        const next: NoteTabState = { ...now, mode: "edit", draft, armed: null, error: undefined };
        if (saved.id == null || saved.id === ref) {
            put(paneKey, ref, next);
            return;
        }
        // the tab's body redraws under its new key, so its editor takes the keyboard again
        askEditorFocus(idOf(paneKey, saved.id), editStart(draft));
        put(paneKey, saved.id, next);
        stepWorkspace(paneKey, (w) => rekeyTab(w, `note:${ref}`, { kind: "note", ref: saved.id! }));
        put(paneKey, ref, READING);
    } catch (e) {
        const error = String(e);
        const armed = armAfterSave(error, overwrite);
        put(paneKey, ref, {
            ...stateOf(paneKey, ref),
            armed,
            error: armed == null ? saveFailureText(error) : undefined,
        });
    } finally {
        saving.delete(id);
    }
}
