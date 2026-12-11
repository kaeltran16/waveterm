// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { openHubTab, setHubNarrow } from "@/app/view/jarvis/jarvisstore";
import { atom, type PrimitiveAtom } from "jotai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentsViewModel, SurfaceKey } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import { cockpitZoomAtom } from "./cockpitsessionstore";
import { devMockEffortsAtom } from "./devmock";
import {
    closeShownTab,
    keyboardSide,
    moveKeyboard,
    shownPaneHost,
    sideOf,
    stepPaneTab,
    togglePaneCollapsed,
    watchPaneHost,
    type PaneHost,
} from "./panehost";
import { viewModeAtom } from "./renderedmode";
import { focusSubagentAtom } from "./subagentsstore";
import { EMPTY_WORKSPACE, HUB_PANE, tabKey, type WorkspaceState, type WorkspaceTab } from "./workspacemodel";
import { editNoteDraft, noteKeyUp, openNoteTab } from "./workspacenotestore";
import {
    keyboardSideAtom,
    openWorkspaceTab,
    pushWorkspaceTab,
    setKeyboardSide,
    setWorkspaceCollapsed,
    setWorkspaceExpanded,
    stepWorkspace,
    workspaceAtom,
} from "./workspacestore";

const RUN: WorkspaceTab = { kind: "run", runId: "r1", view: "tasks" };
const CHANGES: WorkspaceTab = { kind: "changes", selected: null };
const DOCS: WorkspaceTab = { kind: "docs", selected: null };

let seq = 0;
// the per-agent atoms live for the module's lifetime, so every test takes fresh ids
const freshId = (tag: string) => `${tag}-${++seq}`;

const claude = (id: string): AgentVM => ({
    id,
    name: id,
    task: "",
    state: "idle",
    agent: "claude",
    blockId: `block-${id}`,
});

type Fake = AgentsViewModel & {
    surfaceAtom: PrimitiveAtom<SurfaceKey>;
    focusIdAtom: PrimitiveAtom<string | undefined>;
};

function fakeModel(ids: string[], surface: SurfaceKey, focus?: string): Fake {
    return {
        agentsAtom: atom(ids.map(claude)),
        surfaceAtom: atom<SurfaceKey>(surface),
        focusIdAtom: atom<string | undefined>(focus),
    } as unknown as Fake;
}

const held = () => globalStore.get(keyboardSideAtom);
const ws = (paneKey: string) => globalStore.get(workspaceAtom(paneKey));
const agentHost = (id: string): PaneHost => ({ kind: "agent", paneKey: id, agentId: id });
const HUB_HOST: PaneHost = { kind: "hub", paneKey: HUB_PANE, agentId: null };

// a pane with the tabs pushed behind, the first active, the keyboard left where it was
function withTabs(paneKey: string, ...tabs: WorkspaceTab[]): void {
    stepWorkspace(paneKey, () => EMPTY_WORKSPACE);
    tabs.forEach((t) => pushWorkspaceTab(paneKey, t));
}

beforeEach(() => {
    globalStore.set(focusSubagentAtom, null);
    globalStore.set(cockpitZoomAtom, null);
    stepWorkspace(HUB_PANE, () => EMPTY_WORKSPACE);
    setHubNarrow(false);
    setKeyboardSide(null);
});

afterEach(() => {
    setHubNarrow(null);
});

