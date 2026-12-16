// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The workspace pane's Note tab: a user note beside the agent it is used with, rendered as markdown under its file path
// and the day it was added. The note comes from the one note list, read again each time the tab is shown, so a note
// renamed, edited or deleted elsewhere shows as it now is. e switches it to the editor (the palette's editor's keys:
// ctrl ⏎ saves, esc goes back, twice over unsaved changes), and e in the editor outside its fields types again where the
// caret left; the rules and writes are workspacenotestore.ts's.

import { draftDirty, noteDayLabel, noteMarkdown, type NoteDraft } from "@/app/cockpit/palette-notes";
import { loadPaletteNotes, paletteNotesAtom } from "@/app/cockpit/palette-notesstore";
import { FooterKeyLine } from "@/app/cockpit/palette-rows";
import { Markdown } from "@/app/element/markdown";
import { useAtomValue } from "jotai";
import { Pencil } from "lucide-react";
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { NEW_NOTE_REF, type WorkspaceTab } from "./workspacemodel";
import {
    disarmNoteTab,
    editNoteDraft,
    editNoteTab,
    noteEditorFocusAtom,
    noteFieldLeft,
    noteTabAtom,
    noteTabBack,
    saveNoteTab,
    takeEditorFocus,
    type NoteCaret,
    type NoteTabState,
} from "./workspacenotestore";

type NoteTabRef = Extract<WorkspaceTab, { kind: "note" }>;

// the Docs tab's type, beside a transcript: the renderer's own headings are a document page's. Important, since its
// unlayered stylesheet beats a layered utility
const NOTE_CONTENT = "px-[24px] py-[18px] [&_.heading.is-1]:text-[20px]! [&_.heading.is-2]:text-[15.5px]!";

// mounting is being shown: the pane unmounts a tab's body when another tab, agent or surface shows
function useNoteListOnShow(ref: string): string | null {
    const [failure, setFailure] = useState<string | null>(null);
    useEffect(() => {
        let live = true;
        loadPaletteNotes().then(
            () => live && setFailure(null),
            (e) => live && setFailure((e instanceof Error ? e.message : String(e ?? "")) || "The read failed.")
        );
        return () => {
            live = false;
        };
    }, [ref]);
    return failure;
}

export function NoteTab({ paneKey, tab }: { paneKey: string; tab: NoteTabRef }) {
    const state = useAtomValue(noteTabAtom(paneKey, tab.ref));
    const notes = useAtomValue(paletteNotesAtom);
    const failure = useNoteListOnShow(tab.ref);
    const note = notes?.find((n) => n.id === tab.ref);
    const isNew = tab.ref.startsWith(NEW_NOTE_REF);
    // an arm left behind by switching away would let a later press discard without asking again
    useEffect(() => () => disarmNoteTab(paneKey, tab.ref), [paneKey, tab.ref]);
    return (
        <div data-note-tab={tab.ref} data-note-mode={state.mode} className="flex min-h-0 flex-1 flex-col">
            {state.mode === "edit" && state.draft != null ? (
                <NoteEditor paneKey={paneKey} noteRef={tab.ref} state={state} draft={state.draft} />
            ) : state.mode === "edit" ? null : note != null ? (
                <NoteRead note={note} onEdit={() => editNoteTab(paneKey, tab.ref)} />
            ) : notes == null && failure != null ? (
                <div data-note-read-failed className="px-[24px] py-[18px] text-[12.5px] break-words text-ink-mid">
                    <span className="text-error">Couldn’t read the notes.</span> {failure}
                </div>
            ) : notes != null && !isNew ? (
                <NoteGone />
            ) : null}
        </div>
    );
}

const HEAD = "flex flex-none items-center gap-[8px] border-b border-edge-faint px-[18px] py-[8px]";
const QUIET_BUTTON =
    "inline-flex flex-none cursor-pointer items-center gap-[5px] rounded-[6px] border border-edge-mid bg-surface-raised px-[9px] py-[3px] text-[11.5px] font-semibold text-ink-mid hover:bg-surface-hover hover:text-secondary";
const SAVE_BUTTON =
    "inline-flex flex-none cursor-pointer items-center rounded-[6px] border border-accent bg-accent px-[11px] py-[3px] text-[11.5px] font-semibold text-background hover:bg-accenthover";

function NoteRead({ note, onEdit }: { note: UserNote; onEdit: () => void }) {
    const path = `notes/${note.id}.md`;
    const today = new Date().toLocaleDateString("en-CA");
    return (
        <div data-note-read className="flex min-h-0 flex-1 flex-col">
            <div className={HEAD}>
                <span data-note-path className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted" title={path}>
                    {path}
                </span>
                <span data-note-day className="flex-none text-[11.5px] text-muted">
                    added {noteDayLabel(note.day, today)}
                </span>
                <button type="button" data-note-edit title="Edit (e)" onClick={onEdit} className={QUIET_BUTTON}>
                    <Pencil size={13} aria-hidden />
                    Edit
                </button>
            </div>
            <div data-note-body className="flex min-h-0 flex-1 flex-col">
                <Markdown
                    text={noteMarkdown(note)}
                    scrollable
                    className="min-h-0 flex-1"
                    contentClassName={NOTE_CONTENT}
                />
            </div>
        </div>
    );
}

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta"]);

