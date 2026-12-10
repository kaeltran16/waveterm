// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Rendered transcript's cursor, on the DOM. A stop is a drawn row marked data-transcript-stop, and the control a
// click on it uses is marked data-stop-action, so walking reads what is on screen (folds, the render cap, late rows)
// and Enter does what a click does by construction. The key is per agent (transcriptcursorstore); null is following,
// which is the region's stick-to-bottom: a step off the newest releases it, and the region re-sticking by itself
// (scrolled back to the end, the Latest pill, a send) follows again.

import { globalStore } from "@/app/store/jotaiStore";
import { isEditableTarget } from "@/app/store/keybindings/dispatcher";
import { useAtomValue } from "jotai";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { cursorStop, lastInView, openOutcome, stepFrom } from "./transcriptcursormodel";
import { transcriptCursorAtom, transcriptNavAtom, type TranscriptNav } from "./transcriptcursorstore";

export const STOP_ATTR = "data-transcript-stop";
export const CURSOR_ATTR = "data-transcript-cursor";
const STOP_SEL = `[${STOP_ATTR}]`;
const ACTION_SEL = "[data-stop-action]";

// the drawn cursor, in existing tokens. An outline, since a card's own fill would hide a tint alone; inset, since a
// fold's pane and a step box clip anything drawn outside a row
export const CURSOR_CLASS =
    "[&_[data-transcript-cursor]]:rounded-[8px] [&_[data-transcript-cursor]]:bg-accentbg [&_[data-transcript-cursor]]:outline [&_[data-transcript-cursor]]:outline-1 [&_[data-transcript-cursor]]:-outline-offset-1 [&_[data-transcript-cursor]]:outline-accent-800";

function stopsIn(scroller: HTMLElement): HTMLElement[] {
    return Array.from(scroller.querySelectorAll<HTMLElement>(STOP_SEL));
}

const keyOf = (stop: Element): string => stop.getAttribute(STOP_ATTR) ?? "";

// the stop's own control: the first marked one that is not inside a nested stop (an image group's rows)
function ownAction(stop: HTMLElement): HTMLElement | null {
    if (stop.matches(ACTION_SEL)) {
        return stop;
    }
    const all = stop.querySelectorAll<HTMLElement>(ACTION_SEL);
    for (const a of all) {
        if (a.closest(STOP_SEL) === stop) {
            return a;
        }
    }
    return null;
}

function anchorIn(scroller: HTMLElement, stops: HTMLElement[]): string | null {
    const box = scroller.getBoundingClientRect();
    const boxes = stops.map((s) => {
        const r = s.getBoundingClientRect();
        return { key: keyOf(s), top: r.top, bottom: r.bottom };
    });
    return lastInView(boxes, box.top, box.bottom);
}

// a field or the box holds the keyboard, so j/k and Enter type there and no cursor is drawn
function useTyping(): boolean {
    const [typing, setTyping] = useState(() => isEditableTarget(document.activeElement));
    useEffect(() => {
        const onIn = (e: FocusEvent) => setTyping(isEditableTarget(e.target as Element));
        const onOut = (e: FocusEvent) => setTyping(isEditableTarget(e.relatedTarget as Element | null));
        document.addEventListener("focusin", onIn);
        document.addEventListener("focusout", onOut);
        return () => {
            document.removeEventListener("focusin", onIn);
            document.removeEventListener("focusout", onOut);
        };
    }, []);
    return typing;
}

export interface TranscriptCursorOpts {
    agentId: string;
    // the Agent surface off-screen: it draws but never publishes or writes the shared key
    held: boolean;
    scrollRef: RefObject<HTMLDivElement>;
    atBottom: boolean;
    jumpToBottom: () => void;
    release: () => void;
    reveal: (row: Element) => void;
}

