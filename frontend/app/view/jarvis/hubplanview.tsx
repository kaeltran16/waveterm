// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Hub's Initiative tab's Plan view: the chunks as In progress, Next and Done, with the conductor overview's chunk rows
// and Hub's plan edits. It edits through the in-place plan's TrackerEdits (briefmutations.ts), and is read-only while a
// conductor drives (hubplanmodel.ts decides it).

import { AutoHeight } from "@/app/element/autoheight";
import { atoms } from "@/app/store/global-atoms";
import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { ErrorLine } from "@/app/view/agents/brainstormui";
import { openWorkRef } from "@/app/view/agents/workrefnav";
import { HUB_PANE, tabKey, type WorkspaceTab } from "@/app/view/agents/workspacemodel";
import { ChunkGroups, useOverview, type ChunkRowExtras } from "@/app/view/agents/workspaceoverview";
import { updateWorkspaceTab } from "@/app/view/agents/workspacestore";
import { cn, fireAndForget } from "@/util/util";
import { useAtom, useAtomValue } from "jotai";
import { ArrowDown, ArrowRight, ArrowUp, ChevronDown, Infinity as ConductorMark } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { addedChunks } from "./autonomymodel";
import { stateRpcTimeoutMs } from "./briefingstore";
import { mutationRunner, trackerEdits, type MutationDeps } from "./briefmutations";
import { startAutonomy } from "./briefqueueactions";
import { briefUndo, chunkKey, noteKey, pendingDeleteKeysAtom } from "./briefundo";
import { chunkTone } from "./effortmodel";
import * as effortstore from "./effortstore";
import { addTarget, followOpen, planLocked, planNotes, planOpen, stageOf, type PlanNote } from "./hubplanmodel";
import { briefLaunchCommand } from "./initiativeworkaction";
import {
    AddChunkRow,
    Menu,
    MenuHead,
    MenuItem,
    MenuRule,
    STATUSES,
    ToneIcon,
    type TrackerEdits,
} from "./inlinetrackerview";
import { chunkMoveAtom, trackerMenuAtom } from "./jarvisstore";

const EFFORT_PREFIX = "effort:";
const MENU_PREFIX = "plan:";
const ARCHIVED = "archived";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const INPUT =
    "min-w-0 flex-1 rounded-[5px] border border-edge-mid bg-background px-2 py-[3px] text-[12px] text-primary outline-none focus:border-accent/60";
const NOTE_ACT = cn("cursor-pointer font-mono text-[10.5px] text-muted hover:text-secondary", FOCUS);

// the header's menu holds the initiative's own actions (rename, details, activity), so Plan wires none of them
const NO_UI: Pick<TrackerEdits, "onRename" | "onDetails" | "onActivity"> = {
    onRename: () => {},
    onDetails: () => {},
    onActivity: () => {},
};

const AUTONOMY_DEPS: Parameters<typeof startAutonomy>[0] = {
    rpc: { effortAuto: (data) => RpcApi.EffortAutoCommand(TabRpcClient, data, { timeout: stateRpcTimeoutMs }) },
    undo: briefUndo,
    launch: () => ({ workspaceid: globalStore.get(atoms.workspaceId), runtime: briefLaunchCommand().runtime }),
};

export type HubPlanViewProps = {
    model: AgentsViewModel;
    effort: Effort;
    tab: Extract<WorkspaceTab, { kind: "initiative" }>;
};

// what is being renamed in place: a chunk, or the stage run a chunk sits in
type Renaming = { kind: "chunk" | "stage"; label: string; draft: string } | null;

