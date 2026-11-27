// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Cockpit: every session you talk to as a read-only tile on the Span board (cockpitboard.tsx) in its anchored
// slot, and the Idle line of dismissed and quiet sessions. Runs stay in Hub: the header links there with its counts.
// What each session is, its runs and whose each run's wait is come from the shell (cockpitsessionstore.ts); the
// board's layout from cockpitlayoutstore.ts, the arrow path across it from cockpitgridmodel.ts. Every project shows,
// whatever the app bar's scope. Space zooms a session: the zoomed view (cockpitzoom.tsx) lies over the board, which
// stays mounted under it so Esc lands back on the same thumbnail.

import { cardVariants } from "@/app/element/motiontokens";
import { Skeleton } from "@/app/element/skeleton";
import { TickNumber } from "@/app/element/ticknumber";
import { globalStore } from "@/app/store/jotaiStore";
import { buildCockpitBindings } from "@/app/store/keybindings/bindings";
import { focusClaimed } from "@/app/store/keybindings/dispatcher";
import { useKeybindings } from "@/app/store/keybindings/store";
import * as WOS from "@/app/store/wos";
import { landOn } from "@/app/view/jarvis/returnsurface";
import { atom, useAtomValue } from "jotai";
import { AnimatePresence, LayoutGroup, MotionConfig, motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { AgentsViewModel } from "./agents";
import { CockpitBoard } from "./cockpitboard";
import { CockpitEmptyState } from "./cockpitemptystate";
import { anchoredSessions, resolveCursor, type GridPath, type GridTrail } from "./cockpitgridmodel";
import { gridOf, sameLayout, seedLayout, stepSize } from "./cockpitlayoutmodel";
import { cockpitLayoutsAtom, currentLayout, nudgeTile, resetLayout, setLayout } from "./cockpitlayoutstore";
import {
    cockpitViewAtomFor,
    cockpitZoomAtom,
    dismissSession,
    hubRunCountsAtomFor,
    undismissSession,
} from "./cockpitsessionstore";
import { SelectionRing } from "./cockpitthumbnail";
import { CockpitZoom } from "./cockpitzoom";
import { ensurePreviousInfo, rosterSeededAtom } from "./liveagents";
import type { RunInfo } from "./runlineage";
import { useRunDigests } from "./runlineagestore";
import { useCockpitKeyboard } from "./usecockpitkeyboard";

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

export function CockpitSurface({ model }: { model: AgentsViewModel }) {
    const view = useAtomValue(cockpitViewAtomFor(model));
    const now = useAtomValue(model.structuralNowAtom);
    const seeded = useAtomValue(rosterSeededAtom);
    const roster = useAtomValue(model.agentsAtom);
    const zoomId = useAtomValue(cockpitZoomAtom);
    const zoomed = zoomId != null && [...view.sessions, ...view.idle].some((s) => s.agent.id === zoomId);

    const order = useAtomValue(model.orderAtom);
    const anchored = anchoredSessions(order, view.sessions);
    const sessions = anchored.sessions;
    const orderKey = anchored.order.join(",");
    useEffect(() => {
        if (globalStore.get(model.orderAtom).join(",") !== orderKey) {
            globalStore.set(model.orderAtom, anchored.order);
        }
    }, [orderKey]);

    // an asking session's ask leads its first paint until its live stream lands
    const askingKey = sessions
        .filter((s) => s.state === "asks")
        .map((s) => s.agent.id)
        .join(",");
    useEffect(() => {
        for (const s of sessions) {
            if (s.state === "asks" && s.agent.transcriptPath) {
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

    // a filmstrip hop moves the grid's cursor with it, so Esc lands on the last zoomed session
    useEffect(() => {
        if (zoomId != null) {
            setCursorId(zoomId);
        }
    }, [zoomId]);
    // a zoomed session that leaves the roster returns to the grid
    useEffect(() => {
        if (zoomId != null && seeded && !zoomed) {
            globalStore.set(cockpitZoomAtom, null);
        }
    }, [zoomId, seeded, zoomed]);

    const zoomLayerRef = useRef<HTMLDivElement>(null);
    // the zoomed view leaving takes focus with it when focus was inside, which would leave the grid's keys dead
    useEffect(() => {
        const active = document.activeElement;
        if (zoomId == null && (active === document.body || zoomLayerRef.current?.contains(active))) {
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
        zoomed: zoomId != null,
        setCursorId,
        trailRef,
        zoom,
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

    return (
        <MotionConfig reducedMotion="user">
            <div
                ref={containerRef}
                data-cockpit-surface
                data-focus-home
                tabIndex={0}
                onKeyDown={onKeyDown}
                className="relative flex h-full w-full flex-col bg-background text-secondary outline-none"
            >
                {/* under the zoomed view the grid stays laid out, so Esc finds its thumbnail where it was */}
                <div inert={zoomId != null} className="flex min-h-0 flex-1 flex-col">
                    <header className="flex h-[50px] flex-none items-center gap-3 px-[22px]">
                        <h1 className="text-[15px] font-semibold text-primary">Cockpit</h1>
                        <span data-cockpit-session-count className="text-[12.5px] text-muted">
                            <TickNumber value={sessions.length} /> {sessions.length === 1 ? "session" : "sessions"} ·
                            all projects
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
                                    onSelect={setCursorId}
                                    onZoom={zoom}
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
                            <div className="flex min-w-0 gap-1 overflow-hidden">
                                <AnimatePresence initial={false} mode="popLayout">
                                    {view.idle.map((s) => (
                                        <motion.button
                                            key={s.agent.id}
                                            layout
                                            variants={cardVariants}
                                            initial="initial"
                                            animate="animate"
                                            exit="exit"
                                            type="button"
                                            tabIndex={-1}
                                            data-idle-name={s.agent.id}
                                            data-cockpit-stop={s.agent.id}
                                            onClick={() => zoomIdle(s.agent.id)}
                                            className="relative flex-none cursor-pointer rounded-[6px] border border-transparent px-[7px] py-0.5 text-muted hover:text-secondary"
                                        >
                                            {cursorId === s.agent.id ? (
                                                <SelectionRing className="rounded-[6px]" />
                                            ) : null}
                                            {s.agent.name}
                                        </motion.button>
                                    ))}
                                </AnimatePresence>
                            </div>
                            {view.idle.length === 0 ? <span className="text-muted">Nothing idle</span> : null}
                        </div>
                    </LayoutGroup>
                </div>

                <AnimatePresence>
                    {zoomed ? (
                        // Moment 1, scaled from the zoomed thumbnail, and back toward it on Esc. Not the frame morph
                        // (17): measured over CDP, the return dropped 3-5 frames against this one's 1-2.
                        <motion.div
                            key="zoom"
                            ref={zoomLayerRef}
                            variants={cardVariants}
                            initial="initial"
                            animate="animate"
                            exit="exit"
                            style={{ transformOrigin: thumbnailCenter(containerRef.current, zoomId) }}
                            className="absolute inset-0 z-10 flex"
                        >
                            <CockpitZoom
                                model={model}
                                agentId={zoomId}
                                onBack={() => globalStore.set(cockpitZoomAtom, null)}
                            />
                        </motion.div>
                    ) : null}
                </AnimatePresence>
            </div>
        </MotionConfig>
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
            className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-[12px] text-ink-mid hover:text-secondary"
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
        </button>
    );
}

// where a thumbnail's center sits in the surface, so the zoom grows out of it; a hop re-reads it, so Esc shrinks
// toward the thumbnail it lands on
function thumbnailCenter(container: HTMLElement | null, agentId: string): string {
    const thumb = document.querySelector(`[data-cockpit-thumb="${CSS.escape(agentId)}"]`)?.getBoundingClientRect();
    const box = container?.getBoundingClientRect();
    if (thumb == null || box == null) {
        return "50% 50%";
    }
    return `${thumb.left + thumb.width / 2 - box.left}px ${thumb.top + thumb.height / 2 - box.top}px`;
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
