// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { launchPiTab } from "@/app/cockpit/cockpit-actions";
import { RESMON_UI_INITIAL } from "@/app/cockpit/resmon";
import { resmonOpenAtom, resmonSnapshotAtom, resmonUiAtom } from "@/app/cockpit/resmonstore";
import { cheatsheetOpenAtom } from "@/app/cockpit/shortcuts-cheatsheet";
import { escapeMenusOpenAtom } from "@/app/hook/useEscapeClose";
import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { confirmCloseSession } from "@/app/view/agents/agentactions";
import { paneShown } from "@/app/view/agents/agentpanes";
import { AgentsViewModel, SURFACE_ORDER, type SurfaceKey } from "@/app/view/agents/agents";
import type { BrainstormFile } from "@/app/view/agents/brainstormmodel";
import { pickPart, sendBrainstorm } from "@/app/view/agents/brainstormsend";
import {
    attachBrainstorm,
    detachBrainstorm,
    getBrainstorm,
    openBrainstormDesign,
    openBrainstormHistory,
    setBrainstormMode,
    setReviewCursor,
    updateBrainstorm,
} from "@/app/view/agents/brainstormstore";
import {
    attachCanvas,
    canvasWindowAtom,
    canvasWindowScope,
    closeCanvasWindow,
    detachCanvas,
    getCanvas,
    openCanvasWindow,
    setCanvasMode,
    setMark,
    setMarking,
    updateCanvas,
} from "@/app/view/agents/canvasstore";
import { escapeCanvasWindow } from "@/app/view/agents/canvaswindow";
import { OTHER_TAB, windowTab } from "@/app/view/agents/canvaswindowmodel";
import { cockpitZoomAtom } from "@/app/view/agents/cockpitsessionstore";
import { registerCommentSend } from "@/app/view/agents/commentsend";
import { compareCwd, refreshCompare } from "@/app/view/agents/comparestore";
import { commentOnSelection } from "@/app/view/agents/diffcommentlayer";
import { filesSurfaceWidthAtom, historyCollapsedAtom } from "@/app/view/agents/difflayout";
import { gotoChange } from "@/app/view/agents/diffnav";
import { ignoreWsAtom, splitAvailableAtom, splitViewAtom } from "@/app/view/agents/diffoptions";
import { diffScopeAtom } from "@/app/view/agents/diffscopeatom";
import { docReviewAtom } from "@/app/view/agents/docreview";
import { filesStateAtom, reloadChanges } from "@/app/view/agents/filesstore";
import { treeModeAtom } from "@/app/view/agents/filetree";
import { graphOnAtom, historyFiltersAtom, historyScrollAtom, refreshHistory } from "@/app/view/agents/githistorystore";
import { NO_FILTERS } from "@/app/view/agents/historyquery";
import { judgeModeAtom, loadJudges, setJudgeMode } from "@/app/view/agents/judgestore";
import { railStateAtom, railVisibleAtom, terminalFullscreenAtom } from "@/app/view/agents/railstore";
import { pickerFlipAtom, viewModeAtom } from "@/app/view/agents/renderedmode";
import { activeReviewAtom, reviewMarksAtom } from "@/app/view/agents/reviewmarks";
import { renamingRowAtom } from "@/app/view/agents/rowrenameatom";
import { shellTaskPeekAtom } from "@/app/view/agents/shelltasksstore";
import { focusSubagentAtom } from "@/app/view/agents/subagentsstore";
import { transcriptNavAtom, transcriptPagerAtom } from "@/app/view/agents/transcriptcursorstore";
import { parseUnifiedDiff } from "@/app/view/agents/unifieddiff";
import { LIST_COLLAPSED_ROWS } from "@/app/view/agents/usageattribution";
import { usageLensAtom, usageListShownAtom, usageWorkItemAtom, usageWorkScopeAtom } from "@/app/view/agents/usagestore";
import { changesAtAtom, changesPatchAtom } from "@/app/view/agents/workspacechangesstore";
import { EMPTY_WORKSPACE, HUB_PANE } from "@/app/view/agents/workspacemodel";
import {
    closeWorkspaceTab,
    keyboardSideAtom,
    openWorkspaceTab,
    setKeyboardSide,
    setWorkspaceCollapsed,
    setWorkspaceExpanded,
    stepWorkspace,
    workspaceAtom,
} from "@/app/view/agents/workspacestore";
import { boardOwnsEscapeAtom, registerBoardEscape } from "@/app/view/boards/boardstore";
import { codePeekFocusedAtom, openPeekInCode } from "@/app/view/code/codepeekstore";
import { codeSearchModeAtom } from "@/app/view/code/codesearchstore";
import {
    caretWord,
    codeCursorAtom,
    codeIndexAtom,
    codeTreeFocusedAtom,
    codeViewModeAtom,
    findReferences,
    goToDefinition,
    startCreate,
} from "@/app/view/code/codestore";
import { autonomyPanelOpenAtom } from "@/app/view/jarvis/autonomyladder";
import { finalShotsViewerOpenAtom } from "@/app/view/jarvis/finalshotsstore";
import {
    briefGraphRecordAtom,
    chunkMoveAtom,
    graphPeekOpenAtom,
    openHubTab,
    setHubNarrow,
    trackerMenuAtom,
} from "@/app/view/jarvis/jarvisstore";
import { peekTarget } from "@/app/view/jarvis/openref";
import { itemKeyCommand } from "@/app/view/jarvis/peekitemmodel";
import { peekKeyCommand } from "@/app/view/jarvis/petpeekmodel";
import { petPeekOpenAtom } from "@/app/view/jarvis/petstore";
import { atom, type PrimitiveAtom } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    buildAgentBindings,
    buildCanvasWindowBindings,
    buildCockpitBindings,
    buildCodeBindings,
    buildFilesBindings,
    buildFinalShotsBindings,
    buildGlobalBindings,
    buildJarvisBindings,
    buildJarvisGraphBindings,
    buildListNavBindings,
    buildMemoryBindings,
    buildResMonBindings,
    buildSessionsBindings,
    buildSettingsBindings,
    closeTargetForDoubleCtrlC,
    ctrlCReachesSession,
} from "./bindings";
import { listNavAtom } from "./listnav";
import { availableBindings, matchBinding } from "./matcher";
import { LAYERS, TO_PAGE, type KeyContext, type Layer } from "./types";

// the tests never render the cockpit surface, and its component tree is most of this file's import time
vi.mock("@/app/view/agents/cockpitsurface", () => ({ CockpitSurface: () => null }));
// escapeCanvasWindow is all this file takes from canvaswindow.tsx; the pane it renders pulls in the transcript renderer
vi.mock("@/app/view/agents/canvaspane", () => ({ CanvasPane: () => null }));
vi.mock("@/app/view/jarvis/openref", async (orig) => ({
    ...(await orig<typeof import("@/app/view/jarvis/openref")>()),
    peekTarget: vi.fn(async () => ({ ok: true })),
}));

// the launch, diff-navigation and create-row functions reach for the backend and the mounted editor
vi.mock("@/app/cockpit/cockpit-actions", async (orig) => ({
    ...(await orig<typeof import("@/app/cockpit/cockpit-actions")>()),
    launchPiTab: vi.fn(async () => {}),
}));
vi.mock("@/app/view/agents/agentactions", async (orig) => ({
    ...(await orig<typeof import("@/app/view/agents/agentactions")>()),
    confirmCloseSession: vi.fn(),
}));
vi.mock("@/app/view/agents/brainstormsend", async (orig) => ({
    ...(await orig<typeof import("@/app/view/agents/brainstormsend")>()),
    sendBrainstorm: vi.fn(async () => {}),
    pickPart: vi.fn(async () => {}),
}));
// the real function, watched: with no editor mounted it declines on its own
vi.mock("@/app/view/agents/diffcommentlayer", async (orig) => {
    const mod = await orig<typeof import("@/app/view/agents/diffcommentlayer")>();
    return { ...mod, commentOnSelection: vi.fn(mod.commentOnSelection) };
});
vi.mock("@/app/view/agents/diffnav", async (orig) => ({
    ...(await orig<typeof import("@/app/view/agents/diffnav")>()),
    gotoChange: vi.fn(() => true),
}));
// r's three re-reads go to the backend; watched here so the test can tell which one ran
vi.mock("@/app/view/agents/comparestore", async (orig) => ({
    ...(await orig<typeof import("@/app/view/agents/comparestore")>()),
    refreshCompare: vi.fn(async () => {}),
    compareCwd: vi.fn(() => null),
}));
vi.mock("@/app/view/agents/githistorystore", async (orig) => ({
    ...(await orig<typeof import("@/app/view/agents/githistorystore")>()),
    refreshHistory: vi.fn(),
}));
vi.mock("@/app/view/agents/filesstore", async (orig) => ({
    ...(await orig<typeof import("@/app/view/agents/filesstore")>()),
    reloadChanges: vi.fn(async () => {}),
}));
vi.mock("@/app/view/code/codepeekstore", async (orig) => ({
    ...(await orig<typeof import("@/app/view/code/codepeekstore")>()),
    openPeekInCode: vi.fn(async () => {}),
}));
vi.mock("@/app/view/code/codestore", async (orig) => ({
    ...(await orig<typeof import("@/app/view/code/codestore")>()),
    startCreate: vi.fn(),
    caretWord: vi.fn(() => null),
    goToDefinition: vi.fn(async () => false),
    findReferences: vi.fn(async () => {}),
}));

// the canvas guards read the focused agent id from the model
const stubModel = (focusId?: string): any => ({
    focusIdAtom: atom<string | undefined>(focusId) as PrimitiveAtom<string | undefined>,
    terminalsAtom: atom([]),
    agentsAtom: atom<any[]>([]),
});

const ctx = (surface: SurfaceKey = "cockpit"): KeyContext => ({
    surface,
    editable: false,
    modalOpen: false,
    leader: null,
});

describe("layer placement", () => {
    // the plan's placement; an id named nowhere here belongs to one surface
    const PLACEMENT: [Layer, (string | RegExp)[]][] = [
        [
            "overlay",
            [
                /^final-shots:/,
                /^canvas-window:/,
                /^resmon:/,
                /^codepeek:/,
                "shelltask:close",
                /^shelltask:hold-/,
                "jarvis:close-tracker-menu",
                "overlay:escape-menu",
            ],
        ],
        [
            "pane",
            [
                /^pane:/,
                /^agent:changes-/,
                "agent:graph-lanes",
                /^agent:kickoff-option-/,
                "agent:brainstorm-back",
                /^agent:brainstorm-review-/,
                /^agent:brainstorm-option-/,
                "agent:brainstorm-window",
                "agent:canvas-prev",
                "agent:canvas-next",
                /^agent:canvas-list-/,
                /^agent:mark-/,
            ],
        ],
        [
            "view",
            [
                "subagent:back",
                "shelltask:back",
                /^transcript:/,
                /^agent:permission-choice-/,
                "agent:ask-submit",
                "agent:toggle-view",
                "agent:fullscreen",
                "agent:fullscreen-chord",
                "agent:view-chord",
                "agent:return-nav",
                "agent:insert",
                "cockpit:zoom-insert",
                "agent:canvas-open",
                "agent:canvas-close",
                "agent:brainstorm-open",
                "agent:brainstorm-close",
                "agent:judge-open",
                "agent:judge-close",
                "cockpit:zoom-back",
                "cockpit:zoom-open",
            ],
        ],
        ["global", [/^surface:/, /^go:/, "palette", "leader:enter", "new-agent", "launch:pi", "help"]],
    ];
    const placed = (id: string): Layer =>
        PLACEMENT.find(([, ids]) => ids.some((m) => (typeof m === "string" ? m === id : m.test(id))))?.[0] ?? "surface";

    it("puts every builder's binding in the layer the plan assigns", () => {
        const model = stubModel();
        const all = [
            ...buildGlobalBindings(model),
            ...buildListNavBindings(model),
            ...buildJarvisBindings(),
            ...buildCockpitBindings(),
            ...buildAgentBindings(model),
            ...buildSessionsBindings(),
            ...buildSettingsBindings(),
            ...buildFilesBindings(),
            ...buildCodeBindings(model),
            ...buildMemoryBindings(),
            ...buildFinalShotsBindings({ scenario() {}, shot() {}, zoom() {}, steps() {}, close() {} }),
            ...buildCanvasWindowBindings(() => {}),
            ...buildResMonBindings(model),
        ];
        expect(all.filter((b) => b.layer !== placed(b.id)).map((b) => `${b.id}: ${b.layer}`)).toEqual([]);
        // the default arm must not be the only one exercised
        expect(new Set(all.map((b) => b.layer))).toEqual(new Set(LAYERS));
    });
});

describe("closeTargetForDoubleCtrlC", () => {
    const agents = [
        { id: "agent-tab", name: "Agent", state: "working" },
        { id: "terminal-tab", name: "Terminal", state: "idle", kind: "terminal" },
    ] as any;

    it("closes a focused agent session (spec §5: double-Ctrl+C closes the agent)", () => {
        expect(closeTargetForDoubleCtrlC(agents, "agent-tab")).toEqual(agents[0]);
    });

    it("returns null (no close) when nothing is focused", () => {
        expect(closeTargetForDoubleCtrlC(agents, undefined)).toBeNull();
    });

    it("returns null when the focused id is not in the roster", () => {
        expect(closeTargetForDoubleCtrlC(agents, "gone")).toBeNull();
    });
});

describe("ctrlCReachesSession", () => {
    it("counts in the terminal", () => {
        expect(ctrlCReachesSession(true, true, false)).toBe(true);
    });

    it("counts anywhere on the surface while a brainstorm or canvas pane hides the terminal", () => {
        expect(ctrlCReachesSession(false, true, true)).toBe(true);
    });

    it("leaves a terminal-mode surface outside the terminal alone", () => {
        expect(ctrlCReachesSession(false, true, false)).toBe(false);
    });

    it("leaves focus outside the surface alone", () => {
        expect(ctrlCReachesSession(false, false, true)).toBe(false);
    });

    it("counts anywhere on the surface while the Rendered view hides the terminal", () => {
        expect(ctrlCReachesSession(false, true, false, true)).toBe(true);
    });

    it("leaves focus outside the surface alone while the Rendered view shows", () => {
        expect(ctrlCReachesSession(false, false, false, true)).toBe(false);
    });
});

describe("surface keys", () => {
    it("binds nothing to g r", () => {
        const model = { surfaceAtom: atom<SurfaceKey>("cockpit") } as any;
        expect(buildGlobalBindings(model).find((x) => x.keys === "g r")).toBeUndefined();
    });
});

describe("Escape back to the Cockpit", () => {
    const backHome = () =>
        buildGlobalBindings({ surfaceAtom: atom<SurfaceKey>("jarvis") } as any).find(
            (b) => b.id === "surface:back-home"
        )!;

    afterEach(() => globalStore.set(escapeMenusOpenAtom, 0));

    it("leaves a deep surface, but is not bound on the Cockpit itself", () => {
        globalStore.set(graphPeekOpenAtom, false);
        globalStore.set(autonomyPanelOpenAtom, false);
        const b = backHome();
        expect(b.keys).toBe("Escape");
        expect(b.when!(ctx("jarvis"))).toBe(true);
        expect(b.when!(ctx("cockpit"))).toBe(false);
        // Settings and Setup too; a field or a dialog on them keeps the key
        for (const surface of ["settings", "setup"] as const) {
            expect(b.when!(ctx(surface)), surface).toBe(true);
            expect(b.when!({ ...ctx(surface), editable: true }), surface).toBe(false);
            expect(b.when!({ ...ctx(surface), modalOpen: true }), surface).toBe(false);
        }
    });

    // an overlay that dismisses on Escape must also suppress this, or one press does both: closes the
    // overlay AND leaves the surface. The dispatcher runs on window capture, so the overlay cannot win
    // the key by registering its own handler — it has to be declared here.
    it("yields to whichever Jarvis overlay owns Escape", () => {
        const b = backHome();
        globalStore.set(graphPeekOpenAtom, true);
        expect(b.when!(ctx("jarvis"))).toBe(false);
        globalStore.set(graphPeekOpenAtom, false);
        globalStore.set(autonomyPanelOpenAtom, true);
        expect(b.when!(ctx("jarvis"))).toBe(false);
        globalStore.set(autonomyPanelOpenAtom, false);
        expect(b.when!(ctx("jarvis"))).toBe(true);
    });

    // the pet lives in window chrome, so unlike the two above its peek can be open on ANY deep surface
    it("yields to the pet's peek on every deep surface it can be open over", () => {
        const b = backHome();
        globalStore.set(petPeekOpenAtom, true);
        expect(b.when!(ctx("jarvis"))).toBe(false);
        expect(b.when!(ctx("files"))).toBe(false);
        expect(b.when!(ctx("usage"))).toBe(false);
        globalStore.set(petPeekOpenAtom, false);
        expect(b.when!(ctx("usage"))).toBe(true);
    });
});

// the open board owns Escape while Excalidraw has something to clear, the way compare does on Diff: one press
// clears it and stays, the next goes home
describe("Escape on the Boards surface", () => {
    const model = { surfaceAtom: atom<SurfaceKey>("boards") } as any;
    // the Escapes the key reaches: a lower layer's is shadowed
    const liveEscapes = (c: KeyContext) =>
        availableBindings(buildGlobalBindings(model), c)
            .filter((b) => b.keys === "Escape")
            .map((b) => b.id);
    let canvas: ReturnType<typeof registerBoardEscape> | null = null;

    afterEach(() => {
        canvas?.unregister();
        canvas = null;
        globalStore.set(boardOwnsEscapeAtom, false);
    });

    it("g w goes to Boards", () => {
        const b = buildGlobalBindings(model).find((x) => x.keys === "g w")!;
        expect(b.id).toBe("go:boards");
    });

    it("clears the canvas while it owns Escape, and goes home once it does not", () => {
        const boards = ctx("boards");
        expect(liveEscapes(boards)).toEqual(["surface:back-home"]);
        globalStore.set(boardOwnsEscapeAtom, true);
        expect(liveEscapes(boards)).toEqual(["boards:clear"]);
        const clear = vi.fn();
        canvas = registerBoardEscape(clear);
        canvas.setOwns(true);
        buildGlobalBindings(model)
            .find((b) => b.id === "boards:clear")!
            .run(boards);
        expect(clear).toHaveBeenCalledTimes(1);
    });

    it("lets the key through to the page when no canvas registered what clearing means", () => {
        globalStore.set(boardOwnsEscapeAtom, true);
        const run = buildGlobalBindings(model).find((b) => b.id === "boards:clear")!.run;
        expect(run(ctx("boards"))).toBe(TO_PAGE);
    });

    it("an owned Escape left set on Boards holds no other surface's Escape", () => {
        globalStore.set(boardOwnsEscapeAtom, true);
        globalStore.set(graphPeekOpenAtom, false);
        globalStore.set(autonomyPanelOpenAtom, false);
        expect(liveEscapes(ctx("jarvis"))).toEqual(["surface:back-home"]);
    });
});

describe("Escape on Usage's By work goes Back before it leaves", () => {
    const model = { surfaceAtom: atom<SurfaceKey>("usage") } as any;
    const find = (id: string) => buildGlobalBindings(model).find((b) => b.id === id)!;
    const usage = ctx("usage");
    const drill = (scope: string, item: { key: string; back: string } | null) => {
        globalStore.set(usageLensAtom, "work");
        globalStore.set(usageWorkScopeAtom, scope);
        globalStore.set(usageWorkItemAtom, item);
    };
    // the Escapes of the global set the key reaches in a context: a lower layer's is shadowed
    const liveEscapes = (c: KeyContext) =>
        availableBindings(buildGlobalBindings(model), c)
            .filter((b) => b.keys === "Escape")
            .map((b) => b.id);

    beforeEach(() => {
        globalStore.set(graphPeekOpenAtom, false);
        globalStore.set(autonomyPanelOpenAtom, false);
        globalStore.set(petPeekOpenAtom, false);
    });
    afterEach(() => {
        globalStore.set(usageLensAtom, "provider");
        globalStore.set(usageWorkScopeAtom, "all");
        globalStore.set(usageWorkItemAtom, null);
        globalStore.set(usageListShownAtom, LIST_COLLAPSED_ROWS);
        globalStore.set(escapeMenusOpenAtom, 0);
    });

    it("is labelled for the cheat sheet under Navigation", () => {
        const b = find("usage:back");
        expect(b.keys).toBe("Escape");
        expect(b.group).toBe("Navigation");
        expect(b.label).toBe("Back to the scope, else All usage");
    });

    it("takes Escape from an item, and back-home stands down", () => {
        drill("C:/work/arc", { key: "run:r1", back: "all" });
        expect(liveEscapes(usage)).toEqual(["usage:back"]);
    });

    it("takes Escape from a project or initiative scope", () => {
        drill("C:/work/arc", null);
        expect(liveEscapes(usage)).toEqual(["usage:back"]);
        drill("effort:e1", null);
        expect(liveEscapes(usage)).toEqual(["usage:back"]);
    });

    it("leaves Escape to back-home on All usage, on another lens, and on another surface", () => {
        drill("all", null);
        expect(liveEscapes(usage)).toEqual(["surface:back-home"]);
        drill("C:/work/arc", { key: "run:r1", back: "all" });
        globalStore.set(usageLensAtom, "provider");
        expect(liveEscapes(usage)).toEqual(["surface:back-home"]);
        globalStore.set(usageLensAtom, "work");
        expect(liveEscapes(ctx("files"))).toEqual(["surface:back-home"]);
    });

    it("stands down under an open escape menu and in a field, as back-home does", () => {
        drill("C:/work/arc", null);
        globalStore.set(escapeMenusOpenAtom, 1);
        expect(liveEscapes(usage)).toEqual(["overlay:escape-menu"]);
        globalStore.set(escapeMenusOpenAtom, 0);
        expect(liveEscapes({ ...usage, editable: true })).toEqual([]);
    });

    it("goes from an item Back to the scope it was opened from, with the list collapsed", () => {
        drill("C:/work/arc", { key: "session:claude:s1", back: "all" });
        globalStore.set(usageListShownAtom, 33);
        find("usage:back").run(usage);
        expect(globalStore.get(usageWorkScopeAtom)).toBe("all");
        expect(globalStore.get(usageWorkItemAtom)).toBeNull();
        expect(globalStore.get(usageListShownAtom)).toBe(LIST_COLLAPSED_ROWS);
    });

    it("goes from a project to All usage, then hands the next Escape to back-home", () => {
        drill("C:/work/arc", null);
        find("usage:back").run(usage);
        expect(globalStore.get(usageWorkScopeAtom)).toBe("all");
        expect(liveEscapes(usage)).toEqual(["surface:back-home"]);
    });
});

