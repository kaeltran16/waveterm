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
import { bumpWhenVersion } from "@/app/store/keybindings/whenstate";
import { useAtomValue } from "jotai";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { shellTaskPeekAtom } from "./shelltasksstore";
import {
    cursorStop,
    lastInView,
    openOutcome,
    pageTop,
    stepFrom,
    type PageBox,
    type PageMove,
} from "./transcriptcursormodel";
import {
    transcriptCursorAtom,
    transcriptNavAtom,
    transcriptPagerAtom,
    type TranscriptNav,
    type TranscriptPager,
} from "./transcriptcursorstore";

export const STOP_ATTR = "data-transcript-stop";
export const CURSOR_ATTR = "data-transcript-cursor";
const STOP_SEL = `[${STOP_ATTR}]`;
const ACTION_SEL = "[data-stop-action]";

// the drawn cursor: a tick beside the stop's first line (.transcript-cursor in tailwindsetup.css), so it marks the
// row without covering the text a box over the whole entry did
export const CURSOR_CLASS = "transcript-cursor";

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

// A scroller as the paging keys move it. A native one is read off its element; one the DOM cannot scroll (a Monaco
// editor) registers its own on an element marked PAGES_ATTR
export interface PageScroller extends PageBox {
    to(top: number): void;
}

const PAGES_ATTR = "data-pages";
const registered = new WeakMap<Element, () => PageScroller>();
// CSS's "normal" line height, as a share of the font size
const NORMAL_LINE = 1.2;
const SCROLLS_Y = /^(auto|scroll)$/;

export function registerPages(el: HTMLElement, read: () => PageScroller): () => void {
    registered.set(el, read);
    el.setAttribute(PAGES_ATTR, "");
    return () => {
        registered.delete(el);
        el.removeAttribute(PAGES_ATTR);
    };
}

const px = (v: string | undefined): number => {
    const n = parseFloat(v ?? "");
    return Number.isFinite(n) ? n : 0;
};

// the view less its scroll-padding-top: a bar pinned over the top of the region (the Rendered view's prompt bar)
function elementScroller(el: HTMLElement): PageScroller {
    const s = getComputedStyle(el);
    return {
        top: el.scrollTop,
        view: el.clientHeight - px(s.scrollPaddingTop),
        max: el.scrollHeight - el.clientHeight,
        line: px(s.lineHeight) || px(s.fontSize) * NORMAL_LINE,
        to: (top) => {
            el.scrollTop = top;
        },
    };
}

// the outermost element under root with more to show than its height, in document order
function scrollerIn(root: Element): HTMLElement | null {
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
        if (el.scrollHeight > el.clientHeight && SCROLLS_Y.test(getComputedStyle(el).overflowY)) {
            return el;
        }
    }
    return null;
}

// pages what scrolls under root (the pane's shown tab): a registered scroller, else the outermost native one
export function pageWithin(root: Element, move: PageMove): boolean {
    const marked = root.querySelector(`[${PAGES_ATTR}]`);
    const read = marked != null ? registered.get(marked) : undefined;
    const el = read == null ? scrollerIn(root) : null;
    const sc = read != null ? read() : el != null ? elementScroller(el) : null;
    if (sc == null) {
        return false;
    }
    sc.to(pageTop(move, sc));
    return true;
}

// a stick-to-bottom region a page or to its top, released from following; false when it is there already, so a PgDn
// at the end does not release a region still following
function pageRegion(el: HTMLElement, move: PageMove, release: () => void): boolean {
    const sc = elementScroller(el);
    const to = pageTop(move, sc);
    if (Math.abs(to - sc.top) < 1) {
        return false;
    }
    release();
    sc.to(to);
    return true;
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
    // an output peek over the view holds j/k and Enter, so the cursor they move is not drawn
    const peekOpen = useAtomValue(shellTaskPeekAtom) != null;
    const [hasStops, setHasStops] = useState(false);
    const latest = useRef(o);
    latest.current = o;
    // a key stored before this view was on screen is brought into view once, released
    const restoreRef = useRef(true);
    const drawnAt = useRef<string | null>(null);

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
        const at = typing || peekOpen ? null : cursorStop(keys, cur, !atBottom);
        for (const s of el.querySelectorAll(`[${CURSOR_ATTR}]`)) {
            if (keyOf(s) !== at) {
                s.removeAttribute(CURSOR_ATTR);
            }
        }
        if (at != null) {
            stops[keys.indexOf(at)].setAttribute(CURSOR_ATTR, "");
        }
        // Enter's when() reads where the cursor is drawn
        if (at !== drawnAt.current) {
            drawnAt.current = at;
            bumpWhenVersion();
        }
    };
    const drawRef = useRef(draw);
    drawRef.current = draw;

    useLayoutEffect(() => {
        if (held) {
            restoreRef.current = true;
        }
    }, [held]);

    useLayoutEffect(() => drawRef.current(), [key, atBottom, typing, peekOpen, held]);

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
        const drawnCursor = () => scrollRef.current?.querySelector<HTMLElement>(`[${CURSOR_ATTR}]`) ?? null;
        const newest = () => {
            globalStore.set(keyAtom, null);
            latest.current.jumpToBottom();
        };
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
            newest,
            // End is Shift+G; a page or Home leaves no cursor drawn, so the next j/k steps from what is in view
            page(move) {
                const el = scrollRef.current;
                if (el == null) {
                    return;
                }
                if (move === "bottom") {
                    newest();
                } else if (pageRegion(el, move, latest.current.release)) {
                    globalStore.set(keyAtom, null);
                }
            },
            passes() {
                const at = drawnCursor();
                return openOutcome(at != null ? keyOf(at) : null, false) === "pass";
            },
            open() {
                const at = drawnCursor();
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

// the paging keys on a view with no cursor (a finished worker's transcript, a subagent's), keyed by whose transcript
// it shows (TranscriptPager)
export function useTranscriptPager(
    agentId: string,
    region: { scrollRef: RefObject<HTMLDivElement>; release: () => void; jumpToBottom: () => void }
): void {
    const latest = useRef(region);
    latest.current = region;
    useEffect(() => {
        const pager: TranscriptPager = {
            agentId,
            page(move) {
                const { scrollRef, release, jumpToBottom } = latest.current;
                if (move === "bottom") {
                    jumpToBottom();
                } else if (scrollRef.current != null) {
                    pageRegion(scrollRef.current, move, release);
                }
            },
        };
        globalStore.set(transcriptPagerAtom, pager);
        return () => globalStore.set(transcriptPagerAtom, (prev) => (prev === pager ? null : prev));
    }, [agentId]);
}
