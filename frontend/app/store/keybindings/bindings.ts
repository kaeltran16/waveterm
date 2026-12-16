// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { launchPiTab } from "@/app/cockpit/cockpit-actions";
import { paletteNotesAtom } from "@/app/cockpit/palette-notesstore";
import {
    confirmResMon,
    dispatchResMon,
    resmonOpenAtom,
    resmonUiAtom,
    resmonViewsAtom,
} from "@/app/cockpit/resmonstore";
import { cheatsheetOpenAtom } from "@/app/cockpit/shortcuts-cheatsheet";
import { escapeMenusOpenAtom } from "@/app/hook/useEscapeClose";
import { anyModalOpen } from "@/app/modals/modalstack";
import { globalStore } from "@/app/store/jotaiStore";
import { confirmCloseSession, driveAgent } from "@/app/view/agents/agentactions";
import { paneShown, showPane, type PaneKind } from "@/app/view/agents/agentpanes";
import { AgentsViewModel, SURFACE_ORDER, type SurfaceKey } from "@/app/view/agents/agents";
import { answerDigitTarget, moveCursor, type AgentVM } from "@/app/view/agents/agentsviewmodel";
import { backQuestion, enterAction, pickAdvance } from "@/app/view/agents/askflow";
import {
    checkMain,
    checkReview,
    judgeWait,
    mainView,
    OPTION_KEYS,
    optionNumber,
    paneBack,
    paneView,
    pickableOptions,
    type BrainstormFile,
    type PartPick,
    type ReviewRow,
} from "@/app/view/agents/brainstormmodel";
import { pickPart, reportSendFailure } from "@/app/view/agents/brainstormsend";
import {
    brainstormAtom,
    focusedBrainstorm,
    moveReviewCursor,
    openBrainstormBoard,
    openBrainstormDesign,
    openBrainstormHistory,
    shownBrainstormFile,
    toggleReviewRow,
    type BrainstormState,
} from "@/app/view/agents/brainstormstore";
import { partOpenBoard, questionScope, scopeOpenBoard } from "@/app/view/agents/brainstormwindowmodel";
import { paneState, shownBoard } from "@/app/view/agents/canvasmodel";
import {
    canvasWindowAtom,
    focusedCanvas,
    getCanvas,
    openCanvasWindow,
    selectCanvasBoard,
    selectCanvasWindowDigit,
    setMarking,
    stepCanvasBoard,
    stepCanvasWindow,
    type CanvasState,
} from "@/app/view/agents/canvasstore";
import type { ArrowKey } from "@/app/view/agents/cockpitgridmodel";
import { cockpitZoomAtom } from "@/app/view/agents/cockpitsessionstore";
import { sendPendingComments } from "@/app/view/agents/commentsend";
import { sideJumpTarget, type CompareRow } from "@/app/view/agents/comparerows";
import {
    compareCwd,
    compareOnAtom,
    compareSelectionAtom,
    leaveCompare,
    refreshCompare,
    swapCompareRefs,
} from "@/app/view/agents/comparestore";
import { commentOnSelection } from "@/app/view/agents/diffcommentlayer";
import { filesSurfaceWidthAtom, historyCollapsedAtom, resolveCollapsed } from "@/app/view/agents/difflayout";
import { gotoChange } from "@/app/view/agents/diffnav";
import { ignoreWsAtom, splitAvailableAtom, splitViewAtom } from "@/app/view/agents/diffoptions";
import { docReviewAtom, parseDocReview } from "@/app/view/agents/docreview";
import { filesStateAtom, reloadChanges } from "@/app/view/agents/filesstore";
import { listOrder, stepInList, treeModeAtom } from "@/app/view/agents/filetree";
import { isFinalStageId } from "@/app/view/agents/finalstage";
import { fallbackFocusAtom } from "@/app/view/agents/focusfallback";
import {
    clearHistoryFilters,
    graphOnAtom,
    historyFiltersAtom,
    historyScrollAtom,
    refreshHistory,
} from "@/app/view/agents/githistorystore";
import { anyFilterActive } from "@/app/view/agents/historyquery";
import { judgeRecordsAtom } from "@/app/view/agents/judgestore";
import {
    memoryButtonRow,
    memoryUndoLine,
    pressMemoryRow,
    shownMemoryKey,
    stepMemorySelection,
    undoMemoryLine,
} from "@/app/view/agents/memorystore";
import {
    closableShownTab,
    closeShownTab,
    keyboardSide,
    moveKeyboard,
    onLeftSide,
    pageShownTab,
    shownPaneHost,
    sideOf,
    stepPaneTab,
    togglePaneCollapsed,
    type KeyboardSide,
    type PaneHost,
} from "@/app/view/agents/panehost";
import { railVisibleAtom, terminalFullscreenAtom } from "@/app/view/agents/railstore";
import { canRender, toggleViewMode } from "@/app/view/agents/renderedmode";
import { activeReviewAtom, toggleOpenFile } from "@/app/view/agents/reviewmarks";
import { renamingRowAtom } from "@/app/view/agents/rowrenameatom";
import { isEndedWorkerId } from "@/app/view/agents/runlineage";
import { shellTaskPeekAtom } from "@/app/view/agents/shelltasksstore";
import { focusSubagentAtom } from "@/app/view/agents/subagentsstore";
import type { PageMove } from "@/app/view/agents/transcriptcursormodel";
import {
    transcriptNavAtom,
    transcriptPagerAtom,
    type TranscriptNav,
    type TranscriptPager,
} from "@/app/view/agents/transcriptcursorstore";
import { LIST_COLLAPSED_ROWS } from "@/app/view/agents/usageattribution";
import { usageBackStep } from "@/app/view/agents/usagenav";
import { usageLensAtom, usageListShownAtom, usageWorkItemAtom, usageWorkScopeAtom } from "@/app/view/agents/usagestore";
import { cockpitBoardAtom, type CockpitBoardNav } from "@/app/view/agents/usecockpitkeyboard";
import { stepListBoard } from "@/app/view/agents/workspacecanvastabmodel";
import { stepChangesHunk } from "@/app/view/agents/workspacechangesstore";
import { kickoffPickable } from "@/app/view/agents/workspaceinitiativemodel";
import { tabKey, type WorkspaceState, type WorkspaceTab } from "@/app/view/agents/workspacemodel";
import { editNoteTab, noteTabAtom, noteTabBack, resumeNoteTab } from "@/app/view/agents/workspacenotestore";
import { graphEscapeKey, toLanes } from "@/app/view/agents/workspacerungraphmodel";
import { rendersNow, updateWorkspaceTab, workspaceAtom } from "@/app/view/agents/workspacestore";
import { boardOwnsEscapeAtom, runBoardEscape } from "@/app/view/boards/boardstore";
import { toggleBlame } from "@/app/view/code/codeblamestore";
import { closePeek, codePeekFocusedAtom, openPeekInCode } from "@/app/view/code/codepeekstore";
import { projectComments } from "@/app/view/code/codereview";
import { codeReviewOpenListAtom, codeReviewsAtom, startComment } from "@/app/view/code/codereviewstore";
import { codeSearchModeAtom } from "@/app/view/code/codesearchstore";
import {
    caretWord,
    codeCursorAtom,
    codePlainAtom,
    codeProjectAtom,
    codeRowsAtom,
    codeTreeFocusedAtom,
    confirmDelete,
    cycleDiff,
    findReferences,
    goBack,
    goForward,
    goToDefinition,
    openPath,
    refreshIndex,
    saveCurrent,
    startCreate,
    startRename,
    toggleDir,
} from "@/app/view/code/codestore";
import { treeKeyAction, type TreeKey } from "@/app/view/code/codetreekeys";
import { autonomyPanelOpenAtom } from "@/app/view/jarvis/autonomyladder";
import { effortDetailAtom } from "@/app/view/jarvis/effortstore";
import { finalShotsViewerOpenAtom } from "@/app/view/jarvis/finalshotsstore";
import {
    chunkMoveAtom,
    graphPeekOpenAtom,
    hubPaneNarrow,
    toggleGraphPeek,
    trackerMenuAtom,
} from "@/app/view/jarvis/jarvisstore";
import { checkJiraOpenAtom } from "@/app/view/jarvis/jiracheck";
import { openTarget, peekTarget } from "@/app/view/jarvis/openref";
import { petPeekOpenAtom } from "@/app/view/jarvis/petstore";
import { backToOrigin, switchSurface } from "@/app/view/jarvis/returnsurface";
import { listNavAtom } from "./listnav";
import { TO_PAGE, type Binding, type KeyContext } from "./types";

const DOUBLE_CTRL_C_MS = 500;

function focusCodeSidebarOpener(): boolean {
    const opener = document.querySelector<HTMLButtonElement>('button[aria-label^="Expand Code sidebar"]');
    if (opener == null || opener.classList.contains("hidden")) {
        return false;
    }
    opener.focus();
    opener.click();
    return true;
}

function focusCodeTree(): void {
    const tree = document.querySelector<HTMLElement>("[data-code-tree]");
    if (tree != null && tree.closest(".hidden") == null) {
        tree.focus();
    }
}

function focusCodeSearchInput(): void {
    const input = document.querySelector<HTMLInputElement>("[data-code-search-input]");
    if (input != null) {
        input.focus();
        input.select(); // typing replaces the last query, as in every editor's search box
    }
}

// g-leader surface teleports (collision-free letters; see design spec).
const GO_TARGETS: { letter: string; surface: SurfaceKey; label: string }[] = [
    { letter: "h", surface: "cockpit", label: "Cockpit (home)" },
    { letter: "a", surface: "agent", label: "Agent" },
    { letter: "c", surface: "jarvis", label: "Hub (initiatives, runs, records)" },
    { letter: "s", surface: "sessions", label: "Sessions" },
    { letter: "f", surface: "files", label: "Diff" },
    { letter: "u", surface: "usage", label: "Usage" },
    { letter: "b", surface: "code", label: "Code (browse source)" },
    { letter: ".", surface: "setup", label: "Setup (instructions, skills, memory)" },
    { letter: ",", surface: "settings", label: "Settings" },
    { letter: "w", surface: "boards", label: "Boards" },
];

// Posture guard for keys that reach the cockpit rather than the focused agent. Leader-aware: once a
// leader is active the dispatcher consumes the keystroke and it never reaches the agent, so "focus is
// in a text field" has already been overridden by a deliberate chord. In the TUI with no leader,
// editable is true and leader is null — behavior is bit-for-bit what it was before.
const navigate = (ctx: KeyContext) => (!ctx.editable || ctx.leader != null) && !ctx.modalOpen;

// For Escape-keyed bindings only. Escape must never activate while a text field or the terminal holds
// focus: the field, the message box and the TUI each own their Escape. During leader mode the matcher
// intercepts Escape ahead of any binding (matcher.ts), so nothing is lost by keeping these strict.
const navigateStrict = (ctx: KeyContext) => !ctx.editable && !ctx.modalOpen;

// A hand-rolled dropdown (useEscapeClose) is open. The dispatcher runs on window capture and stops propagation when a
// binding runs, so the dropdown's own bubble listener sees Escape only through overlay:escape-menu, which every lower
// layer yields to. An overlay-layer Escape beside it cannot be ordered under it, so it stands down here instead.
const noEscapeMenuOpen = () => globalStore.get(escapeMenusOpenAtom) === 0;

// Deep (non-home) surfaces whose Escape goes back, else to the Cockpit. Excludes cockpit (already home) and agent
// (owns Escape via buildAgentBindings: exit fullscreen / back).
const ESC_HOME_SURFACES = new Set<SurfaceKey>([
    "jarvis",
    "sessions",
    "files",
    "usage",
    "code",
    "boards",
    "setup",
    "settings",
]);

// Escape on a deep surface navigates (back, else home) only when nothing on screen owns it. A surface's own Escape
// (Diff's compare and filters, a board's selection, Usage's Back step) and Hub's plan menu win by layer; these are
// the owners that handle Escape themselves, outside the registry, which no layer order can see.
// the Jarvis graph peek owns Escape while it is open: closing an overlay is what the user means
// by Escape there, and navigating home instead would leave the peek open behind the Cockpit.
// The autonomy panel owns it for the same reason — and it cannot claim the key itself, since
// this dispatcher runs on window capture, ahead of any handler the panel could register.
const escapeNavigates = (ctx: KeyContext): boolean =>
    navigateStrict(ctx) &&
    ESC_HOME_SURFACES.has(ctx.surface) &&
    // any open ModalShell (the Brief's Profile window, its sheet) closes on Escape itself; going
    // home instead unmounts it with its state still set, so it reopens on the way back
    !anyModalOpen() &&
    // only the Brief draws the graph peek, and a surface chord leaves its atom set: elsewhere it owns nothing
    !(ctx.surface === "jarvis" && globalStore.get(graphPeekOpenAtom)) &&
    !globalStore.get(autonomyPanelOpenAtom) &&
    // and the pet's peek, for the same reason again — it is global chrome, so it can be open
    // on ANY of these surfaces, not just Jarvis.
    // The DAG modal is not here: over Hub it counts as a modal (deriveKeyContext), and only Hub mounts it, so its
    // state left set elsewhere owns nothing
    !globalStore.get(petPeekOpenAtom);

// Usage's By work Back step while Usage shows, else null. The three atoms are all read whatever they
// hold, so the PREDICATE_ATOMS completeness sweep sees each of them.
const usageBack = (ctx: KeyContext) => {
    const step = usageBackStep(
        globalStore.get(usageLensAtom),
        globalStore.get(usageWorkScopeAtom),
        globalStore.get(usageWorkItemAtom)
    );
    return ctx.surface === "usage" ? step : null;
};

// A key that clicks a control the surface already draws, rather than duplicating what the control knows.
// No control on screen lets the key pass.
const clickThrough = (selector: string): boolean | void => {
    const el = document.querySelector<HTMLElement>(selector);
    if (el == null) {
        return false;
    }
    el.click();
};

// what the focused agent shows of its brainstorm or canvas: its tab in Rendered, the center in Terminal
function focusedShown(model: AgentsViewModel): PaneKind | null {
    const id = globalStore.get(model.focusIdAtom);
    return id ? paneShown(model, id) : null;
}

// the Canvas tab's j and k: only the selection moves among the boards; the canvas's All or single-board view stays
function selectListBoard(agentId: string, delta: number): void {
    const s = getCanvas(agentId);
    const next = s != null ? stepListBoard(s, delta) : null;
    if (next != null) {
        selectCanvasBoard(agentId, next);
    }
}

// the focused agent's Terminal canvas center can step its boards: loaded and not marking
function canvasSteps(model: AgentsViewModel): boolean {
    const s = focusedCanvas(model);
    return s != null && paneState(s) === "board" && !s.marking;
}

// the Canvas tab's Mockups list has boards to walk and mark
const listSteps = (s: CanvasState): boolean => paneState(s) === "board" && s.boards.length > 0;

// the session the Cockpit has zoomed, while the Cockpit shows: a zoom kept across a switch to another surface owns
// none of that surface's keys
const zoomedOnCockpit = (ctx: KeyContext): string | null =>
    ctx.surface === "cockpit" ? globalStore.get(cockpitZoomAtom) : null;

// the zoomed view's keys: Esc and Enter stay the composer's while it has focus
const zoomKeys = (ctx: KeyContext) => navigateStrict(ctx) && zoomedOnCockpit(ctx) != null;

// i's target: the input the shown view draws, or null when none is drawn (no live terminal) or shown (a hidden xterm).
// agent:insert's when() reads it, and store.test.ts evaluates every when() in vitest's node environment, which has no
// document and so draws no input
function shownInput(selector: string): HTMLElement | null {
    const input = globalThis.document?.querySelector<HTMLElement>(selector);
    return input?.checkVisibility({ visibilityProperty: true }) ? input : null;
}

