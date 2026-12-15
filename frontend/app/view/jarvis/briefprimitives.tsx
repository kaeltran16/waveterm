// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Brief's region primitives: the head, the filter, the frame with its written absence, the overflow
// control and the initiative context menu. briefsurface.tsx and its region components compose these;
// nothing here reads the briefing itself.

import { useEscapeClose } from "@/app/hook/useEscapeClose";
import { contextMenuAtom, ContextMenuModel } from "@/app/store/contextmenu";
import { globalStore } from "@/app/store/jotaiStore";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import {
    Archive,
    ArchiveRestore,
    ArrowUpRight,
    ChevronDown,
    Copy,
    FolderInput,
    Pause,
    Pencil,
    Play,
    Send,
    SlidersHorizontal,
    Trash2,
} from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import type { EffortOps } from "./briefmutations";
import { filterAsMenu, RUN_KIND_FILTERS, type BriefLine, type RunKindFilter } from "./briefrows";
import { LINK_BTN, MONO_FAINT, REGION_LABEL } from "./briefstyle";

export const REGIONS = {
    initiatives: { label: "Initiatives", absent: "No initiative is active." },
    sessions: { label: "Runs", absent: "Nothing is running on its own." },
} as const;
export type RegionId = keyof typeof REGIONS;

// A popover under its button: Escape, which hands focus back to the button, and a press outside both close it.
// `close` must keep its identity between renders.
export function usePopoverClose(open: boolean, close: () => void) {
    const rootRef = useRef<HTMLDivElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    useEscapeClose(open, close, triggerRef);
    useEffect(() => {
        if (!open) {
            return;
        }
        const onPointer = (e: PointerEvent) => {
            if (!rootRef.current?.contains(e.target as Node)) {
                close();
            }
        };
        document.addEventListener("pointerdown", onPointer, true);
        return () => document.removeEventListener("pointerdown", onPointer, true);
    }, [open, close]);
    return { rootRef, triggerRef };
}

// A heading is also how one region is read alone: pressing it hides the other regions, pressing it again
// brings them back. The count is a plain label inside it, because a bordered pill inside a button would
// read as a second control.
export function RegionHead({
    label,
    meta,
    count,
    only,
    onOnly,
}: {
    label: string;
    meta: ReactNode;
    count?: number;
    only: boolean;
    onOnly: () => void;
}) {
    return (
        <button
            type="button"
            aria-pressed={only}
            title={only ? "Show every region" : "Show only this region"}
            onClick={onOnly}
            className="flex w-full cursor-pointer items-center gap-[9px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
            <span className={cn(REGION_LABEL, "text-ink-mid")}>{label}</span>
            {count != null ? (
                <span
                    data-jarvis-brief-region-count
                    className="flex-none font-mono text-[10.5px] font-medium tabular-nums text-ink-mid"
                >
                    {count}
                </span>
            ) : null}
            <span className="h-px min-w-3 flex-1 bg-edge-faint" />
            <span className={cn("flex-none", MONO_FAINT)}>{only ? "showing only this · press to show all" : meta}</span>
        </button>
    );
}

// A region's filter: which kind of run Runs shows, which project Initiatives does. The first
// option is always all.
type FilterSpec<T> = {
    label: string;
    // what the menu's face calls the choice: "project", "kind"
    noun: string;
    // the data attribute a CDP scenario finds the filter by
    tag: string;
    // the count beside each option, already worded: "12", or "3 of 12" while the Brief is filtered
    options: { value: T; label: string; count?: string }[];
    value: T;
    onChange: (v: T) => void;
};

// A few choices sit as a line of chips under the head, where they never squeeze it; past FILTER_LINE_MAX
// they become one menu in the head, which a long project list cannot wrap.
export type FilterSlot = { menu: boolean; node: ReactNode };

export function filterSlot<T>(spec: FilterSpec<T>): FilterSlot {
    const menu = filterAsMenu(spec.options.length);
    return { menu, node: menu ? <FilterMenu {...spec} /> : <FilterLine {...spec} /> };
}

