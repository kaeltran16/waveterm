// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// The dispatcher table: key + state -> outcome, over every binding the builders register. It passed on the dispatcher
// that ran the first active binding for a key, and has to pass unchanged on the layered one, which is how "no key
// changes meaning" is proven. Rows may be added; a row changes only with a chunk that changes that key's meaning. A
// "page" row whose state also arms a lower binding on the same key pins a decline: that binding would take the key if
// the upper one's guard or decline were lost.

import { resmonOpenAtom } from "@/app/cockpit/resmonstore";
import { escapeMenusOpenAtom } from "@/app/hook/useEscapeClose";
import { registerModal } from "@/app/modals/modalstack";
import { contextMenuAtom } from "@/app/store/contextmenu";
import { globalStore } from "@/app/store/jotaiStore";
import type { AgentsViewModel, SurfaceKey } from "@/app/view/agents/agents";
import type { BrainstormFile } from "@/app/view/agents/brainstormmodel";
import {
    attachBrainstorm,
    detachBrainstorm,
    openBrainstormDesign,
    openBrainstormHistory,
    setBrainstormMode,
    setReviewCursor,
    updateBrainstorm,
} from "@/app/view/agents/brainstormstore";
import {
    attachCanvas,
    canvasWindowAtom,
    detachCanvas,
    openCanvasWindow,
    setCanvasMode,
    setMarking,
    updateCanvas,
} from "@/app/view/agents/canvasstore";
import { cockpitZoomAtom } from "@/app/view/agents/cockpitsessionstore";
import { ignoreWsAtom } from "@/app/view/agents/diffoptions";
import { diffScopeAtom } from "@/app/view/agents/diffscopeatom";
import { docReviewAtom } from "@/app/view/agents/docreview";
import { historyFiltersAtom } from "@/app/view/agents/githistorystore";
import { fallbackFocusAtom } from "@/app/view/agents/focusfallback";
import { NO_FILTERS } from "@/app/view/agents/historyquery";
import { judgeRecordsAtom, setJudgeMode } from "@/app/view/agents/judgestore";
import { railStateAtom, railVisibleAtom, terminalFullscreenAtom } from "@/app/view/agents/railstore";
import { viewModeAtom } from "@/app/view/agents/renderedmode";
import { renamingRowAtom } from "@/app/view/agents/rowrenameatom";
import { shellTaskPeekAtom } from "@/app/view/agents/shelltasksstore";
import { focusSubagentAtom } from "@/app/view/agents/subagentsstore";
import { transcriptNavAtom } from "@/app/view/agents/transcriptcursorstore";
import { parseUnifiedDiff } from "@/app/view/agents/unifieddiff";
import { usageLensAtom, usageWorkItemAtom, usageWorkScopeAtom } from "@/app/view/agents/usagestore";
import { cockpitBoardAtom } from "@/app/view/agents/usecockpitkeyboard";
import { changesPatchAtom } from "@/app/view/agents/workspacechangesstore";
import { EMPTY_WORKSPACE, HUB_PANE, type WorkspaceState, type WorkspaceTab } from "@/app/view/agents/workspacemodel";
import {
    keyboardSideAtom,
    openWorkspaceTab,
    setKeyboardSide,
    setWorkspaceCollapsed,
    setWorkspaceExpanded,
    workspaceAtom,
} from "@/app/view/agents/workspacestore";
import { boardOwnsEscapeAtom, registerBoardEscape } from "@/app/view/boards/boardstore";
import { codePeekFocusedAtom } from "@/app/view/code/codepeekstore";
import { codeTreeFocusedAtom } from "@/app/view/code/codestore";
import { effortDetailAtom } from "@/app/view/jarvis/effortstore";
import { finalShotsViewerOpenAtom } from "@/app/view/jarvis/finalshotsstore";
import { graphPeekOpenAtom, openHubTab, showHubHistory, trackerMenuAtom } from "@/app/view/jarvis/jarvisstore";
import { petPeekOpenAtom } from "@/app/view/jarvis/petstore";
import { dagModalStateAtom } from "@/app/view/orchestrate/dagmodalstate";
import * as keyutil from "@/util/keyutil";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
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
    buildListNavBindings,
    buildMemoryBindings,
    buildResMonBindings,
    buildSessionsBindings,
    buildSettingsBindings,
} from "./bindings";
import { handleWaveEvent, initKeybindingDispatcher } from "./dispatcher";
import { activeLeaderAtom } from "./leaderatom";
import { listNavAtom } from "./listnav";
import { bindingsAtom } from "./store";
import type { Binding, KeyContext } from "./types";

// the tests never render the cockpit surface, and its component tree is most of this file's import time
vi.mock("@/app/view/agents/cockpitsurface", () => ({ CockpitSurface: () => null }));
// the router loads from the backend; a row records which binding took the key, not where the open lands
vi.mock("@/app/view/jarvis/openref", async (orig) => ({
    ...(await orig<typeof import("@/app/view/jarvis/openref")>()),
    openTarget: vi.fn(async () => ({ ok: true })),
    peekTarget: vi.fn(async () => ({ ok: true })),
}));

// --- the harness ---

let model: AgentsViewModel;
let id: string;
let seq = 0;
const dom = new Map<string, Element>();
const doc = { activeElement: null as Element | null, querySelector: (sel: string) => dom.get(sel) ?? null };
const ran: string[] = [];
const cleanups: (() => void)[] = [];
let unbind: () => void = () => {};

function el(tagName: string): Element {
    return {
        tagName,
        disabled: false,
        isContentEditable: false,
        closest: () => null,
        focus() {},
        click() {},
        getAttribute: () => null,
        hasAttribute: () => false,
        checkVisibility: () => true,
        classList: { contains: () => false },
    } as unknown as Element;
}

function makeModel(): AgentsViewModel {
    return {
        surfaceAtom: atom<SurfaceKey>("cockpit"),
        paletteOpenAtom: atom(false),
        paletteSeedAtom: atom(""),
        newAgentOpenAtom: atom(false),
        newRunOpenAtom: atom(false),
        newInitiativeOpenAtom: atom(false),
        newProjectOpenAtom: atom(false),
        projectOverviewAtom: atom(null),
        focusIdAtom: atom<string | undefined>(undefined),
        focusOrderAtom: atom<string[]>([]),
        focusReplyAtom: atom(false),
        agentsAtom: atom<any[]>([]),
        terminalsAtom: atom<any[]>([]),
        answerSelAtom: atom({}),
        answerTextAtom: atom({}),
        answerTabAtom: atom({}),
        cycleFocus: vi.fn(),
        toggleAnswer: vi.fn(),
        submitAnswer: vi.fn(),
    } as unknown as AgentsViewModel;
}

// every builder the app registers, in the order it mounts them, each run recorded as it is called
function registerAll(): void {
    const noop = () => {};
    const all = [
        ...buildGlobalBindings(model),
        ...buildListNavBindings(model),
        ...buildResMonBindings(model),
        ...buildAgentBindings(model),
        ...buildCockpitBindings(),
        ...buildFilesBindings(),
        ...buildSessionsBindings(),
        ...buildSettingsBindings(),
        ...buildMemoryBindings(),
        ...buildCodeBindings(model),
        ...buildJarvisBindings(),
        ...buildFinalShotsBindings({ scenario: noop, shot: noop, zoom: noop, steps: noop, close: noop }),
        ...buildCanvasWindowBindings(noop),
    ];
    const watched: Binding[] = all.map((b) => ({
        ...b,
        run: (ctx: KeyContext) => {
            const result = b.run(ctx);
            ran.push(b.id);
            return result;
        },
    }));
    globalStore.set(bindingsAtom, watched);
}

// "Ctrl:Shift:b", "Shift:n", "Space", "Escape", "1"
function keyEvent(token: string): WaveKeyboardEvent {
    const parts = token.split(":");
    let key = parts.pop()!;
    const mods = new Set(parts);
    if (key === "Space") {
        key = " ";
    }
    if (mods.has("Shift") && key.length === 1) {
        key = key.toUpperCase();
    }
    return keyutil.adaptFromReactOrNativeKeyEvent({
        type: "keydown",
        key,
        code: "",
        location: 0,
        repeat: false,
        ctrlKey: mods.has("Ctrl"),
        shiftKey: mods.has("Shift"),
        altKey: mods.has("Alt"),
        metaKey: false,
    } as KeyboardEvent);
}

// the outcome of the last press: the id of the binding whose run consumed it, "leader" (a leader opened), "reset" (the
// key was consumed by the leader closing) or "page" (the key was not consumed)
function press(keys: string): string {
    let handled = false;
    for (const k of keys.split(" ")) {
        ran.length = 0;
        handled = handleWaveEvent(keyEvent(k));
    }
    if (!handled) {
        return "page";
    }
    if (ran.length > 0) {
        return ran[ran.length - 1];
    }
    return globalStore.get(activeLeaderAtom) != null ? "leader" : "reset";
}

// --- states ---

const set = <T>(a: PrimitiveAtom<T>, v: T) => globalStore.set(a, v);
// the stub model's atoms are all primitive, though the view model types some read-only, and its rows carry only the
// fields the bindings read
const setModel = <T>(a: Atom<T>, v: unknown) => globalStore.set(a as PrimitiveAtom<T>, v as T);
const surface = (s: SurfaceKey) => set(model.surfaceAtom, s);
const typing = () => (doc.activeElement = el("TEXTAREA"));
const buttonFocused = () => (doc.activeElement = el("BUTTON"));
const present = (...selectors: string[]) => selectors.forEach((s) => dom.set(s, el("BUTTON")));
// the docked permission prompt's choice, inside its host's Rendered view: the Agent surface's, or the zoom's center
const permissionBand = (i: number, host = AGENT_HOST) =>
    present(`${host} [data-permission-band] [data-permission-choice="${i}"]`);
const escapeMenu = () => set(escapeMenusOpenAtom, 1);
// the inputs i enters: the Agent surface's message box or the focused agent's xterm, and the Cockpit zoom's box
const AGENT_BOX = "[data-cockpit-surface-wrap] [data-rendered-composer] textarea";
const ZOOM_BOX = "[data-cockpit-zoom-center] [data-rendered-composer] textarea";
const xterm = () => `[data-cockpit-surface-wrap] [data-agent-terminal="${id}"] .xterm-helper-textarea`;

// the focused agent on the Agent surface: a session that cannot render, so its center is the Terminal
function agent(): void {
    surface("agent");
    setModel(model.agentsAtom, [{ id, name: "Agent", blockId: "b1", state: "idle" }]);
    setModel(model.focusOrderAtom, ["before", id, "after"]);
    set(model.focusIdAtom, id);
}

