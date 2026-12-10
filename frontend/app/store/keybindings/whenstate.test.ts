// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// whenVersionAtom is what lets a reactive consumer that cannot enumerate every atom a when(ctx)
// predicate reads (the hints footer) still know to recompute. The case that matters is not "does the
// atom exist" but "does it actually bump for every way the underlying state can change" — including a
// write that never goes through comparestore.ts's own enterCompare/leaveCompare (e.g. filessurface.tsx
// flipping diffScopeAtom directly when the picker jumps to a different agent).

import { globalStore } from "@/app/store/jotaiStore";
import { attachBrainstorm, detachBrainstorm, setBrainstormMode } from "@/app/view/agents/brainstormstore";
import { attachCanvas, detachCanvas, setCanvasMode } from "@/app/view/agents/canvasstore";
import { cockpitZoomAtom } from "@/app/view/agents/cockpitsessionstore";
import { diffScopeAtom } from "@/app/view/agents/diffscopeatom";
import { historyFiltersAtom } from "@/app/view/agents/githistorystore";
import { NO_FILTERS } from "@/app/view/agents/historyquery";
import { pickerFlipAtom, viewModeAtom } from "@/app/view/agents/renderedmode";
import { renamingRowAtom } from "@/app/view/agents/rowrenameatom";
import { shellTaskPeekAtom } from "@/app/view/agents/shelltasksstore";
import { focusSubagentAtom } from "@/app/view/agents/subagentsstore";
import { HUB_PANE } from "@/app/view/agents/workspacemodel";
import {
    closeWorkspaceTab,
    openWorkspaceTab,
    pushWorkspaceTab,
    setWorkspaceCollapsed,
} from "@/app/view/agents/workspacestore";
import { codePeekFocusedAtom } from "@/app/view/code/codepeekstore";
import { codeTreeFocusedAtom } from "@/app/view/code/codestore";
import { autonomyPanelOpenAtom } from "@/app/view/jarvis/autonomyladder";
import { graphPeekOpenAtom } from "@/app/view/jarvis/jarvisstore";
import { petPeekOpenAtom } from "@/app/view/jarvis/petstore";
import { atom, type PrimitiveAtom } from "jotai";
import { afterEach, describe, expect, it } from "vitest";
import { listNavAtom } from "./listnav";
import { watchFocusedCanvas, whenVersionAtom } from "./whenstate";

afterEach(() => {
    globalStore.set(diffScopeAtom, null);
    globalStore.set(historyFiltersAtom, NO_FILTERS);
    globalStore.set(graphPeekOpenAtom, false);
    globalStore.set(autonomyPanelOpenAtom, false);
    globalStore.set(petPeekOpenAtom, false);
    globalStore.set(codeTreeFocusedAtom, false);
    globalStore.set(listNavAtom, null);
    globalStore.set(renamingRowAtom, null);
    globalStore.set(focusSubagentAtom, null);
});

