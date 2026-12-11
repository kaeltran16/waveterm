// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Pure model for the palette's Notes scope: labels, the copied markdown, the title rule the editor checks
// before it asks the server, the editor draft, and the arm-then-confirm presses. No React, no RPC.

import { errorText } from "./palette-action";

export const NEW_NOTE_KEY = "note:new";
export const NOTE_TITLE_MAX_BYTES = 200; // notestore.maxTitleLen

export function noteKey(id: string): string {
    return `note:${id}`;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function dayMs(day: string): number {
    return Date.parse(`${day}T00:00:00Z`);
}

export function noteDayLabel(day: string, today: string): string {
    const diff = Math.round((dayMs(today) - dayMs(day)) / MS_PER_DAY);
    if (diff === 0) {
        return "today";
    }
    return diff === 1 ? "yesterday" : day;
}

// the note as its file reads
export function noteMarkdown(note: UserNote): string {
    const body = (note.body ?? "").trim();
    return body === "" ? `# ${note.title}\n` : `# ${note.title}\n\n${body}\n`;
}

export function noteTitleError(title: string): string | null {
    const t = title.trim();
    if (t === "") {
        return "A note needs a title.";
    }
    if (/[\r\n]/.test(t) || new TextEncoder().encode(t).length > NOTE_TITLE_MAX_BYTES) {
        return `A note title is one line of at most ${NOTE_TITLE_MAX_BYTES} bytes.`;
    }
    return null;
}

export interface NoteDraft {
    id: string | null; // null: a new note
    title: string;
    body: string;
    saved: { title: string; body: string }; // what it was opened with
    rev?: string; // the file's rev as last read or saved: an update is refused once the file has another
}

export function draftOf(note: UserNote): NoteDraft {
    const body = note.body ?? "";
    return { id: note.id, title: note.title, body, saved: { title: note.title, body }, rev: note.rev };
}

// opened with the query as its title, so only what is typed after makes it dirty
export function newDraft(query: string): NoteDraft {
    const title = query.trim();
    return { id: null, title, body: "", saved: { title, body: "" } };
}

export function draftDirty(d: NoteDraft): boolean {
    return d.title !== d.saved.title || d.body !== d.saved.body;
}

// one armed confirmation at a time: a second press of the same key on the same target fires it,
// anything else disarms
export type ArmKey = "del" | "esc" | "save" | "close";
export interface Armed {
    key: ArmKey;
    target: string; // a note key, or "" for esc
}

export function pressArm(armed: Armed | null, key: ArmKey, target: string): { armed: Armed | null; fire: boolean } {
    if (armed != null && armed.key === key && armed.target === target) {
        return { armed: null, fire: true };
    }
    return { armed: { key, target }, fire: false };
}

// notestore.ErrNoteConflict's text: the RPC rejects with the error's message only
const NOTE_CONFLICT_TEXT = "changed since it was opened";

export function isNoteConflict(err: unknown): boolean {
    return String(err).includes(NOTE_CONFLICT_TEXT);
}

// armed by a save the store refused as a conflict: the next ctrl ⏎ overwrites
export const OVERWRITE_ARM: Armed = { key: "save", target: "" };

// what a failed save arms: a conflict on a plain save arms the overwrite; a failed overwrite is only an error
export function armAfterSave(error: string, overwrite: boolean): Armed | null {
    return !overwrite && isNoteConflict(error) ? OVERWRITE_ARM : null;
}

// wstore.ErrNotFound's text, which an update of a note deleted since it was opened rejects with
const NOTE_NOT_FOUND_TEXT = "not found";

export const NOTE_GONE_ON_SAVE = "This note was deleted elsewhere, so it can't be saved. Your text is kept.";

export function saveFailureText(error: string): string {
    return error.includes(NOTE_NOT_FOUND_TEXT) ? NOTE_GONE_ON_SAVE : `Save failed: ${errorText(error)}`;
}

// where the selection lands after the note at index i leaves a list of n notes
export function selectionAfterDelete(i: number, n: number): number {
    return Math.max(0, Math.min(i, n - 2));
}
