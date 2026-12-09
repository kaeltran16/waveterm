// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Leaf module owning the whole-map transcript atoms and the per-id read slices derived
// from them (atomFamily + selectAtom). Per-id slices let a single agent's stream chunk
// re-render only that card instead of the whole fleet: the chunk writer spreads the
// whole map and replaces only [id], so an unchanged id keeps its exact array reference
// and selectAtom's default Object.is equality skips it.
//
// This module must not import from ./livetranscript (that file imports the whole-map
// atoms and dropLiveId from here instead, to avoid a cycle).

import { globalStore } from "@/app/store/jotaiStore";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
import { atomFamily, selectAtom } from "jotai/utils";
import type { AgentEntry } from "./agentsviewmodel";
import type { WaitingPrompt } from "./queuedprompts";

export const liveEntriesByIdAtom = atom<Record<string, AgentEntry[]>>({}) as PrimitiveAtom<Record<string, AgentEntry[]>>;
export const lastActivityByIdAtom = atom<Record<string, number>>({}) as PrimitiveAtom<Record<string, number>>;
// whether the file holds turns before the streamed tail: "hidden" until the reader asks for them, "loading" while the
// whole file is read, "shown" once it landed; absent when the tail is the whole file
export type EarlierTurns = "hidden" | "loading" | "shown";
export const earlierByIdAtom = atom<Record<string, EarlierTurns>>({}) as PrimitiveAtom<Record<string, EarlierTurns>>;
// the prompts waiting in Claude Code's own queue per agent, from the same stream's queue-operation records
export const waitingByIdAtom = atom<Record<string, WaitingPrompt[]>>({}) as PrimitiveAtom<Record<string, WaitingPrompt[]>>;

// how many entries a stream's head trims dropped before an entries array's first, keyed by the array so it travels with
// it (a host holding an older array keeps that array's offset); base + index is an entry's position since the stream
// opened, which a trim does not shift
const entryBases = new WeakMap<AgentEntry[], number>();
export const entryBase = (entries: AgentEntry[]): number => entryBases.get(entries) ?? 0;
export function setEntryBase(entries: AgentEntry[], base: number): void {
    entryBases.set(entries, base);
}

const EMPTY_ENTRIES: AgentEntry[] = [];
const EMPTY_WAITING: WaitingPrompt[] = [];

const entriesFamily = atomFamily((id: string) => selectAtom(liveEntriesByIdAtom, (m) => m[id] ?? EMPTY_ENTRIES));
const activityFamily = atomFamily((id: string) => selectAtom(lastActivityByIdAtom, (m) => m[id]));
const earlierFamily = atomFamily((id: string) => selectAtom(earlierByIdAtom, (m) => m[id]));
const waitingFamily = atomFamily((id: string) => selectAtom(waitingByIdAtom, (m) => m[id] ?? EMPTY_WAITING));

function sameSet(a: Set<string>, b: Set<string>): boolean {
    return a.size === b.size && [...a].every((id) => b.has(id));
}

// ids whose stream has at least one entry; changes only when an id gains or loses its first entry, so a
// chunk on an already-narrating card does not re-render a whole-grid subscriber
export const idsWithEntriesAtom: Atom<Set<string>> = selectAtom(
    liveEntriesByIdAtom,
    (m) => new Set(Object.keys(m).filter((id) => m[id].length > 0)),
    sameSet
);

export const entriesAtomFor = (id: string): Atom<AgentEntry[]> => entriesFamily(id);
export const activityAtomFor = (id: string): Atom<number | undefined> => activityFamily(id);
export const earlierAtomFor = (id: string): Atom<EarlierTurns | undefined> => earlierFamily(id);
export const waitingAtomFor = (id: string): Atom<WaitingPrompt[]> => waitingFamily(id);

type Store = Pick<typeof globalStore, "get" | "set">;

function dropFromMap<T>(store: Store, mapAtom: PrimitiveAtom<Record<string, T>>, id: string): void {
    const cur = store.get(mapAtom);
    if (id in cur) {
        const next = { ...cur };
        delete next[id];
        store.set(mapAtom, next);
    }
}

// Clear an id from every whole-map atom on stream stop (unbounded retention otherwise) and
// drop its atomFamily entries so the derived-atom cache stays bounded too.
export function dropLiveId(id: string, store: Store = globalStore): void {
    dropFromMap(store, liveEntriesByIdAtom, id);
    dropFromMap(store, lastActivityByIdAtom, id);
    dropFromMap(store, earlierByIdAtom, id);
    dropFromMap(store, waitingByIdAtom, id);
    entriesFamily.remove(id);
    activityFamily.remove(id);
    earlierFamily.remove(id);
    waitingFamily.remove(id);
}