// no input lets the key pass
function enterInput(selector: string): boolean | void {
    const input = shownInput(selector);
    if (input == null) {
        return false;
    }
    input.focus({ preventScroll: true });
}

// the second Ctrl+C closes the focused session among `agents`; the caller passes agents only, so a plain terminal
// (closed from its row menu or the header's x) gets both presses. null lets the press fall through to the PTY.
export function closeTargetForDoubleCtrlC(agents: AgentVM[], focusId: string | undefined): AgentVM | null {
    if (!focusId) {
        return null;
    }
    return agents.find((x) => x.id === focusId) ?? null;
}

// a brainstorm or canvas pane, or the Rendered view, hides the terminal, so the press counts anywhere on the surface
// there: a click on the Rendered transcript's text leaves focus on the surface, not in the view. With the terminal
// showing it counts only inside it, so ^C elsewhere stays a plain key.
export function ctrlCReachesSession(
    inTerm: boolean,
    inSurface: boolean,
    paneShown: boolean,
    renderedShown = false
): boolean {
    return inTerm || ((paneShown || renderedShown) && inSurface);
}

// selected text makes ^C a copy: in the message box (a textarea's selection is not the document's) or the page
function hasTextSelection(el: HTMLElement | null): boolean {
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
        return el.selectionStart !== el.selectionEnd;
    }
    return !(window.getSelection()?.isCollapsed ?? true);
}

// Escape on a surface: back over the jump that brought the user here, and home when there was none
function backOrHome(model: AgentsViewModel): void {
    if (!backToOrigin()) {
        globalStore.set(model.surfaceAtom, "cockpit");
    }
}

export function buildGlobalBindings(model: AgentsViewModel): Binding[] {
    let lastCtrlC: number | null = null;

    const surfaceChords: Binding[] = SURFACE_ORDER.slice(0, 9).map((surface, i) => ({
        id: `surface:${surface}`,
        layer: "global",
        keys: `Ctrl:${i + 1}`,
        group: "Global",
        label: `Jump to ${surface}`,
        paletteHidden: true, // duplicates the go-target for the same surface, with a worse label
        run: () => switchSurface(model.surfaceAtom, surface),
    }));

    const goBindings: Binding[] = GO_TARGETS.map((t) => ({
        id: `go:${t.surface}`,
        layer: "global",
        keys: `g ${t.letter}`,
        group: "Go to",
        label: t.label,
        when: navigate,
        run: () => switchSurface(model.surfaceAtom, t.surface),
    }));

    return [
        ...surfaceChords,
        ...goBindings,
        {
            // The one search overlay. On Code it opens on the Files scope (VS Code's Ctrl+P), which is
            // where Code's own file finder folded in. Deliberately unguarded — search has to be
            // reachable from inside a text field, and a binding that always matches is also what keeps
            // WebView2's print dialog off this key. `g p` opens it too.
            id: "palette",
            layer: "global",
            keys: "Ctrl:p",
            group: "Global",
            label: "Search (files on Code)",
            paletteHidden: true, // a palette row that opens the palette
            run: () => globalStore.set(model.paletteOpenAtom, (v) => !v),
        },
        {
            // Documentation only: matcher.ts LEADER_ALIASES performs the leader entry, because the
            // dispatcher owns leader state and a binding cannot set it. This exists so the footer
            // (footer-visible.ts renders a chip only for an ACTIVE binding id) and the Shift+? cheat
            // sheet can advertise the chord. Same shape as the cockpit-grid documentation bindings.
            // The matcher checks LEADER_ALIASES ahead of the singles pass, so this never wins the key.
            id: "leader:enter",
            layer: "global",
            keys: "Ctrl:g",
            group: "Navigation",
            label: "Go to… (works inside the agent terminal)",
            paletteHidden: true, // a palette row for a key the palette itself would swallow
            // Gated on `editable` for PRESENTATION only, and it costs nothing: the matcher opens the
            // leader from this chord in every posture regardless of any `when`. At rest the bare-`g`
            // chip already says "go", so an unguarded chord would render a second identical chip; this
            // way the footer advertises whichever door is the one that works right now. The Shift+?
            // cheat sheet lists every registered binding without consulting `when`, so the chord stays
            // discoverable at rest.
            when: (ctx) => ctx.editable && !ctx.modalOpen,
            run: () => false, // never consume — the matcher already handled it
        },
        {
            id: "go:palette",
            layer: "global",
            keys: "g p",
            group: "Go to",
            label: "Search",
            paletteHidden: true, // a palette row that opens the palette
            when: navigate,
            run: () => globalStore.set(model.paletteOpenAtom, true),
        },
        {
            id: "go:resmon",
            layer: "global",
            keys: "g m",
            group: "Go to",
            label: "Resource Manager",
            when: navigate,
            run: () => globalStore.set(resmonOpenAtom, true),
        },
        {
            id: "new-agent",
            layer: "global",
            keys: "Ctrl:n",
            group: "Global",
            label: "New agent",
            // yields to an open modal: unguarded it stacked New Agent on top of whatever was already
            // open (the search palette) and pulled focus out of it
            when: (ctx) => !ctx.modalOpen,
            run: () => globalStore.set(model.newAgentOpenAtom, true),
        },
        {
            id: "launch:pi",
            layer: "global",
            keys: "Ctrl:Shift:n",
            group: "Global",
            label: "Launch Pi tab",
            run: () => void launchPiTab(model),
        },
        {
            id: "cycle-agent-next",
            layer: "surface",
            keys: "Ctrl:Tab",
            group: "Agent",
            label: "Next agent or terminal",
            when: (ctx) => ctx.surface === "agent",
            run: () => model.cycleFocus(1),
        },
        {
            id: "cycle-agent-prev",
            layer: "surface",
            keys: "Ctrl:Shift:Tab",
            group: "Agent",
            label: "Previous agent or terminal",
            when: (ctx) => ctx.surface === "agent",
            run: () => model.cycleFocus(-1),
        },
        {
            id: "close-agent",
            layer: "surface",
            keys: "Ctrl:c",
            group: "Agent",
            label: "Close agent (press twice)",
            paletteHidden: true, // one row would fire one press and appear to do nothing
            // Global chord (allowed while the terminal is focused/editable), Agent surface only.
            when: (ctx) => ctx.surface === "agent",
            run: () => {
                const active = document.activeElement as HTMLElement | null;
                const inTerm = active?.closest?.(".cockpit-focus-pane") != null;
                const surface = active?.closest?.("[data-cockpit-surface-wrap]");
                const inSurface = surface != null;
                // Rendered stays mounted, invisible, under an open subagent, whose view is not the parent's session
                const renderedShown =
                    surface?.querySelector("[data-rendered-view]")?.checkVisibility({ visibilityProperty: true }) ===
                    true;
                if (!ctrlCReachesSession(inTerm, inSurface, focusedShown(model) != null, renderedShown)) {
                    return false;
                }
                if (renderedShown && hasTextSelection(active)) {
                    return false;
                }
                const now = performance.now();
                if (lastCtrlC != null && now - lastCtrlC < DOUBLE_CTRL_C_MS) {
                    lastCtrlC = null;
                    // agents only: on a plain terminal both presses belong to the shell
                    const fid = globalStore.get(model.focusIdAtom);
                    const a = closeTargetForDoubleCtrlC(globalStore.get(model.agentsAtom), fid);
                    if (a) {
                        confirmCloseSession(a, model);
                        return true;
                    }
                    return false;
                }
                lastCtrlC = now;
                if (renderedShown) {
                    // the Rendered view's message box is not the PTY, so the first press goes to Claude as the
                    // terminal's would: it stops a running turn
                    const fid = globalStore.get(model.focusIdAtom);
                    driveAgent(globalStore.get(model.agentsAtom).find((a) => a.id === fid)?.blockId, "\x03");
                }
                return false; // first press falls through so the PTY receives ^C
            },
        },
        {
            id: "help",
            layer: "global",
            keys: "Shift:?",
            group: "Help",
            label: "Keyboard shortcuts",
            when: navigate,
            run: () => globalStore.set(cheatsheetOpenAtom, true),
        },
        {
            id: "surface:back-home",
            layer: "global",
            keys: "Escape",
            group: "Navigation",
            label: "Back, else to Cockpit",
            when: escapeNavigates,
            run: () => backOrHome(model),
        },
        {
            // a hand-rolled dropdown (useEscapeClose) closes on its own Escape and returns focus itself, so the key
            // goes to the page past every lower Escape. An overlay counted in modalOpen draws over the dropdown and
            // keeps its Escape (the Final check viewer, the canvas window, the Resource Manager)
            id: "overlay:escape-menu",
            layer: "overlay",
            keys: "Escape",
            group: "Navigation",
            label: "Close the open menu",
            paletteHidden: true, // the menu closes on its own key; a palette row would close nothing
            when: (ctx) => !ctx.modalOpen && !noEscapeMenuOpen(),
            run: () => TO_PAGE,
        },
        {
            id: "boards:clear",
            layer: "surface",
            keys: "Escape",
            group: "Boards",
            label: "Clear the board's selection or tool, else go back to the agent the board was opened from",
            // a ModalShell closes on its own Escape, which surface:back-home yields to as well
            when: (ctx) =>
                navigateStrict(ctx) &&
                ctx.surface === "boards" &&
                globalStore.get(boardOwnsEscapeAtom) &&
                !anyModalOpen(),
            // with nothing registered to clear, never past it to surface:back-home: the board owns this press
            run: () => (runBoardEscape() ? undefined : TO_PAGE),
        },
        {
            id: "usage:back",
            layer: "surface",
            keys: "Escape",
            group: "Navigation",
            label: "Back to the scope, else All usage",
            when: (ctx) => escapeNavigates(ctx) && usageBack(ctx) != null,
            run: (ctx) => {
                const step = usageBack(ctx);
                if (step == null) {
                    return TO_PAGE; // never past it to surface:back-home: this press was the Back step's
                }
                globalStore.set(usageWorkScopeAtom, step.scope);
                globalStore.set(usageWorkItemAtom, step.item);
                globalStore.set(usageListShownAtom, LIST_COLLAPSED_ROWS);
            },
        },
        ...buildCockpitZoomBindings(model),
        ...buildPaneBindings(model),
    ];
}

const ZOOM_BOX = "[data-cockpit-zoom-center] [data-rendered-composer] textarea";

// The Cockpit's zoomed view. Performed here, unlike the grid's keys (buildCockpitBindings), and always registered with
// the global set, so they hold whatever the surface mounts. Esc and Enter stay the composer's while it has focus: Esc
// there stops the agent, as on the Agent surface.
function buildCockpitZoomBindings(model: AgentsViewModel): Binding[] {
    return [
        {
            id: "cockpit:zoom-back",
            layer: "view",
            keys: "Escape",
            group: "Cockpit",
            label: "Back to all sessions",
            // an open output peek's Esc is shelltask:back's, in this layer
            when: (ctx) => zoomKeys(ctx) && globalStore.get(shellTaskPeekAtom) == null,
            run: () => globalStore.set(cockpitZoomAtom, null),
        },
        {
            id: "cockpit:zoom-insert",
            layer: "view",
            keys: "i",
            group: "Cockpit",
            label: "Type in the session's message box",
            paletteHidden: true, // a posture key, pressed while looking at the view
            when: (ctx) => zoomKeys(ctx) && shownInput(ZOOM_BOX) != null,
            run: () => enterInput(ZOOM_BOX),
        },
        {
            // Shift+Enter, since Enter acts on the zoomed transcript's cursor (transcript:open, in buildAgentBindings)
            id: "cockpit:zoom-open",
            layer: "view",
            keys: "Shift:Enter",
            group: "Cockpit",
            label: "Open the zoomed session on the Agent surface",
            when: zoomKeys,
            // a focused button keeps the key (the answer bar's options, a pane tab). Nothing lower claims it under the
            // zoom
            run: (ctx) => {
                const id = zoomedOnCockpit(ctx);
                if (id == null || document.activeElement?.tagName === "BUTTON") {
                    return false;
                }
                void openTarget(model, { kind: "agent", tabId: id });
            },
        },
    ];
}

// the brainstorm a key acts on, and the container (PANE_HOST_DOM) whose drawn rows it presses
type ShownBrainstorm = { agentId: string; s: BrainstormState; scope: string };

// a brainstorm tab's back step, as its back control takes it: from the history or the design to the question
function tabBrainstormStep(agentId: string, ws: WorkspaceState): "history" | "design" | null {
    const s = ws.collapsed || ws.active !== "brainstorm" ? null : globalStore.get(brainstormAtom(agentId));
    return s == null ? null : paneBack(s, shownBrainstormFile(s));
}

type NoteTab = Extract<WorkspaceTab, { kind: "note" }>;

// the pane's shown tab when it is a note, in the mode asked for
function shownNoteTab(ws: WorkspaceState, mode: "read" | "edit", paneKey: string): NoteTab | null {
    const tab = ws.collapsed ? null : ws.tabs.find((t) => tabKey(t) === ws.active);
    return tab?.kind === "note" && globalStore.get(noteTabAtom(paneKey, tab.ref)).mode === mode ? tab : null;
}

// The shown tab's own back step, which Esc on the pane side takes before pane:return; null with none. A layer cannot
// order its members, so the Escapes' whens exclude each other through this one answer
function tabBackStep(
    model: AgentsViewModel,
    ctx: KeyContext
): "agent:graph-lanes" | "agent:brainstorm-back" | "pane:note-back" | null {
    const host = shownPaneHost(model, ctx.surface);
    if (host == null) {
        return null;
    }
    const ws = globalStore.get(workspaceAtom(host.paneKey));
    if (graphEscapeKey(ws) != null) {
        return "agent:graph-lanes";
    }
    if (shownNoteTab(ws, "edit", host.paneKey) != null) {
        return "pane:note-back";
    }
    return host.agentId != null && tabBrainstormStep(host.agentId, ws) != null ? "agent:brainstorm-back" : null;
}

// the hosts' focusable containers (renderedcomposer.tsx's HOST_SURFACE), whose keys need no focused control
const PANE_HOST_DOM = { agent: "[data-cockpit-surface-wrap]", zoom: "[data-cockpit-surface]" } as const;
const PANE_DOM = "[data-workspace-pane]";
// focus inside a File tab's card (codepeekcard.tsx's tab variant), as against a peek card over the terminal
const focusInFileTab = (): boolean =>
    (globalThis.document?.activeElement as Element | null | undefined)?.closest?.('[data-peek-variant="tab"]') != null;
// the Cockpit zoom's Rendered view, beside its pane: its docked question and permission prompt are read inside it
const ZOOM_CENTER_DOM = "[data-cockpit-zoom-center]";

// the agent whose docked question and permission prompt a key answers, and the container its Rendered view draws in
type AskHost = { agentId: string | null; scope: string };

// the shown pane past the pane keys' guards: a field and a modal keep their keys, and on Hub its graph peek, a plan menu
// and a dropdown do
function paneHostFor(model: AgentsViewModel, ctx: KeyContext): PaneHost | null {
    return navigateStrict(ctx) && (ctx.surface !== "jarvis" || onPane(ctx)) ? shownPaneHost(model, ctx.surface) : null;
}

// the shown pane while it has the keyboard: a tab's keys act on it from whichever host draws the tab
function paneSideHost(model: AgentsViewModel, ctx: KeyContext): PaneHost | null {
    const host = paneHostFor(model, ctx);
    return host != null && keyboardSide(model, ctx.surface) === "pane" ? host : null;
}

