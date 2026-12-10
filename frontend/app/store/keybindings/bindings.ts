// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { launchPiTab } from "@/app/cockpit/cockpit-actions";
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
import { enterAction, pickAdvance } from "@/app/view/agents/askflow";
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
} from "@/app/view/agents/canvasstore";
import { cockpitZoomAtom } from "@/app/view/agents/cockpitsessionstore";
import { stepTab } from "@/app/view/agents/cockpitzoommodel";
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
import {
    clearHistoryFilters,
    graphOnAtom,
    historyFiltersAtom,
    historyScrollAtom,
    refreshHistory,
} from "@/app/view/agents/githistorystore";
import { anyFilterActive } from "@/app/view/agents/historyquery";
import { judgeRecordsAtom } from "@/app/view/agents/judgestore";
import { pressMemoryRow, shownMemoryKey, stepMemorySelection, undoMemoryLine } from "@/app/view/agents/memorystore";
import { railVisibleAtom, terminalFullscreenAtom } from "@/app/view/agents/railstore";
import { canRender, toggleViewMode } from "@/app/view/agents/renderedmode";
import { activeReviewAtom, toggleOpenFile } from "@/app/view/agents/reviewmarks";
import { renamingRowAtom } from "@/app/view/agents/rowrenameatom";
import { isEndedWorkerId } from "@/app/view/agents/runlineage";
import { shellTaskPeekAtom } from "@/app/view/agents/shelltasksstore";
import { focusSubagentAtom } from "@/app/view/agents/subagentsstore";
import { transcriptNavAtom, type TranscriptNav } from "@/app/view/agents/transcriptcursorstore";
import { LIST_COLLAPSED_ROWS } from "@/app/view/agents/usageattribution";
import { usageBackStep } from "@/app/view/agents/usagenav";
import { usageLensAtom, usageListShownAtom, usageWorkItemAtom, usageWorkScopeAtom } from "@/app/view/agents/usagestore";
import { stepListBoard } from "@/app/view/agents/workspacecanvastabmodel";
import { stepChangesHunk } from "@/app/view/agents/workspacechangesstore";
import { kickoffPickable } from "@/app/view/agents/workspaceinitiativemodel";
import { tabKey } from "@/app/view/agents/workspacemodel";
import { graphEscapeKey, toLanes } from "@/app/view/agents/workspacerungraphmodel";
import {
    activateWorkspaceTab,
    rendersNow,
    setWorkspaceCollapsed,
    toggleWorkspaceCollapsed,
    updateWorkspaceTab,
    workspaceAtom,
} from "@/app/view/agents/workspacestore";
import { boardOwnsEscapeAtom, runBoardEscape } from "@/app/view/boards/boardstore";
import { toggleBlame } from "@/app/view/code/codeblamestore";
import { closePeek, codePeekFocusedAtom, openPeekInCode } from "@/app/view/code/codepeekstore";
import { projectComments } from "@/app/view/code/codereview";
import { codeReviewsAtom, codeReviewSendOpenAtom, startComment } from "@/app/view/code/codereviewstore";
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
    closeHubActiveTab,
    graphPeekOpenAtom,
    stepHubTab,
    toggleGraphPeek,
    toggleHubPane,
    trackerMenuAtom,
} from "@/app/view/jarvis/jarvisstore";
import { checkJiraOpenAtom } from "@/app/view/jarvis/jiracheck";
import { openTarget, peekTarget } from "@/app/view/jarvis/openref";
import { petPeekOpenAtom } from "@/app/view/jarvis/petstore";
import { backToOrigin } from "@/app/view/jarvis/returnsurface";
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

// Deep (non-home) surfaces whose Escape returns to the Cockpit. Excludes cockpit (already home), agent
// (owns Escape via buildAgentBindings: exit fullscreen / back), and settings.
const ESC_HOME_SURFACES = new Set<SurfaceKey>(["jarvis", "sessions", "files", "usage", "code", "boards"]);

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
    // on ANY of these surfaces, not just Jarvis
    !globalStore.get(petPeekOpenAtom) &&
    // on Diff, files:exit-compare takes Escape by layer; a compare left on after leaving Diff has always held
    // Escape on the other deep surfaces too, which this keeps. The DAG modal is not here: over Hub it counts as a
    // modal (deriveKeyContext), and only Hub mounts it, so its state left set elsewhere owns nothing
    !(ctx.surface !== "files" && globalStore.get(compareOnAtom));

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

// the Canvas tab's [ and ]: only the selection moves among the boards; the canvas's All or single-board view stays
function selectListBoard(agentId: string, delta: number): void {
    const s = getCanvas(agentId);
    const next = s != null ? stepListBoard(s, delta) : null;
    if (next != null) {
        selectCanvasBoard(agentId, next);
    }
}

