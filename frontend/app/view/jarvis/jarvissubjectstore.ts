// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Jarvis surface's per-kind stores: a record's detail, scope and runs, a channel's active run and draft, and the
// last record persisted for Hub's boot restore. Module-scope so they survive the surface unmount on nav switch, and
// each stays the single source of truth for its own detail.

import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import * as WOS from "@/app/store/wos";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { fireAndForget } from "@/util/util";
import { atom, type PrimitiveAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import type { SubjectKind } from "./subjects";

export interface ActiveSubject {
    kind: SubjectKind;
    id: string;
}

// the last subject, persisted across launches. Only the id pair is stored — the subject itself is
// re-resolved on boot, because a stored id can name something that has since been deleted.
//
// getOnInit is load-bearing, not a tuning flag: without it the stored value arrives one render AFTER the
// first read, so the boot restore would see null, read that as "nothing was stored", and latch its
// one-attempt guard before the real value ever landed. null has to mean empty, not "not yet".
export const persistedSubjectAtom = atomWithStorage<ActiveSubject | null>("jarvis.subject.last", null, undefined, {
    getOnInit: true,
});

// A record's attributed runs, keyed by dossier id. Resolved once per selection through the same
// ResolveSpaceScope read a Space uses, and consumed by both the record's thread and the rail's
// fleet-on-record roster — a dossier has no run list of its own.
export const recordScopeAtom = atom<Record<string, SpaceScope>>({}) as PrimitiveAtom<Record<string, SpaceScope>>;

// the Run snapshots behind those orefs, so a record's activity can name what actually ran. A snapshot,
// not a live subscription: a record's attributed runs are history by the time they are attributed.
export const recordRunsAtom = atom<Record<string, Run[]>>({}) as PrimitiveAtom<Record<string, Run[]>>;

export function loadRecordScope(dossierId: string): void {
    if (globalStore.get(recordScopeAtom)[dossierId] != null) {
        return;
    }
    fireAndForget(() => reloadRecordScope(dossierId));
}

// A failed or empty scope read still settles the record's runs, to none, so the peek's loading rows end. Only
// when nothing is cached: a failed refresh keeps the last good list.
function settleRecordRuns(dossierId: string): void {
    const prev = globalStore.get(recordRunsAtom);
    if (prev[dossierId] == null) {
        globalStore.set(recordRunsAtom, { ...prev, [dossierId]: [] });
    }
}

export async function reloadRecordScope(dossierId: string): Promise<void> {
    let scope: SpaceScope;
    try {
        scope = await RpcApi.ResolveFocusScopeCommand(TabRpcClient, { kind: "task", id: dossierId });
    } catch (e) {
        settleRecordRuns(dossierId);
        throw e;
    }
    if (scope == null) {
        settleRecordRuns(dossierId);
        return;
    }
    globalStore.set(recordScopeAtom, { ...globalStore.get(recordScopeAtom), [dossierId]: scope });
    // in parallel, in the scope's order; a run that fails to load is dropped rather than failing the list
    const loaded = await Promise.all(
        (scope.runorefs ?? []).map((oref) => WOS.loadAndPinWaveObject<Run>(oref).catch(() => null))
    );
    const runs = loaded.filter((run): run is Run => run != null);
    globalStore.set(recordRunsAtom, { ...globalStore.get(recordRunsAtom), [dossierId]: runs });
}

// keyed by channel id: each channel returns to the run it was showing
export const activeRunIdAtom = atom<Record<string, string | undefined>>({}) as PrimitiveAtom<
    Record<string, string | undefined>
>;

// A record's detail, keyed by dossier id — the ONLY cache of it. Both readers use this: the record
// subject (the record the user selected) and a channel's record band (the record its run is attributed
// to, usually a different one). It was two atoms, and only one of them was invalidated on write, so
// setting a record's status from the band appeared to do nothing.
export const recordDetailAtom = atom<Record<string, DossierDetail>>({}) as PrimitiveAtom<
    Record<string, DossierDetail>
>;

// The last detail-read failure per dossier, kept BESIDE the cache rather than in place of it: a failed
// refresh must leave the last good record on screen and still say it is stale, because Vault Records can
// be showing a record whose re-read is failing. Keyed, so one broken record does not warn on every other.
export const recordDetailErrorAtom = atom<Record<string, string>>({}) as PrimitiveAtom<Record<string, string>>;

function setRecordDetailError(dossierId: string, error: string | null): void {
    const prev = globalStore.get(recordDetailErrorAtom);
    if (error != null) {
        globalStore.set(recordDetailErrorAtom, { ...prev, [dossierId]: error });
        return;
    }
    if (prev[dossierId] == null) {
        return;
    }
    const next = { ...prev };
    delete next[dossierId];
    globalStore.set(recordDetailErrorAtom, next);
}

export function setActiveRunId(channelId: string, runId: string | undefined): void {
    const prev = globalStore.get(activeRunIdAtom);
    globalStore.set(activeRunIdAtom, { ...prev, [channelId]: runId });
}

// The cache-guarded read: a band that opens the same record twice must not refetch it. Every mutation
// goes through recordactions.afterRecordWrite, which drops the key first, so a guarded read is correct
// rather than merely cheap.
export function loadRecordDetail(dossierId: string): void {
    if (globalStore.get(recordDetailAtom)[dossierId] != null) {
        return;
    }
    fireAndForget(() => reloadRecordDetail(dossierId));
}

// The unguarded read. Returns a promise so a write can await the refreshed detail before the UI settles,
// and rethrows on failure so the write can report it. The cache is never dropped before the read lands.
export async function reloadRecordDetail(dossierId: string): Promise<void> {
    let detail: DossierDetail;
    try {
        detail = await RpcApi.GetDossierCommand(TabRpcClient, { dossierid: dossierId });
    } catch (e) {
        setRecordDetailError(dossierId, String(e));
        throw e;
    }
    setRecordDetailError(dossierId, null);
    if (detail == null) {
        return;
    }
    globalStore.set(recordDetailAtom, { ...globalStore.get(recordDetailAtom), [dossierId]: detail });
}
