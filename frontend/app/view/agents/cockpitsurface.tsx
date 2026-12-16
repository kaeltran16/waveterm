// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Cockpit: every session you talk to as a read-only tile on the Span board (cockpitboard.tsx) in its anchored
// slot, and the Idle line of dismissed and quiet sessions. Runs stay in Hub: the header links there with its counts.
// What each session is, its runs and whose each run's wait is come from the shell (cockpitsessionstore.ts); the
// board's layout from cockpitlayoutstore.ts, the arrow path across it from cockpitgridmodel.ts. Every project shows,
// whatever the app bar's scope. Space zooms a session in the board: its tile takes the board and shows the zoomed
// view's body (cockpitzoom.tsx), and Esc or Space plays it back to its rectangle.

import { microFade } from "@/app/element/motiontokens";
import { Skeleton } from "@/app/element/skeleton";
import { TickNumber } from "@/app/element/ticknumber";
import { atoms } from "@/app/store/global";
import { globalStore } from "@/app/store/jotaiStore";
import { buildCockpitBindings } from "@/app/store/keybindings/bindings";
import { focusClaimed } from "@/app/store/keybindings/dispatcher";
import { bindingsAtom, useKeybindings } from "@/app/store/keybindings/store";
import { useKeyContext } from "@/app/store/keybindings/usekeycontext";
import * as WOS from "@/app/store/wos";
import { landOn } from "@/app/view/jarvis/returnsurface";
import { atom, useAtomValue } from "jotai";
import { ArrowUpRight } from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { AgentsViewModel } from "./agents";
import { CockpitBoard } from "./cockpitboard";
import { CockpitEmptyState } from "./cockpitemptystate";
import { anchoredSessions, resolveCursor, type GridPath, type GridTrail } from "./cockpitgridmodel";
import { gridOf, sameLayout, seedLayout, stepSize } from "./cockpitlayoutmodel";
import { cockpitLayoutsAtom, currentLayout, nudgeTile, resetLayout, setLayout } from "./cockpitlayoutstore";
import { sessionName } from "./cockpitsessionmodel";
import {
    cockpitViewAtomFor,
    cockpitZoomAtom,
    dismissSession,
    hubRunCountsAtomFor,
    undismissSession,
} from "./cockpitsessionstore";
import { ambientEnterExit, RuntimeGlyph, SelectionRing } from "./cockpitthumbnail";
import { ambientSlideOf } from "./cockpittilefooter";
import { CockpitZoom } from "./cockpitzoom";
import { escReturnsToBoard, zoomTabFor, type ZoomAsk } from "./cockpitzoommodel";
import { ensurePreviousInfo, prunePreviousInfo, rosterSeededAtom } from "./liveagents";
import type { RunInfo } from "./runlineage";
import { useRunDigests } from "./runlineagestore";
import { useCockpitKeyboard } from "./usecockpitkeyboard";
import type { WorkspaceTab } from "./workspacemodel";

// under this surface width the board takes each count's NARROW table
const NARROW_PX = 1100;

// what useRunDigests needs of a listed run: its channel and, for a dag run, its dag
function digestReadsAtom(runs: Run[]) {
    return atom((get) =>
        runs.map(
            (r) =>
                ({
                    runId: r.id,
                    channelId: r.channeloid ?? "",
                    dag: r.dagoref ? get(WOS.getWaveObjectAtom<TaskGroup>(WOS.makeORef("dag", r.dagoref))) : undefined,
                }) as RunInfo
        )
    );
}

// whether the surface is narrower than NARROW_PX, measured before paint so a narrow window never flashes the wide grid
function useNarrow(ref: RefObject<HTMLElement>): boolean {
    const [narrow, setNarrow] = useState(false);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) {
            return;
        }
        const measure = () => setNarrow(el.clientWidth < NARROW_PX);
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        measure();
        return () => ro.disconnect();
    }, []);
    return narrow;
}