const inAgentCanvas = (model: AgentsViewModel, ctx: KeyContext) =>
    ctx.surface === "agent" && focusedShown(model) === "canvas";

// the focused agent's canvas can step its boards: loaded, and in Terminal not marking, or in the Rendered list with any
function canvasSteps(model: AgentsViewModel): boolean {
    const id = globalStore.get(model.focusIdAtom);
    const s = focusedCanvas(model);
    if (id == null || s == null || paneState(s) !== "board") {
        return false;
    }
    return rendersNow(model, id) ? s.boards.length > 0 : !s.marking;
}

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

// [ ] belong to a pane on screen that steps tabs or boards: the agent's canvas, the Cockpit zoom's pane, Hub's pane.
// Where that pane's keys are live they win by layer. Where the pane is on screen but its keys stand down (a canvas
// marking or loading, a Rendered canvas list with no boards, a leader opened from the zoom's composer or a Hub field,
// Hub under its graph peek, a plan menu or a dropdown) [ ] have never cycled surfaces, which this keeps
const paneHoldsBrackets = (model: AgentsViewModel, ctx: KeyContext): boolean =>
    (inAgentCanvas(model, ctx) && !canvasSteps(model)) ||
    (zoomedOnCockpit(ctx) != null && !zoomKeys(ctx)) ||
    (ctx.surface === "jarvis" && !onPane(ctx));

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

    // `[`/`]` cycle the rail order (SURFACE_ORDER). A surface outside the cycle (settings) enters at an end.
    const cycleSurface = (delta: number) => {
        const cur = globalStore.get(model.surfaceAtom);
        const idx = SURFACE_ORDER.indexOf(cur);
        const next =
            idx === -1
                ? SURFACE_ORDER[delta > 0 ? 0 : SURFACE_ORDER.length - 1]
                : SURFACE_ORDER[(idx + delta + SURFACE_ORDER.length) % SURFACE_ORDER.length];
        globalStore.set(model.surfaceAtom, next);
    };

    const surfaceChords: Binding[] = SURFACE_ORDER.slice(0, 9).map((surface, i) => ({
        id: `surface:${surface}`,
        layer: "global",
        keys: `Ctrl:${i + 1}`,
        group: "Global",
        label: `Jump to ${surface}`,
        paletteHidden: true, // duplicates the go-target for the same surface, with a worse label
        run: () => globalStore.set(model.surfaceAtom, surface),
    }));

    const goBindings: Binding[] = GO_TARGETS.map((t) => ({
        id: `go:${t.surface}`,
        layer: "global",
        keys: `g ${t.letter}`,
        group: "Go to",
        label: t.label,
        when: navigate,
        run: () => globalStore.set(model.surfaceAtom, t.surface),
    }));

    return [
        ...surfaceChords,
        ...goBindings,
        {
            id: "surface:next",
            layer: "global",
            keys: "]",
            group: "Navigation",
            label: "Next surface",
            // a pane's own [ ] (the canvas's boards, the zoom's and Hub's tabs) win by layer
            when: (ctx) => navigate(ctx) && !paneHoldsBrackets(model, ctx),
            run: () => cycleSurface(1),
        },
        {
            id: "surface:prev",
            layer: "global",
            keys: "[",
            group: "Navigation",
            label: "Previous surface",
            when: (ctx) => navigate(ctx) && !paneHoldsBrackets(model, ctx),
            run: () => cycleSurface(-1),
        },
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
            label: "Next agent",
            when: (ctx) => ctx.surface === "agent",
            run: () => model.cycleFocus(1),
        },
        {
            id: "cycle-agent-prev",
            layer: "surface",
            keys: "Ctrl:Shift:Tab",
            group: "Agent",
            label: "Previous agent",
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
    ];
}

