// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Rendered view's workspace pane: what the conversation referenced, opened beside the transcript as tabs. A
// resizable split, not a rail: it opens at the stored width, drags from its left edge, expands over the center and
// collapses to a 44px strip. The surface renders it only while the pane has tabs (workspacestore.ts holds them, by
// pane key: an agent's id, or HUB_PANE for Hub's pane, which has no agent).

import { paletteNotesAtom } from "@/app/cockpit/palette-notesstore";
import { MessageErrorBoundary } from "@/app/element/errorboundary";
import { useLastShown } from "@/app/element/motionhooks";
import {
    easeFluidCss,
    indicatorSlide,
    MOTION,
    popoverReveal,
    roomReveal,
    SHEET_SLIDE_PX,
} from "@/app/element/motiontokens";
import { TickNumber } from "@/app/element/ticknumber";
import { ViewSwap } from "@/app/element/viewswap";
import { useDrawnForKeys } from "@/app/store/keybindings/usekeycontext";
import { cn } from "@/util/util";
import { atom, useAtom, useAtomValue, type Atom } from "jotai";
import {
    ChevronLeft,
    ChevronRight,
    Code,
    File,
    FileText,
    Flag,
    Gauge,
    History,
    LayoutDashboard,
    Lightbulb,
    ListChecks,
    LocateFixed,
    Maximize2,
    Minimize2,
    NotebookText,
    PanelRight,
    Rocket,
    Scale,
    ScrollText,
    Shapes,
    ShieldCheck,
    Workflow,
    X,
    type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { effortDetailAtom } from "../jarvis/effortstore";
import { HistoryTab } from "../jarvis/hubhistorytab";
import { HubInitiativeTab } from "../jarvis/hubinitiativetab";
import { LauncherTab } from "../jarvis/hublaunchertab";
import { RecordTab } from "../jarvis/hubrecordtab";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import { dismissWorkspaceTab } from "./autoopen";
import { brainstormAsks } from "./brainstormmodel";
import { BrainstormPane } from "./brainstormpane";
import { brainstormAtom, type BrainstormState } from "./brainstormstore";
import { canvasStateAtom } from "./canvasstore";
import { childAsksAtom } from "./childaskstore";
import type { RunWait } from "./cockpitsessionmodel";
import { needsYouAtomFor, runWaitAtom } from "./cockpitsessionstore";
import { runTabDot, tabNeeds, type TabDot } from "./cockpitzoommodel";
import { conductorsAtom } from "./conductorstore";
import { ConductorTab } from "./conductortab";
import { bareEffortId } from "./initiativecards";
import { JudgePane } from "./judgepane";
import type { KeyboardSide } from "./panehost";
import { useRunInfo } from "./runlineagestore";
import { useRunAsks } from "./runrailsections";
import { WorkspaceBoardTab } from "./workspaceboardtab";
import { WorkspaceCanvasTab } from "./workspacecanvastab";
import { ChangesTab } from "./workspacechangestab";
import { DocsTab } from "./workspacedocstab";
import { FileTab } from "./workspacefiletab";
import { FinalTab } from "./workspacefinaltab";
import { InitiativeTab } from "./workspaceinitiativetab";
import {
    DEFAULT_PANE_PX,
    HUB_PANE,
    iconOnlyTabs,
    paneShape,
    paneWidth,
    settledTabBoxes,
    STRIP_PX,
    TAB_GAP_PX,
    tabFixed,
    tabKey,
    tabLabel,
    tabWaiting,
    type PaneShape,
    type WaitInput,
    type WorkspaceState,
    type WorkspaceTab,
} from "./workspacemodel";
import { noteTabAtom, noteTabCloses, type NoteTabState } from "./workspacenotestore";
import { NoteTab } from "./workspacenotetab";
import { useWaitCardCount } from "./workspaceoverview";
import { RunTab } from "./workspaceruntab";
import { SessionTab } from "./workspacesessiontab";
import {
    activateWorkspaceTab,
    setKeyboardSide,
    setWorkspaceCollapsed,
    setWorkspaceExpanded,
    type workspaceWidthAtom,
} from "./workspacestore";
import { TaskTab } from "./workspacetasktab";

const TAB_ICON: Record<WorkspaceTab["kind"], LucideIcon> = {
    run: Workflow,
    changes: File,
    file: Code,
    docs: FileText,
    initiative: Flag,
    conductor: LocateFixed,
    brainstorm: Lightbulb,
    canvas: LayoutDashboard,
    board: Shapes,
    task: ListChecks,
    final: ShieldCheck,
    session: Gauge,
    judge: Scale,
    history: History,
    record: ScrollText,
    launcher: Rocket,
    note: NotebookText,
};

const MIDDLE_BUTTON = 1;

const RESET_TITLE = `Drag to resize · double-click resets to ${DEFAULT_PANE_PX}px`;

// a tab's box, shared by the tab and its hidden measure copies so the measured widths are the ones it would draw
const TAB_FACE = "flex items-center pl-[10px] pr-[4px] text-[12.5px] font-semibold";
const TAB_LABEL = "min-w-0 max-w-[200px] truncate";
const TAB_CLOSE_BOX = "mr-[6px] h-[18px] w-[18px] flex-none";
// a tab with no close box ends on the padding it starts with
const TAB_FACE_FIXED = "pr-[10px]";
const DOT_INLINE = "h-[6px] w-[6px] flex-none rounded-full";
// the space before a tab's label and dot is each one's margin, not a flex gap, so it opens and closes with it
const TAB_ITEM_GAP_PX = 7;
const DOT_PX = 6;
const ITEM_GAP = { marginLeft: TAB_ITEM_GAP_PX };
const TAB_ROOM = roomReveal("auto");
const LABEL_ROOM = roomReveal("auto", TAB_ITEM_GAP_PX);
const DOT_ROOM = roomReveal(DOT_PX, TAB_ITEM_GAP_PX);
// a tab's text and close fade on hover and selection rather than switching
const MICRO_FADE = { transitionDuration: `${MOTION.durMicro}s`, transitionTimingFunction: easeFluidCss };
const DOT_CORNER = "absolute left-[20px] top-[6px] box-content h-[6px] w-[6px] rounded-full border-2 border-surface";
// amber is something waiting on you; the muted ink a run's wait its conductor has; the accent is a tab that joined
// behind the shown one and has not been seen
const DOT_TONE: Record<TabDot, string> = { waiting: "bg-asking", held: "bg-ink-faint", unseen: "bg-accent" };
const DOT_LABEL: Record<TabDot, string> = {
    waiting: "waiting on you",
    held: "its conductor has it",
    unseen: "new since you looked",
};
// a wait changing hands recolors the dot rather than swapping it (moment 17)
const DOT_MORPH = { transitionDuration: `${MOTION.durMacro}s`, transitionTimingFunction: easeFluidCss };

// paneReveal's opacity and timing. The pane arrives and leaves at its full width, sliding like a sheet: growing its
// width would narrow the transcript beside it every frame, rewrapping the whole feed. A change of shape (strip,
// expanded) still tweens the width, since you asked for it. Leaving, it drops out of the flow at once, so the center
// widens in the same frame the transcript starts gliding over (agentsurface.tsx useColumnGlide)
const REVEAL = { duration: MOTION.durMacro, ease: MOTION.easeFluid };
const LEAVE = { duration: MOTION.durExit, ease: MOTION.easeFluid };
// a drag follows the pointer 1:1, never eased
const UNEASED = { duration: 0 };

// the pane lights its shown tab while it holds the keyboard; the left side's mark is its own cursor. Only a pane open
// beside the left side, or expanded over it, can hold it. shape is the one the host draws (Hub's strip included)
export function paneHoldsKeys(side: KeyboardSide, shape: PaneShape): boolean {
    return side === "pane" && (shape === "open" || shape === "expanded");
}

// a pointerdown or a focus inside a side gives it the keyboard (paneKey: the pane; null: the left side). Capture, so a
// control that stops its event still moves it
export function takeSide(paneKey: string | null) {
    const take = () => setKeyboardSide(paneKey);
    return { onPointerDownCapture: take, onFocusCapture: take };
}

// ws comes from the surface rather than the atom, so a pane leaving keeps drawing what it held while it animates out.
// agent is null in Hub's pane, which then draws no tab that needs one
export function WorkspacePane({
    model,
    paneKey,
    agent,
    ws,
    availablePx,
    widthAtom,
    narrow = false,
    marked = false,
}: {
    model: AgentsViewModel;
    paneKey: string;
    agent: AgentVM | null;
    ws: WorkspaceState;
    availablePx: number | null;
    // the stored width: the Agent pane's, or Hub's (workspacestore.ts)
    widthAtom: typeof workspaceWidthAtom;
    // the host has no room for the pane beside it: the pane is its strip unless expanded over the host
    narrow?: boolean;
    // the pane holds the keyboard (paneHoldsKeys)
    marked?: boolean;
}) {
    const [stored, setStored] = useAtom(widthAtom);
    const [dragPx, setDragPx] = useState<number | null>(null);
    const room = availablePx ?? Number.POSITIVE_INFINITY;
    const shape = narrow && !ws.expanded ? "strip" : paneShape(ws);
    const openPx = dragPx ?? paneWidth(stored, room);
    const target = shape === "strip" ? STRIP_PX : shape === "expanded" && availablePx != null ? availablePx : openPx;
    const waits = useWaitInput(model, agent);
    const runWaits = useRunWaits(ws.tabs);
    const present = useIsPresent();
    const boundary = useRef<MessageErrorBoundary>(null);
    return (
        <motion.aside
            aria-label="Workspace"
            data-workspace-pane={shape}
            initial={{ width: target, opacity: 0, x: SHEET_SLIDE_PX }}
            animate={{ width: target, opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: SHEET_SLIDE_PX, transition: LEAVE }}
            transition={dragPx != null ? UNEASED : REVEAL}
            className={cn(
                "flex h-full shrink-0 flex-col overflow-hidden border-l border-border bg-surface",
                present ? "relative" : "pointer-events-none absolute inset-y-0 right-0"
            )}
            {...takeSide(paneKey)}
        >
            {ws.tabs.map((t) =>
                t.kind === "run" ? (
                    <RunAsksBinder key={tabKey(t)} runId={t.runId} />
                ) : t.kind === "final" ? (
                    <FinalAsksBinder key={tabKey(t)} model={model} runId={t.runId} />
                ) : null
            )}
            <AnimatePresence initial={false}>
                {shape === "strip" ? (
                    <motion.div
                        key="strip"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1, transition: REVEAL }}
                        exit={{ opacity: 0, transition: UNEASED }}
                        className="flex flex-col items-center pt-3"
                    >
                        <PaneStrip
                            paneKey={paneKey}
                            tabs={ws.tabs.length}
                            needs={ws.tabs.reduce((n, t) => n + tabNeeds(t, runWaitOf(runWaits, t), waits), 0)}
                            unseen={ws.unseen.length}
                            narrow={narrow}
                        />
                        {paneKey === HUB_PANE ? <StripTabs paneKey={paneKey} ws={ws} narrow={narrow} /> : null}
                    </motion.div>
                ) : (
                    <motion.div
                        key="pane"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1, transition: REVEAL }}
                        exit={{ opacity: 0, transition: UNEASED }}
                        className="flex min-h-0 flex-1 flex-col"
                    >
                        {shape === "open" ? (
                            <ResizeHandle
                                widthPx={openPx}
                                availablePx={room}
                                onDrag={setDragPx}
                                onCommit={(px) => {
                                    setStored(px);
                                    setDragPx(null);
                                }}
                                onReset={() => setStored(DEFAULT_PANE_PX)}
                            />
                        ) : null}
                        <TabStrip
                            paneKey={paneKey}
                            ws={ws}
                            waits={waits}
                            runWaits={runWaits}
                            keyed={marked}
                            onShownClick={() => boundary.current?.retry()}
                        />
                        {/* keyed on the tab object, which a switch changes and so does opening the same file again */}
                        <MessageErrorBoundary
                            ref={boundary}
                            title="This tab could not be shown"
                            hint="Click its tab to try again."
                            resetKey={ws.tabs.find((t) => tabKey(t) === ws.active)}
                        >
                            <TabBody model={model} paneKey={paneKey} agent={agent} ws={ws} />
                        </MessageErrorBoundary>
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.aside>
    );
}

