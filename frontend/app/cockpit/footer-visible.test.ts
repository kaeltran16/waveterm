// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import {
    buildAgentBindings,
    buildCockpitBindings,
    buildFilesBindings,
    buildGlobalBindings,
    buildListNavBindings,
} from "@/app/store/keybindings/bindings";
import { listNavAtom } from "@/app/store/keybindings/listnav";
import type { Binding, KeyContext, SurfaceKey } from "@/app/store/keybindings/types";
import { attachCanvas, detachCanvas, setCanvasMode, setMarking, updateCanvas } from "@/app/view/agents/canvasstore";
import { cockpitZoomAtom } from "@/app/view/agents/cockpitsessionstore";
import { diffScopeAtom } from "@/app/view/agents/diffscopeatom";
import { historyFiltersAtom } from "@/app/view/agents/githistorystore";
import { NO_FILTERS } from "@/app/view/agents/historyquery";
import { judgeRecordsAtom, setJudgeMode } from "@/app/view/agents/judgestore";
import { viewModeAtom } from "@/app/view/agents/renderedmode";
import { transcriptNavAtom } from "@/app/view/agents/transcriptcursorstore";
import { EMPTY_WORKSPACE, HUB_PANE } from "@/app/view/agents/workspacemodel";
import {
    closeWorkspaceTab,
    openWorkspaceTab,
    pushWorkspaceTab,
    setKeyboardSide,
    setWorkspaceCollapsed,
    stepWorkspace,
} from "@/app/view/agents/workspacestore";
import type { OpenTarget } from "@/app/view/jarvis/address";
import { openHubTab } from "@/app/view/jarvis/jarvisstore";
import { atom, type PrimitiveAtom } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { visibleHints } from "./footer-visible";
import { GLOBAL_HINTS, SURFACE_HINTS, type FooterHint } from "./footerhints";

// the tests never render the cockpit surface, and its component tree is most of this file's import time
vi.mock("@/app/view/agents/cockpitsurface", () => ({ CockpitSurface: () => null }));

const nav = (c: KeyContext) => !c.editable && !c.modalOpen && c.surface === "agent";
const bindings: Binding[] = [
    { id: "agent:move", keys: "j", group: "Agent", label: "", layer: "surface", when: nav, run: () => {} },
    { id: "palette", keys: "Ctrl:p", group: "Global", label: "", layer: "global", run: () => {} },
    { id: "agent:leave", keys: "Shift:Escape", group: "Agent", label: "", layer: "surface", when: (c) => c.surface === "agent" && c.editable, run: () => {} },
];
const surfaceHints: FooterHint[] = [
    { ids: ["agent:move"], glyph: "↑↓", label: "move" },
    { ids: ["agent:leave"], glyph: "⇧Esc", label: "leave" },
    { ids: ["nonexistent"], glyph: "x", label: "ghost" },
];
const globalHints: FooterHint[] = [{ ids: ["palette"], glyph: "⌃P", label: "palette" }];

const rest: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
const term: KeyContext = { surface: "agent", editable: true, modalOpen: false, leader: null };

// Every binding id a footer hint references must exist in the built registry, or the footer would
// silently lie about what a key does. Rename/remove a binding id -> this fails the build.
describe("footer hints reference real bindings", () => {
    it("has no dangling binding id", () => {
        const model = {} as any; // build() reads no atoms
        const ids = new Set(
            [
                ...buildGlobalBindings(model),
                ...buildAgentBindings(model),
                ...buildFilesBindings(),
                ...buildListNavBindings(model),
                ...buildCockpitBindings(),
            ].map((b) => b.id)
        );
        const referenced = [...GLOBAL_HINTS, ...Object.values(SURFACE_HINTS).flat()].flatMap((h) => h.ids);
        const missing = referenced.filter((id) => !ids.has(id));
        expect(missing).toEqual([]);
    });
});

