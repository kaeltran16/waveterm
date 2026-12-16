// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: what a wsh effort call's card or view shows. The call's argv is the record of what changed; the effort record
// (or the effort list) only adds names and progress, so a card with no record still draws from argv. No React.

import { CHIP_CAP, chunkTone, type ChunkTone } from "@/app/view/jarvis/effortmodel";
import type { WshCall } from "./wshcall";

// the effort show view lists this many chunks before "N more chunks"; the list view this many rows
export const SHOW_CHUNKS_SHOWN = 5;
export const LIST_ROWS_SHOWN = 7;
// a call's chunk event is the record's event of its kind nearest the call, within this much
const CHUNK_EVENT_MATCH_MS = 60_000;
// the trail note advance leaves on the chunk it activates (pkg/jarvis/effortops.go advance)
const ACTIVATED_NOTE = "activated";
const EFFORT_PREFIX = "effort:";

export const bareEffortId = (ref: string): string =>
    ref.startsWith(EFFORT_PREFIX) ? ref.slice(EFFORT_PREFIX.length) : ref;

export interface Progress {
    done: number;
    total: number;
}
export interface ChunkFacts {
    number?: number;
    label?: string;
}
export interface NumberedChunk {
    number: number;
    label: string;
}

interface CardBase {
    effortId: string;
    error?: string;
}
export type InitiativeCard =
    | (CardBase & { kind: "chunk-done"; chunk: ChunkFacts; note?: string; progress?: Progress; title?: string })
    | (CardBase & { kind: "chunk-blocked"; chunk: ChunkFacts; needs?: string })
    | (CardBase & { kind: "chunk-status"; chunk: ChunkFacts; status: string })
    | (CardBase & { kind: "chunk-added"; chunk: ChunkFacts; initiative?: string })
    | (CardBase & { kind: "chunk-noted"; chunk: ChunkFacts; note?: string })
    | (Omit<CardBase, "effortId"> & {
          kind: "initiative-created";
          effortId?: string;
          title: string;
          ticket?: string;
          project?: string;
          chunks: NumberedChunk[];
          progress?: Progress;
      });

export interface CardSource {
    effort?: Effort;
    efforts?: EffortSummary[];
    error?: string;
    // the call's own time, to tell which advance an effort's several chunk-done events belong to
    ts?: number;
}

const flagText = (call: WshCall, name: string): string | undefined => {
    const v = call.flags[name];
    return typeof v === "string" && v !== "" ? v : undefined;
};

function progressOf(effort: Effort): Progress {
    return { done: effort.chunks.filter((c) => c.status === "done").length, total: effort.chunks.length };
}

// the progress as of asOf: today's counts less what later events added, so an old card does not follow later advances
function progressAsOf(effort: Effort, asOf: number | undefined): Progress {
    const now = progressOf(effort);
    if (asOf == null) {
        return now;
    }
    const after = (kind: string) => chunkEvents(effort, kind).filter((e) => e.ts > asOf).length;
    return { done: now.done - after("chunk-done"), total: now.total - after("chunk-added") };
}

// a chunk ref is a 1-based number or an exact label (wsh's chunkRef); the record fills in whichever argv lacks. A number
// was the position when the call ran and moves shift it since, so its label is the one the call's event logged.
function resolveChunk(ref: string | undefined, effort?: Effort, logged?: string): ChunkFacts {
    if (ref == null) {
        return {};
    }
    if (/^\d+$/.test(ref)) {
        const number = Number(ref);
        return logged ? { number, label: logged } : { number };
    }
    const at = (effort?.chunks ?? []).findIndex((c) => c.label === ref);
    return at >= 0 ? { number: at + 1, label: ref } : { label: ref };
}

// the record's chunk-labelled events of this kind
function chunkEvents(effort: Effort | undefined, kind: string): EffortEvent[] {
    return (effort?.events ?? []).filter((e) => e.kind === kind && e.label);
}

// the event nearest the call's time, if within the match window
function eventAt<T extends { ts: number }>(events: T[], ts: number | undefined): T | undefined {
    if (ts == null || events.length === 0) {
        return undefined;
    }
    const nearest = events.reduce((a, b) => (Math.abs(b.ts - ts) < Math.abs(a.ts - ts) ? b : a));
    return Math.abs(nearest.ts - ts) <= CHUNK_EVENT_MATCH_MS ? nearest : undefined;
}

