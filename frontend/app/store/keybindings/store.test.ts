// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { registerModal } from "@/app/modals/modalstack";
import { globalStore } from "@/app/store/jotaiStore";
import {
    attachBrainstorm,
    brainstormAtom,
    detachBrainstorm,
    openBrainstormDesign,
    setBrainstormMode,
    updateBrainstorm,
} from "@/app/view/agents/brainstormstore";
import {
    attachCanvas,
    canvasStateAtom,
    detachCanvas,
    setCanvasMode,
    setMarking,
    updateCanvas,
} from "@/app/view/agents/canvasstore";
import { cockpitZoomAtom } from "@/app/view/agents/cockpitsessionstore";
import { conductorsAtom } from "@/app/view/agents/conductorstore";
import { diffScopeAtom } from "@/app/view/agents/diffscopeatom";
import { historyFiltersAtom } from "@/app/view/agents/githistorystore";
import { NO_FILTERS } from "@/app/view/agents/historyquery";
import { judgeModeAtom, judgeRecordsAtom } from "@/app/view/agents/judgestore";
import { memoryProjectsAtom } from "@/app/view/agents/memorystore";
import { pickerFlipAtom, viewModeAtom } from "@/app/view/agents/renderedmode";
import { renamingRowAtom } from "@/app/view/agents/rowrenameatom";
import { focusSubagentAtom } from "@/app/view/agents/subagentsstore";
import { transcriptNavAtom } from "@/app/view/agents/transcriptcursorstore";
import { EMPTY_WORKSPACE, HUB_PANE } from "@/app/view/agents/workspacemodel";
import {
    closeWorkspaceTab,
    openWorkspaceTab,
    setKeyboardSide,
    stepWorkspace,
    workspaceAtom,
} from "@/app/view/agents/workspacestore";
import { codePeekFocusedAtom } from "@/app/view/code/codepeekstore";
import { codeTreeFocusedAtom } from "@/app/view/code/codestore";
import { autonomyPanelOpenAtom } from "@/app/view/jarvis/autonomyladder";
import { graphPeekOpenAtom, openHubTab } from "@/app/view/jarvis/jarvisstore";
import { petPeekOpenAtom } from "@/app/view/jarvis/petstore";
import { atom, type PrimitiveAtom } from "jotai";
import { describe, expect, it, vi } from "vitest";
import {
    buildAgentBindings,
    buildCockpitBindings,
    buildCodeBindings,
    buildFilesBindings,
    buildGlobalBindings,
    buildJarvisBindings,
    buildListNavBindings,
    buildMemoryBindings,
} from "./bindings";
import { listNavAtom } from "./listnav";
import { bindingsAtom, registerBindings, unregisterBindings } from "./store";
import type { Binding, KeyContext, Layer, SurfaceKey } from "./types";
import { PREDICATE_ATOMS } from "./whenstate";

// the tests never render the cockpit surface, and its component tree is most of this file's import time
vi.mock("@/app/view/agents/cockpitsurface", () => ({ CockpitSurface: () => null }));

// the canvas guards read the focused agent id from the model
function stubModel(focusId?: string): any {
    return {
        focusIdAtom: atom<string | undefined>(focusId) as PrimitiveAtom<string | undefined>,
        agentsAtom: atom([]),
        terminalsAtom: atom([]),
    };
}

// a1 focused with a ready two-board canvas, in terminal mode; callers move it into canvas/marking
function withCanvas(): any {
    attachCanvas("a1", { topic: "t", dir: "/p/.superpowers/design/t", projectDir: "/p" }, 0);
    updateCanvas("a1", (s) => ({
        ...s,
        status: "ready",
        boards: [
            { name: "Main.dc.html", x: 0, y: 0, w: 1440, h: 900 },
            { name: "States.dc.html", x: 0, y: 0, w: 1440, h: 900 },
        ],
    }));
    return stubModel("a1");
}

function b(id: string, keys = "j", layer: Layer = "surface"): Binding {
    return { id, keys, group: "g", label: id, layer, run: () => {} };
}