// the capture-phase dispatcher stops propagation when a binding runs, so useEscapeClose's bubble listener
// only sees Escape through overlay:escape-menu, which every lower layer's Escape yields to (the equivalence table's
// "escape menu" rows); an overlay-layer Escape beside it stands down itself
describe("Escape bindings yield to an open useEscapeClose menu", () => {
    const base = { editable: false, modalOpen: false, leader: null };
    const jarvisCtx: KeyContext = { ...base, surface: "jarvis" };

    afterEach(() => {
        globalStore.set(escapeMenusOpenAtom, 0);
        globalStore.set(trackerMenuAtom, null);
    });

    // arranges the state that makes the binding live, then shows the menu alone flips it off and back on
    const yields = (when: (ctx: KeyContext) => boolean, c: KeyContext) => {
        globalStore.set(escapeMenusOpenAtom, 0);
        expect(when(c)).toBe(true);
        globalStore.set(escapeMenusOpenAtom, 1);
        expect(when(c)).toBe(false);
        globalStore.set(escapeMenusOpenAtom, 0);
        expect(when(c)).toBe(true);
    };

    it("jarvis:close-tracker-menu", () => {
        globalStore.set(trackerMenuAtom, "menu-1");
        const b = buildJarvisBindings().find((x) => x.id === "jarvis:close-tracker-menu")!;
        yields(b.when!, jarvisCtx);
    });
});

describe("list-nav bindings", () => {
    const chanCtx: KeyContext = { surface: "jarvis", editable: false, modalOpen: false, leader: null };

    it("is inactive with no controller, when editable/modal, or on a mismatched surface", () => {
        globalStore.set(listNavAtom, null);
        const j = buildListNavBindings(stubModel()).find((b) => b.id === "list:next-j")!;
        expect(j.keys).toBe("j");
        expect(j.when!(chanCtx)).toBe(false); // no controller

        globalStore.set(listNavAtom, { surface: "jarvis", navigableIds: ["a", "b"], cursorId: "a", setCursor() {} });
        expect(j.when!(chanCtx)).toBe(true);
        expect(j.when!({ ...chanCtx, editable: true })).toBe(false);
        expect(j.when!({ ...chanCtx, modalOpen: true })).toBe(false);
        expect(j.when!({ ...chanCtx, surface: "usage" })).toBe(false); // controller is for jarvis
        globalStore.set(listNavAtom, null);
    });

    it("j/ArrowDown move forward and k/ArrowUp back via moveCursor (clamped, no wrap)", () => {
        const seen: string[] = [];
        globalStore.set(listNavAtom, {
            surface: "jarvis",
            navigableIds: ["a", "b", "c"],
            cursorId: "b",
            setCursor: (id) => seen.push(id),
        });
        const bindings = buildListNavBindings(stubModel());
        bindings.find((b) => b.id === "list:next-j")!.run(chanCtx);
        bindings.find((b) => b.id === "list:prev-k")!.run(chanCtx);
        bindings.find((b) => b.id === "list:next")!.run(chanCtx);
        bindings.find((b) => b.id === "list:prev")!.run(chanCtx);
        expect(seen).toEqual(["c", "a", "c", "a"]); // from "b": +1=c, -1=a, +1=c, -1=a
        globalStore.set(listNavAtom, null);
    });

    it("a move clamped at an end leaves the selected row alone", () => {
        const seen: string[] = [];
        globalStore.set(listNavAtom, {
            surface: "jarvis",
            navigableIds: ["a", "b"],
            cursorId: "a",
            setCursor: (id) => seen.push(id),
        });
        buildListNavBindings(stubModel())
            .find((b) => b.id === "list:prev-k")!
            .run(chanCtx);
        expect(seen).toEqual([]);
        globalStore.set(listNavAtom, null);
    });

    it("first press from an empty/absent cursor lands on the first id", () => {
        const seen: string[] = [];
        globalStore.set(listNavAtom, {
            surface: "jarvis",
            navigableIds: ["a", "b"],
            cursorId: undefined,
            setCursor: (id) => seen.push(id),
        });
        buildListNavBindings(stubModel())
            .find((b) => b.id === "list:next-j")!
            .run(chanCtx);
        expect(seen).toEqual(["a"]);
        globalStore.set(listNavAtom, null);
    });

    describe("list:peek", () => {
        const run = { kind: "run", runId: "r1" } as const;
        const publish = (peekTarget?: () => typeof run | null) =>
            globalStore.set(listNavAtom, {
                surface: "jarvis",
                navigableIds: ["a"],
                cursorId: "a",
                setCursor() {},
                peekTarget,
            });
        afterEach(() => {
            globalStore.set(listNavAtom, null);
            vi.mocked(peekTarget).mockClear();
        });

        it("is bound to Space and inactive without a peekTarget, when it returns null, in a field, or under a modal", () => {
            const model = stubModel();
            const b = buildListNavBindings(model).find((x) => x.id === "list:peek")!;
            expect(b.keys).toBe("Space");
            publish();
            expect(b.when!(chanCtx)).toBe(false);
            publish(() => null);
            expect(b.when!(chanCtx)).toBe(false);
            publish(() => run);
            expect(b.when!({ ...chanCtx, editable: true })).toBe(false);
            expect(b.when!({ ...chanCtx, modalOpen: true })).toBe(false);
            expect(b.when!(chanCtx)).toBe(true);
        });

        it("peeks the cursor row's target", () => {
            const model = stubModel();
            publish(() => run);
            const peek = buildListNavBindings(model).find((x) => x.id === "list:peek")!;
            peek.run(chanCtx);
            expect(peekTarget).toHaveBeenCalledWith(model, run);
        });
    });
});

describe("jarvis surface bindings", () => {
    const jarvisCtx: KeyContext = { surface: "jarvis", editable: false, modalOpen: false, leader: null };
    const byId = (id: string) => buildJarvisBindings().find((b) => b.id === id)!;

    // The Brief mounts no Stage, so it registers only the graph shortcut (buildJarvisGraphBindings).
    // Sharing one builder rather than re-declaring the key is what keeps the chord from drifting apart
    // between the two compositions.
    it("exposes the graph shortcut on its own, without the Stage-only keys", () => {
        const graphOnly = buildJarvisGraphBindings();
        expect(graphOnly.map((b) => b.id)).toEqual(["jarvis:graph-peek"]);
        const shared = graphOnly[0];
        const fromFull = byId("jarvis:graph-peek");
        expect(shared.keys).toBe(fromFull.keys);
        // the Stage-only keys act on panes the Brief does not have
        expect(graphOnly.some((b) => b.id === "jarvis:toggle-rail" || b.id === "jarvis:new-run")).toBe(false);
    });

    // the click-through bindings (+ Channel, the record band) and composer focus act on rendered DOM, so
    // only their guards are asserted here — this suite runs in node, and the surface has no render harness
    // (see docs: surface behaviour is checked over CDP, not jsdom).
    it("toggles the graph peek with Shift:g — distinct from the g leader, and live while the peek is open", () => {
        globalStore.set(graphPeekOpenAtom, false);
        const g = byId("jarvis:graph-peek");
        expect(g.keys).toBe("Shift:g");
        g.run(jarvisCtx);
        expect(globalStore.get(graphPeekOpenAtom)).toBe(true);
        expect(g.when!(jarvisCtx)).toBe(true); // its own toggle stays reachable behind the overlay
        g.run(jarvisCtx);
        expect(globalStore.get(graphPeekOpenAtom)).toBe(false);
    });

    // the Brief's map button opens the peek on a record; closing it with Shift+G must forget that record, or
    // the next bare Shift+G re-centres on a record the user has left
    it("clears the record the peek was opened on when Shift:g closes it", () => {
        globalStore.set(briefGraphRecordAtom, "task-418");
        globalStore.set(graphPeekOpenAtom, true);
        byId("jarvis:graph-peek").run(jarvisCtx);
        expect(globalStore.get(graphPeekOpenAtom)).toBe(false);
        expect(globalStore.get(briefGraphRecordAtom)).toBeNull();
    });

    it("suppresses the surface keys while the graph peek owns the surface", () => {
        globalStore.set(graphPeekOpenAtom, true);
        expect(byId("jarvis:new-run").when!(jarvisCtx)).toBe(false);
        globalStore.set(graphPeekOpenAtom, false);
        expect(byId("jarvis:new-run").when!(jarvisCtx)).toBe(true);
    });

    // the Brief's filter takes / the way the Diff history's does, on its own surface
    it("focuses the Brief filter with /", () => {
        globalStore.set(graphPeekOpenAtom, false);
        const f = byId("jarvis:filter");
        expect(f.keys).toBe("/");
        expect(f.when!(jarvisCtx)).toBe(true);
    });

    it("guards every key on the surface, the typing state and modals", () => {
        globalStore.set(graphPeekOpenAtom, false);
        for (const b of buildJarvisBindings()) {
            expect(b.when!({ ...jarvisCtx, surface: "cockpit" })).toBe(false);
            expect(b.when!({ ...jarvisCtx, modalOpen: true })).toBe(false);
            expect(b.when!({ ...jarvisCtx, editable: true })).toBe(false);
        }
    });
});

describe("subagent vs agent Escape", () => {
    it("routes Escape to subagent-back only while a subagent is focused, else to agent-back", () => {
        const bindings = buildAgentBindings(stubModel());
        const sub = bindings.find((b) => b.id === "subagent:back")!;
        expect(sub.keys).toBe("Escape");
        const agentCtx: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
        const reached = () =>
            availableBindings(bindings, agentCtx)
                .filter((b) => b.keys === "Escape")
                .map((b) => b.id);

        globalStore.set(focusSubagentAtom, { parentId: "p", agentId: "s" } as any);
        expect(reached()).toEqual(["subagent:back"]);
        sub.run(agentCtx);
        expect(globalStore.get(focusSubagentAtom)).toBeNull();

        // now that no subagent is focused, Escape falls to agent-back
        expect(reached()).toEqual(["agent:back"]);
    });

    // subagent:back is the one Escape on this surface that fires while a field has focus, so it is the
    // one that can steal Escape from an open rename box. Escape there means cancel the edit, and the
    // dispatcher runs on window capture — if this binding claims the key the input never sees it, and
    // the box commits on the following blur instead of discarding.
    it("yields Escape to an open row rename, even with a subagent focused", () => {
        const sub = buildAgentBindings(stubModel()).find((b) => b.id === "subagent:back")!;
        const editingCtx: KeyContext = { surface: "agent", editable: true, modalOpen: false, leader: null };
        globalStore.set(focusSubagentAtom, { parentId: "p", agentId: "s" } as any);

        expect(sub.when!(editingCtx)).toBe(true); // fires while editable — that is the whole problem
        globalStore.set(renamingRowAtom, "tab-1");
        expect(sub.when!(editingCtx)).toBe(false);

        globalStore.set(renamingRowAtom, null);
        expect(sub.when!(editingCtx)).toBe(true);
        globalStore.set(focusSubagentAtom, null);
    });
});

describe("shell task peek vs agent Escape", () => {
    it("routes Escape to shelltask-back only while a task's output peek is open, else to agent-back", () => {
        const bindings = buildAgentBindings(stubModel());
        const task = bindings.find((b) => b.id === "shelltask:back")!;
        expect(task.keys).toBe("Escape");
        const agentCtx: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
        const reached = () =>
            availableBindings(bindings, agentCtx)
                .filter((b) => b.keys === "Escape")
                .map((b) => b.id);

        globalStore.set(shellTaskPeekAtom, { parentId: "p", taskId: "t" });
        expect(reached()).toEqual(["shelltask:back"]);
        task.run(agentCtx);
        expect(globalStore.get(shellTaskPeekAtom)).toBeNull();

        expect(reached()).toEqual(["agent:back"]);
    });

    it("fires from the terminal's focus but yields to an open modal and an open row rename", () => {
        const task = buildAgentBindings(stubModel()).find((b) => b.id === "shelltask:back")!;
        const editingCtx: KeyContext = { surface: "agent", editable: true, modalOpen: false, leader: null };
        globalStore.set(shellTaskPeekAtom, { parentId: "p", taskId: "t" });

        expect(task.when!(editingCtx)).toBe(true);
        expect(task.when!({ ...editingCtx, modalOpen: true })).toBe(false);
        globalStore.set(renamingRowAtom, "tab-1");
        expect(task.when!(editingCtx)).toBe(false);

        globalStore.set(renamingRowAtom, null);
        globalStore.set(shellTaskPeekAtom, null);
    });
});

describe("code peek Enter and Escape", () => {
    const nav: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
    // the card's Monaco textarea counts as editable, and the terminal's does too
    const typing: KeyContext = { ...nav, editable: true };
    let model: any;
    const all = () => [...buildGlobalBindings(model), ...buildListNavBindings(model), ...buildAgentBindings(model)];
    // the bindings the key reaches: a lower layer's is shadowed
    const claiming = (key: string, c: KeyContext = nav) =>
        availableBindings(all(), c)
            .filter((b) => b.keys === key)
            .map((b) => b.id);

    beforeEach(() => {
        vi.stubGlobal("document", { activeElement: null, querySelector: () => null });
        model = {
            ...stubModel("a1"),
            surfaceAtom: atom<SurfaceKey>("agent"),
            agentsAtom: atom<any[]>([{ id: "a1", name: "Agent", blockId: "b1" }]),
        };
        vi.mocked(openPeekInCode).mockClear();
    });

    afterEach(() => {
        globalStore.set(codePeekFocusedAtom, false);
        globalStore.set(focusSubagentAtom, null);
        globalStore.set(shellTaskPeekAtom, null);
        globalStore.set(escapeMenusOpenAtom, 0);
        vi.unstubAllGlobals();
    });

    it("with focus inside the card, Escape closes the peek and Enter opens it in Code, whether or not a field holds focus", () => {
        globalStore.set(codePeekFocusedAtom, true);
        for (const c of [nav, typing]) {
            expect(claiming("Escape", c)).toEqual(["codepeek:close"]);
            expect(claiming("Enter", c)).toEqual(["codepeek:open"]);
        }
    });

    it("with focus in the terminal, neither key is the peek's, so Escape reaches the agent", () => {
        globalStore.set(codePeekFocusedAtom, false);
        const byId = (id: string) => all().find((b) => b.id === id)!;
        expect(byId("codepeek:close").when!(nav)).toBe(false);
        expect(byId("codepeek:close").when!(typing)).toBe(false);
        expect(byId("codepeek:open").when!(nav)).toBe(false);
        expect(byId("codepeek:open").when!(typing)).toBe(false);
        expect(claiming("Escape")).toEqual(["agent:back"]);
    });

    it("stands down on other surfaces, under a modal and under an open escape menu", () => {
        globalStore.set(codePeekFocusedAtom, true);
        const byId = (id: string) => all().find((b) => b.id === id)!;
        expect(byId("codepeek:close").when!({ ...nav, surface: "cockpit" })).toBe(false);
        expect(byId("codepeek:open").when!({ ...nav, surface: "cockpit" })).toBe(false);
        expect(byId("codepeek:close").when!({ ...nav, modalOpen: true })).toBe(false);
        expect(byId("codepeek:open").when!({ ...nav, modalOpen: true })).toBe(false);
        globalStore.set(escapeMenusOpenAtom, 1);
        expect(byId("codepeek:close").when!(nav)).toBe(false);
        expect(byId("codepeek:open").when!(nav)).toBe(true);
    });

    it("takes Escape from every other Agent Escape, even while a subagent or shell task peek is open", () => {
        globalStore.set(codePeekFocusedAtom, true);
        globalStore.set(focusSubagentAtom, { parentId: "a1", agentId: "s" } as any);
        expect(claiming("Escape")).toEqual(["codepeek:close"]);
        globalStore.set(focusSubagentAtom, null);
        globalStore.set(shellTaskPeekAtom, { parentId: "a1", taskId: "t" });
        expect(claiming("Escape")).toEqual(["codepeek:close"]);
        expect(claiming("Escape", typing)).toEqual(["codepeek:close"]);
    });

    it("takes Enter from the brainstorm review's open key", () => {
        const file: BrainstormFile = {
            v: 1,
            title: "Forecast",
            spec: "docs/spec.md",
            question: null,
            working: null,
            parts: [
                { id: "grain", title: "Forecast grain", state: "guess", was: "Daily.", body: "Hourly.", why: "q1" },
            ],
            history: [],
            done: true,
            check: {
                yours: [{ q: "Act on?", a: "event_count", into: ["grain"] }],
                calls: [],
                answered: [],
                touched: ["grain"],
            },
            run: null,
        };
        attachBrainstorm("a1", { topic: "forecast", cwd: "C:\\p" }, 0);
        updateBrainstorm("a1", (s) => ({ ...s, file }));
        setBrainstormMode("a1", "brainstorm", 1);
        try {
            expect(claiming("Enter")).toEqual(["agent:brainstorm-review-open"]);
            globalStore.set(codePeekFocusedAtom, true);
            expect(claiming("Enter")).toEqual(["codepeek:open"]);
        } finally {
            detachBrainstorm("a1");
        }
    });

    it("with focus inside a File tab's card, Escape keeps the tab and moves focus to the host, on the Agent surface and in the zoom", () => {
        globalStore.set(codePeekFocusedAtom, true);
        const host = { focus: vi.fn() };
        const hosts: string[] = [];
        vi.stubGlobal("document", {
            activeElement: { closest: (sel: string) => (sel === '[data-peek-variant="tab"]' ? {} : null) },
            querySelector: (sel: string) =>
                sel === "[data-cockpit-surface-wrap]" || sel === "[data-cockpit-surface]"
                    ? (hosts.push(sel), host)
                    : null,
        });
        const zoom: KeyContext = { ...nav, surface: "cockpit" };
        try {
            globalStore.set(cockpitZoomAtom, "a1");
            for (const c of [nav, typing, zoom]) {
                expect(claiming("Escape", c)).toEqual(["codepeek:leave-tab"]);
            }
            const leave = all().find((b) => b.id === "codepeek:leave-tab")!;
            leave.run(nav);
            leave.run(zoom);
            expect(hosts).toEqual(["[data-cockpit-surface-wrap]", "[data-cockpit-surface]"]);
            expect(host.focus).toHaveBeenCalledTimes(2);
            // the peek, and so its tab, stays
            expect(globalStore.get(codePeekFocusedAtom)).toBe(true);
        } finally {
            globalStore.set(cockpitZoomAtom, null);
        }
    });

    it("runs Open in Code for the focused agent's model, and Close clears the peek", () => {
        globalStore.set(codePeekFocusedAtom, true);
        const byId = (id: string) => all().find((b) => b.id === id)!;
        byId("codepeek:open").run(nav);
        expect(openPeekInCode).toHaveBeenCalledWith(model);
        byId("codepeek:close").run(nav);
        expect(globalStore.get(codePeekFocusedAtom)).toBe(false);
    });
});

describe("brainstorm pane Escape", () => {
    const nav: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
    const q = { n: 5, text: "Which layout?", part: "layout" };
    const asking: BrainstormFile = {
        v: 1,
        title: "On-call",
        spec: "",
        question: q,
        working: null,
        parts: [{ id: "layout", title: "Layout", state: "asked", body: "" }],
        history: [],
        done: false,
        check: null,
        run: null,
    };
    let model: any;
    const all = () => [...buildGlobalBindings(model), ...buildListNavBindings(model), ...buildAgentBindings(model)];
    const back = () => all().find((b) => b.id === "agent:brainstorm-back")!;
    // the Escapes the key reaches: a lower layer's is shadowed
    const claiming = (c: KeyContext = nav) =>
        availableBindings(all(), c)
            .filter((b) => b.keys === "Escape")
            .map((b) => b.id);
    const pane = () => {
        const s = getBrainstorm("a1")!;
        return { designOpen: s.designOpen };
    };

    beforeEach(() => {
        vi.stubGlobal("document", { activeElement: null });
        model = {
            ...stubModel("a1"),
            surfaceAtom: atom<SurfaceKey>("agent"),
            agentsAtom: atom<any[]>([{ id: "a1", name: "Agent", blockId: "b1" }]),
        };
        attachBrainstorm("a1", { topic: "oncall", cwd: "C:\\p" }, 0);
        updateBrainstorm("a1", (s) => ({ ...s, file: asking }));
        setBrainstormMode("a1", "brainstorm", 1);
    });

    afterEach(() => {
        detachBrainstorm("a1");
        detachCanvas("a1");
        globalStore.set(escapeMenusOpenAtom, 0);
        globalStore.set(focusSubagentAtom, null);
        globalStore.set(shellTaskPeekAtom, null);
        vi.unstubAllGlobals();
    });

    it("the history open over the question: Esc closes it, leaving the question showing", () => {
        openBrainstormHistory("a1", true);
        expect(claiming()).toEqual(["agent:brainstorm-back"]);
        back().run(nav);
        expect(getBrainstorm("a1")!.historyOpen).toBe(false);
        expect(pane()).toEqual({ designOpen: false });
        expect(claiming()).toEqual([]);
    });

    it("the design opened over the question: Esc goes back to the question, and is the only Escape claim", () => {
        openBrainstormDesign("a1", true);
        expect(claiming()).toEqual(["agent:brainstorm-back"]);
        back().run(nav);
        expect(pane()).toEqual({ designOpen: false });
        // the question is the top: nothing claims Esc there, as before
        expect(claiming()).toEqual([]);
    });

    it("the design opened with no question under it has no step back, a pending builder check's design included", () => {
        updateBrainstorm("a1", (s) => ({ ...s, file: { ...asking, question: null }, designOpen: true }));
        expect(back().when!(nav)).toBe(false);
        globalStore.set(model.agentsAtom, [
            { id: "a1", name: "Agent", blockId: "b1", builderCheck: { state: "reading", ts: 2 } },
        ]);
        expect(back().when!(nav)).toBe(false);
    });

    it("yields to a focused field, an open modal and an open escape menu", () => {
        openBrainstormDesign("a1", true);
        // the answer box, a row's edit or rename, the builder-check answer and the mark note are all fields
        expect(back().when!({ ...nav, editable: true })).toBe(false);
        expect(back().when!({ ...nav, modalOpen: true })).toBe(false);
        globalStore.set(escapeMenusOpenAtom, 1);
        expect(claiming()).toEqual(["overlay:escape-menu"]);
        globalStore.set(escapeMenusOpenAtom, 0);
        expect(claiming()).toEqual(["agent:brainstorm-back"]);
    });

    it("stands down in the terminal, and while a subagent or a shell task peek holds Escape", () => {
        openBrainstormDesign("a1", true);
        setBrainstormMode("a1", "terminal", 2);
        expect(back().when!(nav)).toBe(false);
        setBrainstormMode("a1", "brainstorm", 3);
        globalStore.set(focusSubagentAtom, { parentId: "a1", agentId: "s" } as any);
        expect(claiming()).toEqual(["subagent:back"]);
        globalStore.set(focusSubagentAtom, null);
        globalStore.set(shellTaskPeekAtom, { parentId: "a1", taskId: "t" });
        expect(claiming()).toEqual(["shelltask:back"]);
    });
});

