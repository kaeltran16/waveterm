// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A note tab's own state, by pane and ref: whether it reads or edits, the draft, the armed press and the last error.
// Held here, not in the tab, because tab bodies unmount on switch and a draft must survive switching tabs, agents and
// surfaces. The note itself is read from the one note list (palette-notesstore.ts).

import { draftOf, newDraft, type Armed, type NoteDraft } from "@/app/cockpit/palette-notes";
import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom } from "jotai";
import { NEW_NOTE_REF, tabKey, type WorkspaceTab } from "./workspacemodel";
import { openWorkspaceTab, workspaceAtom } from "./workspacestore";

export type NoteTabState = { mode: "read" | "edit"; draft: NoteDraft | null; armed: Armed | null; error?: string };

const READING: NoteTabState = { mode: "read", draft: null, armed: null };

const noteTabAtoms = new Map<string, PrimitiveAtom<NoteTabState>>();

export function noteTabAtom(paneKey: string, ref: string): PrimitiveAtom<NoteTabState> {
    const key = JSON.stringify([paneKey, ref]);
    let a = noteTabAtoms.get(key);
    if (a == null) {
        a = atom(READING);
        noteTabAtoms.set(key, a);
    }
    return a;
}

function holds(paneKey: string, tab: WorkspaceTab): boolean {
    const key = tabKey(tab);
    return globalStore.get(workspaceAtom(paneKey)).tabs.some((t) => tabKey(t) === key);
}

// a tab already open keeps its state, so a second open never drops a draft; a closed one starts over
export function openNoteTab(paneKey: string, note: UserNote, edit: boolean): void {
    const tab: WorkspaceTab = { kind: "note", ref: note.id };
    const a = noteTabAtom(paneKey, note.id);
    const editing: NoteTabState = { mode: "edit", draft: draftOf(note), armed: null };
    if (!holds(paneKey, tab)) {
        globalStore.set(a, edit ? editing : READING);
    } else if (edit && globalStore.get(a).mode === "read") {
        globalStore.set(a, editing);
    }
    openWorkspaceTab(paneKey, tab);
}

let newNoteSeq = 0;

export function openNewNoteTab(paneKey: string, title: string): void {
    const ref = `${NEW_NOTE_REF}${++newNoteSeq}`;
    globalStore.set(noteTabAtom(paneKey, ref), { mode: "edit", draft: newDraft(title), armed: null });
    openWorkspaceTab(paneKey, { kind: "note", ref });
}