// the focused agent showing the Rendered view, with the workspace pane beside it
function rendered(): void {
    agent();
    setModel(model.agentsAtom, [{ id, name: "Agent", blockId: "b1", state: "idle", agent: "claude" }]);
    globalStore.set(viewModeAtom(id), "rendered");
}

// the same agent showing the Terminal view, which it could flip to Rendered
function renderableTerminal(): void {
    rendered();
    globalStore.set(viewModeAtom(id), "terminal");
}

// the focused agent's session has a judge to show
const judged = () => setModel(judgeRecordsAtom(id), [{ id: "j1" }]);

// the Rendered view of an agent asking a question, with its ask dock drawn
function askingRendered(): void {
    rendered();
    setModel(model.agentsAtom, [{ id, name: "Agent", blockId: "b1", state: "asking", agent: "claude" }]);
    present(`${AGENT_HOST} [data-rendered-ask]`);
}

function plainTerminal(): void {
    agent();
    setModel(model.terminalsAtom, [{ id, state: "idle", kind: "terminal" }]);
}

function canvas(ready = true, boards = 2, agentId = id): void {
    attachCanvas(agentId, { topic: "t", dir: "/p/.superpowers/design/t", projectDir: "/p" }, 0);
    if (ready) {
        updateCanvas(agentId, (s) => ({
            ...s,
            status: "ready",
            boards: [
                { name: "Main.dc.html", x: 0, y: 0, w: 1440, h: 900 },
                { name: "States.dc.html", x: 0, y: 0, w: 1440, h: 900 },
            ].slice(0, boards),
        }));
    }
}

function canvasShown(): void {
    agent();
    canvas();
    setCanvasMode(id, "canvas", 1);
}

function canvasWindow(): void {
    agent();
    canvas();
    openCanvasWindow(id, { board: "Main.dc.html" });
}

function renderedCanvasTab(boards = 2): void {
    rendered();
    canvas(true, boards);
    openWorkspaceTab(id, { kind: "canvas" });
}

const options = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `a${i}`, detail: "" }));

// a question with three answers, waiting on the user
const ASKING: BrainstormFile = {
    v: 1,
    title: "On-call",
    spec: "",
    question: { n: 5, text: "Which layout?", part: "layout", options: options(3) },
    working: null,
    parts: [{ id: "layout", title: "Layout", state: "asked", body: "" }],
    history: [],
    done: false,
    check: null,
    run: null,
} as BrainstormFile;

// the same question with a mockup for each answer, which o opens in the canvas window
const ASKING_MOCKUPS: BrainstormFile = {
    ...ASKING,
    canvas: "oncall-canvas",
    question: {
        ...ASKING.question!,
        options: ["Rail.dc.html", "Strip.dc.html"].map((board, i) => ({ label: `a${i}`, detail: "", boards: [board] })),
    },
};

// the builder check's review: one change waiting on keep or put back, one new guess, one decision left as it was
const CHECKED: BrainstormFile = {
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
} as BrainstormFile;

// a conductor's kickoff asking its third line, with three answers
const KICKOFF_FILE: BrainstormFile = {
    v: 1,
    title: "Consumer lag paging",
    spec: "",
    question: { n: 3, text: "q", part: "failedif", options: options(3) },
    working: null,
    parts: [],
    history: [],
    done: false,
    check: null,
    run: null,
    kickoff: {
        effort: "e1",
        done: "Every consumer group pages its owning team.",
        notdoing: "No new dashboards.",
        failedif: "",
        landing: "branch",
    },
} as BrainstormFile;

function brainstorm(file: BrainstormFile, shown = true, agentId = id): void {
    attachBrainstorm(agentId, { topic: "bs", cwd: "/p" }, 0);
    updateBrainstorm(agentId, (s) => ({ ...s, file }));
    if (shown) {
        setBrainstormMode(id, "brainstorm", 1);
    }
}

function renderedBrainstormTab(): void {
    rendered();
    brainstorm(ASKING, false);
    openWorkspaceTab(id, { kind: "brainstorm" });
}

function kickoff(): void {
    rendered();
    brainstorm(KICKOFF_FILE, false);
    kickoffEffort();
    openWorkspaceTab(id, { kind: "initiative", effortId: "e1" });
}

// the initiative whose kickoff is under way
function kickoffEffort(): void {
    const effort = {
        otype: "effort",
        oid: "e1",
        version: 1,
        title: "T",
        status: "active",
        chunks: [{ label: "a", status: "pending", updatedts: 0 }],
        createdts: 0,
        updatedts: 0,
        autonomy: { state: "kickoff" },
    } as Effort;
    set(effortDetailAtom, new Map([["effort:e1", effort]]));
}

function runGraph(mode: "lanes" | "focus"): void {
    rendered();
    openWorkspaceTab(id, { kind: "run", runId: "r1", view: "graph", graph: { mode, focus: "t-7", trail: ["t-3"] } });
}

// the on-screen Rendered view's transcript draws stops: its nav is published for `agentId`, and its Enter answers `open`
const transcript = (agentId = id, open: "acted" | "pass" | "none" = "acted") =>
    set(transcriptNavAtom, {
        agentId,
        step() {},
        newest() {},
        page() {},
        open: () => open,
        passes: () => open === "pass",
    });
const zoomedTranscript = (open: "acted" | "pass" | "none" = "acted") => transcript(`zoomed-${id}`, open);

const subagent = () => set(focusSubagentAtom, { parentId: id, agentId: "s1" } as any);
const shellTask = () => set(shellTaskPeekAtom, { parentId: id, taskId: "t1" } as any);

// the Cockpit with a session zoomed; with tabs, its workspace pane holds two
function zoom(tabs: boolean): void {
    surface("cockpit");
    const zid = `zoomed-${id}`;
    set(cockpitZoomAtom, zid);
    if (tabs) {
        openWorkspaceTab(zid, { kind: "run", runId: "r1", view: "tasks" });
        openWorkspaceTab(zid, { kind: "docs", selected: null });
        // the zoom's tabs join without moving the keyboard, which stays on the transcript
        left();
    }
}

const zoomKey = () => `zoomed-${id}`;

// the Cockpit board as its surface publishes it, every action acting; acts: false has nothing under the cursor
function board(acts = true): void {
    surface("cockpit");
    const act = () => acts;
    set(cockpitBoardAtom, {
        hasStops: act,
        canDismiss: act,
        move: act,
        resize: act,
        zoom: act,
        dismiss: act,
        open: act,
    });
}

// the rows a tab key presses, inside its host's container: the Agent surface's (its Terminal center too) or the zoom's
const AGENT_HOST = "[data-cockpit-surface-wrap]";
const ZOOM_HOST = "[data-cockpit-surface]";
// the zoom's Rendered view, whose docked question and permission prompt answer from its transcript side
const ZOOM_CENTER = "[data-cockpit-zoom-center]";

// the zoomed session asking a question with two answers, its dock drawn in the zoom's center; the roster keeps whoever
// it already holds
function zoomAsking(): void {
    zoom(true);
    const question = { question: "Which layout?", header: "Layout", options: options(2) };
    setModel(model.agentsAtom, [
        ...globalStore.get(model.agentsAtom),
        {
            id: zoomKey(),
            name: "Zoomed",
            blockId: "b2",
            state: "asking",
            agent: "claude",
            ask: { questions: [question] },
        },
    ]);
    present(`${ZOOM_CENTER} [data-rendered-ask]`);
}

const answerRow = (host = AGENT_HOST) => present(`${host} [data-brainstorm-pane] [data-brainstorm-option="0"]`);
const kickoffRow = (host = AGENT_HOST) => present(`${host} [data-kickoff-tab] [data-kickoff-option="0"]`);

// the zoom showing one of its session's tabs, which a user open gives the keyboard
function zoomTab(tab: WorkspaceTab): void {
    zoom(false);
    openWorkspaceTab(zoomKey(), tab);
}

// the zoom's Brainstorm tab asking a question whose answers each have a mockup on the canvas
function zoomBrainstorm(): void {
    brainstorm(ASKING_MOCKUPS, false, zoomKey());
    updateBrainstorm(zoomKey(), (s) => ({
        ...s,
        boards: ["Rail.dc.html", "Strip.dc.html"].map((name) => ({ name, x: 0, y: 0, w: 1440, h: 900 })),
    }));
    zoomTab({ kind: "brainstorm" });
}

function zoomKickoff(): void {
    kickoffEffort();
    brainstorm(KICKOFF_FILE, false, zoomKey());
    zoomTab({ kind: "initiative", effortId: "e1" });
}

// a Changes tab with one hunk to walk, for the session whose patch is loaded
function changesWithHunk(agentId: string): void {
    set(railStateAtom, {
        cwd: "/p",
        branch: "main",
        isRepo: true,
        changes: { files: [{ path: "a.ts", status: "M", adds: 1, dels: 1 }], adds: 1, dels: 1 },
        ref: "abc",
    });
    const patch = ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -3,1 +3,1 @@", "-old x", "+x"];
    set(changesPatchAtom, { agentId, files: parseUnifiedDiff(patch.join("\n")), truncated: false, ignoreWs: false });
}

function zoomChanges(): void {
    zoomTab({ kind: "changes", selected: null });
    changesWithHunk(zoomKey());
}

function renderedChanges(): void {
    rendered();
    openWorkspaceTab(id, { kind: "changes", selected: null });
    changesWithHunk(id);
}

// the Rendered Brainstorm tab in the builder check's review, its cursor on a decision
function renderedReview(): void {
    rendered();
    brainstorm(CHECKED, false);
    openWorkspaceTab(id, { kind: "brainstorm" });
    setReviewCursor(id, "grain");
}

// which side has the keyboard: the left one (the transcript, Hub's index), or the pane a user open moved it to
const left = () => setKeyboardSide(null);
const paneSide = (paneKey: string) => setKeyboardSide(paneKey);

// the focused agent's Rendered pane with two tabs, the second shown
function renderedTwoTabs(): void {
    rendered();
    openWorkspaceTab(id, { kind: "changes", selected: null });
    openWorkspaceTab(id, { kind: "docs", selected: null });
}

// Hub with its list published, as the Brief does
function hub(opts: { peek?: boolean } = {}): void {
    surface("jarvis");
    set(listNavAtom, {
        surface: "jarvis",
        navigableIds: ["r1", "r2"],
        cursorId: "r1",
        setCursor() {},
        activate() {},
        ...(opts.peek ? { peekTarget: () => ({ kind: "agent", tabId: "t1" }) } : {}),
    } as any);
}