describe("diff-surface history bindings", () => {
    const ctx = { surface: "files", editable: false, modalOpen: false } as KeyContext;
    const find = (id: string) => buildFilesBindings().find((b) => b.id === id)!;

    beforeEach(() => {
        globalStore.set(historyFiltersAtom, NO_FILTERS);
        globalStore.set(diffScopeAtom, null);
        globalStore.set(graphOnAtom, true);
    });

    it("toggles the graph on Shift+g — bare 'g' is the leader key", () => {
        const b = find("files:toggle-graph");
        expect(b.keys).toBe("Shift:g");
        expect(b.when?.(ctx)).toBe(true);
        b.run(ctx);
        expect(globalStore.get(graphOnAtom)).toBe(false);
    });

    it("does not claim the graph or filter keys while compare is on", () => {
        globalStore.set(diffScopeAtom, {
            repo: { origin: { kind: "agent", id: "a1" }, label: "a1" },
            range: { kind: "compare", base: "main", head: "feat", form: "mergebase", from: { kind: "working" } },
        });
        expect(find("files:toggle-graph").when?.(ctx)).toBe(false);
        expect(find("files:filter").when?.(ctx)).toBe(false);
    });

    it("offers clear-filters only when a filter is actually active", () => {
        expect(find("files:clear-filters").when?.(ctx)).toBe(false);
        globalStore.set(historyFiltersAtom, { author: "dana", path: "", text: "" });
        expect(find("files:clear-filters").when?.(ctx)).toBe(true);
    });

    // These two bindings reach for a real element. The suite runs in node with no DOM, so `document`
    // is stubbed per case rather than switching the whole file to jsdom for two lookups.
    afterEach(() => vi.unstubAllGlobals());

    it("passes the filter key through when the field is not on screen", () => {
        vi.stubGlobal("document", { querySelector: () => null });
        expect(find("files:filter").run(ctx)).toBe(false);
    });

    it("scrolls history to the top on the g g chord", () => {
        const container = { scrollTop: 800 };
        vi.stubGlobal("document", { querySelector: () => container });
        globalStore.set(historyScrollAtom, 800);
        const b = find("files:top");
        expect(b.keys).toBe("g g");
        b.run(ctx);
        expect(globalStore.get(historyScrollAtom)).toBe(0);
        expect(container.scrollTop).toBe(0);
    });

    // Unlike the history-only keys above, refresh is scoped to `on` — it must survive into compare,
    // which has no filter row or graph of its own but still shows changes that can go stale.
    it("stays live in compare — refresh is not gated by inHistory/inCompare", () => {
        const b = find("files:refresh");
        expect(b.keys).toBe("r");
        expect(b.when?.(ctx)).toBe(true);
        globalStore.set(diffScopeAtom, {
            repo: { origin: { kind: "agent", id: "a1" }, label: "a1" },
            range: { kind: "compare", base: "main", head: "feat", form: "mergebase", from: { kind: "working" } },
        });
        expect(b.when?.(ctx)).toBe(true);
    });

    it("c enters compare from history and changes the refs inside compare", () => {
        expect(find("files:compare").when?.(ctx)).toBe(true);
        expect(find("files:change-refs").when?.(ctx)).toBe(false);
        globalStore.set(diffScopeAtom, {
            repo: { origin: { kind: "agent", id: "a1" }, label: "a1" },
            range: { kind: "compare", base: "main", head: "feat", form: "mergebase", from: { kind: "working" } },
        });
        expect(find("files:compare").when?.(ctx)).toBe(false);
        expect(find("files:change-refs").when?.(ctx)).toBe(true);
        expect(find("files:change-refs").keys).toBe("c");
    });

    // Review Focus 5: with nothing open, or while typing in the history filter, v must reach the page
    it("v declines with no open file and is off while typing or under a modal", () => {
        globalStore.set(activeReviewAtom, null);
        const b = find("files:toggle-reviewed");
        expect(b.keys).toBe("v");
        expect(b.run(ctx)).toBe(false);
        expect(b.when?.(ctx)).toBe(true);
        expect(b.when?.({ ...ctx, editable: true })).toBe(false);
        expect(b.when?.({ ...ctx, modalOpen: true })).toBe(false);
    });

    it("change-refs declines the key when no ref chip is on screen", () => {
        globalStore.set(diffScopeAtom, {
            repo: { origin: { kind: "agent", id: "a1" }, label: "a1" },
            range: { kind: "compare", base: "main", head: "feat", form: "mergebase", from: { kind: "working" } },
        });
        vi.stubGlobal("document", { querySelector: () => null });
        expect(find("files:change-refs").run(ctx)).toBe(false);
    });
});

describe("command palette chord", () => {
    const build = () => {
        const model = {
            surfaceAtom: atom<SurfaceKey>("cockpit"),
            paletteOpenAtom: atom(false),
        } as any;
        return { model, b: buildGlobalBindings(model).find((x) => x.id === "palette")! };
    };

    it("is Ctrl+P with no `when`, so nothing else can claim the chord", () => {
        const { b } = build();
        expect(b.keys).toBe("Ctrl:p");
        // no guard at all: reachable from inside a text field, and an always-matching binding is
        // what stops WebView2's print dialog from taking the key on unhandled surfaces
        expect(b.when).toBeUndefined();
    });

    // one overlay on every surface; on Code it opens on the Files scope (palette-scope initialNav)
    it("opens the same search on Code as everywhere else", () => {
        for (const surface of ["cockpit", "code"] as const) {
            const { model, b } = build();
            b.run(ctx(surface));
            expect(globalStore.get(model.paletteOpenAtom)).toBe(true);
        }
    });

    it("toggles shut on a second press", () => {
        const { model, b } = build();
        b.run(ctx("code"));
        b.run(ctx("code"));
        expect(globalStore.get(model.paletteOpenAtom)).toBe(false);
    });
});

describe("code surface bindings", () => {
    const find = (id: string) => {
        const b = buildCodeBindings(stubModel()).find((x) => x.id === id);
        if (b == null) {
            throw new Error(`no binding ${id}`);
        }
        return b;
    };
    const code = ctx("code");

    beforeEach(() => {
        globalStore.set(codeSearchModeAtom, "files");
    });
    afterEach(() => vi.unstubAllGlobals());

    // Files have no chord of their own — the single global "palette" binding opens the search on its
    // Files scope here (see "command palette chord" above), so a chord here would be a second,
    // conflicting claim on the same key.
    it("owns no Ctrl+P of its own — the global search binding covers files", () => {
        expect(buildCodeBindings(stubModel()).find((b) => b.keys === "Ctrl:p")).toBeUndefined();
    });

    it("keeps bare-letter refresh out of the editor, while save survives it", () => {
        expect(find("code:refresh").when?.({ ...code, editable: true })).toBe(false);
        expect(find("code:save").when?.({ ...code, editable: true })).toBe(true);
    });

    // The inline name input sits inside the tree, so its focusin bubbles and leaves the tree
    // "focused". Without the !editable gate, Enter here runs tree-activate — it opens the cursor's
    // file and the create/rename never commits.
    it("stands the tree bindings down while the inline name input has focus", () => {
        globalStore.set(codeTreeFocusedAtom, true);
        const typing = { ...code, editable: true };
        for (const id of ["code:tree-activate", "code:new-file", "code:new-folder", "code:rename", "code:delete"]) {
            expect(find(id).when?.(typing), id).toBe(false);
        }
        expect(find("code:tree-activate").when?.(code)).toBe(true);
        globalStore.set(codeTreeFocusedAtom, false);
    });

    it("opens the collapsed sidebar before switching to Search", () => {
        const clicked = vi.fn();
        const focused = vi.fn();
        const opener = { classList: { contains: () => false }, click: clicked, focus: focused };
        vi.stubGlobal("document", { querySelector: vi.fn(() => opener) });
        vi.stubGlobal("window", { requestAnimationFrame: vi.fn() });

        find("code:search").run(code);

        expect(globalStore.get(codeSearchModeAtom)).toBe("search");
        expect(clicked).toHaveBeenCalledOnce();
        expect(focused).toHaveBeenCalledOnce();
    });

    // The pane focuses its input only when it mounts, and nothing remounts it when Search is already
    // the column's mode — so without this the chord from the editor leaves the caret in Monaco.
    it("puts the caret in the search input when Search is already showing", () => {
        const input = { focus: vi.fn(), select: vi.fn() };
        const querySelector = vi.fn((selector: string) => (selector.includes("data-code-search-input") ? input : null));
        vi.stubGlobal("document", { querySelector });
        vi.stubGlobal("window", { requestAnimationFrame: (callback: () => void) => callback() });
        globalStore.set(codeSearchModeAtom, "search");

        find("code:search").run(code);

        expect(input.focus).toHaveBeenCalledOnce();
        expect(input.select).toHaveBeenCalledOnce();
    });

    it("focuses the reachable opener instead of the hidden tree while collapsed", () => {
        const treeFocus = vi.fn();
        const tree = { closest: vi.fn(() => null), focus: treeFocus };
        const openerFocus = vi.fn();
        const opener = { classList: { contains: () => false }, click: vi.fn(), focus: openerFocus };
        const querySelector = vi.fn((selector: string) => (selector.includes("Expand Code sidebar") ? opener : tree));
        vi.stubGlobal("document", { querySelector });
        vi.stubGlobal("window", { requestAnimationFrame: (callback: () => void) => callback() });

        find("code:focus-tree").run(code);

        expect(openerFocus).toHaveBeenCalledOnce();
        expect(treeFocus).toHaveBeenCalledOnce();
    });
});

describe("leader reachability and the fullscreen chord", () => {
    const model = stubModel();
    const inTerm: KeyContext = { surface: "agent", editable: true, modalOpen: false, leader: null };
    const inTermLeader: KeyContext = { ...inTerm, leader: "g" };

    it("registers a documentation-only leader:enter binding on the alias chord", () => {
        const b = buildGlobalBindings(model).find((x) => x.id === "leader:enter")!;
        expect(b).toBeDefined();
        expect(b.keys).toBe("Ctrl:g");
        // documentation only — the matcher performs leader entry, so this must never consume the key
        expect(b.run(inTerm)).toBe(false);
    });

    it("leader:enter is advertised while the terminal holds focus", () => {
        const b = buildGlobalBindings(model).find((x) => x.id === "leader:enter")!;
        expect(b.when?.(inTerm) ?? true).toBe(true);
    });

    it("names every Setup tab on the . leader entry", () => {
        const go = buildGlobalBindings(model).find((x) => x.id === "go:setup")!;
        expect(go.keys).toBe("g .");
        expect(go.label).toBe("Setup (instructions, skills, memory)");
    });

    it("surface teleports are dormant in the terminal but live under the leader", () => {
        const go = buildGlobalBindings(model).find((x) => x.id === "go:agent")!;
        expect(go.when!(inTerm)).toBe(false);
        expect(go.when!(inTermLeader)).toBe(true);
    });

    it("the details rail is dormant in the terminal but live under the leader", () => {
        const rail = buildAgentBindings(model).find((x) => x.id === "agent:toggle-rail")!;
        expect(rail.when!(inTerm)).toBe(false);
        expect(rail.when!(inTermLeader)).toBe(true);
    });

    it("Escape-keyed navigation stays dormant in BOTH postures (the matcher owns Escape)", () => {
        const back = buildAgentBindings(model).find((x) => x.id === "agent:back")!;
        expect(back.when!(inTerm)).toBe(false);
        expect(back.when!(inTermLeader)).toBe(false);
    });

    it("F11 toggles fullscreen and is live while the terminal holds focus", () => {
        const b = buildAgentBindings(model).find((x) => x.id === "agent:fullscreen-chord")!;
        expect(b.keys).toBe("F11");
        expect(b.when!(inTerm)).toBe(true);
        expect(b.when!({ ...inTerm, surface: "cockpit" })).toBe(false);
    });
});

describe("agent:review", () => {
    const reviewAsk = {
        askId: "a1",
        questions: [
            { header: "Plan review", question: "/r/plan.md\n- one", options: [{ label: "Accept all and proceed" }] },
        ],
    };
    const plainAsk = { askId: "a2", questions: [{ header: "Flake fix", question: "Retry?", options: [] }] };
    const modelFocusing = (id: string) =>
        ({
            focusIdAtom: atom<string>(id),
            agentsAtom: atom([
                { id: "lead", state: "asking", ask: reviewAsk },
                { id: "worker", state: "asking", ask: plainAsk },
            ]),
        }) as any;
    const review = (model: any) => buildAgentBindings(model).find((b) => b.id === "agent:review")!;

    afterEach(() => globalStore.set(docReviewAtom, null));

    it("is r on the Agent surface, off while typing", () => {
        const b = review(modelFocusing("lead"));
        expect(b.keys).toBe("r");
        expect(b.when!(ctx("agent"))).toBe(true);
        expect(b.when!({ ...ctx("agent"), editable: true })).toBe(false);
        expect(b.when!(ctx("cockpit"))).toBe(false);
    });

    it("opens the focused agent's doc review", () => {
        expect(review(modelFocusing("lead")).run(ctx("agent"))).not.toBe(false);
        expect(globalStore.get(docReviewAtom)).toBe("lead");
    });

    it("lets the key pass when the focused agent's ask is not a doc review", () => {
        expect(review(modelFocusing("worker")).run(ctx("agent"))).toBe(false);
        expect(globalStore.get(docReviewAtom)).toBeNull();
    });
});

// remote callers (wsh ui do) must get the user's confirmation for these; the keyboard still runs them directly
describe("destructive bindings", () => {
    it("flags the irreversible actions that do not confirm on their own", () => {
        expect(buildCodeBindings(stubModel()).find((b) => b.id === "code:save")?.destructive).toBe(true);
    });

    it("leaves actions that confirm themselves, or can be undone, unflagged", () => {
        expect(buildCodeBindings(stubModel()).find((b) => b.id === "code:delete")?.destructive).toBeUndefined();
    });
});

describe("agent canvas mode keys", () => {
    const nav: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
    const inTerm: KeyContext = { ...nav, editable: true };
    let model: any;
    const all = () => [...buildGlobalBindings(model), ...buildAgentBindings(model)];
    const find = (id: string) => all().find((b) => b.id === id)!;
    const active = (id: string, c: KeyContext = nav) => find(id).when!(c);

    beforeEach(() => {
        model = {
            ...stubModel("a1"),
            surfaceAtom: atom<SurfaceKey>("agent"),
            agentsAtom: atom<any[]>([{ id: "a1", name: "Agent", blockId: "b1" }]),
        };
        attachCanvas("a1", { topic: "t", dir: "C:\\p\\.superpowers\\design\\t", projectDir: "C:\\p" }, 0);
        updateCanvas("a1", (s) => ({
            ...s,
            status: "ready",
            boards: [
                { name: "Main.dc.html", x: 0, y: 0, w: 1440, h: 900 },
                { name: "States.dc.html", x: 0, y: 0, w: 1440, h: 900 },
            ],
        }));
    });

    afterEach(() => {
        detachCanvas("a1");
    });

    it("c opens the canvas from the nav, not with no canvas or from inside the terminal", () => {
        expect(active("agent:canvas-open")).toBe(true);
        expect(active("agent:canvas-open", inTerm)).toBe(false);
        detachCanvas("a1");
        expect(active("agent:canvas-open")).toBe(false);
    });

    it("running c switches the focused agent to canvas mode", () => {
        find("agent:canvas-open").run(nav);
        expect(getCanvas("a1")!.mode).toBe("canvas");
    });

    it("Ctrl+Shift+B stands down for an agent that cannot render, though it has a canvas, and under a modal", () => {
        expect(find("agent:view-chord").keys).toBe("Ctrl:Shift:b");
        expect(active("agent:view-chord", inTerm)).toBe(false);
        expect(active("agent:view-chord")).toBe(false);
        globalStore.set(model.agentsAtom, [{ id: "a1", name: "Agent", blockId: "b1", agent: "claude", kind: "agent" }]);
        expect(active("agent:view-chord", inTerm)).toBe(true);
        expect(active("agent:view-chord", { ...inTerm, modalOpen: true })).toBe(false);
    });

    it("Ctrl+Shift+B flips a renderable agent under its canvas center, which is still shown on the way back", () => {
        globalStore.set(model.agentsAtom, [{ id: "a1", name: "Agent", blockId: "b1", agent: "claude", kind: "agent" }]);
        globalStore.set(viewModeAtom("a1"), "terminal");
        setCanvasMode("a1", "canvas", 1);
        find("agent:view-chord").run(inTerm);
        expect(globalStore.get(viewModeAtom("a1"))).toBe("rendered");
        expect(globalStore.get(workspaceAtom("a1")).tabs).toEqual([]);
        find("agent:view-chord").run(inTerm);
        expect(globalStore.get(viewModeAtom("a1"))).toBe("terminal");
        expect(getCanvas("a1")!.mode).toBe("canvas");
    });

    it("Ctrl+Shift+B flips a renderable agent with no pane between Terminal and Rendered, from either side", () => {
        detachCanvas("a1");
        globalStore.set(model.agentsAtom, [{ id: "a1", name: "Agent", blockId: "b1", agent: "claude", kind: "agent" }]);
        globalStore.set(viewModeAtom("a1"), "terminal");
        expect(active("agent:view-chord", inTerm)).toBe(true);
        find("agent:view-chord").run(inTerm);
        expect(globalStore.get(viewModeAtom("a1"))).toBe("rendered");
        find("agent:view-chord").run(inTerm);
        expect(globalStore.get(viewModeAtom("a1"))).toBe("terminal");
    });

    it("v flips the view under the canvas center as the chord does, and stays off in a field", () => {
        globalStore.set(model.agentsAtom, [{ id: "a1", name: "Agent", blockId: "b1", agent: "claude", kind: "agent" }]);
        globalStore.set(viewModeAtom("a1"), "terminal");
        setCanvasMode("a1", "canvas", 1);
        expect(active("agent:toggle-view", inTerm)).toBe(false);
        expect(active("agent:toggle-view")).toBe(true);
        find("agent:toggle-view").run(nav);
        expect(globalStore.get(viewModeAtom("a1"))).toBe("rendered");
        expect(getCanvas("a1")!.mode).toBe("canvas");
    });

    it("in canvas mode: c, [ ], m and the agent switches are live; the surface, rail, fullscreen and back keys stand down", () => {
        setCanvasMode("a1", "canvas", 1);
        for (const id of [
            "agent:canvas-close",
            "agent:canvas-prev",
            "agent:canvas-next",
            "agent:mark-start",
            "agent:prev-k",
            "agent:next-j",
            "cycle-agent-next",
            "cycle-agent-prev",
        ]) {
            expect(active(id), id).toBe(true);
        }
        expect(active("agent:canvas-open")).toBe(false);
        expect(active("agent:mark-stop")).toBe(false);
        for (const id of ["agent:toggle-rail", "agent:fullscreen", "agent:fullscreen-chord", "agent:back"]) {
            expect(active(id), id).toBe(false);
        }
    });

    it("board keys wait for the board to load", () => {
        setCanvasMode("a1", "canvas", 1);
        updateCanvas("a1", (s) => ({ ...s, status: "probing" }));
        expect(active("agent:canvas-next")).toBe(false);
        expect(active("agent:mark-start")).toBe(false);
        expect(active("agent:canvas-close")).toBe(true);
    });

    it("while marking: m stops marking, and the board keys and m-to-mark stand down", () => {
        setCanvasMode("a1", "canvas", 1);
        setMarking("a1", true);
        expect(active("agent:mark-stop")).toBe(true);
        expect(active("agent:mark-start")).toBe(false);
        expect(active("agent:canvas-prev")).toBe(false);
        expect(active("agent:canvas-next")).toBe(false);
        expect(active("agent:canvas-close")).toBe(true);
        find("agent:mark-stop").run(nav);
        expect(getCanvas("a1")!.marking).toBe(false);
    });

    it("] steps to the next board", () => {
        setCanvasMode("a1", "canvas", 1);
        find("agent:canvas-next").run(nav);
        expect(getCanvas("a1")!.board).toBe("States.dc.html");
        find("agent:canvas-prev").run(nav);
        expect(getCanvas("a1")!.board).toBe("Main.dc.html");
    });

    it("m starts marking on a loaded board", () => {
        setCanvasMode("a1", "canvas", 1);
        find("agent:mark-start").run(nav);
        expect(getCanvas("a1")!.marking).toBe(true);
    });

    it("c from canvas mode goes back to the terminal", () => {
        setCanvasMode("a1", "canvas", 1);
        find("agent:canvas-close").run(nav);
        expect(getCanvas("a1")!.mode).toBe("terminal");
    });

    it("another focused agent without canvas mode keeps its keys", () => {
        setCanvasMode("a1", "canvas", 1);
        globalStore.set(model.focusIdAtom, "a2");
        expect(active("agent:toggle-rail")).toBe(true);
        expect(active("agent:canvas-close")).toBe(false);
        expect(getCanvas("a1")!.mode).toBe("canvas");
    });
});

describe("Ctrl+Shift+B and Shift+J with a judge", () => {
    const inTerm: KeyContext = { surface: "agent", editable: true, modalOpen: false, leader: null };
    const off: KeyContext = { ...inTerm, editable: false };
    let seq = 0;
    let id = "";
    let model: any;
    const chord = () => buildAgentBindings(model).find((b) => b.id === "agent:view-chord")!;
    const key = (bid: string) => buildAgentBindings(model).find((b) => b.id === bid)!;
    const judged: JudgeRecord = {
        id: "j1",
        session: "s1",
        blockid: "b1",
        askedts: 1,
        judgedts: 1,
        judgeduuid: "u",
        judgedtext: "t",
        subject: "t",
        cuttokens: 1,
        state: "done",
        startedts: 1,
        model: "opus",
    };
    const brainstorm = () => attachBrainstorm(id, { topic: "bs", cwd: "/p" }, 0);
    const canvas = () => attachCanvas(id, { topic: "t", dir: "/p/.superpowers/design/t", projectDir: "/p" }, 0);

    beforeEach(async () => {
        id = `jc-${++seq}`;
        model = {
            ...stubModel(id),
            surfaceAtom: atom<SurfaceKey>("agent"),
            agentsAtom: atom<any[]>([{ id, name: "Agent", blockId: "b1", agent: "claude", kind: "agent" }]),
        };
        vi.spyOn(RpcApi, "JudgeListCommand").mockResolvedValue([judged]);
        await loadJudges(model, id, "b1");
    });

    afterEach(() => {
        detachBrainstorm(id);
        detachCanvas(id);
        vi.restoreAllMocks();
    });

    it("flips the Judge view's Terminal to Rendered and back, the Judge view still on and the brainstorm's center off", () => {
        globalStore.set(viewModeAtom(id), "terminal");
        brainstorm();
        setJudgeMode(id, "judge");
        expect(chord().when!(inTerm)).toBe(true);
        chord().run(inTerm);
        expect(globalStore.get(viewModeAtom(id))).toBe("rendered");
        expect(globalStore.get(workspaceAtom(id)).tabs).toEqual([]);
        chord().run(inTerm);
        expect(globalStore.get(viewModeAtom(id))).toBe("terminal");
        expect(globalStore.get(judgeModeAtom(id))).toBe("judge");
        expect(getBrainstorm(id)!.mode).toBe("terminal");
    });

    it("flips Rendered with the Judge tab shown to Terminal and back, the tab still shown", () => {
        globalStore.set(viewModeAtom(id), "rendered");
        canvas();
        openWorkspaceTab(id, { kind: "judge" });
        chord().run(inTerm);
        expect(globalStore.get(viewModeAtom(id))).toBe("terminal");
        expect(paneShown(model, id)).toBeNull();
        chord().run(inTerm);
        expect(paneShown(model, id)).toBe("judge");
        expect(globalStore.get(workspaceAtom(id)).tabs.map((t) => t.kind)).toEqual(["judge"]);
    });

    it("Shift+J in Terminal shows the Judge view over a shown brainstorm, then closes it back to the terminal", () => {
        globalStore.set(viewModeAtom(id), "terminal");
        brainstorm();
        setBrainstormMode(id, "brainstorm", 1);
        expect(paneShown(model, id)).toBe("brainstorm");
        expect(key("agent:judge-open").keys).toBe("Shift:j");
        expect(key("agent:judge-open").when!(off)).toBe(true);
        expect(key("agent:judge-close").when!(off)).toBe(false);
        key("agent:judge-open").run(off);
        expect(paneShown(model, id)).toBe("judge");
        expect(key("agent:judge-open").when!(off)).toBe(false);
        expect(key("agent:judge-close").when!(off)).toBe(true);
        key("agent:judge-close").run(off);
        expect(globalStore.get(judgeModeAtom(id))).toBe("terminal");
        expect(globalStore.get(viewModeAtom(id))).toBe("terminal");
    });

    it("Shift+J in Rendered opens the Judge tab active and closes it, the view staying Rendered", () => {
        globalStore.set(viewModeAtom(id), "rendered");
        key("agent:judge-open").run(off);
        expect(globalStore.get(workspaceAtom(id)).active).toBe("judge");
        expect(paneShown(model, id)).toBe("judge");
        key("agent:judge-close").run(off);
        expect(globalStore.get(workspaceAtom(id)).tabs).toEqual([]);
        expect(globalStore.get(viewModeAtom(id))).toBe("rendered");
    });

    it("Shift+J stands down in a field", () => {
        globalStore.set(viewModeAtom(id), "terminal");
        expect(key("agent:judge-open").when!(inTerm)).toBe(false);
        setJudgeMode(id, "judge");
        expect(key("agent:judge-close").when!(inTerm)).toBe(false);
    });
});

