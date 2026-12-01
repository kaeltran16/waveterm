// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A Cockpit thumbnail: a session's header (name, state chip, age), the last turn of its transcript and a one-line
// footer naming the run a zoom would show first. Read-only: every reply and answer goes through the zoomed view.
// The board places it (cockpitboard.tsx); it settles to each new rectangle and shakes when its slot is nudged. With
// onGrab its four edges, its corner grip and its header start a drag (usetiledrag.ts). Zoomed, it morphs to the whole
// board (moment 17) and its body cross-fades to the zoomed view's; under another tile's zoom it fades out.

import { CrossFade } from "@/app/element/crossfade";
import { useChangeFlash, useSettle } from "@/app/element/motionhooks";
import {
    cardVariants,
    changeFlashClass,
    easeFluidCss,
    errorNudge,
    indicatorSlide,
    morphTransition,
    reorderLift,
    settleClass,
    tileSettle,
    tileSettleClass,
} from "@/app/element/motiontokens";
import { cn, jsonDeepEqual } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import { AnimatePresence, motion, useAnimationControls, type Variants } from "motion/react";
import {
    memo,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type CSSProperties,
    type PointerEvent,
    type ReactNode,
} from "react";
import { entriesToShow } from "./agentrowmodel";
import { displayAgeMs, formatAge } from "./agentsviewmodel";
import type { Cell, Side } from "./cockpitlayoutmodel";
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
import type { Grab } from "./usetiledrag";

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

// the zoom's morph (moment 17) as CSS, since a tile's box is a calc() of the board's
const tileMorph = { transitionDuration: `${morphTransition.duration}s`, transitionTimingFunction: easeFluidCss };
// moment 1 in and 2 out, and faded on the morph's timing while another tile is zoomed
const tileVariants: Variants = { ...cardVariants, hidden: { opacity: 0, scale: 1, transition: morphTransition } };
// the body's cross-fade runs with the morph, so the zoomed view arrives as the tile reaches the board's edges
const bodyFade: Variants = {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: morphTransition },
    exit: { opacity: 0, transition: morphTransition },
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

