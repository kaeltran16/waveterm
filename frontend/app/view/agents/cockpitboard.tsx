// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Cockpit's Span board: every session's tile at its rectangle on the session count's grid, as shares of the
// board with the gap between them. The layout is the count's remembered one or its seed (cockpitlayoutstore.ts); a
// session starting or ending moves the board to the new count's grid, its tile entering (moment 1) or leaving
// (moment 2) while the rest settle. The selection belongs to the surface, which passes it in.

import { useAtomValue } from "jotai";
import { AnimatePresence } from "motion/react";
import type { CSSProperties } from "react";
import { gridOf, TILE_GAP_PX, type Cell, type Grid } from "./cockpitlayoutmodel";
import { cockpitLayoutsAtom, currentLayout } from "./cockpitlayoutstore";
import type { CockpitSession } from "./cockpitsessionmodel";
import { CockpitThumbnail } from "./cockpitthumbnail";

// n cells of total along the board, each cell's share carrying one gap; a size drops the gap after its last cell
const along = (n: number, total: number) => `calc((100% + ${TILE_GAP_PX}px) * ${n} / ${total})`;
const sized = (n: number, total: number) => `calc((100% + ${TILE_GAP_PX}px) * ${n} / ${total} - ${TILE_GAP_PX}px)`;

export function tileBox(t: Cell, g: Grid): CSSProperties {
    return { left: along(t.x, g.c), top: along(t.y, g.r), width: sized(t.w, g.c), height: sized(t.h, g.r) };
}

export function CockpitBoard({
    sessions,
    narrow,
    now,
    cursorId,
    onSelect,
    onZoom,
}: {
    // in the anchored order: a session's index is its slot
    sessions: CockpitSession[];
    narrow: boolean;
    now: number;
    cursorId: string | undefined;
    onSelect: (agentId: string) => void;
    onZoom: (agentId: string) => void;
}) {
    const layouts = useAtomValue(cockpitLayoutsAtom);
    const grid = gridOf(sessions.length, narrow);
    const layout = currentLayout(sessions.length, narrow, layouts);
    return (
        <div data-cockpit-board data-grid={`${grid.c}x${grid.r}`} className="relative min-h-0 min-w-0 flex-1">
            <AnimatePresence initial={false}>
                {sessions.map((s, slot) => (
                    <CockpitThumbnail
                        key={s.agent.id}
                        session={s}
                        slot={slot}
                        rect={layout[slot]}
                        box={tileBox(layout[slot], grid)}
                        selected={cursorId === s.agent.id}
                        now={now}
                        onClick={() => onSelect(s.agent.id)}
                        onDoubleClick={() => onZoom(s.agent.id)}
                    />
                ))}
            </AnimatePresence>
        </div>
    );
}
