// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A Cockpit thumbnail: a session's header (runtime glyph, name, project, state chip, age), its transcript filled to
// the area's top from the newest entries back with what it waits for under it (its structured ask or the prompt it is
// stopped at) and the card of an agent it started that waits on you, which opens that agent, and a footer: its runs
// (cockpittilefooter.tsx), or a lead's or a conductor's progress in files of their own. Read-only: every reply and
// answer goes through the zoomed view. A lead's footer brings back one that stopped (cockpitleadfooter.tsx).
// A conductor of an autonomous initiative (conductortile.ts) is the exception: its tile names it the initiative's
// conductor, reads as the initiative stands, and acts on it (Pause, Resume, the check-in's answers).
// The board places it (cockpitboard.tsx); it settles to each new rectangle and shakes when its slot is nudged. With
// onGrab its four edges, its corner grip and its header start a drag (usetiledrag.ts). Zoomed, it morphs to the whole
// board (moment 17) and its body cross-fades to the zoomed view's; under another tile's zoom it fades out.
// Changes land on Ambient (moment 18); what keeps moving is ongoing state: a working tile's scan line under its
// header and an asking tile's breath around its edge, both on the pulse driver.

import {
    AMBIENT,
    ambientTileVariants,
    composerReveal,
    easeFluidCss,
    errorNudge,
    morphTransition,
    reorderLift,
    tileSettle,
    tileSettleClass,
    turnTransition,
} from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { StepSwap } from "@/app/element/stepswap";
import { atoms } from "@/app/store/global";
import { cn, jsonDeepEqual } from "@/util/util";
import useResizeObserver from "@react-hook/resize-observer";
import { useAtomValue } from "jotai";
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
    type RefObject,
} from "react";
import { openTarget } from "../jarvis/openref";
import { entriesToShow } from "./agentrowmodel";
import type { AgentsViewModel } from "./agents";
import { displayAgeMs, formatAge } from "./agentsviewmodel";
import { ConductorFooter } from "./cockpitconductorfooter";
import type { Cell, Side } from "./cockpitlayoutmodel";
import { tileNudgesAtom } from "./cockpitlayoutstore";
import { LeadFooter } from "./cockpitleadfooter";
import {
    askSummary,
    fillEntries,
    inTurn,
    sessionName,
    stateWord,
    type CockpitSession,
    type SessionAsks,
    type SessionState,
} from "./cockpitsessionmodel";
import { steppedModel } from "./cockpitsessionstore";
import { morphHoldMs } from "./cockpitthumbnailmodel";
import { ambientSlideOf, INSTANT, NARROW_TILE_PX, own, ThumbFooter } from "./cockpittilefooter";
import { conductorTile, type ConductorCard, type ConductorControl } from "./conductortile";
import { useInitiativeAct } from "./initiativeact";
import { entriesAtomFor } from "./livetranscriptatoms";
import { NarrationTimeline } from "./narrationtimeline";
import { runtimeMeta } from "./runtimemeta";
import { useTranscriptContext } from "./transcriptcontext";
import type { Grab } from "./usetiledrag";
import type { WorkspaceTab } from "./workspacemodel";

// the shortest row a compact timeline draws, margins included: the transcript area's height over it is the most rows
// that can show, so the cut fills the area to its top
const MIN_ROW_PX = 20;

// shared by the thumbnails and the Idle line, so the ring slides between any two stops
export const RING_LAYOUT_ID = "cockpit-ring";

// a session's state, or its initiative paused by you
type TileFace = SessionState | "paused";
const PAUSED_LABEL = "Paused";
// agentsessions.ConductorTitlePrefix (pkg/agentsessions/agentsessions.go): a conductor's tile names it as its tab and
// tree row do, by the initiative's current title
const CONDUCTOR_TITLE_PREFIX = "Conductor: ";

const STATE_FACE: Record<TileFace, { chip: string; dot: string; edge: string }> = {
    // the dot is a pause glyph
    paused: {
        chip: "border-edge-mid bg-pill text-ink-mid",
        dot: "",
        edge: "border-edge-mid group-hover/tile:border-edge-strong",
    },
    asks: {
        chip: "border-warning bg-warning text-on-warning",
        dot: "bg-on-warning",
        edge: "border-warning/45",
    },
    turn: {
        chip: "border-warning/45 bg-askingbg text-warning",
        dot: "bg-warning",
        edge: "border-warning/45",
    },
    watching: {
        chip: "border-edge-mid bg-pill text-ink-mid",
        dot: "border-[1.5px] border-ink-mid",
        edge: "border-edge-mid group-hover/tile:border-edge-strong",
    },
    working: {
        chip: "border-transparent bg-working/10 text-working",
        dot: "bg-working",
        edge: "border-edge-mid group-hover/tile:border-edge-strong",
    },
};