// a control focused in the side being left would keep its Enter: focus goes to the host, or on Hub just lets go
function releaseFocus(host: PaneHost, leaving: KeyboardSide): void {
    const active = globalThis.document?.activeElement as HTMLElement | null;
    if (active == null || active === document.body) {
        return;
    }
    if ((active.closest?.(PANE_DOM) != null) !== (leaving === "pane")) {
        return;
    }
    if (host.kind === "hub") {
        active.blur?.();
        return;
    }
    const target = document.querySelector<HTMLElement>(PANE_HOST_DOM[host.kind]);
    if (target != null && target !== active) {
        target.focus({ preventScroll: true });
    }
}

// The workspace pane's keys, one set for its three hosts (the Agent surface's Rendered pane, the Cockpit zoom's, Hub's),
// acting on the pane panehost.ts resolves. Registered with the global set, as the zoom's keys are, so they hold whichever
// surface draws the pane. Each declines with false when it has nothing to act on
function buildPaneBindings(model: AgentsViewModel): Binding[] {
    const hostFor = (ctx: KeyContext): PaneHost | null => paneHostFor(model, ctx);
    const onSide = (ctx: KeyContext, side: KeyboardSide) =>
        hostFor(ctx) != null && keyboardSide(model, ctx.surface) === side;
    // l needs the pane open beside the left side: a collapsed pane or Hub's strip cannot take the keyboard
    const paneTakes = (ctx: KeyContext): boolean => {
        const host = hostFor(ctx);
        if (host == null || keyboardSide(model, ctx.surface) !== "left") {
            return false;
        }
        const ws = globalStore.get(workspaceAtom(host.paneKey));
        return sideOf(host.paneKey, host.paneKey, ws, host.kind === "hub" && hubPaneNarrow()) === "pane";
    };
    const act =
        (action: (host: PaneHost) => boolean) =>
        (ctx: KeyContext): false | void => {
            const host = hostFor(ctx);
            if (host == null || !action(host)) {
                return false;
            }
        };
    const moveTo =
        (side: KeyboardSide) =>
        (ctx: KeyContext): false | void => {
            const host = hostFor(ctx);
            if (host == null || !moveKeyboard(model, ctx.surface, side)) {
                return false;
            }
            releaseFocus(host, side === "pane" ? "left" : "pane");
        };
    const pane = (id: string, keys: string, label: string, when: Binding["when"], run: Binding["run"]): Binding => ({
        id,
        layer: "pane",
        keys,
        group: "Pane",
        label,
        when,
        run,
    });
    // the side keys are postures, pressed while looking at the screen
    const posture = (b: Binding): Binding => ({ ...b, paletteHidden: true });
    const keyedPane = (ctx: KeyContext) => onSide(ctx, "pane");
    const pageTab =
        (move: PageMove) =>
        (ctx: KeyContext): false | void => {
            if (!keyedPane(ctx) || !pageShownTab(move)) {
                return false;
            }
        };
    const shown = (ctx: KeyContext) => hostFor(ctx) != null;
    const shownNote = (ctx: KeyContext, mode: "read" | "edit"): { host: PaneHost; tab: NoteTab } | null => {
        const host = hostFor(ctx);
        const tab =
            host != null ? shownNoteTab(globalStore.get(workspaceAtom(host.paneKey)), mode, host.paneKey) : null;
        return tab != null ? { host: host!, tab } : null;
    };
    return [
        pane(
            "pane:prev",
            "[",
            "Previous tab in the pane",
            shown,
            act((h) => stepPaneTab(h, -1))
        ),
        pane(
            "pane:next",
            "]",
            "Next tab in the pane",
            shown,
            act((h) => stepPaneTab(h, 1))
        ),
        pane(
            "pane:close",
            "x",
            "Close the pane's shown tab",
            (ctx) => {
                const host = hostFor(ctx);
                return host != null && closableShownTab(host) != null;
            },
            act(closeShownTab)
        ),
        // in the editor, with the keyboard on the pane outside its fields (hostFor is strict), e types in it again
        pane(
            "pane:edit-note",
            "e",
            "Edit the note in the pane's shown tab, or type in its editor again",
            (ctx) => {
                // read whatever the pane shows, so the completeness sweep sees it
                const listed = globalStore.get(paletteNotesAtom);
                const read = shownNote(ctx, "read");
                // a note gone from the list has no editor to open (editNoteTab)
                return (
                    (read != null && listed?.some((n) => n.id === read.tab.ref) === true) ||
                    (onSide(ctx, "pane") && shownNote(ctx, "edit") != null)
                );
            },
            (ctx) => {
                const read = shownNote(ctx, "read");
                if (read != null) {
                    return editNoteTab(read.host.paneKey, read.tab.ref);
                }
                const editing = onSide(ctx, "pane") ? shownNote(ctx, "edit") : null;
                return editing != null && resumeNoteTab(editing.host.paneKey, editing.tab.ref);
            }
        ),
        // the note editor's back step, with the keyboard on the pane but not in its fields, which take their own Esc
        posture(
            pane(
                "pane:note-back",
                "Escape",
                "Note tab editor: back to reading (twice with unsaved changes)",
                (ctx) => onSide(ctx, "pane") && tabBackStep(model, ctx) === "pane:note-back",
                (ctx) => {
                    const note = shownNote(ctx, "edit");
                    if (note == null || !noteTabBack(note.host.paneKey, note.tab.ref, "key")) {
                        return TO_PAGE; // never past it to pane:return: this press was the editor's
                    }
                }
            )
        ),
        pane("pane:toggle", "d", "Collapse or restore the pane", shown, act(togglePaneCollapsed)),
        posture(pane("pane:page-down", "PageDown", "Scroll the shown tab down a page", keyedPane, pageTab("down"))),
        posture(pane("pane:page-up", "PageUp", "Scroll the shown tab up a page", keyedPane, pageTab("up"))),
        posture(pane("pane:top", "Home", "Scroll to the top of the shown tab", keyedPane, pageTab("top"))),
        posture(pane("pane:bottom", "End", "Scroll to the bottom of the shown tab", keyedPane, pageTab("bottom"))),
        posture(
            pane(
                "pane:to-left",
                "h",
                "Keyboard to the left side: the transcript, or Hub's index",
                (ctx) => onSide(ctx, "pane"),
                moveTo("left")
            )
        ),
        posture(pane("pane:to-pane", "l", "Keyboard to the pane", paneTakes, moveTo("pane"))),
        // the arrows twin h and l as ↓ ↑ twin j and k, so the cursor moves across the sides as it moves down them
        posture(
            pane(
                "pane:to-left-arrow",
                "ArrowLeft",
                "Keyboard to the left side: the transcript, or Hub's index",
                (ctx) => onSide(ctx, "pane"),
                moveTo("left")
            )
        ),
        posture(pane("pane:to-pane-arrow", "ArrowRight", "Keyboard to the pane", paneTakes, moveTo("pane"))),
        // after the shown tab's own back step; a shell task's peek floats over the pane and keeps its view-layer Esc
        posture(
            pane(
                "pane:return",
                "Escape",
                "Keyboard back to the left side (restores an expanded pane)",
                (ctx) =>
                    onSide(ctx, "pane") &&
                    globalStore.get(shellTaskPeekAtom) == null &&
                    tabBackStep(model, ctx) == null,
                moveTo("left")
            )
        ),
    ];
}

// One shared set of list-cursor bindings for the plain master-detail surfaces. Active only when the
// mounted surface has published a controller (listnav.ts) for itself and focus is not in a field. Hub's list is its left
// side, so the keys stand down while its pane has the keyboard.
export function buildListNavBindings(model: AgentsViewModel): Binding[] {
    const active = (ctx: KeyContext): boolean => {
        if (ctx.editable || ctx.modalOpen) {
            return false;
        }
        const c = globalStore.get(listNavAtom);
        return c != null && c.surface === ctx.surface && onLeftSide(model, ctx);
    };
    const rowPeek = () => globalStore.get(listNavAtom)?.peekTarget?.() ?? null;
    const canMove = (ctx: KeyContext) => active(ctx) && globalStore.get(listNavAtom)!.navigableIds.length > 0;
    const move = (delta: number) => {
        const c = globalStore.get(listNavAtom);
        if (c == null) {
            return;
        }
        const next = moveCursor(c.navigableIds, c.cursorId, delta);
        // clamped at the ends to the row already selected: re-selecting it would re-read its files and reopen
        // the first one (the Diff), once per key repeat
        if (next != null && next !== c.cursorId) {
            c.setCursor(next);
        }
    };
    const activate = (): void | boolean => {
        const c = globalStore.get(listNavAtom);
        if (c?.activate == null) {
            return false; // no primary action for this surface, and no lower layer claims Enter: the page gets it
        }
        c.activate();
    };
    return [
        {
            id: "list:next-j",
            layer: "surface",
            keys: "j",
            group: "Navigation",
            label: "Next item",
            when: canMove,
            paletteHidden: true,
            run: () => move(1),
        },
        {
            id: "list:prev-k",
            layer: "surface",
            keys: "k",
            group: "Navigation",
            label: "Previous item",
            when: canMove,
            paletteHidden: true,
            run: () => move(-1),
        },
        {
            id: "list:next",
            layer: "surface",
            keys: "ArrowDown",
            group: "Navigation",
            label: "Next item",
            when: canMove,
            paletteHidden: true,
            run: () => move(1),
        },
        {
            id: "list:prev",
            layer: "surface",
            keys: "ArrowUp",
            group: "Navigation",
            label: "Previous item",
            when: canMove,
            paletteHidden: true,
            run: () => move(-1),
        },
        {
            id: "list:activate",
            layer: "surface",
            keys: "Enter",
            group: "Navigation",
            label: "Open / activate item",
            when: (ctx) => active(ctx) && globalStore.get(listNavAtom)?.activate != null,
            paletteHidden: true,
            run: activate,
        },
        {
            id: "list:peek",
            layer: "surface",
            keys: "Space",
            group: "Navigation",
            label: "Peek the item in the avatar popup",
            when: (ctx) => active(ctx) && rowPeek() != null,
            paletteHidden: true,
            run: () => {
                const target = rowPeek();
                if (target == null) {
                    return false;
                }
                void peekTarget(model, target);
            },
        },
    ];
}

// Jarvis surface keys — the surface's own controls, reachable without the mouse. Two shapes:
//   * state the registry owns outright (the graph peek, Hub's pane)
//   * a click on a control the surface already draws (+ New run, Work on)
// The second shape is deliberate: the control is the surface's own derivation of whether it applies, and
// re-deriving it here would be a second source of truth that drifts. Every DOM-reaching run() returns false
// when its control is absent, so the key passes through rather than pretending to have acted.
// The jarvis surface's guard. Module-level rather than a local `on` inside buildJarvisBindings, because the
// graph chord and the surface's own keys are registered from different call sites and a second copy of this
// predicate is how the two become different chords wearing the same keys.
const onJarvis = (ctx: KeyContext) => ctx.surface === "jarvis" && !ctx.editable && !ctx.modalOpen;
// the peek is an overlay over the whole Stage: acting behind it would change a surface the user cannot
// see. Only its own toggle stays live (the peek also closes on Escape, which it owns while open).
const onStage = (ctx: KeyContext) => onJarvis(ctx) && !globalStore.get(graphPeekOpenAtom);
// Hub's stand-downs for the pane keys (buildPaneBindings). A plan menu or a dropdown open over the Stage has the
// keyboard, so the pane's keys stand down for it (no binding of either claims these keys, so this is the pane's own
// domain, not a neighbour's)
const onPane = (ctx: KeyContext) => onStage(ctx) && globalStore.get(trackerMenuAtom) == null && noEscapeMenuOpen();

const WORK_ON_BUTTON = '[data-jarvis-brief-cursor="true"] [data-jarvis-work-on]';

export function buildJarvisGraphBindings(): Binding[] {
    return [
        {
            id: "jarvis:graph-peek",
            layer: "surface",
            keys: "Shift:g",
            group: "Hub",
            label: "Graph peek (Esc closes)",
            when: onJarvis,
            run: toggleGraphPeek,
        },
    ];
}

export function buildJarvisBindings(): Binding[] {
    // an open status or stage menu sits above the sidebar: Escape closes the menu and nothing else. A dropdown over it
    // keeps its own Escape, and shares its layer with overlay:escape-menu, so it stands down for it here
    const trackerMenuEscape: Binding = {
        id: "jarvis:close-tracker-menu",
        layer: "overlay",
        keys: "Escape",
        group: "Hub",
        label: "Close the plan menu",
        when: (ctx) => onJarvis(ctx) && globalStore.get(trackerMenuAtom) != null && noEscapeMenuOpen(),
        run: () => globalStore.set(trackerMenuAtom, null),
    };

    return [
        trackerMenuEscape,
        ...buildJarvisGraphBindings(),
        {
            id: "jarvis:new-run",
            layer: "surface",
            keys: "r",
            group: "Hub",
            label: "New run",
            when: onStage,
            run: () => clickThrough("[data-new-run]"),
        },
        {
            id: "jarvis:new-initiative",
            layer: "surface",
            keys: "Shift:n",
            group: "Hub",
            label: "New initiative",
            when: onStage,
            run: () => clickThrough("[data-jarvis-new-initiative]"),
        },
        {
            id: "jarvis:check-jira",
            layer: "surface",
            keys: "Shift:c",
            group: "Hub",
            label: "Check Jira for my tickets",
            when: onStage,
            run: () => globalStore.set(checkJiraOpenAtom, true),
        },
        {
            id: "jarvis:work-on",
            layer: "surface",
            keys: "w",
            group: "Hub",
            label: "Work on the initiative under the cursor, or go to its open agent",
            // only a row with a Work on button has one to press
            when: (ctx) => onStage(ctx) && globalThis.document?.querySelector(WORK_ON_BUTTON) != null,
            run: () => clickThrough(WORK_ON_BUTTON),
        },
        {
            id: "jarvis:chunk-up",
            layer: "surface",
            keys: "Alt:ArrowUp",
            group: "Hub",
            label: "Move the chunk up within its stage",
            when: (ctx) => onStage(ctx) && globalStore.get(chunkMoveAtom) != null,
            run: () => globalStore.get(chunkMoveAtom)?.("up"),
        },
        {
            id: "jarvis:chunk-down",
            layer: "surface",
            keys: "Alt:ArrowDown",
            group: "Hub",
            label: "Move the chunk down within its stage",
            when: (ctx) => onStage(ctx) && globalStore.get(chunkMoveAtom) != null,
            run: () => globalStore.get(chunkMoveAtom)?.("down"),
        },
        {
            id: "jarvis:filter",
            layer: "surface",
            keys: "/",
            group: "Hub",
            label: "Filter the Brief",
            when: onStage,
            run: () => {
                const el = document.querySelector<HTMLInputElement>("[data-jarvis-brief-filter]");
                if (el == null) {
                    return false;
                }
                el.focus();
            },
        },
    ];
}