describe("shownPaneHost", () => {
    it.each([
        {
            name: "the focused Rendered agent's pane on the Agent surface",
            surface: "agent",
            setup: (id: string) => withTabs(id, RUN),
            want: (id: string): PaneHost | null => agentHost(id),
        },
        {
            name: "none in the Terminal view",
            surface: "agent",
            setup: (id: string) => {
                withTabs(id, RUN);
                globalStore.set(viewModeAtom(id), "terminal");
            },
            want: () => null,
        },
        {
            name: "none with a subagent interior open",
            surface: "agent",
            setup: (id: string) => {
                withTabs(id, RUN);
                globalStore.set(focusSubagentAtom, { parentId: id, agentId: "s", transcriptPath: "/t", label: "s" });
            },
            want: () => null,
        },
        { name: "none with no tabs", surface: "agent", setup: () => {}, want: () => null },
        {
            name: "the zoomed session's pane on the Cockpit",
            surface: "cockpit",
            setup: (id: string) => {
                withTabs(id, RUN);
                globalStore.set(cockpitZoomAtom, id);
            },
            want: (id: string): PaneHost | null => ({ kind: "zoom", paneKey: id, agentId: id }),
        },
        {
            name: "none on the Cockpit's grid",
            surface: "cockpit",
            setup: (id: string) => withTabs(id, RUN),
            want: () => null,
        },
        {
            name: "none for a zoom kept while Diff shows",
            surface: "files",
            setup: (id: string) => {
                withTabs(id, RUN);
                globalStore.set(cockpitZoomAtom, id);
            },
            want: () => null,
        },
        {
            name: "Hub's pane on Hub",
            surface: "jarvis",
            setup: () => withTabs(HUB_PANE, { kind: "history" }),
            want: (): PaneHost | null => HUB_HOST,
        },
        { name: "none on Hub with no tabs", surface: "jarvis", setup: () => {}, want: () => null },
    ])("$name", ({ surface, setup, want }) => {
        const id = freshId("a");
        setup(id);
        expect(shownPaneHost(fakeModel([id], surface as SurfaceKey, id), surface as SurfaceKey)).toEqual(want(id));
    });

    it.each(["sessions", "code", "usage", "boards", "settings", "setup"] as SurfaceKey[])(
        "none on %s, whatever every host holds",
        (surface) => {
            const id = freshId("a");
            withTabs(id, RUN);
            withTabs(HUB_PANE, { kind: "history" });
            globalStore.set(cockpitZoomAtom, id);
            expect(shownPaneHost(fakeModel([id], surface, id), surface)).toBeNull();
        }
    );
});

describe("sideOf", () => {
    const open: WorkspaceState = { ...EMPTY_WORKSPACE, tabs: [RUN], active: "run:r1" };
    it.each([
        { name: "the pane, held and open", held: "p", state: open, strip: false, want: "pane" },
        { name: "left, held by another pane", held: "q", state: open, strip: false, want: "left" },
        { name: "left, held by none", held: null, state: open, strip: false, want: "left" },
        { name: "left, collapsed", held: "p", state: { ...open, collapsed: true }, strip: false, want: "left" },
        {
            name: "the pane, expanded and held by none",
            held: null,
            state: { ...open, expanded: true },
            strip: false,
            want: "pane",
        },
        {
            name: "the pane, expanded over a strip",
            held: "q",
            state: { ...open, expanded: true },
            strip: true,
            want: "pane",
        },
        { name: "left, Hub's strip", held: "p", state: open, strip: true, want: "left" },
        { name: "left, no tabs", held: "p", state: EMPTY_WORKSPACE, strip: false, want: "left" },
    ])("$name", ({ held, state, strip, want }) => {
        expect(sideOf(held, "p", state as WorkspaceState, strip)).toBe(want);
    });
});

describe("watchPaneHost", () => {
    let unwatch = () => {};
    afterEach(() => unwatch());

    it.each([
        {
            name: "the focused agent changes",
            surface: "agent",
            leave: (m: Fake, other: string) => globalStore.set(m.focusIdAtom, other),
        },
        {
            name: "the surface switches",
            surface: "agent",
            leave: (m: Fake) => globalStore.set(m.surfaceAtom, "sessions"),
        },
        { name: "the zoom closes", surface: "cockpit", leave: () => globalStore.set(cockpitZoomAtom, null) },
        {
            name: "the zoom moves",
            surface: "cockpit",
            leave: (_m: Fake, other: string) => globalStore.set(cockpitZoomAtom, other),
        },
    ])("drops a side whose pane leaves the screen when $name", ({ surface, leave }) => {
        const a = freshId("a");
        const b = freshId("b");
        withTabs(b, RUN);
        openWorkspaceTab(a, RUN);
        globalStore.set(cockpitZoomAtom, a);
        const m = fakeModel([a, b], surface as SurfaceKey, a);
        unwatch = watchPaneHost(m);
        expect(keyboardSide(m, surface as SurfaceKey)).toBe("pane");
        leave(m, b);
        expect(held()).toBeNull();
    });

    it.each([
        { name: "the tab opens first", openFirst: true },
        { name: "the switch comes first", openFirst: false },
    ])("keeps the side on agent B's pane when a router open lands on B and $name", ({ openFirst }) => {
        const a = freshId("a");
        const b = freshId("b");
        withTabs(a, RUN);
        setKeyboardSide(a);
        const m = fakeModel([a, b], "agent", a);
        unwatch = watchPaneHost(m);
        if (openFirst) {
            openWorkspaceTab(b, DOCS);
            globalStore.set(m.focusIdAtom, b);
        } else {
            globalStore.set(m.focusIdAtom, b);
            openWorkspaceTab(b, DOCS);
        }
        expect(held()).toBe(b);
        expect(keyboardSide(m, "agent")).toBe("pane");
    });

    it("stops watching once unsubscribed", () => {
        const a = freshId("a");
        openWorkspaceTab(a, RUN);
        const m = fakeModel([a], "agent", a);
        watchPaneHost(m)();
        globalStore.set(m.surfaceAtom, "sessions");
        expect(held()).toBe(a);
    });
});