export function HubPlanView({ model, effort, tab }: HubPlanViewProps) {
    const oref = EFFORT_PREFIX + effort.oid;
    const pending = useAtomValue(pendingDeleteKeysAtom);
    // a chunk waiting out its delete draws gone; the writes still count it, since the server has it
    const shown = useMemo(
        () => ({ ...effort, chunks: effort.chunks.filter((c) => !pending.has(chunkKey(oref, c.label))) }),
        [effort, pending, oref]
    );
    const o = useOverview(model, shown);
    const now = useAtomValue(model.structuralNowAtom);
    const locked = planLocked(effort.autonomy);
    const open = planOpen(shown.chunks, tab.open);
    const key = tabKey(tab);
    const [error, setError] = useState<string | null>(null);
    const [renaming, setRenaming] = useState<Renaming>(null);
    const [menu, setMenu] = useAtom(trackerMenuAtom);
    const chunks = useMemo(() => effortstore.effortChunkRows(effort), [effort]);
    const run = useMemo(() => mutationRunner(setError), []);
    const edits = useMemo(() => {
        const deps: MutationDeps = {
            store: effortstore,
            undo: briefUndo,
            run,
            setError,
            // Plan deletes no initiative
            closeInitiative: () => {},
        };
        return trackerEdits(deps, { oref, effort, chunks, pendingDeletes: pending, ui: NO_UI });
    }, [oref, effort, chunks, pending, run]);
    const added = useMemo(() => (tab.showAdded ? addedChunks(effort) : new Set<string>()), [tab.showAdded, effort]);
    const setOpen = (n: number | null) => updateWorkspaceTab(HUB_PANE, key, { open: n });

    useFollowOpen(shown.chunks, open, setOpen);
    useChunkMove(locked || renaming != null ? null : (shown.chunks[(open ?? 0) - 1]?.label ?? null), edits);
    useMenuDismiss(menu, setMenu);

    const commitRename = () => {
        const r = renaming;
        setRenaming(null);
        const next = r?.draft.trim() ?? "";
        if (r == null || next === "") {
            return;
        }
        if (r.kind === "chunk" && next !== r.label) {
            edits.onRenameChunk(r.label, next);
        }
        const stage = r.kind === "stage" ? stageOf(chunks, r.label) : null;
        if (stage != null && next !== stage.stage) {
            edits.onRenameStage(stage.at, next);
        }
    };
    const extrasOf = (row: { n: number; label: string }): ChunkRowExtras => {
        const chunk = shown.chunks[row.n - 1];
        const label = chunk?.label ?? row.label;
        const status = chunk?.status ?? "";
        return {
            status,
            added: added.has(label),
            renaming:
                renaming?.label === label ? (
                    <RenameInput
                        value={renaming.draft}
                        label={renaming.kind === "stage" ? "Stage name" : "Chunk label"}
                        onChange={(draft) => setRenaming({ ...renaming, draft })}
                        onCommit={commitRename}
                        onCancel={() => setRenaming(null)}
                    />
                ) : undefined,
            trail: locked ? undefined : (
                <RowMenu
                    label={label}
                    status={status}
                    stage={stageOf(chunks, label)}
                    edits={edits}
                    open={menu === MENU_PREFIX + label}
                    onMenu={(on) => setMenu(on ? MENU_PREFIX + label : null)}
                    onRename={(kind, draft) => {
                        setMenu(null);
                        setRenaming({ kind, label, draft });
                    }}
                />
            ),
            notes: (
                <PlanNotes
                    notes={planNotes(chunk?.notes)}
                    hidden={(n) => pending.has(noteKey(oref, label, n.ts))}
                    locked={locked}
                    onAdd={(text) => run(() => effortstore.appendChunkNote(oref, label, text))}
                    onEdit={(n, text) => run(() => effortstore.editNote(oref, label, n.at, n.ts, text))}
                    onDelete={(n) =>
                        briefUndo.schedule([noteKey(oref, label, n.ts)], "Note deleted", () =>
                            effortstore.removeNote(oref, chunks, label, n)
                        )
                    }
                />
            ),
        };
    };
    const target = addTarget(chunks);
    return (
        <div data-hub-plan={effort.oid} data-hub-plan-locked={locked || undefined} className="flex flex-col gap-3">
            {effort.autonomy == null && effort.status !== ARCHIVED ? (
                <button
                    type="button"
                    data-hub-plan-run-autonomously
                    title="Start a kickoff; then the conductor works it alone"
                    onClick={() => fireAndForget(() => startAutonomy(AUTONOMY_DEPS, { oref, title: effort.title }))}
                    className={cn(
                        "flex flex-none cursor-pointer items-center gap-1.5 self-end rounded-[6px] border border-accent/35 bg-surface-raised px-2 py-[3px] font-mono text-[10.5px] font-semibold text-accent-soft hover:text-accent-50",
                        FOCUS
                    )}
                >
                    <ConductorMark size={12} strokeWidth={2.2} aria-hidden className="flex-none text-accent" />
                    Run autonomously
                </button>
            ) : null}
            <ChunkGroups
                groups={o.groups}
                open={open}
                now={now}
                onToggle={(n) => setOpen(open === n ? null : n)}
                onOpen={(ref) => openWorkRef(model, ref)}
                extrasOf={extrasOf}
            />
            <ErrorLine error={error} attrs={{ "data-hub-plan-error": "" }} />
            {locked ? null : (
                <AddChunkRow
                    stage={target.stage}
                    onAdd={(label) => edits.onAddChunk(label, target.stage, target.runAt)}
                />
            )}
        </div>
    );
}