const hubTabs = () => openHubTab({ kind: "run", runId: "r1", view: "tasks" });
const hubGraph = () =>
    openHubTab({ kind: "run", runId: "r1", view: "graph", graph: { mode: "focus", focus: "t-7", trail: ["t-3"] } });

function compare(): void {
    surface("files");
    set(diffScopeAtom, {
        repo: { origin: { kind: "agent", id: "a1" }, label: "a1" },
        range: { kind: "compare", base: "main", head: "feat", form: "mergebase", from: { kind: "working" } },
    } as any);
}

function filtered(): void {
    surface("files");
    set(historyFiltersAtom, { ...NO_FILTERS, author: "me" });
}

function usageDrilled(): void {
    surface("usage");
    set(usageLensAtom, "work");
    set(usageWorkScopeAtom, "proj:/p");
}

function boardOwnsEscape(): void {
    surface("boards");
    const reg = registerBoardEscape(() => {});
    reg.setOwns(true);
    cleanups.push(() => reg.unregister());
}

function modalShell(): void {
    cleanups.push(registerModal("equivalence-test"));
}

const dagModal = () => set(dagModalStateAtom, { kind: "live", dagOref: "dag:run-1", error: "" } as any);

// --- the table ---

type Row = [name: string, arrange: () => void, keys: string, want: string];