describe("stepPaneTab", () => {
    it("wraps both ways", () => {
        const a = freshId("a");
        withTabs(a, RUN, CHANGES, DOCS);
        expect(stepPaneTab(agentHost(a), -1)).toBe(true);
        expect(ws(a).active).toBe("docs");
        expect(stepPaneTab(agentHost(a), 1)).toBe(true);
        expect(ws(a).active).toBe("run:r1");
    });

    it("opens a collapsed pane and leaves the side where it was", () => {
        const a = freshId("a");
        withTabs(a, RUN, CHANGES);
        setWorkspaceCollapsed(a, true);
        expect(stepPaneTab(agentHost(a), 1)).toBe(true);
        expect(ws(a)).toMatchObject({ active: "changes", collapsed: false });
        expect(held()).toBeNull();
    });

    it("expands Hub's narrow strip to show the tab", () => {
        setHubNarrow(true);
        withTabs(HUB_PANE, { kind: "history" }, RUN);
        expect(stepPaneTab(HUB_HOST, 1)).toBe(true);
        expect(ws(HUB_PANE)).toMatchObject({ active: "run:r1", expanded: true });
    });

    it("declines with no tabs", () => {
        expect(stepPaneTab(agentHost(freshId("a")), 1)).toBe(false);
    });
});

describe("closeShownTab", () => {
    afterEach(() => {
        globalStore.set(devMockEffortsAtom, null);
    });

    // a fresh agent conducting effort e-1
    function conductor(): string {
        const id = freshId("cond");
        const effort = { oref: "effort:e-1", autonomy: { state: "running", conductor: `tab:${id}` } };
        globalStore.set(devMockEffortsAtom, [effort as EffortSummary]);
        return id;
    }

    it("closes the shown tab", () => {
        const a = freshId("a");
        withTabs(a, RUN, CHANGES);
        expect(closeShownTab(agentHost(a))).toBe(true);
        expect(ws(a).tabs).toEqual([CHANGES]);
    });

    it.each([
        { name: "Hub's History", host: () => HUB_HOST, tab: { kind: "history" } as WorkspaceTab },
        {
            name: "a conductor's own Initiative",
            host: () => agentHost(conductor()),
            tab: { kind: "initiative", effortId: "e-1" } as WorkspaceTab,
        },
        {
            name: "a conductor's own Conductor",
            host: () => agentHost(conductor()),
            tab: { kind: "conductor", effortId: "e-1" } as WorkspaceTab,
        },
    ])("declines and keeps $name", ({ host, tab }) => {
        const h = host();
        withTabs(h.paneKey, tab, CHANGES);
        expect(closeShownTab(h)).toBe(false);
        expect(ws(h.paneKey).tabs).toEqual([tab, CHANGES]);
    });

    it("closes another effort's Initiative on a conductor's pane", () => {
        const id = conductor();
        const other: WorkspaceTab = { kind: "initiative", effortId: "e-2" };
        withTabs(id, other);
        expect(closeShownTab(agentHost(id))).toBe(true);
    });

    it("declines with no tabs", () => {
        expect(closeShownTab(agentHost(freshId("a")))).toBe(false);
    });

    it("takes a second press to close a note tab with unsaved edits", () => {
        const a = freshId("a");
        withTabs(a, CHANGES);
        openNoteTab(a, { id: "n1", title: "Restart", body: "", day: "2026-10-08", rev: "r1" }, true);
        editNoteDraft(a, "n1", { body: "edited" });
        expect(closeShownTab(agentHost(a))).toBe(true);
        expect(ws(a).tabs.map(tabKey)).toEqual(["changes", "note:n1"]);
        noteKeyUp(a, "n1", "x");
        expect(closeShownTab(agentHost(a))).toBe(true);
        expect(ws(a).tabs).toEqual([CHANGES]);
    });
});