// The Cockpit board's keys, run on the controller the board publishes (usecockpitkeyboard.ts), so they act wherever focus
// sits. A control reached with Tab keeps Enter and Space, as the dispatcher lets it. While a session is zoomed the
// zoom's own keys (buildCockpitZoomBindings) hold Enter and the pane's (buildPaneBindings) d instead, and Space returns
// to the board.
export function buildCockpitBindings(): Binding[] {
    const on =
        (zoomed: boolean) =>
        (ctx: KeyContext): boolean =>
            ctx.surface === "cockpit" &&
            !ctx.editable &&
            !ctx.modalOpen &&
            (globalStore.get(cockpitZoomAtom) != null) === zoomed;
    // posture keys, pressed while looking at the board, so none is a palette row
    const key = (
        id: string,
        keys: string,
        label: string,
        act: (b: CockpitBoardNav) => boolean,
        can: (b: CockpitBoardNav) => boolean = (b) => b.hasStops()
    ): Binding => ({
        id,
        layer: "surface",
        keys,
        group: "Cockpit",
        label,
        // a key with nothing to act on passes to the page, and the footer does not name it
        when: (ctx) => {
            // read whatever the ctx, so the PREDICATE_ATOMS completeness sweep sees it
            const board = globalStore.get(cockpitBoardAtom);
            return on(false)(ctx) && board != null && can(board);
        },
        paletteHidden: true,
        // run() still declines what when() lets through: a drag, or Alt+arrows with no size to take
        run: () => {
            const board = globalStore.get(cockpitBoardAtom);
            return board != null && act(board);
        },
    });
    const arrows: [string, ArrowKey, string, string][] = [
        [
            "left",
            "ArrowLeft",
            "The session to the left on the board (the one sharing most of that edge); along the Idle line, the previous name",
            "Narrow the selected session's tile by one cell",
        ],
        [
            "right",
            "ArrowRight",
            "The session to the right on the board (the one sharing most of that edge); along the Idle line, the next name",
            "Widen the selected session's tile by one cell; the others refit around it",
        ],
        ["up", "ArrowUp", "The session above on the board", "Shorten the selected session's tile by one cell"],
        [
            "down",
            "ArrowDown",
            "The session below on the board; down from the board's bottom edge to the Idle line",
            "Heighten the selected session's tile by one cell; the others refit around it",
        ],
    ];
    return [
        ...arrows.flatMap(([dir, arrow, move, resize]) => [
            key(`cockpit:move-${dir}`, arrow, move, (b) => b.move(arrow)),
            key(`cockpit:resize-${dir}`, `Alt:${arrow}`, resize, (b) => b.resize(arrow)),
        ]),
        key("cockpit:zoom", "Space", "Zoom the session; on an Idle name, zoom it back in", (b) => b.zoom()),
        key(
            "cockpit:dismiss",
            "d",
            "Dismiss the session to the Idle line",
            (b) => b.dismiss(),
            (b) => b.canDismiss()
        ),
        key("cockpit:open", "Enter", "Open the session on the Agent surface", (b) => b.open()),
        {
            id: "cockpit:zoom-space",
            layer: "surface",
            keys: "Space",
            group: "Cockpit",
            label: "Back to all sessions, outside a text field",
            when: on(true),
            paletteHidden: true,
            run: () => globalStore.set(cockpitZoomAtom, null),
        },
    ];
}

const agentNav = (ctx: KeyContext) => navigate(ctx) && ctx.surface === "agent";
const agentNavStrict = (ctx: KeyContext) => navigateStrict(ctx) && ctx.surface === "agent";

