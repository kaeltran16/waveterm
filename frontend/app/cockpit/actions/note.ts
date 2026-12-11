import { openTarget } from "@/app/view/jarvis/openref";
import { fireAndForget } from "@/util/util";
import { noteKey, noteMarkdown } from "../palette-notes";
import { paletteNotesAtom } from "../palette-notesstore";
import type { ThingKindDef } from "./types";

export type NoteThing = UserNote;

export const NOTE_KIND: ThingKindDef<NoteThing> = {
    kind: "note",
    noun: "Note",
    actions: [
        {
            id: "note:open",
            label: "Open",
            group: "open",
            applies: () => true,
            run: (n, { model }) => fireAndForget(() => openTarget(model, { kind: "note", noteId: n.id })),
        },
        {
            id: "note:edit",
            label: "Edit",
            group: "open",
            applies: () => true,
            run: (n, { model }) => fireAndForget(() => openTarget(model, { kind: "note", noteId: n.id, edit: true })),
        },
        {
            id: "note:copy",
            label: "Copy as markdown",
            group: "open",
            applies: () => true,
            // returned, so a refused clipboard keeps the palette open with the reason
            run: (n) => navigator.clipboard.writeText(noteMarkdown(n)),
        },
    ],
    entries: (get) => (get(paletteNotesAtom) ?? []).map((n) => ({ key: noteKey(n.id), title: n.title, thing: n })),
};
