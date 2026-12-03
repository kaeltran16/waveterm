// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Brief's initiative mutation layer: the writes behind the plan footer, the row's context menu, the
// chunk sidebar's ↑/↓ and a run row's ↳ chunk line. The store, the undo queue and the UI setters arrive as
// deps, so the tests drive fakes and briefsurface.tsx is left with the wiring.

import { initiativeGroups } from "./briefinitiativegroups";
import type { RegionId } from "./briefprimitives";
import { initiativeMatcher, keepsProject } from "./briefrows";
import type { createUndoQueue } from "./briefundo";
import { chunkKey, effortKey } from "./briefundo";
import { groupChunksByStage, stageOptions, type EffortCardModel } from "./effortmodel";
import type * as effortstore from "./effortstore";
import type { ChunkRowModel } from "./effortstore";
import { chunkRowId, stageRowId } from "./inlinetracker";
import type { TrackerEdits } from "./inlinetrackerview";
import { appendInStageAt, canRemove, moveTarget, stageMoveTarget, stageRunLabels, stepChunk } from "./trackeredit";

export type EffortOps = { togglePause: () => void; archive: () => void; unarchive: () => void; remove: () => void };

export type EffortWrites = Pick<
    typeof effortstore,
    | "setEffortStatus"
    | "setEffortProject"
    | "unarchiveEffort"
    | "deleteEffort"
    | "setChunkStatus"
    | "renameChunk"
    | "moveChunk"
    | "moveChunkToStage"
    | "removeChunks"
    | "setChunkStage"
    | "addChunkAt"
>;
export type UndoOps = Pick<ReturnType<typeof createUndoQueue>, "notify" | "schedule" | "error">;
export type RunMutation = (fn: () => Promise<void>) => void;

export type MutationDeps = {
    store: EffortWrites;
    undo: UndoOps;
    run: RunMutation;
    setError: (msg: string | null) => void;
    // collapses the Initiatives row with this line id if it is the open one
    closeInitiative: (lineId: string) => void;
    // a chunk's or stage's row id is built from its name: a rename moves whatever the Brief held on the old id
    // (the cursor, the open notes, a stage's fold)
    rowRenamed: (fromRowId: string, toRowId: string) => void;
};

export const initiativeLineId = (oref: string) => "initiatives:" + oref;

// Every write goes through here so a failure is SHOWN rather than swallowed: the mutate helpers write
// through and refresh the briefing's summary leg, and a rejected op would otherwise leave the row looking
// unchanged with no explanation.
export function mutationRunner(setError: (msg: string | null) => void): RunMutation {
    return (fn) => {
        setError(null);
        fn().catch((e) => setError(e instanceof Error ? e.message : String(e)));
    };
}

// The write's toast and its Undo wait for the write to resolve, so a toast never claims a change that did
// not happen. A rejection, of the write or of the undo's inverse, goes to the toast rather than to the open
// initiative's error line: these run from the row's menu and the plan footer, where that line may not be drawn.
function writeThenToast(
    undo: UndoOps,
    write: () => Promise<void>,
    toast?: { text: string; inverse: () => Promise<void> }
): void {
    const fail = (e: unknown) => undo.error(e instanceof Error ? e.message : String(e));
    write().then(() => {
        if (toast != null) {
            undo.notify(toast.text, () => void toast.inverse().catch(fail));
        }
    }, fail);
}

// A misfiled initiative skews every project chip, so the row's menu moves it in one step: the projects
// Arc knows, the current one checked (choosing it does nothing), and no project. Undo moves it back.
export function moveToProjectItems(
    deps: Pick<MutationDeps, "store" | "undo">,
    oref: string,
    current: string,
    projects: string[]
): ContextMenuItem[] {
    const move = (to: string) => () => {
        if (to === current) {
            return;
        }
        writeThenToast(deps.undo, () => deps.store.setEffortProject(oref, to), {
            text: to === "" ? "Moved to no project" : `Moved to ${to}`,
            inverse: () => deps.store.setEffortProject(oref, current),
        });
    };
    const names = [...new Set([...projects, ...(current !== "" ? [current] : [])])].sort((a, b) => a.localeCompare(b));
    return [
        ...names.map((p) => ({ label: p, type: "checkbox" as const, checked: p === current, click: move(p) })),
        { type: "separator" as const },
        { label: "No project", type: "checkbox" as const, checked: current === "", click: move("") },
    ];
}

