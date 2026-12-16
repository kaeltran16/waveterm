// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The answer fields open on parked chunks, and the one write they all send. Held here by chunk rather than in the
// card: Hub unmounts on a surface switch, and an answer half typed while you look something up has to survive it.

import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom } from "jotai";
import type { UndoOps } from "./briefmutations";
import { chunkKey, settleChunk } from "./briefundo";
import { setChunkStatus } from "./effortstore";

export type UnblockField = { text: string; busy: boolean; error: string | null };
export type UnblockUndo = Pick<UndoOps, "notify" | "error">;

// setChunkStatus's note on a chunk it blocks, and the reason given with it (pkg/jarvis/effortops.go)
const BLOCKED_NOTE = /^marked blocked(?: · ([\s\S]+))?$/;

export const unblockFieldsAtom = atom<ReadonlyMap<string, UnblockField>>(new Map()) as PrimitiveAtom<
    ReadonlyMap<string, UnblockField>
>;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fieldOf = (key: string) => globalStore.get(unblockFieldsAtom).get(key);

function setField(key: string, field: UnblockField | null): void {
    const next = new Map(globalStore.get(unblockFieldsAtom));
    if (field == null) {
        next.delete(key);
    } else {
        next.set(key, field);
    }
    globalStore.set(unblockFieldsAtom, next);
}

// one already open keeps what was typed in it
export function openUnblock(oref: string, label: string): void {
    const key = chunkKey(oref, label);
    if (fieldOf(key) == null) {
        setField(key, { text: "", busy: false, error: null });
    }
}

export function typeUnblock(oref: string, label: string, text: string): void {
    const key = chunkKey(oref, label);
    const field = fieldOf(key);
    if (field != null) {
        setField(key, { ...field, text });
    }
}

export function closeUnblock(oref: string, label: string): void {
    setField(chunkKey(oref, label), null);
}

// what the chunk was last parked for, "" when no note says
export function parkedFor(effort: Effort, label: string): string {
    const marks = (effort.chunks?.find((c) => c.label === label)?.notes ?? []).filter((n) => BLOCKED_NOTE.test(n.text));
    const newest = marks.reduce<EffortNote | null>((max, n) => (max == null || n.ts >= max.ts ? n : max), null);
    return BLOCKED_NOTE.exec(newest?.text ?? "")?.[1] ?? "";
}

// The answer goes out as the note of the change to pending. A refused write keeps the field and its text; a written
// one settles the chunk, so the Waiting row leaves ahead of the next snapshot.
export async function sendUnblock(effort: Effort, label: string, text: string, undo: UnblockUndo): Promise<void> {
    const oref = "effort:" + effort.oid;
    const key = chunkKey(oref, label);
    const field = fieldOf(key);
    if (field == null || field.busy) {
        return;
    }
    const needs = parkedFor(effort, label);
    setField(key, { ...field, busy: true, error: null });
    try {
        await setChunkStatus(oref, label, "pending", text.trim() || undefined);
    } catch (e) {
        setField(key, { ...field, busy: false, error: message(e) });
        return;
    }
    setField(key, null);
    settleChunk(key, true);
    undo.notify(`Unblocked · ${label}`, () => {
        settleChunk(key, false);
        setChunkStatus(oref, label, "blocked", needs || undefined).catch((e) => undo.error(message(e)));
    });
}