// the zoom's morph (moment 17) as CSS, since a tile's box is a calc() of the board's
const tileMorph = { transitionDuration: `${morphTransition.duration}s`, transitionTimingFunction: easeFluidCss };

// reduced motion: Ambient's changes land at once
const instantTileVariants: Variants = {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: INSTANT },
    exit: { opacity: 0, transition: INSTANT },
};
// a tile or an Idle chip appearing and vanishing: Ambient's opacity-only enter and exit
export const ambientEnterExit = (reduce: boolean): Variants => (reduce ? instantTileVariants : ambientTileVariants);
// faded on the morph's timing while another tile is zoomed
const tileHidden: Variants = { hidden: { opacity: 0, transition: morphTransition } };
const tileVariants: Variants = { ...ambientTileVariants, ...tileHidden };
const instantTile: Variants = { ...instantTileVariants, ...tileHidden };

// the body's cross-fade runs with the morph, so the zoomed view arrives as the tile reaches the board's edges
const bodyFade: Variants = {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: morphTransition },
    exit: { opacity: 0, transition: morphTransition },
};

// the selection ring: one element that slides from stop to stop (moment 9, on Ambient's slide)
export function SelectionRing({ className }: { className?: string }) {
    const reduce = useAtomValue(atoms.prefersReducedMotionAtom);
    return (
        <motion.span
            layoutId={RING_LAYOUT_ID}
            transition={ambientSlideOf(reduce)}
            data-cockpit-ring
            aria-hidden
            className={cn("pointer-events-none absolute inset-0 rounded-[10px] border border-accent", className)}
        />
    );
}

// a session's runtime, as its glyph in the runtime's color
export function RuntimeGlyph({ provider, className }: { provider: string | undefined; className?: string }) {
    const rt = runtimeMeta(provider);
    return (
        <span
            role="img"
            aria-label={rt.label}
            data-runtime-glyph
            className={cn("shrink-0 leading-none", rt.text, className)}
        >
            {rt.glyph}
        </span>
    );
}

// a session's state, or a conductor's word for its initiative's, switching at once (Ambient: the change is the
// information, not its motion)
function StateChip({ state, label }: { state: TileFace; label?: string }) {
    const face = STATE_FACE[state];
    return (
        <span
            data-state-chip={state}
            className={cn(
                "inline-flex h-5 shrink-0 items-center gap-[5px] rounded-[5px] border px-[7px] text-[11.5px] font-semibold",
                face.chip
            )}
        >
            {state === "paused" ? (
                <svg width="8" height="8" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
                    <path
                        d="M8 4v16M16 4v16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.25"
                        strokeLinecap="round"
                    />
                </svg>
            ) : (
                <span className={cn("h-1.5 w-1.5 rounded-full", face.dot)} />
            )}
            {label ?? (state === "paused" ? PAUSED_LABEL : stateWord(state))}
        </span>
    );
}

const effortOid = (oref: string) => oref.replace(/^effort:/, "");

const CONTROL: Record<ConductorControl, { label: string; title: string; path: ReactNode }> = {
    pause: {
        label: "Pause",
        title: "Start nothing new; live runs finish",
        path: <path d="M9 5v14M15 5v14" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" />,
    },
    resume: {
        label: "Resume",
        title: "Let the conductor start work again",
        path: <path d="M7 4l13 8-13 8z" fill="currentColor" />,
    },
};

// Pause or Resume in a conductor's header, swapping with the step swap (moment 10)
function ConductorControlButton({ effort, control }: { effort: EffortSummary; control: ConductorControl }) {
    const { busy, act } = useInitiativeAct(effortOid(effort.oref), effort.title);
    const c = CONTROL[control];
    return (
        <StepSwap stepKey={control} dir={control === "resume" ? 1 : -1} className="flex shrink-0">
            <button
                type="button"
                data-conductor-control={control}
                aria-label={`${c.label} ${effort.title}`}
                title={c.title}
                disabled={busy}
                {...own}
                onClick={(e) => {
                    e.stopPropagation();
                    act(control);
                }}
                className="flex h-5 cursor-pointer items-center gap-1 rounded-[5px] border border-edge-mid bg-pill px-1.5 font-mono text-[10.5px] font-semibold text-primary hover:border-edge-strong disabled:cursor-default disabled:text-muted"
            >
                <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
                    {c.path}
                </svg>
                {c.label}
            </button>
        </StepSwap>
    );
}