function FilterLine<T>({ label, tag, options, value, onChange }: FilterSpec<T>) {
    return (
        <div role="group" aria-label={label} {...{ [tag]: "" }} className="flex flex-wrap items-center gap-1">
            {options.map((o) => (
                <button
                    key={o.label}
                    type="button"
                    aria-pressed={value === o.value}
                    data-filter-option={o.label}
                    onClick={() => onChange(o.value)}
                    className={cn(
                        "flex cursor-pointer items-baseline gap-1.5 rounded-[5px] border px-1.5 py-px font-mono text-[10.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                        value === o.value
                            ? "border-edge-strong text-ink-hi"
                            : "border-transparent text-muted hover:text-ink-hi"
                    )}
                >
                    {o.label}
                    {o.count ? (
                        <span className={cn("tabular-nums", value === o.value ? "text-ink-mid" : "text-muted")}>
                            {o.count}
                        </span>
                    ) : null}
                </button>
            ))}
        </div>
    );
}

function FilterMenu<T>({ label, noun, tag, options, value, onChange }: FilterSpec<T>) {
    // the one context menu may be a row's, so open means it holds this filter's items
    const shown = useRef<ContextMenuItem[] | null>(null);
    const open = useAtomValue(contextMenuAtom)?.items === shown.current && shown.current != null;
    const picked = options.find((o) => o.value === value) ?? options[0];
    // the first option is always all, so any other one narrows the region
    const on = picked !== options[0];
    // opened at the face rather than the pointer, so Enter on the face drops it in the same place
    const show = (e: React.MouseEvent<HTMLButtonElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        shown.current = [
            { type: "header", label },
            ...options.map(
                (o): ContextMenuItem => ({
                    type: "radio",
                    label: o.label,
                    checked: o.value === value,
                    sublabel: o.count,
                    click: () => onChange(o.value),
                })
            ),
        ];
        globalStore.set(contextMenuAtom, { x: r.left, y: r.bottom, items: shown.current });
    };
    return (
        <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={label}
            {...{ [tag]: "" }}
            onClick={show}
            className={cn(
                "flex flex-none cursor-pointer items-center gap-1.5 rounded-[6px] border px-2 py-0.5 font-mono text-[10.5px] text-ink-mid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                on ? "border-accent/45 bg-accentbg" : "border-border"
            )}
        >
            {noun}
            <span className="text-ink-hi">{picked.label}</span>
            <ChevronDown size={10} aria-hidden />
        </button>
    );
}

export function runKindFilter(
    value: RunKindFilter,
    onChange: (v: RunKindFilter) => void,
    counts: Record<RunKindFilter, string>
): FilterSlot {
    return filterSlot({
        label: "Show runs of kind",
        noun: "kind",
        tag: "data-jarvis-run-kind",
        options: RUN_KIND_FILTERS.map((k) => ({ value: k, label: k, count: counts[k] })),
        value,
        onChange,
    });
}

export function Region({
    id,
    meta,
    count,
    empty,
    absent,
    gap,
    only,
    onOnly,
    tools,
    filter,
    children,
}: {
    id: RegionId;
    meta: ReactNode;
    count?: number;
    empty: boolean;
    absent?: string;
    gap: string;
    only: boolean;
    onOnly: () => void;
    tools?: ReactNode;
    filter?: FilterSlot;
    children: ReactNode;
}) {
    const region = REGIONS[id];
    const head = <RegionHead label={region.label} meta={meta} count={count} only={only} onOnly={onOnly} />;
    return (
        <section data-jarvis-brief-region={id} className={cn("flex flex-col", gap)}>
            {tools != null || filter?.menu ? (
                // a control cannot nest inside the head, which is itself a button
                <div className="flex items-center gap-2.5">
                    {head}
                    {/* the tools keep their width; the head's rule gives it up */}
                    {tools != null ? <div className="flex-none">{tools}</div> : null}
                    {filter?.menu ? filter.node : null}
                </div>
            ) : (
                head
            )}
            {filter != null && !filter.menu ? filter.node : null}
            {empty ? (
                <div className="flex items-center gap-[11px] rounded-[10px] border border-dashed border-edge-strong bg-surface px-4 py-3">
                    <span className="text-[13px] text-secondary">{absent ?? region.absent}</span>
                </div>
            ) : (
                children
            )}
        </section>
    );
}

// What the region's window hid, and the way past it. There is no all-initiatives or all-events surface
// to send this anywhere — the three-pane composition's rail was the old destination and B5 deleted it —
// so the overflow opens in place. Bordered because it is a control: invariant 4 forbids the borderless
// link-coloured span this used to be, which named a number and did nothing.
export function MoreControl({ n, expanded, onToggle }: { n: number; expanded: boolean; onToggle: () => void }) {
    if (n <= 0 && !expanded) {
        return null;
    }
    return (
        <button
            type="button"
            data-jarvis-brief-more={expanded ? "less" : "more"}
            onClick={onToggle}
            className={cn(LINK_BTN, "mt-0.5")}
        >
            {expanded ? "Show less" : `+${n} more`}
        </button>
    );
}