describe("visibleHints", () => {
    it("at rest shows nav + always-on hints, hides editable-only and dangling ones", () => {
        expect(visibleHints(rest, bindings, surfaceHints, globalHints).map((c) => c.label)).toEqual(["move", "palette"]);
    });

    it("in the terminal drops nav hints and shows editable-surviving ones", () => {
        expect(visibleHints(term, bindings, surfaceHints, globalHints).map((c) => c.label)).toEqual(["leave", "palette"]);
    });

    it("never shows a hint whose binding id does not exist", () => {
        const labels = visibleHints(rest, bindings, surfaceHints, globalHints).map((c) => c.label);
        expect(labels).not.toContain("ghost");
    });

    it("de-dupes a hint referenced by both surface and global tables", () => {
        const s: FooterHint[] = [{ ids: ["palette"], glyph: "⌃P", label: "palette" }];
        const g: FooterHint[] = [{ ids: ["palette"], glyph: "⌃P", label: "palette" }];
        expect(visibleHints(rest, bindings, s, g).filter((c) => c.label === "palette").length).toBe(1);
    });

    // one key, one meaning: the footer never shows a binding a higher layer takes the key from
    it("hides a hint whose binding is shadowed on its key by a higher layer", () => {
        const pane: Binding = {
            id: "pane:move",
            keys: "j",
            group: "Agent",
            label: "",
            layer: "pane",
            when: nav,
            run: () => {},
        };
        const s: FooterHint[] = [
            { ids: ["agent:move"], glyph: "j", label: "tree" },
            { ids: ["pane:move"], glyph: "j", label: "pane" },
        ];
        expect(visibleHints(rest, [...bindings, pane], s, []).map((c) => c.label)).toEqual(["pane"]);
    });
});

// surface:back-home no longer stands down for Diff's own Escapes; they win by layer, and the footer shows only them
describe("Escape chips on Diff", () => {
    const files: KeyContext = { surface: "files", editable: false, modalOpen: false, leader: null };
    const all = () => [...buildGlobalBindings({} as any), ...buildFilesBindings()];
    const escChips = () =>
        visibleHints(files, all(), SURFACE_HINTS.files, GLOBAL_HINTS)
            .filter((c) => c.glyph === "esc")
            .map((c) => c.label);

    afterEach(() => {
        globalStore.set(diffScopeAtom, null);
        globalStore.set(historyFiltersAtom, NO_FILTERS);
    });

    it("shows one Escape meaning: home, clear filters, or leave compare", () => {
        expect(escChips()).toEqual(["home"]);
        globalStore.set(historyFiltersAtom, { ...NO_FILTERS, author: "dana" });
        expect(escChips()).toEqual(["clear filters"]);
        globalStore.set(diffScopeAtom, {
            repo: { origin: { kind: "agent", id: "a1" }, label: "a1" },
            range: { kind: "compare", base: "main", head: "feat", form: "mergebase", from: { kind: "working" } },
        } as any);
        expect(escChips()).toEqual(["leave compare"]);
    });
});

