// frontend/app/view/code/codeagentpicker.tsx
// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// The agent list both Code senders offer (Send to agent, Send review), so the two never drift apart.
// With no live agent for the project, the clipboard is the honest fallback rather than a disabled
// button with no explanation; a worktree browsed outside the registry never has one.

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { useIsPresent } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { focusCodeEditor } from "./codeviewer";

const ROW_SELECTOR = "[data-code-agent-row], [data-code-agent-picker-empty]";

// the opener ref of the list that has the focus to give back, null with no list open
let focusHolder: RefObject<HTMLElement | null> | null = null;

// a list that opens over another takes over the other's opener, so the focus never goes back to a closed row
function holdFocus(openerRef: RefObject<HTMLElement | null>) {
    openerRef.current = focusHolder != null ? focusHolder.current : (document.activeElement as HTMLElement | null);
    focusHolder = openerRef;
}

// false when a list opened since has taken the opener over
function releaseFocus(openerRef: RefObject<HTMLElement | null>): boolean {
    if (focusHolder !== openerRef) {
        return false;
    }
    focusHolder = null;
    return true;
}

// For a list that leaves the focus where it is (the review's comments): it only keeps the opener, for an agent
// list that opens over it. Returns the call that opens it, made before the state changes: in an effect it would
// come after the agent list it replaces had already moved the focus.
export function useListOpener(open: boolean): () => void {
    const openerRef = useRef<HTMLElement | null>(null);
    // after every layout effect, so an agent list replacing this one has taken over by now, wherever it is drawn
    useEffect(() => {
        if (!open) {
            releaseFocus(openerRef);
        }
    }, [open]);
    useLayoutEffect(() => () => void releaseFocus(openerRef), []);
    return () => holdFocus(openerRef);
}

// The list takes the focus as it opens and gives it back as it closes. Presence rather than mounting: the
// rows outlive the close by the popover's exit, and a key in that time is meant for what is underneath.
function useListFocus() {
    const present = useIsPresent();
    const listRef = useRef<HTMLDivElement>(null);
    const openerRef = useRef<HTMLElement | null>(null);
    useLayoutEffect(() => {
        if (present) {
            holdFocus(openerRef);
            listRef.current?.querySelector<HTMLElement>(ROW_SELECTOR)?.focus();
            return;
        }
        if (!releaseFocus(openerRef)) {
            return;
        }
        const opener = openerRef.current;
        if (opener === document.body) {
            (document.activeElement as HTMLElement | null)?.blur();
        } else if (opener?.isConnected) {
            opener.focus();
        } else {
            focusCodeEditor();
        }
    }, [present]);
    // leaving Code takes an open list away without closing it
    useLayoutEffect(() => () => void releaseFocus(openerRef), []);
    return { present, listRef };
}

// window-wide, since the focus the repeats would land on has moved by the time they arrive
function dropEnterUntilReleased() {
    const drop = (e: globalThis.KeyboardEvent) => {
        if (e.key === "Enter" && e.repeat) {
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    };
    const release = (e: globalThis.KeyboardEvent) => {
        if (e.key === "Enter") {
            window.removeEventListener("keydown", drop, true);
            window.removeEventListener("keyup", release, true);
        }
    };
    window.addEventListener("keydown", drop, true);
    window.addEventListener("keyup", release, true);
}

// For the lists' buttons and rows. An Enter there opens a list, closes one or picks from it, and each can move the
// focus while the key is still down: held, it would toggle the list again or put lines in the file.
export function dropHeldEnter(e: KeyboardEvent) {
    if (e.key !== "Enter") {
        return;
    }
    if (e.repeat) {
        e.preventDefault();
        return;
    }
    dropEnterUntilReleased();
}

// rows are buttons, so Enter picks one by itself
function onListKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    dropHeldEnter(e);
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") {
        return;
    }
    e.preventDefault();
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(ROW_SELECTOR)];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    rows[(at + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length].focus();
}

export function AgentPicker({
    targets,
    onPick,
    emptyLabel,
    onEmpty,
}: {
    targets: readonly AgentVM[];
    onPick: (target: AgentVM) => void;
    emptyLabel: string;
    onEmpty: () => void;
}) {
    const { present, listRef } = useListFocus();
    const [cursor, setCursor] = useState<string | null>(null);
    // one tab stop, on the row last focused, so Shift+Tab leaves the list from any row
    const stop = targets.some((t) => t.id === cursor) ? cursor : targets[0]?.id;
    return (
        // inert while it closes: a second list closing with this one must not hand the focus back to its rows
        <div ref={listRef} inert={!present} onKeyDown={onListKeyDown}>
            {targets.length === 0 ? (
                <>
                    <p className="px-1 pb-1 text-[11px] text-muted">No agent is running in this project.</p>
                    <button
                        type="button"
                        data-code-agent-picker-empty
                        onClick={onEmpty}
                        className="w-full cursor-pointer rounded-[6px] border border-border px-2 py-1 text-[11.5px] text-secondary hover:text-primary focus:bg-accent/10 focus:text-primary focus:outline-none"
                    >
                        {emptyLabel}
                    </button>
                </>
            ) : (
                targets.map((t) => (
                    <button
                        key={t.id}
                        type="button"
                        data-code-agent-row={t.id}
                        tabIndex={t.id === stop ? 0 : -1}
                        onFocus={() => setCursor(t.id)}
                        onClick={() => onPick(t)}
                        className="flex w-full cursor-pointer items-center justify-between rounded-[6px] px-2 py-1 text-left text-[11.5px] text-secondary hover:bg-accent/10 hover:text-primary focus:bg-accent/10 focus:text-primary focus:outline-none"
                    >
                        <span className="min-w-0 truncate">{t.name}</span>
                        <span className="flex-none pl-2 font-mono text-[10.5px] text-muted">{t.state}</span>
                    </button>
                ))
            )}
        </div>
    );
}