// Agent (Focus) surface bindings. Moved out of agentsurface.tsx so the registry has one home
// and the array is stable: run() reads live atoms instead of closing over per-render focus/order.
// focusIdAtom is kept synced to the resolved focused agent (agentsurface.tsx), so reading it live
// is equivalent to the old closure over `agent.id`.
export function buildAgentBindings(model: AgentsViewModel): Binding[] {
    // a focus the tree no longer shows (its run folded) starts from the first row
    const step = (delta: number) => {
        const order = globalStore.get(model.focusOrderAtom);
        const fid = globalStore.get(model.focusIdAtom);
        globalStore.set(model.focusIdAtom, moveCursor(order, fid, delta) ?? fid);
        globalStore.set(model.focusReplyAtom, false);
    };
    const reviewableId = (): string | null => {
        const id = globalStore.get(model.focusIdAtom);
        const agent = globalStore.get(model.agentsAtom).find((a) => a.id === id);
        return agent != null && parseDocReview(agent.ask) != null ? agent.id : null;
    };
    const brainstorm = () => focusedBrainstorm(model);
    const shown = () => focusedShown(model);
    const inBrainstorm = (ctx: KeyContext) => agentNav(ctx) && shown() === "brainstorm";
    // the pane's shown tab while the keyboard is on the pane, on whichever host draws it. scope is the host's container,
    // so a key presses the row that host draws, not the hidden Agent surface's copy of the same tab
    const agentTab = (ctx: KeyContext): { agentId: string; ws: WorkspaceState; scope: string } | null => {
        const host = paneSideHost(model, ctx);
        if (host == null || host.kind === "hub") {
            return null;
        }
        return {
            agentId: host.paneKey,
            ws: globalStore.get(workspaceAtom(host.paneKey)),
            scope: PANE_HOST_DOM[host.kind],
        };
    };
    // the brainstorm the tab keys act on: the pane's Brainstorm tab on the pane side (a kickoff shows on its Initiative
    // tab instead), or the Terminal view's center, which is not the pane and has no side
    const brainstormAt = (ctx: KeyContext): ShownBrainstorm | null => {
        const tab = agentTab(ctx);
        if (tab != null) {
            const s = tab.ws.active === "brainstorm" ? globalStore.get(brainstormAtom(tab.agentId)) : null;
            return s != null && s.file?.kickoff == null ? { agentId: tab.agentId, s, scope: tab.scope } : null;
        }
        const s = brainstorm();
        return s != null && inBrainstorm(ctx) && !rendered()
            ? { agentId: focusId()!, s, scope: PANE_HOST_DOM.agent }
            : null;
    };
    // the check's review fills the main area: j and k move its cursor instead of the agents, and y, u and Enter act
    // on the cursor row
    const reviewAt = (ctx: KeyContext): ShownBrainstorm | null => {
        const b = brainstormAt(ctx);
        const f = shownBrainstormFile(b?.s);
        return b != null && f != null && paneView(b.s) === "check" && checkMain(f, b.s.designOpen) === "review"
            ? b
            : null;
    };
    const inReview = (ctx: KeyContext) => reviewAt(ctx) != null;
    const reviewRow = (b: ShownBrainstorm) => {
        const f = shownBrainstormFile(b.s);
        if (f == null || b.s.review.cursor == null) {
            return null;
        }
        const r = checkReview(f);
        return [...r.changed, ...r.fresh].find((x) => x.id === b.s.review.cursor) ?? null;
    };
    const reviewIds = (b: ShownBrainstorm) => {
        const f = shownBrainstormFile(b.s);
        return f == null ? [] : checkReview(f).cursorIds;
    };
    const moveReview = (delta: 1 | -1) => (ctx: KeyContext) => {
        const b = reviewAt(ctx);
        if (b == null) {
            return false;
        }
        moveReviewCursor(b.agentId, reviewIds(b), delta);
    };
    // the cursor row's pick for a key, as its button makes it: none with no row or no pick for it, or while the agent
    // writes (the row's buttons are locked then too)
    const reviewPick = (ctx: KeyContext, pickFor: (row: ReviewRow) => PartPick | null) => {
        const b = reviewAt(ctx);
        if (b == null || shownBrainstormFile(b.s)?.working != null) {
            return null;
        }
        const row = reviewRow(b);
        const pick = row == null ? null : pickFor(row);
        return pick == null ? null : { agentId: b.agentId, rowId: row!.id, pick };
    };
    const reviewPickKey = (pickFor: (row: ReviewRow) => PartPick | null): Pick<Binding, "when" | "run"> => ({
        when: (ctx) => reviewPick(ctx, pickFor) != null,
        run: (ctx) => {
            const chosen = reviewPick(ctx, pickFor);
            const agent = globalStore.get(model.agentsAtom).find((x) => x.id === chosen?.agentId);
            if (chosen == null || agent == null) {
                return false;
            }
            pickPart(agent, chosen.rowId, chosen.pick).catch((e) => reportSendFailure(agent.id, e));
        },
    });
    // the board the shown brainstorm opens the canvas window on: the focused answer's, else the asked question's first
    // (the judge's wait included), or the review cursor's part's first. null in the design list, while the agent
    // writes, and under the narrow history. The window decides its tabs itself
    const windowBoard = (b: ShownBrainstorm, f: BrainstormFile): string | null => {
        const s = b.s;
        const onCanvas = s.boards.map((b) => b.name);
        const pending = s.sent != null;
        const view = paneView(s);
        const main =
            view === "check"
                ? checkMain(f, s.designOpen, pending)
                : view === "design"
                  ? mainView(f, s.designOpen, pending)
                  : null;
        if (main === "review") {
            const row = reviewRow(b);
            return row == null ? null : partOpenBoard(f, row.id, onCanvas);
        }
        const asked = (main === "question" || main === "judging") && !s.historyOpen;
        const scope = asked ? questionScope(f, onCanvas, judgeWait(f, pending)) : null;
        return scope == null ? null : scopeOpenBoard(scope, focusedAnswer());
    };
    // the answer row a digit focused, by its data-brainstorm-option index; null with none focused
    const focusedAnswer = (): number | null => {
        const row = (document.activeElement as HTMLElement | null)?.closest?.(
            "[data-brainstorm-pane] [data-brainstorm-option]"
        );
        const at = row?.getAttribute("data-brainstorm-option");
        return at == null ? null : Number(at);
    };
    const windowTarget = (b: ShownBrainstorm | null): { canvas: string; board: string } | null => {
        const f = shownBrainstormFile(b?.s);
        const board = b != null && f?.canvas != null ? windowBoard(b, f) : null;
        return board == null ? null : { canvas: f!.canvas!, board };
    };
    // the asked question's options the pane draws, each picked by its digit
    const pickable = (b: ShownBrainstorm | null) => (b == null ? 0 : pickableOptions(shownBrainstormFile(b.s), b.s));
    // in Terminal an agent with a brainstorm never shows its canvas, so the canvas keys stand down for it there; in
    // Rendered its canvas is a tab of its own
    const canvas = () => (rendered() || brainstorm() == null ? focusedCanvas(model) : null);
    // the focused agent's session has a judge to show
    const judged = () => {
        const id = focusId();
        return id != null && globalStore.get(judgeRecordsAtom(id)).length > 0;
    };
    // in Terminal a shown brainstorm or canvas hides the rail and the terminal, so their keys stand down there; in
    // Rendered it is a tab beside the transcript, whose keys stay
    const centerFree = () => shown() == null || rendered();
    const nav = (ctx: KeyContext) => agentNav(ctx) && centerFree();
    const inCanvas = (ctx: KeyContext) => agentNav(ctx) && shown() === "canvas";
    // the Terminal view's canvas center marks in place; the Rendered view's Canvas tab is a list that marks in the
    // canvas window, so the two get their own walk ([ ] on the board, j k in the list) and m
    const inCanvasCenter = (ctx: KeyContext) => inCanvas(ctx) && !rendered();
    const boardReady = (ctx: KeyContext) => inCanvasCenter(ctx) && canvasSteps(model);
    // the pane's Canvas tab, a drawn list (probing keeps it), on the pane side. It walks with j and k even with no boards
    // in it, where they do nothing rather than reach the tree
    const listAt = (ctx: KeyContext): { agentId: string; s: CanvasState } | null => {
        const tab = agentTab(ctx);
        const s = tab?.ws.active === "canvas" ? getCanvas(tab.agentId) : null;
        return s != null && (paneState(s) === "board" || paneState(s) === "probing")
            ? { agentId: tab!.agentId, s }
            : null;
    };
    // with no boards listed, m would open the window on a board that is not there
    const listReady = (ctx: KeyContext) => {
        const at = listAt(ctx);
        return at != null && listSteps(at.s);
    };
    const focusId = () => globalStore.get(model.focusIdAtom);
    // the input i enters: the Rendered view's box, or the Terminal view's xterm
    const insertTarget = () =>
        rendered()
            ? "[data-cockpit-surface-wrap] [data-rendered-composer] textarea"
            : `[data-cockpit-surface-wrap] [data-agent-terminal="${focusId()}"] .xterm-helper-textarea`;
    // the focused agent when the center can show it Rendered; a subagent interior wins over Rendered
    const renderableId = (): string | null => {
        const id = focusId();
        const agent = globalStore.get(model.agentsAtom).find((a) => a.id === id);
        const ok =
            agent != null &&
            globalStore.get(focusSubagentAtom) == null &&
            canRender(agent, { ended: isEndedWorkerId(id), stage: isFinalStageId(id) });
        return ok ? id : null;
    };
    // the focused agent's center shows Rendered, where the workspace pane stands in for the details rail
    const rendered = () => {
        const id = focusId();
        return id != null && rendersNow(model, id);
    };
    // the session whose Changes tab the pane shows on the pane side. Strict (agentTab): a bare Shift+letter typed in a
    // field is text
    const changesAt = (ctx: KeyContext): string | null => {
        const tab = agentTab(ctx);
        return tab?.ws.active === "changes" ? tab.agentId : null;
    };
    const onChanges = (ctx: KeyContext) => changesAt(ctx) != null;
    const stepChanges =
        (dir: "next" | "previous") =>
        (ctx: KeyContext): boolean | void => {
            const id = changesAt(ctx);
            if (id == null || !stepChangesHunk(id, dir)) {
                return false;
            }
        };
    // the asked kickoff question's answers a digit picks, while the pane's shown Initiative tab holds its session's
    // kickoff, on the pane side
    const kickoffOptions = (ctx: KeyContext): number => {
        const at = agentTab(ctx);
        const tab = at?.ws.tabs.find((t) => tabKey(t) === at.ws.active);
        const effort =
            tab?.kind === "initiative" ? globalStore.get(effortDetailAtom).get(`effort:${tab.effortId}`) : null;
        return effort == null
            ? 0
            : kickoffPickable(shownBrainstormFile(globalStore.get(brainstormAtom(at!.agentId))), effort);
    };
    const codePeekFocused = () => globalStore.get(codePeekFocusedAtom);
    // the nav the transcript keys run: published by the on-screen Rendered transcript of the Agent surface's focused
    // agent (a subagent interior or a shell task's peek over it is not that transcript) or of the Cockpit's zoomed
    // session, with no field or modal holding the keys. Every transcript key reads this one predicate, so which side
    // holds the keyboard gates them in one place
    const transcriptNav = (ctx: KeyContext): TranscriptNav | null => {
        if (ctx.editable || ctx.modalOpen || !onLeftSide(model, ctx) || globalStore.get(shellTaskPeekAtom) != null) {
            return null;
        }
        const t = globalStore.get(transcriptNavAtom);
        if (t == null) {
            return null;
        }
        if (ctx.surface === "cockpit") {
            return zoomedOnCockpit(ctx) === t.agentId ? t : null;
        }
        const shown = ctx.surface === "agent" && renderableId() === t.agentId && rendered();
        return shown ? t : null;
    };
    const transcriptKeys = (ctx: KeyContext) => transcriptNav(ctx) != null;
    // where a shell task's output peek opens: the Agent surface (a tree row, a job's transcript row) and the Cockpit zoom
    // (a job's transcript row)
    const peekHost = (ctx: KeyContext) => ctx.surface === "agent" || zoomedOnCockpit(ctx) != null;
    // an open peek holds the keys under it, outside a field
    const peekHolds = (ctx: KeyContext) =>
        peekHost(ctx) && !ctx.editable && !ctx.modalOpen && globalStore.get(shellTaskPeekAtom) != null;
    const walk = (delta: 1 | -1) => (ctx: KeyContext) => transcriptNav(ctx)?.step(delta);
    // what the paging keys scroll: the transcript the cursor walks, else a view with no cursor in the Agent surface's
    // center (a finished worker's transcript, or a subagent's over its parent's), under the same guards
    const shownPager = (ctx: KeyContext): TranscriptPager | null => {
        const t = transcriptNav(ctx);
        if (t != null) {
            return t;
        }
        if (ctx.editable || ctx.modalOpen || ctx.surface !== "agent" || !onLeftSide(model, ctx)) {
            return null;
        }
        const p = globalStore.get(transcriptPagerAtom);
        const shown = globalStore.get(focusSubagentAtom)?.agentId ?? focusId();
        return p != null && globalStore.get(shellTaskPeekAtom) == null && p.agentId === shown ? p : null;
    };
    const pageKeys = (ctx: KeyContext) => shownPager(ctx) != null;
    const pageBy = (move: PageMove) => (ctx: KeyContext) => shownPager(ctx)?.page(move);
    // the Rendered view whose docked question and permission prompt the transcript side answers: the Agent surface's
    // focused agent, or the Cockpit zoom's session. The Agent surface stays mounted off-screen, so each host's docks are
    // read inside its own container, never another host's
    const askHost = (ctx: KeyContext): AskHost =>
        ctx.surface === "cockpit"
            ? { agentId: zoomedOnCockpit(ctx), scope: ZOOM_CENTER_DOM }
            : { agentId: renderableId(), scope: PANE_HOST_DOM.agent };
    // the row the Agent surface focused by itself when the focused row left (focusfallback.ts): a key pressed next was
    // meant for the row that left, so it answers nothing there until a click or another key
    const fallbackHeld = (ctx: KeyContext) => {
        const held = ctx.surface === "agent" ? globalStore.get(fallbackFocusAtom) : null;
        return held != null && held === focusId();
    };
    // the docks sit under the transcript, so they answer from the left side only, on either host
    const askKeys = (ctx: KeyContext) =>
        (nav(ctx) || zoomKeys(ctx)) && !ctx.editable && onLeftSide(model, ctx) && !fallbackHeld(ctx);
    // the ask dock draws only for an asking agent, and a host mounts one agent's view, so a dock in the host is its
    // agent's
    const renderedAsker = (host: AskHost): AgentVM | null => {
        if (host.agentId == null || globalThis.document?.querySelector(`${host.scope} [data-rendered-ask]`) == null) {
            return null;
        }
        const agent = globalStore.get(model.agentsAtom).find((a) => a.id === host.agentId);
        return agent?.state === "asking" ? agent : null;
    };
    const permissionButton = (host: AskHost, i: number) =>
        globalThis.document?.querySelector<HTMLButtonElement>(
            `${host.scope} [data-permission-band] [data-permission-choice="${i}"]`
        );
    // the answer keys are live only with a prompt or a question docked to take them, which is also when the footer
    // names them. The DOM reads come last, after the atoms the completeness test sweeps for
    const digitDocked = (ctx: KeyContext, i: number): boolean => {
        if (!askKeys(ctx)) {
            return false;
        }
        const host = askHost(ctx);
        return permissionButton(host, i) != null || renderedAsker(host) != null;
    };
    // Enter is the question's, not the transcript's, unless the cursor is on an entry and no control of the ask card
    // has focus
    const enterAnswers = (ctx: KeyContext): boolean =>
        askKeys(ctx) &&
        renderedAsker(askHost(ctx)) != null &&
        ((transcriptNav(ctx)?.passes() ?? true) || document.activeElement?.closest?.("[data-rendered-ask]") != null);
    const askAnswers = (id: string) => ({
        sel: globalStore.get(model.answerSelAtom)[id] ?? {},
        txt: globalStore.get(model.answerTextAtom)[id] ?? {},
    });
    const selectAskQuestion = (id: string, qi: number) =>
        globalStore.set(model.answerTabAtom, (prev) => ({ ...prev, [id]: qi }));
    // a digit picks as the cockpit's does: toggle, move on from a single-select question, never send
    const pickAskDigit = (host: AskHost, n: number): boolean | void => {
        const asker = renderedAsker(host);
        const target =
            asker != null ? answerDigitTarget(asker, globalStore.get(model.answerTabAtom)[asker.id] ?? 0, n) : null;
        if (target == null) {
            return false;
        }
        model.toggleAnswer(asker.id, target.qi, target.oi);
        const { sel, txt } = askAnswers(asker.id);
        const next = pickAdvance(asker.ask?.questions ?? [], sel, txt, target.qi);
        if (next != null) {
            selectAskQuestion(asker.id, next);
        }
    };
    // a subagent interior or a shell task's peek draws over the Agent surface's pane and center, and their view-layer
    // Escape is the one that applies, which the pane layer cannot be ordered under. No other surface draws them
    const noAgentOverlay = (ctx: KeyContext) =>
        ctx.surface !== "agent" ||
        (globalStore.get(focusSubagentAtom) == null && globalStore.get(shellTaskPeekAtom) == null);
    // the step the brainstorm's back control takes, which Esc takes too: the pane's tab on the pane side, as tabBackStep
    // names it, else the Terminal view's center
    const paneStep = (ctx: KeyContext): { agentId: string; step: "history" | "design" } | null => {
        const tab = agentTab(ctx);
        const s = brainstorm();
        const step =
            tab != null
                ? tabBrainstormStep(tab.agentId, tab.ws)
                : s != null && agentNavStrict(ctx) && !rendered() && shown() === "brainstorm"
                  ? paneBack(s, shownBrainstormFile(s))
                  : null;
        return step == null ? null : { agentId: tab?.agentId ?? focusId()!, step };
    };
    return [
        {
            id: "subagent:back",
            layer: "view",
            keys: "Escape",
            group: "Agent",
            label: "Back to parent agent",
            // fires regardless of editable to preserve the old always-on Escape; it sits a layer over agent:back, which
            // it wins. Still yields to an open modal — the dialog owns Escape, and this dispatcher runs on window
            // capture, so without the guard it would consume the key and the dialog would never close.
            // A tree row's rename box owns it for the same reason, and needs saying separately: every
            // other Escape here is gated on !editable, which would exclude a focused input on its own,
            // but this one cannot use that gate (the terminal textarea holds focus for most of this
            // surface's life). Unguarded, Escape would exit the subagent while the box stayed open —
            // and the box would then commit on blur the name the user was trying to discard.
            // A shown shell task peek floats over the subagent interior, so its shelltask:back closes first; it shares
            // this layer, which cannot order its own members, so this stands down for it.
            when: (ctx) =>
                ctx.surface === "agent" &&
                !ctx.modalOpen &&
                globalStore.get(renamingRowAtom) == null &&
                globalStore.get(focusSubagentAtom) != null &&
                globalStore.get(shellTaskPeekAtom) == null,
            run: () => globalStore.set(focusSubagentAtom, null),
        },
        {
            // guarded as subagent:back is, so Esc in an open row rename or modal is theirs. The zoom's transcript draws a
            // job's row too, whose peek this closes before cockpit:zoom-back
            id: "shelltask:back",
            layer: "view",
            keys: "Escape",
            group: "Agent",
            label: "Close the shell task output peek",
            when: (ctx) =>
                peekHost(ctx) &&
                !ctx.modalOpen &&
                globalStore.get(renamingRowAtom) == null &&
                globalStore.get(shellTaskPeekAtom) != null,
            run: () => globalStore.set(shellTaskPeekAtom, null),
        },
        {
            // Enter opened a job's peek from the transcript's cursor, which the peek hides, so Enter closes it too. A focused
            // button keeps its own Enter, as does the code peek's card
            id: "shelltask:close",
            layer: "overlay",
            keys: "Enter",
            group: "Agent",
            label: "Close the shell task output peek",
            paletteHidden: true,
            when: (ctx) => peekHolds(ctx) && !codePeekFocused(),
            run: () => {
                if (document.activeElement?.tagName === "BUTTON") {
                    return false;
                }
                globalStore.set(shellTaskPeekAtom, null);
            },
        },
        // the peek floats over the transcript, the tree and the pane: nothing under it moves while it is open
        ...(
            [
                ["j", "j"],
                ["k", "k"],
                ["down", "ArrowDown"],
                ["up", "ArrowUp"],
            ] as const
        ).map(
            ([name, keys]): Binding => ({
                id: `shelltask:hold-${name}`,
                layer: "overlay",
                keys,
                group: "Agent",
                label: "Nothing under an open output peek moves",
                paletteHidden: true,
                when: peekHolds,
                run: () => {},
            })
        ),
        {
            // Esc in the terminal interrupts the agent, so the peek takes the key only while focus is inside its
            // card (codePeekFocusedAtom). It is not gated on editable: the card's Monaco textarea is editable. Every
            // other Agent Escape sits in a lower layer. A dropdown over it keeps its own Escape, and shares its layer
            // with overlay:escape-menu, so it stands down for it here
            id: "codepeek:close",
            layer: "overlay",
            keys: "Escape",
            group: "Agent",
            label: "Close the code peek",
            when: (ctx) =>
                ctx.surface === "agent" &&
                codePeekFocused() &&
                !ctx.modalOpen &&
                noEscapeMenuOpen() &&
                !focusInFileTab(),
            run: () => closePeek(),
        },
        {
            // a File tab's card is the tab, which only x closes: Esc moves focus out of it to the host, so the
            // keyboard stays on the pane (focus inside the pane gave it the keyboard) and the next Esc is pane:return.
            // On both hosts that draw the tab, the Agent surface and the Cockpit zoom
            id: "codepeek:leave-tab",
            layer: "overlay",
            keys: "Escape",
            group: "Agent",
            label: "Leave a File tab's card, the keyboard staying on the pane",
            paletteHidden: true,
            when: (ctx) =>
                (ctx.surface === "agent" || zoomedOnCockpit(ctx) != null) &&
                codePeekFocused() &&
                !ctx.modalOpen &&
                noEscapeMenuOpen() &&
                focusInFileTab(),
            run: (ctx) =>
                document
                    .querySelector<HTMLElement>(ctx.surface === "agent" ? PANE_HOST_DOM.agent : PANE_HOST_DOM.zoom)
                    ?.focus({ preventScroll: true }),
        },
        {
            id: "codepeek:open",
            layer: "overlay",
            keys: "Enter",
            group: "Agent",
            label: "Open the peeked file in Code",
            when: (ctx) => ctx.surface === "agent" && codePeekFocused() && !ctx.modalOpen,
            run: () => {
                openPeekInCode(model).catch((e) => console.warn("code peek: open in Code failed", e));
            },
        },
        {
            id: "agent:back",
            layer: "surface",
            keys: "Escape",
            group: "Agent",
            label: "Back, else to Cockpit (or exit fullscreen)",
            // the Terminal view's brainstorm, canvas or judge center has no back from its top: Esc there stays on the
            // agent. In Rendered they are tabs, whose Esc is the pane side's
            when: (ctx) => agentNavStrict(ctx) && centerFree(),
            run: () => {
                if (globalStore.get(terminalFullscreenAtom)) {
                    globalStore.set(terminalFullscreenAtom, false);
                } else {
                    backOrHome(model);
                }
            },
        },
        {
            // the Run tab's Graph in Focus, on the pane side of any host (Hub's included): Esc returns to Lanes and stops
            // there, and the next Esc is pane:return's. Strict (paneSideHost), so a focused field keeps its own Esc
            id: "agent:graph-lanes",
            layer: "pane",
            keys: "Escape",
            group: "Agent",
            label: "Run tab Graph: from Focus back to Lanes",
            when: (ctx) =>
                noAgentOverlay(ctx) &&
                paneSideHost(model, ctx) != null &&
                tabBackStep(model, ctx) === "agent:graph-lanes",
            run: (ctx) => {
                const host = paneSideHost(model, ctx);
                const ws = host != null ? globalStore.get(workspaceAtom(host.paneKey)) : null;
                const key = ws != null ? graphEscapeKey(ws) : null;
                const tab = ws?.tabs.find((t) => tabKey(t) === key);
                if (key == null || tab?.kind !== "run") {
                    return TO_PAGE; // never past it to pane:return: this press was the graph's
                }
                updateWorkspaceTab(host!.paneKey, key, { graph: toLanes(tab.graph) });
            },
        },
        {
            // the brainstorm's back control, one level per press: the Terminal view's center (where agent:back stands
            // down), or the Brainstorm tab on the pane side of any host, ahead of pane:return. Strict, so a focused field
            // keeps its own Esc (the answer box, a row's edit or rename, the builder-check answer, the mark note), as
            // does an open modal
            id: "agent:brainstorm-back",
            layer: "pane",
            keys: "Escape",
            group: "Agent",
            label: "Back in the brainstorm: from the history or the design to the question",
            when: (ctx) => noAgentOverlay(ctx) && paneStep(ctx) != null,
            run: (ctx) => {
                const back = paneStep(ctx);
                if (back == null) {
                    return TO_PAGE; // never past it to agent:back: this press was the pane's
                }
                if (back.step === "history") {
                    openBrainstormHistory(back.agentId, false);
                } else {
                    openBrainstormDesign(back.agentId, false);
                }
            },
        },
        // the tree walks from the left side only; on the pane side j k ↑ ↓ are the shown tab's list's, or nobody's. In
        // the Terminal view's review j and k move its decisions (the pane-layer review keys win them) and ↑ ↓ stand down;
        // Ctrl+Tab still moves agents
        {
            id: "agent:prev-k",
            layer: "surface",
            keys: "k",
            group: "Agent",
            label: "Previous agent",
            when: (ctx) => agentNav(ctx) && onLeftSide(model, ctx),
            run: () => step(-1),
        },
        {
            id: "agent:next-j",
            layer: "surface",
            keys: "j",
            group: "Agent",
            label: "Next agent",
            when: (ctx) => agentNav(ctx) && onLeftSide(model, ctx),
            run: () => step(1),
        },
        {
            id: "agent:prev-up",
            layer: "surface",
            keys: "ArrowUp",
            group: "Agent",
            label: "Previous agent",
            // own domain, not a neighbour's: the review moves its cursor with j and k only, and nothing claims ↑ ↓ there
            when: (ctx) => agentNav(ctx) && onLeftSide(model, ctx) && !inReview(ctx),
            run: () => step(-1),
        },
        {
            id: "agent:next-down",
            layer: "surface",
            keys: "ArrowDown",
            group: "Agent",
            label: "Next agent",
            when: (ctx) => agentNav(ctx) && onLeftSide(model, ctx) && !inReview(ctx),
            run: () => step(1),
        },
        // in Rendered the transcript takes j/k and ↓/↑ from the tree a layer below, which keeps Ctrl+Tab; the
        // Cockpit zoom's transcript takes the same keys. A view with no stop drawn publishes no nav, so they step the tree
        {
            id: "transcript:next",
            layer: "view",
            keys: "j",
            group: "Transcript",
            label: "Next entry in the transcript",
            paletteHidden: true,
            when: transcriptKeys,
            run: walk(1),
        },
        {
            id: "transcript:prev",
            layer: "view",
            keys: "k",
            group: "Transcript",
            label: "Previous entry in the transcript",
            paletteHidden: true,
            when: transcriptKeys,
            run: walk(-1),
        },
        {
            id: "transcript:next-down",
            layer: "view",
            keys: "ArrowDown",
            group: "Transcript",
            label: "Next entry in the transcript",
            paletteHidden: true,
            when: transcriptKeys,
            run: walk(1),
        },
        {
            id: "transcript:prev-up",
            layer: "view",
            keys: "ArrowUp",
            group: "Transcript",
            label: "Previous entry in the transcript",
            paletteHidden: true,
            when: transcriptKeys,
            run: walk(-1),
        },
        {
            id: "transcript:open",
            layer: "view",
            keys: "Enter",
            group: "Transcript",
            label: "Act on the cursor entry: expand a tool call, open a subagent or a file link",
            paletteHidden: true,
            when: transcriptKeys,
            // a focused button's Enter is its own press. "pass" (the ask card, or no cursor drawn) goes on to
            // agent:ask-submit; an entry with no action ends the walk, so a cursor on a message never answers a question
            run: (ctx) => {
                const t = transcriptNav(ctx);
                if (t == null || document.activeElement?.tagName === "BUTTON") {
                    return false;
                }
                const result = t.open();
                if (result === "pass") {
                    return false;
                }
                return result === "none" ? TO_PAGE : undefined;
            },
        },
        {
            id: "transcript:newest",
            layer: "view",
            keys: "Shift:g",
            group: "Transcript",
            label: "Jump to the newest entry and follow again",
            paletteHidden: true,
            when: transcriptKeys,
            run: (ctx) => transcriptNav(ctx)?.newest(),
        },
        {
            id: "transcript:page-down",
            layer: "view",
            keys: "PageDown",
            group: "Transcript",
            label: "Scroll the transcript down a page",
            paletteHidden: true,
            when: pageKeys,
            run: pageBy("down"),
        },
        {
            id: "transcript:page-up",
            layer: "view",
            keys: "PageUp",
            group: "Transcript",
            label: "Scroll the transcript up a page",
            paletteHidden: true,
            when: pageKeys,
            run: pageBy("up"),
        },
        {
            id: "transcript:top",
            layer: "view",
            keys: "Home",
            group: "Transcript",
            label: "Scroll to the top of the loaded transcript",
            paletteHidden: true,
            when: pageKeys,
            run: pageBy("top"),
        },
        {
            // Shift+G's twin
            id: "transcript:bottom",
            layer: "view",
            keys: "End",
            group: "Transcript",
            label: "Jump to the newest entry and follow again",
            paletteHidden: true,
            when: pageKeys,
            run: pageBy("bottom"),
        },
        {
            id: "agent:brainstorm-review-next",
            layer: "pane",
            keys: "j",
            group: "Agent",
            label: "Next decision in the check's review",
            when: inReview,
            run: moveReview(1),
        },
        {
            id: "agent:brainstorm-review-prev",
            layer: "pane",
            keys: "k",
            group: "Agent",
            label: "Previous decision in the check's review",
            when: inReview,
            run: moveReview(-1),
        },
        {
            id: "agent:brainstorm-review-open",
            layer: "pane",
            keys: "Enter",
            group: "Agent",
            label: "Open or close the decision",
            when: inReview,
            // a focused button's Enter is its own press. Never past it to the zoom's cockpit:zoom-open
            run: (ctx) => {
                const b = reviewAt(ctx);
                const row = b != null ? reviewRow(b) : null;
                if (row == null || document.activeElement?.tagName === "BUTTON") {
                    return TO_PAGE;
                }
                toggleReviewRow(b!.agentId, row.id);
            },
        },
        {
            id: "agent:brainstorm-review-keep",
            layer: "pane",
            keys: "y",
            group: "Agent",
            label: "Keep the review's change (confirm a guess)",
            ...reviewPickKey((row) =>
                row.action === "keep-restore" ? "keep" : row.action === "confirm" ? "confirm" : null
            ),
        },
        {
            id: "agent:brainstorm-review-restore",
            layer: "pane",
            keys: "u",
            group: "Agent",
            label: "Put mine back in the review",
            ...reviewPickKey((row) => (row.action === "keep-restore" ? "restore" : null)),
        },
        {
            id: "agent:toggle-rail",
            layer: "surface",
            keys: "d",
            group: "Agent",
            label: "Toggle agent rail",
            // a terminal has no rail, and the Rendered view has the workspace pane in its place
            when: (ctx) =>
                nav(ctx) && !globalStore.get(model.terminalsAtom).some((t) => t.id === focusId()) && !rendered(),
            run: () => globalStore.set(railVisibleAtom, !globalStore.get(railVisibleAtom)),
        },
        {
            // Shift+N/P/W match the Diff surface's keys for the same actions; the Changes tab walks every file's hunks.
            // They travel with the tab to the Cockpit zoom, on the pane side
            id: "agent:changes-next",
            layer: "pane",
            keys: "Shift:n",
            group: "Agent",
            label: "Next change",
            when: onChanges,
            // no hunk to walk — decline the key
            run: stepChanges("next"),
        },
        {
            id: "agent:changes-prev",
            layer: "pane",
            keys: "Shift:p",
            group: "Agent",
            label: "Previous change",
            when: onChanges,
            run: stepChanges("previous"),
        },
        {
            id: "agent:changes-whitespace",
            layer: "pane",
            keys: "Shift:w",
            group: "Agent",
            label: "Ignore whitespace",
            when: onChanges,
            run: () => globalStore.set(ignoreWsAtom, !globalStore.get(ignoreWsAtom)),
        },
        {
            id: "agent:fullscreen",
            layer: "view",
            keys: "f",
            group: "Agent",
            label: "Toggle terminal fullscreen",
            when: nav,
            run: () => globalStore.set(terminalFullscreenAtom, !globalStore.get(terminalFullscreenAtom)),
        },
        {
            id: "agent:toggle-view",
            layer: "view",
            keys: "v",
            group: "Agent",
            label: "Toggle Terminal / Rendered",
            // the focused agent lives in model atoms, which a when() cannot read, so run() lets the key pass for an
            // agent the header shows no toggle for (another runtime, a plain terminal, an ended worker). Live under a
            // Terminal brainstorm, canvas or judge center too, wherever Ctrl+Shift+B flips
            when: (ctx) => agentNav(ctx) && globalStore.get(focusSubagentAtom) == null,
            run: () => {
                const id = renderableId();
                if (id == null) {
                    return false;
                }
                toggleViewMode(id);
            },
        },
        // the band owns the in-flight lock and the error, so a digit presses its button; a host mounts one agent's
        // rendered view, so the band in the host is that agent's. With no band, the digit answers the ask dock. Both
        // are docked under the transcript, so they answer from the left side only, on the Agent surface and in the
        // Cockpit zoom; on the pane side a shown Brainstorm tab's or kickoff's answer row claims the digit. Nothing
        // below claims a digit on either host, so a decline reaches the page
        ...Array.from(
            { length: 9 },
            (_, i): Binding => ({
                id: `agent:permission-choice-${i + 1}`,
                layer: "view",
                keys: String(i + 1),
                group: "Agent",
                label: `Answer the permission prompt with choice ${i + 1}`,
                paletteHidden: true,
                when: (ctx) => digitDocked(ctx, i),
                run: (ctx) => {
                    const host = askHost(ctx);
                    const button = permissionButton(host, i);
                    if (button == null) {
                        return pickAskDigit(host, i + 1);
                    }
                    if (button.disabled) {
                        return false;
                    }
                    button.click();
                },
            })
        ),
        {
            // in transcript:open's layer and registered after it, so it takes what that passes on. A layer lower it would
            // be shadowed, and the footer would never name it
            id: "agent:ask-submit",
            layer: "view",
            keys: "Enter",
            group: "Agent",
            label: "Send the answer to the agent's question",
            paletteHidden: true,
            // the Agent surface's dock, or the Cockpit zoom's: its Rendered model is the Agent surface's
            when: enterAnswers,
            // Enter on a button outside the dock is that button's own press. No lower layer claims Enter on either
            // host, so a decline reaches the page
            run: (ctx) => {
                const asker = renderedAsker(askHost(ctx));
                const active = document.activeElement;
                if (asker == null || (active?.tagName === "BUTTON" && active.closest("[data-rendered-ask]") == null)) {
                    return false;
                }
                const { sel, txt } = askAnswers(asker.id);
                const tab = globalStore.get(model.answerTabAtom)[asker.id] ?? 0;
                const action = enterAction(asker.ask?.questions ?? [], sel, txt, tab);
                if (action.kind === "submit") {
                    model.submitAnswer(asker.id);
                } else {
                    selectAskQuestion(asker.id, action.qi);
                }
            },
        },
        {
            // Backspace means back, as in Search: the previous part, so a wrong digit can be put right by key. The
            // first part keeps the key, so a held Backspace stops there
            id: "agent:ask-back",
            layer: "surface",
            keys: "Backspace",
            group: "Agent",
            label: "Back to the previous part of the agent's question",
            paletteHidden: true,
            when: (ctx) => askKeys(ctx) && (renderedAsker(askHost(ctx))?.ask?.questions?.length ?? 0) > 1,
            run: (ctx) => {
                const asker = renderedAsker(askHost(ctx));
                const questions = asker?.ask?.questions ?? [];
                if (asker == null || questions.length < 2) {
                    return false;
                }
                const prev = backQuestion(questions, globalStore.get(model.answerTabAtom)[asker.id] ?? 0);
                if (prev != null) {
                    selectAskQuestion(asker.id, prev);
                }
            },
        },
        {
            id: "agent:review",
            layer: "surface",
            keys: "r",
            group: "Agent",
            label: "Review",
            // the focused agent lives in model atoms, which a when() cannot read (whenstate.ts watches
            // module atoms only), so run() checks it and lets the key pass when there is nothing to review.
            // Hidden from the palette for the same reason: its row would be dead on most agents.
            paletteHidden: true,
            when: agentNav,
            run: () => {
                const id = reviewableId();
                if (id == null) {
                    return false;
                }
                globalStore.set(docReviewAtom, id);
            },
        },
        {
            // The leader letter `f` is taken by the Diff surface (GO_TARGETS), so fullscreen needs a
            // chord to stay reachable from inside the TUI. F11 is the universal convention, carries no
            // editor muscle memory, and is not a key a TUI's text input consumes. Deliberately NOT
            // gated on !editable — same shape as close-agent's Ctrl+C, which stays live in the terminal.
            id: "agent:fullscreen-chord",
            layer: "view",
            keys: "F11",
            group: "Agent",
            // named apart from agent:fullscreen's "Toggle terminal fullscreen" so the cheat sheet does
            // not show two rows with one label; the parenthetical is what distinguishes this door
            label: "Toggle terminal fullscreen (works inside the terminal)",
            paletteHidden: true, // duplicates agent:fullscreen, which already has a palette row
            when: (ctx) => ctx.surface === "agent" && !ctx.modalOpen && centerFree(),
            run: () => globalStore.set(terminalFullscreenAtom, !globalStore.get(terminalFullscreenAtom)),
        },
        {
            // the message box's Esc interrupts a live turn, so leaving it mid-turn needs a key of its own; the Cockpit
            // zoom draws the same box. Registered here, since the Agent surface stays mounted
            id: "agent:return-nav",
            layer: "view",
            keys: "Shift:Escape",
            group: "Agent",
            label: "Leave the message box or the terminal, without interrupting",
            when: (ctx) => ctx.editable && (ctx.surface === "agent" || zoomedOnCockpit(ctx) != null),
            run: (ctx) => {
                (document.activeElement as HTMLElement | null)?.blur?.();
                // the host surface (tabIndex=0) takes the keyboard, so its keys resume
                const host = ctx.surface === "agent" ? "[data-cockpit-surface-wrap]" : "[data-cockpit-surface]";
                document.querySelector<HTMLElement>(host)?.focus();
            },
        },
        {
            // the Rendered view's box, or the Terminal view's xterm: Shift+Esc leaves either, and i enters it again.
            // A subagent interior or a canvas or brainstorm center in Terminal has no input of the agent's to enter
            id: "agent:insert",
            layer: "view",
            keys: "i",
            group: "Agent",
            label: "Type: enter the message box (Rendered) or the terminal",
            paletteHidden: true, // a posture key, pressed while looking at the view
            // the footer's chip reads when(), so it checks the input run() enters and shows only where i acts; the DOM
            // read comes last, after the atoms the completeness test sweeps for
            when: (ctx) =>
                agentNavStrict(ctx) &&
                centerFree() &&
                globalStore.get(focusSubagentAtom) == null &&
                shownInput(insertTarget()) != null,
            run: () => enterInput(insertTarget()),
        },
        // b, c, Shift+J and m change meaning with the brainstorm's, the canvas's or the judge's state, so each is two
        // bindings with exclusive when()s and every footer chip keeps a static label. An open fires while its own kind is
        // not the one shown, so with several tabs in the Rendered pane b, c and Shift+J switch between them
        {
            id: "agent:canvas-open",
            layer: "view",
            keys: "c",
            group: "Agent",
            label: "Show the agent's canvas",
            when: (ctx) => agentNav(ctx) && canvas() != null && shown() !== "canvas",
            run: () => showPane(model, focusId()!, "canvas", true, Date.now()),
        },
        {
            id: "agent:canvas-close",
            layer: "view",
            keys: "c",
            group: "Agent",
            label: "Close the canvas",
            when: inCanvas,
            run: () => showPane(model, focusId()!, "canvas", false, Date.now()),
        },
        {
            id: "agent:brainstorm-open",
            layer: "view",
            keys: "b",
            group: "Agent",
            label: "Show the agent's brainstorm",
            when: (ctx) => agentNav(ctx) && brainstorm() != null && shown() !== "brainstorm",
            run: () => showPane(model, focusId()!, "brainstorm", true, Date.now()),
        },
        {
            id: "agent:brainstorm-close",
            layer: "view",
            keys: "b",
            group: "Agent",
            label: "Close the brainstorm",
            when: inBrainstorm,
            run: () => showPane(model, focusId()!, "brainstorm", false, Date.now()),
        },
        {
            id: "agent:judge-open",
            layer: "view",
            keys: "Shift:j",
            group: "Agent",
            label: "Show the agent's judge",
            when: (ctx) => agentNav(ctx) && judged() && shown() !== "judge",
            run: () => showPane(model, focusId()!, "judge", true, Date.now()),
        },
        {
            id: "agent:judge-close",
            layer: "view",
            keys: "Shift:j",
            group: "Agent",
            label: "Close the judge",
            when: (ctx) => agentNav(ctx) && shown() === "judge",
            run: () => showPane(model, focusId()!, "judge", false, Date.now()),
        },
        {
            // v's door from inside the xterm and the message box: a terminal sends it as plain ^B, so no TUI can bind
            // it apart from Ctrl+B. Not gated on editable, like F11. It only flips, so each view's panes stay as left
            id: "agent:view-chord",
            layer: "view",
            keys: "Ctrl:Shift:b",
            group: "Agent",
            label: "Toggle Terminal / Rendered (works inside the terminal and the message box)",
            when: (ctx) => ctx.surface === "agent" && !ctx.modalOpen && renderableId() != null,
            run: () => {
                const id = renderableId();
                if (id == null) {
                    return false;
                }
                toggleViewMode(id);
            },
        },
        {
            id: "agent:brainstorm-window",
            layer: "pane",
            keys: "o",
            group: "Agent",
            label: "Open the question's or the review part's mockups in the canvas window",
            when: (ctx) => windowTarget(brainstormAt(ctx)) != null,
            run: (ctx) => {
                const b = brainstormAt(ctx);
                const t = windowTarget(b);
                if (t == null) {
                    return false;
                }
                openBrainstormBoard(b!.agentId, t.canvas, t.board);
            },
        },
        // a digit focuses its answer row, so Enter, the row's own key, sends it. An answer's digit with no row drawn does
        // nothing, never past it to a digit a layer below
        ...OPTION_KEYS.map(
            (key, i): Binding => ({
                id: `agent:brainstorm-option-${key}`,
                layer: "pane",
                keys: key,
                group: "Agent",
                label: `Pick answer ${optionNumber(i)} of the brainstorm's question`,
                paletteHidden: true,
                when: (ctx) => pickable(brainstormAt(ctx)) > i,
                run: (ctx) => {
                    const b = brainstormAt(ctx);
                    const row =
                        b == null
                            ? null
                            : document.querySelector<HTMLElement>(
                                  `${b.scope} [data-brainstorm-pane] [data-brainstorm-option="${i}"]`
                              );
                    if (row == null) {
                        return TO_PAGE;
                    }
                    row.focus();
                },
            })
        ),
        // the kickoff in the Initiative tab picks the same way
        ...OPTION_KEYS.map(
            (key, i): Binding => ({
                id: `agent:kickoff-option-${key}`,
                layer: "pane",
                keys: key,
                group: "Agent",
                label: `Pick answer ${optionNumber(i)} of the kickoff's question`,
                paletteHidden: true,
                when: (ctx) => kickoffOptions(ctx) > i,
                run: (ctx) => {
                    const scope = agentTab(ctx)?.scope;
                    const row =
                        scope == null
                            ? null
                            : document.querySelector<HTMLElement>(
                                  `${scope} [data-kickoff-tab] [data-kickoff-option="${i}"]`
                              );
                    if (row == null) {
                        return TO_PAGE;
                    }
                    row.focus();
                },
            })
        ),
        {
            id: "agent:canvas-prev",
            layer: "pane",
            keys: "[",
            group: "Agent",
            label: "Previous board",
            when: boardReady,
            run: () => stepCanvasBoard(focusId(), -1),
        },
        {
            id: "agent:canvas-next",
            layer: "pane",
            keys: "]",
            group: "Agent",
            label: "Next board",
            when: boardReady,
            run: () => stepCanvasBoard(focusId(), 1),
        },
        {
            id: "agent:mark-start",
            layer: "pane",
            keys: "m",
            group: "Agent",
            label: "Mark parts of the board",
            when: boardReady,
            run: () => setMarking(focusId(), true),
        },
        {
            id: "agent:mark-stop",
            layer: "pane",
            keys: "m",
            group: "Agent",
            label: "Stop marking",
            when: (ctx) => inCanvasCenter(ctx) && canvas()!.marking,
            run: () => setMarking(focusId(), false),
        },
        // the list walks as any list does, so [ and ] stay the pane's tab keys; it travels with the tab to the zoom
        ...(
            [
                ["agent:canvas-list-prev", "k", -1],
                ["agent:canvas-list-next", "j", 1],
                ["agent:canvas-list-up", "ArrowUp", -1],
                ["agent:canvas-list-down", "ArrowDown", 1],
            ] as const
        ).map(
            ([id, keys, delta]): Binding => ({
                id,
                layer: "pane",
                keys,
                group: "Agent",
                label: delta < 0 ? "Previous board" : "Next board",
                paletteHidden: keys.startsWith("Arrow"), // duplicates j and k
                when: (ctx) => listAt(ctx) != null,
                run: (ctx) => {
                    const at = listAt(ctx);
                    return at != null && listSteps(at.s) ? selectListBoard(at.agentId, delta) : TO_PAGE;
                },
            })
        ),
        {
            id: "agent:canvas-list-mark",
            layer: "pane",
            keys: "m",
            group: "Agent",
            label: "Mark part of the board in the canvas window",
            when: listReady,
            run: (ctx) => {
                const at = listAt(ctx);
                if (at == null) {
                    return false;
                }
                openCanvasWindow(at.agentId, { board: shownBoard(at.s).name, mark: true });
            },
        },
        {
            // the row's own open, as a click does
            id: "agent:canvas-list-open",
            layer: "pane",
            keys: "Enter",
            group: "Agent",
            label: "Open the selected board in the canvas window",
            when: listReady,
            run: (ctx) => {
                const at = listAt(ctx);
                if (at == null) {
                    return false;
                }
                openCanvasWindow(at.agentId, { board: shownBoard(at.s).name });
            },
        },
    ];
}

