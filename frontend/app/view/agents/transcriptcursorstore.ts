// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The transcript cursor's state. The key is per agent and shared by every host (the Agent surface and the
// Cockpit zoom), so the cursor survives switching away and back. The on-screen Rendered view publishes a
// TranscriptNav while its transcript draws a stop, and the registry's transcript bindings run it, as
// listnav.ts does for lists: the keys stay in the registry, scroll and DOM stay in the view.

import { atom, type PrimitiveAtom } from "jotai";
import type { PageMove } from "./transcriptcursormodel";

// PgUp, PgDn, Home and End on a transcript. A view with no cursor (a finished worker's, a subagent's) publishes only
// this, keyed by whose transcript it shows: the agent's id, or the subagent's
export interface TranscriptPager {
    agentId: string;
    page(move: PageMove): void;
}

export interface TranscriptNav extends TranscriptPager {
    step(delta: 1 | -1): void;
    // shift+G: the newest stop, following again
    newest(): void;
    // enter: "pass" leaves it to the binding below (the ask card, or no cursor drawn); "none" means the cursor
    // entry has no action
    open(): "acted" | "pass" | "none";
    // whether open() would pass, asked without acting. Read from this view's own scroller: a zoom that is leaving
    // stays drawn while it fades, with a cursor of its own
    passes(): boolean;
}

// null = following
const cursorAtoms = new Map<string, PrimitiveAtom<string | null>>();

export function transcriptCursorAtom(agentId: string): PrimitiveAtom<string | null> {
    let a = cursorAtoms.get(agentId);
    if (a == null) {
        a = atom(null) as PrimitiveAtom<string | null>;
        cursorAtoms.set(agentId, a);
    }
    return a;
}

export const transcriptNavAtom = atom<TranscriptNav | null>(null) as PrimitiveAtom<TranscriptNav | null>;

export const transcriptPagerAtom = atom<TranscriptPager | null>(null) as PrimitiveAtom<TranscriptPager | null>;