const CARD_BUTTON =
    "cursor-pointer rounded-[6px] border px-[9px] py-[3px] text-[11px] font-semibold disabled:cursor-default disabled:opacity-60";

const ASK_BOX =
    "mt-2.5 flex flex-none flex-col gap-[3px] rounded-[8px] border border-warning/45 bg-askingbg px-2.5 py-2";

// the card of an agent the session started that waits on you: which one asks what, and the way to it at its question
function WorkerAskCard({ ask }: { ask: NonNullable<SessionAsks["worker"]> }) {
    const open = () => {
        const model = steppedModel();
        if (model != null) {
            void openTarget(model, { kind: "agent", tabId: ask.agentId });
        }
    };
    return (
        <div data-worker-ask={ask.agentId} className={ASK_BOX}>
            <span data-worker-ask-title className="text-[12.5px] font-semibold text-primary">
                {ask.name} asks{ask.more > 0 ? ` · ${ask.more} more waiting` : ""}
            </span>
            <span data-worker-ask-text className="line-clamp-2 text-[11.5px] text-ink-mid">
                {ask.text}
            </span>
            <div className="mt-[5px] flex">
                <button
                    type="button"
                    data-worker-ask-open
                    title={`Open ${ask.name} at its question`}
                    {...own}
                    onClick={(e) => {
                        e.stopPropagation();
                        open();
                    }}
                    className={cn(CARD_BUTTON, "border-accent bg-accent text-background hover:bg-accenthover")}
                >
                    Open
                </button>
            </div>
        </div>
    );
}

