// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A Cockpit thumbnail: a session's header (runtime glyph, name, project, state chip, age), its transcript filled to
// the area's top from the newest entries back with its structured ask under it, and a one-line footer naming the run a
// zoom would show first, which lists every run while the tile is selected. Read-only: every reply and answer goes through the zoomed view.
// A conductor of an autonomous initiative (conductortile.ts) is the exception: its tile names the initiative, reads
// as the initiative stands, and acts on it (Pause, Resume, the check-in's answers).
// The board places it (cockpitboard.tsx); it settles to each new rectangle and shakes when its slot is nudged. With
// onGrab its four edges, its corner grip and its header start a drag (usetiledrag.ts). Zoomed, it morphs to the whole
// board (moment 17) and its body cross-fades to the zoomed view's; under another tile's zoom it fades out.
// Changes land on Ambient (moment 18); what keeps moving is ongoing state: a working tile's scan line under its
// header and an asking tile's breath around its edge, both on the pulse driver.

import { pushToast } from "@/app/cockpit/notificationstore";
import { CrossFade } from "@/app/element/crossfade";
import { useChangeFlash, useSettle } from "@/app/element/motionhooks";
import {
    AMBIENT,
    ambientSlide,
    ambientTileVariants,
    changeFlashClass,
    composerReveal,
    easeFluidCss,
    errorNudge,
    morphTransition,
    reorderLift,
    settleClass,
    tileSettle,
    tileSettleClass,
    turnTransition,
} from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { StepSwap } from "@/app/element/stepswap";
import { atoms } from "@/app/store/global";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { cn, jsonDeepEqual } from "@/util/util";
import useResizeObserver from "@react-hook/resize-observer";
import { atom, useAtomValue } from "jotai";
import { AnimatePresence, motion, useAnimationControls, type Transition, type Variants } from "motion/react";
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
import { openTarget } from "../jarvis/openref";
import { entriesToShow } from "./agentrowmodel";
import { displayAgeMs, formatAge } from "./agentsviewmodel";
import type { Cell, Side } from "./cockpitlayoutmodel";
import { tileNudgesAtom } from "./cockpitlayoutstore";
import {
    askSummary,
    defaultRun,
    fillEntries,
    previewRuns,
    runLineFace,
    runStage,
    type CockpitSession,
    type RunLineTone,
} from "./cockpitsessionmodel";
import { runWaitAtom, steppedModel } from "./cockpitsessionstore";
import { plural } from "./cockpitsurfacemodel";
import { conductorTile, type ConductorCard, type ConductorControl, type ConductorFace } from "./conductortile";
import { entriesAtomFor } from "./livetranscriptatoms";
import { NarrationTimeline } from "./narrationtimeline";
import { runTitle } from "./runlineage";
import { runDigestsAtom } from "./runlineagestore";
import { runtimeMeta } from "./runtimemeta";
import type { Grab } from "./usetiledrag";

// the shortest row a compact timeline draws, margins included: the transcript area's height over it is the most rows
// that can show, so the cut fills the area to its top
const MIN_ROW_PX = 20;

// shared by the thumbnails and the Idle line, so the ring slides between any two stops
export const RING_LAYOUT_ID = "cockpit-ring";

const STATE_FACE: Record<ConductorFace, { label: string; chip: string; dot: string; edge: string }> = {
    // a conductor's initiative paused by you (conductortile.ts): the dot is a pause glyph
    paused: {
        label: "Paused",
        chip: "border-edge-mid bg-pill text-ink-mid",
        dot: "",
        edge: "border-edge-mid group-hover/tile:border-edge-strong",
    },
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
        edge: "border-edge-mid group-hover/tile:border-edge-strong",
    },
    working: {
        label: "Working",
        chip: "border-transparent bg-working/10 text-working",
        dot: "bg-working",
        edge: "border-edge-mid group-hover/tile:border-edge-strong",
    },
};

const TONE_TEXT: Record<RunLineTone, string> = {
    yours: "font-semibold text-warning",
    conductor: "text-muted",
    live: "text-ink-mid",
    failed: "text-error",
    done: "text-muted",
};

// a narrow tile's footer line is its stage alone, at the tile width where the header drops its project (260px of
// header content is 241px of the footer's, whose sides are 19px wider). A title cut to a few letters says nothing, and
// sharing the line with it, the stage takes a sliver of the shrink and ellipsizes
const WIDE_FOOTER_ONLY = "hidden @min-[241px]:block";
const STAGE_FIT = "shrink-0 @max-[241px]:min-w-0 @max-[241px]:shrink";

