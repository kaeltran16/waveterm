// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Every mutation of a record, and the one seam that keeps the reads honest afterwards. This module
// imports the record stores; nothing imports it but components, which is what keeps the stores from
// having to import each other. Mirrors view/agents/runactions.ts.

import { pushToast } from "@/app/cockpit/notificationstore";
import { globalStore } from "@/app/store/jotaiStore";
import { modalsModel } from "@/app/store/modalmodel";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import type { SurfaceKey } from "@/app/view/agents/agents";
import { reloadAmbient } from "@/app/view/agents/ambientstore";
import { fireAndForget } from "@/util/util";
import { atom, type PrimitiveAtom } from "jotai";
import { statusConfirmCopy } from "./briefpeek";
import { briefUndo } from "./briefundo";
import { invalidateBloom } from "./jarvisgraphstore";
import { reloadRecordDetail, reloadRecordScope } from "./jarvissubjectstore";
import { isTerminalTransition } from "./tasksderive";
import { loadTaskList } from "./tasksstore";

// Refresh every cache of this record that a write can invalidate. The ambient re-read is deliberately not
// awaited: ResolveAmbient sweeps every dossier against every run and shells out to git for commit
// subjects, which is why its call site carries a 30s budget. Blocking a click on that would be worse than
// a tag that updates a beat late.
export async function afterRecordWrite(dossierId: string): Promise<void> {
    invalidateBloom(dossierId);
    reloadAmbient();
    await Promise.all([reloadRecordDetail(dossierId), reloadRecordScope(dossierId)]);
}

// No global current-surface accessor exists, so the always-mounted shell hands one in (as it does for
// subscribeEffortUpdates).
let readSurface: (() => SurfaceKey) | null = null;

export function setRecordSurfaceReader(read: () => SurfaceKey): () => void {
    readSurface = read;
    return () => {
        if (readSurface === read) {
            readSurface = null;
        }
    };
}

// A write that fails must say so rather than leaving the UI asserting a change that did not happen, on the
// surface where it was made: the Brief's own toast only draws on the Brief, so any other surface (the
// palette over it) gets the cockpit toast. tasksErrorAtom is not used because it is the record list's load
// error, which openref reads, so a failed write there would make a missing record read as a failed load.
function reportFailure(what: string, e: unknown): void {
    console.error(`couldn't ${what}`, e);
    const message = e instanceof Error ? e.message : String(e);
    if (readSurface?.() === "jarvis") {
        briefUndo.error(`Couldn't ${what}: ${message}`);
        return;
    }
    pushToast({ title: `Couldn't ${what}`, message, level: "error" });
}

// Once op resolves the write happened, whatever the refresh does: reporting a failed re-read as a failed
// write keeps a form open whose Save would append the same entry again. A failed detail re-read already
// marks the record stale (recordDetailErrorAtom).
async function write(dossierId: string, what: string, op: () => Promise<void>): Promise<boolean> {
    try {
        await op();
    } catch (e) {
        reportFailure(what, e);
        return false;
    }
    try {
        await afterRecordWrite(dossierId);
    } catch (e) {
        console.warn(`${what}: done, but the record's re-read failed`, e);
    }
    return true;
}

export function appendDecision(
    dossierId: string,
    summary: string,
    rationale: string,
    links: string[]
): Promise<boolean> {
    return write(dossierId, "record the decision", async () => {
        await RpcApi.AppendDossierDecisionCommand(TabRpcClient, {
            dossierid: dossierId,
            summary,
            rationale,
            links,
        });
    });
}

export function setDossierStatus(dossierId: string, status: string): void {
    fireAndForget(() =>
        write(dossierId, "set the record's status", async () => {
            await RpcApi.SetDossierStatusCommand(TabRpcClient, { dossierid: dossierId, status });
            // the row can change group or leave the list entirely, which the record's own caches cannot show
            loadTaskList();
        })
    );
}

// setDossierStatus behind the guard the peek and the record detail apply: a terminal status confirms first.
// For callers with no dialog of their own to render (the palette).
export function confirmDossierStatus(dossierId: string, status: string): void {
    if (!isTerminalTransition(status)) {
        setDossierStatus(dossierId, status);
        return;
    }
    const copy = statusConfirmCopy(status);
    modalsModel.pushModal("ConfirmModal", {
        title: copy.title,
        message: copy.body,
        confirmLabel: `Yes, ${status}`,
        destructive: status === "archived",
        onConfirm: () => setDossierStatus(dossierId, status),
    });
}

// One suppressed edge. Deliberately not AmbientTag: that shape has a taskId and no run oref, so a
// record-scoped read — where every row shares the same record and the RUN is the distinguishing datum —
// would render N identical rows and drop the id Restore needs. Both ids travel; each view picks the one
// that varies.
export interface DetachedEdge {
    dossierId: string;
    runORef: string;
    label: string;
    ticket?: string;
    bucket: string;
}

// Keyed by "task:<dossierId>" for a record's suppressed runs, or by a run oref for that run's suppressed
// records. Two keys into one atom because the two views ask the inverse question and the answer for one
// says nothing about the other.
export const detachedEdgesAtom = atom<Record<string, DetachedEdge[]>>({}) as PrimitiveAtom<
    Record<string, DetachedEdge[]>
>;

function detachedRequest(key: string): CommandListDetachedEdgesData {
    return key.startsWith("task:") ? { dossierid: key.slice("task:".length) } : { runoref: key };
}

export function loadDetachedEdges(key: string): void {
    fireAndForget(async () => {
        try {
            const rtn = await RpcApi.ListDetachedEdgesCommand(TabRpcClient, detachedRequest(key));
            const tasks = new Map((rtn?.tasks ?? []).map((t) => [t.id, t]));
            const rows: DetachedEdge[] = (rtn?.edges ?? []).map((e) => ({
                dossierId: e.dossierid,
                runORef: e.oref,
                label: tasks.get(e.dossierid)?.label ?? e.dossierid,
                ticket: tasks.get(e.dossierid)?.ticket,
                bucket: e.bucket,
            }));
            globalStore.set(detachedEdgesAtom, { ...globalStore.get(detachedEdgesAtom), [key]: rows });
        } catch (e) {
            // a missing undo list must not break the view it decorates
            console.warn("detached edges unavailable", e);
        }
    });
}

// A correction invalidates the caches of the record AND both detached lists that could show it — the
// record's own, and the run's, which a channel's band reads. The lists refresh even when the record's
// re-read failed, since the edge changed either way.
async function writeEdge(dossierId: string, runORef: string, what: string, op: () => Promise<void>): Promise<void> {
    if (!(await write(dossierId, what, op))) {
        return;
    }
    loadDetachedEdges("task:" + dossierId);
    loadDetachedEdges(runORef);
}

export function detachEdge(dossierId: string, runORef: string): void {
    fireAndForget(() =>
        writeEdge(dossierId, runORef, "detach the run", async () => {
            await RpcApi.DetachDossierEdgeCommand(TabRpcClient, { dossierid: dossierId, runoref: runORef });
        })
    );
}

// One call serves Confirm, Restore and Attach: accepting a pair with no existing edge appends the override
// and hardens the run into the record's refs block, which is a canonical layer-1 edge on the next read.
export function acceptEdge(dossierId: string, runORef: string): void {
    fireAndForget(() =>
        writeEdge(dossierId, runORef, "attach the run", async () => {
            await RpcApi.AcceptDossierEdgeCommand(TabRpcClient, { dossierid: dossierId, runoref: runORef });
        })
    );
}