// the open chunk follows its label when a move reorders the plan under it
export function useFollowOpen(chunks: { label: string }[], open: number | null, setOpen: (n: number | null) => void) {
    const last = useRef<{ n: number; label: string } | null>(null);
    const labels = chunks.map((c) => c.label);
    const next = followOpen(labels, open, last.current);
    useEffect(() => {
        if (next !== open) {
            setOpen(next);
            return;
        }
        last.current = open != null && labels[open - 1] != null ? { n: open, label: labels[open - 1] } : null;
    });
}

// Alt+↑/↓ move the open chunk, published only while Plan shows one it may move; published again when another
// publisher clears it under the open chunk
function useChunkMove(label: string | null, edits: TrackerEdits) {
    const [mover, setChunkMove] = useAtom(chunkMoveAtom);
    const cleared = mover == null;
    useEffect(() => {
        if (label == null) {
            return;
        }
        setChunkMove(() => (dir: "up" | "down") => edits.onMoveChunk(label, dir));
        return () => setChunkMove(null);
    }, [label, edits, setChunkMove, cleared]);
}

// one menu at a time across the plan; a click outside it closes it, and so does leaving the plan, so a menu left open
// does not hold Escape away from the surface
function useMenuDismiss(menu: string | null, setMenu: (m: string | null) => void) {
    useEffect(() => () => setMenu(null), [setMenu]);
    useEffect(() => {
        if (menu == null) {
            return;
        }
        const close = (e: Event) => {
            if ((e.target as Element | null)?.closest("[data-jarvis-tracker-menu],[data-hub-plan-status]") == null) {
                setMenu(null);
            }
        };
        document.addEventListener("mousedown", close);
        return () => document.removeEventListener("mousedown", close);
    }, [menu, setMenu]);
}

function RenameInput({
    value,
    label,
    onChange,
    onCommit,
    onCancel,
}: {
    value: string;
    label: string;
    onChange: (v: string) => void;
    onCommit: () => void;
    onCancel: () => void;
}) {
    return (
        <input
            autoFocus
            data-hub-plan-rename
            aria-label={label}
            placeholder={label}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onCommit}
            onKeyDown={(e) => {
                if (e.key === "Enter") {
                    onCommit();
                } else if (e.key === "Escape") {
                    e.stopPropagation();
                    onCancel();
                }
            }}
            className={cn(INPUT, "py-px text-[13px]")}
        />
    );
}