// Sessions-surface keys, registered by the surface while it is mounted. j/k and Enter are the shared list-nav.
export function buildSessionsBindings(): Binding[] {
    return [
        {
            id: "sessions:search",
            layer: "surface",
            keys: "/",
            group: "Sessions",
            label: "Search sessions",
            when: (ctx) => ctx.surface === "sessions" && !ctx.editable && !ctx.modalOpen,
            run: () => {
                const el = document.querySelector<HTMLInputElement>("[data-sessions-search]");
                if (el == null) {
                    return false;
                }
                el.focus();
            },
        },
    ];
}

// Settings-surface keys, registered by the surface while it is mounted
export function buildSettingsBindings(): Binding[] {
    return [
        {
            id: "settings:search",
            layer: "surface",
            keys: "/",
            group: "Settings",
            label: "Search settings",
            when: (ctx) => ctx.surface === "settings" && !ctx.editable && !ctx.modalOpen,
            run: () => {
                const el = document.querySelector<HTMLInputElement>("[data-settings-search]");
                if (el == null) {
                    return false;
                }
                el.focus();
            },
        },
    ];
}

// false declines the key: no list showing, or already at that end (the list does not wrap)
function stepFile(dir: 1 | -1): false | undefined {
    const active = globalStore.get(activeReviewAtom);
    if (active == null) {
        return false;
    }
    const next = stepInList(listOrder(active.files, globalStore.get(treeModeAtom)), active.open, dir);
    if (next == null) {
        return false;
    }
    active.select(next);
}