const ROWS: Row[] = [
    // the leader against same-letter singles
    ["g opens the leader", agent, "g", "leader"],
    ["g f is Diff, not fullscreen", agent, "g f", "go:files"],
    ["f alone is fullscreen", agent, "f", "agent:fullscreen"],
    ["g b is Code, with a brainstorm to open", () => (agent(), brainstorm(ASKING, false)), "g b", "go:code"],
    ["b alone opens the brainstorm", () => (agent(), brainstorm(ASKING, false)), "b", "agent:brainstorm-open"],
    ["g c is Hub, with a canvas to open", () => (agent(), canvas()), "g c", "go:jarvis"],
    ["c alone opens the canvas", () => (agent(), canvas()), "c", "agent:canvas-open"],
    ["g d falls back to the surface's d", agent, "g d", "agent:toggle-rail"],
    ["g j falls back to the surface's j", agent, "g j", "agent:next-j"],
    ["g x with no meaning closes the leader", agent, "g x", "reset"],
    ["Escape under the leader closes it", agent, "g Escape", "reset"],
    ["a chord under the leader closes it and runs", agent, "g Ctrl:1", "surface:cockpit"],

    // the editable posture: the terminal holds focus
    ["typing: j is the agent's", () => (agent(), typing()), "j", "page"],
    ["typing: bare g is the agent's", () => (agent(), typing()), "g", "page"],
    ["typing: Ctrl+G opens the leader", () => (agent(), typing()), "Ctrl:g", "leader"],
    ["typing: Ctrl+G f is Diff", () => (agent(), typing()), "Ctrl:g f", "go:files"],
    ["typing: Ctrl+G d reaches the surface's d", () => (agent(), typing()), "Ctrl:g d", "agent:toggle-rail"],
    ["typing: Ctrl+G Escape closes the leader", () => (agent(), typing()), "Ctrl:g Escape", "reset"],
    ["typing: a digit stays off under the leader", () => (agent(), typing()), "Ctrl:g 1", "reset"],
    ["typing: Escape is the terminal's", () => (agent(), typing()), "Escape", "page"],
    ["typing: F11 is fullscreen", () => (agent(), typing()), "F11", "agent:fullscreen-chord"],
    ["typing: Shift+Escape returns to the nav", () => (agent(), typing()), "Shift:Escape", "agent:return-nav"],
    ["typing: Hub's Enter is the field's", () => (hub(), typing()), "Enter", "page"],
    ["typing: the list's j stays off under the leader", () => (hub(), typing()), "Ctrl:g j", "reset"],

    // the Final shots viewer over Hub's list
    [
        "Final shots: ArrowUp",
        () => (hub(), set(finalShotsViewerOpenAtom, true)),
        "ArrowUp",
        "final-shots:prev-scenario",
    ],
    [
        "Final shots: ArrowLeft",
        () => (hub(), set(finalShotsViewerOpenAtom, true)),
        "ArrowLeft",
        "final-shots:prev-shot",
    ],
    ["Final shots: Escape", () => (hub(), set(finalShotsViewerOpenAtom, true)), "Escape", "final-shots:close"],
    ["Final shots: the list's j stands down", () => (hub(), set(finalShotsViewerOpenAtom, true)), "j", "page"],
    ["Final shots: ] stands down", () => (hub(), hubTabs(), set(finalShotsViewerOpenAtom, true)), "]", "page"],
    ["Final shots closed: ArrowUp is the list's", hub, "ArrowUp", "list:prev"],
    ["Final shots closed: Escape goes home", hub, "Escape", "surface:back-home"],

    // the canvas window over the Agent surface
    ["canvas window: m marks", canvasWindow, "m", "canvas-window:mark-start"],
    ["canvas window: m stops marking", () => (canvasWindow(), setMarking(id, true)), "m", "canvas-window:mark-stop"],
    ["canvas window: [", canvasWindow, "[", "canvas-window:prev"],
    ["canvas window: a digit", canvasWindow, "1", "canvas-window:digit-1"],
    ["canvas window: Escape", canvasWindow, "Escape", "canvas-window:escape"],
    ["canvas window: the tree's j stands down", canvasWindow, "j", "page"],
    ["canvas window: the agent's c stands down", canvasWindow, "c", "page"],
    ["canvas window: the note keeps Escape", () => (canvasWindow(), typing()), "Escape", "page"],
    [
        "canvas window: Escape over an escape menu",
        () => (canvasWindow(), escapeMenu()),
        "Escape",
        "canvas-window:escape",
    ],
    [
        "canvas window left set on Hub: Escape goes home",
        () => (hub(), set(canvasWindowAtom, id)),
        "Escape",
        "surface:back-home",
    ],

    // the Resource Manager popover
    ["Resource Manager: ArrowDown", () => set(resmonOpenAtom, true), "ArrowDown", "resmon:next"],
    ["Resource Manager: Enter", () => set(resmonOpenAtom, true), "Enter", "resmon:enter"],
    ["Resource Manager: x", () => set(resmonOpenAtom, true), "x", "resmon:kill"],
    ["Resource Manager: Escape", () => set(resmonOpenAtom, true), "Escape", "resmon:close"],
    ["Resource Manager: ] stands down", () => set(resmonOpenAtom, true), "]", "page"],
    ["Resource Manager over Hub: ArrowDown", () => (hub(), set(resmonOpenAtom, true)), "ArrowDown", "resmon:next"],
    ["Resource Manager over Hub: Escape", () => (hub(), set(resmonOpenAtom, true)), "Escape", "resmon:close"],
    ["Resource Manager on the Agent surface: f stands down", () => (agent(), set(resmonOpenAtom, true)), "f", "page"],
    [
        "Resource Manager under the palette: Escape is the palette's",
        () => (set(resmonOpenAtom, true), set(model.paletteOpenAtom, true)),
        "Escape",
        "page",
    ],
    [
        "Resource Manager: Escape over an escape menu",
        () => (set(resmonOpenAtom, true), escapeMenu()),
        "Escape",
        "resmon:close",
    ],

    // the avatar popup
    ["avatar popup: the agent's f stands down", () => (agent(), set(petPeekOpenAtom, true)), "f", "page"],
    ["avatar popup: the agent's Escape stands down", () => (agent(), set(petPeekOpenAtom, true)), "Escape", "page"],
    ["avatar popup: Hub's Enter stands down", () => (hub(), set(petPeekOpenAtom, true)), "Enter", "page"],
    ["avatar popup: Hub's j stands down", () => (hub(), set(petPeekOpenAtom, true)), "j", "page"],
    ["avatar popup: Hub's Escape stands down", () => (hub(), set(petPeekOpenAtom, true)), "Escape", "page"],

    // a context menu
    [
        "context menu: Hub's ArrowDown stands down",
        () => (hub(), set(contextMenuAtom, { items: [], x: 0, y: 0 })),
        "ArrowDown",
        "page",
    ],
    [
        "context menu: Hub's Escape stands down",
        () => (hub(), set(contextMenuAtom, { items: [], x: 0, y: 0 })),
        "Escape",
        "page",
    ],

    // an escape menu (useEscapeClose) owns Escape over every surface's own
    ["escape menu: over the agent", () => (agent(), escapeMenu()), "Escape", "page"],
    ["escape menu: over Hub", () => (hub(), escapeMenu()), "Escape", "page"],
    ["escape menu: over a subagent", () => (agent(), subagent(), escapeMenu()), "Escape", "page"],
    ["escape menu: over a shell task peek", () => (agent(), shellTask(), escapeMenu()), "Escape", "page"],
    [
        "escape menu: over the code peek",
        () => (agent(), set(codePeekFocusedAtom, true), escapeMenu()),
        "Escape",
        "page",
    ],
    ["escape menu: over the Cockpit zoom", () => (zoom(true), escapeMenu()), "Escape", "page"],
    ["escape menu: over Diff compare", () => (compare(), escapeMenu()), "Escape", "page"],
    ["escape menu: over Diff filters", () => (filtered(), escapeMenu()), "Escape", "page"],
    ["escape menu: over Hub's plan menu", () => (hub(), set(trackerMenuAtom, "c1"), escapeMenu()), "Escape", "page"],
    ["escape menu: over Usage drilled", () => (usageDrilled(), escapeMenu()), "Escape", "page"],
    ["escape menu: over a board owning Escape", () => (boardOwnsEscape(), escapeMenu()), "Escape", "page"],
    [
        "escape menu: over the brainstorm history",
        () => (agent(), brainstorm(ASKING), openBrainstormHistory(id, true), escapeMenu()),
        "Escape",
        "page",
    ],
    ["escape menu: over the Run graph in Focus", () => (runGraph("focus"), escapeMenu()), "Escape", "page"],

    // other overlays that own Escape themselves
    ["a ModalShell over Hub keeps Escape", () => (hub(), modalShell()), "Escape", "page"],
    ["the DAG modal over Hub keeps Escape", () => (hub(), dagModal()), "Escape", "page"],
    ["the DAG modal over Hub keeps Enter", () => (hub(), dagModal()), "Enter", "page"],
    // only Hub mounts the modal, so its state left set elsewhere owns nothing there
    [
        "the DAG modal left set on Diff: Escape goes home",
        () => (surface("files"), dagModal()),
        "Escape",
        "surface:back-home",
    ],

    // the Cockpit's zoom
    ["zoom: ] steps the pane's tabs", () => zoom(true), "]", "pane:next"],
    ["zoom: [ steps the pane's tabs", () => zoom(true), "[", "pane:prev"],
    ["zoom: x closes the shown tab", () => zoom(true), "x", "pane:close"],
    ["zoom: d collapses the pane", () => zoom(true), "d", "pane:toggle"],
    ["zoom without tabs: ] does nothing, and does not cycle surfaces", () => zoom(false), "]", "page"],
    ["zoom without tabs: [ does nothing", () => zoom(false), "[", "page"],
    ["zoom without tabs: x does nothing", () => zoom(false), "x", "page"],
    ["zoom without tabs: d does nothing", () => zoom(false), "d", "page"],
    ["zoom, left side: l moves the keyboard to the pane", () => zoom(true), "l", "pane:to-pane"],
    ["zoom, left side: h does nothing", () => zoom(true), "h", "page"],
    ["zoom, pane side: h moves the keyboard left", () => (zoom(true), paneSide(zoomKey())), "h", "pane:to-left"],
    [
        "zoom, pane side: Escape returns the keyboard to the transcript",
        () => (zoom(true), paneSide(zoomKey())),
        "Escape",
        "pane:return",
    ],
    ["zoom: Enter with no transcript drawn does nothing", () => zoom(true), "Enter", "page"],
    ["zoom: Shift+Enter opens the session", () => zoom(true), "Shift:Enter", "cockpit:zoom-open"],
    ["zoom: a focused button keeps Enter", () => (zoom(true), buttonFocused()), "Enter", "page"],
    ["zoom: Escape returns to the grid", () => zoom(true), "Escape", "cockpit:zoom-back"],
    ["zoom: Space returns to the board", () => zoom(true), "Space", "cockpit:zoom-space"],
    [
        "zoom: Space returns to the board with focus anywhere",
        () => (zoom(false), board()),
        "Space",
        "cockpit:zoom-space",
    ],
    ["zoom: a field keeps Space", () => (zoom(true), typing()), "Space", "page"],
    ["zoom: ArrowRight is not the board's", () => (zoom(false), board()), "ArrowRight", "page"],
    ["zoom: the composer keeps Escape", () => (zoom(true), typing()), "Escape", "page"],
    ["zoom: the composer keeps Enter", () => (zoom(true), typing()), "Enter", "page"],
    ["zoom: i enters the zoom's box", () => (zoom(false), present(ZOOM_BOX)), "i", "cockpit:zoom-insert"],
    ["zoom box: Shift+Escape leaves it", () => (zoom(true), typing()), "Shift:Escape", "agent:return-nav"],
    ["zoom kept on Diff: ] does nothing", () => (zoom(true), surface("files")), "]", "page"],
    ["zoom kept on the Agent surface: d is the rail's", () => (zoom(true), agent()), "d", "agent:toggle-rail"],
    ["Cockpit grid: ] does nothing", () => surface("cockpit"), "]", "page"],
    ["Cockpit grid: [ does nothing", () => surface("cockpit"), "[", "page"],
    // the board's keys need no focus inside it: the harness's focus is on nothing, as <body>
    ["Cockpit board: d dismisses the session", board, "d", "cockpit:dismiss"],
    ["Cockpit board: Enter opens the session", board, "Enter", "cockpit:open"],
    ["Cockpit board: Space zooms the session", board, "Space", "cockpit:zoom"],
    ["Cockpit board: ArrowDown moves the cursor", board, "ArrowDown", "cockpit:move-down"],
    ["Cockpit board: ArrowLeft moves the cursor", board, "ArrowLeft", "cockpit:move-left"],
    ["Cockpit board: Alt+ArrowRight resizes the tile", board, "Alt:ArrowRight", "cockpit:resize-right"],
    ["Cockpit board: Alt+ArrowUp resizes the tile", board, "Alt:ArrowUp", "cockpit:resize-up"],
    ["Cockpit board: a key with nothing to act on passes to the page", () => board(false), "Enter", "page"],
    ["Cockpit board: a field keeps Enter", () => (board(), typing()), "Enter", "page"],
    ["Cockpit board: a field keeps d", () => (board(), typing()), "d", "page"],
    ["Cockpit board: Ctrl+ArrowDown is not the board's", board, "Ctrl:ArrowDown", "page"],
    ["Cockpit board: a modal keeps Space", () => (board(), set(model.paletteOpenAtom, true)), "Space", "page"],

    // Hub
    ["Hub without tabs: ] does nothing, and does not cycle surfaces", hub, "]", "page"],
    ["Hub without tabs: [ does nothing", hub, "[", "page"],
    ["Hub without tabs: x does nothing", hub, "x", "page"],
    ["Hub without tabs: d does nothing", hub, "d", "page"],
    ["Hub with tabs: ] steps the pane", () => (hub(), hubTabs()), "]", "pane:next"],
    ["Hub with tabs: [ steps the pane", () => (hub(), hubTabs()), "[", "pane:prev"],
    ["Hub with tabs: x closes the tab", () => (hub(), hubTabs()), "x", "pane:close"],
    ["Hub with tabs: d collapses the pane", () => (hub(), hubTabs()), "d", "pane:toggle"],
    ["Hub, History shown: x does nothing", () => (hub(), showHubHistory()), "x", "page"],
    ["Hub graph peek: x stands down", () => (hub(), hubTabs(), set(graphPeekOpenAtom, true)), "x", "page"],
    ["Hub plan menu: d stands down", () => (hub(), hubTabs(), set(trackerMenuAtom, "c1")), "d", "page"],
    ["Hub: a dropdown keeps x", () => (hub(), hubTabs(), escapeMenu()), "x", "page"],
    ["Hub: a field keeps d", () => (hub(), hubTabs(), typing()), "d", "page"],
    ["Hub: a field keeps ArrowLeft", () => (hub(), hubTabs(), paneSide(HUB_PANE), typing()), "ArrowLeft", "page"],
    ["Hub, left side: l moves the keyboard to the pane", () => (hub(), hubTabs()), "l", "pane:to-pane"],
    [
        "Hub, pane side: h moves the keyboard to the index",
        () => (hub(), hubTabs(), paneSide(HUB_PANE)),
        "h",
        "pane:to-left",
    ],
    [
        "Hub, pane side: Escape returns the keyboard to the index",
        () => (hub(), hubTabs(), paneSide(HUB_PANE)),
        "Escape",
        "pane:return",
    ],
    ["Hub with tabs, left side: Escape goes home", () => (hub(), hubTabs()), "Escape", "surface:back-home"],
    ["Hub graph peek: ] stands down", () => (hub(), hubTabs(), set(graphPeekOpenAtom, true)), "]", "page"],
    ["Hub graph peek: Escape is the peek's", () => (hub(), set(graphPeekOpenAtom, true)), "Escape", "page"],
    ["Hub graph peek: Shift+G closes it", () => (hub(), set(graphPeekOpenAtom, true)), "Shift:g", "jarvis:graph-peek"],
    [
        "Hub graph peek: r stands down",
        () => (hub(), set(graphPeekOpenAtom, true), present("[data-new-run]")),
        "r",
        "page",
    ],
    [
        "Hub plan menu: Escape closes it",
        () => (hub(), set(trackerMenuAtom, "c1")),
        "Escape",
        "jarvis:close-tracker-menu",
    ],
    ["Hub plan menu: ] stands down", () => (hub(), hubTabs(), set(trackerMenuAtom, "c1")), "]", "page"],
    ["Hub: Escape goes home", hub, "Escape", "surface:back-home"],
    ["Hub: r starts a run", () => (hub(), present("[data-new-run]")), "r", "jarvis:new-run"],
    ["Hub: r with no New run control", hub, "r", "page"],
    ["Hub: / focuses the filter", () => (hub(), present("[data-jarvis-brief-filter]")), "/", "jarvis:filter"],
    ["Hub: / with no filter", hub, "/", "page"],
    [
        "Hub: Shift+N starts an initiative",
        () => (hub(), present("[data-jarvis-new-initiative]")),
        "Shift:n",
        "jarvis:new-initiative",
    ],
    ["Hub: Enter opens the row", hub, "Enter", "list:activate"],
    ["Hub: j moves the cursor", hub, "j", "list:next-j"],
    ["Hub with tabs, left side: j moves the cursor", () => (hub(), hubTabs()), "j", "list:next-j"],
    ["Hub with tabs, left side: Enter opens the row", () => (hub(), hubTabs()), "Enter", "list:activate"],
    ["Hub, pane side: j leaves the index alone", () => (hub(), hubTabs(), paneSide(HUB_PANE)), "j", "page"],
    ["Hub, pane side: Enter leaves the index alone", () => (hub(), hubTabs(), paneSide(HUB_PANE)), "Enter", "page"],
    [
        "Hub, pane side: Shift+N is still a new initiative",
        () => (hub(), hubTabs(), paneSide(HUB_PANE), present("[data-jarvis-new-initiative]")),
        "Shift:n",
        "jarvis:new-initiative",
    ],
    [
        "Hub, Run graph in Focus, pane side: Escape returns to Lanes",
        () => (hub(), hubGraph(), paneSide(HUB_PANE)),
        "Escape",
        "agent:graph-lanes",
    ],
    ["Hub, Run graph in Focus, left side: Escape goes home", () => (hub(), hubGraph()), "Escape", "surface:back-home"],
    ["Hub: Space with no peek is the page's", hub, "Space", "page"],
    ["Hub: Space peeks the row", () => hub({ peek: true }), "Space", "list:peek"],
    [
        "graph peek left set on Diff: Escape goes home",
        () => (surface("files"), set(graphPeekOpenAtom, true)),
        "Escape",
        "surface:back-home",
    ],
    [
        "plan menu left set on Diff: Escape goes home",
        () => (surface("files"), set(trackerMenuAtom, "c1")),
        "Escape",
        "surface:back-home",
    ],

    // the agent's canvas in the Terminal view
    ["canvas board: [", canvasShown, "[", "agent:canvas-prev"],
    ["canvas board: ]", canvasShown, "]", "agent:canvas-next"],
    ["canvas board: m marks", canvasShown, "m", "agent:mark-start"],
    ["canvas board: c closes", canvasShown, "c", "agent:canvas-close"],
    ["canvas board: Escape does not leave", canvasShown, "Escape", "page"],
    ["canvas board: d stands down", canvasShown, "d", "page"],
    ["canvas board: f stands down", canvasShown, "f", "page"],
    ["canvas board: a digit stands down", canvasShown, "1", "page"],
    ["canvas board: j still moves agents", canvasShown, "j", "agent:next-j"],
    ["canvas marking: m stops", () => (canvasShown(), setMarking(id, true)), "m", "agent:mark-stop"],
    [
        "canvas marking: [ stays off, and does not cycle surfaces",
        () => (canvasShown(), setMarking(id, true)),
        "[",
        "page",
    ],
    ["canvas not ready: [ does nothing", () => (agent(), canvas(false), setCanvasMode(id, "canvas", 1)), "[", "page"],
    ["canvas not ready: m does nothing", () => (agent(), canvas(false), setCanvasMode(id, "canvas", 1)), "m", "page"],

    // the agent's canvas as the Rendered view's list tab
    ["canvas list: j walks the list", () => renderedCanvasTab(), "j", "agent:canvas-list-next"],
    ["canvas list: k walks the list", () => renderedCanvasTab(), "k", "agent:canvas-list-prev"],
    ["canvas list: ArrowDown walks the list", () => renderedCanvasTab(), "ArrowDown", "agent:canvas-list-down"],
    ["canvas list: ArrowUp walks the list", () => renderedCanvasTab(), "ArrowUp", "agent:canvas-list-up"],
    ["canvas list: [ steps the pane's tabs", () => renderedCanvasTab(), "[", "pane:prev"],
    ["canvas list: m marks in the window", () => renderedCanvasTab(), "m", "agent:canvas-list-mark"],
    ["canvas list: c closes", () => renderedCanvasTab(), "c", "agent:canvas-close"],
    ["canvas list: d collapses the pane", () => renderedCanvasTab(), "d", "pane:toggle"],
    ["canvas list: f is fullscreen", () => renderedCanvasTab(), "f", "agent:fullscreen"],
    ["canvas list, left side: Escape goes back", () => (renderedCanvasTab(), left()), "Escape", "agent:back"],
    ["canvas list, left side: j moves agents", () => (renderedCanvasTab(), left()), "j", "agent:next-j"],
    ["canvas list, left side: m does nothing", () => (renderedCanvasTab(), left()), "m", "page"],
    ["canvas list, pane side: Escape returns the keyboard left", () => renderedCanvasTab(), "Escape", "pane:return"],
    ["canvas list with no boards: [ steps the pane's tabs", () => renderedCanvasTab(0), "[", "pane:prev"],
    ["canvas list with no boards: j does nothing, and does not move agents", () => renderedCanvasTab(0), "j", "page"],

    // the Rendered view's pane keys
    ["Rendered with two tabs: ] steps the tabs", renderedTwoTabs, "]", "pane:next"],
    ["Rendered with two tabs: [ steps the tabs", renderedTwoTabs, "[", "pane:prev"],
    ["Rendered with two tabs: x closes the shown tab", renderedTwoTabs, "x", "pane:close"],
    ["Rendered with two tabs: d collapses the pane", renderedTwoTabs, "d", "pane:toggle"],
    [
        "Rendered, pane collapsed: ] opens it on the next tab",
        () => (renderedTwoTabs(), setWorkspaceCollapsed(id, true)),
        "]",
        "pane:next",
    ],
    ["Rendered with no pane: ] does nothing", rendered, "]", "page"],
    ["Rendered with no pane: [ does nothing", rendered, "[", "page"],
    ["Rendered with no pane: x does nothing", rendered, "x", "page"],
    ["Rendered, left side: l moves the keyboard to the pane", () => (renderedTwoTabs(), left()), "l", "pane:to-pane"],
    ["Rendered, left side: h does nothing", () => (renderedTwoTabs(), left()), "h", "page"],
    ["Rendered, pane side: h moves the keyboard left", renderedTwoTabs, "h", "pane:to-left"],
    ["Rendered, pane side: l does nothing", renderedTwoTabs, "l", "page"],
    [
        "Rendered, left side: ArrowRight moves the keyboard to the pane",
        () => (renderedTwoTabs(), left()),
        "ArrowRight",
        "pane:to-pane-arrow",
    ],
    ["Rendered, pane side: ArrowLeft moves the keyboard left", renderedTwoTabs, "ArrowLeft", "pane:to-left-arrow"],
    [
        "Rendered, pane collapsed: l does nothing",
        () => (renderedTwoTabs(), setWorkspaceCollapsed(id, true)),
        "l",
        "page",
    ],
    ["Rendered with no pane: l does nothing", rendered, "l", "page"],
    ["Rendered, pane side: Escape returns the keyboard left", renderedTwoTabs, "Escape", "pane:return"],
    ["Rendered, left side: Escape goes back", () => (renderedTwoTabs(), left()), "Escape", "agent:back"],
    [
        "Rendered, pane expanded: Escape restores it and returns the keyboard left",
        () => (renderedTwoTabs(), left(), setWorkspaceExpanded(id, true)),
        "Escape",
        "pane:return",
    ],
    ["Rendered, a field keeps Escape on the pane side", () => (renderedTwoTabs(), typing()), "Escape", "page"],
    [
        "a shell task over the pane: Escape closes the peek",
        () => (renderedTwoTabs(), shellTask()),
        "Escape",
        "shelltask:back",
    ],
    ["Agent Terminal: ] does nothing", agent, "]", "page"],
    ["Agent Terminal: [ does nothing", agent, "[", "page"],
    ["Agent Terminal: l does nothing", agent, "l", "page"],

    // the Rendered view
    ["Rendered with no pane: d does nothing", rendered, "d", "page"],
    ["Rendered: v flips the view", rendered, "v", "agent:toggle-view"],
    ["Rendered: a digit with no prompt does nothing", rendered, "1", "page"],
    [
        "Rendered: a digit presses the permission choice",
        () => (rendered(), permissionBand(0)),
        "1",
        "agent:permission-choice-1",
    ],
    ["Rendered: Enter with no ask does nothing", rendered, "Enter", "page"],
    // W2-30: the row the fallback focused gets no answer meant for the row that left
    [
        "the row the fallback focused: a digit answers nothing",
        () => (askingRendered(), permissionBand(0), set(fallbackFocusAtom, id)),
        "1",
        "page",
    ],
    [
        "the row the fallback focused: Enter answers nothing",
        () => (askingRendered(), set(fallbackFocusAtom, id)),
        "Enter",
        "page",
    ],
    [
        "a fallback mark on another row: a digit answers",
        () => (askingRendered(), permissionBand(0), set(fallbackFocusAtom, "before")),
        "1",
        "agent:permission-choice-1",
    ],
    [
        "zoom over a fallback on the Agent surface: a digit answers the zoomed session",
        () => (askingRendered(), set(fallbackFocusAtom, id), zoomAsking()),
        "1",
        "agent:permission-choice-1",
    ],
    [
        "Changes tab: d collapses the pane",
        () => (rendered(), openWorkspaceTab(id, { kind: "changes", selected: null })),
        "d",
        "pane:toggle",
    ],
    [
        "Changes tab: Shift+N with no hunk",
        () => (rendered(), openWorkspaceTab(id, { kind: "changes", selected: null })),
        "Shift:n",
        "page",
    ],
    [
        "Changes tab: Shift+P with no hunk",
        () => (rendered(), openWorkspaceTab(id, { kind: "changes", selected: null })),
        "Shift:p",
        "page",
    ],
    [
        "Changes tab: Shift+W ignores whitespace",
        () => (rendered(), openWorkspaceTab(id, { kind: "changes", selected: null })),
        "Shift:w",
        "agent:changes-whitespace",
    ],
    ["Terminal: v on an agent with no Rendered view", agent, "v", "page"],
    [
        "Terminal brainstorm center: v flips the view",
        () => (renderableTerminal(), brainstorm(ASKING)),
        "v",
        "agent:toggle-view",
    ],
    [
        "Terminal canvas center: v flips the view",
        () => (renderableTerminal(), canvas(), setCanvasMode(id, "canvas", 1)),
        "v",
        "agent:toggle-view",
    ],
    [
        "Terminal Judge view: v flips the view",
        () => (renderableTerminal(), judged(), setJudgeMode(id, "judge")),
        "v",
        "agent:toggle-view",
    ],

    // Ctrl+Shift+B only flips Terminal / Rendered, from the xterm and the box too, whatever panes the agent has
    [
        "xterm with a brainstorm: Ctrl+Shift+B flips the view",
        () => (renderableTerminal(), brainstorm(ASKING, false), typing()),
        "Ctrl:Shift:b",
        "agent:view-chord",
    ],
    [
        "xterm with a canvas: Ctrl+Shift+B flips the view",
        () => (renderableTerminal(), canvas(), typing()),
        "Ctrl:Shift:b",
        "agent:view-chord",
    ],
    [
        "xterm with a judge: Ctrl+Shift+B flips the view",
        () => (renderableTerminal(), judged(), typing()),
        "Ctrl:Shift:b",
        "agent:view-chord",
    ],
    [
        "box with a brainstorm: Ctrl+Shift+B flips the view",
        () => (rendered(), brainstorm(ASKING, false), typing()),
        "Ctrl:Shift:b",
        "agent:view-chord",
    ],
    [
        "box with a canvas: Ctrl+Shift+B flips the view",
        () => (rendered(), canvas(), typing()),
        "Ctrl:Shift:b",
        "agent:view-chord",
    ],
    [
        "box with a judge: Ctrl+Shift+B flips the view",
        () => (rendered(), judged(), typing()),
        "Ctrl:Shift:b",
        "agent:view-chord",
    ],
    [
        "a terminal with no Rendered view: Ctrl+Shift+B is the page's, though it has a brainstorm",
        () => (agent(), brainstorm(ASKING, false), typing()),
        "Ctrl:Shift:b",
        "page",
    ],

    // Shift+J opens and closes the judge in the view the agent is in, off a field
    [
        "Terminal with a judge: Shift+J opens the Judge view",
        () => (renderableTerminal(), judged()),
        "Shift:j",
        "agent:judge-open",
    ],
    [
        "Terminal brainstorm center with a judge: Shift+J opens the Judge view over it",
        () => (renderableTerminal(), brainstorm(ASKING), judged()),
        "Shift:j",
        "agent:judge-open",
    ],
    [
        "Terminal Judge view: Shift+J closes it",
        () => (renderableTerminal(), judged(), setJudgeMode(id, "judge")),
        "Shift:j",
        "agent:judge-close",
    ],
    ["Rendered with a judge: Shift+J opens the Judge tab", () => (rendered(), judged()), "Shift:j", "agent:judge-open"],
    [
        "Rendered Judge tab: Shift+J closes it",
        () => (rendered(), judged(), openWorkspaceTab(id, { kind: "judge" })),
        "Shift:j",
        "agent:judge-close",
    ],
    ["Shift+J with no judge", renderableTerminal, "Shift:j", "page"],
    ["box with a judge: Shift+J is text", () => (rendered(), judged(), typing()), "Shift:j", "page"],
    ["Terminal: r with nothing to review", agent, "r", "page"],
    ["a plain terminal: d has no rail", plainTerminal, "d", "page"],

    // the brainstorm's question in the Terminal view
    [
        "brainstorm question: a digit picks the answer",
        () => (agent(), brainstorm(ASKING), answerRow()),
        "1",
        "agent:brainstorm-option-1",
    ],
    ["brainstorm question: a digit with no row drawn", () => (agent(), brainstorm(ASKING)), "1", "page"],
    [
        "brainstorm question: a digit past the answers",
        () => (agent(), brainstorm(ASKING), permissionBand(3)),
        "4",
        "page",
    ],
    ["brainstorm question: j moves agents", () => (agent(), brainstorm(ASKING)), "j", "agent:next-j"],
    ["brainstorm question: Escape at the top does not leave", () => (agent(), brainstorm(ASKING)), "Escape", "page"],
    [
        "brainstorm history: Escape closes it",
        () => (agent(), brainstorm(ASKING), openBrainstormHistory(id, true)),
        "Escape",
        "agent:brainstorm-back",
    ],
    [
        "brainstorm design: Escape returns to the question",
        () => (agent(), brainstorm(ASKING), openBrainstormDesign(id, true)),
        "Escape",
        "agent:brainstorm-back",
    ],
    ["brainstorm question: b closes", () => (agent(), brainstorm(ASKING)), "b", "agent:brainstorm-close"],
    ["brainstorm question: o with no board", () => (agent(), brainstorm(ASKING)), "o", "page"],
    ["brainstorm question: f stands down", () => (agent(), brainstorm(ASKING)), "f", "page"],
    ["brainstorm question: d stands down", () => (agent(), brainstorm(ASKING)), "d", "page"],
    [
        "a subagent over the brainstorm history: Escape leaves the subagent",
        () => (agent(), brainstorm(ASKING), openBrainstormHistory(id, true), subagent()),
        "Escape",
        "subagent:back",
    ],
    [
        "a shell task over the brainstorm history: Escape closes the peek",
        () => (agent(), brainstorm(ASKING), openBrainstormHistory(id, true), shellTask()),
        "Escape",
        "shelltask:back",
    ],

    // the brainstorm as the Rendered view's tab
    [
        "brainstorm tab: a digit picks the answer",
        () => (renderedBrainstormTab(), answerRow()),
        "1",
        "agent:brainstorm-option-1",
    ],
    [
        "brainstorm tab: an answer's digit with no row drawn",
        () => (renderedBrainstormTab(), permissionBand(0)),
        "1",
        "page",
    ],
    [
        "brainstorm tab, pane side: a digit past the answers leaves the permission prompt alone",
        () => (renderedBrainstormTab(), permissionBand(3)),
        "4",
        "page",
    ],
    [
        "brainstorm tab, left side: the docked permission prompt takes the digit",
        () => (renderedBrainstormTab(), left(), permissionBand(0), answerRow()),
        "1",
        "agent:permission-choice-1",
    ],
    [
        "brainstorm tab, design open, left side: Escape goes back",
        () => (renderedBrainstormTab(), openBrainstormDesign(id, true), left()),
        "Escape",
        "agent:back",
    ],
    [
        "brainstorm review tab, pane side: Enter opens the decision",
        renderedReview,
        "Enter",
        "agent:brainstorm-review-open",
    ],
    ["brainstorm review tab, pane side: j moves its cursor", renderedReview, "j", "agent:brainstorm-review-next"],
    [
        "brainstorm review tab, left side: Enter answers the ask dock",
        () => (renderedReview(), left(), askingRendered()),
        "Enter",
        "agent:ask-submit",
    ],
    ["brainstorm review tab, left side: j moves agents", () => (renderedReview(), left()), "j", "agent:next-j"],

    // the tab keys travel with the tab to the Cockpit zoom, on its pane side
    [
        "zoom, brainstorm tab: a digit picks the answer",
        () => (zoomBrainstorm(), answerRow(ZOOM_HOST)),
        "1",
        "agent:brainstorm-option-1",
    ],
    ["zoom, brainstorm tab: o opens the mockups", zoomBrainstorm, "o", "agent:brainstorm-window"],
    [
        "zoom, brainstorm tab, left side: a digit does nothing",
        () => (zoomBrainstorm(), left(), answerRow(ZOOM_HOST)),
        "1",
        "page",
    ],
    [
        "zoom, canvas list: j walks the list",
        () => (canvas(true, 2, zoomKey()), zoomTab({ kind: "canvas" })),
        "j",
        "agent:canvas-list-next",
    ],
    [
        "zoom, canvas list: m marks in the window",
        () => (canvas(true, 2, zoomKey()), zoomTab({ kind: "canvas" })),
        "m",
        "agent:canvas-list-mark",
    ],
    ["zoom, Changes tab, pane side: Shift+N steps the hunk", zoomChanges, "Shift:n", "agent:changes-next"],
    ["zoom, Changes tab, left side: Shift+N does nothing", () => (zoomChanges(), left()), "Shift:n", "page"],
    [
        "zoom, kickoff: a digit picks the answer",
        () => (zoomKickoff(), kickoffRow(ZOOM_HOST)),
        "1",
        "agent:kickoff-option-1",
    ],
    ["Rendered Changes tab, pane side: Shift+N steps the hunk", renderedChanges, "Shift:n", "agent:changes-next"],
    ["Rendered Changes tab, left side: Shift+N does nothing", () => (renderedChanges(), left()), "Shift:n", "page"],

    // the builder check's review
    ["review: j moves the review cursor", () => (agent(), brainstorm(CHECKED)), "j", "agent:brainstorm-review-next"],
    ["review: k moves the review cursor", () => (agent(), brainstorm(CHECKED)), "k", "agent:brainstorm-review-prev"],
    ["review: ArrowDown stands down", () => (agent(), brainstorm(CHECKED)), "ArrowDown", "page"],
    ["review: Ctrl+Tab still moves agents", () => (agent(), brainstorm(CHECKED)), "Ctrl:Tab", "cycle-agent-next"],
    ["review: Enter with no cursor row", () => (agent(), brainstorm(CHECKED)), "Enter", "page"],
    [
        "review: Enter opens the cursor row",
        () => (agent(), brainstorm(CHECKED), setReviewCursor(id, "grain")),
        "Enter",
        "agent:brainstorm-review-open",
    ],
    [
        "review: a focused button keeps Enter",
        () => (agent(), brainstorm(CHECKED), setReviewCursor(id, "grain"), buttonFocused()),
        "Enter",
        "page",
    ],
    ["review: y with no cursor row", () => (agent(), brainstorm(CHECKED)), "y", "page"],
    ["review: u with no cursor row", () => (agent(), brainstorm(CHECKED)), "u", "page"],

    // the kickoff on the Initiative tab
    ["kickoff: a digit picks the answer", () => (kickoff(), kickoffRow()), "1", "agent:kickoff-option-1"],
    ["kickoff: an answer's digit with no row drawn", () => (kickoff(), permissionBand(0)), "1", "page"],
    [
        "kickoff, pane side: a digit past the answers leaves the permission prompt alone",
        () => (kickoff(), permissionBand(3)),
        "4",
        "page",
    ],
    [
        "kickoff, left side: the docked permission prompt takes the digit",
        () => (kickoff(), left(), permissionBand(0), kickoffRow()),
        "1",
        "agent:permission-choice-1",
    ],

    // the shown tab with no list: j k ↑ ↓ are the tab's on the pane side, and the tree's on the left
    ...(["j", "k", "ArrowUp", "ArrowDown"] as const).map(
        (key): Row => [`Rendered, pane side, no list: ${key} does nothing`, renderedTwoTabs, key, "page"]
    ),
    ["Rendered, left side: j moves agents", () => (renderedTwoTabs(), left()), "j", "agent:next-j"],

    // the code peek with focus in it
    [
        "code peek: Escape closes it",
        () => (agent(), set(codePeekFocusedAtom, true), typing()),
        "Escape",
        "codepeek:close",
    ],
    [
        "code peek: Enter opens it in Code",
        () => (agent(), set(codePeekFocusedAtom, true), typing()),
        "Enter",
        "codepeek:open",
    ],
    [
        "code peek, not editing: Escape closes it",
        () => (agent(), set(codePeekFocusedAtom, true)),
        "Escape",
        "codepeek:close",
    ],
    [
        "code peek, not editing: Enter opens it",
        () => (agent(), set(codePeekFocusedAtom, true)),
        "Enter",
        "codepeek:open",
    ],
    [
        "code peek over a subagent: Escape closes the peek",
        () => (agent(), subagent(), set(codePeekFocusedAtom, true)),
        "Escape",
        "codepeek:close",
    ],
    [
        "code peek over the review: Enter opens it",
        () => (agent(), brainstorm(CHECKED), setReviewCursor(id, "grain"), set(codePeekFocusedAtom, true)),
        "Enter",
        "codepeek:open",
    ],
    [
        "code peek left set on Diff: Escape goes home",
        () => (surface("files"), set(codePeekFocusedAtom, true)),
        "Escape",
        "surface:back-home",
    ],

    // a subagent's or shell task's peek
    ["subagent: Escape returns to the parent", () => (agent(), subagent()), "Escape", "subagent:back"],
    ["subagent: Escape from the terminal", () => (agent(), subagent(), typing()), "Escape", "subagent:back"],
    [
        "subagent: a row rename keeps Escape",
        () => (agent(), subagent(), set(renamingRowAtom, "r1"), typing()),
        "Escape",
        "page",
    ],
    ["subagent over Rendered: v stands down", () => (rendered(), subagent()), "v", "page"],
    ["shell task: Escape closes the peek", () => (agent(), shellTask()), "Escape", "shelltask:back"],
    [
        "a shell task over a subagent: Escape closes the peek first",
        () => (agent(), subagent(), shellTask()),
        "Escape",
        "shelltask:back",
    ],

    // the message box and the xterm, entered with i
    ["Rendered: i enters the box", () => (rendered(), present(AGENT_BOX)), "i", "agent:insert"],
    ["Terminal: i enters the xterm", () => (agent(), present(xterm())), "i", "agent:insert"],
    ["subagent interior: i does nothing", () => (rendered(), present(AGENT_BOX), subagent()), "i", "page"],
    ["typing: i is the field's", () => (rendered(), present(AGENT_BOX), typing()), "i", "page"],
    ["Terminal with no xterm drawn: i does nothing", agent, "i", "page"],
    ["Rendered with no box drawn: i does nothing", rendered, "i", "page"],
    ["agent at rest: Escape goes back", agent, "Escape", "agent:back"],

    // the Run tab's graph
    ["Run graph in Focus, pane side: Escape returns to Lanes", () => runGraph("focus"), "Escape", "agent:graph-lanes"],
    ["Run graph in Lanes, left side: Escape goes back", () => (runGraph("lanes"), left()), "Escape", "agent:back"],
    [
        "Run graph in Lanes, pane side: Escape returns the keyboard left",
        () => runGraph("lanes"),
        "Escape",
        "pane:return",
    ],
    [
        "brainstorm tab, design open, pane side: Escape returns to the question",
        () => (renderedBrainstormTab(), openBrainstormDesign(id, true)),
        "Escape",
        "agent:brainstorm-back",
    ],
    [
        "brainstorm tab at the question, pane side: Escape returns the keyboard left",
        renderedBrainstormTab,
        "Escape",
        "pane:return",
    ],
    ["Run graph in Focus: a field keeps Escape", () => (runGraph("focus"), typing()), "Escape", "page"],

    // Diff
    ["compare: Escape leaves compare", compare, "Escape", "files:exit-compare"],
    ["compare with filters: Escape leaves compare", () => (compare(), filtered()), "Escape", "files:exit-compare"],
    ["compare: c changes the refs", () => (compare(), present("[data-ref-pair]")), "c", "files:change-refs"],
    [
        "compare: c with no ref pair does not compare again",
        () => (compare(), present('[data-range-chip="compare"]')),
        "c",
        "page",
    ],
    ["compare: Tab with no other side", compare, "Tab", "page"],
    ["compare: / has no filter", () => (compare(), present("[data-history-filter]")), "/", "page"],
    ["compare: Shift+G has no graph", compare, "Shift:g", "page"],
    ["compare: Shift+S with no repository", compare, "Shift:s", "page"],
    ["filters: Escape clears them", filtered, "Escape", "files:clear-filters"],
    ["Diff: Escape goes home", () => surface("files"), "Escape", "surface:back-home"],
    ["Diff: c compares", () => (surface("files"), present('[data-range-chip="compare"]')), "c", "files:compare"],
    ["Diff: / filters", () => (surface("files"), present("[data-history-filter]")), "/", "files:filter"],
    ["Diff: Shift+G toggles the graph", () => surface("files"), "Shift:g", "files:toggle-graph"],
    ["Diff: Shift+W ignores whitespace", () => surface("files"), "Shift:w", "files:toggle-whitespace"],
    ["Diff: Shift+N with no editor", () => surface("files"), "Shift:n", "page"],
    ["Diff: v with no open file", () => surface("files"), "v", "page"],
    ["Diff: n with no list", () => surface("files"), "n", "page"],
    ["Diff: p with no list", () => surface("files"), "p", "page"],
    ["Diff: m with no editor", () => surface("files"), "m", "page"],
    ["Diff: g g is the top of history", () => surface("files"), "g g", "files:top"],

    // Usage
    ["Usage drilled: Escape goes back a step", usageDrilled, "Escape", "usage:back"],
    [
        "Usage at All: Escape goes home",
        () => (usageDrilled(), set(usageWorkScopeAtom, "all")),
        "Escape",
        "surface:back-home",
    ],
    [
        "Usage on another lens: Escape goes home",
        () => (usageDrilled(), set(usageLensAtom, "provider")),
        "Escape",
        "surface:back-home",
    ],
    [
        "Usage drill left set on Diff: Escape goes home",
        () => (usageDrilled(), surface("files")),
        "Escape",
        "surface:back-home",
    ],

    // Boards
    ["board owning Escape: Escape clears it", boardOwnsEscape, "Escape", "boards:clear"],
    ["Boards: Escape goes home", () => surface("boards"), "Escape", "surface:back-home"],

    // Sessions, Code, Setup
    ["Sessions: / searches", () => (surface("sessions"), present("[data-sessions-search]")), "/", "sessions:search"],
    ["Sessions: / with no search box", () => surface("sessions"), "/", "page"],
    ["Settings: / searches", () => (surface("settings"), present("[data-settings-search]")), "/", "settings:search"],
    ["Settings: Escape goes back", () => surface("settings"), "Escape", "surface:back-home"],
    ["Setup: Escape goes back", () => surface("setup"), "Escape", "surface:back-home"],
    ["Code tree: j with no rows", () => (surface("code"), set(codeTreeFocusedAtom, true)), "j", "page"],
    ["Code tree: Enter with no rows", () => (surface("code"), set(codeTreeFocusedAtom, true)), "Enter", "page"],
    ["Memory: j with no rows", () => surface("setup"), "j", "page"],
    ["Memory: x with no rows", () => surface("setup"), "x", "page"],
    ["Memory: u with no line", () => surface("setup"), "u", "page"],

    // added with the layered Escape and Enter: each pins an upper binding's win, or a decline, that a removed guard
    // used to decide
    [
        "Final shots: Escape over an escape menu",
        () => (hub(), set(finalShotsViewerOpenAtom, true), escapeMenu()),
        "Escape",
        "final-shots:close",
    ],
    ["compare left set on Hub: Escape goes back", () => (compare(), hub()), "Escape", "surface:back-home"],
    ...(["sessions", "usage", "code", "boards", "setup", "settings"] as SurfaceKey[]).map(
        (s): Row => [
            `compare left set on ${s}: Escape goes back`,
            () => (compare(), surface(s)),
            "Escape",
            "surface:back-home",
        ]
    ),
    ["a ModalShell over a board owning Escape keeps it", () => (boardOwnsEscape(), modalShell()), "Escape", "page"],
    [
        "a board owning Escape with nothing registered to clear: Escape stays put",
        () => (surface("boards"), set(boardOwnsEscapeAtom, true)),
        "Escape",
        "page",
    ],
    ["escape menu: over Diff at rest", () => (surface("files"), escapeMenu()), "Escape", "page"],
    ["escape menu: over Code", () => (surface("code"), escapeMenu()), "Escape", "page"],
    [
        "code peek over the Run graph in Focus: Escape closes the peek",
        () => (runGraph("focus"), set(codePeekFocusedAtom, true)),
        "Escape",
        "codepeek:close",
    ],
    [
        "code peek over the brainstorm history: Escape closes the peek",
        () => (agent(), brainstorm(ASKING), openBrainstormHistory(id, true), set(codePeekFocusedAtom, true)),
        "Escape",
        "codepeek:close",
    ],
    [
        "a shell task over the Run graph in Focus: Escape closes the peek",
        () => (runGraph("focus"), shellTask()),
        "Escape",
        "shelltask:back",
    ],
    ["Rendered ask dock: Enter answers", askingRendered, "Enter", "agent:ask-submit"],
    [
        "code peek over the Rendered ask dock: Enter opens the peek",
        () => (askingRendered(), set(codePeekFocusedAtom, true)),
        "Enter",
        "codepeek:open",
    ],
    [
        "review in the Rendered tab: Enter with no cursor row stays off the ask dock",
        () => (askingRendered(), brainstorm(CHECKED, false), openWorkspaceTab(id, { kind: "brainstorm" })),
        "Enter",
        "page",
    ],
    [
        "review in the Rendered tab: a focused button keeps Enter from the ask dock",
        () => (
            askingRendered(),
            brainstorm(CHECKED, false),
            openWorkspaceTab(id, { kind: "brainstorm" }),
            setReviewCursor(id, "grain"),
            buttonFocused()
        ),
        "Enter",
        "page",
    ],

    // [ ] never cycle surfaces: where no pane or board shows, they do nothing
    ...(["files", "sessions", "usage", "code", "boards", "setup", "settings"] as SurfaceKey[]).flatMap((s): Row[] => [
        [`${s}: ] does nothing`, () => surface(s), "]", "page"],
        [`${s}: [ does nothing`, () => surface(s), "[", "page"],
    ]),

    // added with the layered letters, brackets, digits and arrows
    ["Diff: g ] runs nothing", () => surface("files"), "g ]", "reset"],
    ["typing on Diff: Ctrl+G ] runs nothing", () => (surface("files"), typing()), "Ctrl:g ]", "reset"],
    ["zoom: g ] steps the pane's tabs", () => zoom(true), "g ]", "pane:next"],
    ["zoom without tabs: g ] runs nothing", () => zoom(false), "g ]", "reset"],
    ["zoom: the composer keeps ]", () => (zoom(true), typing()), "]", "page"],
    ["zoom: Ctrl+G ] from the composer stays off", () => (zoom(true), typing()), "Ctrl:g ]", "reset"],
    ["Hub with tabs: g ] steps the pane", () => (hub(), hubTabs()), "g ]", "pane:next"],
    ["Hub without tabs: g ] runs nothing", hub, "g ]", "reset"],
    ["Hub: a field keeps ]", () => (hub(), hubTabs(), typing()), "]", "page"],
    ["Hub: Ctrl+G ] from a field stays off", () => (hub(), hubTabs(), typing()), "Ctrl:g ]", "reset"],
    ["Hub: a dropdown keeps ]", () => (hub(), hubTabs(), escapeMenu()), "]", "page"],
    ["Hub graph peek: g ] stays off", () => (hub(), hubTabs(), set(graphPeekOpenAtom, true)), "g ]", "reset"],
    ["canvas board: g ] steps the boards", canvasShown, "g ]", "agent:canvas-next"],
    ["canvas marking: g [ stays off", () => (canvasShown(), setMarking(id, true)), "g [", "reset"],
    ["canvas list with no boards: ] steps the pane's tabs", () => renderedCanvasTab(0), "]", "pane:next"],
    [
        "review: g j moves the review cursor",
        () => (agent(), brainstorm(CHECKED)),
        "g j",
        "agent:brainstorm-review-next",
    ],
    [
        "review: j at the last decision stays in the review",
        () => (agent(), brainstorm(CHECKED), setReviewCursor(id, "torch")),
        "j",
        "agent:brainstorm-review-next",
    ],
    [
        "review: k at the first decision stays in the review",
        () => (agent(), brainstorm(CHECKED), setReviewCursor(id, "grain")),
        "k",
        "agent:brainstorm-review-prev",
    ],
    ["review: ArrowUp stands down", () => (agent(), brainstorm(CHECKED)), "ArrowUp", "page"],
    [
        "brainstorm tab: a digit picks the answer over a permission prompt",
        () => (renderedBrainstormTab(), permissionBand(0), answerRow()),
        "1",
        "agent:brainstorm-option-1",
    ],
    [
        "brainstorm tab: g 1 with no row drawn stays off the permission prompt",
        () => (renderedBrainstormTab(), permissionBand(0)),
        "g 1",
        "page",
    ],
    [
        "kickoff: a digit picks the answer over a permission prompt",
        () => (kickoff(), permissionBand(0), kickoffRow()),
        "1",
        "agent:kickoff-option-1",
    ],
    [
        "kickoff: g 1 with no row drawn stays off the permission prompt",
        () => (kickoff(), permissionBand(0)),
        "g 1",
        "page",
    ],

    // the transcript cursor: in Rendered j/k and the vertical arrows walk the transcript, the tree keeps ← → Ctrl+Tab
    ["Rendered transcript: j walks it", () => (rendered(), transcript()), "j", "transcript:next"],
    ["Rendered transcript: k walks it", () => (rendered(), transcript()), "k", "transcript:prev"],
    ["Rendered transcript: ArrowDown walks it", () => (rendered(), transcript()), "ArrowDown", "transcript:next-down"],
    ["Rendered transcript: ArrowUp walks it", () => (rendered(), transcript()), "ArrowUp", "transcript:prev-up"],
    ["Rendered transcript: Enter acts on the cursor", () => (rendered(), transcript()), "Enter", "transcript:open"],
    [
        "Rendered transcript: Shift+G resumes following",
        () => (rendered(), transcript()),
        "Shift:g",
        "transcript:newest",
    ],
    ["Rendered transcript with no pane: ArrowLeft passes on", () => (rendered(), transcript()), "ArrowLeft", "page"],
    ["Rendered transcript with no pane: ArrowRight passes on", () => (rendered(), transcript()), "ArrowRight", "page"],
    ["Rendered transcript: Ctrl+Tab steps the tree", () => (rendered(), transcript()), "Ctrl:Tab", "cycle-agent-next"],
    [
        "Rendered transcript: Enter with no cursor drawn answers the docked question",
        () => (askingRendered(), transcript(id, "pass")),
        "Enter",
        "agent:ask-submit",
    ],
    [
        "Rendered transcript: Enter on a message with no action stays off the docked question",
        () => (askingRendered(), transcript(id, "none")),
        "Enter",
        "page",
    ],
    [
        "Rendered transcript: a focused button keeps Enter",
        () => (rendered(), transcript(), buttonFocused()),
        "Enter",
        "page",
    ],
    ["Rendered transcript: the box keeps j", () => (rendered(), transcript(), typing()), "j", "page"],
    ["Rendered with no stops drawn: j steps the tree", rendered, "j", "agent:next-j"],
    ["Rendered, another agent's nav: j steps the tree", () => (rendered(), transcript("other")), "j", "agent:next-j"],
    [
        "Terminal with a nav left published: j steps the tree",
        () => (rendered(), transcript(), globalStore.set(viewModeAtom(id), "terminal")),
        "j",
        "agent:next-j",
    ],
    [
        "Terminal with a nav left published: k steps the tree",
        () => (rendered(), transcript(), globalStore.set(viewModeAtom(id), "terminal")),
        "k",
        "agent:prev-k",
    ],
    [
        "subagent over the transcript: j steps the tree",
        () => (rendered(), transcript(), subagent()),
        "j",
        "agent:next-j",
    ],
    [
        "shell task over the transcript: j moves nothing under it",
        () => (rendered(), transcript(), shellTask()),
        "j",
        "shelltask:hold-j",
    ],
    // the transcript keys are the left side's: with the keyboard on the pane they reach nobody
    ["Rendered transcript, pane open, left side: j walks it", () => (renderedChanges(), transcript(), left()), "j", "transcript:next"],
    ["Rendered transcript, pane side: j does nothing", () => (renderedChanges(), transcript()), "j", "page"],
    ["Rendered transcript, pane side: Enter leaves the cursor alone", () => (renderedChanges(), transcript()), "Enter", "page"],
    ["Rendered transcript, pane side: Shift+G does nothing", () => (renderedChanges(), transcript()), "Shift:g", "page"],
    [
        "zoom transcript, pane side: j does nothing",
        () => (zoom(true), zoomedTranscript(), paneSide(zoomKey())),
        "j",
        "page",
    ],
    ["zoom: j walks the transcript", () => (zoom(true), zoomedTranscript()), "j", "transcript:next"],
    ["zoom: Enter acts on the transcript's cursor", () => (zoom(true), zoomedTranscript()), "Enter", "transcript:open"],
    ["zoom: Shift+G resumes following", () => (zoom(true), zoomedTranscript()), "Shift:g", "transcript:newest"],
    [
        "zoom: Shift+Enter with a transcript opens the session",
        () => (zoom(true), zoomedTranscript()),
        "Shift:Enter",
        "cockpit:zoom-open",
    ],
    [
        "zoom: Enter on an entry with no action does nothing",
        () => (zoom(true), zoomedTranscript("none")),
        "Enter",
        "page",
    ],
    ["zoom: another session's nav leaves Enter alone", () => (zoom(true), transcript()), "Enter", "page"],
    ["zoom: the composer keeps j", () => (zoom(true), zoomedTranscript(), typing()), "j", "page"],

    // added with the zoom's docked question: it and the permission prompt answer from the zoom's transcript side, as
    // the Agent surface's do, and only for the zoomed session
    [
        // the view a zoom is leaving stays drawn while it fades, ahead of this one and with a cursor of its own
        "zoom, docked question: an outgoing view's cursor leaves Enter the question's",
        () => (zoomAsking(), zoomedTranscript("pass"), present(`${ZOOM_CENTER} [data-transcript-cursor]`)),
        "Enter",
        "agent:ask-submit",
    ],
    [
        "zoom, docked question: Enter with no cursor drawn answers it",
        () => (zoomAsking(), zoomedTranscript("pass")),
        "Enter",
        "agent:ask-submit",
    ],
    [
        "zoom, docked question: Enter on a tool call expands it",
        () => (zoomAsking(), zoomedTranscript("acted")),
        "Enter",
        "transcript:open",
    ],
    [
        "zoom, docked question, pane side: Enter does not answer",
        () => (zoomAsking(), zoomedTranscript("pass"), paneSide(zoomKey())),
        "Enter",
        "page",
    ],
    [
        "zoom: the Agent surface's question leaves the zoom's Enter alone",
        () => (askingRendered(), zoom(true), zoomedTranscript("pass")),
        "Enter",
        "page",
    ],
    [
        "zoom, left side: a digit presses the permission choice",
        () => (zoom(true), permissionBand(0, ZOOM_CENTER)),
        "1",
        "agent:permission-choice-1",
    ],
    ["zoom, left side with no band: a digit picks the answer", zoomAsking, "1", "agent:permission-choice-1"],
    [
        "zoom, pane side: a digit neither presses the choice nor picks the answer",
        () => (zoomAsking(), permissionBand(0, ZOOM_CENTER), paneSide(zoomKey())),
        "1",
        "page",
    ],
];