function RowMenu({
    label,
    status,
    stage,
    edits,
    open,
    onMenu,
    onRename,
}: {
    label: string;
    status: string;
    stage: { stage: string; at: number } | null;
    edits: TrackerEdits;
    open: boolean;
    onMenu: (on: boolean) => void;
    onRename: (kind: "chunk" | "stage", draft: string) => void;
}) {
    const act = (fn: () => void) => () => {
        onMenu(false);
        fn();
    };
    const otherStages = [...edits.stages, ""].filter((s) => s !== stage?.stage);
    const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
    return (
        <div className="relative flex-none">
            <button
                ref={setAnchor}
                type="button"
                data-hub-plan-status={status}
                aria-haspopup="menu"
                aria-expanded={open}
                title="Set status"
                onClick={() => onMenu(!open)}
                className={cn(
                    "flex h-[22px] w-[22px] cursor-pointer items-center justify-center rounded-[6px] border bg-surface-raised text-secondary hover:border-edge-mid hover:text-ink-hi",
                    open ? "border-edge-strong" : "border-border",
                    FOCUS
                )}
            >
                <ChevronDown size={11} strokeWidth={2.2} aria-hidden />
            </button>
            <Menu open={open} anchor={anchor} className="w-[200px]">
                <MenuHead>Status</MenuHead>
                {STATUSES.map((s) => (
                    <MenuItem
                        key={s}
                        active={s === status}
                        glyph={<ToneIcon tone={chunkTone(s)} />}
                        onClick={act(() => s !== status && edits.onSetStatus(label, s))}
                    >
                        {s}
                    </MenuItem>
                ))}
                <MenuRule />
                <MenuItem onClick={() => onRename("chunk", label)}>Rename</MenuItem>
                <MenuItem
                    glyph={<ArrowUp size={12} aria-hidden />}
                    disabled={!edits.canMove(label, "up")}
                    onClick={act(() => edits.onMoveChunk(label, "up"))}
                >
                    Move up
                </MenuItem>
                <MenuItem
                    glyph={<ArrowDown size={12} aria-hidden />}
                    disabled={!edits.canMove(label, "down")}
                    onClick={act(() => edits.onMoveChunk(label, "down"))}
                >
                    Move down
                </MenuItem>
                {otherStages.length > 0 ? (
                    <>
                        <MenuRule />
                        <MenuHead>Move to stage</MenuHead>
                        {otherStages.map((s) => (
                            <MenuItem
                                key={s || "~"}
                                glyph={<ArrowRight size={12} aria-hidden />}
                                onClick={act(() => edits.onMoveToStage(label, s))}
                            >
                                {s || "unstaged"}
                            </MenuItem>
                        ))}
                    </>
                ) : null}
                {stage != null ? (
                    <>
                        <MenuRule />
                        <MenuHead>{stage.stage || "unstaged"}</MenuHead>
                        {/* the unstaged run has no name to rename or label to delete */}
                        {stage.stage === "" ? (
                            <MenuItem onClick={() => onRename("stage", "")}>Name this stage</MenuItem>
                        ) : (
                            <>
                                <MenuItem onClick={() => onRename("stage", stage.stage)}>Rename stage</MenuItem>
                                <MenuItem danger onClick={act(() => edits.onDeleteStage(stage.at))}>
                                    Delete stage
                                </MenuItem>
                            </>
                        )}
                    </>
                ) : null}
                <MenuRule />
                <MenuItem danger onClick={act(() => edits.onDeleteChunk(label))}>
                    Delete chunk
                </MenuItem>
            </Menu>
        </div>
    );
}

