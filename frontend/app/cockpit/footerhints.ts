// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Curated footer hints. Presentation source of truth: each chip supplies a terse glyph + label and
// references the real binding id(s) it stands for. The footer only renders a chip when at least one
// referenced binding is active for the current KeyContext (footer-visible.ts), so a chip can never
// show a key that wouldn't fire. footer-visible.test.ts asserts every referenced id exists.

import type { SurfaceKey } from "@/app/store/keybindings/types";
import { OPTION_KEYS } from "@/app/view/agents/brainstormmodel";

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
    { ids: ["surface:back-home"], glyph: "esc", label: "back" }, // deep surfaces only (via its when)
    { ids: ["list:peek"], glyph: "space · ctrl+click", label: "peek", ctrlLit: true },
    { ids: ["palette"], keys: "Ctrl:p", label: "palette" },
    { ids: ["new-agent"], keys: "Ctrl:n", label: "new" },
    { ids: ["help"], glyph: "?", label: "help" }, // Shift+?; drops in the terminal
];

const digits = (prefix: string): string[] => OPTION_KEYS.map((k) => `${prefix}-${k}`);

// every Escape that steps back one level. They share a key, so layers leave only one of them able to fire
const ESC_BACK: FooterHint = {
    ids: [
        "agent:back",
        "agent:brainstorm-back",
        "agent:graph-lanes",
        "subagent:back",
        "pane:note-back",
        "pane:return",
        "codepeek:leave-tab",
        "cockpit:zoom-back",
        "usage:back",
        "boards:clear",
    ],
    glyph: "esc",
    label: "back",
};

// an open peek's Escape
const ESC_CLOSE: FooterHint = { ids: ["shelltask:back", "codepeek:close"], glyph: "esc", label: "close" };

const PAGE_HINT: FooterHint = {
    ids: ["transcript:page-up", "transcript:page-down", "pane:page-up", "pane:page-down"],
    glyph: "PgUp PgDn",
    label: "scroll",
};

// the docked permission prompt's and question's keys, under the Rendered transcript on either host
const ASK_HINTS: FooterHint[] = [
    { ids: digits("agent:permission-choice"), glyph: "1…9", label: "pick" },
    { ids: ["agent:ask-submit"], glyph: "⏎", label: "send" },
    { ids: ["agent:ask-back"], glyph: "⌫", label: "previous" },
];

// the brainstorm's and the kickoff's own keys, on the pane side or in Terminal's brainstorm center
const BRAINSTORM_HINTS: FooterHint[] = [
    { ids: [...digits("agent:brainstorm-option"), ...digits("agent:kickoff-option")], glyph: "1…9", label: "pick" },
    { ids: ["agent:brainstorm-window"], glyph: "o", label: "mockups" },
    { ids: ["agent:brainstorm-review-next", "agent:brainstorm-review-prev"], glyph: "j k", label: "decision" },
    { ids: ["agent:brainstorm-review-open"], glyph: "⏎", label: "open" },
    { ids: ["agent:brainstorm-review-keep"], glyph: "y", label: "keep" },
    { ids: ["agent:brainstorm-review-restore"], glyph: "u", label: "put back" },
];

// The workspace pane's keys, the same on each surface that draws the pane (the Agent surface, the Cockpit's zoom, Hub);
// each shows while a pane with tabs is on screen.
const PANE_HINTS: FooterHint[] = [
    { ids: ["pane:prev", "pane:next"], glyph: "[ ]", label: "tab" },
    { ids: ["pane:close"], glyph: "x", label: "close" },
    { ids: ["pane:toggle"], glyph: "d", label: "pane" },
    { ids: ["pane:to-left", "pane:to-pane", "pane:to-left-arrow", "pane:to-pane-arrow"], glyph: "h l", label: "side" }, // only while the pane is open beside the left
    { ids: ["pane:edit-note"], glyph: "e", label: "edit" },
];

// a tab's keys travel with the tab, so its chip shows on each host that draws it, with the keyboard on the pane
const CHANGES_HINT: FooterHint = { ids: ["agent:changes-next", "agent:changes-prev"], glyph: "⇧N/⇧P", label: "change" };
const MOCKUP_OPEN_HINT: FooterHint = { ids: ["agent:canvas-list-open"], glyph: "⏎", label: "open" };

// the plain master-detail lists' cursor (listnav.ts)
const LIST_HINTS: FooterHint[] = [
    { ids: ["list:next-j", "list:prev-k", "list:next", "list:prev"], glyph: "↑↓", label: "move" },
    { ids: ["list:activate"], glyph: "⏎", label: "open" },
];

