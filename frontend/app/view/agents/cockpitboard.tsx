// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Cockpit's Span board: every session's tile at its rectangle on the session count's grid, as shares of the
// board with the gap between them. The layout is the count's remembered one or its seed (cockpitlayoutstore.ts); a
// session starting or ending moves the board to the new count's grid, its tile fading in or out while the rest
// settle, all on Ambient (moment 18). The selection belongs to the surface, which passes it in. With two or more
// sessions each tile can be dragged (usetiledrag.ts): while a drag is on the grid's cells show, and a dashed target
// marks where the dragged tile lands. A zoom happens in the board: the zoomed tile takes the whole board, showing the
// zoomed view's body, while the others fade out; nothing drags until it returns.

import { errorNudge, morphTransition, tileSettle, tileSettleClass } from "@/app/element/motiontokens";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import { AnimatePresence, motion, useAnimationControls } from "motion/react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { AgentsViewModel } from "./agents";
import { fitsGrid, gridOf, TILE_GAP_PX, type Box, type Cell, type Grid } from "./cockpitlayoutmodel";
import { cockpitLayoutsAtom, currentLayout } from "./cockpitlayoutstore";
import type { CockpitSession } from "./cockpitsessionmodel";
import { CockpitThumbnail, type TileActs } from "./cockpitthumbnail";
import { useTileDrag, type TileDrag } from "./usetiledrag";
import type { WorkspaceTab } from "./workspacemodel";

// n cells of total along the board, each cell's share carrying one gap; a size drops the gap after its last cell
const along = (n: number, total: number) => `calc((100% + ${TILE_GAP_PX}px) * ${n} / ${total})`;
const sized = (n: number, total: number) => `calc((100% + ${TILE_GAP_PX}px) * ${n} / ${total} - ${TILE_GAP_PX}px)`;

export function tileBox(t: Cell, g: Grid): CSSProperties {
    return { left: along(t.x, g.c), top: along(t.y, g.r), width: sized(t.w, g.c), height: sized(t.h, g.r) };
}

const pxBox = (b: Box): CSSProperties => ({ left: b.l, top: b.t, width: b.r - b.l, height: b.b - b.t });
const BOARD_BOX: CSSProperties = { left: 0, top: 0, width: "100%", height: "100%" };

// the longest a zoom waits for its body to settle before the morph plays anyway
const ZOOM_SETTLE_CAP_MS = morphTransition.duration * 1000;

// the zoom the morph plays for (the tile growing, the others fading): set once the zoomed body's mount and its
// follow-ups (the pane's tabs, the transcript's measuring) have run, so a long transcript costs a pause before the
// morph rather than frames inside it; the way back starts at once
function useSettledZoom(zoomedId: string | null): string | null {
    const [settled, setSettled] = useState<string | null>(null);
    useEffect(() => {
        if (zoomedId == null) {
            setSettled(null);
            return;
        }
        const id = requestIdleCallback(() => setSettled(zoomedId), { timeout: ZOOM_SETTLE_CAP_MS });
        return () => cancelIdleCallback(id);
    }, [zoomedId]);
    return zoomedId != null && settled === zoomedId ? zoomedId : null;
}