describe("final shots viewer bindings", () => {
    afterEach(() => globalStore.set(finalShotsViewerOpenAtom, false));

    function build() {
        const calls: string[] = [];
        const bindings = buildFinalShotsBindings({
            scenario: (d) => calls.push(`scenario ${d}`),
            shot: (d) => calls.push(`shot ${d}`),
            zoom: () => calls.push("zoom"),
            steps: () => calls.push("steps"),
            close: () => calls.push("close"),
        });
        return { bindings, calls };
    }

    it("maps the arrows, z, s and Escape onto their handlers", () => {
        const { bindings, calls } = build();
        const byKey = new Map(bindings.map((b) => [b.keys, b]));
        for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "z", "s", "Escape"]) {
            byKey.get(key)!.run(ctx("jarvis"));
        }
        expect(calls).toEqual(["scenario -1", "scenario 1", "shot -1", "shot 1", "zoom", "steps", "close"]);
        expect(bindings).toHaveLength(7);
    });

    it("is active only while the viewer is open, whatever the context says", () => {
        const { bindings } = build();
        expect(bindings.some((b) => b.when!(ctx("jarvis")))).toBe(false);
        globalStore.set(finalShotsViewerOpenAtom, true);
        expect(bindings.every((b) => b.when!({ ...ctx("jarvis"), modalOpen: true }))).toBe(true);
    });
});

// The canvas window counts as a modal (deriveKeyContext), so its keys are live with modalOpen and the surface's
// stand down under it
describe("canvas window bindings", () => {
    const key = (k: string) =>
        ({ key: k, code: "", control: false, shift: false, cmd: false, option: false, meta: false, alt: false }) as any;
    const under: KeyContext = { surface: "agent", editable: false, modalOpen: true, leader: null };
    const inNote: KeyContext = { ...under, editable: true };
    const MARK = { x: 10, y: 10, w: 40, h: 40, note: "" };
    let model: any;
    const all = () => [
        ...buildGlobalBindings(model),
        ...buildListNavBindings(model),
        ...buildAgentBindings(model),
        ...buildCanvasWindowBindings(escapeCanvasWindow),
    ];
    const claim = (k: string, c: KeyContext = under) => {
        const r = matchBinding(key(k), c, all());
        return r.kind === "run" ? r.candidates[0] : null;
    };
    const press = (k: string, c: KeyContext = under) => {
        const b = claim(k, c);
        expect(b, k).not.toBeNull();
        b!.run(c);
    };

    beforeEach(() => {
        model = {
            ...stubModel("a1"),
            surfaceAtom: atom<SurfaceKey>("agent"),
            agentsAtom: atom<any[]>([{ id: "a1", name: "Agent", blockId: "b1" }]),
        };
        attachCanvas("a1", { topic: "t", dir: "/p/.superpowers/design/t", projectDir: "/p" }, 0);
        updateCanvas("a1", (s) => ({
            ...s,
            status: "ready",
            boards: [
                { name: "Main.dc.html", x: 0, y: 0, w: 1440, h: 900 },
                { name: "States.dc.html", x: 0, y: 0, w: 1440, h: 900 },
            ],
        }));
        openCanvasWindow("a1", { board: "Main.dc.html" });
    });

    afterEach(() => {
        detachCanvas("a1");
        detachBrainstorm("a1");
    });

    it("one Esc drops a drawn mark and keeps the window open; the next closes it", () => {
        setMarking("a1", true);
        setMark("a1", MARK);
        press("Escape");
        expect(globalStore.get(canvasWindowAtom)).toBe("a1");
        expect(getCanvas("a1")).toMatchObject({ marking: true, mark: null });
        press("Escape");
        expect(globalStore.get(canvasWindowAtom)).toBeNull();
        expect(getCanvas("a1")!.marking).toBe(false);
    });

    it("leaves Esc in the focused note to the note, which drops the mark itself", () => {
        setMarking("a1", true);
        setMark("a1", MARK);
        expect(claim("Escape", inNote)).toBeNull();
        expect(["m", "[", "]"].map((k) => claim(k, inNote))).toEqual([null, null, null]);
    });

    const tab = () => windowTab(canvasWindowScope()!, getCanvas("a1")!);

    it("m toggles marking, and [ ] step the tabs, wrapping, with no All among them", () => {
        press("m");
        expect(getCanvas("a1")!.marking).toBe(true);
        press("m");
        expect(getCanvas("a1")!.marking).toBe(false);
        press("]");
        expect(tab()).toBe("States.dc.html");
        press("]");
        expect(tab()).toBe("Main.dc.html");
        press("[");
        expect(tab()).toBe("States.dc.html");
    });

    // the brainstorm drawing on this canvas, asking which of Main and States
    const askOnCanvas = () => {
        attachBrainstorm("a1", { topic: "lag", cwd: "/p" }, 0);
        updateBrainstorm("a1", (s) => ({
            ...s,
            file: {
                v: 1,
                title: "Lag",
                spec: "",
                canvas: "t",
                question: {
                    n: 2,
                    text: "Which layout?",
                    part: "layout",
                    options: [
                        { label: "Main", detail: "", boards: ["Main.dc.html"] },
                        { label: "States", detail: "", boards: ["States.dc.html"] },
                    ],
                },
                working: null,
                parts: [],
                history: [],
                done: false,
                check: null,
                run: null,
            },
        }));
    };

    it("on a question, [ ] walk its tabs and Other mockups, and a digit shows its answer's tab", () => {
        updateCanvas("a1", (s) => ({
            ...s,
            boards: [...s.boards, { name: "X.dc.html", x: 0, y: 0, w: 1440, h: 900 }],
        }));
        askOnCanvas();
        openCanvasWindow("a1", { board: "Main.dc.html" });
        press("]");
        expect(tab()).toBe("States.dc.html");
        press("]");
        expect(tab()).toBe(OTHER_TAB);
        press("]");
        expect(tab()).toBe("Main.dc.html");
        press("[");
        expect(tab()).toBe(OTHER_TAB);
        press("2");
        expect(tab()).toBe("States.dc.html");
        press("1");
        expect(tab()).toBe("Main.dc.html");
    });

    it("m stands down on the Other mockups grid, which shows no one board to mark", () => {
        const extra = ["X", "Y"].map((n) => ({ name: `${n}.dc.html`, x: 0, y: 0, w: 1440, h: 900 }));
        updateCanvas("a1", (s) => ({ ...s, boards: [...s.boards, ...extra] }));
        askOnCanvas();
        openCanvasWindow("a1", { board: "States.dc.html" });
        press("]");
        expect(getCanvas("a1")!.all).toBe(true);
        expect(claim("m")).toBeNull();
    });

    it("with no question open, a digit shows the mockup in that tab", () => {
        press("2");
        expect(tab()).toBe("States.dc.html");
        press("1");
        expect(tab()).toBe("Main.dc.html");
    });

    it("[ ] stand down while marking, and m does nothing while the canvas is not served", () => {
        setMarking("a1", true);
        expect([claim("["), claim("]")]).toEqual([null, null]);
        setMarking("a1", false);
        updateCanvas("a1", (s) => ({ ...s, status: "server-down" }));
        expect(claim("m")).toBeNull();
    });

    it("the agent keys do nothing underneath it", () => {
        for (const k of ["j", "k", "d", "c", "ArrowDown", "ArrowUp"]) {
            expect(claim(k)?.id ?? null, k).toBeNull();
        }
    });

    it("no two live bindings share a key, in any marking state", () => {
        const check = (c: KeyContext) => {
            const seen = new Map<string, string>();
            for (const b of all().filter((x) => (x.when ? x.when(c) : true))) {
                expect(seen.get(b.keys), `${b.keys}: ${b.id}`).toBeUndefined();
                seen.set(b.keys, b.id);
            }
        };
        for (const asked of [false, true]) {
            if (asked) {
                askOnCanvas();
                openCanvasWindow("a1", { board: "Main.dc.html" });
            }
            for (const marking of [false, true]) {
                setMarking("a1", marking);
                for (const c of [under, inNote, { ...under, leader: "g" }]) {
                    check(c);
                }
            }
        }
    });

    it("stands down once closed, and on another surface", () => {
        const window = buildCanvasWindowBindings(escapeCanvasWindow);
        expect(window.some((b) => b.when!({ ...under, surface: "jarvis" }))).toBe(false);
        globalStore.set(canvasWindowAtom, null);
        expect(window.some((b) => b.when!(under))).toBe(false);
    });
});

// The avatar popup handles its own keys on the panel, but the dispatcher runs on window capture and stops any
// key it claims, so a surface binding live under the popup would take the key from it.
describe("the open avatar popup keeps its keys on every surface", () => {
    const POPUP_KEYS = ["j", "k", "ArrowDown", "ArrowUp", "Enter", " ", "/", "Escape", "Backspace"];
    const key = (k: string) =>
        ({ key: k, code: "", control: false, shift: false, cmd: false, option: false, meta: false, alt: false }) as any;

    afterEach(() => globalStore.set(petPeekOpenAtom, false));

    it("lists only keys the popup acts on", () => {
        for (const k of POPUP_KEYS) {
            expect(peekKeyCommand(k) ?? itemKeyCommand(k), k).not.toBeNull();
        }
    });

    it("leaves every popup key unclaimed, from the panel and from its composer", () => {
        const model = stubModel("agent-tab");
        const all = [
            ...buildGlobalBindings(model),
            ...buildListNavBindings(model),
            ...buildCockpitBindings(),
            ...buildAgentBindings(model),
            ...buildFilesBindings(),
            ...buildCodeBindings(stubModel()),
            ...buildJarvisBindings(),
            ...buildJarvisGraphBindings(),
        ];
        globalStore.set(petPeekOpenAtom, true);
        const claimed: string[] = [];
        for (const surface of SURFACE_ORDER) {
            for (const editable of [false, true]) {
                for (const k of POPUP_KEYS) {
                    const result = matchBinding(key(k), { surface, editable, modalOpen: true, leader: null }, all);
                    if (result.kind === "run") {
                        claimed.push(
                            `${surface} ${editable ? "composer" : "panel"} ${JSON.stringify(k)}: ${result.candidates[0].id}`
                        );
                    }
                }
            }
        }
        expect(claimed).toEqual([]);
    });
});

// The popover is non-modal window chrome over any surface, and the dispatcher runs the first active binding for a
// key, so every surface binding on its keys has to stand down while it is open.
describe("Resource Manager popover bindings", () => {
    const key = (k: string, shift = false) =>
        ({ key: k, code: "", control: false, shift, cmd: false, option: false, meta: false, alt: false }) as any;
    const model = { ...stubModel("agent-tab"), paletteOpenAtom: atom(false) };
    const resmon = buildResMonBindings(model);
    // the popover's bindings last: they must win on the key, not on registration order
    const all = [
        ...buildGlobalBindings(model),
        ...buildListNavBindings(model),
        ...buildAgentBindings(model),
        ...resmon,
    ];
    const onAgent = (modalOpen: boolean): KeyContext => ({
        surface: "agent",
        editable: false,
        modalOpen,
        leader: null,
    });
    const picked = (k: string, c: KeyContext, shift = false) => {
        const r = matchBinding(key(k, shift), c, all);
        return r.kind === "run" ? r.candidates[0].id : r.kind;
    };
    const row = (pid: number, depth: number, tag?: string): ProcessInfo =>
        ({ pid, depth, tag, name: `p${pid}.exe`, cpu: 0, mem: 0, mempct: 0, numthreads: 1 }) as ProcessInfo;
    const snapshot: ResMonSnapshotData = {
        supported: true,
        ready: true,
        ts: 0,
        cpu: 0,
        machinecpu: 0,
        mem: 0,
        totalmem: 0,
        busycpu: false,
        busymem: false,
        groups: [
            { key: "arc", ownerkind: "arc", label: "Arc", killable: false, cpu: 0, mem: 0, rows: [row(1, 0)] },
            {
                key: "job:10",
                ownerkind: "agenttab",
                label: "waveterm",
                killable: true,
                cpu: 1,
                mem: 0,
                rows: [row(10, 0, "agent"), row(11, 1)],
            },
        ],
    };
    const run = (id: string) => resmon.find((b) => b.id === id)!.run(onAgent(true));

    afterEach(() => {
        globalStore.set(resmonOpenAtom, false);
        globalStore.set(resmonSnapshotAtom, null);
        globalStore.set(resmonUiAtom, RESMON_UI_INITIAL);
        globalStore.set(model.paletteOpenAtom, false);
    });

    it("takes Escape, Enter, ArrowDown and x from the Agent surface while open", () => {
        globalStore.set(resmonOpenAtom, true);
        expect(picked("Escape", onAgent(true))).toBe("resmon:close");
        expect(picked("Enter", onAgent(true))).toBe("resmon:enter");
        expect(picked("ArrowDown", onAgent(true))).toBe("resmon:next");
        expect(picked("ArrowUp", onAgent(true))).toBe("resmon:prev");
        expect(picked("x", onAgent(true))).toBe("resmon:kill");
        expect(picked("X", onAgent(true), true)).toBe("resmon:kill-children");
    });

    it("is inactive while closed, where g m opens it", () => {
        expect(resmon.some((b) => b.when!(onAgent(false)))).toBe(false);
        expect(picked("g", onAgent(false))).toBe("enterLeader");
        expect(picked("m", { ...onAgent(false), leader: "g" })).toBe("go:resmon");
        all.find((b) => b.id === "go:resmon")!.run(onAgent(false));
        expect(globalStore.get(resmonOpenAtom)).toBe(true);
    });

    it("yields to a field, the palette and a modal opened over it", () => {
        globalStore.set(resmonOpenAtom, true);
        expect(resmon.some((b) => b.when!({ ...onAgent(true), editable: true }))).toBe(false);
        globalStore.set(model.paletteOpenAtom, true);
        expect(resmon.some((b) => b.when!(onAgent(true)))).toBe(false);
    });

    it("moves, asks, cancels and closes", () => {
        globalStore.set(resmonSnapshotAtom, snapshot);
        globalStore.set(resmonOpenAtom, true);
        // every view starts collapsed: Arc, then waveterm's header, expanded to reach its member and rows
        run("resmon:next");
        run("resmon:next");
        run("resmon:enter");
        run("resmon:next");
        expect(globalStore.get(resmonUiAtom).cursor).toBe("m:job:10");
        run("resmon:kill"); // the member's own line, the agent: no confirm
        expect(globalStore.get(resmonUiAtom).confirm).toBeNull();
        run("resmon:next");
        run("resmon:kill");
        expect(globalStore.get(resmonUiAtom).confirm).toEqual({ kind: "row", key: "job:10", pid: 11 });
        run("resmon:close");
        expect(globalStore.get(resmonUiAtom).confirm).toBeNull();
        expect(globalStore.get(resmonOpenAtom)).toBe(true);
        run("resmon:kill-children");
        expect(globalStore.get(resmonUiAtom).confirm).toEqual({ kind: "group", key: "job:10" });
        run("resmon:close");
        run("resmon:close");
        expect(globalStore.get(resmonOpenAtom)).toBe(false);
    });

    it("toggles the cursor's group on Enter", () => {
        globalStore.set(resmonSnapshotAtom, snapshot);
        globalStore.set(resmonOpenAtom, true);
        run("resmon:next");
        run("resmon:enter");
        expect(globalStore.get(resmonUiAtom).expanded.arc).toBe(true);
    });
});

describe("global bindings", () => {
    const build = (surface: SurfaceKey = "cockpit", extra: object = {}) => {
        const model = {
            surfaceAtom: atom<SurfaceKey>(surface),
            paletteOpenAtom: atom(false),
            newAgentOpenAtom: atom(false),
            ...extra,
        } as any;
        const bindings = buildGlobalBindings(model);
        return { model, bindings, find: (id: string) => bindings.find((b) => b.id === id)! };
    };
    const at = (surface: SurfaceKey, over: Partial<KeyContext> = {}): KeyContext => ({ ...ctx(surface), ...over });

    // earlier suites leave a compare scope behind, and compare owns Escape
    beforeEach(() => globalStore.set(diffScopeAtom, null));
    afterEach(() => {
        globalStore.set(historyFiltersAtom, NO_FILTERS);
        globalStore.set(trackerMenuAtom, null);
        globalStore.set(cheatsheetOpenAtom, false);
        vi.mocked(launchPiTab).mockClear();
    });

    it("binds Ctrl+1..n to each surface in rail order, hidden from the palette", () => {
        const { model, bindings } = build();
        const chords = bindings.filter((b) => /^Ctrl:\d$/.test(b.keys));
        expect(chords.map((b) => [b.id, b.keys, b.paletteHidden])).toEqual(
            SURFACE_ORDER.map((s, i) => [`surface:${s}`, `Ctrl:${i + 1}`, true])
        );
        for (const [i, chord] of chords.entries()) {
            globalStore.set(model.surfaceAtom, "settings");
            chord.run(ctx());
            expect(globalStore.get(model.surfaceAtom)).toBe(SURFACE_ORDER[i]);
        }
    });

    it("keeps the rows that would only duplicate another out of the palette", () => {
        const { find } = build();
        for (const id of ["palette", "leader:enter", "go:palette", "close-agent"]) {
            expect(find(id).paletteHidden, id).toBe(true);
        }
    });

    it("advertises the leader chord only while a field holds focus and no modal is open", () => {
        const b = build().find("leader:enter");
        expect(b.when!(at("agent", { editable: true }))).toBe(true);
        expect(b.when!(at("agent", { editable: false }))).toBe(false);
        expect(b.when!(at("agent", { editable: true, modalOpen: true }))).toBe(false);
    });

    it("g p opens the search, and keeps it open on a second press", () => {
        const { model, find } = build();
        find("go:palette").run(ctx());
        find("go:palette").run(ctx());
        expect(globalStore.get(model.paletteOpenAtom)).toBe(true);
    });

    it("Ctrl+N opens the new-agent dialog, but not over another modal", () => {
        const { model, find } = build();
        const b = find("new-agent");
        expect(b.when!(at("cockpit"))).toBe(true);
        expect(b.when!(at("cockpit", { modalOpen: true }))).toBe(false);
        b.run(ctx());
        expect(globalStore.get(model.newAgentOpenAtom)).toBe(true);
    });

    it("Ctrl+Shift+N launches a Pi tab on the model", () => {
        const { model, find } = build();
        find("launch:pi").run(ctx());
        expect(launchPiTab).toHaveBeenCalledWith(model);
    });

    it("the agent cycle and Ctrl+C belong to the Agent surface", () => {
        const { find } = build("agent");
        for (const id of ["cycle-agent-next", "cycle-agent-prev", "close-agent"]) {
            expect(find(id).when!(at("agent")), id).toBe(true);
            expect(find(id).when!(at("cockpit")), id).toBe(false);
        }
    });

    describe("the agent cycle", () => {
        const cycling = (focus: string) =>
            build("agent", {
                focusOrderAtom: atom(["a", "b", "t"]),
                focusIdAtom: atom<string | undefined>(focus),
                cycleFocus: AgentsViewModel.prototype.cycleFocus,
            });

        it("Ctrl+Tab steps the tree's order and wraps from the last row to the first", () => {
            const { model, find } = cycling("b");
            find("cycle-agent-next").run(ctx("agent"));
            expect(globalStore.get(model.focusIdAtom)).toBe("t");
            find("cycle-agent-next").run(ctx("agent"));
            expect(globalStore.get(model.focusIdAtom)).toBe("a");
        });

        it("Ctrl+Shift+Tab cycles backward", () => {
            const { model, find } = cycling("b");
            expect(find("cycle-agent-prev").label).toBe("Previous agent or terminal");
            find("cycle-agent-prev").run(ctx("agent"));
            expect(globalStore.get(model.focusIdAtom)).toBe("a");
            find("cycle-agent-prev").run(ctx("agent"));
            expect(globalStore.get(model.focusIdAtom)).toBe("t");
        });
    });

    describe("double Ctrl+C", () => {
        const roster = (focus: string) =>
            build("agent", {
                focusIdAtom: atom<string | undefined>(focus),
                agentsAtom: atom([{ id: "a", name: "a", state: "working" }]),
                terminalsAtom: atom([{ id: "t", name: "t", state: "idle", kind: "terminal" }]),
            });
        const pressTwice = (find: (id: string) => any) => [
            find("close-agent").run(ctx("agent")),
            find("close-agent").run(ctx("agent")),
        ];

        beforeEach(() => {
            vi.mocked(confirmCloseSession).mockClear();
            // the press counts only inside the terminal pane
            vi.stubGlobal("document", {
                activeElement: { closest: (sel: string) => (sel === ".cockpit-focus-pane" ? {} : null) },
            });
        });
        afterEach(() => vi.unstubAllGlobals());

        it("double Ctrl+C on a terminal opens no confirm", () => {
            expect(pressTwice(roster("t").find)).toEqual([false, false]);
            expect(confirmCloseSession).not.toHaveBeenCalled();
        });

        it("double Ctrl+C on an agent opens its close confirm, and lets the first press through", () => {
            const { model, find } = roster("a");
            expect(pressTwice(find)).toEqual([false, true]);
            expect(confirmCloseSession).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), model);
        });
    });

    it("? opens the cheat sheet", () => {
        build().find("help").run(ctx());
        expect(globalStore.get(cheatsheetOpenAtom)).toBe(true);
    });

    describe("Escape back to the Cockpit", () => {
        it("a plan menu left set on Jarvis does not hold Escape on other surfaces", () => {
            const b = build().find("surface:back-home");
            globalStore.set(trackerMenuAtom, "menu-1");
            for (const s of ["sessions", "files", "usage", "code"] as const) {
                expect(b.when!(at(s))).toBe(true);
            }
            globalStore.set(trackerMenuAtom, null);
        });

        it("a graph peek left open on Jarvis does not hold Escape on other surfaces", () => {
            const b = build().find("surface:back-home");
            globalStore.set(graphPeekOpenAtom, true);
            for (const s of ["sessions", "files", "usage", "code"] as const) {
                expect(b.when!(at(s))).toBe(true);
            }
            expect(b.when!(at("jarvis"))).toBe(false);
            globalStore.set(graphPeekOpenAtom, false);
        });

        it.each(["Ctrl:5", "g ,", "g ."])("returns to the surface %s left, then goes home", (keys) => {
            const { model, bindings, find } = build("agent");
            bindings.find((b) => b.keys === keys)!.run(ctx("agent"));
            const there = globalStore.get(model.surfaceAtom) as SurfaceKey;
            expect(there).not.toBe("agent");
            find("surface:back-home").run(ctx(there));
            expect(globalStore.get(model.surfaceAtom)).toBe("agent");
            find("surface:back-home").run(ctx("agent"));
            expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
        });

        // Diff keeps its compare when left by a key, and nothing on Settings or Setup could clear it
        it("a compare left on Diff does not hold Escape on Settings or Setup", () => {
            globalStore.set(diffScopeAtom, {
                cwd: "/repo",
                origin: { kind: "project", name: "p" },
                range: { kind: "compare", a: "main", b: "dev", from: { kind: "working" } },
            } as any);
            const b = build().find("surface:back-home");
            expect(b.when!(at("settings"))).toBe(true);
            expect(b.when!(at("setup"))).toBe(true);
            expect(b.when!(at("jarvis"))).toBe(false);
        });

        it("goes home when no jump brought the user here", () => {
            const { model, find } = build("jarvis");
            find("surface:back-home").run(ctx("jarvis"));
            expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
        });
    });
});

