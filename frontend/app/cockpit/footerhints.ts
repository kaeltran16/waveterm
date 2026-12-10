// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Curated footer hints. Presentation source of truth: each chip supplies a terse glyph + label and
// references the real binding id(s) it stands for. The footer only renders a chip when at least one
// referenced binding is active for the current KeyContext (footer-visible.ts), so a chip can never
// show a key that wouldn't fire. footer-visible.test.ts asserts every referenced id exists.

import type { SurfaceKey } from "@/app/store/keybindings/types";

export interface FooterHint {
    ids: string[]; // binding ids this chip represents (>=1); shown if any is active in ctx
    keys?: string; // chord in binding notation ("Ctrl:p"); glyph computed at render (platform-aware)
    glyph?: string; // literal glyph for composite/non-modifier hints ("↑↓", "[ ]", "esc")
    label: string; // terse action, e.g. "move", "palette"
    ctrlLit?: boolean; // renders lit while Ctrl is held (ctrlheld.ts): the key that turns a click into this action
}

// Appended to every surface; each filtered by its binding's live when(ctx).
export const GLOBAL_HINTS: FooterHint[] = [
    { ids: ["go:cockpit"], glyph: "g", label: "go" }, // bare g-leader; drops in the terminal
    { ids: ["leader:enter"], keys: "Ctrl:g", label: "go" }, // the same tree, reachable in the terminal
    { ids: ["surface:back-home"], glyph: "esc", label: "home" }, // deep surfaces only (via its when)
    { ids: ["list:peek"], glyph: "space · ctrl+click", label: "peek", ctrlLit: true },
    { ids: ["palette"], keys: "Ctrl:p", label: "palette" },
    { ids: ["new-agent"], keys: "Ctrl:n", label: "new" },
    { ids: ["help"], glyph: "?", label: "help" }, // Shift+?; drops in the terminal
];

// The workspace pane's keys, the same on each surface that draws the pane (the Agent surface, the Cockpit's zoom, Hub);
// each shows while a pane with tabs is on screen.
const PANE_HINTS: FooterHint[] = [
    { ids: ["pane:prev", "pane:next"], glyph: "[ ]", label: "tab" },
    { ids: ["pane:close"], glyph: "x", label: "close" },
    { ids: ["pane:toggle"], glyph: "d", label: "pane" },
    { ids: ["pane:to-left", "pane:to-pane"], glyph: "h l", label: "side" }, // only while the pane is open beside the left
];

// a tab's keys travel with the tab, so its chip shows on each host that draws it, with the keyboard on the pane
const CHANGES_HINT: FooterHint = { ids: ["agent:changes-next", "agent:changes-prev"], glyph: "⇧N/⇧P", label: "change" };

// The agent surface, the Diff surface and the pane's hosts have surface-specific bindings; the rest fall back to
// GLOBAL_HINTS only.
export const SURFACE_HINTS: Partial<Record<SurfaceKey, FooterHint[]>> = {
    agent: [
        // in Rendered with stops drawn ↑↓ walk the transcript and ← → step the tree; elsewhere all four step the tree.
        // "move" lists the transcript ids only so it is skipped (de-duped) once "entries" shows; skipped, its ids stay
        // unshown, so "agents" shows. Where "move" shows it claims ← →, which hides "agents"
        {
            ids: ["transcript:prev-up", "transcript:next-down", "transcript:prev", "transcript:next"],
            glyph: "↑↓",
            label: "entries",
        },
        {
            ids: [
                "agent:prev-k",
                "agent:next-j",
                "agent:prev",
                "agent:next",
                "transcript:prev-up",
                "transcript:next-down",
                "transcript:prev",
                "transcript:next",
            ],
            glyph: "↑↓",
            label: "move",
        },
        { ids: ["agent:prev", "agent:next"], glyph: "←→", label: "agents" },
        { ids: ["agent:insert"], glyph: "i", label: "type" }, // arrival leaves the box and the xterm unfocused
        { ids: ["agent:toggle-rail"], glyph: "d", label: "rail" },
        ...PANE_HINTS, // Rendered, with workspace tabs open
        CHANGES_HINT,
        { ids: ["agent:fullscreen"], glyph: "f", label: "full" },
        { ids: ["agent:fullscreen-chord"], keys: "F11", label: "full" }, // reachable in the terminal
        { ids: ["agent:canvas-open"], glyph: "c", label: "canvas" }, // terminal mode with a canvas
        { ids: ["agent:brainstorm-open"], glyph: "b", label: "brainstorm" }, // terminal mode with a brainstorm
        { ids: ["agent:judge-open"], glyph: "⇧J", label: "judge" }, // with a judge not shown
        { ids: ["agent:back", "agent:brainstorm-back"], glyph: "esc", label: "back" },
        { ids: ["cycle-agent-next", "cycle-agent-prev"], keys: "Ctrl:Tab", label: "cycle" },
        { ids: ["agent:return-nav"], keys: "Shift:Escape", label: "leave" }, // editable-only via its binding
        { ids: ["agent:view-chord"], keys: "Ctrl:Shift:b", label: "view" }, // reachable in the terminal
        // canvas mode hides every chip above but leave; this order serves both canvas mode and marking
        { ids: ["agent:mark-stop"], glyph: "m", label: "stop marking" },
        { ids: ["agent:canvas-close"], glyph: "c", label: "terminal" },
        { ids: ["agent:brainstorm-close"], glyph: "b", label: "terminal" },
        { ids: ["agent:judge-close"], glyph: "⇧J", label: "terminal" },
        { ids: ["agent:canvas-prev", "agent:canvas-next"], glyph: "[ ]", label: "board" },
        { ids: ["agent:mark-start"], glyph: "m", label: "mark" },
    ],
    cockpit: [...PANE_HINTS, CHANGES_HINT], // the zoom's pane
    jarvis: PANE_HINTS,
    // ↑↓, ⏎ and g g left the footer for room; they still work and are in ? help.
    files: [
        { ids: ["files:filter"], glyph: "/", label: "filter" },
        { ids: ["files:toggle-graph"], glyph: "⇧G", label: "graph" },
        { ids: ["files:change-refs"], glyph: "c", label: "change refs" }, // compare-only via its binding
        { ids: ["files:swap-refs"], glyph: "⇧S", label: "swap" }, // compare-only via its binding
        { ids: ["files:next-change", "files:prev-change"], glyph: "⇧N ⇧P", label: "next / prev change" },
        { ids: ["files:toggle-history"], glyph: "⇧H", label: "history" },
        { ids: ["files:compare"], glyph: "c", label: "compare" }, // history-only via its binding
        { ids: ["files:refresh"], glyph: "r", label: "refresh" },
        { ids: ["files:switch-side"], glyph: "⇥", label: "side" }, // compare-only via its binding
        { ids: ["files:clear-filters"], glyph: "esc", label: "clear filters" }, // filtered-only via its binding
        { ids: ["files:exit-compare"], glyph: "esc", label: "leave compare" }, // compare-only via its binding
    ],
};
