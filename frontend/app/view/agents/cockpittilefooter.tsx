// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What a Cockpit tile's footer is made of: an ordinary session's run lines, and the progress bar a lead's and a
// conductor's footer draw along their top (cockpitleadfooter.tsx, cockpitconductorfooter.tsx).

import { CrossFade } from "@/app/element/crossfade";
import { useChangeFlash, useSettle } from "@/app/element/motionhooks";
import { ambientSlide, changeFlashClass, settleClass, tileSettle } from "@/app/element/motiontokens";
import { atoms } from "@/app/store/global";
import { cn } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import { AnimatePresence, motion, type Transition, type Variants } from "motion/react";
import { useMemo, type ReactNode } from "react";
import {
    defaultRun,
    previewRuns,
    runLineFace,
    runStage,
    type CockpitSession,
    type RunLineTone,
} from "./cockpitsessionmodel";
import { runWaitAtom } from "./cockpitsessionstore";
import { plural } from "./cockpitsurfacemodel";
import { runTitle } from "./runlineage";
import { runDigestsAtom } from "./runlineagestore";
import { STRIP_MAX } from "./runstrip";
import type { WorkspaceTab } from "./workspacemodel";
import { STRIP_FILL, type RowDot } from "./workspaceruntabmodel";

// a tile narrower than this takes the shorter footer texts
export const NARROW_TILE_PX = 400;

// a lead's or a conductor's footer; openTab zooms the tile with that workspace tab showing; narrow: the tile is under
// NARROW_TILE_PX wide
export interface TileFooterProps {
    session: CockpitSession;
    now: number;
    openTab: (tab: WorkspaceTab) => void;
    narrow: boolean;
}

// reduced motion: Ambient's changes land at once
export const INSTANT: Transition = { duration: 0 };
export const ambientSlideOf = (reduce: boolean): Transition => (reduce ? INSTANT : ambientSlide);

// a control inside the tile acts alone: no zoom and no drag from the header under it (each click handler also stops
// its click, so the tile does not select)
export const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
export const own = { onDoubleClick: stop, onPointerDown: stop };

export const TONE_TEXT: Record<RunLineTone, string> = {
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

const FOOTER_LINE_PX = 18;
const FOOTER_GAP_PX = 4;
// a Preview line growing in under the default run's line, or folding back; custom is whether it is the first line,
// which shows in both footer shapes and so neither grows nor folds
const footerLine: Variants = {
    initial: { height: 0, marginTop: 0, opacity: 0 },
    animate: (first: boolean) => ({ height: FOOTER_LINE_PX, marginTop: first ? 0 : FOOTER_GAP_PX, opacity: 1 }),
    exit: (first: boolean) => ({ height: 0, marginTop: 0, opacity: 0, ...(first ? { transition: INSTANT } : {}) }),
};
// a footer run line: the run's title and its stage or what its wait needs and whose; given count, how many runs the
// session lists, at the right
function FooterRunLine({ run, count, now }: { run: Run; count?: number; now: number }) {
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
            <span className={cn("min-w-0 truncate text-ink-mid", WIDE_FOOTER_ONLY)}>{runTitle(run, undefined)}</span>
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

// one line naming the run a zoom shows first; selected with 2+ runs, the Preview: every run a line, up to the cap
export function ThumbFooter({ runs, now, preview }: { runs: Run[]; now: number; preview: boolean }) {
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
                    grown(r.id, i === 0, <FooterRunLine run={r} count={listing ? undefined : runs.length} now={now} />)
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
                <span data-thumb-no-runs className="block truncate whitespace-nowrap">
                    No runs today
                </span>
            ) : null}
        </div>
    );
}

const BAR_PX = 3;
const BAR_HOT_PX = 7;

// A progress bar's parts, in order: a segment each, or past STRIP_MAX one plain bar of what merged and what is at work.
// A segment's target is taller than it draws, reaching over what sits above and below; a press on it acts alone.
export function TileBar({
    parts,
    hot,
    onPoint,
    onPick,
}: {
    parts: RowDot[];
    hot?: number;
    onPoint?: (i: number | null) => void;
    onPick?: (i: number) => void;
}) {
    const reduce = useAtomValue(atoms.prefersReducedMotionAtom);
    const eased = !reduce && "transition-[background-color,width,height] motion-reduce:transition-none";
    // the timing alone would ease every property (transition-property defaults to all), so it goes with the class
    const timing = reduce ? undefined : tileSettle;
    if (parts.length === 0) {
        return null;
    }
    if (parts.length > STRIP_MAX) {
        const share = (dot: RowDot) => `${(100 * parts.filter((p) => p === dot).length) / parts.length}%`;
        return (
            <div data-tile-bar="plain" style={{ height: BAR_PX }} className={cn("flex", STRIP_FILL.waits)}>
                {(["merged", "working"] as const).map((dot) => (
                    <span
                        key={dot}
                        data-bar-part={dot}
                        style={{ ...timing, width: share(dot) }}
                        className={cn(eased, STRIP_FILL[dot])}
                    />
                ))}
            </div>
        );
    }
    return (
        <div
            data-tile-bar="segments"
            onMouseLeave={() => onPoint?.(null)}
            className="relative z-[1] -my-[5px] flex h-[13px]"
        >
            {parts.map((dot, i) => (
                <span
                    key={i}
                    data-bar-part={dot}
                    onMouseEnter={() => onPoint?.(i)}
                    {...(onPick != null
                        ? {
                              ...own,
                              onClick: (e) => {
                                  e.stopPropagation();
                                  onPick(i);
                              },
                          }
                        : {})}
                    className={cn("flex min-w-0 flex-1 items-center pr-0.5 last:pr-0", onPick && "cursor-pointer")}
                >
                    <span
                        style={{ ...timing, height: i === hot ? BAR_HOT_PX : BAR_PX }}
                        className={cn("w-full", eased, STRIP_FILL[dot])}
                    />
                </span>
            ))}
        </div>
    );
}
