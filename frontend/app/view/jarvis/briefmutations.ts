// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The initiative mutation layer: the writes behind Hub's Plan view, the index row's context menu and the Initiative
// tab's menu, and what landing on an initiative changes in the index. The store, the undo queue and the UI setters
// arrive as deps, so the tests drive fakes and the views are left with the wiring.

import { initiativeGroups } from "./briefinitiativegroups";
import type { RegionId } from "./briefprimitives";
import { initiativeMatcher, keepsProject } from "./briefrows";
import type { createUndoQueue } from "./briefundo";
import { chunkKey, effortKey } from "./briefundo";
import { stageOptions, type EffortCardModel } from "./effortmodel";
import type * as effortstore from "./effortstore";
import type { ChunkRowModel } from "./effortstore";
import type { TrackerEdits } from "./inlinetrackerview";
import { appendInStageAt, canRemove, moveTarget, stageMoveTarget, stageRunLabels } from "./trackeredit";

export type EffortOps = {
    // null where the initiative offers neither Pause nor Resume
    pause: { label: PauseEntry["label"]; run: () => void } | null;
    archive: () => void;
    unarchive: () => void;
    remove: () => void;
};

export type EffortWrites = Pick<
    typeof effortstore,
    | "setEffortStatus"
    | "actOnAutonomy"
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
    // a deleted initiative's line id: whatever shows it (its Hub tab) closes
    closeInitiative: (lineId: string) => void;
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

// what a press writes: the initiative's own status, then its conductor's
export type PauseWrite = { status?: string; auto?: "pause" | "resume" };
export type PauseEntry = { label: "Pause" | "Resume"; send: PauseWrite; undo: PauseWrite };
export type PausableEffort = { status: string; autonomy?: EffortAutonomy };

const PAUSED = "paused";
const ACTIVE = "active";
const AUTONOMY_DONE = "done";
// the states the server takes a pause from (pkg/effortauto allowedFrom)
const CONDUCTOR_RUNS = new Set(["kickoff", "auto", "usage"]);

// What the menu's Pause or Resume sends, null where it offers neither. A driven initiative's own status is never set to
// paused, by a press or by its undo: one left so never gets a replacement conductor (pkg/conductor replaceable).
export function pauseEntry({ status, autonomy }: PausableEffort): PauseEntry | null {
    if (autonomy == null || autonomy.state === AUTONOMY_DONE) {
        return status === PAUSED
            ? { label: "Resume", send: { status: ACTIVE }, undo: { status } }
            : { label: "Pause", send: { status: PAUSED }, undo: { status } };
    }
    const runs = CONDUCTOR_RUNS.has(autonomy.state);
    if (!runs && autonomy.state !== PAUSED) {
        return null;
    }
    if (runs && status !== PAUSED) {
        return { label: "Pause", send: { auto: "pause" }, undo: { auto: "resume" } };
    }
    return {
        label: "Resume",
        send: { ...(status === PAUSED ? { status: ACTIVE } : {}), ...(runs ? {} : { auto: "resume" as const }) },
        undo: { auto: "pause" },
    };
}

// the plan footer and the row's context menu act through these, so the two cannot drift apart
export function effortOps(deps: MutationDeps, oref: string, effort: PausableEffort & { title: string }): EffortOps {
    const { store, undo } = deps;
    const { title } = effort;
    const entry = pauseEntry(effort);
    const write = async (w: PauseWrite) => {
        if (w.status != null) {
            await store.setEffortStatus(oref, w.status);
        }
        if (w.auto != null) {
            await store.actOnAutonomy(oref, w.auto);
        }
    };
    return {
        pause:
            entry == null
                ? null
                : {
                      label: entry.label,
                      run: () =>
                          writeThenToast(undo, () => write(entry.send), {
                              text: `${entry.label}d`,
                              inverse: () => write(entry.undo),
                          }),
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
        effort: PausableEffort & { title: string };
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
    const ops = effortOps(deps, oref, input.effort);
    return {
        oid: oref.replace(/^effort:/, ""),
        title: input.effort.title,
        effortStatus: input.effort.status,
        total: chunks.length,
        stages: stageOptions(chunks),
        onSetStatus: (label, next) => {
            const prev = chunks.find((c) => c.label === label)?.status ?? "pending";
            run(() => store.setChunkStatus(oref, label, next));
            undo.notify(`Marked “${label}” ${next}`, () => run(() => store.setChunkStatus(oref, label, prev)));
        },
        onRenameChunk: (label, next) => run(() => store.renameChunk(oref, chunks, label, next)),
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
        onRenameStage: (at, next) => run(() => store.setChunkStage(oref, stageRunLabels(chunks, at), next)),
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
        onTogglePause: ops.pause?.run,
        onArchive: ops.archive,
        onUnarchive: ops.unarchive,
        onDelete: ops.remove,
    };
}

export type RevealChanges = {
    // false while neither list holds it (the briefing or archived list not loaded yet): the reveal is not spent
    found: boolean;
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
        found: card != null,
        clearProject,
        openGroup: hidden && !folded ? project : null,
        unfoldProjects: hidden && folded,
        showArchived: archived != null,
        clearQuery,
        clearOnly: input.only != null && input.only !== "initiatives",
    };
}