// the run's asks load while its tab is open, so its dot and the strip's badge count them even before the tab is shown
function RunAsksBinder({ runId }: { runId: string }) {
    useRunAsks(useRunInfo(runId).run);
    return null;
}

// each Run tab's wait, by run id, as the shell's escalation decides it (null when the run waits on nothing)
function useRunWaits(tabs: WorkspaceTab[]): Record<string, RunWait | null> {
    const key = tabs.flatMap((t) => (t.kind === "run" ? [t.runId] : [])).join(",");
    const waitsAtom = useMemo(() => {
        const ids = key ? key.split(",") : [];
        return atom((get) => Object.fromEntries(ids.map((id) => [id, get(runWaitAtom(id))])));
    }, [key]);
    return useAtomValue(waitsAtom);
}

function runWaitOf(runWaits: Record<string, RunWait | null>, tab: WorkspaceTab): RunWait | null {
    return tab.kind === "run" ? (runWaits[tab.runId] ?? null) : null;
}

// a Final tab's run, from the lineage the tree holds: a finished run's tab must not ask the server for it
function FinalAsksBinder({ model, runId }: { model: AgentsViewModel; runId: string }) {
    useRunAsks(useAtomValue(model.lineageAtom).runs[runId]);
    return null;
}

// Hub's pane has no agent, so no brainstorm
const NO_BRAINSTORM: Atom<BrainstormState | null> = atom(null);