// the header's Esc hint, drawn only while a press would return to the board. Its own component, so a focus move
// redraws the hint and not the board
function ZoomEscHint({ zoomed, count }: { zoomed: boolean; count: number }) {
    const bindings = useAtomValue(bindingsAtom);
    const ctx = useKeyContext();
    return (
        <AnimatePresence initial={false}>
            {zoomed && escReturnsToBoard(bindings, ctx) ? (
                <motion.span
                    key="zoom-hint"
                    data-cockpit-zoom-hint
                    variants={microFade}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] text-muted"
                >
                    {/* the space keeps "Esc returns" in the text; the flex gap draws it */}
                    <kbd className="rounded-[4px] border border-edge-strong px-[5px] font-mono text-[10.5px] text-ink-mid">
                        Esc
                    </kbd>{" "}
                    returns to all {count}
                </motion.span>
            ) : null}
        </AnimatePresence>
    );
}

export function CockpitSurface({ model }: { model: AgentsViewModel }) {
    const view = useAtomValue(cockpitViewAtomFor(model));
    const now = useAtomValue(model.structuralNowAtom);
    const seeded = useAtomValue(rosterSeededAtom);
    const roster = useAtomValue(model.agentsAtom);
    const zoomId = useAtomValue(cockpitZoomAtom);

    const order = useAtomValue(model.orderAtom);
    const anchored = anchoredSessions(order, view.sessions);
    const sessions = anchored.sessions;
    // a zoom shows only on the board
    const zoomedSession = zoomId != null ? sessions.find((s) => s.agent.id === zoomId) : undefined;
    const zoomed = zoomedSession != null;
    const orderKey = anchored.order.join(",");
    useEffect(() => {
        if (globalStore.get(model.orderAtom).join(",") !== orderKey) {
            globalStore.set(model.orderAtom, anchored.order);
        }
    }, [orderKey]);

    // an asking session's ask leads its first paint until its live stream lands
    const askingKey = sessions
        .filter((s) => s.agent.state === "asking")
        .map((s) => s.agent.id)
        .join(",");
    useEffect(() => {
        prunePreviousInfo(askingKey === "" ? [] : askingKey.split(","));
        for (const s of sessions) {
            if (s.agent.state === "asking" && s.agent.transcriptPath) {
                void ensurePreviousInfo(s.agent.id, s.agent.transcriptPath, s.agent.agent);
            }
        }
    }, [askingKey]);

    // digests load only for runs in view, so every listed run keeps its own current
    const listed = sessions.flatMap((s) => s.runs);
    const listedKey = listed.map((r) => `${r.id}:${r.dagoref ?? ""}`).join(",");
    const digestReads = useAtomValue(useMemo(() => digestReadsAtom(listed), [listedKey]));
    useRunDigests(digestReads);

    const containerRef = useRef<HTMLDivElement>(null);
    const narrow = useNarrow(containerRef);
    const layout = currentLayout(sessions.length, narrow, useAtomValue(cockpitLayoutsAtom));
    const changed = !sameLayout(layout, seedLayout(sessions.length, narrow));
    const path: GridPath = {
        grid: sessions.map((s) => s.agent.id),
        idle: view.idle.map((s) => s.agent.id),
        layout,
    };
    const pathKey = [path.grid, path.idle].map((z) => z.join(",")).join("|");

    const cursorId = useAtomValue(model.cursorIdAtom);
    const setCursorId = (id: string | undefined) => globalStore.set(model.cursorIdAtom, id);
    const trailRef = useRef<GridTrail>({});
    useEffect(() => {
        const next = resolveCursor(path, cursorId);
        if (next !== cursorId) {
            setCursorId(next);
        }
    }, [pathKey, cursorId]);
    useEffect(() => {
        if (cursorId != null) {
            document
                .querySelector(`[data-cockpit-stop="${CSS.escape(cursorId)}"]`)
                ?.scrollIntoView({ block: "nearest" });
        }
    }, [cursorId]);

    // a zoomed session that leaves the board returns to it
    useEffect(() => {
        if (zoomId != null && seeded && !zoomed) {
            globalStore.set(cockpitZoomAtom, null);
        }
    }, [zoomId, seeded, zoomed]);

    // the zoomed body leaving takes focus with it when focus was inside, which would leave the board's keys dead
    useEffect(() => {
        const active = document.activeElement;
        if (zoomId == null && (active === document.body || active?.closest("[data-cockpit-zoom-body]") != null)) {
            containerRef.current?.focus({ preventScroll: true });
        }
    }, [zoomId]);
    // the keys are this container's own onKeyDown, so arriving without focus inside it (palette pick, nav click,
    // Escape home) would leave them dead until a click
    useEffect(() => {
        const el = containerRef.current;
        if (el && !el.contains(document.activeElement) && !focusClaimed()) {
            el.focus({ preventScroll: true });
        }
    }, []);

    const zoom = (id: string) => {
        setCursorId(id);
        globalStore.set(cockpitZoomAtom, id);
    };
    const unzoom = () => globalStore.set(cockpitZoomAtom, null);
    // the tab this zoom was opened for, over the one a zoom shows by itself
    const [zoomAsk, setZoomAsk] = useState<ZoomAsk | null>(null);
    const zoomTab = zoomTabFor(zoomAsk, zoomId);
    useEffect(() => {
        if (zoomTab == null) {
            setZoomAsk(null);
        }
    }, [zoomId]);
    const openTab = (id: string, tab: WorkspaceTab) => {
        setZoomAsk({ id, tab });
        globalStore.set(cockpitZoomAtom, id);
    };
    const zoomIdle = (id: string) => {
        undismissSession(id);
        zoom(id);
    };
    const openAgent = (id: string) => {
        globalStore.set(model.focusIdAtom, id);
        globalStore.set(model.focusReplyAtom, false);
        landOn(model.surfaceAtom, "agent");
    };
    const onKeyDown = useCockpitKeyboard({
        path,
        cursorId,
        zoomed,
        setCursorId,
        trailRef,
        zoom,
        unzoom,
        zoomIdle,
        dismiss: (id, next) => {
            dismissSession(id);
            setCursorId(next);
        },
        openAgent,
        resize: (id, direction) => {
            const slot = path.grid.indexOf(id);
            const fit = stepSize(layout, slot, direction, gridOf(sessions.length, narrow));
            // no such step, or only a fallback short of it: the tile shakes and the layout stays
            if (fit == null || fit.refused) {
                nudgeTile(slot);
            } else {
                setLayout(sessions.length, narrow, fit.layout);
            }
        },
    });

    // documentation-only bindings: the cheat sheet lists the Cockpit's keys, which onKeyDown above performs
    const cockpitBindings = useMemo(() => buildCockpitBindings(), []);
    useKeybindings(cockpitBindings);

    const empty = seeded && roster.length === 0;
    const reduce = useAtomValue(atoms.prefersReducedMotionAtom);

    return (
        <div
            ref={containerRef}
            data-cockpit-surface
            data-focus-home
            tabIndex={0}
            onKeyDown={onKeyDown}
            className="relative flex h-full w-full flex-col bg-background text-secondary outline-none"
        >
            <div className="flex min-h-0 flex-1 flex-col">
                <header className="flex h-[50px] flex-none items-center gap-3 px-[22px]">
                    <h1 className="text-[15px] font-semibold text-primary">Cockpit</h1>
                    <span data-cockpit-session-count className="text-[12.5px] text-muted">
                        <TickNumber value={sessions.length} /> {sessions.length === 1 ? "session" : "sessions"} · all
                        projects
                    </span>
                    {view.turnCount > 0 ? (
                        <span
                            data-cockpit-turn-count
                            className="inline-flex h-[22px] items-center gap-1.5 rounded-[6px] bg-askingbg px-[9px] text-[12.5px] font-semibold text-warning"
                        >
                            <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                            <TickNumber value={view.turnCount} /> on your turn
                        </span>
                    ) : null}
                    <ZoomEscHint zoomed={zoomed} count={sessions.length} />
                    <span className="flex-1" />
                    {changed ? (
                        <button
                            type="button"
                            data-cockpit-reset-layout
                            onClick={() => resetLayout(sessions.length, narrow)}
                            className="h-6 cursor-pointer whitespace-nowrap rounded-[6px] border border-edge-mid px-[9px] text-[12px] text-ink-mid hover:text-secondary"
                        >
                            Reset layout
                        </button>
                    ) : null}
                    <HubLink model={model} />
                </header>

                <LayoutGroup>
                    <div className="relative flex min-h-0 flex-1 flex-col">
                        {empty ? (
                            <CockpitEmptyState onNewAgent={() => globalStore.set(model.newAgentOpenAtom, true)} />
                        ) : !seeded ? (
                            <CockpitGridSkeleton />
                        ) : null}
                        <div className="flex min-h-0 flex-1 px-[22px]">
                            <CockpitBoard
                                sessions={sessions}
                                narrow={narrow}
                                now={now}
                                cursorId={cursorId}
                                zoomedId={zoomed ? zoomId : null}
                                zoomBody={
                                    zoomed ? (
                                        <CockpitZoom model={model} agent={zoomedSession.agent} tab={zoomTab} />
                                    ) : null
                                }
                                onSelect={setCursorId}
                                onZoom={zoom}
                                onUnzoom={unzoom}
                                onOpenTab={openTab}
                            />
                        </div>
                    </div>

                    <div
                        data-cockpit-idle
                        className="flex min-w-0 flex-none items-center gap-2.5 px-[22px] pb-4 pt-3 text-[12.5px]"
                    >
                        <span className="font-semibold text-ink-mid">Idle</span>
                        <span data-idle-count className="font-mono text-[11px] text-muted">
                            <TickNumber value={view.idle.length} />
                        </span>
                        <div className="flex min-w-0 gap-1.5 overflow-hidden">
                            <AnimatePresence initial={false} mode="popLayout">
                                {view.idle.map((s) => (
                                    <motion.button
                                        key={s.agent.id}
                                        layout
                                        variants={ambientEnterExit(reduce)}
                                        transition={ambientSlideOf(reduce)}
                                        initial="initial"
                                        animate="animate"
                                        exit="exit"
                                        type="button"
                                        tabIndex={-1}
                                        data-idle-name={s.agent.id}
                                        data-cockpit-stop={s.agent.id}
                                        onClick={() => zoomIdle(s.agent.id)}
                                        className="relative inline-flex h-6 flex-none cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-border bg-surface px-[9px] text-ink-mid hover:text-secondary"
                                    >
                                        {cursorId === s.agent.id ? <SelectionRing className="rounded-[6px]" /> : null}
                                        <RuntimeGlyph provider={s.agent.agent} className="text-[11px]" />
                                        <span>{sessionName(s)}</span>
                                    </motion.button>
                                ))}
                            </AnimatePresence>
                        </div>
                        {view.idle.length === 0 ? <span className="text-muted">Nothing idle</span> : null}
                    </div>
                </LayoutGroup>
            </div>
        </div>
    );
}