describe("list-nav bindings, edge cases", () => {
    const chan: KeyContext = { surface: "jarvis", editable: false, modalOpen: false, leader: null };
    const find = (id: string) => buildListNavBindings(stubModel()).find((b) => b.id === id)!;

    afterEach(() => {
        globalStore.set(listNavAtom, null);
        vi.mocked(peekTarget).mockClear();
    });

    it("hides every row from the palette: each is a cursor key, not a command", () => {
        const bindings = buildListNavBindings(stubModel());
        expect(bindings.map((b) => b.id)).toEqual([
            "list:next-j",
            "list:prev-k",
            "list:next",
            "list:prev",
            "list:activate",
            "list:peek",
        ]);
        expect(bindings.map((b) => b.paletteHidden)).toEqual([true, true, true, true, true, true]);
    });

    it("moving with no controller published does nothing", () => {
        globalStore.set(listNavAtom, null);
        expect(find("list:next-j").run(chan)).toBeUndefined();
    });

    it("moving over an empty list leaves the cursor where it is", () => {
        const setCursor = vi.fn();
        globalStore.set(listNavAtom, { surface: "jarvis", navigableIds: [], cursorId: undefined, setCursor });
        find("list:next-j").run(chan);
        expect(setCursor).not.toHaveBeenCalled();
    });

    it("Space declines the key and peeks nothing when the cursor row has no target", () => {
        globalStore.set(listNavAtom, {
            surface: "jarvis",
            navigableIds: ["a"],
            cursorId: "a",
            setCursor() {},
            peekTarget: () => null,
        });
        expect(find("list:peek").run(chan)).toBe(false);
        expect(peekTarget).not.toHaveBeenCalled();
    });
});

describe("Jarvis keys, the surface's own controls", () => {
    const jarvis: KeyContext = { surface: "jarvis", editable: false, modalOpen: false, leader: null };
    const find = (id: string) => buildJarvisBindings().find((b) => b.id === id)!;

    afterEach(() => {
        vi.unstubAllGlobals();
        globalStore.set(graphPeekOpenAtom, false);
        globalStore.set(trackerMenuAtom, null);
        globalStore.set(chunkMoveAtom, null);
        setHubNarrow(false);
        stepWorkspace(HUB_PANE, () => EMPTY_WORKSPACE);
    });

    it("the plan menu's Escape is live only on the Jarvis surface, and closes the menu", () => {
        const b = find("jarvis:close-tracker-menu");
        globalStore.set(trackerMenuAtom, "menu-1");
        expect(b.when!(jarvis)).toBe(true);
        expect(b.when!({ ...jarvis, surface: "cockpit" })).toBe(false);
        b.run(jarvis);
        expect(globalStore.get(trackerMenuAtom)).toBeNull();
    });

    describe("Hub's pane", () => {
        const hub = () => globalStore.get(workspaceAtom(HUB_PANE));
        const paneKey = (id: string) => buildGlobalBindings(stubModel()).find((b) => b.id === id)!;
        // History, then a run, shown
        const aRun = () => openHubTab({ kind: "run", runId: "r1", view: "tasks" });

        afterEach(() => setKeyboardSide(null));

        it.each([
            ["pane:next", "]", "history"],
            ["pane:prev", "[", "history"],
        ])("%s (%s) steps Hub's tabs, wrapping, to %s", (id, keys, active) => {
            aRun();
            expect(paneKey(id).keys).toBe(keys);
            expect(paneKey(id).run(jarvis)).toBeUndefined();
            expect(hub().active).toBe(active);
        });

        it("x closes the shown tab, and declines on History, which never closes", () => {
            aRun();
            const close = paneKey("pane:close");
            expect(close.run(jarvis)).toBeUndefined();
            expect(hub().active).toBe("history");
            expect(close.run(jarvis)).toBe(false);
            expect(hub().tabs).toEqual([{ kind: "history" }]);
        });

        it("d collapses the pane to its strip and restores it", () => {
            aRun();
            const d = paneKey("pane:toggle");
            d.run(jarvis);
            expect(hub().collapsed).toBe(true);
            d.run(jarvis);
            expect(hub().collapsed).toBe(false);
        });

        // narrow, the pane is its strip unless expanded over the index
        it("narrow, d and a step expand the pane over the index, and d returns it to the strip", () => {
            aRun();
            setHubNarrow(true);
            paneKey("pane:toggle").run(jarvis);
            expect(hub().expanded).toBe(true);
            paneKey("pane:toggle").run(jarvis);
            expect(hub().expanded).toBe(false);
            paneKey("pane:next").run(jarvis);
            expect(hub().expanded).toBe(true);
        });

        it("leaves an agent's pane alone", () => {
            aRun();
            openWorkspaceTab("agent-1", { kind: "run", runId: "r9", view: "tasks" });
            paneKey("pane:close").run(jarvis);
            paneKey("pane:next").run(jarvis);
            expect(globalStore.get(workspaceAtom("agent-1")).active).toBe("run:r9");
            closeWorkspaceTab("agent-1", "run:r9");
        });

        it("l moves the keyboard to the pane and h back to the index, letting go of a control focused in the side left", () => {
            aRun();
            const blur = vi.fn();
            const inPane = { blur, closest: (sel: string) => (sel === "[data-workspace-pane]" ? {} : null) };
            vi.stubGlobal("document", { activeElement: null, body: {} });
            expect(paneKey("pane:to-pane").run(jarvis)).toBeUndefined();
            expect(globalStore.get(keyboardSideAtom)).toBe(HUB_PANE);
            vi.stubGlobal("document", { activeElement: inPane, body: {} });
            expect(paneKey("pane:to-left").run(jarvis)).toBeUndefined();
            expect(globalStore.get(keyboardSideAtom)).toBeNull();
            expect(blur).toHaveBeenCalledOnce();
        });

        it("Esc on the pane side returns the keyboard to the index, and narrow returns the pane to its strip", () => {
            aRun();
            setHubNarrow(true);
            paneKey("pane:toggle").run(jarvis);
            vi.stubGlobal("document", { activeElement: null, body: {} });
            expect(paneKey("pane:return").when!(jarvis)).toBe(true);
            paneKey("pane:return").run(jarvis);
            expect(hub().expanded).toBe(false);
            expect(paneKey("pane:return").when!(jarvis)).toBe(false);
        });
    });

    describe("chunk moves", () => {
        it.each([
            ["jarvis:chunk-up", "up"],
            ["jarvis:chunk-down", "down"],
        ])("%s is live on the Stage only while the sidebar publishes a mover, and calls it with %s", (id, dir) => {
            const b = find(id);
            expect(b.when!(jarvis)).toBe(false);
            const move = vi.fn();
            // a function value would be taken for an updater
            globalStore.set(chunkMoveAtom, () => move);
            expect(b.when!(jarvis)).toBe(true);
            expect(b.when!({ ...jarvis, surface: "cockpit" })).toBe(false);
            globalStore.set(graphPeekOpenAtom, true);
            expect(b.when!(jarvis)).toBe(false);
            b.run(jarvis);
            expect(move).toHaveBeenCalledOnce();
            expect(move).toHaveBeenCalledWith(dir);
        });
    });

    describe("click-through keys", () => {
        it.each([
            ["jarvis:new-run", "[data-new-run]"],
            ["jarvis:new-initiative", "[data-jarvis-new-initiative]"],
            ["jarvis:work-on", '[data-jarvis-brief-cursor="true"] [data-jarvis-work-on]'],
        ])("%s clicks %s, and passes the key when it is not drawn", (id, selector) => {
            const click = vi.fn();
            const querySelector = vi.fn(() => ({ click }));
            vi.stubGlobal("document", { querySelector });
            expect(find(id).run(jarvis)).toBeUndefined();
            expect(querySelector).toHaveBeenCalledWith(selector);
            expect(click).toHaveBeenCalledOnce();

            vi.stubGlobal("document", { querySelector: () => null });
            expect(find(id).run(jarvis)).toBe(false);
        });
    });
});