describe("agent canvas mode chips", () => {
    const model = {
        focusIdAtom: atom<string | undefined>("a1") as PrimitiveAtom<string | undefined>,
        surfaceAtom: atom<SurfaceKey>("agent"),
        terminalsAtom: atom([]),
        agentsAtom: atom([]),
    } as any;
    const real = [...buildGlobalBindings(model), ...buildAgentBindings(model)];
    const chips = () =>
        visibleHints(rest, real, SURFACE_HINTS.agent!, GLOBAL_HINTS).map((c) => `${c.glyph ?? c.keys} ${c.label}`);
    const globals = () => visibleHints(rest, real, [], GLOBAL_HINTS).map((c) => `${c.glyph ?? c.keys} ${c.label}`);

    // the inputs the page draws: i's chip reads the DOM for the one it would enter
    const drawn = new Set<string>();
    const XTERM = '[data-cockpit-surface-wrap] [data-agent-terminal="a1"] .xterm-helper-textarea';

    beforeEach(() => {
        attachCanvas("a1", { topic: "t", dir: "/p/.superpowers/design/t", projectDir: "/p" }, 0);
        updateCanvas("a1", (s) => ({ ...s, status: "ready", boards: [{ name: "Main.dc.html", x: 0, y: 0, w: 1440, h: 900 }] }));
        vi.stubGlobal("document", {
            querySelector: (sel: string) => (drawn.has(sel) ? { checkVisibility: () => true } : null),
        });
    });

    afterEach(() => {
        detachCanvas("a1");
        globalStore.set(model.agentsAtom, []);
        drawn.clear();
        vi.unstubAllGlobals();
    });

    // the agent cannot render, so Ctrl+Shift+B has nothing to flip and shows no chip
    it("terminal mode with a canvas offers c canvas between full and back", () => {
        expect(chips()).toEqual([
            "↑↓ move",
            "d rail",
            "f full",
            "F11 full",
            "c canvas",
            "esc back",
            "Ctrl:Tab cycle",
            ...globals(),
        ]);
    });

    it("offers i type after move once the agent's xterm is drawn", () => {
        drawn.add(XTERM);
        expect(chips().slice(0, 3)).toEqual(["↑↓ move", "i type", "d rail"]);
    });

    it("canvas mode shows the agent switches, then terminal, board and mark before the globals", () => {
        setCanvasMode("a1", "canvas", 1);
        expect(chips()).toEqual([
            "↑↓ move",
            "Ctrl:Tab cycle",
            "c terminal",
            "[ ] board",
            "m mark",
            ...globals(),
        ]);
    });

    it("canvas mode keeps the view chip for an agent that can render, whose chord flips past the canvas", () => {
        globalStore.set(model.agentsAtom, [{ id: "a1", state: "idle", agent: "claude", blockId: "blk" }]);
        globalStore.set(viewModeAtom("a1"), "terminal");
        setCanvasMode("a1", "canvas", 1);
        expect(chips()).toContain("Ctrl:Shift:b view");
    });

    it("marking shows stop marking, then terminal", () => {
        setCanvasMode("a1", "canvas", 1);
        setMarking("a1", true);
        expect(chips()).toEqual([
            "↑↓ move",
            "Ctrl:Tab cycle",
            "m stop marking",
            "c terminal",
            ...globals(),
        ]);
    });
});

describe("change chip", () => {
    const model = {
        focusIdAtom: atom<string | undefined>("r1") as PrimitiveAtom<string | undefined>,
        surfaceAtom: atom<SurfaceKey>("agent"),
        terminalsAtom: atom([]),
        agentsAtom: atom([{ id: "r1", state: "idle", agent: "claude", blockId: "blk" }]),
    } as any;
    const real = [...buildGlobalBindings(model), ...buildAgentBindings(model)];
    const labels = (surface: SurfaceKey = "agent") =>
        visibleHints({ ...rest, surface }, real, SURFACE_HINTS[surface]!, GLOBAL_HINTS).map((c) => c.label);

    afterEach(() => {
        closeWorkspaceTab("r1", "changes");
        closeWorkspaceTab("r1", "canvas");
        closeWorkspaceTab("z1", "changes");
        globalStore.set(cockpitZoomAtom, null);
        globalStore.set(viewModeAtom("r1"), "rendered");
        setKeyboardSide(null);
    });

    it("shows only with the keyboard on the pane, on the Agent surface and in the Cockpit zoom", () => {
        globalStore.set(viewModeAtom("r1"), "rendered");
        openWorkspaceTab("r1", { kind: "changes", selected: null });
        setKeyboardSide(null);
        expect(labels()).not.toContain("change");
        globalStore.set(cockpitZoomAtom, "z1");
        openWorkspaceTab("z1", { kind: "changes", selected: null });
        expect(labels("cockpit")).toContain("change");
        setKeyboardSide(null);
        expect(labels("cockpit")).not.toContain("change");
    });

    it("shows while the Changes tab shows, and not while another workspace tab does", () => {
        globalStore.set(viewModeAtom("r1"), "rendered");
        openWorkspaceTab("r1", { kind: "changes", selected: null });
        expect(labels()).toContain("change");
        openWorkspaceTab("r1", { kind: "canvas" });
        expect(labels()).not.toContain("change");
    });

    it("hides with no pane, and in the Terminal view", () => {
        expect(labels()).not.toContain("change");
        openWorkspaceTab("r1", { kind: "changes", selected: null });
        globalStore.set(viewModeAtom("r1"), "terminal");
        expect(labels()).not.toContain("change");
    });
});