// the header's way to the runs: how many are live and how many wait on you; a click lands on Hub
function HubLink({ model }: { model: AgentsViewModel }) {
    const { live, waits } = useAtomValue(hubRunCountsAtomFor(model));
    return (
        <button
            type="button"
            data-cockpit-hub-link
            data-hub-live={live}
            data-hub-waits={waits}
            onClick={() => landOn(model.surfaceAtom, "jarvis")}
            className="inline-flex h-6 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-edge-mid px-[9px] text-[12px] text-ink-mid hover:text-secondary"
        >
            <span>Runs in Hub:</span>
            <span>
                <TickNumber value={live} /> live
            </span>
            {waits > 0 ? (
                <>
                    <span className="text-ink-faint">·</span>
                    <span className="font-semibold text-warning">
                        <TickNumber value={waits} /> wait on you
                    </span>
                </>
            ) : null}
            <ArrowUpRight size={12} aria-hidden />
        </button>
    );
}

// thumbnail-shaped placeholders in the grid's own gutters, so the first thumbnails land where the skeleton was
function CockpitGridSkeleton() {
    return (
        <div aria-hidden="true" className="absolute inset-0 z-[1] grid grid-cols-3 grid-rows-2 gap-3.5 px-[22px]">
            {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="min-h-0 rounded-[10px]" />
            ))}
        </div>
    );
}