describe("Agent keys, stepping and toggles", () => {
    const nav: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
    const build = (focus = "b") => {
        const model = {
            focusOrderAtom: atom(["a", "b", "c"]),
            focusIdAtom: atom<string | undefined>(focus),
            focusReplyAtom: atom(true),
            agentsAtom: atom([{ id: "a", state: "working" }]),
            terminalsAtom: atom([{ id: "c", state: "idle", kind: "terminal" }]),
        } as any;
        return { model, find: (id: string) => buildAgentBindings(model).find((b) => b.id === id)! };
    };

    afterEach(() => {
        globalStore.set(railVisibleAtom, true);
        globalStore.set(terminalFullscreenAtom, false);
        globalStore.set(focusSubagentAtom, null);
        globalStore.set(shellTaskPeekAtom, null);
        globalStore.set(docReviewAtom, null);
    });

    it.each([
        ["agent:prev-k", "a"],
        ["agent:prev-up", "a"],
        ["agent:next-j", "c"],
        ["agent:next-down", "c"],
    ])("%s moves the focus to %s and drops any open reply box", (id, expected) => {
        const { model, find } = build();
        find(id).run(nav);
        expect(globalStore.get(model.focusIdAtom)).toBe(expected);
        expect(globalStore.get(model.focusReplyAtom)).toBe(false);
    });

    it("ArrowDown steps like j", () => {
        const down = build().find("agent:next-down");
        const j = build().find("agent:next-j");
        expect(down.keys).toBe("ArrowDown");
        expect(down.label).toBe(j.label);
        for (const c of [nav, { ...nav, editable: true }, { ...nav, surface: "cockpit" as const }]) {
            expect(down.when!(c)).toBe(j.when!(c));
        }
        const up = build().find("agent:prev-up");
        expect(up.keys).toBe("ArrowUp");
        expect(up.label).toBe("Previous agent");
    });

    it("step from a hidden row lands on the first row", () => {
        // the focus sits on a worker of a run that was folded, so it is not in the focus order
        for (const id of ["agent:next-j", "agent:prev-k"]) {
            const { model, find } = build("hidden-worker");
            find(id).run(nav);
            expect(globalStore.get(model.focusIdAtom), id).toBe("a");
        }
    });

    it("toggle-rail is off for a terminal", () => {
        const rail = (focus: string) => build(focus).find("agent:toggle-rail").when!(nav);
        expect(rail("a")).toBe(true);
        expect(rail("c")).toBe(false);
    });

    describe("d in the Rendered view", () => {
        // a claude agent with a block renders; the stub roster's "a" does not, so it keeps the rail
        const renderable = () => {
            const { model } = build("r");
            globalStore.set(model.agentsAtom, [{ id: "r", state: "idle", agent: "claude", blockId: "blk-r" }]);
            globalStore.set(viewModeAtom("r"), "rendered");
            const all = [...buildGlobalBindings(model), ...buildAgentBindings(model)];
            const find = (id: string) => all.find((b) => b.id === id)!;
            return {
                model,
                find,
                d: () => ["agent:toggle-rail", "pane:toggle"].filter((id) => find(id).when!(nav)),
            };
        };

        afterEach(() => {
            closeWorkspaceTab("r", "changes");
            globalStore.set(pickerFlipAtom("r"), null);
            globalStore.set(viewModeAtom("r"), "rendered");
        });

        it("does nothing with no tabs open: neither the rail nor the pane takes it", () => {
            expect(renderable().d()).toEqual([]);
        });

        it("collapses and restores the pane with tabs open, and leaves the rail alone", () => {
            const { find, d } = renderable();
            openWorkspaceTab("r", { kind: "changes", selected: null });
            expect(d()).toEqual(["pane:toggle"]);
            const rail = globalStore.get(railVisibleAtom);
            find("pane:toggle").run(nav);
            expect(globalStore.get(workspaceAtom("r")).collapsed).toBe(true);
            find("pane:toggle").run(nav);
            expect(globalStore.get(workspaceAtom("r")).collapsed).toBe(false);
            expect(globalStore.get(railVisibleAtom)).toBe(rail);
        });

        it("toggles the rail in the Terminal view and during a picker flip, tabs or not", () => {
            const { d } = renderable();
            openWorkspaceTab("r", { kind: "changes", selected: null });
            globalStore.set(viewModeAtom("r"), "terminal");
            expect(d()).toEqual(["agent:toggle-rail"]);
            globalStore.set(viewModeAtom("r"), "rendered");
            globalStore.set(pickerFlipAtom("r"), 1);
            expect(d()).toEqual(["agent:toggle-rail"]);
        });

        it("toggles the rail while a subagent interior is open over the Rendered view", () => {
            const { d } = renderable();
            openWorkspaceTab("r", { kind: "changes", selected: null });
            globalStore.set(focusSubagentAtom, { parentId: "r", agentId: "s1" } as any);
            expect(d()).toEqual(["agent:toggle-rail"]);
        });
    });

    describe("Esc on the Run tab's Graph", () => {
        const RUN_KEY = "run:r1";
        const rendered = () => {
            const { model } = build("r");
            globalStore.set(model.agentsAtom, [{ id: "r", state: "idle", agent: "claude", blockId: "blk-r" }]);
            globalStore.set(viewModeAtom("r"), "rendered");
            const all = buildAgentBindings(model);
            const find = (id: string) => all.find((b) => b.id === id)!;
            // the Escapes the key reaches: a lower layer's is shadowed
            const claiming = (c: KeyContext = nav) =>
                availableBindings(all, c)
                    .filter((b) => b.keys === "Escape")
                    .map((b) => b.id);
            return { find, claiming };
        };
        const openGraph = (mode: "lanes" | "focus") =>
            openWorkspaceTab("r", {
                kind: "run",
                runId: "r1",
                view: "graph",
                graph: { mode, focus: "t-7", trail: ["t-3"] },
            });
        const runTab = () => globalStore.get(workspaceAtom("r")).tabs.find((t) => t.kind === "run");

        beforeEach(() => vi.stubGlobal("document", { activeElement: null, querySelector: () => null }));
        afterEach(() => {
            closeWorkspaceTab("r", RUN_KEY);
            closeWorkspaceTab("r", "changes");
            vi.unstubAllGlobals();
        });

        it("in Focus the graph's Esc is live and agent:back stands down; it returns to Lanes and stops there", () => {
            const { find, claiming } = rendered();
            openGraph("focus");
            expect(claiming()).toEqual(["agent:graph-lanes"]);
            find("agent:graph-lanes").run(nav);
            expect(runTab()).toMatchObject({ view: "graph", graph: { mode: "lanes", focus: "t-7", trail: ["t-3"] } });
            expect(claiming()).toEqual(["agent:back"]);
        });

        it("in Lanes Esc is left to the app's back", () => {
            const { claiming } = rendered();
            openGraph("lanes");
            expect(claiming()).toEqual(["agent:back"]);
        });

        it("a focused text field keeps its Esc: neither Escape fires the Focus return", () => {
            const { claiming } = rendered();
            openGraph("focus");
            expect(claiming({ ...nav, editable: true })).toEqual([]);
            expect(runTab()).toMatchObject({ graph: { mode: "focus" } });
        });

        it("stands down while another tab is active or the pane is collapsed", () => {
            const { claiming } = rendered();
            openGraph("focus");
            setWorkspaceCollapsed("r", true);
            expect(claiming()).toEqual(["agent:back"]);
            setWorkspaceCollapsed("r", false);
            openWorkspaceTab("r", { kind: "changes", selected: null });
            expect(claiming()).toEqual(["agent:back"]);
        });

        it("stands down in the Terminal view, where the pane is not drawn", () => {
            const { claiming } = rendered();
            openGraph("focus");
            globalStore.set(viewModeAtom("r"), "terminal");
            expect(claiming()).toEqual(["agent:back"]);
            globalStore.set(viewModeAtom("r"), "rendered");
        });

        it("never makes two Escape claims in any context", () => {
            const { claiming } = rendered();
            openGraph("focus");
            for (const editable of [false, true]) {
                for (const modalOpen of [false, true]) {
                    for (const leader of [null, "g"] as const) {
                        const c = { ...nav, editable, modalOpen, leader };
                        expect(claiming(c).length, JSON.stringify(c)).toBeLessThanOrEqual(1);
                    }
                }
            }
        });
    });

    describe("Shift+N, Shift+P and Shift+W on the Changes tab", () => {
        const IDS = ["agent:changes-next", "agent:changes-prev", "agent:changes-whitespace"];
        const patch = [
            "diff --git a/a.ts b/a.ts",
            "--- a/a.ts",
            "+++ b/a.ts",
            "@@ -1,1 +1,1 @@",
            "-x",
            "+y",
            "@@ -9,1 +9,1 @@",
            "-p",
            "+q",
        ].join("\n");
        const setup = () => {
            const { model, find } = build("r");
            globalStore.set(model.agentsAtom, [{ id: "r", state: "idle", agent: "claude", blockId: "blk-r" }]);
            globalStore.set(viewModeAtom("r"), "rendered");
            openWorkspaceTab("r", { kind: "changes", selected: null });
            return { model, find, active: (ctx: KeyContext = nav) => IDS.filter((id) => find(id).when!(ctx)) };
        };
        const loadWalk = () => {
            globalStore.set(railStateAtom, {
                cwd: "/repo",
                branch: "main",
                isRepo: true,
                changes: { files: [{ path: "a.ts", status: "M", adds: 2, dels: 2 }], adds: 2, dels: 2 },
                ref: "",
            });
            globalStore.set(changesPatchAtom, {
                agentId: "r",
                files: parseUnifiedDiff(patch),
                truncated: false,
                ignoreWs: false,
            });
        };

        afterEach(() => {
            closeWorkspaceTab("r", "changes");
            closeWorkspaceTab("r", "canvas");
            globalStore.set(viewModeAtom("r"), "rendered");
            globalStore.set(ignoreWsAtom, false);
            globalStore.set(changesPatchAtom, null);
            globalStore.set(railStateAtom, null);
            globalStore.set(changesAtAtom("r"), 0);
        });

        it("is active with the Changes tab shown in an open pane of a Rendered agent", () => {
            expect(setup().active()).toEqual(IDS);
        });

        it("is inactive with another tab active, the pane collapsed, the Terminal view, an editable focus or a modal", () => {
            const { active } = setup();
            openWorkspaceTab("r", { kind: "canvas" });
            expect(active()).toEqual([]);
            closeWorkspaceTab("r", "canvas");
            expect(active()).toEqual(IDS);

            setWorkspaceCollapsed("r", true);
            expect(active()).toEqual([]);
            setWorkspaceCollapsed("r", false);

            expect(active({ ...nav, editable: true })).toEqual([]);
            expect(active({ ...nav, modalOpen: true })).toEqual([]);
            expect(active({ ...nav, surface: "cockpit" })).toEqual([]);

            globalStore.set(viewModeAtom("r"), "terminal");
            expect(active()).toEqual([]);
        });

        it("Shift+N and Shift+P step the focused agent's counter, wrapping at both ends", () => {
            const { find } = setup();
            loadWalk();
            const next = find("agent:changes-next");
            const prev = find("agent:changes-prev");
            expect([next.keys, prev.keys]).toEqual(["Shift:n", "Shift:p"]);
            const at = () => globalStore.get(changesAtAtom("r"));
            next.run(nav);
            next.run(nav);
            expect(at()).toBe(2);
            next.run(nav);
            expect(at()).toBe(1);
            prev.run(nav);
            expect(at()).toBe(2);
        });

        it("declines the key on an empty walk", () => {
            const { find } = setup();
            expect(find("agent:changes-next").run(nav)).toBe(false);
            expect(find("agent:changes-prev").run(nav)).toBe(false);
            expect(globalStore.get(changesAtAtom("r"))).toBe(0);
        });

        it("Shift+W flips Hide whitespace", () => {
            const { find } = setup();
            const w = find("agent:changes-whitespace");
            expect(w.keys).toBe("Shift:w");
            w.run(nav);
            expect(globalStore.get(ignoreWsAtom)).toBe(true);
            w.run(nav);
            expect(globalStore.get(ignoreWsAtom)).toBe(false);
        });

        it("labels them as the Diff surface's are", () => {
            const { find } = setup();
            expect(IDS.map((id) => [find(id).label, find(id).group])).toEqual([
                ["Next change", "Agent"],
                ["Previous change", "Agent"],
                ["Ignore whitespace", "Agent"],
            ]);
        });
    });

    describe("the Brainstorm and Canvas tabs in the Rendered view", () => {
        const asking = (labels: string[]): BrainstormFile => ({
            v: 1,
            title: "T",
            spec: "",
            question: { n: 1, text: "Q", part: "p", options: labels.map((label) => ({ label, detail: "" })) },
            working: null,
            parts: [{ id: "p", title: "P", state: "asked", body: "" }],
            history: [],
            done: false,
            check: null,
            run: null,
        });
        const rendered = () => {
            const { model } = build("r");
            globalStore.set(model.agentsAtom, [{ id: "r", state: "idle", agent: "claude", blockId: "blk-r" }]);
            globalStore.set(viewModeAtom("r"), "rendered");
            const all = [...buildGlobalBindings(model), ...buildAgentBindings(model)];
            const find = (id: string) => all.find((b) => b.id === id)!;
            const claiming = (key: string, c: KeyContext = nav) =>
                availableBindings(all, c)
                    .filter((b) => b.keys === key)
                    .map((b) => b.id);
            return { model, find, claiming };
        };
        const tabs = () => globalStore.get(workspaceAtom("r"));

        beforeEach(() => vi.stubGlobal("document", { activeElement: null, querySelector: () => null }));
        afterEach(() => {
            for (const key of ["brainstorm", "canvas", "changes"]) {
                closeWorkspaceTab("r", key);
            }
            detachBrainstorm("r");
            detachCanvas("r");
            setKeyboardSide(null);
            vi.unstubAllGlobals();
        });

        it("b opens the Brainstorm tab and closes it again, leaving the Terminal view's mode alone", () => {
            const { claiming, find } = rendered();
            attachBrainstorm("r", { topic: "bs", cwd: "/p" }, 0);
            expect(claiming("b")).toEqual(["agent:brainstorm-open"]);
            find("agent:brainstorm-open").run(nav);
            expect(tabs()).toMatchObject({ active: "brainstorm", tabs: [{ kind: "brainstorm" }] });
            expect(getBrainstorm("r")!.mode).toBe("terminal");
            expect(claiming("b")).toEqual(["agent:brainstorm-close"]);
            find("agent:brainstorm-close").run(nav);
            expect(tabs().tabs).toEqual([]);
        });

        it("b reopens a Brainstorm tab another tab hides", () => {
            const { claiming } = rendered();
            attachBrainstorm("r", { topic: "bs", cwd: "/p" }, 0);
            openWorkspaceTab("r", { kind: "brainstorm" });
            openWorkspaceTab("r", { kind: "changes", selected: null });
            expect(claiming("b")).toEqual(["agent:brainstorm-open"]);
        });

        it("c opens and closes the Canvas tab", () => {
            const { claiming, find } = rendered();
            attachCanvas("r", { topic: "t", dir: "/p/.superpowers/design/t", projectDir: "/p" }, 0);
            find(claiming("c")[0]).run(nav);
            expect(tabs().active).toBe("canvas");
            expect(getCanvas("r")!.mode).toBe("terminal");
            expect(claiming("c")).toEqual(["agent:canvas-close"]);
            find("agent:canvas-close").run(nav);
            expect(tabs().tabs).toEqual([]);
        });

        it("Ctrl+Shift+B from the box flips to Terminal, showing no brainstorm, and back to the tab as it was", () => {
            const { find, model } = rendered();
            attachBrainstorm("r", { topic: "bs", cwd: "/p" }, 0);
            openWorkspaceTab("r", { kind: "brainstorm" });
            const chord = find("agent:view-chord");
            chord.run({ ...nav, editable: true });
            expect(globalStore.get(viewModeAtom("r"))).toBe("terminal");
            expect(paneShown(model, "r")).toBeNull();
            chord.run({ ...nav, editable: true });
            expect(globalStore.get(viewModeAtom("r"))).toBe("rendered");
            expect(tabs()).toMatchObject({ active: "brainstorm", tabs: [{ kind: "brainstorm" }] });
        });

        it("the answer digits pick on the shown tab only, and b and d keep closing and collapsing", () => {
            const { claiming } = rendered();
            attachBrainstorm("r", { topic: "bs", cwd: "/p" }, 0);
            updateBrainstorm("r", (s) => ({ ...s, file: asking(["A", "B", "C", "D"]) }));
            openWorkspaceTab("r", { kind: "brainstorm" });
            for (const n of [1, 2, 3, 4]) {
                expect(claiming(String(n))).toEqual([`agent:brainstorm-option-${n}`]);
            }
            // the permission prompt is docked under the transcript, so its digits are the left side's
            expect(claiming("5")).toEqual([]);
            expect(claiming("d")).toEqual(["pane:toggle"]);
            expect(claiming("b")).toEqual(["agent:brainstorm-close"]);
            for (const key of ["a", "c"]) {
                expect(claiming(key), key).toEqual([]);
            }
            // the tab hidden behind another, or the pane collapsed: the answer digits stand down, and from the left side
            // the digits are the permission prompt's
            openWorkspaceTab("r", { kind: "changes", selected: null });
            expect(claiming("1")).toEqual([]);
            setKeyboardSide(null);
            expect(claiming("1")).toEqual([]);
            vi.stubGlobal("document", {
                activeElement: null,
                querySelector: (sel: string) => (sel.includes("[data-permission-choice=") ? {} : null),
            });
            expect(claiming("1")).toEqual(["agent:permission-choice-1"]);
            expect(claiming("d")).toEqual(["pane:toggle"]);
            setWorkspaceCollapsed("r", true);
            expect(claiming("4")).toEqual(["agent:permission-choice-4"]);
            expect(claiming("d")).toEqual(["pane:toggle"]);
        });

        it("answers past the fourth take their digits up to 9", () => {
            const { claiming } = rendered();
            attachBrainstorm("r", { topic: "bs", cwd: "/p" }, 0);
            const labels = Array.from({ length: 10 }, (_, i) => `O${i + 1}`);
            updateBrainstorm("r", (s) => ({ ...s, file: asking(labels) }));
            openWorkspaceTab("r", { kind: "brainstorm" });
            expect(claiming("9")).toEqual(["agent:brainstorm-option-9"]);
            expect(claiming("0")).toEqual([]);
        });

        it("the transcript's keys stay live beside a shown tab, and no key has two claims", () => {
            const { claiming } = rendered();
            attachBrainstorm("r", { topic: "bs", cwd: "/p" }, 0);
            updateBrainstorm("r", (s) => ({ ...s, file: asking(["A", "B", "C", "D"]) }));
            openWorkspaceTab("r", { kind: "brainstorm" });
            expect(claiming("v")).toEqual(["agent:toggle-view"]);
            expect(claiming("f")).toEqual(["agent:fullscreen"]);
            for (const key of ["a", "b", "c", "d", "Escape", "Enter", "j", "k", "[", "]", "1", "4", "5", "9"]) {
                expect(claiming(key).length, key).toBeLessThanOrEqual(1);
            }
        });

        it("Esc steps back in the shown tab, else returns the keyboard left, where it is the transcript's back", () => {
            const { claiming } = rendered();
            attachBrainstorm("r", { topic: "bs", cwd: "/p" }, 0);
            updateBrainstorm("r", (s) => ({ ...s, file: asking(["A", "B"]) }));
            openWorkspaceTab("r", { kind: "brainstorm" });
            expect(claiming("Escape")).toEqual(["pane:return"]);
            setKeyboardSide(null);
            expect(claiming("Escape")).toEqual(["agent:back"]);
            openBrainstormDesign("r", true);
            expect(claiming("Escape")).toEqual(["agent:back"]);
            setKeyboardSide("r");
            expect(claiming("Escape")).toEqual(["agent:brainstorm-back"]);
            closeWorkspaceTab("r", "brainstorm");
            expect(claiming("Escape")).toEqual(["agent:back"]);
        });

        describe("the Canvas tab's list", () => {
            const LIST = ["Main.dc.html", "States.dc.html", "Cards.dc.html"];
            const withList = () => {
                const r = rendered();
                attachCanvas("r", { topic: "t", dir: "/p/.superpowers/design/t", projectDir: "/p" }, 0);
                updateCanvas("r", (s) => ({
                    ...s,
                    status: "ready",
                    board: LIST[0],
                    boards: LIST.map((name) => ({ name, x: 0, y: 0, w: 1440, h: 900 })),
                }));
                openWorkspaceTab("r", { kind: "canvas" });
                return r;
            };
            const press = (claiming: (k: string) => string[], find: (id: string) => any, k: string) => {
                const ids = claiming(k);
                expect(ids, k).toHaveLength(1);
                find(ids[0]).run(nav);
            };

            it("j and k move the selection through the boards, wrapping, with no All among them", () => {
                const { claiming, find } = withList();
                press(claiming, find, "j");
                expect(getCanvas("r")!.board).toBe("States.dc.html");
                press(claiming, find, "j");
                press(claiming, find, "ArrowDown");
                expect(getCanvas("r")).toMatchObject({ board: "Main.dc.html", all: false });
                press(claiming, find, "k");
                expect(getCanvas("r")!.board).toBe("Cards.dc.html");
                press(claiming, find, "ArrowUp");
                expect(getCanvas("r")!.board).toBe("States.dc.html");
                expect(globalStore.get(canvasWindowAtom)).toBeNull();
            });

            it("m opens the window on the selected board with marking on", () => {
                const { claiming, find } = withList();
                press(claiming, find, "j");
                press(claiming, find, "m");
                expect(globalStore.get(canvasWindowAtom)).toBe("r");
                expect(getCanvas("r")).toMatchObject({
                    board: "States.dc.html",
                    all: false,
                    marking: true,
                    mark: null,
                });
            });

            it("m opens the window even with marking left on from the Terminal view's canvas", () => {
                const { claiming, find } = withList();
                setMarking("r", true);
                press(claiming, find, "m");
                expect(globalStore.get(canvasWindowAtom)).toBe("r");
                expect(getCanvas("r")!.marking).toBe(true);
            });

            it("stand down under the open window, with the tab hidden, and while the canvas is not served", () => {
                const { claiming } = withList();
                const keys = ["m", "k", "j"];
                const listClaims = (c?: KeyContext) =>
                    keys.map((k) => claiming(k, c).filter((id) => id.startsWith("agent:canvas")));
                expect(listClaims({ ...nav, modalOpen: true })).toEqual([[], [], []]);
                updateCanvas("r", (s) => ({ ...s, status: "server-down" }));
                expect(listClaims()).toEqual([[], [], []]);
                updateCanvas("r", (s) => ({ ...s, status: "ready" }));
                openWorkspaceTab("r", { kind: "changes", selected: null });
                expect(listClaims()).toEqual([[], [], []]);
            });
        });

        describe("an agent with a brainstorm and a canvas", () => {
            const both = () => {
                const r = rendered();
                attachBrainstorm("r", { topic: "bs", cwd: "/p" }, 0);
                attachCanvas("r", { topic: "t", dir: "/p/.superpowers/design/t", projectDir: "/p" }, 0);
                updateCanvas("r", (s) => ({
                    ...s,
                    status: "ready",
                    board: "Main.dc.html",
                    boards: ["Main.dc.html", "States.dc.html"].map((name) => ({ name, x: 0, y: 0, w: 1440, h: 900 })),
                }));
                openWorkspaceTab("r", { kind: "brainstorm" });
                openWorkspaceTab("r", { kind: "canvas" });
                return r;
            };
            const kinds = () => tabs().tabs.map((t) => t.kind);

            it("with the Canvas tab shown, j and k move the list and m opens the window marking", () => {
                const { claiming, find } = both();
                expect(claiming("j")).toEqual(["agent:canvas-list-next"]);
                find("agent:canvas-list-next").run(nav);
                expect(getCanvas("r")!.board).toBe("States.dc.html");
                find(claiming("k")[0]).run(nav);
                expect(getCanvas("r")!.board).toBe("Main.dc.html");
                expect(claiming("m")).toEqual(["agent:canvas-list-mark"]);
                find("agent:canvas-list-mark").run(nav);
                expect(globalStore.get(canvasWindowAtom)).toBe("r");
                expect(getCanvas("r")!.marking).toBe(true);
            });

            it("b shows the Brainstorm tab from the Canvas tab, both tabs kept", () => {
                const { claiming, find } = both();
                expect(claiming("b")).toEqual(["agent:brainstorm-open"]);
                expect(claiming("c")).toEqual(["agent:canvas-close"]);
                find("agent:brainstorm-open").run(nav);
                expect(tabs().active).toBe("brainstorm");
                expect(kinds()).toEqual(["brainstorm", "canvas"]);
            });

            it("c shows the Canvas tab from the Brainstorm tab; b there closes the Brainstorm tab", () => {
                const { claiming, find } = both();
                openWorkspaceTab("r", { kind: "brainstorm" });
                expect(claiming("c")).toEqual(["agent:canvas-open"]);
                expect(claiming("b")).toEqual(["agent:brainstorm-close"]);
                find("agent:canvas-open").run(nav);
                expect(tabs().active).toBe("canvas");
                expect(kinds()).toEqual(["brainstorm", "canvas"]);
                openWorkspaceTab("r", { kind: "brainstorm" });
                find("agent:brainstorm-close").run(nav);
                expect(kinds()).toEqual(["canvas"]);
            });

            it("c on the Canvas tab closes it", () => {
                const { claiming, find } = both();
                find(claiming("c")[0]).run(nav);
                expect(kinds()).toEqual(["brainstorm"]);
            });
        });
    });

    it("toggles the rail and fullscreen, and F11 toggles fullscreen too", () => {
        const { find } = build();
        const rail = globalStore.get(railVisibleAtom);
        find("agent:toggle-rail").run(nav);
        expect(globalStore.get(railVisibleAtom)).toBe(!rail);

        globalStore.set(terminalFullscreenAtom, false);
        find("agent:fullscreen").run(nav);
        expect(globalStore.get(terminalFullscreenAtom)).toBe(true);
        find("agent:fullscreen-chord").run(nav);
        expect(globalStore.get(terminalFullscreenAtom)).toBe(false);
        find("agent:fullscreen-chord").run(nav);
        expect(globalStore.get(terminalFullscreenAtom)).toBe(true);
    });

    it("keeps the review and F11 duplicates out of the palette", () => {
        const { find } = build();
        expect(find("agent:review").paletteHidden).toBe(true);
        expect(find("agent:fullscreen-chord").paletteHidden).toBe(true);
    });

    it("leaving the box or terminal is live on the Agent surface and in the Cockpit zoom, while a field holds focus", () => {
        const b = build().find("agent:return-nav");
        expect(b.when!({ ...nav, editable: true })).toBe(true);
        expect(b.when!({ ...nav, editable: false })).toBe(false);
        expect(b.when!({ ...nav, surface: "cockpit", editable: true })).toBe(false);
        globalStore.set(cockpitZoomAtom, "z1");
        try {
            expect(b.when!({ ...nav, surface: "cockpit", editable: true })).toBe(true);
        } finally {
            globalStore.set(cockpitZoomAtom, null);
        }
    });

    describe("i enters the focused view's input", () => {
        const BOX = "[data-cockpit-surface-wrap] [data-rendered-composer] textarea";
        const XTERM = '[data-cockpit-surface-wrap] [data-agent-terminal="r"] .xterm-helper-textarea';
        const insert = () => {
            const model = {
                focusOrderAtom: atom(["r"]),
                focusIdAtom: atom<string | undefined>("r"),
                focusReplyAtom: atom(false),
                agentsAtom: atom([{ id: "r", name: "R", state: "idle", agent: "claude", blockId: "b1" }]),
                terminalsAtom: atom([]),
            } as any;
            return buildAgentBindings(model).find((b) => b.id === "agent:insert")!;
        };
        // each input the page draws, with whether it is shown
        const page = (shown: Record<string, boolean>) => {
            const els = Object.fromEntries(
                Object.entries(shown).map(([sel, visible]) => [sel, { focus: vi.fn(), checkVisibility: () => visible }])
            );
            vi.stubGlobal("document", { querySelector: (sel: string) => els[sel] ?? null });
            return els;
        };

        afterEach(() => {
            globalStore.set(viewModeAtom("r"), "terminal");
            vi.unstubAllGlobals();
        });

        it.each<[string, "rendered" | "terminal", string]>([
            ["the box in Rendered", "rendered", BOX],
            ["the xterm in Terminal", "terminal", XTERM],
        ])("focuses %s", (_, mode, target) => {
            globalStore.set(viewModeAtom("r"), mode);
            const els = page({ [BOX]: true, [XTERM]: true });
            expect(insert().run(nav)).not.toBe(false);
            expect(els[target].focus).toHaveBeenCalledTimes(1);
            expect(els[target === BOX ? XTERM : BOX].focus).not.toHaveBeenCalled();
        });

        it.each<[string, Record<string, boolean>]>([
            ["its xterm is hidden", { [XTERM]: false }],
            ["it has no live terminal", {}],
        ])("declines in Terminal when %s", (_, shown) => {
            globalStore.set(viewModeAtom("r"), "terminal");
            const els = page(shown);
            expect(insert().run(nav)).toBe(false);
            Object.values(els).forEach((el) => expect(el.focus).not.toHaveBeenCalled());
        });

        // the footer's i chip reads when(), so it shows exactly where run() has an input to focus
        it.each<[string, "rendered" | "terminal", Record<string, boolean>, boolean]>([
            ["the box is shown in Rendered", "rendered", { [BOX]: true }, true],
            ["only the xterm is drawn in Rendered", "rendered", { [XTERM]: true }, false],
            ["the box is hidden in Rendered", "rendered", { [BOX]: false }, false],
            ["the xterm is shown in Terminal", "terminal", { [XTERM]: true }, true],
            ["the xterm is hidden in Terminal", "terminal", { [XTERM]: false }, false],
            ["no live terminal in Terminal", "terminal", { [BOX]: true }, false],
        ])("is live only when %s", (_, mode, shown, want) => {
            globalStore.set(viewModeAtom("r"), mode);
            page(shown);
            expect(insert().when!(nav)).toBe(want);
        });
    });

    it("lets the review key pass when the focused agent is not on the roster", () => {
        const { find } = build("gone");
        expect(find("agent:review").run(nav)).toBe(false);
        expect(globalStore.get(docReviewAtom)).toBeNull();
    });

    it.each([
        ["subagent:back", () => globalStore.set(focusSubagentAtom, { parentId: "p", agentId: "s" } as any)],
        ["shelltask:back", () => globalStore.set(shellTaskPeekAtom, { parentId: "p", taskId: "t" })],
    ])("%s is live on the Agent surface only, and not under a modal", (id, arrange) => {
        arrange();
        const b = build().find(id);
        expect(b.when!(nav)).toBe(true);
        expect(b.when!({ ...nav, surface: "cockpit" })).toBe(false);
        expect(b.when!({ ...nav, modalOpen: true })).toBe(false);
    });
});