// Diff-surface keys. `c` is the entry gesture the mockup names; Escape is the single exit; Tab jumps
// between the two compare sides. Entering compare needs a cwd and a branch, which only the surface
// knows, so `c` clicks the control the surface already draws (the same clickThrough shape
// buildJarvisBindings uses) rather than duplicating scope resolution here.

export function buildFilesBindings(): Binding[] {
    const on = (ctx: KeyContext) => ctx.surface === "files" && !ctx.editable && !ctx.modalOpen;
    const inCompare = (ctx: KeyContext) => on(ctx) && globalStore.get(compareOnAtom);
    // History keys are off while compare is on: compare has no filter row and draws no graph.
    const inHistory = (ctx: KeyContext) => on(ctx) && !globalStore.get(compareOnAtom);
    const filtering = (ctx: KeyContext) => inHistory(ctx) && anyFilterActive(globalStore.get(historyFiltersAtom));
    return [
        {
            id: "files:filter",
            layer: "surface",
            keys: "/",
            group: "Diff",
            label: "Filter history",
            when: inHistory,
            run: () => {
                const el = document.querySelector<HTMLInputElement>("[data-history-filter]");
                if (el == null) {
                    return false; // no filter row on screen (a failure panel, say) — let the key pass
                }
                el.focus();
            },
        },
        {
            // Shift:g, not bare "g": g is the leader key for the surface chords, and a bare letter
            // that shadows a leader can never fire. The footer shows it as "⇧G".
            id: "files:toggle-graph",
            layer: "surface",
            keys: "Shift:g",
            group: "Diff",
            label: "Toggle graph",
            when: inHistory,
            run: () => globalStore.set(graphOnAtom, !globalStore.get(graphOnAtom)),
        },
        {
            // Shift:d, not bare "d" — bare letters on this surface sit next to the g leader and "/"
            // and would shadow future chords.
            id: "files:toggle-split",
            layer: "surface",
            keys: "Shift:d",
            group: "Diff",
            label: "Split / unified",
            when: on,
            run: () => {
                if (!globalStore.get(splitAvailableAtom)) {
                    return false; // too narrow to draw split (or no pane yet): the pane stays unified
                }
                globalStore.set(splitViewAtom, !globalStore.get(splitViewAtom));
            },
        },
        {
            id: "files:toggle-whitespace",
            layer: "surface",
            keys: "Shift:w",
            group: "Diff",
            label: "Ignore whitespace",
            when: on,
            run: () => globalStore.set(ignoreWsAtom, !globalStore.get(ignoreWsAtom)),
        },
        {
            id: "files:swap-refs",
            layer: "surface",
            keys: "Shift:s",
            group: "Diff",
            label: "Swap compare refs",
            when: inCompare,
            run: () => {
                // the comparison's own repository: the change list's cwd is null while a ref change reloads it
                const cwd = compareCwd() ?? globalStore.get(filesStateAtom)?.cwd;
                if (!cwd) {
                    return false;
                }
                void swapCompareRefs(cwd);
            },
        },
        {
            // Shift+N/Shift+P, not vim's ]c/[c, which would make "[" and "]" leaders on this surface. Monaco is asked where
            // the next hunk is rather than told — it computed the diff that is on screen.
            id: "files:next-change",
            layer: "surface",
            keys: "Shift:n",
            group: "Diff",
            label: "Next change",
            when: on,
            // no editor mounted (nothing selected, a binary file, still loading) — decline the key
            run: () => gotoChange("next"),
        },
        {
            id: "files:prev-change",
            layer: "surface",
            keys: "Shift:p",
            group: "Diff",
            label: "Previous change",
            when: on,
            run: () => gotoChange("previous"),
        },
        {
            id: "files:toggle-reviewed",
            layer: "surface",
            keys: "v",
            group: "Diff",
            label: "Mark file reviewed",
            when: on,
            // no open file in a listed subject — let the key pass
            run: () => (toggleOpenFile() ? undefined : false),
        },
        {
            // n / p open without marking: v is the key that marks and moves on
            id: "files:next-file",
            layer: "surface",
            keys: "n",
            group: "Diff",
            label: "Next file",
            when: on,
            run: () => stepFile(1),
        },
        {
            id: "files:prev-file",
            layer: "surface",
            keys: "p",
            group: "Diff",
            label: "Previous file",
            when: on,
            run: () => stepFile(-1),
        },
        {
            // with focus in the diff editor, `m` is the editor's own action (diffcommentlayer.ts)
            id: "files:comment",
            layer: "surface",
            keys: "m",
            group: "Diff",
            label: "Comment on lines",
            when: on,
            // no editor mounted or no source to comment for — let the key pass
            run: () => commentOnSelection(),
        },
        {
            id: "files:send-comments",
            layer: "surface",
            keys: "Shift:Enter",
            group: "Diff",
            label: "Send comments",
            when: on,
            // no send bar, no comments, or a recipient that has to wait — let the key pass
            run: () => sendPendingComments(),
        },
        {
            id: "files:toggle-history",
            layer: "surface",
            keys: "Shift:h",
            group: "Diff",
            label: "Collapse / expand history",
            when: on,
            run: () => {
                // flips what is drawn: from "follow the width" at a narrow width the rail is showing, so
                // the toggle opens the history over the panes rather than writing an invisible "collapsed"
                const shown = resolveCollapsed(
                    globalStore.get(historyCollapsedAtom),
                    globalStore.get(filesSurfaceWidthAtom)
                );
                globalStore.set(historyCollapsedAtom, !shown);
            },
        },
        {
            // Escape's order on this surface: leave compare, else clear filters, else go home. This one and
            // files:exit-compare share a layer, so they stay exclusive (filters only show in history); going home
            // is a layer below both
            id: "files:clear-filters",
            layer: "surface",
            keys: "Escape",
            group: "Diff",
            label: "Clear filters",
            when: filtering,
            run: () => clearHistoryFilters(),
        },
        {
            // The mockup's footer says "g h" for top-of-history, but g h is already the chord for
            // Cockpit (home) in GO_TARGETS. g g is free and is the vim idiom for "top".
            id: "files:top",
            layer: "surface",
            keys: "g g",
            group: "Diff",
            label: "Top of history",
            when: inHistory,
            run: () => {
                globalStore.set(historyScrollAtom, 0);
                const el = document.querySelector<HTMLElement>("[data-history-scroll]");
                if (el != null) {
                    el.scrollTop = 0;
                }
            },
        },
        {
            id: "files:compare",
            layer: "surface",
            keys: "c",
            group: "Diff",
            label: "Compare refs",
            when: inHistory,
            run: () => {
                const el = document.querySelector<HTMLElement>('[data-range-chip="compare"]');
                if (el == null) {
                    return false; // no repository scoped -> nothing to compare; let the key pass
                }
                el.click();
            },
        },
        {
            // same key, second meaning: inside compare, c reopens the ref pair rather than re-entering
            id: "files:change-refs",
            layer: "surface",
            keys: "c",
            group: "Diff",
            label: "Change compare refs",
            when: inCompare,
            run: () => {
                const el = document.querySelector<HTMLElement>("[data-ref-pair]");
                if (el == null) {
                    return false;
                }
                el.click();
            },
        },
        {
            id: "files:refresh",
            layer: "surface",
            keys: "r",
            group: "Diff",
            // Both columns, which is why this is no longer "Refresh changes": the change list polls
            // itself, so the reason to press r is usually the half that does not — the commit column.
            label: "Refresh",
            when: on,
            run: () => {
                const cwd = globalStore.get(filesStateAtom)?.cwd ?? null;
                void reloadChanges(cwd);
                const compare = compareCwd() ?? cwd;
                if (!globalStore.get(compareOnAtom)) {
                    refreshHistory();
                } else if (compare) {
                    void refreshCompare(compare);
                }
            },
        },
        {
            id: "files:exit-compare",
            layer: "surface",
            keys: "Escape",
            group: "Diff",
            label: "Back to history",
            when: inCompare,
            run: () => leaveCompare(),
        },
        {
            id: "files:switch-side",
            layer: "surface",
            keys: "Tab",
            group: "Diff",
            label: "Switch compare side",
            when: inCompare,
            run: () => {
                const c = globalStore.get(listNavAtom);
                if (c == null || c.surface !== "files") {
                    return false;
                }
                // the surface publishes its compare rows on the controller; the cast is the seam that
                // keeps listnav.ts free of this surface's row types
                const target = sideJumpTarget((c.rows ?? []) as CompareRow[], globalStore.get(compareSelectionAtom));
                if (target == null) {
                    return false; // the other side has no commits — let Tab do its normal thing
                }
                c.setCursor(target);
            },
        },
    ];
}