export function CockpitBoard({
    model,
    sessions,
    narrow,
    now,
    cursorId,
    zoomedId,
    zoomBody,
    onSelect,
    onZoom,
    onUnzoom,
    onOpenTab,
}: {
    model: AgentsViewModel;
    // in the anchored order: a session's index is its slot
    sessions: CockpitSession[];
    narrow: boolean;
    now: number;
    cursorId: string | undefined;
    // the zoomed session, on the board, and the zoomed view's body it shows
    zoomedId: string | null;
    zoomBody: ReactNode;
    onSelect: (agentId: string) => void;
    onZoom: (agentId: string) => void;
    onUnzoom: () => void;
    // zooms a session with that workspace tab showing
    onOpenTab: (agentId: string, tab: WorkspaceTab) => void;
}) {
    const layouts = useAtomValue(cockpitLayoutsAtom);
    const grid = gridOf(sessions.length, narrow);
    const layout = currentLayout(sessions.length, narrow, layouts);
    const boardRef = useRef<HTMLDivElement>(null);
    const { drag: held, raised, grab, clickGuarded } = useTileDrag({ boardRef, n: sessions.length, narrow, layout });
    // a session joining or leaving mid-drag redraws before the drag is dropped: its stale layout is never drawn
    const drag = held != null && fitsGrid(held.layout, sessions.length, grid) ? held : null;
    const shown = drag?.layout ?? layout;
    const draggable = sessions.length > 1 && zoomedId == null;
    const morphId = useSettledZoom(zoomedId);
    // the tiles are memoized: their handlers reach this render's drag and callbacks through a ref
    const latest = useRef({ grab, clickGuarded, onSelect, onZoom, onUnzoom, onOpenTab });
    latest.current = { grab, clickGuarded, onSelect, onZoom, onUnzoom, onOpenTab };
    const acts = useMemo<TileActs>(
        () => ({
            select: (agentId) => {
                if (!latest.current.clickGuarded()) {
                    latest.current.onSelect(agentId);
                }
            },
            doubleClick: (agentId, zoomed) => {
                const l = latest.current;
                if (l.clickGuarded()) {
                    return;
                }
                if (zoomed) {
                    l.onUnzoom();
                } else {
                    l.onZoom(agentId);
                }
            },
            grab: (slot, agentId, how, e) => {
                latest.current.onSelect(agentId);
                latest.current.grab(slot, how, e);
            },
            openTab: (agentId, tab) => latest.current.onOpenTab(agentId, tab),
        }),
        []
    );
    return (
        <div
            ref={boardRef}
            data-cockpit-board
            data-grid={`${grid.c}x${grid.r}`}
            className="relative min-h-0 min-w-0 flex-1 [container-type:size]"
        >
            {drag ? <SnapCells grid={grid} /> : null}
            <AnimatePresence initial={false}>
                {sessions.map((s, slot) => {
                    const dragging = drag?.slot === slot;
                    const zoomed = zoomedId === s.agent.id;
                    return (
                        <CockpitThumbnail
                            key={s.agent.id}
                            model={model}
                            session={s}
                            slot={slot}
                            rect={shown[slot]}
                            box={
                                dragging
                                    ? pxBox(drag.live)
                                    : morphId === s.agent.id
                                      ? BOARD_BOX
                                      : tileBox(shown[slot], grid)
                            }
                            dragging={dragging}
                            raised={raised === slot}
                            selected={cursorId === s.agent.id}
                            zoomed={zoomed}
                            hidden={morphId != null && !zoomed}
                            zoomBody={zoomed ? zoomBody : null}
                            now={now}
                            draggable={draggable}
                            acts={acts}
                        />
                    );
                })}
            </AnimatePresence>
            {drag ? <SnapTarget drag={drag} grid={grid} /> : null}
        </div>
    );
}

// every cell of the grid as a faint outline under the tiles, so the cells no tile covers show
function SnapCells({ grid }: { grid: Grid }) {
    return (
        <div aria-hidden className="pointer-events-none absolute inset-0">
            {Array.from({ length: grid.c * grid.r }, (_, i) => (
                <div
                    key={i}
                    data-snap-cell
                    style={tileBox({ x: i % grid.c, y: Math.floor(i / grid.c), w: 1, h: 1 }, grid)}
                    className="absolute rounded-[10px] border border-dashed border-edge-strong"
                />
            ))}
        </div>
    );
}

// where the dragged tile lands, with its size in cells; warning-amber while the request is refused, nudging once
// for each newly refused one (moment 13)
function SnapTarget({ drag, grid }: { drag: TileDrag; grid: Grid }) {
    const nudge = useAnimationControls();
    useEffect(() => {
        if (drag.refusals > 0) {
            void nudge.start("animate");
        }
    }, [drag.refusals]);
    return (
        <div
            aria-hidden
            data-snap-target
            data-snap-refused={drag.refused ? "" : undefined}
            style={{ ...tileBox(drag.target, grid), ...tileSettle }}
            className={cn("pointer-events-none absolute z-[3]", tileSettleClass)}
        >
            <motion.div
                variants={errorNudge}
                initial={false}
                animate={nudge}
                className={cn(
                    "flex h-full w-full items-center justify-center rounded-[10px] border-[1.5px] border-dashed",
                    drag.refused ? "border-warning bg-warning/[0.06]" : "border-accent bg-accent/[0.06]"
                )}
            >
                <span
                    data-snap-chip
                    className={cn(
                        "rounded-[5px] border bg-surface-raised px-[7px] py-0.5 font-mono text-[11.5px] font-semibold",
                        drag.refused ? "border-warning text-warning" : "border-accent text-accent"
                    )}
                >
                    {drag.target.w} × {drag.target.h}
                </span>
            </motion.div>
        </div>
    );
}