// the chunk activation nearest the call's time, if within the match window: advance logs no event for one, only the
// chunk's "activated" note
function activationAt(effort: Effort | undefined, ts: number | undefined): { at: number; ts: number } | undefined {
    const notes = (effort?.chunks ?? []).flatMap((c, at) =>
        (c.notes ?? []).filter((n) => n.text === ACTIVATED_NOTE).map((n) => ({ at, ts: n.ts }))
    );
    return eventAt(notes, ts);
}

// what an advance did: the chunk it marked done, from the record's chunk-done event nearest the call's time, else the
// latest; or the chunk it activated, when that chunk's "activated" note is nearer the call than any chunk-done. A done
// advance stamps the next chunk's activation with its own ts, so a tie is done.
type Advanced =
    | { kind: "done"; chunk: ChunkFacts; text?: string; ts?: number }
    | { kind: "activated"; chunk: ChunkFacts };

function advancedChunk(effort: Effort | undefined, ts: number | undefined): Advanced {
    const done = chunkEvents(effort, "chunk-done");
    const doneEvent = eventAt(done, ts);
    const activation = activationAt(effort, ts);
    if (activation && (!doneEvent || Math.abs(activation.ts - ts!) < Math.abs(doneEvent.ts - ts!))) {
        return { kind: "activated", chunk: { number: activation.at + 1, label: effort!.chunks[activation.at].label } };
    }
    if (done.length === 0) {
        return { kind: "done", chunk: {} };
    }
    const pick = doneEvent ?? done[done.length - 1];
    return { kind: "done", chunk: resolveChunk(pick.label, effort), text: pick.text, ts: pick.ts };
}

function lastIndexOfLabel(effort: Effort | undefined, label: string): number {
    const labels = (effort?.chunks ?? []).map((c) => c.label);
    return labels.lastIndexOf(label);
}

function createdCard(call: WshCall, efforts: EffortSummary[] | undefined, error?: string): InitiativeCard {
    const title = call.args[0] ?? "";
    const ticket = flagText(call, "ticket");
    const match = (efforts ?? [])
        .filter((e) => e.title === title && (ticket == null || e.ticket === ticket))
        .sort((a, b) => b.updatedts - a.updatedts)[0];
    const card: InitiativeCard = { kind: "initiative-created", title, chunks: [] };
    if (ticket) card.ticket = ticket;
    if (!match) {
        if (error) card.error = error;
        return card;
    }
    card.effortId = bareEffortId(match.oref);
    if (match.project) card.project = match.project;
    card.chunks = (match.chunks ?? []).map((c, i) => ({ number: i + 1, label: c.label }));
    card.progress = { done: match.done, total: match.total };
    return card;
}

export function buildInitiativeCard(key: string, call: WshCall, src: CardSource): InitiativeCard {
    if (key === "effort-create") {
        return createdCard(call, src.efforts, src.error);
    }
    const { effort } = src;
    const effortId = bareEffortId(call.args[0] ?? "");
    const base: CardBase = { effortId, ...(!effort && src.error ? { error: src.error } : {}) };
    const note = flagText(call, "note");
    switch (key) {
        case "effort-advance": {
            const advanced = advancedChunk(effort, src.ts);
            if (advanced.kind === "activated") {
                return { ...base, kind: "chunk-status", chunk: advanced.chunk, status: "active" };
            }
            return doneCard(base, advanced.chunk, note ?? advanced.text, effort, advanced.ts ?? src.ts);
        }
        case "chunk-add": {
            const label = call.args[1] ?? "";
            const at = Number(flagText(call, "at"));
            const number = at > 0 ? at : lastIndexOfLabel(effort, label) + 1 || undefined;
            return {
                ...base,
                kind: "chunk-added",
                chunk: number != null ? { number, label } : { label },
                ...(effort ? { initiative: effort.title } : {}),
            };
        }
        case "chunk-note":
            return {
                ...base,
                kind: "chunk-noted",
                chunk: resolveChunk(call.args[1], effort, eventAt(chunkEvents(effort, "effort-note"), src.ts)?.label),
                ...(note ? { note } : {}),
            };
    }
    const status = call.args[2] ?? "";
    const logged = eventAt(chunkEvents(effort, status === "done" ? "chunk-done" : "chunk-status"), src.ts);
    const chunk = resolveChunk(call.args[1], effort, logged?.label);
    if (status === "done") {
        return doneCard(base, chunk, note, effort, logged?.ts ?? src.ts);
    }
    if (status === "blocked") {
        return { ...base, kind: "chunk-blocked", chunk, ...(note ? { needs: note } : {}) };
    }
    return { ...base, kind: "chunk-status", chunk, status };
}