function useWaitInput(model: AgentsViewModel, agent: AgentVM | null): WaitInput {
    const runAsks = useAtomValue(childAsksAtom);
    const brainstorm = useAtomValue(agent ? brainstormAtom(agent.id) : NO_BRAINSTORM);
    const runs = useAtomValue(model.lineageAtom).runs;
    const conducted = useAtomValue(conductorsAtom)[agent?.id];
    // the header's rule: the agent's one wait is its brainstorm's, not a prompt of its own
    const needsYou = useAtomValue(needsYouAtomFor(model));
    const brainstormAsking = agent != null && brainstormAsks(needsYou, agent.id);
    const failedFinals = Object.values(runs)
        .filter((r) => r.dag?.final?.state === "failed")
        .map((r) => r.runId);
    const conductedEffort = useAtomValue(effortDetailAtom).get(conducted?.oref ?? "");
    const conductorWaits = useWaitCardCount(model, conductedEffort);
    return {
        runAsks,
        brainstormAsking,
        failedFinals,
        kickoffEffort: brainstorm?.file?.kickoff?.effort ?? null,
        conductorWaits,
    };
}

function ResizeHandle({
    widthPx,
    availablePx,
    onDrag,
    onCommit,
    onReset,
}: {
    widthPx: number;
    availablePx: number;
    onDrag: (px: number | null) => void;
    onCommit: (px: number) => void;
    onReset: () => void;
}) {
    const start = useRef<{ x: number; px: number; last: number } | null>(null);
    const down = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) {
            return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, px: widthPx, last: widthPx };
    };
    const move = (e: ReactPointerEvent<HTMLDivElement>) => {
        const s = start.current;
        if (s == null) {
            return;
        }
        // the pane grows leftward, so a drag to the left widens it
        s.last = paneWidth(s.px + s.x - e.clientX, availablePx);
        onDrag(s.last);
    };
    const up = () => {
        const s = start.current;
        start.current = null;
        if (s != null && s.last !== s.px) {
            onCommit(s.last);
        } else if (s != null) {
            onDrag(null);
        }
    };
    return (
        <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the workspace pane"
            aria-valuenow={Math.round(widthPx)}
            title={RESET_TITLE}
            data-workspace-resize
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onDoubleClick={onReset}
            className="group absolute bottom-0 left-0 top-0 z-10 flex w-[8px] cursor-col-resize items-center justify-center"
        >
            <span className="h-[34px] w-[3px] rounded-[2px] bg-edge-mid group-hover:bg-edge-strong" aria-hidden />
        </div>
    );
}