describe("Diff keys, DOM and toggles", () => {
    const on = { surface: "files", editable: false, modalOpen: false, leader: null } as KeyContext;
    const find = (id: string) => buildFilesBindings().find((b) => b.id === id)!;
    const compare = {
        repo: { origin: { kind: "agent", id: "a1" }, label: "a1" },
        range: { kind: "compare", base: "main", head: "feat", form: "mergebase", from: { kind: "working" } },
    } as any;

    beforeEach(() => {
        globalStore.set(diffScopeAtom, null);
        globalStore.set(historyFiltersAtom, NO_FILTERS);
        globalStore.set(historyScrollAtom, 0);
        vi.mocked(gotoChange).mockClear();
    });
    afterEach(() => vi.unstubAllGlobals());

    const stubElement = (el: object | null) => {
        const querySelector = vi.fn(() => el);
        vi.stubGlobal("document", { querySelector });
        return querySelector;
    };

    it("focuses the history filter field when it is on screen", () => {
        const el = { focus: vi.fn() };
        const querySelector = stubElement(el);
        expect(find("files:filter").run(on)).toBeUndefined();
        expect(querySelector).toHaveBeenCalledWith("[data-history-filter]");
        expect(el.focus).toHaveBeenCalledOnce();
    });

    it("flips split view and whitespace handling on each press", () => {
        globalStore.set(splitAvailableAtom, true);
        globalStore.set(splitViewAtom, false);
        globalStore.set(ignoreWsAtom, false);
        find("files:toggle-split").run(on);
        find("files:toggle-whitespace").run(on);
        expect(globalStore.get(splitViewAtom)).toBe(true);
        expect(globalStore.get(ignoreWsAtom)).toBe(true);
        find("files:toggle-split").run(on);
        find("files:toggle-whitespace").run(on);
        expect(globalStore.get(splitViewAtom)).toBe(false);
        expect(globalStore.get(ignoreWsAtom)).toBe(false);
    });

    it("⇧D declines and leaves the view unified while the pane is too narrow for split", () => {
        globalStore.set(splitAvailableAtom, false);
        globalStore.set(splitViewAtom, false);
        expect(find("files:toggle-split").run(on)).toBe(false);
        expect(globalStore.get(splitViewAtom)).toBe(false);
    });

    it("r re-reads the changes and history, and in compare the comparison instead of history", () => {
        globalStore.set(filesStateAtom, { cwd: "/repo" } as any);
        vi.mocked(reloadChanges).mockClear();
        vi.mocked(refreshHistory).mockClear();
        vi.mocked(refreshCompare).mockClear();
        find("files:refresh").run(on);
        expect(reloadChanges).toHaveBeenLastCalledWith("/repo");
        expect(refreshHistory).toHaveBeenCalledOnce();
        expect(refreshCompare).not.toHaveBeenCalled();

        globalStore.set(diffScopeAtom, compare);
        find("files:refresh").run(on);
        expect(reloadChanges).toHaveBeenCalledTimes(2);
        expect(refreshCompare).toHaveBeenCalledExactlyOnceWith("/repo");
        expect(refreshHistory).toHaveBeenCalledOnce();
        globalStore.set(filesStateAtom, null);
    });

    it("r in compare re-reads the comparison's own repository while the change list reloads", () => {
        globalStore.set(filesStateAtom, null);
        globalStore.set(diffScopeAtom, compare);
        vi.mocked(refreshCompare).mockClear();
        vi.mocked(compareCwd).mockReturnValueOnce("/cmp");
        find("files:refresh").run(on);
        expect(refreshCompare).toHaveBeenCalledExactlyOnceWith("/cmp");
    });

    describe("n / p step the file list", () => {
        // git's order differs from the tree's, so a step that follows `files` would be caught
        const files = ["README.md", "retry/policy.go", "a.go", "retry/budget.go"].map((path) => ({
            path,
            status: "M",
            adds: 1,
            dels: 0,
        }));
        const select = vi.fn();
        const review = (open: string | null, list = files) =>
            globalStore.set(activeReviewAtom, { subject: "/repo|commit:abc", files: list, open, select });

        beforeEach(() => {
            select.mockClear();
            globalStore.set(treeModeAtom, true);
        });
        afterEach(() => globalStore.set(activeReviewAtom, null));

        it("are the Diff group's Next file / Previous file on bare n and p", () => {
            expect(find("files:next-file")).toMatchObject({ keys: "n", group: "Diff", label: "Next file" });
            expect(find("files:prev-file")).toMatchObject({ keys: "p", group: "Diff", label: "Previous file" });
            expect(find("files:next-file").when?.(on)).toBe(true);
            expect(find("files:next-file").when?.({ ...on, editable: true })).toBe(false);
        });

        it("open the next and previous file in the order the list draws", () => {
            review("retry/policy.go");
            expect(find("files:next-file").run(on)).toBeUndefined();
            expect(select).toHaveBeenLastCalledWith("a.go");
            expect(find("files:prev-file").run(on)).toBeUndefined();
            expect(select).toHaveBeenLastCalledWith("retry/budget.go");
        });

        it("follow git's order when the list is flat", () => {
            globalStore.set(treeModeAtom, false);
            review("retry/policy.go");
            find("files:next-file").run(on);
            expect(select).toHaveBeenLastCalledWith("a.go");
            find("files:prev-file").run(on);
            expect(select).toHaveBeenLastCalledWith("README.md");
        });

        it("decline at the ends without wrapping", () => {
            review("README.md");
            expect(find("files:next-file").run(on)).toBe(false);
            review("retry/budget.go");
            expect(find("files:prev-file").run(on)).toBe(false);
            expect(select).not.toHaveBeenCalled();
        });

        it("n with nothing open opens the first file; p declines", () => {
            review(null);
            expect(find("files:prev-file").run(on)).toBe(false);
            find("files:next-file").run(on);
            expect(select).toHaveBeenCalledExactlyOnceWith("retry/budget.go");
        });

        it("decline with no file list and with no active review", () => {
            review(null, []);
            expect(find("files:next-file").run(on)).toBe(false);
            expect(find("files:prev-file").run(on)).toBe(false);
            globalStore.set(activeReviewAtom, null);
            expect(find("files:next-file").run(on)).toBe(false);
            expect(find("files:prev-file").run(on)).toBe(false);
            expect(select).not.toHaveBeenCalled();
        });

        it("do not mark the file they leave or the one they open", () => {
            review("retry/policy.go");
            const before = globalStore.get(reviewMarksAtom);
            find("files:next-file").run(on);
            expect(globalStore.get(reviewMarksAtom)).toBe(before);
        });
    });

    it("⇧H flips the history that is drawn, not the raw override", () => {
        // narrow and following the width: the rail shows, so the first press opens the history
        globalStore.set(filesSurfaceWidthAtom, 922);
        globalStore.set(historyCollapsedAtom, null);
        find("files:toggle-history").run(on);
        expect(globalStore.get(historyCollapsedAtom)).toBe(false);
        find("files:toggle-history").run(on);
        expect(globalStore.get(historyCollapsedAtom)).toBe(true);
        // wide and following the width: the column shows, so the first press folds it
        globalStore.set(filesSurfaceWidthAtom, 1600);
        globalStore.set(historyCollapsedAtom, null);
        find("files:toggle-history").run(on);
        expect(globalStore.get(historyCollapsedAtom)).toBe(true);
        globalStore.set(filesSurfaceWidthAtom, 0);
        globalStore.set(historyCollapsedAtom, null);
    });

    it("asks the editor for the next and previous change", () => {
        find("files:next-change").run(on);
        expect(gotoChange).toHaveBeenLastCalledWith("next");
        find("files:prev-change").run(on);
        expect(gotoChange).toHaveBeenLastCalledWith("previous");
    });

    it("Escape clears the active history filters", () => {
        globalStore.set(historyFiltersAtom, { author: "dana", path: "", text: "" });
        find("files:clear-filters").run(on);
        expect(globalStore.get(historyFiltersAtom)).toEqual(NO_FILTERS);
    });

    it("g g still resets the history scroll when the scroll container is not on screen", () => {
        globalStore.set(historyScrollAtom, 800);
        stubElement(null);
        find("files:top").run(on);
        expect(globalStore.get(historyScrollAtom)).toBe(0);
    });

    it("c clicks the compare chip, and passes the key when none is drawn", () => {
        const click = vi.fn();
        const querySelector = stubElement({ click });
        expect(find("files:compare").run(on)).toBeUndefined();
        expect(querySelector).toHaveBeenCalledWith('[data-range-chip="compare"]');
        expect(click).toHaveBeenCalledOnce();
        stubElement(null);
        expect(find("files:compare").run(on)).toBe(false);
    });

    it("c inside compare clicks the ref pair", () => {
        globalStore.set(diffScopeAtom, compare);
        const click = vi.fn();
        const querySelector = stubElement({ click });
        expect(find("files:change-refs").run(on)).toBeUndefined();
        expect(querySelector).toHaveBeenCalledWith("[data-ref-pair]");
        expect(click).toHaveBeenCalledOnce();
    });

    it("m declines with no editor mounted, and comments through the mounted layer", () => {
        const b = find("files:comment");
        expect(b.keys).toBe("m");
        expect(b.when?.(on)).toBe(true);
        expect(b.when?.({ ...on, editable: true })).toBe(false);
        expect(b.run(on)).toBe(false);
        vi.mocked(commentOnSelection).mockReturnValueOnce(true);
        expect(b.run(on)).toBe(true);
        expect(commentOnSelection).toHaveBeenCalledTimes(2);
    });

    it("Shift+Enter declines with no send bar or nothing to send, and sends through the registered bar", () => {
        const b = find("files:send-comments");
        expect(b.keys).toBe("Shift:Enter");
        expect(b.when?.(on)).toBe(true);
        expect(b.when?.({ ...on, modalOpen: true })).toBe(false);
        expect(b.run(on)).toBe(false);
        const send = vi.fn(() => false);
        const unregister = registerCommentSend(send);
        expect(b.run(on)).toBe(false);
        send.mockReturnValue(true);
        expect(b.run(on)).toBe(true);
        expect(send).toHaveBeenCalledTimes(2);
        unregister();
        expect(b.run(on)).toBe(false);
        expect(send).toHaveBeenCalledTimes(2);
    });

    it("an old send bar's teardown leaves the bar that replaced it registered", () => {
        const first = vi.fn(() => true);
        const second = vi.fn(() => true);
        const dropFirst = registerCommentSend(first);
        const dropSecond = registerCommentSend(second);
        dropFirst();
        expect(find("files:send-comments").run(on)).toBe(true);
        expect(second).toHaveBeenCalledOnce();
        expect(first).not.toHaveBeenCalled();
        dropSecond();
    });

    it("Escape inside compare returns to the range compare was entered from", () => {
        globalStore.set(diffScopeAtom, compare);
        find("files:exit-compare").run(on);
        expect(globalStore.get(diffScopeAtom)).toEqual({ ...compare, range: { kind: "working" } });
    });
});

describe("Code keys, posture and the tree", () => {
    const code: KeyContext = { surface: "code", editable: false, modalOpen: false, leader: null };
    const find = (id: string) => buildCodeBindings(stubModel()).find((b) => b.id === id)!;

    afterEach(() => {
        vi.unstubAllGlobals();
        globalStore.set(codeTreeFocusedAtom, false);
        globalStore.set(codeIndexAtom, null);
        globalStore.set(codeViewModeAtom, "preview");
        globalStore.set(codeCursorAtom, null);
        vi.mocked(startCreate).mockClear();
    });

    it.each(["code:refresh", "code:diff"])("%s is live on the Code surface out of a field and a modal", (id) => {
        const b = find(id);
        expect(b.when!(code)).toBe(true);
        expect(b.when!({ ...code, surface: "cockpit" })).toBe(false);
        expect(b.when!({ ...code, editable: true })).toBe(false);
        expect(b.when!({ ...code, modalOpen: true })).toBe(false);
    });

    it("code:back and code:forward are live on Code with focus in an editable field", () => {
        for (const id of ["code:back", "code:forward"]) {
            const b = find(id);
            expect(b.when!({ surface: "code", editable: true, modalOpen: false, leader: null })).toBe(true);
            expect(b.when!({ ...code, surface: "cockpit" })).toBe(false);
            expect(b.when!({ ...code, modalOpen: true })).toBe(false);
        }
    });

    it("code:diff and code:blame are off in a plain folder", () => {
        globalStore.set(codeIndexAtom, { paths: [], isRepo: false, truncated: false });
        expect(find("code:diff").when!(code)).toBe(false);
        expect(find("code:blame").when!(code)).toBe(false);
    });

    it("save is bound to the Code surface alone, whatever focus holds", () => {
        const b = find("code:save");
        expect(b.when!({ ...code, editable: true })).toBe(true);
        expect(b.when!({ ...ctx("cockpit"), editable: true })).toBe(false);
    });

    it.each([
        "code:search",
        "code:focus-tree",
        "code:focus-editor",
        "code:definition",
        "code:references",
        "code:symbols",
    ])("%s is live on the Code surface, from the editor too, but not under a modal", (id) => {
        const b = find(id);
        expect(b.when!(code)).toBe(true);
        expect(b.when!({ ...code, editable: true })).toBe(true);
        expect(b.when!({ ...code, surface: "cockpit" })).toBe(false);
        expect(b.when!({ ...code, modalOpen: true })).toBe(false);
    });

    it("moves the tree cursor on j and lets the key pass at the last row", () => {
        globalStore.set(codeIndexAtom, { paths: ["a.ts", "b.ts"], isRepo: true, truncated: false });
        globalStore.set(codeCursorAtom, "a.ts");
        expect(find("code:tree-next").run(code)).toBeUndefined();
        expect(globalStore.get(codeCursorAtom)).toBe("b.ts");
        expect(find("code:tree-next").run(code)).toBe(false);
        expect(find("code:tree-prev").run(code)).toBeUndefined();
        expect(globalStore.get(codeCursorAtom)).toBe("a.ts");
        expect(find("code:tree-prev").run(code)).toBe(false);
    });

    it("n starts a new file and Shift+N a new folder", () => {
        find("code:new-file").run(code);
        expect(startCreate).toHaveBeenLastCalledWith(false);
        find("code:new-folder").run(code);
        expect(startCreate).toHaveBeenLastCalledWith(true);
        expect(startCreate).toHaveBeenCalledTimes(2);
    });

    // the tree is focused one frame after the sidebar opens, so a focus() before that lands on a hidden node
    it("waits a frame to focus the tree once the collapsed sidebar has been opened", () => {
        const treeFocus = vi.fn();
        const tree = { closest: () => null, focus: treeFocus };
        const opener = { classList: { contains: () => false }, click: vi.fn(), focus: vi.fn() };
        vi.stubGlobal("document", {
            querySelector: (selector: string) => (selector.includes("Expand Code sidebar") ? opener : tree),
        });
        const frames: (() => void)[] = [];
        vi.stubGlobal("window", { requestAnimationFrame: (cb: () => void) => frames.push(cb) });

        find("code:focus-tree").run(code);

        expect(treeFocus).not.toHaveBeenCalled();
        expect(frames).toHaveLength(1);
        frames[0]();
        expect(treeFocus).toHaveBeenCalledOnce();
    });

    it("F12 and Shift+F12 let the key pass with no word at the caret", () => {
        vi.mocked(caretWord).mockReturnValue(null);
        expect(find("code:definition").run(code)).toBe(false);
        expect(find("code:references").run(code)).toBe(false);
        expect(goToDefinition).not.toHaveBeenCalled();
        expect(findReferences).not.toHaveBeenCalled();
    });

    it("F12 looks up the caret word's definition, and Shift+F12 its references", () => {
        vi.mocked(caretWord).mockReturnValue({ word: "openPath", lang: "ts" });
        // the sidebar opener is looked up in the DOM; there is none here
        vi.stubGlobal("document", { querySelector: () => null });
        const model = stubModel();
        const def = buildCodeBindings(model).find((b) => b.id === "code:definition")!;
        expect(def.run(code)).toBeUndefined();
        expect(goToDefinition).toHaveBeenLastCalledWith(model, "openPath", "ts");
        expect(find("code:references").run(code)).toBeUndefined();
        expect(findReferences).toHaveBeenLastCalledWith("openPath");
        vi.mocked(caretWord).mockReturnValue(null);
    });

    it("Ctrl+Shift+O opens the search seeded with @", () => {
        const model = {
            ...stubModel(),
            paletteOpenAtom: atom(false),
            paletteSeedAtom: atom<string | null>(null) as PrimitiveAtom<string | null>,
        };
        buildCodeBindings(model as any)
            .find((b) => b.id === "code:symbols")!
            .run(code);
        expect(globalStore.get(model.paletteSeedAtom)).toBe("@");
        expect(globalStore.get(model.paletteOpenAtom)).toBe(true);
    });
});

describe("brainstorm check review keys", () => {
    const nav: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
    const typing: KeyContext = { ...nav, editable: true };
    const REVIEW_KEYS = [
        "agent:brainstorm-review-next",
        "agent:brainstorm-review-prev",
        "agent:brainstorm-review-open",
        "agent:brainstorm-review-keep",
        "agent:brainstorm-review-restore",
    ];
    // one change waiting on keep or put back, one new guess, one decision left as it was
    const checked: BrainstormFile = {
        v: 1,
        title: "Forecast",
        spec: "docs/spec.md",
        question: null,
        working: null,
        parts: [
            {
                id: "grain",
                title: "Forecast grain",
                state: "guess",
                was: "Daily, for every field.",
                body: "Daily event_count.",
                why: "builder question 1",
            },
            { id: "torch", title: "The move to PyTorch", state: "guess", body: "A shared torch base." },
            { id: "intent", title: "Intent and why", state: "yours", body: "Why it exists." },
        ],
        history: [],
        done: true,
        check: {
            yours: [{ q: "What should the forecast act on?", a: "event_count", into: ["grain"] }],
            calls: [],
            answered: [],
            touched: ["grain"],
        },
        run: null,
    };
    let model: any;
    const all = () => [...buildGlobalBindings(model), ...buildListNavBindings(model), ...buildAgentBindings(model)];
    const find = (id: string) => all().find((b) => b.id === id)!;
    const active = (id: string, c: KeyContext = nav) => find(id).when!(c);
    const claiming = (key: string, c: KeyContext = nav) =>
        availableBindings(all(), c)
            .filter((b) => b.keys === key)
            .map((b) => b.id);
    const withFile = (file: BrainstormFile) => updateBrainstorm("a1", (s) => ({ ...s, file }));

    beforeEach(() => {
        vi.mocked(sendBrainstorm).mockClear();
        vi.mocked(pickPart).mockClear();
        vi.stubGlobal("document", { activeElement: null });
        model = {
            ...stubModel("a1"),
            surfaceAtom: atom<SurfaceKey>("agent"),
            agentsAtom: atom([{ id: "a1", name: "Agent", blockId: "b1" }]),
        };
        attachBrainstorm("a1", { topic: "forecast", cwd: "C:\\p" }, 0);
        withFile(checked);
        setBrainstormMode("a1", "brainstorm", 1);
    });

    afterEach(() => {
        detachBrainstorm("a1");
        vi.unstubAllGlobals();
    });

    it("in the review, j k Enter y u are the review's; Ctrl+Tab still moves agents", () => {
        // y and u are live only on a row with that pick
        setReviewCursor("a1", "grain");
        for (const id of REVIEW_KEYS) {
            expect(active(id), id).toBe(true);
        }
        expect(active("cycle-agent-next")).toBe(true);
        expect(active("cycle-agent-prev")).toBe(true);
        for (const key of ["j", "k", "Enter", "y", "u"]) {
            expect(claiming(key), key).toHaveLength(1);
        }
    });

    it("typing in the answer box or an edit box types: no review key is live", () => {
        for (const id of REVIEW_KEYS) {
            expect(active(id, typing), id).toBe(false);
        }
    });

    it("the talk view and the terminal keep j/k on the agents, and nothing claims y or u", () => {
        withFile({ ...checked, check: null });
        for (const id of REVIEW_KEYS) {
            expect(active(id), id).toBe(false);
        }
        expect(active("agent:next-j")).toBe(true);
        expect(active("agent:prev-k")).toBe(true);
        expect(claiming("y")).toEqual([]);
        expect(claiming("u")).toEqual([]);
        withFile(checked);
        setBrainstormMode("a1", "terminal", 2);
        expect(active("agent:brainstorm-review-next")).toBe(false);
        expect(active("agent:next-j")).toBe(true);
    });

    it("a builder question in the main area is not the review; the review opened over it is", () => {
        withFile({
            ...checked,
            check: { ...checked.check!, yours: [...checked.check!.yours, { q: "A day with no row?" }] },
        });
        expect(active("agent:brainstorm-review-next")).toBe(false);
        expect(active("agent:next-j")).toBe(true);
        openBrainstormDesign("a1", true);
        expect(active("agent:brainstorm-review-next")).toBe(true);
    });

    it("another focused agent keeps its j/k", () => {
        globalStore.set(model.focusIdAtom, "a2");
        expect(active("agent:brainstorm-review-next")).toBe(false);
        expect(active("agent:next-j")).toBe(true);
    });

    it("j and k move the cursor over the changed rows then the new ones, stopping at both ends", () => {
        find("agent:brainstorm-review-next").run(nav);
        expect(getBrainstorm("a1")!.review.cursor).toBe("grain");
        find("agent:brainstorm-review-next").run(nav);
        expect(getBrainstorm("a1")!.review.cursor).toBe("torch");
        find("agent:brainstorm-review-next").run(nav);
        expect(getBrainstorm("a1")!.review.cursor).toBe("torch");
        find("agent:brainstorm-review-prev").run(nav);
        expect(getBrainstorm("a1")!.review.cursor).toBe("grain");
    });

    it("y picks keep and u picks put mine back, each for the cursor row", () => {
        setReviewCursor("a1", "grain");
        find("agent:brainstorm-review-keep").run(nav);
        find("agent:brainstorm-review-restore").run(nav);
        expect(vi.mocked(pickPart).mock.calls.map((c) => [c[1], c[2]])).toEqual([
            ["grain", "keep"],
            ["grain", "restore"],
        ]);
        expect(vi.mocked(pickPart).mock.calls[0][0]).toMatchObject({ id: "a1", blockId: "b1" });
        expect(sendBrainstorm).not.toHaveBeenCalled();
    });

    it("on a guess y picks confirm and u passes the key on, picking nothing", () => {
        setReviewCursor("a1", "torch");
        find("agent:brainstorm-review-keep").run(nav);
        expect(vi.mocked(pickPart).mock.calls.map((c) => [c[1], c[2]])).toEqual([["torch", "confirm"]]);
        expect(find("agent:brainstorm-review-restore").run(nav)).toBe(false);
        expect(pickPart).toHaveBeenCalledTimes(1);
    });

    it("while the agent writes y and u pass the key on, as the row's buttons are locked", () => {
        setReviewCursor("a1", "grain");
        withFile({ ...checked, working: "Rewriting the forecast grain" });
        expect(find("agent:brainstorm-review-keep").run(nav)).toBe(false);
        expect(find("agent:brainstorm-review-restore").run(nav)).toBe(false);
        expect(pickPart).not.toHaveBeenCalled();
    });

    it("with no cursor row y and u pass the key on, and Enter goes to the page", () => {
        expect(find("agent:brainstorm-review-keep").run(nav)).toBe(false);
        expect(find("agent:brainstorm-review-restore").run(nav)).toBe(false);
        expect(find("agent:brainstorm-review-open").run(nav)).toBe(TO_PAGE);
        expect(sendBrainstorm).not.toHaveBeenCalled();
    });

    it("Enter opens and closes the cursor row, and leaves a focused button its own press", () => {
        setReviewCursor("a1", "grain");
        find("agent:brainstorm-review-open").run(nav);
        expect(getBrainstorm("a1")!.review.open).toEqual({ grain: true });
        find("agent:brainstorm-review-open").run(nav);
        expect(getBrainstorm("a1")!.review.open).toEqual({ grain: false });
        vi.stubGlobal("document", { activeElement: { tagName: "BUTTON" } });
        expect(find("agent:brainstorm-review-open").run(nav)).toBe(TO_PAGE);
        expect(getBrainstorm("a1")!.review.open).toEqual({ grain: false });
    });
});

describe("sessions surface bindings", () => {
    const on = ctx("sessions");
    const search = () => buildSessionsBindings().find((b) => b.id === "sessions:search")!;
    afterEach(() => vi.unstubAllGlobals());

    it("sessions:search focuses the search field on the sessions surface", () => {
        const el = { focus: vi.fn() };
        const querySelector = vi.fn(() => el);
        vi.stubGlobal("document", { querySelector });
        const b = search();
        expect(b.keys).toBe("/");
        expect(b.when!(on)).toBe(true);
        expect(b.when!(ctx("files"))).toBe(false);
        expect(b.when!({ ...on, editable: true })).toBe(false);
        expect(b.when!({ ...on, modalOpen: true })).toBe(false);
        expect(b.run(on)).toBeUndefined();
        expect(querySelector).toHaveBeenCalledWith("[data-sessions-search]");
        expect(el.focus).toHaveBeenCalledOnce();
    });

    it("sessions:search lets the key pass when the field is not on screen", () => {
        vi.stubGlobal("document", { querySelector: () => null });
        expect(search().run(on)).toBe(false);
    });
});

describe("settings surface bindings", () => {
    const on = ctx("settings");
    const search = () => buildSettingsBindings().find((b) => b.id === "settings:search")!;
    afterEach(() => vi.unstubAllGlobals());

    it("settings:search focuses the search field on the settings surface", () => {
        const el = { focus: vi.fn() };
        const querySelector = vi.fn(() => el);
        vi.stubGlobal("document", { querySelector });
        const b = search();
        expect(b.keys).toBe("/");
        expect(b.when!(on)).toBe(true);
        expect(b.when!(ctx("sessions"))).toBe(false);
        expect(b.when!({ ...on, editable: true })).toBe(false);
        expect(b.when!({ ...on, modalOpen: true })).toBe(false);
        expect(b.run(on)).toBeUndefined();
        expect(querySelector).toHaveBeenCalledWith("[data-settings-search]");
        expect(el.focus).toHaveBeenCalledOnce();
    });
});

