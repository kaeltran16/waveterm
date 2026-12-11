import type { AgentsViewModel } from "@/app/view/agents/agents";
import { openTarget } from "@/app/view/jarvis/openref";
import { createStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runThingAction } from "../palette-actionrows";
import { paletteNotesAtom } from "../palette-notesstore";
import { NOTE_KIND } from "./note";

vi.mock("@/app/view/jarvis/openref", async (orig) => ({ ...(await orig<object>()), openTarget: vi.fn() }));

const note: UserNote = { id: "n1", title: "Steps", body: "1. one\n", day: "2026-12-11" } as UserNote;
const action = (id: string) => NOTE_KIND.actions.find((a) => a.id === id)!;
const model = {} as AgentsViewModel;
const target = { def: NOTE_KIND, entry: { key: "note:n1", title: "Steps", thing: note } };

afterEach(() => vi.unstubAllGlobals());

describe("note actions", () => {
    it("lists Open, Edit and Copy as markdown, all applying", () => {
        expect(NOTE_KIND.actions.map((a) => a.label)).toEqual(["Open", "Edit", "Copy as markdown"]);
        expect(NOTE_KIND.actions.every((a) => a.applies(note))).toBe(true);
    });
    it.each([
        ["note:open", { kind: "note", noteId: "n1" }],
        ["note:edit", { kind: "note", noteId: "n1", edit: true }],
    ])("%s opens the note through the router", async (id, want) => {
        vi.mocked(openTarget).mockClear();
        await action(id).run(note, { model });
        expect(openTarget).toHaveBeenCalledWith(model, want);
    });
    it("copy writes the note as its file reads, then closes", async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        const close = vi.fn();
        runThingAction(target, action("note:copy"), { model, close, setPaletteError: vi.fn() });
        await vi.waitFor(() => expect(close).toHaveBeenCalled());
        expect(writeText).toHaveBeenCalledWith("# Steps\n\n1. one\n");
    });
    it("a refused copy says so and keeps the palette open", async () => {
        vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
        const close = vi.fn();
        const setPaletteError = vi.fn();
        runThingAction(target, action("note:copy"), { model, close, setPaletteError });
        await vi.waitFor(() => expect(setPaletteError).toHaveBeenLastCalledWith("Copy as markdown failed: denied"));
        expect(close).not.toHaveBeenCalled();
    });
});

describe("note entries", () => {
    it("keys each user note as its palette row", () => {
        const store = createStore();
        store.set(paletteNotesAtom, [note, { ...note, id: "n2", title: "Other" }]);
        expect(NOTE_KIND.entries(store.get, model).map((e) => [e.key, e.title])).toEqual([
            ["note:n1", "Steps"],
            ["note:n2", "Other"],
        ]);
    });
    it("lists nothing before the list loads", () => {
        expect(NOTE_KIND.entries(createStore().get, model)).toEqual([]);
    });
});