export function useTranscriptCursor(o: TranscriptCursorOpts): { onClickCapture: (e: React.MouseEvent) => void } {
    const { agentId, held, scrollRef, atBottom } = o;
    const keyAtom = transcriptCursorAtom(agentId);
    const key = useAtomValue(keyAtom);
    const typing = useTyping();
    const [hasStops, setHasStops] = useState(false);
    const latest = useRef(o);
    latest.current = o;
    // a key stored before this view was on screen is brought into view once, released
    const restoreRef = useRef(true);

    const draw = () => {
        const el = scrollRef.current;
        if (el == null) {
            return;
        }
        const stops = stopsIn(el);
        const keys = stops.map(keyOf);
        setHasStops(keys.length > 0);
        const cur = globalStore.get(keyAtom);
        const { held, atBottom } = latest.current;
        if (!held && keys.length > 0) {
            if (cur != null && !keys.includes(cur)) {
                // the row went (a fold closed, the cap moved): following again; the write redraws
                globalStore.set(keyAtom, null);
                return;
            }
            if (restoreRef.current) {
                restoreRef.current = false;
                if (cur != null) {
                    latest.current.reveal(stops[keys.indexOf(cur)]);
                }
            }
        }
        const at = typing ? null : cursorStop(keys, cur, !atBottom);
        for (const s of el.querySelectorAll(`[${CURSOR_ATTR}]`)) {
            if (keyOf(s) !== at) {
                s.removeAttribute(CURSOR_ATTR);
            }
        }
        if (at != null) {
            stops[keys.indexOf(at)].setAttribute(CURSOR_ATTR, "");
        }
    };
    const drawRef = useRef(draw);
    drawRef.current = draw;

    useLayoutEffect(() => {
        if (held) {
            restoreRef.current = true;
        }
    }, [held]);

    useLayoutEffect(() => drawRef.current(), [key, atBottom, typing, held]);

    // rows come and go without a render of this view (the memoized timeline, a fold, a late row)
    useEffect(() => {
        const el = scrollRef.current;
        if (el == null) {
            return;
        }
        const mo = new MutationObserver(() => drawRef.current());
        mo.observe(el, { childList: true, subtree: true });
        return () => mo.disconnect();
    }, []);

    // the region re-stuck by itself: following again
    const wasBottom = useRef(atBottom);
    useEffect(() => {
        if (atBottom && !wasBottom.current && !held) {
            globalStore.set(keyAtom, null);
        }
        wasBottom.current = atBottom;
    }, [atBottom]);

    // a key held means released; landing on the newest while stuck stays following
    const moveTo = (stops: HTMLElement[], next: string | null, scroll: boolean) => {
        globalStore.set(keyAtom, next);
        if (next == null) {
            return;
        }
        const row = stops.find((s) => keyOf(s) === next);
        if (scroll && row != null) {
            latest.current.reveal(row);
        } else {
            latest.current.release();
        }
    };

    const nav = useMemo((): TranscriptNav | null => {
        if (held || !hasStops) {
            return null;
        }
        return {
            agentId,
            step(delta) {
                const el = scrollRef.current;
                if (el == null) {
                    return;
                }
                const stops = stopsIn(el);
                const released = !latest.current.atBottom;
                const anchor = released ? anchorIn(el, stops) : null;
                moveTo(stops, stepFrom(stops.map(keyOf), globalStore.get(keyAtom), anchor, delta, released), true);
            },
            newest() {
                globalStore.set(keyAtom, null);
                latest.current.jumpToBottom();
            },
            open() {
                const at = scrollRef.current?.querySelector<HTMLElement>(`[${CURSOR_ATTR}]`) ?? null;
                const action = at != null ? ownAction(at) : null;
                const outcome = openOutcome(at != null ? keyOf(at) : null, action != null);
                if (outcome === "acted") {
                    action.click();
                }
                return outcome;
            },
        };
    }, [agentId, held, hasStops]);

    useEffect(() => {
        if (nav == null) {
            return;
        }
        globalStore.set(transcriptNavAtom, nav);
        return () => globalStore.set(transcriptNavAtom, (prev) => (prev === nav ? null : prev));
    }, [nav]);

    // a click inside a stop moves the cursor there
    const onClickCapture = (e: React.MouseEvent) => {
        const el = scrollRef.current;
        const stop = (e.target as Element).closest?.(STOP_SEL);
        if (held || el == null || stop == null || !el.contains(stop)) {
            return;
        }
        const stops = stopsIn(el);
        const keys = stops.map(keyOf);
        const k = keyOf(stop);
        const followingNewest = latest.current.atBottom && k === keys[keys.length - 1];
        moveTo(stops, followingNewest ? null : k, false);
    };

    return { onClickCapture };
}
