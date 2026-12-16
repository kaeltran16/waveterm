// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Where the Agent surface's focus goes when the focused row leaves the tree (a worker landing, a close, a process
// that died): to the row that took its place, never the tree's first. Pure but for the atom that marks the row the
// surface picked by itself, which answer keys read so a key meant for the row that left answers nothing.

import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom } from "jotai";
import { endedWorkerId, leadAgentOf, type Lineage } from "./runlineage";

// the row the surface focused by itself, set by the fallback; null once anything else moves the focus
export const fallbackFocusAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;

// the tree as the focus keys walk it, and its lineage
export interface TreePlace {
    order: string[];
    lineage: Lineage;
}

export interface FocusFallback {
    id: string;
    // "ended": the row that left is still listed as its ended self, so nothing was lost
    kind: "ended" | "parent" | "lead" | "neighbour";
}

/** Pure: the row that took the place of `gone`: its ended row if listed, else its parent or run lead, else the next row
 *  still in the tree, else the previous one. A landed worker's ended row counts as listed while a closed done fold
 *  hides it, since focusing it opens the fold. */
export function fallbackFocus(
    gone: { id: string; parentTabId?: string },
    before: TreePlace,
    after: TreePlace
): FocusFallback | undefined {
    const present = (id: string | undefined): id is string => id != null && after.order.includes(id);
    const role = before.lineage.roles[gone.id];
    if (role?.kind === "worker") {
        const ended = endedWorkerId(role.leadRunId, role.taskId);
        if (ended !== gone.id && (present(ended) || after.lineage.roles[ended] != null)) {
            return { id: ended, kind: "ended" };
        }
    }
    if (present(gone.parentTabId)) {
        return { id: gone.parentTabId, kind: "parent" };
    }
    if (role != null && role.kind !== "lead") {
        const rows = after.order.map((id) => ({ id }));
        const lead = leadAgentOf(after.lineage, rows, role.leadRunId);
        if (lead != null) {
            return { id: lead.id, kind: "lead" };
        }
    }
    const at = before.order.indexOf(gone.id);
    if (at < 0) {
        return undefined;
    }
    const next = before.order.slice(at + 1).find(present) ?? before.order.slice(0, at).reverse().find(present);
    return next != null ? { id: next, kind: "neighbour" } : undefined;
}

// moves the focus where the fallback picked, marked as the surface's own pick
export function holdFallback(focusIdAtom: PrimitiveAtom<string | undefined>, id: string): void {
    globalStore.set(fallbackFocusAtom, id);
    globalStore.set(focusIdAtom, id);
}

// the keys that answer a docked question; a modifier alone is half of a key, not one
const ANSWER_KEYS = new Set(["Enter", "Backspace"]);
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta"]);
const DIGIT = /^[0-9]$/;

function keepsFallback(e: Event): boolean {
    const key = (e as KeyboardEvent).key ?? "";
    return e.type === "keydown" && (DIGIT.test(key) || ANSWER_KEYS.has(key) || MODIFIERS.has(key));
}

/** Clears the mark on any other write of the focus, a pointer press, or a key that answers nothing. Returns the
 *  unsubscribe. */
export function watchFallbackFocus(
    focusIdAtom: PrimitiveAtom<string | undefined>,
    target: EventTarget = window
): () => void {
    const clear = () => {
        if (globalStore.get(fallbackFocusAtom) != null) {
            globalStore.set(fallbackFocusAtom, null);
        }
    };
    const unsub = globalStore.sub(focusIdAtom, () => {
        if (globalStore.get(focusIdAtom) !== globalStore.get(fallbackFocusAtom)) {
            clear();
        }
    });
    const onInput = (e: Event) => {
        if (!keepsFallback(e)) {
            clear();
        }
    };
    // capture, so a handler that stops the event cannot keep the mark
    target.addEventListener("pointerdown", onInput, true);
    target.addEventListener("keydown", onInput, true);
    return () => {
        unsub();
        target.removeEventListener("pointerdown", onInput, true);
        target.removeEventListener("keydown", onInput, true);
    };
}