// a session's state
function StateChip({ state }: { state: SessionState }) {
    const face = STATE_FACE[state];
    return (
        <CrossFade swapKey={state} className="shrink-0">
            <span
                data-state-chip={state}
                className={cn(
                    "inline-flex h-5 items-center gap-[5px] rounded-[5px] border px-[7px] text-[11.5px] font-semibold",
                    face.chip
                )}
            >
                <span className={cn("h-1.5 w-1.5 rounded-full", face.dot)} />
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
            className="flex-none border-t border-border pb-2 pl-[11px] pr-[30px] pt-[7px] text-[12px] text-muted"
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

// the prototype's edge handles: each inset from the corners, the right and bottom ones clear of the grip
const EDGES: { side: Side; className: string }[] = [
    { side: "l", className: "left-0 top-3 bottom-3 w-2 cursor-ew-resize" },
    { side: "r", className: "right-0 top-3 bottom-[26px] w-2 cursor-ew-resize" },
    { side: "t", className: "top-0 left-3 right-3 h-1.5 cursor-ns-resize" },
    { side: "b", className: "bottom-0 left-3 right-[26px] h-2 cursor-ns-resize" },
];
const CORNER: Side[] = ["r", "b"];

function DragHandles({ onGrab }: { onGrab: (how: Grab, e: PointerEvent<HTMLElement>) => void }) {
    return (
        <>
            {EDGES.map(({ side, className }) => (
                <span
                    key={side}
                    aria-hidden
                    data-tile-edge={side}
                    onPointerDown={(e) => onGrab([side], e)}
                    className={cn("absolute z-[1] touch-none rounded-[3px] hover:bg-accent/35", className)}
                />
            ))}
            <span
                role="button"
                aria-label="Resize this tile"
                title="Drag to resize width and height"
                data-tile-grip
                onPointerDown={(e) => onGrab(CORNER, e)}
                className="absolute bottom-[3px] right-[3px] z-[1] flex h-5 w-5 cursor-nwse-resize touch-none items-center justify-center text-ink-faint hover:text-accent"
            >
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                    <path
                        d="M9 1L1 9M9 5L5 9"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                    />
                </svg>
            </span>
        </>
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

// The box a morphing tile draws: a new one lands two frames after the commit that asked for it, in a commit of this
// tile alone. A CSS transition starts at its frame's time, so the work of a zoom's own commit (the body mounting or
// leaving, the board re-rendering) would otherwise eat the morph's first, steepest frames. Off a morph it is the box.
function useMorphBox(box: CSSProperties, morphing: boolean): CSSProperties {
    const shown = useRef(box);
    if (!morphing) {
        shown.current = box;
    }
    const [, redraw] = useState(0);
    const key = JSON.stringify(box);
    useEffect(() => {
        if (!morphing || JSON.stringify(shown.current) === key) {
            return;
        }
        let second = 0;
        const first = requestAnimationFrame(() => {
            second = requestAnimationFrame(() => {
                shown.current = box;
                redraw((n) => n + 1);
            });
        });
        return () => {
            cancelAnimationFrame(first);
            cancelAnimationFrame(second);
        };
    }, [key, morphing]);
    return shown.current;
}

// a tile's handlers, stable across the board's renders, so a change to one session re-renders that tile alone
export interface TileActs {
    select: (agentId: string) => void;
    // zoomed, only from the header: a double-click in the body selects text
    doubleClick: (agentId: string, zoomed: boolean) => void;
    grab: (slot: number, agentId: string, how: Grab, e: PointerEvent<HTMLElement>) => void;
}

// the board builds box and rect afresh each render, so they compare by content
function sameTileProps(a: TileProps, b: TileProps): boolean {
    return (Object.keys(b) as (keyof TileProps)[]).every((k) =>
        k === "box" || k === "rect" ? jsonDeepEqual(a[k], b[k]) : Object.is(a[k], b[k])
    );
}

export const CockpitThumbnail = memo(CockpitThumbnailInner, sameTileProps);

interface TileProps {
    session: CockpitSession;
    slot: number;
    // the settled rectangle, in cells, and where the board draws it
    rect: Cell;
    box: CSSProperties;
    // following the pointer: un-eased, lifted
    dragging: boolean;
    // on the layer over the other tiles (the dragged one and, after, the last dragged), so its lift's shadow fades
    // above them
    raised: boolean;
    selected: boolean;
    // this tile fills the board, showing zoomBody; hidden: another tile does
    zoomed: boolean;
    hidden: boolean;
    zoomBody: ReactNode;
    now: number;
    // the tile drags; not with one session
    draggable: boolean;
    acts: TileActs;
}

function CockpitThumbnailInner({
    session,
    slot,
    rect,
    box,
    dragging,
    raised,
    selected,
    zoomed,
    hidden,
    zoomBody,
    now,
    draggable,
    acts,
}: TileProps) {
    const { agent, state, runs } = session;
    const onGrab = draggable
        ? (how: Grab, e: PointerEvent<HTMLElement>) => acts.grab(slot, agent.id, how, e)
        : undefined;
    const live = useAtomValue(entriesAtomFor(agent.id));
    const entries = lastTurnEntries(entriesToShow(live, agent.previousInfo), THUMB_ROWS);
    const face = STATE_FACE[state];
    const nudge = useTileNudge(slot);
    // the morph's timing holds from the zoom until the way back has landed
    const [morphing, setMorphing] = useState(false);
    if (zoomed && !morphing) {
        setMorphing(true);
    }
    // the zoom body is laid out at the board's size from the morph's first frame to its last, so the tile growing or
    // shrinking only clips it: sized to the tile, a long transcript rewrapped on every frame. The face's border and
    // header around it are the same at any tile size, so they are measured once, before paint
    const faceRef = useRef<HTMLDivElement>(null);
    const areaRef = useRef<HTMLDivElement>(null);
    const [chrome, setChrome] = useState<{ w: number; h: number } | null>(null);
    useLayoutEffect(() => {
        const face = faceRef.current;
        const area = areaRef.current;
        if (zoomed && face && area) {
            setChrome({ w: face.offsetWidth - area.clientWidth, h: face.offsetHeight - area.clientHeight });
        }
    }, [zoomed]);
    const shownBox = useMorphBox(box, morphing && !dragging);
    return (
        <motion.div
            variants={tileVariants}
            initial="initial"
            animate={hidden ? "hidden" : "animate"}
            exit="exit"
            inert={hidden}
            data-cockpit-thumb={agent.id}
            data-cockpit-zoom={zoomed ? agent.id : undefined}
            data-cockpit-zoom-state={zoomed ? state : undefined}
            data-cockpit-stop={agent.id}
            data-thumb-state={state}
            data-thumb-selected={selected ? "" : undefined}
            data-tile-slot={slot}
            data-tile-rect={`${rect.x},${rect.y},${rect.w},${rect.h}`}
            data-tile-lifted={dragging ? "" : undefined}
            onClick={() => acts.select(agent.id)}
            onDoubleClick={(e) => {
                if (!zoomed || (e.target as Element).closest("[data-tile-header]") != null) {
                    acts.doubleClick(agent.id, zoomed);
                }
            }}
            onTransitionEnd={(e) => {
                if (e.target === e.currentTarget && !zoomed) {
                    setMorphing(false);
                }
            }}
            style={dragging ? box : { ...shownBox, ...(morphing ? tileMorph : tileSettle) }}
            className={cn(
                "absolute",
                !zoomed && "cursor-pointer",
                !dragging && tileSettleClass,
                (raised || morphing) && "z-[2]",
                hidden && "pointer-events-none"
            )}
        >
            {/* the face is its own layer, so the nudge's x never meets the entrance's scale; its own controls keep
                the shell's variant labels from playing the nudge on mount */}
            <motion.div
                ref={faceRef}
                variants={errorNudge}
                initial={false}
                animate={nudge}
                // the lift's shadow comes on with the grab and fades over the release's settle
                style={{ ...tileSettle, boxShadow: dragging ? reorderLift.boxShadow : "none" }}
                className={cn(
                    "relative flex h-full min-h-0 flex-col overflow-hidden rounded-[10px] border bg-surface-raised transition-shadow motion-reduce:transition-none",
                    face.edge
                )}
            >
                {selected && !zoomed ? <SelectionRing /> : null}
                <div
                    data-tile-header
                    onPointerDown={onGrab ? (e) => onGrab("move", e) : undefined}
                    className="flex flex-none select-none items-center gap-2 border-b border-border px-[11px] py-2"
                >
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
                <div ref={areaRef} className="relative min-h-0 flex-1">
                    <AnimatePresence initial={false}>
                        {zoomed ? (
                            <motion.div
                                key="zoom"
                                data-cockpit-zoom-body
                                variants={bodyFade}
                                initial="initial"
                                animate="animate"
                                exit="exit"
                                // cqw/cqh: the board's size (cockpitboard.tsx makes it the size container)
                                style={
                                    chrome
                                        ? {
                                              width: `calc(100cqw - ${chrome.w}px)`,
                                              height: `calc(100cqh - ${chrome.h}px)`,
                                          }
                                        : undefined
                                }
                                className={cn("absolute flex bg-background", chrome ? "left-0 top-0" : "inset-0")}
                            >
                                {zoomBody}
                            </motion.div>
                        ) : (
                            <motion.div
                                key="thumb"
                                variants={bodyFade}
                                initial="initial"
                                animate="animate"
                                exit="exit"
                                className="absolute inset-0 flex flex-col"
                            >
                                <div
                                    data-thumb-transcript
                                    className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden bg-background px-3.5 pb-2.5 pt-1 [mask-image:linear-gradient(to_bottom,transparent_0,black_36px)]"
                                >
                                    {entries.length > 0 ? (
                                        <NarrationTimeline
                                            entries={entries}
                                            active={state === "working"}
                                            compact
                                            still
                                        />
                                    ) : null}
                                </div>
                                <ThumbFooter runs={runs} now={now} />
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>
            </motion.div>
            {onGrab ? <DragHandles onGrab={onGrab} /> : null}
        </motion.div>
    );
}