// a one-line chunk card's words: the label holds only short fixed words and a number, so a chunk known by its title
// alone puts the title in the truncating subject
export interface ChunkRowText {
    label: string;
    subject?: string;
    trailing?: string;
}

export function chunkSubject(chunk: ChunkFacts): string {
    if (chunk.number != null && chunk.label) return `${chunk.number}. ${chunk.label}`;
    return chunk.label ?? (chunk.number != null ? `#${chunk.number}` : "");
}

const withSubject = (label: string, subject?: string, trailing?: string): ChunkRowText => ({
    label,
    ...(subject ? { subject } : {}),
    ...(trailing ? { trailing } : {}),
});

export type ChunkRowCard = Extract<InitiativeCard, { kind: "chunk-status" | "chunk-added" | "chunk-noted" }>;

export function chunkRowText(card: ChunkRowCard): ChunkRowText {
    const { number, label } = card.chunk;
    switch (card.kind) {
        case "chunk-status":
            return number != null
                ? withSubject(`Chunk ${number} ${card.status}`, label)
                : withSubject(`Chunk ${card.status}`, label);
        case "chunk-added":
            return withSubject("Added chunk", chunkSubject(card.chunk), card.initiative);
        case "chunk-noted":
            if (number != null) return withSubject(`Noted on chunk ${number}`, card.note);
            if (label) return withSubject("Noted on", label, card.note);
            return withSubject("Noted", card.note);
    }
}

// asOf is the call's own event, else the call's time: the progress counts no event after it
function doneCard(
    base: CardBase,
    chunk: ChunkFacts,
    note: string | undefined,
    effort: Effort | undefined,
    asOf: number | undefined
): InitiativeCard {
    return {
        ...base,
        kind: "chunk-done",
        chunk,
        ...(note ? { note } : {}),
        ...(effort ? { progress: progressAsOf(effort, asOf), title: effort.title } : {}),
    };
}

export interface ShowRow {
    number: number;
    label: string;
    tone: ChunkTone;
    notes: number;
}
export interface EffortShowModel {
    title: string;
    project?: string;
    status: string;
    done: number;
    total: number;
    rows: ShowRow[];
    // how many of rows draw before "N more chunks"
    shown: number;
}

export function effortShowModel(effort: Effort): EffortShowModel {
    const { done, total } = progressOf(effort);
    const rows = effort.chunks.map((c, i) => ({
        number: i + 1,
        label: c.label,
        tone: chunkTone(c.status),
        notes: c.notes?.length ?? 0,
    }));
    return {
        title: effort.title,
        project: effort.project,
        status: effort.status,
        done,
        total,
        rows,
        shown: Math.min(rows.length, SHOW_CHUNKS_SHOWN),
    };
}

export interface ListRow {
    id: string;
    title: string;
    ticket?: string;
    done: number;
    total: number;
    fraction: number;
    current?: string;
}
export interface EffortListModel {
    rows: ListRow[];
    // how many of rows draw before "N more initiatives"
    shown: number;
}

export function effortListModel(efforts: EffortSummary[]): EffortListModel {
    const rows = efforts.map((e) => ({
        id: bareEffortId(e.oref),
        title: e.title,
        ticket: e.ticket,
        done: e.done,
        total: e.total,
        fraction: e.total > 0 ? e.done / e.total : 0,
        current: e.activechunk,
    }));
    return { rows, shown: Math.min(rows.length, LIST_ROWS_SHOWN) };
}

// what `wsh effort list` asked for, and the cache key its result lives under (a plain list is the one shared key)
export function effortListRequest(call: WshCall): { key: string; includearchived: boolean; project?: string } {
    const includearchived = call.flags["archived"] === true;
    const project = flagText(call, "project");
    if (!includearchived && project == null) {
        return { key: "efforts", includearchived };
    }
    return {
        key: `efforts:${includearchived ? "archived" : ""}:${project ?? ""}`,
        includearchived,
        ...(project ? { project } : {}),
    };
}

// a created initiative's chunk rows are capped like the Brief's chips
export const CREATED_CHUNKS_SHOWN = CHIP_CAP;