describe("pane chips", () => {
    const model = {
        focusIdAtom: atom<string | undefined>("p1") as PrimitiveAtom<string | undefined>,
        surfaceAtom: atom<SurfaceKey>("agent"),
        terminalsAtom: atom([]),
        agentsAtom: atom([{ id: "p1", state: "idle", agent: "claude", blockId: "blk" }]),
    } as any;
    const real = [...buildGlobalBindings(model), ...buildAgentBindings(model), ...buildCockpitBindings()];
    const PANE = ["[ ] tab", "x close", "d pane", "h l side"];
    const paneChips = (surface: SurfaceKey) =>
        visibleHints({ ...rest, surface }, real, SURFACE_HINTS[surface]!, [])
            .map((c) => `${c.glyph ?? c.keys} ${c.label}`)
            .filter((c) => PANE.includes(c));

    beforeEach(() => vi.stubGlobal("document", { querySelector: () => null }));
    afterEach(() => {
        closeWorkspaceTab("p1", "changes");
        closeWorkspaceTab("z1", "docs");
        globalStore.set(cockpitZoomAtom, null);
        stepWorkspace(HUB_PANE, () => EMPTY_WORKSPACE);
        setKeyboardSide(null);
        vi.unstubAllGlobals();
    });

    it("show on each host while its pane has tabs, h l only while the pane is open beside the left side", () => {
        globalStore.set(viewModeAtom("p1"), "rendered");
        globalStore.set(cockpitZoomAtom, "z1");
        expect([paneChips("agent"), paneChips("cockpit"), paneChips("jarvis")]).toEqual([[], [], []]);
        openWorkspaceTab("p1", { kind: "changes", selected: null });
        pushWorkspaceTab("z1", { kind: "docs", selected: null });
        openHubTab({ kind: "run", runId: "r1", view: "tasks" });
        expect([paneChips("agent"), paneChips("cockpit"), paneChips("jarvis")]).toEqual([PANE, PANE, PANE]);
        setWorkspaceCollapsed("p1", true);
        expect(paneChips("agent")).toEqual(["[ ] tab", "x close", "d pane"]);
    });
});

// in Rendered with stops drawn ↑↓ walk the transcript and ← → step the tree; elsewhere all four step the tree
describe("move chips", () => {
    const model = {
        focusIdAtom: atom<string | undefined>("m1") as PrimitiveAtom<string | undefined>,
        surfaceAtom: atom<SurfaceKey>("agent"),
        terminalsAtom: atom([]),
        agentsAtom: atom([{ id: "m1", state: "idle", agent: "claude", blockId: "blk" }]),
    } as any;
    const real = [...buildGlobalBindings(model), ...buildAgentBindings(model)];
    const moves = () =>
        visibleHints(rest, real, SURFACE_HINTS.agent!, GLOBAL_HINTS)
            .map((c) => `${c.glyph ?? c.keys} ${c.label}`)
            .filter((c) => c.startsWith("↑↓") || c.startsWith("←→"));
    const publish = () =>
        globalStore.set(transcriptNavAtom, { agentId: "m1", step() {}, newest() {}, open: () => "acted" as const });

    afterEach(() => {
        globalStore.set(transcriptNavAtom, null);
        globalStore.set(viewModeAtom("m1"), "rendered");
    });

    it("Rendered with stops drawn names the transcript walk and ← → for agents", () => {
        globalStore.set(viewModeAtom("m1"), "rendered");
        publish();
        expect(moves()).toEqual(["↑↓ entries", "←→ agents"]);
    });

    it("Rendered with no stops drawn keeps ↑↓ move", () => {
        globalStore.set(viewModeAtom("m1"), "rendered");
        expect(moves()).toEqual(["↑↓ move"]);
    });

    it("Terminal keeps ↑↓ move", () => {
        globalStore.set(viewModeAtom("m1"), "terminal");
        publish();
        expect(moves()).toEqual(["↑↓ move"]);
    });
});