describe("whenVersionAtom", () => {
    it("bumps when compareOnAtom flips on, however diffScopeAtom got there", () => {
        const before = globalStore.get(whenVersionAtom);
        // Not enterCompare() — this is the direct write filessurface.tsx's pickAgent/pickProject make,
        // which any per-call-site bump would miss.
        globalStore.set(diffScopeAtom, {
            repo: { origin: { kind: "agent", id: "a1" }, label: "a1" },
            range: { kind: "compare", base: "main", head: "feat", form: "mergebase", from: { kind: "working" } },
        });
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
    });

    it("bumps when compareOnAtom flips off", () => {
        globalStore.set(diffScopeAtom, {
            repo: { origin: { kind: "agent", id: "a1" }, label: "a1" },
            range: { kind: "compare", base: "main", head: "feat", form: "mergebase", from: { kind: "working" } },
        });
        const before = globalStore.get(whenVersionAtom);
        globalStore.set(diffScopeAtom, {
            repo: { origin: { kind: "agent", id: "a1" }, label: "a1" },
            range: { kind: "working" },
        });
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
    });

    it("bumps when historyFiltersAtom changes", () => {
        const before = globalStore.get(whenVersionAtom);
        globalStore.set(historyFiltersAtom, { author: "dana", path: "", text: "" });
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
    });

    it("bumps when filters are cleared back to NO_FILTERS", () => {
        globalStore.set(historyFiltersAtom, { author: "dana", path: "", text: "" });
        const before = globalStore.get(whenVersionAtom);
        globalStore.set(historyFiltersAtom, NO_FILTERS);
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
    });

    // One case per atom PREDICATE_ATOMS added beyond the Diff surface's two — surface:back-home's
    // guard (bindings.ts) reads graphPeekOpenAtom, autonomyPanelOpenAtom and petPeekOpenAtom
    // directly; buildCodeBindings' inTree reads codeTreeFocusedAtom;
    // buildListNavBindings' active reads listNavAtom; buildAgentBindings' subagent:back/agent:back
    // read renamingRowAtom and focusSubagentAtom.
    it("bumps when the Jarvis graph peek opens", () => {
        const before = globalStore.get(whenVersionAtom);
        globalStore.set(graphPeekOpenAtom, true);
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
    });

    it("bumps when the autonomy panel opens", () => {
        const before = globalStore.get(whenVersionAtom);
        globalStore.set(autonomyPanelOpenAtom, true);
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
    });

    it("bumps when the pet peek opens", () => {
        const before = globalStore.get(whenVersionAtom);
        globalStore.set(petPeekOpenAtom, true);
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
    });

    it("bumps when the Code tree gains focus", () => {
        const before = globalStore.get(whenVersionAtom);
        globalStore.set(codeTreeFocusedAtom, true);
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
    });

    it("bumps when a surface publishes a list-nav controller", () => {
        const before = globalStore.get(whenVersionAtom);
        globalStore.set(listNavAtom, { surface: "files", navigableIds: [], cursorId: undefined, setCursor() {} });
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
    });

    it("bumps when a tree row starts renaming", () => {
        const before = globalStore.get(whenVersionAtom);
        globalStore.set(renamingRowAtom, "row-1");
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
    });

    it("bumps when a subagent interior opens", () => {
        const before = globalStore.get(whenVersionAtom);
        globalStore.set(focusSubagentAtom, {
            parentId: "p1",
            agentId: "a1",
            transcriptPath: "/tmp/t.jsonl",
            label: "child",
        });
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
    });

    it("bumps when a shell task's output peek opens", () => {
        const before = globalStore.get(whenVersionAtom);
        globalStore.set(shellTaskPeekAtom, { parentId: "p1", taskId: "t1" });
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
        globalStore.set(shellTaskPeekAtom, null);
    });

    it("bumps when codePeekFocusedAtom changes", () => {
        const before = globalStore.get(whenVersionAtom);
        globalStore.set(codePeekFocusedAtom, true);
        expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
        globalStore.set(codePeekFocusedAtom, false);
    });
});