describe("Rendered ask dock keys", () => {
    const nav: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
    const multi = { question: "Which?", multiSelect: true, options: [{ label: "x" }, { label: "y" }] };
    let model: any;
    const byId = (id: string) => buildAgentBindings(model).find((b) => b.id === id)!;
    const dock = (shown: boolean) =>
        vi.stubGlobal("document", {
            activeElement: null,
            querySelector: (sel: string) =>
                shown && sel === "[data-cockpit-surface-wrap] [data-rendered-ask]" ? {} : null,
        });

    beforeEach(() => {
        dock(true);
        const selAtom = atom<Record<string, Record<number, Set<number>>>>({});
        model = {
            ...stubModel("a1"),
            agentsAtom: atom<any[]>([
                { id: "a1", agent: "claude", blockId: "b1", state: "asking", ask: { questions: [multi] } },
            ]),
            answerSelAtom: selAtom,
            answerTextAtom: atom({}),
            answerTabAtom: atom({}),
            toggleAnswer: vi.fn((id: string, qi: number, oi: number) =>
                globalStore.set(selAtom, { [id]: { [qi]: new Set([oi]) } })
            ),
            submitAnswer: vi.fn(),
        };
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("a digit picks a multi-select option and Enter sends the answer", () => {
        expect(byId("agent:permission-choice-2").run(nav)).not.toBe(false);
        expect(model.toggleAnswer).toHaveBeenCalledWith("a1", 0, 1);
        expect(byId("agent:ask-submit").run(nav)).not.toBe(false);
        expect(model.submitAnswer).toHaveBeenCalledWith("a1");
    });

    it("Enter with nothing picked sends nothing", () => {
        byId("agent:ask-submit").run(nav);
        expect(model.submitAnswer).not.toHaveBeenCalled();
    });

    it("lets the keys pass while no dock is on screen", () => {
        dock(false);
        expect(byId("agent:permission-choice-1").run(nav)).toBe(false);
        expect(byId("agent:ask-submit").run(nav)).toBe(false);
        expect(byId("agent:ask-back").run(nav)).toBe(false);
        expect(model.toggleAnswer).not.toHaveBeenCalled();
    });

    describe("Backspace on a question of several parts", () => {
        const single = (question: string) => ({ question, options: [{ label: "x" }, { label: "y" }] });
        const tab = () => globalStore.get(model.answerTabAtom as PrimitiveAtom<Record<string, number>>).a1;

        beforeEach(() => {
            model.agentsAtom = atom<any[]>([
                {
                    id: "a1",
                    agent: "claude",
                    blockId: "b1",
                    state: "asking",
                    ask: { questions: [single("q1"), single("q2"), single("q3")] },
                },
            ]);
            globalStore.set(model.answerTabAtom, { a1: 1 });
        });

        afterEach(() => {
            globalStore.set(cockpitZoomAtom, null);
        });

        it("selects the previous part, stops at the first, and a digit there re-marks it", () => {
            expect(byId("agent:ask-back").run(nav)).not.toBe(false);
            expect(tab()).toBe(0);
            // the first part keeps the key, so a second press does nothing else
            expect(byId("agent:ask-back").run(nav)).not.toBe(false);
            expect(tab()).toBe(0);
            byId("agent:permission-choice-2").run(nav);
            expect(model.toggleAnswer).toHaveBeenCalledWith("a1", 0, 1);
        });

        it("goes back on the Cockpit zoom's docked question too", () => {
            globalStore.set(cockpitZoomAtom, "a1");
            vi.stubGlobal("document", {
                activeElement: null,
                querySelector: (sel: string) => (sel === "[data-cockpit-zoom-center] [data-rendered-ask]" ? {} : null),
            });
            const zoom: KeyContext = { ...nav, surface: "cockpit" };
            expect(byId("agent:ask-back").when!(zoom)).toBe(true);
            expect(byId("agent:ask-back").run(zoom)).not.toBe(false);
            expect(tab()).toBe(0);
        });

        it("lets the key pass on a question of one part and in a text field", () => {
            model.agentsAtom = atom<any[]>([
                { id: "a1", agent: "claude", blockId: "b1", state: "asking", ask: { questions: [single("q1")] } },
            ]);
            globalStore.set(model.answerTabAtom, { a1: 0 });
            expect(byId("agent:ask-back").run(nav)).toBe(false);
            expect(byId("agent:ask-back").when!({ ...nav, editable: true })).toBe(false);
        });
    });
});

describe("brainstorm o opens the canvas window", () => {
    const nav: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
    const RAIL = "Rail.dc.html";
    const STRIP = "Strip.dc.html";
    const PAGE = "Page.dc.html";
    const asked: BrainstormFile = {
        v: 1,
        title: "Lag",
        spec: "",
        canvas: "lag-canvas",
        question: {
            n: 2,
            text: "Which layout?",
            part: "layout",
            options: [
                { label: "Rail", detail: "", boards: [RAIL] },
                { label: "Strip", detail: "", boards: [STRIP] },
            ],
        },
        working: null,
        parts: [{ id: "layout", title: "Layout", state: "asked", body: "" }],
        history: [],
        done: false,
        check: null,
        run: null,
    };
    // the check's review: grain has a board, torch none
    const checked: BrainstormFile = {
        ...asked,
        question: null,
        parts: [
            { id: "grain", title: "Forecast grain", state: "guess", was: "Daily.", body: "Hourly.", boards: [PAGE] },
            { id: "torch", title: "The move to PyTorch", state: "guess", body: "A shared torch base." },
        ],
        done: true,
        check: { yours: [{ q: "Grain?", a: "hourly", into: ["grain"] }], calls: [], answered: [], touched: ["grain"] },
    };
    let model: any;
    const all = () => [...buildGlobalBindings(model), ...buildListNavBindings(model), ...buildAgentBindings(model)];
    const claiming = (c: KeyContext = nav) =>
        all()
            .filter((b) => b.keys === "o" && b.when?.(c) !== false)
            .map((b) => b.id);
    const press = () =>
        all()
            .find((b) => b.id === "agent:brainstorm-window")!
            .run(nav);
    const arrange = (file: BrainstormFile) =>
        updateBrainstorm("a1", (s) => ({
            ...s,
            file,
            boards: [RAIL, STRIP, PAGE].map((name) => ({ name, x: 0, y: 0, w: 1440, h: 900 })),
        }));
    // the answer row a digit focused: data-brainstorm-option's index
    const focusAnswer = (i: number | null) =>
        vi.stubGlobal("document", {
            activeElement:
                i == null
                    ? null
                    : {
                          closest: () => ({
                              getAttribute: (a: string) => (a === "data-brainstorm-option" ? String(i) : null),
                          }),
                      },
            querySelector: () => null,
        });
    // the window's tabs once the canvas poller has read the boards
    const tabBoards = () => {
        updateCanvas("a1", (s) => ({
            ...s,
            boards: [RAIL, STRIP, PAGE].map((name) => ({ name, x: 0, y: 0, w: 1440, h: 900 })),
        }));
        return canvasWindowScope()?.tabs.map((t) => t.board);
    };

    beforeEach(() => {
        focusAnswer(null);
        model = {
            ...stubModel("a1"),
            surfaceAtom: atom<SurfaceKey>("agent"),
            agentsAtom: atom([{ id: "a1", name: "Agent", blockId: "b1" }]),
        };
        attachBrainstorm("a1", { topic: "lag", cwd: "/p" }, 0);
        arrange(asked);
        setBrainstormMode("a1", "brainstorm", 1);
    });

    afterEach(() => {
        closeCanvasWindow();
        detachBrainstorm("a1");
        detachCanvas("a1");
        vi.unstubAllGlobals();
    });

    it("on the shown question opens the window on the focused answer's board, its tabs the question's", () => {
        focusAnswer(1);
        expect(claiming()).toEqual(["agent:brainstorm-window"]);
        press();
        expect(globalStore.get(canvasWindowAtom)).toBe("a1");
        expect(tabBoards()).toEqual([RAIL, STRIP]);
        expect(canvasWindowScope()?.source).toMatchObject({ kind: "question", n: 2 });
        expect(getCanvas("a1")).toMatchObject({ topic: "lag-canvas", board: STRIP, all: false });
    });

    it("with no answer focused it opens on the scope's first tab", () => {
        press();
        expect(getCanvas("a1")?.board).toBe(RAIL);
    });

    it("in the review it opens the window on the cursor part's board, every mockup a tab", () => {
        arrange(checked);
        setReviewCursor("a1", "grain");
        press();
        expect(tabBoards()).toEqual([RAIL, STRIP, PAGE]);
        expect(canvasWindowScope()?.source).toEqual({ kind: "canvas" });
        expect(getCanvas("a1")?.board).toBe(PAGE);
    });

    it.each([
        ["the question closed", () => arrange({ ...asked, question: null })],
        ["the agent writing over it", () => arrange({ ...asked, working: "Writing it up." })],
        [
            "no board to show",
            () => arrange({ ...asked, question: { ...asked.question!, options: [{ label: "Rail", detail: "" }] } }),
        ],
        ["the design list", () => openBrainstormDesign("a1", true)],
        [
            "a cursor part without boards",
            () => {
                arrange(checked);
                setReviewCursor("a1", "torch");
            },
        ],
        ["the brainstorm not shown", () => setBrainstormMode("a1", "terminal", 2)],
    ])("does nothing with %s", (_, setup) => {
        setup();
        expect(claiming()).toEqual([]);
        expect(press()).toBe(false);
        expect(globalStore.get(canvasWindowAtom)).toBeNull();
    });

    it("does nothing while a field is focused", () => {
        expect(claiming({ ...nav, editable: true })).toEqual([]);
    });
});

describe("the Cockpit's zoomed view", () => {
    const key = (k: string) =>
        ({ key: k, code: "", control: false, shift: false, cmd: false, option: false, meta: false, alt: false }) as any;
    const ZOOMED = "zoomed-agent";
    const model = {
        ...stubModel(),
        surfaceAtom: atom<SurfaceKey>("cockpit"),
        paletteOpenAtom: atom(false),
        newAgentOpenAtom: atom(false),
    } as any;
    const all = () => [...buildGlobalBindings(model), ...buildListNavBindings(model), ...buildCockpitBindings()];
    // the binding that took the key, or null when none did: the dispatcher's walk, top layer first
    const press = (k: string, c: KeyContext = ctx()): string | null => {
        const r = matchBinding(key(k), c, all());
        for (const b of r.kind === "run" ? r.candidates : []) {
            const result = b.run(c);
            if (result === TO_PAGE) {
                return null;
            }
            if (result !== false) {
                return b.id;
            }
        }
        return null;
    };
    const ws = () => globalStore.get(workspaceAtom(ZOOMED));

    beforeEach(() => {
        globalStore.set(model.surfaceAtom, "cockpit");
        globalStore.set(cockpitZoomAtom, ZOOMED);
        openWorkspaceTab(ZOOMED, { kind: "run", runId: "r1", view: "tasks" });
        openWorkspaceTab(ZOOMED, { kind: "docs", selected: null });
        openWorkspaceTab(ZOOMED, { kind: "run", runId: "r1", view: "tasks" });
        // the zoom's tabs join without moving the keyboard, which stays on the transcript
        setKeyboardSide(null);
    });

    afterEach(() => {
        globalStore.set(cockpitZoomAtom, null);
        closeWorkspaceTab(ZOOMED, "run:r1");
        closeWorkspaceTab(ZOOMED, "docs");
        vi.unstubAllGlobals();
    });

    it("] and [ step the pane's tabs, wrapping, and leave the surface", () => {
        expect(press("]")).not.toBeNull();
        expect(ws().active).toBe("docs");
        expect(press("]")).not.toBeNull();
        expect(ws().active).toBe("run:r1");
        expect(press("[")).not.toBeNull();
        expect(ws().active).toBe("docs");
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    it("] reopens a collapsed pane on the next tab", () => {
        setWorkspaceCollapsed(ZOOMED, true);
        press("]");
        expect(ws()).toMatchObject({ active: "docs", collapsed: false });
    });

    it("d collapses the pane and restores it", () => {
        expect(press("d")).not.toBeNull();
        expect(ws().collapsed).toBe(true);
        press("d");
        expect(ws().collapsed).toBe(false);
    });

    it("x closes the shown tab, and the next shown one after it", () => {
        expect(press("x")).toBe("pane:close");
        expect(ws().tabs.map((t) => t.kind)).toEqual(["docs"]);
        press("x");
        expect(ws().tabs).toEqual([]);
        expect(press("x")).toBeNull();
    });

    it("passes [ ] x and d on when the session has no pane", () => {
        closeWorkspaceTab(ZOOMED, "run:r1");
        closeWorkspaceTab(ZOOMED, "docs");
        expect([press("]"), press("["), press("x"), press("d")]).toEqual([null, null, null, null]);
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    it("l puts the keyboard on the pane; Esc there returns it to the transcript, focus on the host, and the next Esc leaves the zoom", () => {
        const focus = vi.fn();
        const surface = { focus, checkVisibility: () => false };
        const inPane = { closest: (sel: string) => (sel === "[data-workspace-pane]" ? {} : null) };
        vi.stubGlobal("document", { activeElement: null, body: {}, querySelector: () => surface });
        expect(press("l")).toBe("pane:to-pane");
        expect(globalStore.get(keyboardSideAtom)).toBe(ZOOMED);
        vi.stubGlobal("document", {
            activeElement: inPane,
            body: {},
            querySelector: (sel: string) => (sel === "[data-cockpit-surface]" ? surface : null),
        });
        expect(press("Escape")).toBe("pane:return");
        expect(globalStore.get(keyboardSideAtom)).toBeNull();
        expect(focus).toHaveBeenCalledOnce();
        expect(press("Escape")).toBe("cockpit:zoom-back");
    });

    it("→ and ← move the keyboard as l and h do, and pass on with no pane beside the transcript", () => {
        vi.stubGlobal("document", { activeElement: null, body: {}, querySelector: () => null });
        expect(press("ArrowLeft")).toBeNull();
        expect(press("ArrowRight")).toBe("pane:to-pane-arrow");
        expect(globalStore.get(keyboardSideAtom)).toBe(ZOOMED);
        expect(press("ArrowRight")).toBeNull();
        expect(press("ArrowLeft")).toBe("pane:to-left-arrow");
        expect(globalStore.get(keyboardSideAtom)).toBeNull();
        setWorkspaceCollapsed(ZOOMED, true);
        expect(press("ArrowRight")).toBeNull();
    });

    it("Esc from an expanded pane restores it and returns the keyboard to the transcript", () => {
        setWorkspaceExpanded(ZOOMED, true);
        expect(press("Escape")).toBe("pane:return");
        expect(ws().expanded).toBe(false);
        expect(globalStore.get(keyboardSideAtom)).toBeNull();
        expect(globalStore.get(cockpitZoomAtom)).toBe(ZOOMED);
    });

    it("PgDn pages the side holding the keyboard: the transcript, then the pane's shown tab", () => {
        const page = vi.fn();
        globalStore.set(transcriptNavAtom, {
            agentId: ZOOMED,
            step: vi.fn(),
            newest: vi.fn(),
            open: vi.fn(),
            passes: () => false,
            page,
        });
        // the shown tab's scroller: 2000 tall in a 500 view, 20 px lines
        const scroller = { scrollTop: 0, clientHeight: 500, scrollHeight: 2000 };
        const pane = { checkVisibility: () => true, querySelector: () => null, querySelectorAll: () => [scroller] };
        vi.stubGlobal("document", {
            activeElement: null,
            body: {},
            querySelector: () => null,
            querySelectorAll: (sel: string) => (sel === "[data-workspace-pane]" ? [pane] : []),
        });
        vi.stubGlobal("getComputedStyle", () => ({ overflowY: "auto", lineHeight: "20px", scrollPaddingTop: "auto" }));
        // the transcript keys are the Agent builder's, registered for the zoom too
        const withTranscript = [...all(), ...buildAgentBindings(model)];
        const pressAll = (k: string): string | null => {
            const r = matchBinding(key(k), ctx(), withTranscript);
            return (r.kind === "run" ? r.candidates : []).find((b) => b.run(ctx()) !== false)?.id ?? null;
        };
        try {
            expect(pressAll("PageDown")).toBe("transcript:page-down");
            expect(page).toHaveBeenCalledWith("down");
            press("l");
            expect(pressAll("PageDown")).toBe("pane:page-down");
            expect(scroller.scrollTop).toBe(480);
            expect(pressAll("End")).toBe("pane:bottom");
            expect(scroller.scrollTop).toBe(1500);
            expect(page).toHaveBeenCalledOnce();
        } finally {
            globalStore.set(transcriptNavAtom, null);
        }
    });

    it("Esc returns to the grid", () => {
        expect(press("Escape")).not.toBeNull();
        expect(globalStore.get(cockpitZoomAtom)).toBeNull();
    });

    it("an open output peek holds j and k, and Esc or Enter closes it, the zoom staying", () => {
        const step = vi.fn();
        globalStore.set(transcriptNavAtom, {
            agentId: ZOOMED,
            step,
            newest: vi.fn(),
            open: vi.fn(),
            passes: () => false,
            page: vi.fn(),
        });
        vi.stubGlobal("document", { activeElement: null, querySelector: () => null });
        const withTranscript = [...all(), ...buildAgentBindings(model)];
        const pressAll = (k: string) => {
            const r = matchBinding(key(k), ctx(), withTranscript);
            (r.kind === "run" ? r.candidates : []).find((b) => b.run(ctx()) !== false);
        };
        const peek = { parentId: "zoom:j1", taskId: "j1" };
        try {
            globalStore.set(shellTaskPeekAtom, peek);
            pressAll("j");
            pressAll("k");
            expect(step).not.toHaveBeenCalled();
            pressAll("Escape");
            expect(globalStore.get(shellTaskPeekAtom)).toBeNull();
            expect(globalStore.get(cockpitZoomAtom)).toBe(ZOOMED);
            globalStore.set(shellTaskPeekAtom, peek);
            pressAll("Enter");
            expect(globalStore.get(shellTaskPeekAtom)).toBeNull();
            expect(globalStore.get(cockpitZoomAtom)).toBe(ZOOMED);
        } finally {
            globalStore.set(shellTaskPeekAtom, null);
            globalStore.set(transcriptNavAtom, null);
        }
    });

    it("Enter and Esc stay the composer's while it has focus", () => {
        const typing = { ...ctx(), editable: true };
        expect([press("Escape", typing), press("Enter", typing)]).toEqual([null, null]);
        expect(globalStore.get(cockpitZoomAtom)).toBe(ZOOMED);
    });
});

describe("transcript keys", () => {
    const nav: KeyContext = { surface: "agent", editable: false, modalOpen: false, leader: null };
    const model = {
        ...stubModel("r"),
        agentsAtom: atom<any[]>([{ id: "r", state: "idle", agent: "claude", blockId: "blk-r" }]),
        // the tree's order, which j and k would step the focus through
        focusOrderAtom: atom(["q", "r", "s"]),
        focusReplyAtom: atom(false),
    } as any;
    const find = (id: string) => buildAgentBindings(model).find((b) => b.id === id)!;
    let open: "acted" | "pass" | "none" = "acted";
    const transcript = {
        agentId: "r",
        step: vi.fn(),
        newest: vi.fn(),
        page: vi.fn(),
        open: vi.fn(() => open),
        passes: () => open === "pass",
    };

    beforeEach(() => {
        open = "acted";
        globalStore.set(viewModeAtom("r"), "rendered");
        globalStore.set(transcriptNavAtom, transcript);
        vi.stubGlobal("document", { activeElement: null, querySelector: () => null });
    });

    afterEach(() => {
        globalStore.set(transcriptNavAtom, null);
        vi.clearAllMocks();
        vi.unstubAllGlobals();
    });

    it.each([
        ["transcript:next", "j", 1],
        ["transcript:prev", "k", -1],
        ["transcript:next-down", "ArrowDown", 1],
        ["transcript:prev-up", "ArrowUp", -1],
    ])("%s (%s) steps the cursor by %d", (id, keys, delta) => {
        const b = find(id);
        expect(b.keys).toBe(keys);
        b.run(nav);
        expect(transcript.step).toHaveBeenCalledWith(delta);
    });

    it("Shift+G resumes following", () => {
        const b = find("transcript:newest");
        expect(b.keys).toBe("Shift:g");
        b.run(nav);
        expect(transcript.newest).toHaveBeenCalledOnce();
    });

    const PAGE_KEYS = [
        ["transcript:page-down", "PageDown", "down"],
        ["transcript:page-up", "PageUp", "up"],
        ["transcript:top", "Home", "top"],
        ["transcript:bottom", "End", "bottom"],
    ] as const;

    it.each(PAGE_KEYS)("%s (%s) pages the transcript: %s", (id, keys, move) => {
        const b = find(id);
        expect(b.keys).toBe(keys);
        b.run(nav);
        expect(transcript.page).toHaveBeenCalledWith(move);
    });

    it.each(PAGE_KEYS)("%s (%s) stays a field's", (id) => {
        expect(find(id).when({ ...nav, editable: true })).toBe(false);
    });

    describe("a view with no cursor: a finished worker's transcript, a subagent's", () => {
        const pager = { agentId: "", page: vi.fn() };
        afterEach(() => {
            globalStore.set(transcriptPagerAtom, null);
            globalStore.set(focusSubagentAtom, null);
            globalStore.set(model.focusIdAtom, "r");
        });

        it.each([
            ["a finished worker", "ended:run1:t-1", () => globalStore.set(model.focusIdAtom, "ended:run1:t-1")],
            ["a subagent", "s1", () => globalStore.set(focusSubagentAtom, { parentId: "r", agentId: "s1" } as any)],
        ])("%s's view pages, and the transcript under it does not", (_name, id, show) => {
            show();
            globalStore.set(transcriptPagerAtom, { ...pager, agentId: id });
            find("transcript:page-down").run(nav);
            expect(pager.page).toHaveBeenCalledWith("down");
            expect(transcript.page).not.toHaveBeenCalled();
        });

        it("a view not shown pages nothing", () => {
            globalStore.set(transcriptPagerAtom, { ...pager, agentId: "gone" });
            globalStore.set(focusSubagentAtom, { parentId: "r", agentId: "s1" } as any);
            expect(find("transcript:page-down").when(nav)).toBe(false);
        });
    });

    it.each([
        ["acted", undefined],
        ["pass", false],
        ["none", TO_PAGE],
    ] as const)("Enter's %s reads as %s to the dispatcher", (result, want) => {
        open = result;
        expect(find("transcript:open").run(nav)).toBe(want);
    });

    it("a focused button keeps its own Enter", () => {
        vi.stubGlobal("document", { activeElement: { tagName: "BUTTON" }, querySelector: () => null });
        expect(find("transcript:open").run(nav)).toBe(false);
        expect(transcript.open).not.toHaveBeenCalled();
    });

    describe("under an open output peek (a job's, a shell task's)", () => {
        const all = () => [...buildGlobalBindings(model), ...buildListNavBindings(model), ...buildAgentBindings(model)];
        // the binding that took the key: the dispatcher's walk, top layer first
        const press = (k: string): string | null => {
            const r = matchBinding({ key: k, code: "" } as any, nav, all());
            return (r.kind === "run" ? r.candidates : []).find((b) => b.run(nav) !== false)?.id ?? null;
        };
        beforeEach(() => {
            globalStore.set(model.focusIdAtom, "r");
            globalStore.set(shellTaskPeekAtom, { parentId: "transcript:j1", taskId: "j1" });
        });
        afterEach(() => globalStore.set(shellTaskPeekAtom, null));

        it.each(["j", "k", "ArrowDown", "ArrowUp"])("%s moves nothing under it", (k) => {
            expect(press(k)).not.toBeNull();
            expect(transcript.step).not.toHaveBeenCalled();
            expect(globalStore.get(model.focusIdAtom)).toBe("r");
            expect(globalStore.get(shellTaskPeekAtom)).not.toBeNull();
        });

        it("Enter closes it, acting on no transcript entry", () => {
            press("Enter");
            expect(globalStore.get(shellTaskPeekAtom)).toBeNull();
            expect(transcript.open).not.toHaveBeenCalled();
        });

        it("a focused button keeps its own Enter", () => {
            vi.stubGlobal("document", { activeElement: { tagName: "BUTTON" }, querySelector: () => null });
            press("Enter");
            expect(globalStore.get(shellTaskPeekAtom)).not.toBeNull();
        });
    });
});