// the plan footer and the row's context menu act through these, so the two cannot drift apart
export function effortOps(deps: MutationDeps, oref: string, title: string, status: string): EffortOps {
    const { store, undo } = deps;
    return {
        togglePause: () => {
            const next = status === "paused" ? "active" : "paused";
            writeThenToast(undo, () => store.setEffortStatus(oref, next), {
                text: next === "paused" ? "Paused" : "Resumed",
                inverse: () => store.setEffortStatus(oref, status),
            });
        },
        archive: () =>
            writeThenToast(undo, () => store.setEffortStatus(oref, "archived"), {
                text: `Archived “${title}”`,
                inverse: () => store.unarchiveEffort(oref),
            }),
        unarchive: () => writeThenToast(undo, () => store.unarchiveEffort(oref)),
        remove: () => {
            deps.closeInitiative(initiativeLineId(oref));
            undo.schedule([effortKey(oref)], `Deleted “${title}”`, () => store.deleteEffort(oref));
        },
    };
}

// The open initiative's TrackerEdits. Index math runs on the server's list, pending deletes included: the
// server still has them.
export function trackerEdits(
    deps: MutationDeps,
    input: {
        oref: string;
        effort: { title: string; status: string };
        chunks: ChunkRowModel[];
        pendingDeletes: Set<string>;
        ui: Pick<TrackerEdits, "onRename" | "onDetails" | "onActivity" | "onConnectJira">;
    }
): TrackerEdits {
    const { store, undo, run } = deps;
    const { oref, chunks, pendingDeletes } = input;
    const indexOf = (label: string) => chunks.findIndex((c) => c.label === label);
    const scheduleRemove = (labels: string[], text: string) => {
        const pending = chunks.filter((c) => pendingDeletes.has(chunkKey(oref, c.label))).map((c) => c.label);
        if (!canRemove(chunks, [...pending, ...labels])) {
            deps.setError("An initiative keeps at least one chunk.");
            return;
        }
        undo.schedule(
            labels.map((l) => chunkKey(oref, l)),
            text,
            () => store.removeChunks(oref, chunks, labels)
        );
    };
    const status = input.effort.status;
    const ops = effortOps(deps, oref, input.effort.title, status);
    return {
        oid: oref.replace(/^effort:/, ""),
        title: input.effort.title,
        effortStatus: status,
        total: chunks.length,
        stages: stageOptions(chunks),
        onSetStatus: (label, next) => {
            const prev = chunks.find((c) => c.label === label)?.status ?? "pending";
            run(() => store.setChunkStatus(oref, label, next));
            undo.notify(`Marked “${label}” ${next}`, () => run(() => store.setChunkStatus(oref, label, prev)));
        },
        onRenameChunk: (label, next) =>
            run(async () => {
                await store.renameChunk(oref, chunks, label, next);
                const line = initiativeLineId(oref);
                deps.rowRenamed(chunkRowId(line, label), chunkRowId(line, next.trim()));
            }),
        canMove: (label, dir) => moveTarget(chunks, label, dir) != null,
        onMoveChunk: (label, dir) => {
            const at = moveTarget(chunks, label, dir);
            if (at == null) {
                return;
            }
            const back = indexOf(label) + 1;
            run(() => store.moveChunk(oref, chunks, label, at));
            undo.notify(`Moved “${label}” ${dir}`, () => run(() => store.moveChunk(oref, chunks, label, back)));
        },
        onMoveToStage: (label, stage) => {
            const at = stageMoveTarget(chunks, label, stage);
            const prev = chunks.find((c) => c.label === label);
            if (at == null || prev == null) {
                return;
            }
            const back = indexOf(label) + 1;
            run(() => store.moveChunkToStage(oref, chunks, label, stage, at));
            undo.notify(`Moved to ${stage || "unstaged"}`, () =>
                run(() => store.moveChunkToStage(oref, chunks, label, prev.stage, back))
            );
        },
        onDeleteChunk: (label) => scheduleRemove([label], `Deleted “${label}”`),
        onRenameStage: (at, next) =>
            run(async () => {
                const labels = stageRunLabels(chunks, at);
                const prev = chunks.find((c) => c.label === labels[0])?.stage ?? "";
                await store.setChunkStage(oref, labels, next);
                const line = initiativeLineId(oref);
                deps.rowRenamed(stageRowId(line, prev, at), stageRowId(line, next.trim(), at));
            }),
        onDeleteStage: (at) => {
            const labels = stageRunLabels(chunks, at);
            const name = chunks.find((c) => c.label === labels[0])?.stage || "unstaged";
            scheduleRemove(labels, `Deleted stage “${name}” · ${labels.length} chunk${labels.length === 1 ? "" : "s"}`);
        },
        onAddChunk: (label, stage, runAt) =>
            run(() => store.addChunkAt(oref, label, stage, runAt != null ? appendInStageAt(chunks, runAt) : undefined)),
        onRename: input.ui.onRename,
        onDetails: input.ui.onDetails,
        onActivity: input.ui.onActivity,
        onConnectJira: input.ui.onConnectJira,
        onTogglePause: ops.togglePause,
        onArchive: ops.archive,
        onUnarchive: ops.unarchive,
        onDelete: ops.remove,
    };
}