// the key the fresh and entrance sets are built with: a line's id minus its region prefix
export const keyOf = (line: BriefLine) => line.id.slice(line.id.indexOf(":") + 1);

// a filter that matched nothing in a region leaves a sentence, not a heading over an empty frame
export function NoMatch() {
    return (
        <span className="px-[11px] py-1 font-mono text-[10.5px] text-ink-faint">Nothing here matches the filter.</span>
    );
}

// What a region says while the snapshot leg that feeds it failed: its rows may be missing, so neither its
// absence sentence nor its count can be trusted.
export const couldNotRead = (what: string) => `Couldn't read ${what} in this snapshot.`;

export function LegMissing({ what }: { what: string }) {
    return (
        <span data-jarvis-brief-missing className="px-[11px] py-1 font-mono text-[10.5px] text-asking">
            {couldNotRead(what)}
        </span>
    );
}

// An initiative's name and its id are the two things you carry out of the Brief — into a prompt, a
// `wsh effort` call, a message to someone. The row is a button, so neither could be dragged out of it:
// a mousedown inside a button starts a click, not a text selection. The expanded detail's id line
// (inlinetrackerview) copies the bare id for the same reason.
// A left click expands the row, so the activity sheet is opened from here instead. The rest are the
// plan footer's actions, reachable without expanding the row first.
export type InitiativeMenuActs = {
    openActivity: (oref: string) => void;
    work?: () => void;
    rename: () => void;
    details: () => void;
    // absent when the row's card is not in the snapshot, so its status is unknown
    status?: { value: string; ops: EffortOps };
    // the Move to project submenu (moveToProjectItems)
    move?: ContextMenuItem[];
    // absent without a ticket to post to; Hub's tab head offers it
    postToJira?: () => void;
};

// the index row's context menu and Hub's tab head menu; oid "" (a row that is not an initiative) offers the copy alone
export function showInitiativeMenu(
    subject: { oid: string; title: string },
    ev: React.MouseEvent,
    acts: InitiativeMenuActs
): void {
    const oid = subject.oid;
    const items: ContextMenuItem[] = [];
    if (oid !== "") {
        if (acts.work != null) {
            items.push({ label: "Work on", icon: <Play size={15} />, click: acts.work });
        }
        items.push(
            {
                label: "Open activity",
                icon: <ArrowUpRight size={15} />,
                click: () => acts.openActivity("effort:" + oid),
            },
            { type: "separator" },
            { label: "Rename", icon: <Pencil size={15} />, click: acts.rename },
            { label: "Details", icon: <SlidersHorizontal size={15} />, click: acts.details }
        );
        if (acts.move != null) {
            items.push({ label: "Move to project", icon: <FolderInput size={15} />, submenu: acts.move });
        }
        if (acts.postToJira != null) {
            items.push({ label: "Post to Jira", icon: <Send size={15} />, click: acts.postToJira });
        }
        const st = acts.status;
        if (st != null && st.value === "archived") {
            items.push({ label: "Unarchive", icon: <ArchiveRestore size={15} />, click: st.ops.unarchive });
        } else if (st != null) {
            const pause = st.ops.pause;
            if (pause != null) {
                items.push({
                    label: pause.label,
                    icon: pause.label === "Resume" ? <Play size={15} /> : <Pause size={15} />,
                    click: pause.run,
                });
            }
            items.push({ label: "Archive", icon: <Archive size={15} />, click: st.ops.archive });
        }
        items.push({ type: "separator" });
    }
    items.push({
        label: "Copy name",
        icon: <Copy size={15} />,
        click: () => void navigator.clipboard.writeText(subject.title),
    });
    if (oid !== "") {
        items.push({
            label: "Copy handle",
            icon: <Copy size={15} />,
            click: () => void navigator.clipboard.writeText("wsh effort show " + oid),
        });
        // no confirm here: the delete waits out the undo toast before it reaches the server
        if (acts.status != null) {
            items.push(
                { type: "separator" },
                { label: "Delete", icon: <Trash2 size={15} />, danger: true, click: acts.status.ops.remove }
            );
        }
    }
    ContextMenuModel.getInstance().showContextMenu(items, ev);
}