// A representative sample of contexts the dispatcher can be in.
const SURFACES: SurfaceKey[] = [
    "cockpit",
    "agent",
    "jarvis",
    "sessions",
    "files",
    "usage",
    "code",
    "settings",
    "setup",
    "boards",
];
function contexts(): KeyContext[] {
    const out: KeyContext[] = [];
    for (const surface of SURFACES) {
        for (const editable of [false, true]) {
            for (const modalOpen of [false, true]) {
                // leader: "g" is a real posture now — the alias chord (matcher.ts LEADER_ALIASES) opens
                // the tree from a focused text field, and the leader-aware `navigate` guard activates
                // bindings that are dormant at rest. Without this axis the invariant would pass
                // vacuously for every key the leader newly exposes.
                for (const leader of [null, "g"]) {
                    out.push({ surface, editable, modalOpen, leader });
                }
            }
        }
    }
    return out;
}

// two claims on one key conflict only within a layer: across layers the higher one wins (matcher.ts)
function assertNoConflicts(bindings: Binding[]) {
    for (const ctx of contexts()) {
        const active = bindings.filter((b) => (b.when ? b.when(ctx) : true));
        const seen = new Map<string, string>();
        for (const b of active) {
            const slot = `${b.layer} ${b.keys}`;
            const prev = seen.get(slot);
            if (prev != null) {
                throw new Error(
                    `key conflict "${b.keys}" in layer ${b.layer} between "${prev}" and "${b.id}" in surface=${ctx.surface} editable=${ctx.editable} modalOpen=${ctx.modalOpen} leader=${ctx.leader}`
                );
            }
            seen.set(slot, b.id);
        }
    }
}

describe("keybindings store", () => {
    it("registers and unregisters bindings by identity", () => {
        const arr = [b("a"), b("b")];
        registerBindings(arr);
        expect(globalStore.get(bindingsAtom)).toEqual(expect.arrayContaining(arr));
        unregisterBindings(arr);
        for (const binding of arr) {
            expect(globalStore.get(bindingsAtom)).not.toContain(binding);
        }
    });

    it("keeps other registrations intact when one unregisters", () => {
        const g1 = [b("g1")];
        const g2 = [b("g2")];
        registerBindings(g1);
        registerBindings(g2);
        unregisterBindings(g1);
        const now = globalStore.get(bindingsAtom);
        expect(now).toContain(g2[0]);
        expect(now).not.toContain(g1[0]);
        unregisterBindings(g2);
    });
});

