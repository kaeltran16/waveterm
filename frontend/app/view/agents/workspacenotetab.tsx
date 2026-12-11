// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The workspace pane's Note tab: a user note beside the agent it is used with, rendered as markdown under its file path
// and the day it was added. The note comes from the one note list, read again each time the tab is shown, so a note
// renamed, edited or deleted elsewhere shows as it now is.

import { noteDayLabel, noteMarkdown } from "@/app/cockpit/palette-notes";
import { loadPaletteNotes, paletteNotesAtom } from "@/app/cockpit/palette-notesstore";
import { Markdown } from "@/app/element/markdown";
import { useAtomValue } from "jotai";
import { useEffect, useState } from "react";
import { NEW_NOTE_REF, type WorkspaceTab } from "./workspacemodel";
import { noteTabAtom } from "./workspacenotestore";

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
    return (
        <div data-note-tab={tab.ref} data-note-mode={state.mode} className="flex min-h-0 flex-1 flex-col">
            {state.mode === "edit" ? null : note != null ? (
                <NoteRead note={note} />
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

function NoteRead({ note }: { note: UserNote }) {
    const path = `notes/${note.id}.md`;
    const today = new Date().toLocaleDateString("en-CA");
    return (
        <div data-note-read className="flex min-h-0 flex-1 flex-col">
            <div className="flex flex-none items-center gap-[8px] border-b border-edge-faint px-[18px] py-[8px]">
                <span data-note-path className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted" title={path}>
                    {path}
                </span>
                <span data-note-day className="flex-none text-[11.5px] text-muted">
                    added {noteDayLabel(note.day, today)}
                </span>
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

function NoteGone() {
    return (
        <div data-note-gone className="flex flex-1 flex-col items-center justify-center gap-[8px] p-[24px] text-center">
            <span className="text-[13.5px] font-semibold text-secondary">This note no longer exists</span>
            <span className="text-[12.5px] text-ink-mid">It was deleted after this tab opened.</span>
        </div>
    );
}