// A surface with no entry falls back to GLOBAL_HINTS only.
export const SURFACE_HINTS: Partial<Record<SurfaceKey, FooterHint[]>> = {
    agent: [
        // in Rendered with stops drawn ↑↓ walk the transcript; elsewhere they step the tree. "move" lists the transcript
        // ids only so it is skipped (de-duped) once "entries" shows
        {
            ids: ["transcript:prev-up", "transcript:next-down", "transcript:prev", "transcript:next"],
            glyph: "↑↓",
            label: "entries",
        },
        {
            ids: [
                "agent:prev-k",
                "agent:next-j",
                "transcript:prev-up",
                "transcript:next-down",
                "transcript:prev",
                "transcript:next",
            ],
            glyph: "↑↓",
            label: "move",
        },
        { ids: ["agent:insert"], glyph: "i", label: "type" }, // arrival leaves the box and the xterm unfocused
        ...ASK_HINTS,
        ...BRAINSTORM_HINTS,
        { ids: ["agent:toggle-rail"], glyph: "d", label: "rail" },
        ...PANE_HINTS, // Rendered, with workspace tabs open
        CHANGES_HINT,
        MOCKUP_OPEN_HINT,
        { ids: ["agent:fullscreen"], glyph: "f", label: "full" },
        // where f does not fire (the terminal, a field); naming agent:fullscreen skips it once "f full" shows
        { ids: ["agent:fullscreen-chord", "agent:fullscreen"], keys: "F11", label: "full" },
        { ids: ["agent:canvas-open"], glyph: "c", label: "canvas" }, // terminal mode with a canvas
        { ids: ["agent:brainstorm-open"], glyph: "b", label: "brainstorm" }, // terminal mode with a brainstorm
        { ids: ["agent:judge-open"], glyph: "⇧J", label: "judge" }, // with a judge not shown
        ESC_CLOSE,
        ESC_BACK,
        { ids: ["cycle-agent-next", "cycle-agent-prev"], keys: "Ctrl:Tab", label: "cycle" },
        { ids: ["agent:return-nav"], keys: "Shift:Escape", label: "leave" }, // editable-only via its binding
        { ids: ["agent:view-chord"], keys: "Ctrl:Shift:b", label: "view" }, // reachable in the terminal
        // canvas mode hides every chip above but leave; this order serves both canvas mode and marking
        { ids: ["agent:mark-stop"], glyph: "m", label: "stop marking" },
        // "close", not "terminal": in Rendered the same key closes the pane's tab
        { ids: ["agent:canvas-close"], glyph: "c", label: "close" },
        { ids: ["agent:brainstorm-close"], glyph: "b", label: "close" },
        { ids: ["agent:judge-close"], glyph: "⇧J", label: "close" },
        { ids: ["agent:canvas-prev", "agent:canvas-next"], glyph: "[ ]", label: "board" },
        { ids: ["agent:mark-start"], glyph: "m", label: "mark" },
        PAGE_HINT,
    ],
    cockpit: [
        // the board
        {
            ids: ["cockpit:move-left", "cockpit:move-up", "cockpit:move-down", "cockpit:move-right"],
            glyph: "←↑↓→",
            label: "move",
        },
        { ids: ["cockpit:zoom"], glyph: "space", label: "zoom" },
        { ids: ["cockpit:open"], glyph: "⏎", label: "open" },
        { ids: ["cockpit:dismiss"], glyph: "d", label: "dismiss" },
        // the zoomed session
        {
            ids: ["transcript:prev-up", "transcript:next-down", "transcript:prev", "transcript:next"],
            glyph: "↑↓",
            label: "entries",
        },
        { ids: ["cockpit:zoom-insert"], glyph: "i", label: "type" },
        ...ASK_HINTS,
        ...BRAINSTORM_HINTS,
        ESC_CLOSE,
        ESC_BACK,
        { ids: ["cockpit:zoom-space"], glyph: "space", label: "all sessions" },
        { ids: ["cockpit:zoom-open"], keys: "Shift:Enter", label: "open" },
        ...PANE_HINTS,
        CHANGES_HINT,
        MOCKUP_OPEN_HINT,
        PAGE_HINT,
    ],
    jarvis: [
        ...LIST_HINTS,
        { ids: ["jarvis:work-on"], glyph: "w", label: "work on" },
        { ids: ["jarvis:new-run"], glyph: "r", label: "new run" },
        { ids: ["jarvis:filter"], glyph: "/", label: "filter" },
        ...PANE_HINTS,
        ESC_BACK,
        PAGE_HINT,
    ],
    sessions: [...LIST_HINTS, { ids: ["sessions:search"], glyph: "/", label: "search" }],
    usage: [...LIST_HINTS, ESC_BACK],
    code: [
        {
            ids: ["code:tree-next", "code:tree-prev", "code:tree-next-arrow", "code:tree-prev-arrow"],
            glyph: "↑↓",
            label: "move",
        },
        { ids: ["code:tree-activate"], glyph: "⏎", label: "open" },
        { ids: ["code:refresh"], glyph: "r", label: "refresh" },
        { ids: ["code:diff"], glyph: "d", label: "diff" },
        { ids: ["code:blame"], glyph: "b", label: "blame" },
        { ids: ["code:search"], keys: "Ctrl:Shift:f", label: "search" },
    ],
    // the Memory tab's: its bindings are registered only while it shows
    setup: [
        {
            ids: ["memory:next", "memory:prev", "memory:next-arrow", "memory:prev-arrow"],
            glyph: "↑↓",
            label: "move",
        },
        { ids: ["memory:apply"], glyph: "a", label: "apply" },
        { ids: ["memory:keep"], glyph: "x", label: "keep" },
        { ids: ["memory:undo"], glyph: "u", label: "undo" },
    ],
    settings: [{ ids: ["settings:search"], glyph: "/", label: "search" }],
    boards: [ESC_BACK],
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