export function buildCodeBindings(model: AgentsViewModel): Binding[] {
    const on = (ctx: KeyContext) => ctx.surface === "code" && !ctx.editable && !ctx.modalOpen;
    // a plain directory has no history to diff or blame against, as its disabled buttons say
    const inRepo = (ctx: KeyContext) => on(ctx) && !globalStore.get(codePlainAtom);
    // Live whenever the tree pane holds focus. Focus is read from an atom, not the DOM:
    // store.test.ts evaluates every `when` in vitest's node environment, where document is
    // undefined. !editable matters because the inline name input lives INSIDE the tree — its
    // focusin bubbles, so the atom stays true while you type a filename, and without this gate
    // Enter reaches code:tree-activate first and opens the cursor's file instead of committing
    // the name (n, F2 and Delete are stolen the same way).
    const inTree = (ctx: KeyContext) =>
        ctx.surface === "code" && !ctx.editable && !ctx.modalOpen && globalStore.get(codeTreeFocusedAtom);
    const treeKey = (key: TreeKey) => (): void | boolean => {
        const action = treeKeyAction(globalStore.get(codeRowsAtom), globalStore.get(codeCursorAtom), key);
        switch (action.kind) {
            case "move":
                globalStore.set(codeCursorAtom, action.path);
                return;
            case "toggle":
                toggleDir(action.path);
                return;
            case "open":
                void openPath(action.path);
                return;
            case "none":
                return false; // nothing to do here — let the key pass
        }
    };
    return [
        // Files have no chord of their own: the global "palette" binding owns Ctrl+P and opens the
        // search on its Files scope whenever this surface is active.
        {
            id: "code:back",
            layer: "surface",
            keys: "Alt:ArrowLeft",
            group: "Code",
            label: "Back",
            // from the editor too: Alt+arrows are not editing keys, and the editor is where you jump from
            when: (ctx) => ctx.surface === "code" && !ctx.modalOpen,
            run: () => {
                void goBack();
            },
        },
        {
            id: "code:forward",
            layer: "surface",
            keys: "Alt:ArrowRight",
            group: "Code",
            label: "Forward",
            when: (ctx) => ctx.surface === "code" && !ctx.modalOpen,
            run: () => {
                void goForward();
            },
        },
        {
            id: "code:refresh",
            layer: "surface",
            keys: "r",
            group: "Code",
            label: "Refresh the file index",
            when: on,
            run: () => {
                void refreshIndex();
            },
        },
        {
            id: "code:diff",
            layer: "surface",
            keys: "d",
            group: "Code",
            label: "Cycle the diff: HEAD, branch base, off (git repo)",
            when: inRepo,
            run: () => {
                void cycleDiff();
            },
        },
        {
            id: "code:blame",
            layer: "surface",
            keys: "b",
            group: "Code",
            label: "Toggle the blame column (switches to Source)",
            when: inRepo,
            run: () => toggleBlame(),
        },
        {
            id: "code:comment",
            layer: "surface",
            keys: "Alt:m",
            group: "Code",
            label: "Comment on the selection (switches to Source)",
            // from the editor too: a comment is on what the editor has selected
            when: (ctx) => ctx.surface === "code" && !ctx.modalOpen,
            run: () => startComment(),
        },
        {
            id: "code:send-review",
            layer: "surface",
            keys: "Alt:Shift:m",
            group: "Code",
            label: "Send the review",
            once: true,
            when: (ctx) => ctx.surface === "code" && !ctx.modalOpen,
            run: () => {
                const project = globalStore.get(codeProjectAtom);
                if (project == null || projectComments(globalStore.get(codeReviewsAtom), project.path).length === 0) {
                    return false; // no review to send, and so no toolbar to open it in
                }
                globalStore.set(codeReviewOpenListAtom, (list) => (list === "send" ? null : "send"));
            },
        },
        {
            id: "code:save",
            layer: "surface",
            keys: "Ctrl:s",
            group: "Code",
            label: "Save the open file",
            // overwrites the file on disk with the buffer; nothing asks first
            destructive: true,
            // deliberately NOT gated on !ctx.editable: you are typing in Monaco when you press this, so
            // the editable exclusion the bare-letter bindings use would make it unreachable. Same shape
            // as close-agent's Ctrl:c, which stays live while the terminal has focus.
            when: (ctx) => ctx.surface === "code",
            run: () => {
                void saveCurrent();
            },
        },
        {
            id: "code:tree-next",
            layer: "surface",
            keys: "j",
            group: "Code",
            label: "Next file or folder",
            when: inTree,
            run: treeKey("next"),
        },
        {
            id: "code:tree-prev",
            layer: "surface",
            keys: "k",
            group: "Code",
            label: "Previous file or folder",
            when: inTree,
            run: treeKey("prev"),
        },
        {
            id: "code:tree-next-arrow",
            layer: "surface",
            keys: "ArrowDown",
            group: "Code",
            label: "Next file or folder",
            when: inTree,
            run: treeKey("next"),
        },
        {
            id: "code:tree-prev-arrow",
            layer: "surface",
            keys: "ArrowUp",
            group: "Code",
            label: "Previous file or folder",
            when: inTree,
            run: treeKey("prev"),
        },
        {
            id: "code:tree-collapse",
            layer: "surface",
            keys: "ArrowLeft",
            group: "Code",
            label: "Collapse folder",
            when: inTree,
            run: treeKey("collapse"),
        },
        {
            id: "code:tree-expand",
            layer: "surface",
            keys: "ArrowRight",
            group: "Code",
            label: "Expand folder",
            when: inTree,
            run: treeKey("expand"),
        },
        {
            id: "code:tree-activate",
            layer: "surface",
            keys: "Enter",
            group: "Code",
            label: "Open file / toggle folder",
            when: inTree,
            run: treeKey("activate"),
        },
        {
            id: "code:new-file",
            layer: "surface",
            keys: "n",
            group: "Code",
            label: "New file in the cursor's directory",
            when: inTree,
            run: () => startCreate(false),
        },
        {
            id: "code:new-folder",
            layer: "surface",
            keys: "Shift:n",
            group: "Code",
            label: "New folder in the cursor's directory",
            when: inTree,
            run: () => startCreate(true),
        },
        {
            id: "code:rename",
            layer: "surface",
            keys: "F2",
            group: "Code",
            label: "Rename the cursor row",
            when: inTree,
            run: () => {
                const cursor = globalStore.get(codeCursorAtom);
                if (cursor == null) {
                    return false; // nothing named, so let the key pass
                }
                startRename(cursor);
            },
        },
        {
            id: "code:delete",
            layer: "surface",
            keys: "Delete",
            group: "Code",
            label: "Delete the cursor row",
            when: inTree,
            run: () => {
                const cursor = globalStore.get(codeCursorAtom);
                const row = globalStore.get(codeRowsAtom).find((r) => r.path === cursor);
                if (row == null) {
                    return false;
                }
                confirmDelete(row.path, row.kind === "dir");
            },
        },
        {
            id: "code:search",
            layer: "surface",
            keys: "Ctrl:Shift:f",
            group: "Code",
            label: "Search file contents",
            // like Ctrl+P and save's Ctrl+S, deliberately NOT gated on !editable:
            // the caret is in Monaco when you want this, so a bare letter would be unreachable
            when: (ctx) => ctx.surface === "code" && !ctx.modalOpen,
            run: () => {
                globalStore.set(codeSearchModeAtom, "search");
                focusCodeSidebarOpener();
                // the pane focuses its input only on mount: nothing remounts it when Search is already
                // showing, and a collapsed sidebar mounts it hidden, where focus() does nothing
                window.requestAnimationFrame(focusCodeSearchInput);
            },
        },
        // F12, Shift+F12 and Ctrl+Shift+O are Monaco's own chords for the same three things; this
        // dispatcher runs on window capture, so these win while the caret is in the editor, which is
        // where they are pressed — hence the surface gate rather than !editable.
        {
            id: "code:definition",
            layer: "surface",
            keys: "F12",
            group: "Code",
            label: "Go to the definition of the word at the caret",
            when: (ctx) => ctx.surface === "code" && !ctx.modalOpen,
            run: () => {
                const at = caretWord();
                if (at == null) {
                    return false; // no editor, or no word under the caret — let the key pass
                }
                void goToDefinition(model, at.word, at.lang).then((listed) => {
                    if (listed) {
                        focusCodeSidebarOpener(); // a collapsed sidebar would hide the candidates
                    }
                });
            },
        },
        {
            id: "code:references",
            layer: "surface",
            keys: "Shift:F12",
            group: "Code",
            label: "Find references to the word at the caret",
            when: (ctx) => ctx.surface === "code" && !ctx.modalOpen,
            run: () => {
                const at = caretWord();
                if (at == null) {
                    return false;
                }
                focusCodeSidebarOpener();
                void findReferences(at.word);
            },
        },
        {
            id: "code:symbols",
            layer: "surface",
            keys: "Ctrl:Shift:o",
            group: "Code",
            label: "Go to a symbol in the open file",
            when: (ctx) => ctx.surface === "code" && !ctx.modalOpen,
            run: () => {
                globalStore.set(model.paletteSeedAtom, "@");
                globalStore.set(model.paletteOpenAtom, true);
            },
        },
        {
            id: "code:focus-tree",
            layer: "surface",
            keys: "Alt:t",
            group: "Code",
            label: "Focus the file tree",
            // reaching the tree from a writable editor needs a modified key; a bare letter is
            // swallowed by Monaco, which is why the finder moved to Ctrl+P
            when: (ctx) => ctx.surface === "code" && !ctx.modalOpen,
            run: () => {
                globalStore.set(codeSearchModeAtom, "files");
                // a DOM read in `run` is the established convention here (see files:compare)
                if (focusCodeSidebarOpener()) {
                    window.requestAnimationFrame(focusCodeTree);
                    return;
                }
                focusCodeTree();
            },
        },
        {
            id: "code:focus-editor",
            layer: "surface",
            keys: "Alt:e",
            group: "Code",
            label: "Focus the editor",
            when: (ctx) => ctx.surface === "code" && !ctx.modalOpen,
            run: () => {
                // Both edit-context hosts: the EditContext div Monaco uses by default since 0.52, and
                // the legacy textarea. `.monaco-editor textarea` alone matches the readonly aria-hidden
                // IME textarea first, so focus landed somewhere that swallows every keystroke.
                const host = document.querySelector<HTMLElement>(
                    ".monaco-editor .native-edit-context, .monaco-editor textarea.inputarea"
                );
                if (host == null) {
                    return false; // no editor open — let the key pass
                }
                host.focus();
            },
        },
    ];
}

// The Setup surface's Memory tab keys, registered by the tab while it is mounted, so the surface check is
// enough to keep them off every other tab. a, x and u do what their button does, and nothing while it is disabled.
export function buildMemoryBindings(): Binding[] {
    const on = (ctx: KeyContext) => ctx.surface === "setup" && !ctx.editable && !ctx.modalOpen;
    const bind = (
        id: string,
        keys: string,
        label: string,
        run: () => void | boolean,
        can: () => boolean = () => true
    ): Binding => ({
        id: `memory:${id}`,
        layer: "surface",
        keys,
        group: "Setup · Memory",
        label,
        when: (ctx) => on(ctx) && can(),
        run,
    });
    return [
        bind("next", "j", "Next row or line", () => stepMemorySelection(1)),
        bind("prev", "k", "Previous row or line", () => stepMemorySelection(-1)),
        bind("next-arrow", "ArrowDown", "Next row or line", () => stepMemorySelection(1)),
        bind("prev-arrow", "ArrowUp", "Previous row or line", () => stepMemorySelection(-1)),
        bind(
            "apply",
            "a",
            "Press the selected row's main button",
            () => pressMemoryRow("primary"),
            () => memoryButtonRow("primary") != null
        ),
        bind(
            "keep",
            "x",
            "Press the selected row's keep button",
            () => pressMemoryRow("keep"),
            () => memoryButtonRow("keep") != null
        ),
        bind(
            "undo",
            "u",
            "Undo the selected line",
            () => {
                const key = shownMemoryKey();
                return key != null && undoMemoryLine(key);
            },
            () => {
                const key = shownMemoryKey();
                return key != null && memoryUndoLine(key) != null;
            }
        ),
    ];
}

// The Final check viewer's keys, registered by the viewer itself while it is mounted. Gated on the viewer's own
// atom rather than on !modalOpen: that atom is what makes modalOpen true, which is how these win over the Jarvis
// list's arrows registered before them, and over Escape on the run sheet underneath.
export function buildFinalShotsBindings(handlers: {
    scenario(d: 1 | -1): void;
    shot(d: 1 | -1): void;
    zoom(): void;
    steps(): void;
    close(): void;
}): Binding[] {
    const open = () => globalStore.get(finalShotsViewerOpenAtom);
    const bind = (id: string, keys: string, label: string, run: () => void): Binding => ({
        id: `final-shots:${id}`,
        layer: "overlay",
        keys,
        group: "Final check viewer",
        label,
        when: open,
        paletteHidden: true,
        run,
    });
    return [
        bind("prev-scenario", "ArrowUp", "Previous scenario", () => handlers.scenario(-1)),
        bind("next-scenario", "ArrowDown", "Next scenario", () => handlers.scenario(1)),
        bind("prev-shot", "ArrowLeft", "Previous screenshot", () => handlers.shot(-1)),
        bind("next-shot", "ArrowRight", "Next screenshot", () => handlers.shot(1)),
        bind("zoom", "z", "Fit / actual size", handlers.zoom),
        bind("steps", "s", "Show or hide the steps", handlers.steps),
        bind("close", "Escape", "Close the viewer", handlers.close),
    ];
}

// The canvas window's keys, registered by the window while it is mounted. Gated on its atom: that atom is what makes
// modalOpen true on the Agent surface, which stands the agent's own canvas keys down under it. A focused field (the
// mark's note) keeps its keys, Esc included. escape is the window's one Esc handler, which ModalShell's onClose calls too
export function buildCanvasWindowBindings(escape: () => void): Binding[] {
    const id = () => globalStore.get(canvasWindowAtom);
    // the open window's canvas, while its keys are its own
    const shown = (ctx: KeyContext) =>
        ctx.surface === "agent" && ctx.modalOpen && !ctx.editable && id() != null ? getCanvas(id()!) : null;
    const ready = (ctx: KeyContext) => {
        const s = shown(ctx);
        return s != null && !s.marking && paneState(s) === "board";
    };
    // the Other mockups grid shows no one board to mark
    const markable = (ctx: KeyContext) => ready(ctx) && !getCanvas(id()!)!.all;
    const bind = (name: string, keys: string, label: string, when: Binding["when"], run: () => void): Binding => ({
        id: `canvas-window:${name}`,
        layer: "overlay",
        keys,
        group: "Canvas window",
        label,
        when,
        paletteHidden: true,
        run,
    });
    return [
        bind("escape", "Escape", "Drop the drawn mark, else close the window", (ctx) => shown(ctx) != null, escape),
        bind("mark-start", "m", "Mark part of the board", markable, () => setMarking(id()!, true)),
        bind(
            "mark-stop",
            "m",
            "Stop marking",
            (ctx) => shown(ctx)?.marking === true,
            () => setMarking(id()!, false)
        ),
        bind("prev", "[", "Previous board", ready, () => stepCanvasWindow(id()!, -1)),
        bind("next", "]", "Next board", ready, () => stepCanvasWindow(id()!, 1)),
        ...Array.from({ length: 9 }, (_, i) =>
            bind(
                `digit-${i + 1}`,
                String(i + 1),
                `Show answer ${i + 1}'s mockup, or with no question open the mockup in tab ${i + 1}`,
                ready,
                () => selectCanvasWindowDigit(id()!, i)
            )
        ),
    ];
}

// The Resource Manager popover's keys, registered by the always-mounted popover. Gated on its own atom rather
// than on !modalOpen: that atom is what makes modalOpen true, which stands the surface's arrows, Enter and Escape
// down under it. A palette or modal opened over the popover keeps its own keys.
export function buildResMonBindings(model: AgentsViewModel): Binding[] {
    const active = (ctx: KeyContext) =>
        globalStore.get(resmonOpenAtom) && !ctx.editable && !anyModalOpen() && !globalStore.get(model.paletteOpenAtom);
    const views = () => globalStore.get(resmonViewsAtom);
    const bind = (id: string, keys: string, label: string, run: () => void): Binding => ({
        id: `resmon:${id}`,
        layer: "overlay",
        keys,
        group: "Resource Manager",
        label,
        when: active,
        paletteHidden: true,
        run,
    });
    return [
        bind("prev", "ArrowUp", "Move up", () => dispatchResMon({ type: "move", delta: -1, views: views() })),
        bind("next", "ArrowDown", "Move down", () => dispatchResMon({ type: "move", delta: 1, views: views() })),
        bind("enter", "Enter", "Confirm, else expand or collapse the group", () => {
            if (globalStore.get(resmonUiAtom).confirm != null) {
                void confirmResMon();
            } else {
                dispatchResMon({ type: "toggle", views: views() });
            }
        }),
        bind("kill", "x", "Kill the process and its children", () =>
            dispatchResMon({ type: "askKill", views: views() })
        ),
        bind("kill-children", "Shift:X", "Kill the group's children", () =>
            dispatchResMon({ type: "askChildren", views: views() })
        ),
        bind("close", "Escape", "Cancel, else close", () => {
            if (globalStore.get(resmonUiAtom).confirm != null) {
                dispatchResMon({ type: "cancel" });
            } else {
                globalStore.set(resmonOpenAtom, false);
            }
        }),
    ];
}