function NoteEditor({
    paneKey,
    noteRef,
    state,
    draft,
}: {
    paneKey: string;
    noteRef: string;
    state: NoteTabState;
    draft: NoteDraft;
}) {
    const titleRef = useRef<HTMLInputElement>(null);
    const bodyRef = useRef<HTMLTextAreaElement>(null);
    const isNew = draft.id == null;
    const overwrite = state.armed?.key === "save";
    const saveLabel = overwrite ? "Overwrite" : "Save";
    const title = draft.title.trim();
    const focusAsk = useAtomValue(noteEditorFocusAtom);
    // asked to edit, or to type again: the caret goes where the store says. Only the editor on screen takes it: the
    // Agent surface stays mounted, hidden, under the Cockpit zoom's copy of the same tab
    useEffect(() => {
        const body = bodyRef.current;
        if (body == null || !body.checkVisibility()) {
            return;
        }
        const caret = takeEditorFocus(paneKey, noteRef);
        const el = caret?.field === "title" ? titleRef.current : body;
        if (caret == null || el == null) {
            return;
        }
        el.focus();
        el.setSelectionRange(caret.start, caret.end);
    }, [paneKey, noteRef, focusAsk]);
    const left = (field: NoteCaret["field"]) => (e: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        noteFieldLeft(paneKey, noteRef, {
            field,
            start: e.currentTarget.selectionStart ?? 0,
            end: e.currentTarget.selectionEnd ?? 0,
        });
    // the keys inside the fields, which the keymap leaves to them; Esc on the pane is the keymap's pane:note-back
    const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
            e.stopPropagation();
            noteTabBack(paneKey, noteRef, "key");
            return;
        }
        if (e.key === "Enter" && e.ctrlKey) {
            e.preventDefault();
            // a held key would add a new note once per repeat
            if (!e.repeat) {
                void saveNoteTab(paneKey, noteRef);
            }
            return;
        }
        if (!MODIFIER_KEYS.has(e.key)) {
            disarmNoteTab(paneKey, noteRef);
        }
        if (e.key === "Tab" || (e.key === "Enter" && e.target === titleRef.current)) {
            e.preventDefault();
            (e.target === bodyRef.current ? titleRef : bodyRef).current?.focus();
        }
    };
    return (
        <div data-note-editor className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
            <div className={HEAD}>
                <span data-note-status className="min-w-0 flex-1 truncate text-[12px] text-ink-mid">
                    <span className="font-semibold text-secondary">{isNew ? "New note" : "Editing"}</span>
                    {isNew ? " · not saved yet" : draftDirty(draft) ? " · unsaved changes" : null}
                </span>
                {isNew ? null : (
                    <button
                        type="button"
                        data-note-back
                        title="Back to reading (Esc; twice with unsaved changes)"
                        onClick={() => noteTabBack(paneKey, noteRef, "click")}
                        className={QUIET_BUTTON}
                    >
                        Back to reading
                    </button>
                )}
                <button
                    type="button"
                    data-note-save={saveLabel}
                    title={`${saveLabel} (Ctrl+Enter)`}
                    onClick={() => void saveNoteTab(paneKey, noteRef)}
                    className={SAVE_BUTTON}
                >
                    {saveLabel}
                </button>
            </div>
            <div className="flex-none border-b border-border px-[24px] pt-[14px] pb-[10px]">
                <input
                    ref={titleRef}
                    data-note-input="title"
                    aria-label="Title"
                    value={draft.title}
                    onChange={(e) => editNoteDraft(paneKey, noteRef, { title: e.target.value })}
                    onBlur={left("title")}
                    placeholder="Title"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full bg-transparent text-[18px] font-semibold text-primary outline-none placeholder:text-muted"
                />
            </div>
            {state.error ? (
                <div
                    role="alert"
                    data-note-error
                    className="flex-none border-b border-error/30 bg-error/10 px-[24px] py-[8px] text-[12px] text-error-soft"
                >
                    {state.error}
                </div>
            ) : null}
            <textarea
                ref={bodyRef}
                data-note-input="body"
                aria-label="Note body, markdown"
                value={draft.body}
                onChange={(e) => editNoteDraft(paneKey, noteRef, { body: e.target.value })}
                onBlur={left("body")}
                placeholder="Markdown…"
                spellCheck={false}
                className="min-h-0 flex-1 resize-none bg-surface-code px-[24px] py-[14px] font-mono text-[12px] leading-[1.6] text-ink-hi outline-none placeholder:text-muted"
            />
            <div
                data-note-footer
                className="flex flex-none flex-col gap-[4px] border-t border-border px-[16px] py-[9px]"
            >
                <div className="flex items-center gap-[12px]">
                    <span className="w-[60px] flex-none font-mono text-[11px] text-accent-soft">ctrl ⏎</span>
                    <span className="min-w-0 flex-1 truncate text-[12px] text-secondary">
                        {title === "" ? "Saves the note" : `Saves “${title}”`}
                    </span>
                    <span className="flex flex-none items-center gap-[12px] font-mono text-[10.5px] text-muted">
                        <span>Tab title / body</span>
                        <span>{isNew ? "esc close" : "esc back"}</span>
                    </span>
                </div>
                {state.armed?.key === "esc" ? (
                    <FooterKeyLine k="esc" text="esc again discards your changes" arm />
                ) : state.armed?.key === "close" ? (
                    <FooterKeyLine k="x" text="Close again (x or ×) to discard your changes" arm />
                ) : overwrite ? (
                    <FooterKeyLine
                        k="ctrl ⏎"
                        text="Changed elsewhere since you opened it · Ctrl+Enter again to overwrite"
                        arm
                    />
                ) : null}
            </div>
        </div>
    );
}

function NoteGone() {
    return (
        <div data-note-gone className="flex flex-1 flex-col items-center justify-center gap-[8px] p-[24px] text-center">
            <span className="text-[13.5px] font-semibold text-secondary">This note no longer exists</span>
            <span className="text-[12.5px] text-ink-mid">It was deleted after this tab opened.</span>
        </div>
    );
}
