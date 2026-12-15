// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Whether nobody can see the main window: it is minimized, or the Windows session is locked. The page is never told
// by itself (document.hidden stays false in both), so the endless drawing loops read it here and stop: the avatar
// (petview.tsx), the pulse tick (pulsedriver.tsx), the working line's spinner (nowlineview.tsx) and, through the root
// attribute, the endless CSS animations (tailwindsetup.css). Timers are left alone: asks, toasts and statuses run on
// them and must not be late. cockpit-root.tsx starts the tracking; the attention popup is another page and has none.

import { globalStore } from "@/app/store/jotaiStore";
import { fireAndForget } from "@/util/util";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { atom, type PrimitiveAtom } from "jotai";

// src-tauri/src/sessionlock.rs emits it with whether the session is now locked
const SESSION_LOCK_EVENT = "session-lock";

export interface SightState {
    minimized: boolean;
    locked: boolean;
    /** the latest isMinimized() call; a reply to an earlier one is stale */
    call: number;
}

export type SightEvent =
    | { kind: "asked" }
    | { kind: "replied"; call: number; minimized: boolean }
    | { kind: "failed"; call: number }
    | { kind: "lock"; locked: boolean }
    // the user is at the window, so the session is not locked whether or not its unlock was heard
    | { kind: "input" };

export const IN_SIGHT: SightState = { minimized: false, locked: false, call: 0 };

export function nextSight(state: SightState, ev: SightEvent): SightState {
    switch (ev.kind) {
        case "asked":
            return { ...state, call: state.call + 1 };
        case "replied":
            return ev.call === state.call ? { ...state, minimized: ev.minimized } : state;
        case "failed":
            // drawing unseen costs some CPU; a frozen Arc on screen is broken
            return ev.call === state.call ? { ...state, minimized: false } : state;
        case "lock":
            return { ...state, locked: ev.locked };
        case "input":
            return state.locked ? { ...state, locked: false } : state;
    }
}

export function isOutOfSight(state: SightState): boolean {
    return state.minimized || state.locked;
}

const sightAtom = atom(IN_SIGHT) as PrimitiveAtom<SightState>;
export const outOfSightAtom = atom((get) => isOutOfSight(get(sightAtom)));

const dispatch = (ev: SightEvent) => globalStore.set(sightAtom, (prev) => nextSight(prev, ev));

async function readMinimized(): Promise<void> {
    dispatch({ kind: "asked" });
    const { call } = globalStore.get(sightAtom);
    try {
        dispatch({ kind: "replied", call, minimized: await getCurrentWindow().isMinimized() });
    } catch (e) {
        console.warn("reading whether the window is minimized failed, drawing as if it is visible", e);
        dispatch({ kind: "failed", call });
    }
}

// not pointerover or pointerenter: Chromium fires those when content moves under a resting pointer, with nobody there
const INPUT_EVENTS = ["keydown", "pointermove", "pointerdown"];

export function trackWindowSight(): () => void {
    const mark = () => document.documentElement.toggleAttribute("data-out-of-sight", globalStore.get(outOfSightAtom));
    const unsub = globalStore.sub(outOfSightAtom, mark);
    mark();

    const onInput = () => dispatch({ kind: "input" });
    // capture phase: a focused xterm stops key events from bubbling to the window
    INPUT_EVENTS.forEach((name) => window.addEventListener(name, onInput, true));
    // not captured: that would also hear an element the page itself focuses behind the lock screen
    window.addEventListener("focus", onInput);

    const resized = getCurrentWindow().onResized(() => fireAndForget(readMinimized));
    const locked = listen<boolean>(SESSION_LOCK_EVENT, (e) => dispatch({ kind: "lock", locked: e.payload }));
    // a page that loads while the window is minimized gets no resize event. Read only once later ones are heard, so a
    // restore is never missed
    fireAndForget(async () => {
        await resized;
        await readMinimized();
    });

    return () => {
        unsub();
        INPUT_EVENTS.forEach((name) => window.removeEventListener(name, onInput, true));
        window.removeEventListener("focus", onInput);
        fireAndForget(async () => (await resized)());
        fireAndForget(async () => (await locked)());
    };
}