describe("keybinding conflict invariant", () => {
    it("fails on two active claims to one key in one layer", () => {
        expect(() => assertNoConflicts([b("a", "j", "view"), b("b", "j", "view")])).toThrow(
            /key conflict "j" in layer view/
        );
    });

    it("passes on claims to one key in different layers", () => {
        expect(() => assertNoConflicts([b("a", "j", "view"), b("b", "j", "surface")])).not.toThrow();
    });

    it("has no two active-in-same-context bindings sharing keys", () => {
        // A stub model is enough: bindings only read atoms at run(), not at build().
        const model = { ...stubModel(), surfaceAtom: {}, paletteOpenAtom: {}, newAgentOpenAtom: {} };
        expect(() => assertNoConflicts(buildGlobalBindings(model))).not.toThrow();
    });

    it("global + agent-surface bindings do not conflict", () => {
        const model = stubModel();
        expect(() => assertNoConflicts([...buildGlobalBindings(model), ...buildAgentBindings(model)])).not.toThrow();
    });

    // Escape and Enter each carry another meaning on the agent surface; the peek's two are live only while focus is
    // inside the card, in the overlay layer over the others
    it("global + list-nav + agent bindings do not conflict while focus is inside the code peek", () => {
        const model = withCanvas();
        const all = [...buildGlobalBindings(model), ...buildListNavBindings(model), ...buildAgentBindings(model)];
        globalStore.set(codePeekFocusedAtom, true);
        try {
            expect(() => assertNoConflicts(all)).not.toThrow();
            globalStore.set(focusSubagentAtom, { parentId: "p", agentId: "s" } as any);
            expect(() => assertNoConflicts(all)).not.toThrow();
        } finally {
            globalStore.set(focusSubagentAtom, null);
            globalStore.set(codePeekFocusedAtom, false);
            detachCanvas("a1");
        }
    });

    // c, m, [ and ] each carry two meanings on the agent surface, split by the canvas's state
    it("global + list-nav + agent bindings do not conflict in any canvas state", () => {
        const model = withCanvas();
        const all = [...buildGlobalBindings(model), ...buildListNavBindings(model), ...buildAgentBindings(model)];
        try {
            expect(() => assertNoConflicts(all)).not.toThrow();
            setCanvasMode("a1", "canvas", 1);
            expect(() => assertNoConflicts(all)).not.toThrow();
            setMarking("a1", true);
            expect(() => assertNoConflicts(all)).not.toThrow();
        } finally {
            detachCanvas("a1");
        }
    });

    // in Terminal an agent with a brainstorm never shows its canvas, so b takes over and c stands down (the stub roster
    // is empty, so a1 never renders)
    it("the two b bindings never both match, and every surface's bindings stay conflict-free with a brainstorm", () => {
        const model = withCanvas();
        attachBrainstorm("a1", { topic: "bs", cwd: "/p" }, 0);
        globalStore.set(listNavAtom, null);
        const all = [
            ...buildGlobalBindings(model),
            ...buildListNavBindings(model),
            ...buildJarvisBindings(),
            ...buildCockpitBindings(),
            ...buildAgentBindings(model),
            ...buildFilesBindings(),
            ...buildCodeBindings(stubModel()),
        ];
        const open = all.find((x) => x.id === "agent:brainstorm-open")!;
        const close = all.find((x) => x.id === "agent:brainstorm-close")!;
        const live = (id: string, ctx: KeyContext) => all.find((x) => x.id === id)!.when!(ctx);
        const agentCtx: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
        try {
            expect(open.keys).toBe("b");
            expect(close.keys).toBe("b");
            for (const mode of ["terminal", "brainstorm"] as const) {
                setBrainstormMode("a1", mode, 1);
                for (const ctx of contexts()) {
                    expect(open.when!(ctx) && close.when!(ctx)).toBe(false);
                }
                expect(() => assertNoConflicts(all)).not.toThrow();
                expect(live("agent:canvas-open", agentCtx)).toBe(false);
            }
            setBrainstormMode("a1", "terminal", 2);
            expect(open.when!(agentCtx)).toBe(true);
            expect(live("agent:toggle-rail", agentCtx)).toBe(true);
            setBrainstormMode("a1", "brainstorm", 3);
            expect(close.when!(agentCtx)).toBe(true);
            // brainstorm mode stands down what canvas mode does: the rail, fullscreen and Escape
            expect(live("agent:toggle-rail", agentCtx)).toBe(false);
            expect(live("agent:fullscreen", agentCtx)).toBe(false);
            expect(live("agent:back", agentCtx)).toBe(false);
            // the canvas's own c stays down even when the canvas was left in canvas mode
            setCanvasMode("a1", "canvas", 4);
            expect(live("agent:canvas-close", agentCtx)).toBe(false);
            expect(() => assertNoConflicts(all)).not.toThrow();
            detachBrainstorm("a1");
            expect(open.when!(agentCtx) || close.when!(agentCtx)).toBe(false);
        } finally {
            detachBrainstorm("a1");
            detachCanvas("a1");
        }
    });

    // in Rendered a brainstorm agent's canvas is a tab beside its Brainstorm tab, so b and c switch between the two
    it("in Rendered, with a brainstorm and a canvas, each key's open and close never both match on either tab", () => {
        const model = { ...withCanvas(), agentsAtom: atom([{ id: "a1", agent: "claude", blockId: "b1" }]) };
        globalStore.set(viewModeAtom("a1"), "rendered");
        attachBrainstorm("a1", { topic: "bs", cwd: "/p" }, 0);
        globalStore.set(listNavAtom, null);
        const all = [
            ...buildGlobalBindings(model),
            ...buildListNavBindings(model),
            ...buildJarvisBindings(),
            ...buildCockpitBindings(),
            ...buildAgentBindings(model),
            ...buildFilesBindings(),
            ...buildCodeBindings(stubModel()),
        ];
        const find = (id: string) => all.find((x) => x.id === id)!;
        const agentCtx: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
        try {
            for (const [tab, opens] of [
                ["brainstorm", "agent:canvas-open"],
                ["canvas", "agent:brainstorm-open"],
            ] as const) {
                openWorkspaceTab("a1", { kind: tab });
                for (const kind of ["brainstorm", "canvas"]) {
                    const open = find(`agent:${kind}-open`);
                    const close = find(`agent:${kind}-close`);
                    for (const ctx of contexts()) {
                        expect(open.when!(ctx) && close.when!(ctx), `${kind} on the ${tab} tab`).toBe(false);
                    }
                }
                expect(find(opens).when!(agentCtx), tab).toBe(true);
                expect(find(`agent:${tab}-close`).when!(agentCtx), tab).toBe(true);
                expect(() => assertNoConflicts(all)).not.toThrow();
            }
        } finally {
            closeWorkspaceTab("a1", "brainstorm");
            closeWorkspaceTab("a1", "canvas");
            detachBrainstorm("a1");
            detachCanvas("a1");
        }
    });

    // a question's options take digits while the pane draws them, so b back to the terminal stays live beside them
    it("the option digits pick while the question shows them, and b still leaves", () => {
        const model = withCanvas();
        attachBrainstorm("a1", { topic: "bs", cwd: "/p" }, 0);
        globalStore.set(listNavAtom, null);
        const all = [...buildGlobalBindings(model), ...buildListNavBindings(model), ...buildAgentBindings(model)];
        const live = (id: string) => all.find((x) => x.id === id)!.when!(agentCtx);
        const agentCtx: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
        const ask = (labels: string[]) =>
            updateBrainstorm("a1", (s) => ({
                ...s,
                file: {
                    v: 1,
                    title: "T",
                    spec: "",
                    question: { n: 1, text: "Q", part: "p", options: labels.map((label) => ({ label, detail: "" })) },
                    working: null,
                    parts: [],
                    history: [],
                    done: false,
                    check: null,
                    run: null,
                },
            }));
        try {
            setBrainstormMode("a1", "brainstorm", 1);
            ask(["A", "B", "C"]);
            expect([1, 2, 3, 4].map((k) => live(`agent:brainstorm-option-${k}`))).toEqual([true, true, true, false]);
            expect(live("agent:brainstorm-close")).toBe(true);
            expect(() => assertNoConflicts(all)).not.toThrow();
            // a typed answer keeps its digits: the dispatcher leaves an editable target alone
            expect(all.find((x) => x.id === "agent:brainstorm-option-1")!.when!({ ...agentCtx, editable: true })).toBe(
                false
            );
            ask(["A"]);
            expect(live("agent:brainstorm-option-1")).toBe(true);
            expect(live("agent:brainstorm-close")).toBe(true);
            expect(() => assertNoConflicts(all)).not.toThrow();
            openBrainstormDesign("a1", true);
            ask(["A", "B"]);
            expect(live("agent:brainstorm-option-1")).toBe(false);
            expect(live("agent:brainstorm-close")).toBe(true);
            setBrainstormMode("a1", "terminal", 2);
            openBrainstormDesign("a1", false);
            expect(live("agent:brainstorm-option-1")).toBe(false);
            expect(live("agent:brainstorm-open")).toBe(true);
        } finally {
            detachBrainstorm("a1");
            detachCanvas("a1");
        }
    });

    // the pane keys share their layer with every tab's keys, on each of the pane's three hosts, from either side
    it("the pane layer holds one claim per key with a pane shown on every host, on either side", () => {
        const model = { ...withCanvas(), agentsAtom: atom([{ id: "a1", agent: "claude", blockId: "b1" }]) };
        globalStore.set(viewModeAtom("a1"), "rendered");
        globalStore.set(listNavAtom, null);
        globalStore.set(cockpitZoomAtom, "z1");
        const all = [
            ...buildGlobalBindings(model),
            ...buildListNavBindings(model),
            ...buildJarvisBindings(),
            ...buildCockpitBindings(),
            ...buildAgentBindings(model),
        ];
        try {
            openWorkspaceTab("a1", { kind: "canvas" });
            openWorkspaceTab("z1", { kind: "docs", selected: null });
            openHubTab({ kind: "run", runId: "r1", view: "graph", graph: { mode: "focus", focus: "t", trail: [] } });
            for (const side of [null, "a1", "z1", HUB_PANE]) {
                setKeyboardSide(side);
                expect(() => assertNoConflicts(all), String(side)).not.toThrow();
            }
        } finally {
            setKeyboardSide(null);
            globalStore.set(cockpitZoomAtom, null);
            closeWorkspaceTab("a1", "canvas");
            closeWorkspaceTab("z1", "docs");
            stepWorkspace(HUB_PANE, () => EMPTY_WORKSPACE);
            detachCanvas("a1");
        }
    });

    it("global + list-nav (controller active on a plain surface) has no key conflicts", () => {
        const model = stubModel();
        globalStore.set(listNavAtom, { surface: "jarvis", navigableIds: [], cursorId: undefined, setCursor() {} });
        expect(() => assertNoConflicts([...buildGlobalBindings(model), ...buildListNavBindings(model)])).not.toThrow();
        globalStore.set(listNavAtom, null);
    });

    it("global + list-nav + agent bindings do not conflict (no controller)", () => {
        const model = stubModel();
        globalStore.set(listNavAtom, null);
        expect(() =>
            assertNoConflicts([
                ...buildGlobalBindings(model),
                ...buildListNavBindings(model),
                ...buildAgentBindings(model),
            ])
        ).not.toThrow();
    });

    // j, k and the arrows also move a list-nav cursor, which the Setup surface never sets
    it("global + list-nav + memory-tab bindings do not conflict", () => {
        const model = { ...stubModel(), surfaceAtom: {}, paletteOpenAtom: {}, newAgentOpenAtom: {} };
        globalStore.set(listNavAtom, null);
        expect(() =>
            assertNoConflicts([...buildGlobalBindings(model), ...buildListNavBindings(model), ...buildMemoryBindings()])
        ).not.toThrow();
    });

    it("Escape stays unambiguous on the Diff surface with filters active", () => {
        const model = stubModel();
        globalStore.set(listNavAtom, null);
        globalStore.set(diffScopeAtom, null);
        globalStore.set(historyFiltersAtom, { author: "dana", path: "", text: "" });
        expect(() => assertNoConflicts([...buildGlobalBindings(model), ...buildFilesBindings()])).not.toThrow();
        globalStore.set(historyFiltersAtom, NO_FILTERS);
    });

    // The Code surface holds Ctrl+S save, which deliberately survives `editable`, so it is the
    // surface most likely to collide with a global chord. It went uncovered when the surface
    // landed; this is the guard — and it is what would catch Code re-claiming Ctrl+P for files
    // now that the global palette binding owns that key on every surface.
    it("global + code-surface bindings do not conflict, editable or not", () => {
        const model = stubModel();
        globalStore.set(listNavAtom, null);
        expect(() =>
            assertNoConflicts([...buildGlobalBindings(model), ...buildCodeBindings(stubModel())])
        ).not.toThrow();
    });

    // The tree keys are bare letters and arrows, live only while the tree pane holds focus. With
    // focus false they are inert and prove nothing, so assert with focus TRUE — and with a list-nav
    // controller published for another surface, which is the state the shared j/k bindings need to
    // be inert in.
    it("global + list-nav + code tree keys (tree focused) do not conflict", () => {
        const model = stubModel();
        globalStore.set(listNavAtom, { surface: "jarvis", navigableIds: [], cursorId: undefined, setCursor() {} });
        globalStore.set(codeTreeFocusedAtom, true);
        try {
            expect(() =>
                assertNoConflicts([
                    ...buildGlobalBindings(model),
                    ...buildListNavBindings(model),
                    ...buildCodeBindings(stubModel()),
                ])
            ).not.toThrow();
        } finally {
            globalStore.set(codeTreeFocusedAtom, false);
            globalStore.set(listNavAtom, null);
        }
    });

    it("global + cockpit-grid documentation bindings do not conflict", () => {
        const model = stubModel();
        globalStore.set(listNavAtom, null);
        expect(() => assertNoConflicts([...buildGlobalBindings(model), ...buildCockpitBindings()])).not.toThrow();
    });

    it("global + list-nav + jarvis-surface bindings do not conflict (the Subjects cursor published)", () => {
        const model = stubModel();
        globalStore.set(listNavAtom, { surface: "jarvis", navigableIds: [], cursorId: undefined, setCursor() {} });
        globalStore.set(graphPeekOpenAtom, false);
        expect(() =>
            assertNoConflicts([...buildGlobalBindings(model), ...buildListNavBindings(model), ...buildJarvisBindings()])
        ).not.toThrow();
        globalStore.set(listNavAtom, null);
    });

    it("leaves Escape to an open modal rather than going home under it", () => {
        const model = stubModel();
        const jarvisCtx = { surface: "jarvis" as const, editable: false, modalOpen: false, leader: null };
        const backHome = buildGlobalBindings(model).find((b) => b.id === "surface:back-home")!;
        expect(backHome.when!(jarvisCtx)).toBe(true);
        const unregister = registerModal("profile");
        expect(backHome.when!(jarvisCtx)).toBe(false);
        unregister();
        expect(backHome.when!(jarvisCtx)).toBe(true);
    });

    it("global + agent + jarvis + files bindings do not conflict in leader posture either", () => {
        const model = stubModel();
        expect(() =>
            assertNoConflicts([
                ...buildGlobalBindings(model),
                ...buildAgentBindings(model),
                ...buildJarvisBindings(),
                ...buildFilesBindings(),
            ])
        ).not.toThrow();
    });

    // the transcript's j/k/arrows/Enter/Shift+G sit in the view layer over the tree's and the ask dock's, and in the
    // zoom beside cockpit:zoom-open, which moved off Enter for them
    it("the transcript keys do not conflict, on a Rendered agent or in the Cockpit zoom", () => {
        const model = {
            ...stubModel("a1"),
            agentsAtom: atom([{ id: "a1", state: "asking", agent: "claude", blockId: "b1" }]),
        };
        globalStore.set(viewModeAtom("a1"), "rendered");
        globalStore.set(transcriptNavAtom, {
            agentId: "a1",
            step() {},
            newest() {},
            page() {},
            open: () => "acted" as const,
            passes: () => false,
        });
        globalStore.set(cockpitZoomAtom, "a1");
        try {
            expect(() =>
                assertNoConflicts([
                    ...buildGlobalBindings(model),
                    ...buildListNavBindings(model),
                    ...buildAgentBindings(model),
                    ...buildCockpitBindings(),
                ])
            ).not.toThrow();
        } finally {
            globalStore.set(transcriptNavAtom, null);
            globalStore.set(cockpitZoomAtom, null);
        }
    });

    it("registers agent:return-nav on Shift:Escape, active only in a field", () => {
        const model = stubModel();
        const b = buildAgentBindings(model).find((x) => x.id === "agent:return-nav");
        expect(b?.keys).toBe("Shift:Escape");
        // fires only while the box or the TUI owns focus (editable) on the agent surface
        expect(b?.when?.({ surface: "agent", editable: true, modalOpen: false, leader: null })).toBe(true);
        expect(b?.when?.({ surface: "agent", editable: false, modalOpen: false, leader: null })).toBe(false);
    });
});

