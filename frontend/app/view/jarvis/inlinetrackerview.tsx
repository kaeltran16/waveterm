// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The plan-editing pieces Hub's Plan view (hubplanview.tsx) and the initiative peek draw: the chunk tone icons, the
// row menus, "+ Add chunk", and the edits Plan writes through (TrackerEdits, built by briefmutations.ts).

import { revealOrigin } from "@/app/element/anchoredmenu";
import { PopoverReveal } from "@/app/element/popoverreveal";
import { cn } from "@/util/util";
import { autoUpdate, flip, FloatingPortal, offset, shift, useFloating } from "@floating-ui/react";
import { Check, Circle, CircleAlert, Minus, Pause, Play, Plus, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { ChunkTone } from "./effortmodel";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

const TONE_ICON: Record<ChunkTone, LucideIcon> = {
    done: Check,
    active: Play,
    blocked: CircleAlert,
    deferred: Pause,
    skipped: Minus,
    // pending reads as an empty circle
    pending: Circle,
};

// play and circle fill more of their box than the rest, so they draw smaller to read at the same weight
const TONE_SIZE: Partial<Record<ChunkTone, number>> = { active: 11, pending: 10 };

export function ToneIcon({ tone, size, className }: { tone: ChunkTone; size?: number; className?: string }) {
    const Icon = TONE_ICON[tone];
    return (
        <Icon
            size={size ?? TONE_SIZE[tone] ?? 12}
            strokeWidth={2.25}
            aria-hidden
            className={cn("flex-none", TONE_FG[tone], className)}
        />
    );
}

export const TONE_FG: Record<ChunkTone, string> = {
    done: "text-success",
    active: "text-accent",
    blocked: "text-warning-soft",
    deferred: "text-warning-soft",
    skipped: "text-ink-mid",
    pending: "text-ink-mid",
};

export const STATUSES = ["pending", "active", "blocked", "deferred", "skipped", "done"];

export type TrackerEdits = {
    oid: string; // bare effort oid, for the footer's copy button (an empty plan has no facts row)
    title: string;
    effortStatus: string; // active | paused | done | archived
    total: number;
    stages: string[]; // stageOptions(chunks), for "Move to stage"
    onSetStatus: (label: string, status: string) => void;
    onRenameChunk: (label: string, next: string) => void;
    onMoveChunk: (label: string, dir: "up" | "down") => void;
    canMove: (label: string, dir: "up" | "down") => boolean;
    onMoveToStage: (label: string, stage: string) => void;
    onDeleteChunk: (label: string) => void;
    onRenameStage: (at: number, next: string) => void;
    onDeleteStage: (at: number) => void;
    onAddChunk: (label: string, stage: string, runAt: number | null) => void;
    onRename: (title: string) => void;
    onDetails: () => void;
    onActivity: (e: React.MouseEvent) => void;
    onConnectJira?: () => void; // the Post progress dialog offers it when Jira is not set up
    onTogglePause?: () => void; // absent where the initiative offers neither Pause nor Resume
    onArchive: () => void;
    onUnarchive: () => void;
    onDelete: () => void;
};

// the menus drop from their trigger's right edge, and open upward when the window has no room below; portaled, so the
// pane's footer cannot cover them
export function Menu({
    open,
    anchor,
    className,
    children,
}: {
    open: boolean;
    anchor: HTMLElement | null;
    className: string;
    children: React.ReactNode;
}) {
    const { refs, floatingStyles, placement } = useFloating({
        open,
        placement: "bottom-end",
        strategy: "fixed",
        elements: { reference: anchor },
        middleware: [offset(2), flip({ padding: 8 }), shift({ padding: 8 })],
        whileElementsMounted: autoUpdate,
    });
    return (
        <FloatingPortal>
            {/* the positioner stays mounted for the exit animation; above a modal's z-[70], as AnchoredMenuPanel */}
            <div ref={refs.setFloating} style={floatingStyles} className="z-[80]">
                <PopoverReveal open={open} origin={revealOrigin(placement)} className={className}>
                    <div
                        data-jarvis-tracker-menu
                        onClick={(e) => e.stopPropagation()}
                        className="rounded-[8px] border border-edge-strong bg-surface-raised p-[5px] shadow-popover-md"
                    >
                        {children}
                    </div>
                </PopoverReveal>
            </div>
        </FloatingPortal>
    );
}

export function MenuHead({ children }: { children: React.ReactNode }) {
    return (
        <div className="px-[7px] pb-[5px] pt-1 font-mono text-[10.5px] font-bold uppercase tracking-[.1em] text-ink-mid">
            {children}
        </div>
    );
}

export const MenuRule = () => <div className="mx-0.5 my-[5px] h-px bg-border" />;

export function MenuItem({
    children,
    onClick,
    glyph,
    hint,
    active,
    danger,
    disabled,
}: {
    children: React.ReactNode;
    onClick: () => void;
    glyph?: React.ReactNode;
    hint?: string;
    active?: boolean;
    danger?: boolean;
    disabled?: boolean;
}) {
    return (
        <button
            type="button"
            disabled={disabled}
            onClick={onClick}
            className={cn(
                "flex w-full items-center gap-2 rounded-[5px] px-[7px] py-[5px] text-left text-[12px]",
                danger ? "text-error hover:bg-error/10" : "text-secondary hover:bg-surface-hover",
                active && "bg-surface-hover",
                disabled ? "cursor-default opacity-40" : "cursor-pointer",
                FOCUS
            )}
        >
            <span className="flex w-3 flex-none justify-center text-ink-mid">{glyph}</span>
            <span className="min-w-0 flex-1 truncate">{children}</span>
            {hint != null ? <span className="font-mono text-[10.5px] text-muted">{hint}</span> : null}
        </button>
    );
}

// "+ Add chunk" at the end of a stage run: a button that becomes its own input
export function AddChunkRow({
    stage,
    onAdd,
    onCancel,
    initialDraft = null,
}: {
    stage: string;
    onAdd: (label: string) => void;
    onCancel?: () => void;
    initialDraft?: string | null;
}) {
    const [draft, setDraft] = useState<string | null>(initialDraft);
    if (draft == null) {
        return (
            <button
                type="button"
                data-jarvis-add-chunk
                onClick={() => setDraft("")}
                className={cn(
                    "flex cursor-pointer items-center gap-2 px-[7px] py-1 text-[11.5px] font-medium text-ink-mid hover:text-accent-soft",
                    FOCUS
                )}
            >
                <Plus size={12} aria-hidden className="w-3 flex-none text-ink-mid" />
                Add chunk
            </button>
        );
    }
    const leave = () => {
        setDraft(null);
        onCancel?.();
    };
    const commit = () => {
        const label = draft.trim();
        if (label === "") {
            leave();
            return;
        }
        setDraft(null);
        onAdd(label);
    };
    return (
        <div className="flex items-center gap-2 py-[3px] pl-[7px] pr-1.5">
            <Plus size={12} aria-hidden className="w-3 flex-none text-muted" />
            <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                    if (e.key === "Enter" && draft.trim() !== "") {
                        commit();
                    } else if (e.key === "Escape") {
                        e.stopPropagation();
                        leave();
                    }
                }}
                placeholder={
                    stage ? `add to ${stage} · enter to add, esc to stop` : "chunk label · enter to add, esc to stop"
                }
                aria-label="New chunk label"
                className="min-w-0 flex-1 rounded-[5px] border border-edge-mid bg-background px-[7px] py-[3px] text-[12px] text-primary outline-none focus:border-accent/60"
            />
            <span className="font-mono text-[10.5px] text-muted">enter · esc</span>
        </div>
    );
}
