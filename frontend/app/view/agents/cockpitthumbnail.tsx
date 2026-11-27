// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A Cockpit thumbnail: a session's header (name, state chip, age), the last turn of its transcript and a one-line
// footer naming the run a zoom would show first. Read-only: every reply and answer goes through the zoomed view.
// The board places it (cockpitboard.tsx); it settles to each new rectangle and shakes when its slot is nudged.

import { CrossFade } from "@/app/element/crossfade";
import { useChangeFlash, useSettle } from "@/app/element/motionhooks";
import {
    cardVariants,
    changeFlashClass,
    errorNudge,
    indicatorSlide,
    settleClass,
    tileSettle,
    tileSettleClass,
} from "@/app/element/motiontokens";
import { cn } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import { motion, useAnimationControls } from "motion/react";
import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { entriesToShow } from "./agentrowmodel";
import { displayAgeMs, formatAge } from "./agentsviewmodel";
import type { Cell } from "./cockpitlayoutmodel";
import { tileNudgesAtom } from "./cockpitlayoutstore";
import {
    defaultRun,
    lastTurnEntries,
    runLineFace,
    runStage,
    type CockpitSession,
    type RunLineTone,
    type SessionState,
} from "./cockpitsessionmodel";
import { runWaitAtom } from "./cockpitsessionstore";
import { entriesAtomFor } from "./livetranscriptatoms";
import { NarrationTimeline } from "./narrationtimeline";
import { runTitle } from "./runlineage";
import { runDigestsAtom } from "./runlineagestore";
import { runtimeMeta } from "./runtimemeta";

// the newest rows of the last turn a thumbnail draws
export const THUMB_ROWS = 8;

// shared by the thumbnails and the Idle line, so the ring slides between any two stops
export const RING_LAYOUT_ID = "cockpit-ring";

const STATE_FACE: Record<SessionState, { label: string; chip: string; dot: string; edge: string }> = {
    asks: {
        label: "Asks you",
        chip: "border-warning bg-warning text-on-warning",
        dot: "bg-on-warning",
        edge: "border-warning/45",
    },
    turn: {
        label: "Your turn",
        chip: "border-warning/45 bg-askingbg text-warning",
        dot: "bg-warning",
        edge: "border-warning/45",
    },
    watching: {
        label: "Watching",
        chip: "border-edge-mid bg-pill text-ink-mid",
        dot: "border-[1.5px] border-ink-mid",
        edge: "border-edge-mid",
    },
    working: {
        label: "Working",
        chip: "border-transparent bg-success/10 text-success",
        dot: "bg-success",
        edge: "border-edge-mid",
    },
};

const TONE_TEXT: Record<RunLineTone, string> = {
    yours: "font-semibold text-warning",
    conductor: "text-muted",
    live: "text-ink-mid",
    failed: "text-error",
    done: "text-muted",
};

// the selection ring: one element that slides from stop to stop (moment 9)
export function SelectionRing({ className }: { className?: string }) {
    return (
        <motion.span
            layoutId={RING_LAYOUT_ID}
            transition={indicatorSlide}
            data-cockpit-ring
            aria-hidden
            className={cn("pointer-events-none absolute inset-0 rounded-[10px] border border-accent", className)}
        />
    );
}

// a session's state; small drops the dot (the zoom's filmstrip)
export function StateChip({ state, small }: { state: SessionState; small?: boolean }) {
    const face = STATE_FACE[state];
    return (
        <CrossFade swapKey={state} className="shrink-0">
            <span
                data-state-chip={state}
                className={cn(
                    "inline-flex items-center gap-[5px] rounded-[5px] border font-semibold",
                    small ? "h-[17px] px-[5px] text-[10.5px]" : "h-5 px-[7px] text-[11.5px]",
                    face.chip
                )}
            >
                {small ? null : <span className={cn("h-1.5 w-1.5 rounded-full", face.dot)} />}
                {face.label}
            </span>
        </CrossFade>
    );
}

// the footer's run: how many runs the session lists, the run's title, and its stage or what its wait needs and whose
function FooterRunLine({ run, count, now }: { run: Run; count: number; now: number }) {
    const wait = useAtomValue(runWaitAtom(run.id));
    const digest = useAtomValue(runDigestsAtom)[run.id];
    const face = runLineFace(run, runStage(run, digest, now), wait);
    const yours = face.tone === "yours";
    // a wait turning yours is the one change that must catch the eye (moment 14); landing settles once (moment 4)
    const flashing = useChangeFlash(yours) && yours;
    const settling = useSettle(run.status === "done");
    return (
        <div
            data-run-line={run.id}
            data-run-tone={face.tone}
            className={cn(
                "flex min-w-0 items-center rounded-[6px] whitespace-nowrap",
                flashing && changeFlashClass,
                settling && settleClass
            )}
        >
            <span className="min-w-0 truncate">
                {count} {count === 1 ? "run" : "runs"}: {runTitle(run, undefined)}
            </span>
            <span className="shrink-0">&nbsp;(</span>
            <CrossFade swapKey={face.text} className={cn("shrink-0", TONE_TEXT[face.tone])}>
                <span data-run-line-text>{face.text}</span>
            </CrossFade>
            <span className="shrink-0">)</span>
        </div>
    );
}