type StripFit = { room: number; widths: Record<string, number>; icons: Record<string, number> };

// the strip's room and every tab's full and icon-only width, read from the hidden measure row the tabs portal into
function useStripFit(tablist: HTMLDivElement | null, measureRow: HTMLDivElement | null): StripFit {
    const [fit, setFit] = useState<StripFit>({ room: Number.POSITIVE_INFINITY, widths: {}, icons: {} });
    useLayoutEffect(() => {
        if (tablist == null || measureRow == null) {
            return;
        }
        const read = () => {
            const widths: Record<string, number> = {};
            for (const el of measureRow.querySelectorAll<HTMLElement>("[data-workspace-tab-measure]")) {
                widths[el.dataset.workspaceTabMeasure] = el.getBoundingClientRect().width;
            }
            const icons: Record<string, number> = {};
            for (const el of measureRow.querySelectorAll<HTMLElement>("[data-workspace-tab-measure-icon]")) {
                icons[el.dataset.workspaceTabMeasureIcon] = el.getBoundingClientRect().width;
            }
            const room = tablist.clientWidth;
            setFit((prev) =>
                prev.room === room && shallowEqual(prev.widths, widths) && shallowEqual(prev.icons, icons)
                    ? prev
                    : { room, widths, icons }
            );
        };
        read();
        const ro = new ResizeObserver(read);
        ro.observe(tablist);
        ro.observe(measureRow);
        return () => ro.disconnect();
    }, [tablist, measureRow]);
    return fit;
}

