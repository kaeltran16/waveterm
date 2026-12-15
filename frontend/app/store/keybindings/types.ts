// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { SurfaceKey } from "@/app/view/agents/agents";

export type { SurfaceKey };

// Evaluated fresh on every keydown. `leader` is the active leader prefix (e.g. "g") or null.
export interface KeyContext {
    surface: SurfaceKey;
    editable: boolean; // focus is in an input/textarea/select/contenteditable (covers the terminal textarea)
    modalOpen: boolean; // command palette / new-agent / new-project / any modalsModel modal is open
    leader: string | null;
}

// Where a binding sits in the key's precedence, top first. For one key the dispatcher tries the active
// matches from the top layer down, so precedence lives in this order rather than in each binding repeating
// its neighbours' exclusions. A later layer (a pane's tab strip, say) is one inserted entry.
export const LAYERS = ["overlay", "pane", "view", "surface", "global"] as const;
export type Layer = (typeof LAYERS)[number];

// A run() result: the walk stops and the key is left unconsumed, so the page's own handler or a focused
// control acts, rather than passing the key to a lower layer as `false` does.
export const TO_PAGE = Symbol("TO_PAGE");

// keys syntax reuses keyutil descriptors:
//   single: "Ctrl:1" | "j" | "Enter" | "Shift:Tab"
//   leader sequence: "g a" (space-separated: <leader> <next>)
export interface Binding {
    id: string;
    keys: string;
    group: string; // cheat-sheet section, e.g. "Global" | "Navigation" | "Agent"
    label: string; // human text for cheat sheet + which-key bar
    layer: Layer; // required, so no binding lands in a layer by default
    when?: (ctx: KeyContext) => boolean; // default: always active
    // Excluded from the command palette's derived command list (the cheat sheet still shows it). Set on
    // postures — keys pressed while looking at the screen rather than actions searched by name — on
    // multi-press gestures a single row cannot express, and on chords that duplicate a better-labelled
    // binding. See palette-commands.ts.
    paletteHidden?: boolean;
    // Irreversible, and its run() does not already ask for confirmation. The keyboard runs it directly —
    // the user pressed the key — but a remote caller (wsh ui do, cockpit/uiclient.ts) must get the user's
    // confirmation first.
    destructive?: boolean;
    // Acts once per press: a held key's auto-repeat is claimed without running it. Set on toggles, which a
    // held key would flip back and forth.
    once?: boolean;
    // Return false to decline the key: the next active match down the layers gets it, and the page after the
    // last (e.g. first Ctrl+C to the PTY). Return TO_PAGE to hand it to the page directly. Any other return
    // (including void) consumes it.
    run: (ctx: KeyContext) => void | boolean | typeof TO_PAGE;
}

export type MatchResult =
    | { kind: "none" }
    | { kind: "enterLeader"; leader: string }
    | { kind: "reset" } // invalid continuation: clear leader, consume the key
    | { kind: "resetAndProcess"; result: MatchResult } // clear leader, then act on the re-matched result
    | { kind: "run"; candidates: Binding[] }; // the active matches in the order the dispatcher tries them