function ThumbFooter({ runs, now }: { runs: Run[]; now: number }) {
    const runsKey = runs.map((r) => r.id).join(",");
    const waitsAtom = useMemo(
        () => atom((get) => Object.fromEntries(runs.map((r) => [r.id, get(runWaitAtom(r.id))]))),
        [runsKey]
    );
    const run = defaultRun(runs, useAtomValue(waitsAtom));
    return (
        <div
            data-thumb-footer
            className="flex-none border-t border-border px-[11px] pb-2 pt-[7px] text-[12px] text-muted"
        >
            {run != null ? (
                <FooterRunLine run={run} count={runs.length} now={now} />
            ) : (
                <span data-thumb-no-runs className="block truncate">
                    No runs today
                </span>
            )}
        </div>
    );
}

// plays errorNudge (moment 13) each time the slot's nudge count rises; a tile that only changed slot stays still
function useTileNudge(slot: number) {
    const count = useAtomValue(tileNudgesAtom)[slot] ?? 0;
    const controls = useAnimationControls();
    const seen = useRef({ slot, count });
    useEffect(() => {
        const was = seen.current;
        seen.current = { slot, count };
        if (was.slot === slot && count > was.count) {
            void controls.start("animate");
        }
    }, [slot, count]);
    return controls;
}

export function CockpitThumbnail({
    session,
    slot,
    rect,
    box,
    selected,
    now,
    onClick,
    onDoubleClick,
}: {
    session: CockpitSession;
    slot: number;
    // the settled rectangle, in cells, and where the board draws it
    rect: Cell;
    box: CSSProperties;
    selected: boolean;
    now: number;
    onClick: () => void;
    onDoubleClick: () => void;
}) {
    const { agent, state, runs } = session;
    const live = useAtomValue(entriesAtomFor(agent.id));
    const entries = lastTurnEntries(entriesToShow(live, agent.previousInfo), THUMB_ROWS);
    const face = STATE_FACE[state];
    const nudge = useTileNudge(slot);
    return (
        <motion.div
            variants={cardVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            data-cockpit-thumb={agent.id}
            data-cockpit-stop={agent.id}
            data-thumb-state={state}
            data-thumb-selected={selected ? "" : undefined}
            data-tile-slot={slot}
            data-tile-rect={`${rect.x},${rect.y},${rect.w},${rect.h}`}
            onClick={onClick}
            onDoubleClick={onDoubleClick}
            style={{ ...box, ...tileSettle }}
            className={cn("absolute cursor-pointer", tileSettleClass)}
        >
            {/* the face is its own layer, so the nudge's x never meets the entrance's scale; its own controls keep
                the shell's variant labels from playing the nudge on mount */}
            <motion.div
                variants={errorNudge}
                initial={false}
                animate={nudge}
                className={cn(
                    "relative flex h-full min-h-0 flex-col overflow-hidden rounded-[10px] border bg-surface-raised",
                    face.edge
                )}
            >
                {selected ? <SelectionRing /> : null}
                <div className="flex flex-none items-center gap-2 border-b border-border px-[11px] py-2">
                    <span
                        className={cn(
                            "h-[7px] w-[7px] shrink-0 rounded-full bg-current",
                            runtimeMeta(agent.agent).text
                        )}
                    />
                    <span
                        data-thumb-name
                        title={agent.project}
                        className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-primary"
                    >
                        {agent.name}
                    </span>
                    <StateChip state={state} />
                    <span className="shrink-0 font-mono text-[11px] text-muted">
                        {formatAge(displayAgeMs(agent, now))}
                    </span>
                </div>
                <div
                    data-thumb-transcript
                    className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden bg-background px-3.5 pb-2.5 pt-1 [mask-image:linear-gradient(to_bottom,transparent_0,black_36px)]"
                >
                    {entries.length > 0 ? (
                        <NarrationTimeline entries={entries} active={state === "working"} compact still />
                    ) : null}
                </div>
                <ThumbFooter runs={runs} now={now} />
            </motion.div>
        </motion.div>
    );
}
