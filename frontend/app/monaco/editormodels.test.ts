// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { holdModel } from "./editormodels";

function makeModel(text: string, onDispose: () => void) {
    let value = text;
    const undo: string[] = [];
    const listeners = new Set<() => void>();
    const change = (next: string) => {
        value = next;
        listeners.forEach((l) => l());
    };
    const model = {
        disposed: false,
        getValue: () => value,
        setValue: (next: string) => {
            undo.length = 0;
            change(next);
        },
        edit: (next: string) => {
            undo.push(value);
            change(next);
        },
        canUndo: () => undo.length > 0,
        onChange: (l: () => void) => listeners.add(l),
        dispose: () => {
            model.disposed = true;
            onDispose();
        },
    };
    return model;
}

// monaco needs a DOM, so a fake stands in for one uri of its model registry: create throws while a model is there
function oneUri() {
    let registered: ReturnType<typeof makeModel> | null = null;
    return (text: string, { readonly = true, keep = false } = {}) =>
        holdModel({
            find: () => registered,
            create: () => {
                if (registered != null) {
                    throw new Error("Cannot add model because it already exists!");
                }
                registered = makeModel(text, () => (registered = null));
                return registered;
            },
            edit: (m, next) => m.edit(next),
            text,
            readonly,
            keep,
        });
}

describe("holdModel", () => {
    it.each([
        ["first", 0],
        ["second", 1],
    ])("two holders share one model, and it is disposed once both have gone, the %s leaving first", (_name, first) => {
        const hold = oneUri();
        const holds = [hold("a"), hold("a")];
        const model = holds[0].model;
        expect(holds[1].model).toBe(model);

        holds[first].release();
        expect(model.disposed).toBe(false);
        holds[1 - first].release();
        expect(model.disposed).toBe(true);
    });

    it("a kept model outlives its last holder with its undo history, and text that moved on replaces both", () => {
        const hold = oneUri();
        const first = hold("a", { readonly: false, keep: true });
        first.model.edit("ab");
        first.release();
        expect(first.model.disposed).toBe(false);

        const second = hold("ab", { readonly: false, keep: true });
        expect(second.model).toBe(first.model);
        expect(second.model.canUndo()).toBe(true);
        second.release();

        const moved = hold("from disk", { readonly: false, keep: true });
        expect(moved.model.getValue()).toBe("from disk");
        expect(moved.model.canUndo()).toBe(false);
    });

    it.each([
        ["beside its keeper", false],
        ["after its keeper left", true],
    ])("a holder that does not keep the model leaves a kept one alive: %s", (_name, keeperLeftFirst) => {
        const hold = oneUri();
        const keeper = hold("a", { readonly: false, keep: true });
        if (keeperLeftFirst) {
            keeper.release();
        }
        const other = hold("a");
        if (!keeperLeftFirst) {
            keeper.release();
        }
        other.release();

        expect(other.model).toBe(keeper.model);
        expect(keeper.model.disposed).toBe(false);
    });

    it("a read-only holder beside an edited model writes neither on acquire nor when its text changes", () => {
        const hold = oneUri();
        const editor = hold("saved", { readonly: false });
        editor.model.edit("unsaved");

        const viewer = hold("saved");
        expect(editor.model.getValue()).toBe("unsaved");
        viewer.write("changed on disk");
        expect(editor.model.getValue()).toBe("unsaved");

        editor.write("reloaded");
        expect(viewer.model.getValue()).toBe("reloaded");
    });

    it("read-only holders alone write their text, on acquire, when it changes and after an editor left", () => {
        const hold = oneUri();
        const a = hold("one");
        const b = hold("two");
        expect(a.model.getValue()).toBe("two");
        a.write("three");
        expect(b.model.getValue()).toBe("three");

        hold("three", { readonly: false }).release();
        b.write("four");
        expect(a.model.getValue()).toBe("four");
    });

    it("the rule follows a holder that turns read-only or editable", () => {
        const hold = oneUri();
        const editor = hold("a", { readonly: false });
        const viewer = hold("a");

        editor.setReadonly(true);
        viewer.write("b");
        expect(viewer.model.getValue()).toBe("b");

        editor.setReadonly(false);
        viewer.write("c");
        expect(viewer.model.getValue()).toBe("b");
    });

    it("a write by one holder does not read as typing to another", () => {
        const hold = oneUri();
        const a = hold("a", { readonly: false });
        const typed = vi.fn();
        a.model.onChange(() => {
            if (!a.writing()) {
                typed(a.model.getValue());
            }
        });

        const b = hold("b", { readonly: false });
        b.write("c");
        expect(typed).not.toHaveBeenCalled();

        b.model.edit("cd");
        expect(typed.mock.calls).toEqual([["cd"]]);
    });

    it("a write of the text already there is no edit, so typing fed back keeps the caret", () => {
        const a = oneUri()("a", { readonly: false });
        a.write("a");
        expect(a.model.canUndo()).toBe(false);
    });
});
