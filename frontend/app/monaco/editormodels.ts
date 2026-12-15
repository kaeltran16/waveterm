// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Who holds each editor model. The Agent surface stays mounted off-screen, so two editors can be on one path at once,
// and monaco refuses a second model on one uri: they share the model, and the last to go disposes it. Monaco itself is
// passed in, so this stays free of the DOM.

export interface SharedModel {
    getValue(): string;
    setValue(text: string): void;
    dispose(): void;
}

interface Holder {
    readonly: boolean;
}

interface Holders {
    on: Set<Holder>;
    // some holder asked to keep the model, so its caller disposes it, never the last holder
    kept: boolean;
    writing: boolean;
}

export interface ModelHold<M> {
    model: M;
    // the holder's text prop, dropped while it is read-only and an editable holder is on the model: that one may have
    // unsaved changes
    write(text: string): void;
    setReadonly(readonly: boolean): void;
    // true while any holder's text is being written, so a change listener can tell it from typing
    writing(): boolean;
    release(): void;
}

const holdersOf = new WeakMap<SharedModel, Holders>();

export function holdModel<M extends SharedModel>({
    find,
    create,
    edit,
    text,
    readonly,
    keep,
}: {
    find: () => M | null;
    create: () => M;
    // replaces the whole text as one undoable edit
    edit: (model: M, text: string) => void;
    text: string;
    readonly: boolean;
    keep: boolean;
}): ModelHold<M> {
    const existing = find();
    const model = existing ?? create();
    let holders = holdersOf.get(model);
    if (holders == null) {
        // a model nothing here has held was left by someone else, who still owns it
        holders = { on: new Set(), kept: existing != null, writing: false };
        holdersOf.set(model, holders);
    }
    holders.kept ||= keep;
    const self: Holder = { readonly };
    holders.on.add(self);

    const put = (next: string, how: (next: string) => void) => {
        const blocked = self.readonly && [...holders.on].some((h) => !h.readonly);
        if (blocked || model.getValue() === next) {
            return;
        }
        holders.writing = true;
        try {
            how(next);
        } finally {
            holders.writing = false;
        }
    };
    // a kept model brings its undo history to the next editor. If the text moved on while it sat unmounted (a reload
    // from disk), setValue drops that history rather than letting Ctrl+Z resurrect bytes that are no longer there
    put(text, (next) => model.setValue(next));

    return {
        model,
        write: (next) => put(next, (t) => edit(model, t)),
        setReadonly: (next) => {
            self.readonly = next;
        },
        writing: () => holders.writing,
        release: () => {
            holders.on.delete(self);
            if (holders.on.size === 0 && !holders.kept) {
                model.dispose();
            }
        },
    };
}
