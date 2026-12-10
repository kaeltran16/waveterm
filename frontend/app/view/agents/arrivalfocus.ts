// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Arrival on the Agent surface: whatever route changes what the center shows for the focused agent (a surface switch,
// another agent, a view flip, a center view opening or closing), the keyboard lands in one place for that view. Terminal
// with its xterm shown lands in the xterm, so the TUI takes typing at once; anything else lands on the surface wrapper,
// so the transcript and pane keys work at once. Route-dependent focus gave the same agent different keys.

import type { PaneKind } from "./agentpanes";

export type CenterInput = {
    // the agent has a live terminal block
    liveTerminal: boolean;
    ended: boolean;
    stage: boolean;
    rendered: boolean;
    // the canvas, brainstorm or judge taking over the center in Terminal
    pane: PaneKind | null;
    subagent: boolean;
};

// what the center shows, in the order the surface draws them: the subagent covers everything, then the center's own
// branches
export function centerView(c: CenterInput): string {
    if (c.subagent) {
        return "subagent";
    }
    if (c.ended) {
        return "ended";
    }
    if (c.stage) {
        return "stage";
    }
    if (c.pane != null) {
        return `pane:${c.pane}`;
    }
    if (!c.liveTerminal) {
        return "no-terminal";
    }
    return c.rendered ? "rendered" : "terminal";
}

// a change of this key is an arrival
export function arrivalKey(agentId: string, view: string): string {
    return `${agentId}\n${view}`;
}

export type ArrivalTarget = "xterm" | "surface";

export function arrivalTarget(view: string): ArrivalTarget {
    return view === "terminal" ? "xterm" : "surface";
}

// what holds focus when the arrival lands: "own-input" is the surface's own message box or xterm (a hidden one
// included), "field" any other visible field, "other" anything else (body, a button, the wrapper, a hidden field)
export type FocusHolder = "own-input" | "field" | "other";

export type ArrivalGate = { onAgentSurface: boolean; modalOpen: boolean; holder: FocusHolder };

// a field other than the box or xterm is kept even inside the surface: a center view's own autofocused field (the
// brainstorm's answer) mounts with the arrival it belongs to
export function arrivalMoves(g: ArrivalGate): boolean {
    return g.onAgentSurface && !g.modalOpen && g.holder !== "field";
}

type Focusable = { focus(opts?: FocusOptions): void };

// focuses the target once it is in the DOM: a terminal's xterm can mount after the arrival that names it. watch calls
// its callback on each DOM change until stopped. The returned cancel is what a later arrival calls, so focus never
// lands on the previous agent's xterm.
export function landArrival(
    find: () => Focusable | null,
    may: () => boolean,
    watch: (onChange: () => void) => () => void
): () => void {
    const tryLand = (): boolean => {
        const el = find();
        if (el == null) {
            return false;
        }
        if (may()) {
            el.focus({ preventScroll: true });
        }
        return true;
    };
    if (tryLand()) {
        return () => {};
    }
    let done = false;
    const stop = watch(() => {
        if (!done && tryLand()) {
            done = true;
            stop();
        }
    });
    return () => {
        done = true;
        stop();
    };
}