describe("dispatcher equivalence table", () => {
    beforeEach(() => {
        id = `eq-${++seq}`;
        vi.stubGlobal("window", {
            addEventListener() {},
            removeEventListener() {},
            getSelection: () => null,
            requestAnimationFrame: () => 0,
        });
        vi.stubGlobal("document", doc);
        model = makeModel();
        registerAll();
        unbind = initKeybindingDispatcher(model);
    });

    afterEach(() => {
        if (globalStore.get(activeLeaderAtom) != null) {
            handleWaveEvent(keyEvent("Escape"));
        }
        unbind();
        cleanups.splice(0).forEach((f) => f());
        dom.clear();
        doc.activeElement = null;
        detachBrainstorm(id);
        detachCanvas(id);
        detachBrainstorm(zoomKey());
        detachCanvas(zoomKey());
        set(railStateAtom, null);
        set(changesPatchAtom, null);
        globalStore.set(workspaceAtom(HUB_PANE) as PrimitiveAtom<WorkspaceState>, EMPTY_WORKSPACE);
        set(bindingsAtom, []);
        set(cockpitZoomAtom, null);
        set(cockpitBoardAtom, null);
        set(fallbackFocusAtom, null);
        set(graphPeekOpenAtom, false);
        set(trackerMenuAtom, null);
        set(escapeMenusOpenAtom, 0);
        set(petPeekOpenAtom, false);
        set(finalShotsViewerOpenAtom, false);
        set(resmonOpenAtom, false);
        set(contextMenuAtom, null);
        set(canvasWindowAtom, null);
        set(codePeekFocusedAtom, false);
        set(codeTreeFocusedAtom, false);
        set(focusSubagentAtom, null);
        set(shellTaskPeekAtom, null);
        set(renamingRowAtom, null);
        set(diffScopeAtom, null);
        set(historyFiltersAtom, NO_FILTERS);
        set(usageLensAtom, "provider");
        set(usageWorkScopeAtom, "all");
        set(usageWorkItemAtom, null);
        set(listNavAtom, null);
        set(transcriptNavAtom, null);
        set(dagModalStateAtom, null);
        set(docReviewAtom, null);
        set(terminalFullscreenAtom, false);
        set(railVisibleAtom, true);
        set(ignoreWsAtom, false);
        set(effortDetailAtom, new Map());
        set(boardOwnsEscapeAtom, false);
        set(keyboardSideAtom, null);
        vi.unstubAllGlobals();
    });

    it.each(ROWS)("%s", (_name, arrange, keys, want) => {
        arrange();
        expect(press(keys)).toBe(want);
    });

    // the rows name the binding; this pins whose question it answers while the Agent surface, mounted off-screen, has
    // its focused agent asking too
    it("zoom: a digit and Enter answer the zoomed session, not the Agent surface's focused agent", () => {
        askingRendered();
        zoomAsking();
        zoomedTranscript("pass");
        press("1");
        // the stub's toggleAnswer records the pick without storing it
        setModel(model.answerSelAtom, { [zoomKey()]: { 0: new Set([0]) } });
        press("Enter");
        expect(model.toggleAnswer).toHaveBeenCalledWith(zoomKey(), 0, 0);
        expect(model.submitAnswer).toHaveBeenCalledWith(zoomKey());
        expect(model.submitAnswer).not.toHaveBeenCalledWith(id);
    });
});