// the open chunk's notes in place, newest first; the earlier ones unfold where they are (moment 15)
function PlanNotes({
    notes,
    hidden,
    locked,
    onAdd,
    onEdit,
    onDelete,
}: {
    notes: { shown: PlanNote[]; earlier: PlanNote[] };
    // a note waiting out its delete
    hidden: (n: PlanNote) => boolean;
    locked: boolean;
    onAdd: (text: string) => void;
    onEdit: (n: PlanNote, text: string) => void;
    onDelete: (n: PlanNote) => void;
}) {
    const [unfolded, setUnfolded] = useState(false);
    const [draft, setDraft] = useState("");
    const [editing, setEditing] = useState<{ at: number; draft: string } | null>(null);
    const shown = notes.shown.filter((n) => !hidden(n));
    const earlier = notes.earlier.filter((n) => !hidden(n));
    const line = (n: PlanNote) => (
        <NoteLine
            key={`${n.at}:${n.ts}`}
            note={n}
            editable={!locked && n.editable}
            editing={editing?.at === n.at ? editing.draft : null}
            onEditing={(d) => setEditing(d == null ? null : { at: n.at, draft: d })}
            onSave={(text) => {
                setEditing(null);
                if (text.trim() !== "" && text.trim() !== n.text) {
                    onEdit(n, text);
                }
            }}
            onDelete={() => onDelete(n)}
        />
    );
    return (
        <AutoHeight>
            <div
                data-hub-plan-notes
                className="mb-1.5 ml-[51px] mr-2 flex flex-col gap-0.5 border-l border-edge-mid py-1 pl-3"
            >
                {shown.map(line)}
                {unfolded ? earlier.map(line) : null}
                {earlier.length > 0 ? (
                    <button
                        type="button"
                        data-hub-plan-earlier
                        aria-expanded={unfolded}
                        onClick={() => setUnfolded(!unfolded)}
                        className={cn(
                            "cursor-pointer self-start pl-[84px] font-mono text-[10.5px] text-accent-soft hover:text-foreground",
                            FOCUS
                        )}
                    >
                        {unfolded
                            ? "Fewer notes"
                            : `${earlier.length} earlier ${earlier.length === 1 ? "note" : "notes"}`}
                    </button>
                ) : null}
                {locked ? null : (
                    <label className="mt-1.5 flex items-center gap-2">
                        <span className="w-[74px] flex-none font-mono text-[10.5px] text-muted">note</span>
                        <input
                            data-hub-plan-note-input
                            aria-label="Add a note"
                            placeholder="Add a note"
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" && draft.trim() !== "") {
                                    onAdd(draft.trim());
                                    setDraft("");
                                } else if (e.key === "Escape") {
                                    e.stopPropagation();
                                    setDraft("");
                                }
                            }}
                            className={INPUT}
                        />
                    </label>
                )}
            </div>
        </AutoHeight>
    );
}

function NoteLine({
    note,
    editable,
    editing,
    onEditing,
    onSave,
    onDelete,
}: {
    note: PlanNote;
    editable: boolean;
    // the edit's draft while this note is edited
    editing: string | null;
    onEditing: (draft: string | null) => void;
    onSave: (text: string) => void;
    onDelete: () => void;
}) {
    let body: ReactNode = <span className="min-w-0 flex-1 break-words text-secondary">{note.text}</span>;
    if (editing != null) {
        body = (
            <input
                autoFocus
                data-hub-plan-note-edit-input
                aria-label="Edit the note"
                value={editing}
                onChange={(e) => onEditing(e.target.value)}
                onBlur={() => onSave(editing)}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        onSave(editing);
                    } else if (e.key === "Escape") {
                        e.stopPropagation();
                        onEditing(null);
                    }
                }}
                className={INPUT}
            />
        );
    }
    return (
        <div data-hub-plan-note={note.at} className="group flex gap-[10px] py-[3px] text-[12px] leading-[1.5]">
            <span className="w-[74px] flex-none pt-[2px] font-mono text-[10.5px] text-muted">{note.stamp}</span>
            {body}
            {editable && editing == null ? (
                <span className="flex flex-none items-start gap-2 pt-[2px] opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 motion-reduce:transition-none">
                    <button
                        type="button"
                        data-hub-plan-note-edit
                        onClick={() => onEditing(note.text)}
                        className={NOTE_ACT}
                    >
                        edit
                    </button>
                    <button type="button" data-hub-plan-note-delete onClick={onDelete} className={NOTE_ACT}>
                        delete
                    </button>
                </span>
            ) : null}
        </div>
    );
}