describe("peek chip", () => {
    const model = { surfaceAtom: atom<SurfaceKey>("jarvis") } as any;
    const real = [...buildGlobalBindings(model), ...buildListNavBindings(model), ...buildCockpitBindings()];
    const peekChip = (ctx: KeyContext) => visibleHints(ctx, real, [], GLOBAL_HINTS).find((c) => c.label === "peek");
    const jarvis: KeyContext = { surface: "jarvis", editable: false, modalOpen: false, leader: null };
    const publish = (peekTarget?: () => OpenTarget | null) =>
        globalStore.set(listNavAtom, {
            surface: "jarvis",
            navigableIds: ["a"],
            cursorId: "a",
            setCursor() {},
            peekTarget,
        });

    afterEach(() => {
        globalStore.set(listNavAtom, null);
    });

    it("shows on a list whose cursor row has a target, lit while ctrl is held", () => {
        publish(() => ({ kind: "run", runId: "r1" }));
        expect(peekChip(jarvis)).toEqual({ glyph: "space · ctrl+click", label: "peek", ctrlLit: true });
    });

    it("hides when the list has nothing to peek, and in a field", () => {
        publish();
        expect(peekChip(jarvis)).toBeUndefined();
        publish(() => null);
        expect(peekChip(jarvis)).toBeUndefined();
        publish(() => ({ kind: "run", runId: "r1" }));
        expect(peekChip({ ...jarvis, editable: true })).toBeUndefined();
    });

    it("hides on the cockpit, where Space zooms a session", () => {
        expect(peekChip({ ...jarvis, surface: "cockpit" })).toBeUndefined();
    });
});

describe("judge chips", () => {
    const model = {
        focusIdAtom: atom<string | undefined>("jf") as PrimitiveAtom<string | undefined>,
        surfaceAtom: atom<SurfaceKey>("agent"),
        terminalsAtom: atom([]),
        agentsAtom: atom([{ id: "jf", state: "idle", agent: "claude", blockId: "blk" }]),
    } as any;
    const real = [...buildGlobalBindings(model), ...buildAgentBindings(model)];
    const judgeChips = () =>
        visibleHints(rest, real, SURFACE_HINTS.agent!, GLOBAL_HINTS)
            .filter((c) => c.glyph === "⇧J")
            .map((c) => `${c.glyph} ${c.label}`);
    const setRecords = (n: number) =>
        globalStore.set(judgeRecordsAtom("jf") as PrimitiveAtom<unknown>, Array.from({ length: n }, (_, i) => ({ id: `j${i}` })));

    beforeEach(() => globalStore.set(viewModeAtom("jf"), "terminal"));

    afterEach(() => {
        setJudgeMode("jf", "terminal");
        setRecords(0);
    });

    it("offers Shift+J judge with a judge, Shift+J terminal while it shows, and neither with none", () => {
        expect(judgeChips()).toEqual([]);
        setRecords(1);
        expect(judgeChips()).toEqual(["⇧J judge"]);
        setJudgeMode("jf", "judge");
        expect(judgeChips()).toEqual(["⇧J terminal"]);
    });
});