// the zoom's morph (moment 17) as CSS, since a tile's box is a calc() of the board's
const tileMorph = { transitionDuration: `${morphTransition.duration}s`, transitionTimingFunction: easeFluidCss };

// reduced motion: Ambient's changes land at once
const INSTANT: Transition = { duration: 0 };
const instantTileVariants: Variants = {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: INSTANT },
    exit: { opacity: 0, transition: INSTANT },
};
// a tile or an Idle chip appearing and vanishing: Ambient's opacity-only enter and exit
export const ambientEnterExit = (reduce: boolean): Variants => (reduce ? instantTileVariants : ambientTileVariants);
export const ambientSlideOf = (reduce: boolean): Transition => (reduce ? INSTANT : ambientSlide);
// faded on the morph's timing while another tile is zoomed
const tileHidden: Variants = { hidden: { opacity: 0, transition: morphTransition } };
const tileVariants: Variants = { ...ambientTileVariants, ...tileHidden };
const instantTile: Variants = { ...instantTileVariants, ...tileHidden };

const FOOTER_LINE_PX = 18;
const FOOTER_GAP_PX = 4;
// a Preview line growing in under the default run's line, or folding back; custom is whether it is the first line,
// which shows in both footer shapes and so neither grows nor folds
const footerLine: Variants = {
    initial: { height: 0, marginTop: 0, opacity: 0 },
    animate: (first: boolean) => ({ height: FOOTER_LINE_PX, marginTop: first ? 0 : FOOTER_GAP_PX, opacity: 1 }),
    exit: (first: boolean) => ({ height: 0, marginTop: 0, opacity: 0, ...(first ? { transition: INSTANT } : {}) }),
};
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
function StateChip({ state, label }: { state: ConductorFace; label?: string }) {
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
            {label ?? face.label}
        </span>
    );
}

const effortOid = (oref: string) => oref.replace(/^effort:/, "");

// one autonomy action on the initiative; the tile follows the effort:update the write publishes
async function actOnInitiative(effort: EffortSummary, action: string): Promise<void> {
    try {
        await RpcApi.EffortAutoCommand(TabRpcClient, { effortoid: effortOid(effort.oref), action });
    } catch (e) {
        pushToast({ title: `Couldn't ${action} ${effort.title}`, message: String(e), level: "error" });
    }
}

// a control inside the tile acts alone: no zoom and no drag from the header under it (each click handler also stops
// its click, so the tile does not select)
const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
const own = { onDoubleClick: stop, onPointerDown: stop };

// the press waits on its write, so a second press while it is in flight does nothing; the ref, not the state, guards
// it, since a second click can land before the first one's re-render
function useAct(effort: EffortSummary): { busy: boolean; act: (action: string) => void } {
    const [busy, setBusy] = useState(false);
    const inFlight = useRef(false);
    const act = (action: string) => {
        if (inFlight.current) {
            return;
        }
        inFlight.current = true;
        setBusy(true);
        void actOnInitiative(effort, action).finally(() => {
            inFlight.current = false;
            setBusy(false);
        });
    };
    return { busy, act };
}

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
    const { busy, act } = useAct(effort);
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

// the card under a conductor's transcript: paused by you, or the doubling check-in with its three answers
function ConductorCardView({ effort, card }: { effort: EffortSummary; card: ConductorCard }) {
    const { busy, act } = useAct(effort);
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

// a footer run line: the run's title (a conductor's first line: its initiative's active chunk) and its stage or what
// its wait needs and whose; given count, how many runs the session lists, at the right
function FooterRunLine({ run, count, now, label }: { run: Run; count?: number; now: number; label?: string }) {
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
                "flex h-[18px] min-w-0 items-center gap-2 rounded-[6px] whitespace-nowrap",
                flashing && changeFlashClass,
                settling && settleClass
            )}
        >
            <span className={cn("min-w-0 truncate text-ink-mid", WIDE_FOOTER_ONLY)}>
                {label ?? runTitle(run, undefined)}
            </span>
            <CrossFade swapKey={face.text} className={cn(STAGE_FIT, TONE_TEXT[face.tone])}>
                <span data-run-line-text className="min-w-0 truncate">
                    {face.text}
                </span>
            </CrossFade>
            {count != null ? (
                <span
                    data-run-count
                    className={cn("ml-auto shrink-0 font-mono text-[11px] text-muted", WIDE_FOOTER_ONLY)}
                >
                    {plural(count, "run")}
                </span>
            ) : null}
        </div>
    );
}