// Where the chunk sidebar's ↑/↓ lands: the neighbouring chunk the reader can see, and the stage row to
// unfold so it is not hidden. null at either end of the plan.
export function stepTarget(input: {
    chunks: ChunkRowModel[];
    pendingDeletes: Set<string>;
    oref: string;
    lineId: string;
    label: string;
    dir: "prev" | "next";
}): { stageId: string; cursorId: string } | null {
    const visible = input.chunks.filter((c) => !input.pendingDeletes.has(chunkKey(input.oref, c.label)));
    const to = stepChunk(visible, input.label, input.dir);
    if (to == null) {
        return null;
    }
    const stage = visible.find((c) => c.label === to.label)?.stage ?? "";
    // stageRowId's run index is counted on this same filtered list, which is what trackerRows groups
    return { stageId: stageRowId(input.lineId, stage, to.runAt), cursorId: chunkRowId(input.lineId, to.label) };
}

export type RevealChanges = {
    clearProject: boolean;
    // the project group whose control hides it
    openGroup: string | null;
    unfoldProjects: boolean;
    showArchived: boolean;
    clearQuery: boolean;
    clearOnly: boolean;
};

// What landing on an initiative must change so its line is drawn, all at once: outside the picked project,
// behind its group's control or the folded projects, archived with Show archived off, hidden by the filter, or in
// a region "only" hides. The filter is cleared rather than bent to admit the line: landing is an explicit
// navigation, and a filter that silently admits a row it does not match is a second rule to learn.
export function revealChanges(input: {
    oref: string;
    live: EffortCardModel[];
    archived: EffortCardModel[];
    showArchived: boolean;
    project: string | null;
    query: string;
    only: RegionId | null;
    open: Set<string>;
    foldedOpen: boolean;
    now: number;
}): RevealChanges {
    const live = input.live.find((c) => c.oref === input.oref);
    const archived = live == null ? input.archived.find((c) => c.oref === input.oref) : undefined;
    const card = live ?? archived;
    const matches = initiativeMatcher(input.query);
    const clearProject = card != null && !keepsProject(input.project, card.project);
    const clearQuery = card != null && matches != null && !matches(card);
    // the folds are read off the list those changes leave, since a picked project or a query draws none
    const after = initiativeGroups({
        ...input,
        archived: archived != null || input.showArchived ? input.archived : [],
        project: clearProject ? null : input.project,
        matches: clearQuery ? null : matches,
    });
    const hidden = card != null && !after.groups.some((g) => g.rows.some((r) => r.card.oref === input.oref));
    const project = card?.project ?? "";
    const folded = after.folded.some((f) => f.project === project);
    return {
        clearProject,
        openGroup: hidden && !folded ? project : null,
        unfoldProjects: hidden && folded,
        showArchived: archived != null,
        clearQuery,
        clearOnly: input.only != null && input.only !== "initiatives",
    };
}

export type RevealDeps = {
    closeSheet: () => void;
    // makes the initiative's row drawn (revealChanges)
    showInitiative: (effortOref: string) => void;
    openInitiative: (lineId: string) => void;
    setCursor: (id: string) => void;
    // the plan, loaded first: a never-opened initiative has not fetched it yet. A rejection is drawn by the
    // open initiative itself (effortLoadErrorAtom), so the reveal just stops.
    loadPlan: (oref: string) => Promise<ChunkRowModel[]>;
    // chunk keys waiting out their delete: the plan draws without them, so its stages are counted without them
    pendingDeletes: () => Set<string>;
    openStage: (stageId: string) => void;
    // opens the chunk's notes beside the plan
    openNotes: (chunkId: string) => void;
};

// a run row's ↳ opens its initiative inline on that chunk, with the chunk's stage unfolded; a blocked
// chunk's waiting row also opens its notes, where the reason it is blocked is written
export async function openChunkInPlan(
    deps: RevealDeps,
    effortOref: string,
    chunk: string,
    notes = false
): Promise<void> {
    const lineId = initiativeLineId(effortOref);
    deps.closeSheet();
    deps.showInitiative(effortOref);
    deps.openInitiative(lineId);
    deps.setCursor(chunkRowId(lineId, chunk));
    if (notes) {
        deps.openNotes(chunkRowId(lineId, chunk));
    }
    // the stage override needs the plan, which a never-opened initiative has not loaded yet
    let chunks: ChunkRowModel[];
    try {
        chunks = await deps.loadPlan(effortOref);
    } catch {
        // the open initiative draws the load error and its Retry in place of the plan
        return;
    }
    // stageRowId's run index is counted on the list trackerRows groups, which leaves out pending deletes
    const pending = deps.pendingDeletes();
    const visible = chunks.filter((c) => !pending.has(chunkKey(effortOref, c.label)));
    const at = groupChunksByStage(visible).findIndex((g) => g.rows.some((r) => r.label === chunk));
    const stage = visible.find((c) => c.label === chunk)?.stage ?? "";
    if (at >= 0) {
        deps.openStage(stageRowId(lineId, stage, at));
    }
}