function shallowEqual(a: Record<string, number>, b: Record<string, number>): boolean {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

function TabStrip({
    paneKey,
    ws,
    waits,
    runWaits,
    keyed,
    onShownClick,
}: {
    paneKey: string;
    ws: WorkspaceState;
    waits: WaitInput;
    runWaits: Record<string, RunWait | null>;
    // the pane holds the keyboard: the shown tab takes the accent, the pane's side mark
    keyed: boolean;
    // a click on the tab already shown, which changes no state: it draws a view that failed again
    onShownClick: () => void;
}) {
    const expanded = ws.expanded;
    const expandLabel = expanded ? "Restore the transcript beside it" : "Expand to full width";
    const [tablist, setTablist] = useState<HTMLDivElement | null>(null);
    const [measureRow, setMeasureRow] = useState<HTMLDivElement | null>(null);
    const fit = useStripFit(tablist, measureRow);
    const conducted = useAtomValue(conductorsAtom)[paneKey]?.oref;
    const conductorEffortId = conducted != null ? bareEffortId(conducted) : null;
    // pane:close reads which tabs are the conductor's own, which never close
    useDrawnForKeys(conductorEffortId);
    const keys = ws.tabs.map(tabKey);
    const shown = keys.indexOf(ws.active ?? "");
    const iconOnly = iconOnlyTabs(
        keys.map((k) => fit.widths[k] ?? 0),
        fit.room,
        shown
    );
    // a tab not measured yet (the frame it opens) leaves the highlight where it was rather than aiming it at zero
    const measured = keys.every((k) => fit.widths[k] != null && fit.icons[k] != null);
    const settled = measured
        ? settledTabBoxes(
              keys.map((k) => fit.widths[k]),
              keys.map((k) => fit.icons[k]),
              iconOnly,
              fit.room,
              shown
          )
        : null;
    const box = useLastShown(settled?.[shown]);
    return (
        <div className="relative flex h-[44px] flex-none items-center gap-[2px] border-b border-border px-2">
            {/* every tab at its full label and as its icon, out of sight: the rule reads the full widths, never the
                compacted ones, and the highlight both, never a tab's mid-tween width */}
            <div aria-hidden className="pointer-events-none invisible absolute left-0 top-0 h-0 w-0 overflow-hidden">
                <div ref={setMeasureRow} className="flex w-max" />
            </div>
            <div
                ref={setTablist}
                role="tablist"
                aria-label="Workspace tabs"
                className="relative flex min-w-0 flex-1 items-center"
                style={{ gap: TAB_GAP_PX }}
            >
                {/* one highlight for the strip, sliding to where the shown tab settles (moment 9) */}
                {shown >= 0 && box != null ? (
                    <motion.span
                        data-workspace-tab-indicator={keyed ? "keyed" : ""}
                        aria-hidden
                        initial={false}
                        animate={{ x: box.x, width: box.w }}
                        transition={indicatorSlide}
                        className={cn(
                            "absolute left-0 top-0 h-full rounded-[7px] transition-colors motion-reduce:transition-none",
                            keyed ? "bg-accentbg" : "bg-surface-selected"
                        )}
                    />
                ) : null}
                {/* tabs take and give back their room (moment 19), so the neighbours follow without a layout pass */}
                <AnimatePresence initial={false}>
                    {ws.tabs.map((t, i) => (
                        <TabButton
                            key={tabKey(t)}
                            paneKey={paneKey}
                            tab={t}
                            active={ws.active === tabKey(t)}
                            keyed={keyed}
                            dot={runTabDot(runWaitOf(runWaits, t), tabWaiting(t, waits), ws.unseen.includes(tabKey(t)))}
                            iconOnly={iconOnly[i]}
                            fixed={tabFixed(t, conductorEffortId)}
                            measureRow={measureRow}
                            onShownClick={onShownClick}
                        />
                    ))}
                </AnimatePresence>
            </div>
            <button
                type="button"
                onClick={() => setWorkspaceExpanded(paneKey, !expanded)}
                aria-label={expandLabel}
                aria-pressed={expanded}
                title={expandLabel}
                data-workspace-expand
                className="flex h-[28px] w-[28px] flex-none cursor-pointer items-center justify-center rounded-[7px] text-muted hover:bg-surface-hover hover:text-secondary"
            >
                {expanded ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
            </button>
            <button
                type="button"
                onClick={() => setWorkspaceCollapsed(paneKey, true)}
                aria-label="Collapse pane"
                title="Collapse (d)"
                data-workspace-collapse
                className="flex h-[28px] w-[28px] flex-none cursor-pointer items-center justify-center rounded-[7px] text-muted hover:bg-surface-hover hover:text-secondary"
            >
                <ChevronRight size={16} aria-hidden />
            </button>
        </div>
    );
}

function TabButton({
    paneKey,
    tab,
    active,
    keyed,
    dot,
    iconOnly,
    fixed,
    measureRow,
    onShownClick,
}: {
    paneKey: string;
    tab: WorkspaceTab;
    active: boolean;
    keyed: boolean;
    dot: TabDot | null;
    iconOnly: boolean;
    // a tab with no close (tabFixed)
    fixed: boolean;
    measureRow: HTMLDivElement | null;
    onShownClick: () => void;
}) {
    const key = tabKey(tab);
    const label = tabLabel(tab, useTabName(paneKey, tab));
    const Icon = TAB_ICON[tab.kind];
    // a note tab with unsaved edits asks for a second press, as x does, shown so its footer says why
    const close = () => {
        if (tab.kind !== "note" || noteTabCloses(paneKey, tab.ref, "click")) {
            dismissWorkspaceTab(paneKey, tab);
        } else {
            activateWorkspaceTab(paneKey, key);
        }
    };
    const dotMark = dot
        ? {
              role: "img",
              "aria-label": DOT_LABEL[dot],
              "data-workspace-tab-waiting": dot === "waiting" ? true : undefined,
              "data-workspace-tab-held": dot === "held" ? true : undefined,
              "data-workspace-tab-unseen": dot === "unseen" ? true : undefined,
              style: DOT_MORPH,
          }
        : null;
    const dotTone = dot ? cn(DOT_TONE[dot], "transition-colors motion-reduce:transition-none") : "";
    return (
        <motion.div
            role="presentation"
            variants={TAB_ROOM}
            initial="hidden"
            animate="shown"
            exit="hidden"
            data-workspace-tab={key}
            // middle-click closes, as a browser tab does; mousedown's default would start autoscroll
            onMouseDown={(e) => e.button === MIDDLE_BUTTON && e.preventDefault()}
            onAuxClick={(e) => {
                if (e.button === MIDDLE_BUTTON && !fixed) {
                    close();
                }
            }}
            // an icon-only tab holds its size, so the shown tab is the one that shrinks when room is still short
            // clips its content while its width tweens, so its buttons draw their focus outline inside
            className={cn(
                "group relative flex h-[30px] items-center overflow-hidden rounded-[7px]",
                iconOnly ? "flex-none" : "min-w-0"
            )}
        >
            {measureRow != null
                ? createPortal(
                      <>
                          <div data-workspace-tab-measure={key} className="flex flex-none items-center">
                              <span className={cn(TAB_FACE, fixed && TAB_FACE_FIXED)}>
                                  <Icon size={13} className="flex-none" />
                                  <span className={TAB_LABEL} style={ITEM_GAP}>
                                      {label}
                                  </span>
                                  {dot ? <span className={DOT_INLINE} style={ITEM_GAP} /> : null}
                              </span>
                              {fixed ? null : <span className={TAB_CLOSE_BOX} />}
                          </div>
                          <div data-workspace-tab-measure-icon={key} className="flex flex-none items-center">
                              <span className={cn(TAB_FACE, fixed && TAB_FACE_FIXED)}>
                                  <Icon size={13} className="flex-none" />
                              </span>
                              {fixed ? null : <span className={TAB_CLOSE_BOX} />}
                          </div>
                      </>,
                      measureRow
                  )
                : null}
            <button
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={label}
                title={label}
                onClick={() => (active ? onShownClick() : activateWorkspaceTab(paneKey, key))}
                style={MICRO_FADE}
                className={cn(
                    "relative h-full min-w-0 cursor-pointer transition-colors focus-visible:-outline-offset-2 motion-reduce:transition-none",
                    TAB_FACE,
                    fixed && TAB_FACE_FIXED,
                    active ? (keyed ? "text-accent-soft" : "text-primary") : "text-muted hover:text-secondary"
                )}
            >
                <Icon size={13} className="flex-none" aria-hidden />
                {/* own presence, so a label or dot that comes back after the tab mounted still opens its room */}
                <AnimatePresence initial={false}>
                    {iconOnly ? null : (
                        <motion.span
                            key="label"
                            variants={LABEL_ROOM}
                            initial="hidden"
                            animate="shown"
                            exit="hidden"
                            className={TAB_LABEL}
                        >
                            {label}
                        </motion.span>
                    )}
                </AnimatePresence>
                <AnimatePresence initial={false}>
                    {dotMark != null && !iconOnly ? (
                        <motion.span
                            key="dot"
                            {...dotMark}
                            variants={DOT_ROOM}
                            initial="hidden"
                            animate="shown"
                            exit="hidden"
                            className={cn(DOT_INLINE, dotTone)}
                        />
                    ) : null}
                </AnimatePresence>
                {/* icon-only, the dot sits on the icon's top-right corner, ringed in the strip's background */}
                {dotMark != null && iconOnly ? <span {...dotMark} className={cn(DOT_CORNER, dotTone)} /> : null}
            </button>
            {fixed ? null : (
                <button
                    type="button"
                    aria-label={`Close ${label}`}
                    title="Close tab"
                    onClick={close}
                    data-workspace-tab-close
                    style={MICRO_FADE}
                    className={cn(
                        "relative flex cursor-pointer items-center justify-center rounded-[4px] text-muted transition-[opacity,color,background-color] hover:bg-surface-hover hover:text-secondary focus-visible:-outline-offset-2 motion-reduce:transition-none",
                        TAB_CLOSE_BOX,
                        !active && "opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                    )}
                >
                    <X size={12} aria-hidden />
                </button>
            )}
        </motion.div>
    );
}

// a tab that is not a note reads no note state
const NO_NOTE_TAB: Atom<NoteTabState | null> = atom(null);

// what a tab's label names beyond its kind: the run's title, the brainstorm's or canvas's topic, the initiative's
// title, or a note's (a new one's draft title until it is saved). The brainstorm and canvas are an agent's, so their
// tabs are only ever in an agent's pane
function useTabName(paneKey: string, tab: WorkspaceTab): string | undefined {
    const run = useRunInfo(tab.kind === "run" ? tab.runId : null).run;
    const brainstorm = useAtomValue(brainstormAtom(paneKey));
    const canvas = useAtomValue(canvasStateAtom(paneKey));
    const effort = useAtomValue(effortDetailAtom).get(tab.kind === "initiative" ? `effort:${tab.effortId}` : "");
    const notes = useAtomValue(paletteNotesAtom);
    const noteTab = useAtomValue(tab.kind === "note" ? noteTabAtom(paneKey, tab.ref) : NO_NOTE_TAB);
    switch (tab.kind) {
        case "initiative":
            return effort?.title;
        case "run":
            return run?.title;
        case "brainstorm":
            return brainstorm?.topic;
        case "canvas":
            return canvas?.topic;
        case "note":
            return notes?.find((n) => n.id === tab.ref)?.title ?? noteTab?.draft?.title;
        default:
            return undefined;
    }
}

function TabBody({
    model,
    paneKey,
    agent,
    ws,
}: {
    model: AgentsViewModel;
    paneKey: string;
    agent: AgentVM | null;
    ws: WorkspaceState;
}) {
    const tab = ws.tabs.find((t) => tabKey(t) === ws.active);
    if (tab == null) {
        return null;
    }
    return (
        <ViewSwap swapKey={tabKey(tab)} className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {tab.kind === "run" ? (
                <RunTab model={model} paneKey={paneKey} agent={agent} tab={tab} />
            ) : tab.kind === "task" ? (
                <TaskTab model={model} paneKey={paneKey} agent={agent} tab={tab} />
            ) : tab.kind === "history" ? (
                <HistoryTab model={model} />
            ) : tab.kind === "record" ? (
                <RecordTab model={model} paneKey={paneKey} tab={tab} />
            ) : tab.kind === "launcher" ? (
                <LauncherTab model={model} paneKey={paneKey} tab={tab} />
            ) : tab.kind === "initiative" && paneKey === HUB_PANE ? (
                <HubInitiativeTab model={model} tab={tab} />
            ) : agent == null ? null : tab.kind === "changes" ? (
                <ChangesTab model={model} agent={agent} tab={tab} />
            ) : tab.kind === "file" ? (
                <FileTab model={model} agent={agent} tab={tab} />
            ) : tab.kind === "docs" ? (
                <DocsTab model={model} agent={agent} tab={tab} />
            ) : tab.kind === "initiative" ? (
                <InitiativeTab model={model} agent={agent} tab={tab} />
            ) : tab.kind === "conductor" ? (
                <ConductorTab model={model} agent={agent} tab={tab} />
            ) : tab.kind === "brainstorm" ? (
                <BrainstormPane model={model} agent={agent} inTab />
            ) : tab.kind === "board" ? (
                <WorkspaceBoardTab model={model} agent={agent} tab={tab} />
            ) : tab.kind === "final" ? (
                <FinalTab model={model} agent={agent} tab={tab} />
            ) : tab.kind === "session" ? (
                <SessionTab model={model} agent={agent} tab={tab} />
            ) : tab.kind === "judge" ? (
                <JudgePane agent={agent} inTab />
            ) : tab.kind === "note" ? (
                <NoteTab paneKey={paneKey} tab={tab} />
            ) : (
                <WorkspaceCanvasTab model={model} agent={agent} />
            )}
        </ViewSwap>
    );
}

// opening the pane from its strip: narrow, it can only show expanded over the host
function restorePane(paneKey: string, narrow: boolean): void {
    if (narrow) {
        setWorkspaceExpanded(paneKey, true);
    } else {
        setWorkspaceCollapsed(paneKey, false);
    }
}

// Hub's strip lists its tabs as icons, so a narrow window still shows what is open; one opens the pane on its tab
function StripTabs({ paneKey, ws, narrow }: { paneKey: string; ws: WorkspaceState; narrow: boolean }) {
    return (
        <div role="tablist" aria-label="Workspace tabs" className="flex flex-col items-center gap-[4px] pt-[6px]">
            {ws.tabs.map((t) => (
                <StripTab
                    key={tabKey(t)}
                    paneKey={paneKey}
                    tab={t}
                    active={ws.active === tabKey(t)}
                    unseen={ws.unseen.includes(tabKey(t))}
                    narrow={narrow}
                />
            ))}
        </div>
    );
}

function StripTab({
    paneKey,
    tab,
    active,
    unseen,
    narrow,
}: {
    paneKey: string;
    tab: WorkspaceTab;
    active: boolean;
    unseen: boolean;
    narrow: boolean;
}) {
    const key = tabKey(tab);
    const label = tabLabel(tab, useTabName(paneKey, tab));
    const Icon = TAB_ICON[tab.kind];
    return (
        <button
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={label}
            title={label}
            data-workspace-strip-tab={key}
            onClick={() => {
                activateWorkspaceTab(paneKey, key);
                restorePane(paneKey, narrow);
            }}
            className={cn(
                "relative flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px]",
                active ? "bg-surface-selected text-primary" : "text-muted hover:bg-surface-hover hover:text-secondary"
            )}
        >
            <Icon size={14} aria-hidden />
            {unseen ? (
                <span aria-hidden className="absolute right-[5px] top-[5px] h-[6px] w-[6px] rounded-full bg-accent" />
            ) : null}
        </button>
    );
}

// the Closed board: the reopen control, what waits on you across the tabs, and how many are open
function PaneStrip({
    paneKey,
    tabs,
    needs,
    unseen,
    narrow,
}: {
    paneKey: string;
    tabs: number;
    needs: number;
    unseen: number;
    narrow: boolean;
}) {
    const title = [
        "Workspace",
        `${tabs} ${tabs === 1 ? "tab" : "tabs"}`,
        needs > 0 ? `${needs} waiting on you` : "",
        unseen > 0 ? `${unseen} new` : "",
    ]
        .filter(Boolean)
        .join(" · ");
    return (
        <button
            type="button"
            onClick={() => restorePane(paneKey, narrow)}
            aria-label="Open the workspace pane"
            title={`${title} (d)`}
            data-workspace-strip
            className="flex w-[34px] cursor-pointer flex-col items-center gap-[10px] rounded-[8px] pb-[8px] pt-[7px] text-muted hover:bg-surface-hover hover:text-secondary"
        >
            <span className="relative block h-[18px] w-[18px]">
                <ChevronLeft size={18} aria-hidden />
                <AnimatePresence initial={false}>
                    {needs > 0 ? (
                        <motion.span
                            key="needs"
                            variants={popoverReveal}
                            initial="initial"
                            animate="animate"
                            exit="exit"
                            data-workspace-strip-needs
                            className="absolute -right-[8px] -top-[6px] flex h-[16px] min-w-[16px] items-center justify-center rounded-[8px] border-2 border-surface bg-warning px-[3px] font-mono text-[10.5px] font-bold leading-none text-on-warning"
                        >
                            <TickNumber value={needs} />
                        </motion.span>
                    ) : null}
                </AnimatePresence>
            </span>
            <span className="flex flex-col items-center gap-[3px]">
                <span className="relative block h-[16px] w-[16px]">
                    <PanelRight size={16} aria-hidden />
                    {unseen > 0 ? (
                        <span
                            data-workspace-strip-unseen
                            aria-hidden
                            className="absolute -right-[4px] -top-[4px] box-content h-[6px] w-[6px] rounded-full border-2 border-surface bg-accent"
                        />
                    ) : null}
                </span>
                <span data-workspace-strip-count className="font-mono text-[10.5px] font-semibold">
                    <TickNumber value={tabs} />
                </span>
            </span>
        </button>
    );
}