// one line naming the run a zoom shows first (for a conductor, under its active chunk); selected with 2+ runs, the
// Preview: every run a line, up to the cap
function ThumbFooter({ runs, now, preview, chunk }: { runs: Run[]; now: number; preview: boolean; chunk?: string }) {
    const runsKey = runs.map((r) => r.id).join(",");
    const waitsAtom = useMemo(
        () => atom((get) => Object.fromEntries(runs.map((r) => [r.id, get(runWaitAtom(r.id))]))),
        [runsKey]
    );
    const run = defaultRun(runs, useAtomValue(waitsAtom));
    const listing = preview && runs.length > 1;
    const transition = ambientSlideOf(useAtomValue(atoms.prefersReducedMotionAtom));
    // one flat keyed list in both shapes, so the default run's line keeps its state as the Preview opens and folds
    const { lines, more } = listing ? previewRuns(runs, run) : { lines: run != null ? [run] : [], more: 0 };
    const grown = (key: string, first: boolean, child: ReactNode) => (
        <motion.div
            key={key}
            custom={first}
            variants={footerLine}
            // the first line is there in both shapes: it never grows in
            initial={first ? false : "initial"}
            animate="animate"
            exit="exit"
            transition={transition}
            className="flex-none overflow-hidden"
        >
            {child}
        </motion.div>
    );
    return (
        <div
            data-thumb-footer
            data-thumb-preview={listing ? "" : undefined}
            className="@container flex flex-none flex-col border-t border-border pb-2 pl-[11px] pr-[30px] pt-[7px] text-[12px] text-muted"
        >
            <AnimatePresence initial={false}>
                {lines.map((r, i) =>
                    grown(
                        r.id,
                        i === 0,
                        <FooterRunLine
                            run={r}
                            count={listing ? undefined : runs.length}
                            now={now}
                            label={i === 0 && !listing ? chunk : undefined}
                        />
                    )
                )}
                {more > 0
                    ? grown(
                          "more",
                          false,
                          <span data-thumb-more-runs className="flex h-[18px] items-center whitespace-nowrap">
                              {plural(more, "more run")}
                          </span>
                      )
                    : null}
            </AnimatePresence>
            {run == null ? (
                <span className="flex min-w-0 items-center gap-2 whitespace-nowrap">
                    {chunk ? <span className="min-w-0 truncate text-ink-mid">{chunk}</span> : null}
                    <span data-thumb-no-runs className="block truncate">
                        No runs today
                    </span>
                </span>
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
    const initiative = session.initiative;
    const cond = initiative != null ? conductorTile(initiative, state, runs) : null;
    // a conductor's tile reads as its initiative stands: its edge, chip and loops follow the initiative's word
    const shownState: ConductorFace = cond?.chip?.face ?? state;
    const face = STATE_FACE[shownState];
    const ask = askSummary(session);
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
    const active = state === "working";
    const entries = useMemo(() => (rows == null ? [] : fillEntries(shown, rows, active)), [shown, rows, active]);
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
                        {cond?.title ?? agent.name}
                    </span>
                    {project ? (
                        <span
                            data-thumb-project
                            className="hidden min-w-0 truncate font-mono text-[11px] text-muted @min-[260px]:block"
                        >
                            {project}
                        </span>
                    ) : null}
                    <span className="flex-1" />
                    <StateChip state={shownState} label={cond?.chip?.word} />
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
                                        <NarrationTimeline entries={entries} active={active} compact still />
                                    ) : null}
                                    {ask != null ? (
                                        <div
                                            data-thumb-ask
                                            className="mt-2.5 flex flex-none flex-col gap-[3px] rounded-[8px] border border-warning/45 bg-askingbg px-2.5 py-2"
                                        >
                                            <span className="text-[12.5px] font-semibold text-primary">
                                                {ask.question}
                                            </span>
                                            <span className="text-[11.5px] text-ink-mid">{ask.meta}</span>
                                        </div>
                                    ) : null}
                                    {/* the card grows in under the transcript (moment 6) */}
                                    <PaneReveal
                                        open={cond?.card != null}
                                        variants={composerReveal}
                                        className="flex-none"
                                    >
                                        {cond?.card != null ? (
                                            <ConductorCardView effort={initiative} card={cond.card} />
                                        ) : null}
                                    </PaneReveal>
                                </div>
                                <ThumbFooter runs={runs} now={now} preview={selected} chunk={cond?.chunk} />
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