// The Cockpit's zoomed view. Performed here, unlike the grid's keys (buildCockpitBindings), and always registered with
// the global set, so they hold whatever the surface mounts. Esc and Enter stay the composer's while it has focus: Esc
// there stops the agent, as on the Agent surface.
function buildCockpitZoomBindings(model: AgentsViewModel): Binding[] {
    // with no tab to step to the key does nothing, and never cycles surfaces
    const step =
        (delta: number) =>
        (ctx: KeyContext): typeof TO_PAGE | void => {
            const id = zoomedOnCockpit(ctx);
            const key = id != null ? stepTab(globalStore.get(workspaceAtom(id)), delta) : null;
            if (key == null) {
                return TO_PAGE;
            }
            activateWorkspaceTab(id, key);
            setWorkspaceCollapsed(id, false);
        };
    return [
        {
            id: "cockpit:zoom-back",
            layer: "view",
            keys: "Escape",
            group: "Cockpit",
            label: "Back to all sessions",
            when: zoomKeys,
            run: () => globalStore.set(cockpitZoomAtom, null),
        },
        {
            id: "cockpit:zoom-insert",
            layer: "view",
            keys: "i",
            group: "Cockpit",
            label: "Type in the session's message box",
            paletteHidden: true, // a posture key, pressed while looking at the view
            when: zoomKeys,
            run: () => enterInput("[data-cockpit-zoom-center] [data-rendered-composer] textarea"),
        },
        {
            id: "cockpit:zoom-tab-prev",
            layer: "pane",
            keys: "[",
            group: "Cockpit",
            label: "Previous tab in the session's pane",
            when: zoomKeys,
            run: step(-1),
        },
        {
            id: "cockpit:zoom-tab-next",
            layer: "pane",
            keys: "]",
            group: "Cockpit",
            label: "Next tab in the session's pane",
            when: zoomKeys,
            run: step(1),
        },
        {
            id: "cockpit:zoom-pane",
            layer: "pane",
            keys: "d",
            group: "Cockpit",
            label: "Collapse or restore the session's pane",
            when: zoomKeys,
            // no pane to collapse: the key passes on
            run: (ctx) => {
                const id = zoomedOnCockpit(ctx);
                if (id == null || !toggleWorkspaceCollapsed(id)) {
                    return false;
                }
            },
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

// One shared set of list-cursor bindings for the plain master-detail surfaces. Active only when the
// mounted surface has published a controller (listnav.ts) for itself and focus is not in a field.
export function buildListNavBindings(model: AgentsViewModel): Binding[] {
    const active = (ctx: KeyContext): boolean => {
        if (ctx.editable || ctx.modalOpen) {
            return false;
        }
        const c = globalStore.get(listNavAtom);
        return c != null && c.surface === ctx.surface;
    };
    const rowPeek = () => globalStore.get(listNavAtom)?.peekTarget?.() ?? null;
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
            when: active,
            paletteHidden: true,
            run: () => move(1),
        },
        {
            id: "list:prev-k",
            layer: "surface",
            keys: "k",
            group: "Navigation",
            label: "Previous item",
            when: active,
            paletteHidden: true,
            run: () => move(-1),
        },
        {
            id: "list:next",
            layer: "surface",
            keys: "ArrowDown",
            group: "Navigation",
            label: "Next item",
            when: active,
            paletteHidden: true,
            run: () => move(1),
        },
        {
            id: "list:prev",
            layer: "surface",
            keys: "ArrowUp",
            group: "Navigation",
            label: "Previous item",
            when: active,
            paletteHidden: true,
            run: () => move(-1),
        },
        {
            id: "list:activate",
            layer: "surface",
            keys: "Enter",
            group: "Navigation",
            label: "Open / activate item",
            when: active,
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
// Hub's pane keys. A plan menu or a dropdown open over the Stage has the keyboard, so the pane's keys stand down
// for it (no binding of either claims these keys, so this is the pane's own domain, not a neighbour's)
const onPane = (ctx: KeyContext) => onStage(ctx) && globalStore.get(trackerMenuAtom) == null && noEscapeMenuOpen();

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
    // a pane key that acted consumes the key; one with nothing to act on hands it to the page, never to surface:next's
    // [ ] below
    const passUnless = (acted: boolean): typeof TO_PAGE | void => (acted ? undefined : TO_PAGE);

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
            when: onStage,
            run: () => clickThrough('[data-jarvis-brief-cursor="true"] [data-jarvis-work-on]'),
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
        // Hub's workspace pane, the Cockpit zoom's pane keys plus a close; each passes the key when it has nothing
        // to act on. Not while a plan menu is open, which has the keyboard
        {
            id: "jarvis:pane-prev",
            layer: "pane",
            keys: "[",
            group: "Hub",
            label: "Previous tab in Hub's pane",
            when: onPane,
            run: () => passUnless(stepHubTab(-1)),
        },
        {
            id: "jarvis:pane-next",
            layer: "pane",
            keys: "]",
            group: "Hub",
            label: "Next tab in Hub's pane",
            when: onPane,
            run: () => passUnless(stepHubTab(1)),
        },
        {
            id: "jarvis:pane-close",
            layer: "pane",
            keys: "x",
            group: "Hub",
            label: "Close the shown tab in Hub's pane",
            when: onPane,
            run: () => passUnless(closeHubActiveTab()),
        },
        {
            id: "jarvis:pane-toggle",
            layer: "pane",
            keys: "d",
            group: "Hub",
            label: "Collapse or restore Hub's pane",
            when: onPane,
            run: () => passUnless(toggleHubPane()),
        },
    ];
}

// Cockpit-grid triage keys. The rich cockpit surface handles these itself (usecockpitkeyboard.ts) —
// they need live cursor + layout state (the board's tiles, the Idle line) that the registry has no clean
// hold on. Registered here purely so the ONE cheat sheet (Shift+?) documents them: `run` returns TO_PAGE
// so the dispatcher never consumes the key — it passes through to the surface's own onKeyDown. This is
// the single source of truth for these keys' documentation (the old hand-written help overlay is gone).
// While a session is zoomed the zoom's own keys (buildCockpitZoomBindings) hold d and Enter instead, and Space
// returns to the board.
export function buildCockpitBindings(): Binding[] {
    const on =
        (zoomed: boolean) =>
        (ctx: KeyContext): boolean =>
            ctx.surface === "cockpit" &&
            !ctx.editable &&
            !ctx.modalOpen &&
            (globalStore.get(cockpitZoomAtom) != null) === zoomed;
    const doc = (id: string, keys: string, label: string, zoomed = false): Binding => ({
        id,
        layer: "surface",
        keys,
        group: "Cockpit",
        label,
        when: on(zoomed),
        // documentation-only, so a palette row would be a dead button: run() deliberately performs
        // nothing, and the surface's own onKeyDown never sees a click. The cheat sheet still lists them.
        paletteHidden: true,
        run: () => TO_PAGE, // never consume — usecockpitkeyboard.ts performs the action
    });
    return [
        doc(
            "cockpit:move",
            "ArrowDown",
            "Move to the session across that edge (← → ↑ ↓); down from the board's bottom edge to the Idle line"
        ),
        doc(
            "cockpit:resize",
            "Alt:ArrowRight",
            "Resize the selected session's tile by one cell: → ↓ grow it, ← ↑ shrink it"
        ),
        doc("cockpit:zoom", "Space", "Zoom the session; on an Idle name, zoom it back in"),
        doc("cockpit:dismiss", "d", "Dismiss the session to the Idle line"),
        doc("cockpit:open", "Enter", "Open the session on the Agent surface"),
        doc("cockpit:zoom-space", "Space", "Back to all sessions, outside a text field", true),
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
    // the check's review fills the main area: j and k move its cursor instead of the agents, and y, u and Enter act
    // on the cursor row
    const inReview = (ctx: KeyContext) => {
        if (!inBrainstorm(ctx)) {
            return false;
        }
        const s = brainstorm()!;
        const f = shownBrainstormFile(s);
        return f != null && paneView(s) === "check" && checkMain(f, s.designOpen) === "review";
    };
    const reviewRow = () => {
        const s = brainstorm();
        const f = shownBrainstormFile(s);
        if (s == null || f == null || s.review.cursor == null) {
            return null;
        }
        const r = checkReview(f);
        return [...r.changed, ...r.fresh].find((x) => x.id === s.review.cursor) ?? null;
    };
    const reviewIds = () => {
        const f = shownBrainstormFile(brainstorm());
        return f == null ? [] : checkReview(f).cursorIds;
    };
    // the key picks for the row as its button does; with no row or no pick for it, or while the agent writes (the
    // row's buttons are locked then too), the key passes on
    const pickReview = (pickFor: (row: ReviewRow) => PartPick | null) => {
        if (shownBrainstormFile(brainstorm())?.working != null) {
            return false;
        }
        const row = reviewRow();
        const pick = row == null ? null : pickFor(row);
        const agent = globalStore.get(model.agentsAtom).find((x) => x.id === focusId());
        if (row == null || pick == null || agent == null) {
            return false;
        }
        pickPart(agent, row.id, pick).catch((e) => reportSendFailure(agent.id, e));
    };
    // the board the shown brainstorm opens the canvas window on: the focused answer's, else the asked question's first
    // (the judge's wait included), or the review cursor's part's first. null in the design list, while the agent
    // writes, and under the narrow history. The window decides its tabs itself
    const windowBoard = (s: BrainstormState, f: BrainstormFile): string | null => {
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
            const row = reviewRow();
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
    const windowTarget = (): { canvas: string; board: string } | null => {
        const s = brainstorm();
        const f = shownBrainstormFile(s);
        const board = s != null && f?.canvas != null ? windowBoard(s, f) : null;
        return board == null ? null : { canvas: f!.canvas!, board };
    };
    // the asked question's options the pane draws, each picked by its digit
    const pickable = () => {
        const s = brainstorm();
        return s == null ? 0 : pickableOptions(shownBrainstormFile(s), s);
    };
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
    // canvas window, so the two get their own [ ] and m
    const inCanvasCenter = (ctx: KeyContext) => inCanvas(ctx) && !rendered();
    const boardReady = (ctx: KeyContext) => inCanvasCenter(ctx) && canvasSteps(model);
    // agentNav stands down under the open window, whose own keys take over there
    // with no boards listed, m would open the window on a board that is not there
    const listReady = (ctx: KeyContext) => inCanvas(ctx) && rendered() && canvasSteps(model);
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
    const workspaceTabs = () => {
        const id = focusId();
        return id == null ? 0 : globalStore.get(workspaceAtom(id)).tabs.length;
    };
    // the Run tab's key while the pane beside the transcript shows its Graph in Focus, where Esc returns to Lanes
    const graphFocusKey = (): string | null => {
        const id = focusId();
        return id != null && rendered() ? graphEscapeKey(globalStore.get(workspaceAtom(id))) : null;
    };
    // the focused agent's open pane (not the strip) shows the Changes tab
    const changesShown = (): string | null => {
        const id = focusId();
        if (id == null || !rendered()) {
            return null;
        }
        const ws = globalStore.get(workspaceAtom(id));
        return ws.active === "changes" && !ws.collapsed ? id : null;
    };
    // the asked kickoff question's answers a digit picks, while the open pane's shown Initiative tab holds the
    // focused agent's kickoff
    const kickoffOptions = (): number => {
        const id = focusId();
        if (id == null || !rendered()) {
            return 0;
        }
        const ws = globalStore.get(workspaceAtom(id));
        const tab = ws.collapsed ? undefined : ws.tabs.find((t) => tabKey(t) === ws.active);
        const effort =
            tab?.kind === "initiative" ? globalStore.get(effortDetailAtom).get(`effort:${tab.effortId}`) : null;
        return effort == null ? 0 : kickoffPickable(shownBrainstormFile(brainstorm()), effort);
    };
    // strict: a bare Shift+letter typed in a field is text, and the Terminal view's xterm is editable
    const onChanges = (ctx: KeyContext) => agentNavStrict(ctx) && changesShown() != null;
    const stepChanges = (dir: "next" | "previous") => (): boolean | void => {
        const id = changesShown();
        if (id == null || !stepChangesHunk(id, dir)) {
            return false;
        }
    };
    const codePeekFocused = () => globalStore.get(codePeekFocusedAtom);
    // the nav the transcript keys run: published by the on-screen Rendered transcript of the Agent surface's focused
    // agent (a subagent interior or a shell task's peek over it is not that transcript) or of the Cockpit's zoomed
    // session, with no field or modal holding the keys. Every transcript key reads this one predicate, so which side
    // holds the keyboard gates them in one place
    const transcriptNav = (ctx: KeyContext): TranscriptNav | null => {
        if (ctx.editable || ctx.modalOpen) {
            return null;
        }
        const t = globalStore.get(transcriptNavAtom);
        if (t == null) {
            return null;
        }
        if (ctx.surface === "cockpit") {
            return zoomedOnCockpit(ctx) === t.agentId ? t : null;
        }
        const shown =
            ctx.surface === "agent" &&
            globalStore.get(shellTaskPeekAtom) == null &&
            renderableId() === t.agentId &&
            rendered();
        return shown ? t : null;
    };
    const transcriptKeys = (ctx: KeyContext) => transcriptNav(ctx) != null;
    const walk = (delta: 1 | -1) => (ctx: KeyContext) => transcriptNav(ctx)?.step(delta);
    // the Rendered view's ask dock draws only for an asking agent, and only the focused agent's view is mounted, so a
    // dock in the DOM is the renderable focused agent's
    const renderedAsker = (): AgentVM | null => {
        if (document.querySelector("[data-rendered-ask]") == null) {
            return null;
        }
        const id = renderableId();
        const agent = globalStore.get(model.agentsAtom).find((a) => a.id === id);
        return agent?.state === "asking" ? agent : null;
    };
    const askAnswers = (id: string) => ({
        sel: globalStore.get(model.answerSelAtom)[id] ?? {},
        txt: globalStore.get(model.answerTextAtom)[id] ?? {},
    });
    const selectAskQuestion = (id: string, qi: number) =>
        globalStore.set(model.answerTabAtom, (prev) => ({ ...prev, [id]: qi }));
    // a digit picks as the cockpit's does: toggle, move on from a single-select question, never send
    const pickAskDigit = (n: number): boolean | void => {
        const asker = renderedAsker();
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
    // the step the brainstorm pane's back control takes, which Esc takes too
    const paneStep = () => {
        const s = brainstorm();
        if (s == null || shown() !== "brainstorm") {
            return null;
        }
        return paneBack(s, shownBrainstormFile(s));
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
            // guarded as subagent:back is, so Esc in an open row rename or modal is theirs
            id: "shelltask:back",
            layer: "view",
            keys: "Escape",
            group: "Agent",
            label: "Close the shell task output peek",
            when: (ctx) =>
                ctx.surface === "agent" &&
                !ctx.modalOpen &&
                globalStore.get(renamingRowAtom) == null &&
                globalStore.get(shellTaskPeekAtom) != null,
            run: () => globalStore.set(shellTaskPeekAtom, null),
        },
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
            when: (ctx) => ctx.surface === "agent" && codePeekFocused() && !ctx.modalOpen && noEscapeMenuOpen(),
            run: () => closePeek(),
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
            // a shown brainstorm, canvas or judge has no back from its top: Esc there stays on the agent
            when: (ctx) => agentNavStrict(ctx) && shown() == null,
            run: () => {
                if (globalStore.get(terminalFullscreenAtom)) {
                    globalStore.set(terminalFullscreenAtom, false);
                } else {
                    backOrHome(model);
                }
            },
        },
        {
            // the Run tab's Graph in Focus: Esc returns to Lanes and stops there, and the next Esc is agent:back's.
            // Strict, so a focused field keeps its own Esc; agent:back sits a layer under it
            id: "agent:graph-lanes",
            layer: "pane",
            keys: "Escape",
            group: "Agent",
            label: "Run tab Graph: from Focus back to Lanes",
            when: (ctx) =>
                agentNavStrict(ctx) &&
                // a subagent interior or a shell task's peek draws over the pane, and their view-layer Escape is
                // the one that applies, which this layer cannot be ordered under
                globalStore.get(focusSubagentAtom) == null &&
                globalStore.get(shellTaskPeekAtom) == null &&
                graphFocusKey() != null,
            run: () => {
                const key = graphFocusKey();
                const id = focusId();
                const tab = globalStore.get(workspaceAtom(id)).tabs.find((t) => tabKey(t) === key);
                if (key == null || tab?.kind !== "run") {
                    return TO_PAGE; // never past it to agent:back: this press was the graph's
                }
                updateWorkspaceTab(id, key, { graph: toLanes(tab.graph) });
            },
        },
        {
            // agent:back stands down in brainstorm mode, so this is the pane's Escape: its back control, one level
            // per press. Strict, so a focused field keeps its own Esc (the answer box, a row's edit or rename, the
            // builder-check answer, the mark note), as does an open modal
            id: "agent:brainstorm-back",
            layer: "pane",
            keys: "Escape",
            group: "Agent",
            label: "Back in the brainstorm: from the history or the design to the question",
            when: (ctx) =>
                agentNavStrict(ctx) &&
                // a subagent interior or a shell task's peek draws over the pane, and their view-layer Escape is
                // the one that applies, which this layer cannot be ordered under
                globalStore.get(focusSubagentAtom) == null &&
                globalStore.get(shellTaskPeekAtom) == null &&
                paneStep() != null,
            run: () => {
                const step = paneStep();
                if (step == null) {
                    return TO_PAGE; // never past it to agent:back: this press was the pane's
                }
                if (step === "history") {
                    openBrainstormHistory(focusId(), false);
                } else {
                    openBrainstormDesign(focusId(), false);
                }
            },
        },
        {
            id: "agent:prev",
            layer: "surface",
            keys: "ArrowLeft",
            group: "Agent",
            label: "Previous agent",
            when: agentNav,
            run: () => step(-1),
        },
        {
            id: "agent:next",
            layer: "surface",
            keys: "ArrowRight",
            group: "Agent",
            label: "Next agent",
            when: agentNav,
            run: () => step(1),
        },
        // in the check's review j and k move its decisions (the pane-layer review keys win them) and ↑ ↓ stand down;
        // ← → and Ctrl+Tab still move agents
        {
            id: "agent:prev-k",
            layer: "surface",
            keys: "k",
            group: "Agent",
            label: "Previous agent",
            when: agentNav,
            run: () => step(-1),
        },
        {
            id: "agent:next-j",
            layer: "surface",
            keys: "j",
            group: "Agent",
            label: "Next agent",
            when: agentNav,
            run: () => step(1),
        },
        {
            id: "agent:prev-up",
            layer: "surface",
            keys: "ArrowUp",
            group: "Agent",
            label: "Previous agent",
            // own domain, not a neighbour's: the review moves its cursor with j and k only, and nothing claims ↑ ↓ there
            when: (ctx) => agentNav(ctx) && !inReview(ctx),
            run: () => step(-1),
        },
        {
            id: "agent:next-down",
            layer: "surface",
            keys: "ArrowDown",
            group: "Agent",
            label: "Next agent",
            when: (ctx) => agentNav(ctx) && !inReview(ctx),
            run: () => step(1),
        },
        // in Rendered the transcript takes j/k and ↓/↑ from the tree a layer below, which keeps ← → and Ctrl+Tab; the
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
            // a focused button's Enter is its own press. "pass" (the ask card, or no cursor drawn) goes down to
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
            id: "agent:brainstorm-review-next",
            layer: "pane",
            keys: "j",
            group: "Agent",
            label: "Next decision in the check's review",
            when: inReview,
            run: () => moveReviewCursor(focusId(), reviewIds(), 1),
        },
        {
            id: "agent:brainstorm-review-prev",
            layer: "pane",
            keys: "k",
            group: "Agent",
            label: "Previous decision in the check's review",
            when: inReview,
            run: () => moveReviewCursor(focusId(), reviewIds(), -1),
        },
        {
            id: "agent:brainstorm-review-open",
            layer: "pane",
            keys: "Enter",
            group: "Agent",
            label: "Open or close the decision",
            when: inReview,
            // a focused button's Enter is its own press. Never past it to the Rendered ask dock's agent:ask-submit,
            // which is live under the Brainstorm tab
            run: () => {
                const row = reviewRow();
                if (row == null || document.activeElement?.tagName === "BUTTON") {
                    return TO_PAGE;
                }
                toggleReviewRow(focusId(), row.id);
            },
        },
        {
            id: "agent:brainstorm-review-keep",
            layer: "pane",
            keys: "y",
            group: "Agent",
            label: "Keep the review's change (confirm a guess)",
            when: inReview,
            run: () =>
                pickReview((row) =>
                    row.action === "keep-restore" ? "keep" : row.action === "confirm" ? "confirm" : null
                ),
        },
        {
            id: "agent:brainstorm-review-restore",
            layer: "pane",
            keys: "u",
            group: "Agent",
            label: "Put mine back in the review",
            when: inReview,
            run: () => pickReview((row) => (row.action === "keep-restore" ? "restore" : null)),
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
            // with no tab open there is no pane, so the key passes on
            id: "agent:toggle-workspace",
            layer: "pane",
            keys: "d",
            group: "Agent",
            label: "Collapse or restore the workspace pane",
            when: (ctx) => nav(ctx) && workspaceTabs() > 0 && rendered(),
            run: () => {
                toggleWorkspaceCollapsed(focusId()!);
            },
        },
        {
            // Shift+N/P/W match the Diff surface's keys for the same actions; the Changes tab walks every file's hunks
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
            // agent the header shows no toggle for (another runtime, a plain terminal, an ended worker)
            when: (ctx) => nav(ctx) && globalStore.get(focusSubagentAtom) == null,
            run: () => {
                const id = renderableId();
                if (id == null) {
                    return false;
                }
                toggleViewMode(id);
            },
        },
        // the band owns the in-flight lock and the error, so a digit presses its button; only the focused agent's
        // rendered view is mounted, so the band in the DOM is that agent's. With no band, the digit answers the ask
        // dock. A shown Brainstorm tab's or kickoff's answer row claims its digit a layer above. Nothing below claims a
        // digit on this surface, so a decline reaches the page
        ...Array.from(
            { length: 9 },
            (_, i): Binding => ({
                id: `agent:permission-choice-${i + 1}`,
                layer: "view",
                keys: String(i + 1),
                group: "Agent",
                label: `Answer the permission prompt with choice ${i + 1}`,
                paletteHidden: true,
                when: (ctx) => nav(ctx) && !ctx.editable,
                run: () => {
                    const button = document.querySelector<HTMLButtonElement>(
                        `[data-permission-band] [data-permission-choice="${i}"]`
                    );
                    if (button == null) {
                        return pickAskDigit(i + 1);
                    }
                    if (button.disabled) {
                        return false;
                    }
                    button.click();
                },
            })
        ),
        {
            // under transcript:open, which passes Enter down while the cursor is on the ask card or not drawn
            id: "agent:ask-submit",
            layer: "surface",
            keys: "Enter",
            group: "Agent",
            label: "Send the answer to the agent's question",
            paletteHidden: true,
            when: (ctx) => nav(ctx) && !ctx.editable,
            // Enter on a button outside the dock is that button's own press. No lower layer claims Enter on the Agent
            // surface, so a decline reaches the page
            run: () => {
                const asker = renderedAsker();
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
        // b, c and m change meaning with the brainstorm's or the canvas's state, so each is two bindings with
        // exclusive when()s and every footer chip keeps a static label. An open fires while its own kind is not the one
        // shown, so with both tabs in the Rendered pane b and c switch between them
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
            // b and c only fire off the terminal, and Ctrl+G b / c are Code / Jarvis, so this is the one door
            // that works while typing. A terminal sends it as plain ^B, so no TUI can bind it apart from Ctrl+B.
            // Not gated on editable, like F11. The shown Judge view closes first, its door back. Otherwise the
            // brainstorm wins over the canvas, and the canvas over the judge: in Terminal an agent with a brainstorm
            // never shows its canvas, and in Rendered the chord shows the Brainstorm tab from the Canvas tab. With
            // none it flips Terminal / Rendered, so the composer has the same door back
            id: "agent:view-chord",
            layer: "view",
            keys: "Ctrl:Shift:b",
            group: "Agent",
            label: "Switch the terminal with the agent's brainstorm, canvas, judge or Rendered view (works inside the terminal)",
            when: (ctx) =>
                ctx.surface === "agent" &&
                !ctx.modalOpen &&
                (brainstorm() != null || canvas() != null || judged() || renderableId() != null),
            run: () => {
                if (shown() === "judge") {
                    showPane(model, focusId()!, "judge", false, Date.now());
                    return;
                }
                const kind: PaneKind | null =
                    brainstorm() != null ? "brainstorm" : canvas() != null ? "canvas" : judged() ? "judge" : null;
                if (kind != null) {
                    showPane(model, focusId()!, kind, shown() !== kind, Date.now());
                    return;
                }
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
            when: (ctx) => inBrainstorm(ctx) && windowTarget() != null,
            run: (ctx) => {
                const t = inBrainstorm(ctx) ? windowTarget() : null;
                if (t == null) {
                    return false;
                }
                openBrainstormBoard(focusId(), t.canvas, t.board);
            },
        },
        // a digit focuses its answer row, so Enter, the row's own key, sends it. An answer's digit with no row drawn does
        // nothing, never past it to the permission prompt's digit a layer below
        ...OPTION_KEYS.map(
            (key, i): Binding => ({
                id: `agent:brainstorm-option-${key}`,
                layer: "pane",
                keys: key,
                group: "Agent",
                label: `Pick answer ${optionNumber(i)} of the brainstorm's question`,
                paletteHidden: true,
                when: (ctx) => inBrainstorm(ctx) && pickable() > i,
                run: () => {
                    const row = document.querySelector<HTMLElement>(
                        `[data-brainstorm-pane] [data-brainstorm-option="${i}"]`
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
                when: (ctx) => agentNav(ctx) && !ctx.editable && kickoffOptions() > i,
                run: () => {
                    const row = document.querySelector<HTMLElement>(`[data-kickoff-tab] [data-kickoff-option="${i}"]`);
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
        {
            id: "agent:canvas-list-prev",
            layer: "pane",
            keys: "[",
            group: "Agent",
            label: "Previous board",
            when: listReady,
            run: () => selectListBoard(focusId()!, -1),
        },
        {
            id: "agent:canvas-list-next",
            layer: "pane",
            keys: "]",
            group: "Agent",
            label: "Next board",
            when: listReady,
            run: () => selectListBoard(focusId()!, 1),
        },
        {
            id: "agent:canvas-list-mark",
            layer: "pane",
            keys: "m",
            group: "Agent",
            label: "Mark part of the board in the canvas window",
            when: listReady,
            run: () => openCanvasWindow(focusId()!, { board: shownBoard(canvas()!).name, mark: true }),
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
            // Shift+N/Shift+P, not vim's ]c/[c: "[" and "]" already cycle surfaces globally, and
            // claiming either as a leader here would cost that on this surface. Monaco is asked where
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
            when: on,
            run: () => {
                // a plain directory has no history to diff against, as its disabled Diff button says
                if (globalStore.get(codePlainAtom)) {
                    return false;
                }
                void cycleDiff();
            },
        },
        {
            id: "code:blame",
            layer: "surface",
            keys: "b",
            group: "Code",
            label: "Toggle the blame column (switches to Source)",
            when: on,
            run: () => {
                // a plain directory has no history, as its disabled Blame button says
                if (!globalStore.get(codePlainAtom)) {
                    toggleBlame();
                }
            },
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
            when: (ctx) => ctx.surface === "code" && !ctx.modalOpen,
            run: () => {
                const project = globalStore.get(codeProjectAtom);
                if (project == null || projectComments(globalStore.get(codeReviewsAtom), project.path).length === 0) {
                    return false; // no review to send, and so no toolbar to open it in
                }
                globalStore.set(codeReviewSendOpenAtom, true);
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
    const bind = (id: string, keys: string, label: string, run: () => void | boolean): Binding => ({
        id: `memory:${id}`,
        layer: "surface",
        keys,
        group: "Setup · Memory",
        label,
        when: on,
        run,
    });
    return [
        bind("next", "j", "Next row or line", () => stepMemorySelection(1)),
        bind("prev", "k", "Previous row or line", () => stepMemorySelection(-1)),
        bind("next-arrow", "ArrowDown", "Next row or line", () => stepMemorySelection(1)),
        bind("prev-arrow", "ArrowUp", "Previous row or line", () => stepMemorySelection(-1)),
        bind("apply", "a", "Press the selected row's main button", () => pressMemoryRow("primary")),
        bind("keep", "x", "Press the selected row's keep button", () => pressMemoryRow("keep")),
        bind("undo", "u", "Undo the selected line", () => {
            const key = shownMemoryKey();
            return key != null && undoMemoryLine(key);
        }),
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