// Guards the hand-maintained list in whenstate.ts, which is what lets the hints footer stay reactive
// to state a when(ctx) predicate reads outside of ctx (see docs/open-issues.md, "Hints-footer
// staleness"). A predicate reading an atom this list doesn't have reproduces that staleness bug for
// whatever the predicate gates; a stale entry that no predicate reads any more makes the footer
// re-render on unrelated state for no reason. Both directions are checked mechanically here instead of
// trusted to whoever last edited bindings.ts.
describe("PREDICATE_ATOMS completeness (whenstate.ts)", () => {
    it("matches exactly the atoms a when() predicate can read — no more, no less", () => {
        // a focused canvas, so the canvas guards read its atom rather than stopping at an empty focus id
        const model = withCanvas();
        const all: Binding[] = [
            ...buildGlobalBindings(model),
            ...buildListNavBindings(model),
            ...buildJarvisBindings(),
            ...buildCockpitBindings(),
            ...buildAgentBindings(model),
            ...buildFilesBindings(),
            ...buildCodeBindings(stubModel()),
            ...buildMemoryBindings(),
        ];

        // Neutral so no `&&` chain (e.g. surface:back-home's, subagent:back's) short-circuits before
        // reaching a later globalStore.get — a short-circuited read would falsely report a registered
        // atom as unused.
        globalStore.set(diffScopeAtom, null);
        globalStore.set(graphPeekOpenAtom, false);
        globalStore.set(autonomyPanelOpenAtom, false);
        globalStore.set(petPeekOpenAtom, false);
        globalStore.set(renamingRowAtom, null);
        // a zoom and Hub's pane with a tab, so the pane keys read the shown pane's workspace and the keyboard side
        globalStore.set(cockpitZoomAtom, "z1");
        openHubTab({ kind: "run", runId: "r1", view: "tasks" });
        // a waiting memory row, so the Memory keys read what its buttons are drawn from
        globalStore.set(memoryProjectsAtom, [
            { project: "p", lasterror: "failed", sharedwith: [], changes: [] } as unknown as MemHygieneProject,
        ]);

        const seen = new Set<unknown>();
        const realGet = globalStore.get;
        (globalStore as { get: typeof globalStore.get }).get = ((a: unknown) => {
            seen.add(a);
            return (realGet as (a: unknown) => unknown)(a);
        }) as typeof globalStore.get;
        try {
            for (const ctx of contexts()) {
                for (const binding of all) {
                    binding.when?.(ctx);
                }
            }
        } finally {
            (globalStore as { get: typeof globalStore.get }).get = realGet;
            globalStore.set(diffScopeAtom, null);
            globalStore.set(renamingRowAtom, null);
            globalStore.set(cockpitZoomAtom, null);
            stepWorkspace(HUB_PANE, () => EMPTY_WORKSPACE);
            detachCanvas("a1");
        }

        // the focus id, the roster, the terminal roster, and the focused agent's canvas, brainstorm, workspace, view,
        // picker flip, judge records and judge mode atoms are watched by watchFocusedCanvas, not listed, as are the
        // zoomed session's and Hub's workspaces; a1 is not in the stub roster, so its block id is ""
        const registered = new Set<unknown>([
            ...PREDICATE_ATOMS,
            model.focusIdAtom,
            model.agentsAtom,
            model.terminalsAtom,
            canvasStateAtom("a1"),
            brainstormAtom("a1"),
            workspaceAtom("a1"),
            viewModeAtom("a1"),
            pickerFlipAtom("a1"),
            judgeRecordsAtom("a1"),
            judgeModeAtom("a1"),
            workspaceAtom("z1"),
            workspaceAtom(HUB_PANE),
            // the pane bumps when this changes (workspacepane.tsx): subscribing here would load the initiative list
            conductorsAtom,
        ]);
        const missing = [...seen].filter((a) => !registered.has(a));
        const unused = PREDICATE_ATOMS.filter((a) => !seen.has(a));
        expect(missing).toEqual([]); // a when() predicate reads an atom whenstate.ts doesn't watch
        expect(unused).toEqual([]); // whenstate.ts watches an atom no when() predicate reads
    });
});