// the card under a conductor's transcript: paused by you, or the doubling check-in with its three answers
function ConductorCardView({ effort, card }: { effort: EffortSummary; card: ConductorCard }) {
    const { busy, act } = useInitiativeAct(effortOid(effort.oref), effort.title);
    const checkin = card.kind === "checkin";
    const whatItAdded = () => {
        const model = steppedModel();
        if (model != null) {
            void openTarget(model, { kind: "effort", effortId: effortOid(effort.oref) });
        }
    };
    return (
        <div
            data-conductor-card={card.kind}
            className={cn(
                "mt-2.5 flex flex-col gap-[3px] rounded-[8px] border px-2.5 py-2",
                checkin ? "border-warning/45 bg-askingbg" : "border-border bg-surface-raised"
            )}
        >
            <span data-conductor-card-title className="text-[12.5px] font-semibold text-primary">
                {card.title}
            </span>
            <span data-conductor-card-detail className="text-[11.5px] text-ink-mid">
                {card.detail}
            </span>
            {checkin ? (
                <div className="mt-[5px] flex gap-1.5">
                    <button
                        type="button"
                        data-conductor-act="added"
                        {...own}
                        onClick={(e) => {
                            e.stopPropagation();
                            whatItAdded();
                        }}
                        className={cn(CARD_BUTTON, "border-border bg-surface-raised text-ink-mid hover:text-primary")}
                    >
                        What it added
                    </button>
                    <button
                        type="button"
                        data-conductor-act="stop"
                        disabled={busy}
                        {...own}
                        onClick={(e) => {
                            e.stopPropagation();
                            act("stop");
                        }}
                        className={cn(CARD_BUTTON, "border-border bg-surface-raised text-ink-mid hover:text-primary")}
                    >
                        Stop
                    </button>
                    <button
                        type="button"
                        data-conductor-act="keepgoing"
                        disabled={busy}
                        {...own}
                        onClick={(e) => {
                            e.stopPropagation();
                            act("keepgoing");
                        }}
                        className={cn(CARD_BUTTON, "border-accent bg-accent text-background hover:bg-accenthover")}
                    >
                        Keep going
                    </button>
                </div>
            ) : null}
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

// off the hovered or selected tile the grip fades rather than unmounting, so a drag from its corner still starts
function DragHandles({
    onGrab,
    selected,
}: {
    onGrab: (how: Grab, e: PointerEvent<HTMLElement>) => void;
    selected: boolean;
}) {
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
                className={cn(
                    "absolute bottom-[3px] right-[3px] z-[1] flex h-5 w-5 cursor-nwse-resize touch-none items-center justify-center text-ink-mid hover:text-accent",
                    !selected && "opacity-0 group-hover/tile:opacity-100"
                )}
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

// a resize re-cuts the transcript once it has been still this long: a board reflow resizes every tile over its settle,
// and re-cutting on the frames between slowed a dismissal's exit by ~80ms
const REFIT_QUIET_MS = AMBIENT.refit * 1000;

// the row budget the transcript area holds, from its height, following a resize once it lands; held while hold is set
// (a zoom's morph, whose every frame would otherwise re-cut the transcript). Null until the area is first measured
function useFillRows(area: HTMLElement | null, hold: boolean): number | null {
    const [rows, setRows] = useState<number | null>(null);
    const held = useRef(hold);
    held.current = hold;
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const measure = (el: Element) => {
        if (!held.current) {
            setRows(Math.ceil(el.clientHeight / MIN_ROW_PX));
        }
    };
    useLayoutEffect(() => {
        if (area) {
            measure(area);
        }
    }, [area, hold]);
    useEffect(() => () => clearTimeout(timer.current), []);
    useResizeObserver(area, (e) => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => measure(e.target), REFIT_QUIET_MS);
    });
    return rows;
}

// whether the tile is under NARROW_TILE_PX wide, so its footer takes its shorter texts
function useNarrow(face: RefObject<HTMLDivElement>): boolean {
    const [narrow, setNarrow] = useState(false);
    useResizeObserver(face, (e) => setNarrow((e.target as HTMLElement).offsetWidth < NARROW_TILE_PX));
    return narrow;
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
    // zooms the tile with that workspace tab showing
    openTab: (agentId: string, tab: WorkspaceTab) => void;
}

// the board builds box and rect afresh each render, so they compare by content
function sameTileProps(a: TileProps, b: TileProps): boolean {
    return (Object.keys(b) as (keyof TileProps)[]).every((k) =>
        k === "box" || k === "rect" ? jsonDeepEqual(a[k], b[k]) : Object.is(a[k], b[k])
    );
}

export const CockpitThumbnail = memo(CockpitThumbnailInner, sameTileProps);

interface TileProps {
    model: AgentsViewModel;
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
    model,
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
    const initiative = session.initiative;
    const cond = initiative != null ? conductorTile(initiative, runs, state, now) : null;
    const shownState: TileFace = cond?.card?.kind === "paused" && state !== "asks" ? "paused" : state;
    const face = STATE_FACE[shownState];
    const ask = askSummary(session);
    const workerAsk = session.asks?.worker;
    const project = cond?.project ?? agent.project;
    const nudge = useTileNudge(slot);
    // the setting as well as the OS query; the pulse driver stops only on the OS query, so the loops leave with it
    const reduce = useAtomValue(atoms.prefersReducedMotionAtom);
    // the morph's timing holds from the zoom until the way back has landed
    const [morphing, setMorphing] = useState(false);
    if (zoomed && !morphing) {
        setMorphing(true);
    }
    const [area, setArea] = useState<HTMLDivElement | null>(null);
    const rows = useFillRows(area, morphing);
    const shown = entriesToShow(live, agent.previousInfo);
    // a conductor's tile can read Working while its own turn is over
    const active = inTurn(agent);
    const openTab = (tab: WorkspaceTab) => acts.openTab(agent.id, tab);
    const entries = useMemo(() => (rows == null ? [] : fillEntries(shown, rows, active)), [shown, rows, active]);
    // the Agent view's context, so a brief and a kickoff fold here too; a cut fill does not reach the first prompt
    const agentCtx = useTranscriptContext(model, agent);
    const cut = entries.length < shown.length;
    const ctx = useMemo(() => (cut ? { ...agentCtx, startMissing: true } : agentCtx), [agentCtx, cut]);
    // the zoom body is laid out at the board's size from the morph's first frame to its last, so the tile growing or
    // shrinking only clips it: sized to the tile, a long transcript rewrapped on every frame. The face's border and
    // header around it are the same at any tile size, so they are measured once, before paint
    const faceRef = useRef<HTMLDivElement>(null);
    const narrow = useNarrow(faceRef);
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
    // the way back's transitionend lets go of the morph; this does when none comes
    useEffect(() => {
        if (zoomed || !morphing) {
            return;
        }
        const timer = setTimeout(() => setMorphing(false), morphHoldMs(shownBox, box));
        return () => clearTimeout(timer);
    }, [zoomed, morphing]);
    return (
        <motion.div
            variants={reduce ? instantTile : tileVariants}
            initial="initial"
            animate={hidden ? "hidden" : "animate"}
            exit="exit"
            inert={hidden}
            data-cockpit-thumb={agent.id}
            data-cockpit-zoom={zoomed ? agent.id : undefined}
            data-cockpit-zoom-state={zoomed ? state : undefined}
            data-cockpit-stop={agent.id}
            data-thumb-state={state}
            data-thumb-conductor={initiative?.autonomy?.state}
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
                "group/tile absolute",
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
                    // a size container of its own (not the tile, whose zoom body sizes against the board's cqw/cqh),
                    // so a narrow header drops the project
                    // the selected tint fades on micro; overflow-hidden clips the scan line's off-edge travel
                    style={reduce ? undefined : turnTransition}
                    className={cn(
                        "@container relative flex flex-none select-none items-center gap-2 overflow-hidden border-b border-border px-[11px] py-2",
                        !reduce && "transition-[background-color]",
                        selected && !zoomed && "bg-accentbg"
                    )}
                >
                    <RuntimeGlyph provider={agent.agent} className="text-[12px]" />
                    <span
                        data-thumb-name
                        title={project}
                        className="min-w-0 truncate text-[12.5px] font-semibold text-primary"
                    >
                        {cond != null ? CONDUCTOR_TITLE_PREFIX + cond.title : sessionName(session)}
                    </span>
                    {project ? (
                        <span
                            data-thumb-project
                            // takes all the shrinking until it is gone, so the name is cut only after
                            className="hidden min-w-0 shrink-[99999] truncate font-mono text-[11px] text-muted @min-[260px]:block"
                        >
                            {project}
                        </span>
                    ) : null}
                    <span className="flex-1" />
                    <StateChip state={shownState} label={cond?.word ?? undefined} />
                    <span data-thumb-age className="shrink-0 font-mono text-[11px] text-muted">
                        {formatAge(cond?.since != null ? Math.max(0, now - cond.since) : displayAgeMs(agent, now))}
                    </span>
                    {cond?.control != null ? (
                        <ConductorControlButton effort={initiative} control={cond.control} />
                    ) : null}
                    {shownState === "working" && !reduce ? (
                        <span aria-hidden data-thumb-scan className="scan-line absolute bottom-0 left-0" />
                    ) : null}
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
                                    ref={setArea}
                                    data-thumb-transcript
                                    className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden bg-background px-3.5 pb-2.5 pt-1 [mask-image:linear-gradient(to_bottom,transparent_0,black_36px)]"
                                >
                                    {entries.length > 0 ? (
                                        <NarrationTimeline entries={entries} active={active} ctx={ctx} compact still />
                                    ) : null}
                                    {ask != null ? (
                                        <div data-thumb-ask className={ASK_BOX}>
                                            <span className="text-[12.5px] font-semibold text-primary">
                                                {ask.question}
                                            </span>
                                            <span className="text-[11.5px] text-ink-mid">{ask.meta}</span>
                                        </div>
                                    ) : null}
                                    {/* the cards grow in under the transcript (moment 6) */}
                                    <PaneReveal
                                        open={cond?.card != null}
                                        variants={composerReveal}
                                        className="flex-none"
                                    >
                                        {cond?.card != null ? (
                                            <ConductorCardView effort={initiative} card={cond.card} />
                                        ) : null}
                                    </PaneReveal>
                                    <PaneReveal
                                        open={workerAsk != null}
                                        variants={composerReveal}
                                        className="flex-none"
                                    >
                                        {workerAsk != null ? <WorkerAskCard ask={workerAsk} /> : null}
                                    </PaneReveal>
                                </div>
                                {initiative != null ? (
                                    <ConductorFooter session={session} now={now} openTab={openTab} narrow={narrow} />
                                ) : session.lead != null ? (
                                    <LeadFooter session={session} now={now} openTab={openTab} narrow={narrow} />
                                ) : (
                                    <ThumbFooter runs={runs} now={now} preview={selected} />
                                )}
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>
            </motion.div>
            {/* after the face and outside its overflow-hidden, so the halo shows around the edge; zoomed, the body
                holds the ask itself */}
            {shownState === "asks" && !reduce && !zoomed ? (
                <span
                    aria-hidden
                    data-thumb-breathe
                    className="pulse-breathe pointer-events-none absolute inset-0 rounded-[10px]"
                />
            ) : null}
            {onGrab ? <DragHandles onGrab={onGrab} selected={selected && !zoomed} /> : null}
        </motion.div>
    );
}