describe("watchFocusedCanvas", () => {
    const A = { topic: "t", dir: "/p/.superpowers/design/t", projectDir: "/p" };

    afterEach(() => {
        detachCanvas("a1");
        detachCanvas("a2");
    });

    it("bumps on the focused agent's canvas changes and on a focus switch, and stops when unsubscribed", () => {
        const model = {
            focusIdAtom: atom<string | undefined>("a1") as PrimitiveAtom<string | undefined>,
            agentsAtom: atom([]),
            terminalsAtom: atom([]),
        } as any;
        attachCanvas("a1", A, 0);
        attachCanvas("a2", A, 0);
        const stop = watchFocusedCanvas(model);
        try {
            let before = globalStore.get(whenVersionAtom);
            setCanvasMode("a1", "canvas", 1);
            expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);

            before = globalStore.get(whenVersionAtom);
            setCanvasMode("a2", "canvas", 1); // not focused: nothing a predicate reads changed
            expect(globalStore.get(whenVersionAtom)).toBe(before);

            before = globalStore.get(whenVersionAtom);
            globalStore.set(model.focusIdAtom, "a2");
            expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
            before = globalStore.get(whenVersionAtom);
            setCanvasMode("a2", "terminal", 2); // now the focused one
            expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
            before = globalStore.get(whenVersionAtom);
            setCanvasMode("a1", "terminal", 2); // the one focus left
            expect(globalStore.get(whenVersionAtom)).toBe(before);
        } finally {
            stop();
        }
        const before = globalStore.get(whenVersionAtom);
        setCanvasMode("a2", "canvas", 3);
        globalStore.set(model.focusIdAtom, "a1");
        expect(globalStore.get(whenVersionAtom)).toBe(before);
    });

    it("bumps on the focused agent's brainstorm changes and follows the focus, and stops when unsubscribed", () => {
        const model = {
            focusIdAtom: atom<string | undefined>("a1") as PrimitiveAtom<string | undefined>,
            agentsAtom: atom([]),
            terminalsAtom: atom([]),
        } as any;
        attachBrainstorm("a1", { topic: "t1", cwd: "/p" }, 0);
        attachBrainstorm("a2", { topic: "t2", cwd: "/p" }, 0);
        const stop = watchFocusedCanvas(model);
        try {
            let before = globalStore.get(whenVersionAtom);
            setBrainstormMode("a1", "brainstorm", 1);
            expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);

            before = globalStore.get(whenVersionAtom);
            setBrainstormMode("a2", "brainstorm", 1); // not focused: nothing a predicate reads changed
            expect(globalStore.get(whenVersionAtom)).toBe(before);

            before = globalStore.get(whenVersionAtom);
            globalStore.set(model.focusIdAtom, "a2");
            expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
            before = globalStore.get(whenVersionAtom);
            setBrainstormMode("a2", "terminal", 2); // now the focused one
            expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
            before = globalStore.get(whenVersionAtom);
            setBrainstormMode("a1", "terminal", 2); // the one focus left
            expect(globalStore.get(whenVersionAtom)).toBe(before);
            before = globalStore.get(whenVersionAtom);
            detachBrainstorm("a2"); // the focused one going away is a change too
            expect(globalStore.get(whenVersionAtom)).toBeGreaterThan(before);
        } finally {
            stop();
            detachBrainstorm("a1");
            detachBrainstorm("a2");
        }
        attachBrainstorm("a2", { topic: "t2", cwd: "/p" }, 0);
        const before = globalStore.get(whenVersionAtom);
        setBrainstormMode("a2", "brainstorm", 3);
        globalStore.set(model.focusIdAtom, "a1");
        expect(globalStore.get(whenVersionAtom)).toBe(before);
        detachBrainstorm("a2");
    });

    it("bumps on the focused agent's workspace tabs, view and picker flip, and follows the focus", () => {
        const model = {
            focusIdAtom: atom<string | undefined>("w1") as PrimitiveAtom<string | undefined>,
            agentsAtom: atom([]),
            terminalsAtom: atom([]),
        } as any;
        const changes = { kind: "changes", selected: null } as const;
        const stop = watchFocusedCanvas(model);
        const bumps = (act: () => void) => {
            const before = globalStore.get(whenVersionAtom);
            act();
            return globalStore.get(whenVersionAtom) > before;
        };
        try {
            expect(bumps(() => openWorkspaceTab("w1", changes))).toBe(true);
            expect(bumps(() => setWorkspaceCollapsed("w1", true))).toBe(true);
            expect(bumps(() => globalStore.set(viewModeAtom("w1"), "terminal"))).toBe(true);
            expect(bumps(() => globalStore.set(pickerFlipAtom("w1"), 1))).toBe(true);
            // pushed, not opened: an open also moves the keyboard side, which bumps on its own
            expect(bumps(() => pushWorkspaceTab("w2", changes))).toBe(false); // not focused

            globalStore.set(model.focusIdAtom, "w2");
            expect(bumps(() => closeWorkspaceTab("w2", "changes"))).toBe(true);
            expect(bumps(() => closeWorkspaceTab("w1", "changes"))).toBe(false); // the one focus left
        } finally {
            stop();
            closeWorkspaceTab("w1", "changes");
            closeWorkspaceTab("w2", "changes");
            globalStore.set(viewModeAtom("w1"), "rendered");
            globalStore.set(pickerFlipAtom("w1"), null);
        }
        expect(bumps(() => pushWorkspaceTab("w2", changes))).toBe(false);
        closeWorkspaceTab("w2", "changes");
    });

    it("bumps on the zoomed session's and Hub's workspace tabs, and follows the zoom", () => {
        const model = {
            focusIdAtom: atom<string | undefined>(undefined) as PrimitiveAtom<string | undefined>,
            agentsAtom: atom([]),
            terminalsAtom: atom([]),
        } as any;
        const docs = { kind: "docs", selected: null } as const;
        const run = { kind: "run", runId: "r1", view: "tasks" } as const;
        const stop = watchFocusedCanvas(model);
        const bumps = (act: () => void) => {
            const before = globalStore.get(whenVersionAtom);
            act();
            return globalStore.get(whenVersionAtom) > before;
        };
        try {
            globalStore.set(cockpitZoomAtom, "z1");
            expect(bumps(() => pushWorkspaceTab("z1", docs))).toBe(true);
            expect(bumps(() => pushWorkspaceTab("z2", docs))).toBe(false); // not zoomed
            expect(bumps(() => pushWorkspaceTab(HUB_PANE, run))).toBe(true);
            globalStore.set(cockpitZoomAtom, "z2");
            expect(bumps(() => closeWorkspaceTab("z2", "docs"))).toBe(true);
            expect(bumps(() => closeWorkspaceTab("z1", "docs"))).toBe(false); // the zoom left it
        } finally {
            stop();
            globalStore.set(cockpitZoomAtom, null);
            closeWorkspaceTab("z1", "docs");
            closeWorkspaceTab("z2", "docs");
            closeWorkspaceTab(HUB_PANE, "run:r1");
        }
        expect(bumps(() => pushWorkspaceTab(HUB_PANE, run))).toBe(false);
        closeWorkspaceTab(HUB_PANE, "run:r1");
    });
});