describe("togglePaneCollapsed", () => {
    it("collapses and clears the side the pane held, and a restore leaves it left", () => {
        const a = freshId("a");
        openWorkspaceTab(a, RUN);
        expect(togglePaneCollapsed(agentHost(a))).toBe(true);
        expect(ws(a).collapsed).toBe(true);
        expect(held()).toBeNull();
        expect(togglePaneCollapsed(agentHost(a))).toBe(true);
        expect(ws(a).collapsed).toBe(false);
        expect(held()).toBeNull();
    });

    it("leaves a side another pane holds", () => {
        const a = freshId("a");
        const other = freshId("b");
        withTabs(a, RUN);
        setKeyboardSide(other);
        togglePaneCollapsed(agentHost(a));
        expect(held()).toBe(other);
    });

    it("trades Hub's narrow strip and expanded pane", () => {
        setHubNarrow(true);
        withTabs(HUB_PANE, { kind: "history" });
        expect(togglePaneCollapsed(HUB_HOST)).toBe(true);
        expect(ws(HUB_PANE).expanded).toBe(true);
        expect(togglePaneCollapsed(HUB_HOST)).toBe(true);
        expect(ws(HUB_PANE).expanded).toBe(false);
    });

    it.each([
        { name: "an agent's pane", host: () => agentHost(freshId("a")), narrow: false },
        { name: "Hub's narrow pane", host: () => HUB_HOST, narrow: true },
    ])("declines with no tabs on $name", ({ host, narrow }) => {
        setHubNarrow(narrow);
        expect(togglePaneCollapsed(host())).toBe(false);
    });
});

describe("moveKeyboard", () => {
    it("moves to an open pane with l and back left with h", () => {
        const a = freshId("a");
        withTabs(a, RUN);
        const m = fakeModel([a], "agent", a);
        expect(moveKeyboard(m, "agent", "pane")).toBe(true);
        expect(keyboardSide(m, "agent")).toBe("pane");
        expect(moveKeyboard(m, "agent", "pane")).toBe(false);
        expect(moveKeyboard(m, "agent", "left")).toBe(true);
        expect(keyboardSide(m, "agent")).toBe("left");
        expect(moveKeyboard(m, "agent", "left")).toBe(false);
    });

    it("declines l with the pane collapsed", () => {
        const a = freshId("a");
        withTabs(a, RUN);
        setWorkspaceCollapsed(a, true);
        expect(moveKeyboard(fakeModel([a], "agent", a), "agent", "pane")).toBe(false);
        expect(held()).toBeNull();
    });

    it("declines l on Hub's narrow strip", () => {
        setHubNarrow(true);
        openHubTab(RUN);
        setWorkspaceExpanded(HUB_PANE, false);
        expect(moveKeyboard(fakeModel([], "jarvis"), "jarvis", "pane")).toBe(false);
    });

    it("restores an expanded pane to go left", () => {
        const a = freshId("a");
        withTabs(a, RUN);
        setWorkspaceExpanded(a, true);
        const m = fakeModel([a], "agent", a);
        expect(moveKeyboard(m, "agent", "left")).toBe(true);
        expect(ws(a).expanded).toBe(false);
        expect(keyboardSide(m, "agent")).toBe("left");
    });

    it("declines either way with no pane shown", () => {
        const a = freshId("a");
        const m = fakeModel([a], "agent", a);
        expect(moveKeyboard(m, "agent", "pane")).toBe(false);
        expect(moveKeyboard(m, "agent", "left")).toBe(false);
        expect(keyboardSide(m, "agent")).toBe("left");
    });
});
