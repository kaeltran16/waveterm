// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import * as keyutil from "@/util/keyutil";
import { LAYERS, type Binding, type KeyContext, type MatchResult } from "./types";

export function isSequenceKeys(keys: string): boolean {
    return keys.includes(" ");
}

function hasModifier(e: WaveKeyboardEvent): boolean {
    return !!(e.control || e.alt || e.meta || e.cmd || e.option);
}

// A modifier chord that opens a leader while a text field (or the terminal's hidden textarea) holds
// focus. The bare prefix cannot do this — it has to reach the agent — so the leader gets a second
// door. Checked against this map directly, NOT against the when-filtered sequence set, which is empty
// inside the TUI: deriving the door from that set would make it depend on what it exists to open.
export const LEADER_ALIASES: Record<string, string> = { "Ctrl:g": "g" };

const isActive = (b: Binding, ctx: KeyContext): boolean => (b.when ? b.when(ctx) : true);

// The active bindings, top layer first; the sort is stable, so registration order breaks a tie in one layer.
function activeByLayer(bindings: Binding[], ctx: KeyContext): Binding[] {
    return bindings.filter((b) => isActive(b, ctx)).sort((a, b) => LAYERS.indexOf(a.layer) - LAYERS.indexOf(b.layer));
}

// The active bindings a key reaches: those not shadowed by an active binding on the same key in a higher
// layer. The footer, palette and remote callers read this, so one key never shows two meanings.
export function availableBindings(bindings: Binding[], ctx: KeyContext): Binding[] {
    const active = bindings.filter((b) => isActive(b, ctx));
    const top = new Map<string, number>();
    for (const b of active) {
        top.set(b.keys, Math.min(top.get(b.keys) ?? LAYERS.length, LAYERS.indexOf(b.layer)));
    }
    return active.filter((b) => LAYERS.indexOf(b.layer) === top.get(b.keys));
}

// Pure. No DOM, no atoms. `ctx.leader` carries the active leader prefix (or null).
export function matchBinding(waveEvent: WaveKeyboardEvent, ctx: KeyContext, bindings: Binding[]): MatchResult {
    const active = activeByLayer(bindings, ctx);
    const sequences = active.filter((b) => isSequenceKeys(b.keys));
    const singles = active.filter((b) => !isSequenceKeys(b.keys));

    if (ctx.leader != null) {
        // A modifier chord during leader mode cancels the leader and is processed normally.
        if (hasModifier(waveEvent)) {
            return { kind: "resetAndProcess", result: matchBinding(waveEvent, { ...ctx, leader: null }, bindings) };
        }
        // Escape cancels, ahead of both match passes. It is itself a registered single (agent:back,
        // subagent:back), and with the leader-aware guard those are active here — so without this rule
        // Escape would navigate instead of cancelling, which is the opposite of what the which-key bar
        // implies. Cancelling is the only meaning Escape has while that bar is showing.
        if (keyutil.checkKeyPressed(waveEvent, "Escape")) {
            return { kind: "reset" };
        }
        const seqMatches = sequences.filter((b) => {
            const [lead, next] = b.keys.split(" ");
            return lead === ctx.leader && keyutil.checkKeyPressed(waveEvent, next);
        });
        // Fall back to the surface's own single-key vocabulary (d, j, k, [, ], ?) so the leader reuses
        // it instead of needing a mirrored `g <letter>` for each. Every matching sequence comes before
        // every matching single, whatever their layers, which is why `g f` is Files rather than fullscreen.
        const candidates = [...seqMatches, ...singles.filter((b) => keyutil.checkKeyPressed(waveEvent, b.keys))];
        return candidates.length > 0 ? { kind: "run", candidates } : { kind: "reset" };
    }

    // Leader entry by alias chord. Ahead of the singles pass on purpose: an alias chord MEANS "open
    // the leader", and the registry carries a documentation-only binding on that same chord so the
    // footer and cheat sheet can advertise it. Matched as a single, that binding would win the key and
    // its run() returns false — the dispatcher would then neither open the leader nor consume the
    // keystroke, and ^G would reach the PTY. Nothing else may claim a key in this map.
    for (const [chord, leader] of Object.entries(LEADER_ALIASES)) {
        if (keyutil.checkKeyPressed(waveEvent, chord)) {
            return { kind: "enterLeader", leader };
        }
    }
    // Exact single/chord matches take priority over entering a leader by bare prefix, even if they all decline.
    const candidates = singles.filter((b) => keyutil.checkKeyPressed(waveEvent, b.keys));
    if (candidates.length > 0) {
        return { kind: "run", candidates };
    }
    // Leader entry by bare prefix — only where a sequence binding is actually active.
    const prefixes = new Set(sequences.map((b) => b.keys.split(" ")[0]));
    for (const p of prefixes) {
        if (keyutil.checkKeyPressed(waveEvent, p)) {
            return { kind: "enterLeader", leader: p };
        }
    }
    return { kind: "none" };
}
