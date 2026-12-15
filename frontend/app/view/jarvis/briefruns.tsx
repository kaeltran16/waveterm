// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Runs: the live sessions under their kind filter, with the week-silent ones folded.

import { useChangeFlash } from "@/app/element/motionhooks";
import { cardVariants, changeFlashClass, microFade, MOTION } from "@/app/element/motiontokens";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { FoldChip } from "@/app/view/agents/agenttree";
import { jumpToAgent } from "@/app/view/agents/channelsprimitives";
import { runAtom } from "@/app/view/agents/channelsstore";
import { openAsk } from "@/app/view/agents/openask";
import { runProject } from "@/app/view/agents/projectlabel";
import { projectsAtom } from "@/app/view/agents/projectsstore";
import { confirmCancelRun } from "@/app/view/agents/runactions";
import { channelPathAtom } from "@/app/view/agents/runlineagestore";
import { leadAsker, leadWorker, runLiveWorkers } from "@/app/view/agents/runmodel";
import { RunWayBack } from "@/app/view/agents/runwayback";
import { cn } from "@/util/util";
import { atom, useAtomValue, type Atom } from "jotai";
import { CornerDownRight } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { couldNotRead, keyOf, LegMissing, MoreControl, NoMatch, Region, runKindFilter } from "./briefprimitives";
import { kindFilterShown, type BriefLine, type LineTarget, type RunKindFilter } from "./briefrows";
import { runRowFace, type RunRowFace } from "./briefrunrows";
import {
    CURSOR_RING,
    cursorAttrs,
    LINK_BTN,
    MONO_FAINT,
    ROW_BORDER,
    RUN_DOT,
    SMALL_BTN,
    TONE_TEXT,
    TYPE_BADGE,
} from "./briefstyle";
import { briefUndo } from "./briefundo";
import { briefEffortIndexAtom, toggleBriefConductor } from "./jarvisstore";

const ROW_TRANSITION = { duration: MOTION.durMacro, ease: MOTION.easeFluid };

export function RunsRegion({
    model,
    lines,
    empty,
    missing,
    runKind,
    onRunKind,
    runCounts,
    runTotal,
    liveN,
    only,
    onOnly,
    filtering,
    entering,
    fresh,
    cursor,
    sheetOpen,
    stageRunId,
    openLine,
    onOpenChunk,
    staleCount,
    staleOpen,
    onToggleStale,
    more,
    expanded,
    onToggleMore,
}: {
    model: AgentsViewModel;
    // the live runs first, then the week-silent ones while the fold is open or a filter reaches them
    lines: (BriefLine & { stale?: boolean })[];
    empty: boolean;
    // the snapshot could not read the runs leg: the rows left are direct agents, and none proves nothing runs
    missing: boolean;
    runKind: RunKindFilter;
    onRunKind: (k: RunKindFilter) => void;
    // each kind chip's count label (kindLabels)
    runCounts: Record<RunKindFilter, string>;
    // every live run of any kind, before the kind filter
    runTotal: number;
    liveN: number;
    only: boolean;
    onOnly: () => void;
    filtering: boolean;
    entering: Set<string>;
    fresh: Set<string>;
    cursor: string | undefined;
    sheetOpen: boolean;
    // the run the sheet shows
    stageRunId: string | undefined;
    openLine: (target: LineTarget, e?: React.MouseEvent) => void;
    onOpenChunk: (effortOref: string, chunk: string) => void;
    staleCount: number;
    staleOpen: boolean;
    onToggleStale: () => void;
    more: number;
    expanded: boolean;
    onToggleMore: () => void;
}) {
    const row = (l: BriefLine) => (
        <motion.div
            key={l.id}
            layout
            variants={cardVariants}
            initial={entering.has(keyOf(l)) ? "initial" : false}
            animate="animate"
            exit="exit"
            transition={ROW_TRANSITION}
        >
            <BriefRunRow
                model={model}
                line={l}
                focused={cursor === l.id}
                fresh={fresh.has(keyOf(l))}
                selected={sheetOpen && stageRunId === l.runOid}
                onOpenSheet={l.target != null ? (e) => openLine(l.target, e) : undefined}
                onOpenChunk={onOpenChunk}
            />
        </motion.div>
    );
    // unfiltered, the head's "N live" already counts what all holds
    const chips = kindFilterShown(runTotal, runKind)
        ? runKindFilter(runKind, onRunKind, filtering ? runCounts : { ...runCounts, all: "" })
        : undefined;
    // the fold sits between the live rows and the ones it opens; a filter hides it, and its matches run on
    const foldAt = filtering ? -1 : lines.findIndex((l) => l.stale);
    const split = foldAt < 0 ? lines.length : foldAt;
    return (
        <Region
            id="sessions"
            empty={empty}
            absent={missing ? couldNotRead("runs") : runKind === "all" ? undefined : `No ${runKind} run is going.`}
            gap="gap-[9px]"
            meta={`${liveN} live`}
            only={only}
            onOnly={onOnly}
            tools={chips?.node}
        >
            <div className="flex flex-col">
                {missing ? <LegMissing what="runs" /> : null}
                {filtering && lines.length === 0 ? <NoMatch /> : null}
                <AnimatePresence initial={false}>
                    {lines.slice(0, split).map(row)}
                    <motion.div key="folds" layout="position" transition={ROW_TRANSITION} className="flex flex-col">
                        <MoreControl n={more} expanded={expanded} onToggle={onToggleMore} />
                        {/* runs the lead marked executing and then never touched again: they are
                            real rows, but a week of silence reads as dead, so they fold */}
                        {staleCount > 0 && !filtering ? (
                            <button
                                type="button"
                                aria-expanded={staleOpen}
                                data-jarvis-brief-stale
                                onClick={onToggleStale}
                                className={cn(LINK_BTN, staleOpen ? "mt-2 mb-0.5" : "mt-0.5")}
                            >
                                {staleOpen ? `Hide ${staleCount}` : `+${staleCount}`}{" "}
                                {staleCount === 1 ? "run" : "runs"} older than 7 days
                            </button>
                        ) : null}
                    </motion.div>
                    {lines.slice(split).map(row)}
                </AnimatePresence>
            </div>
        </Region>
    );
}

export function RunRowView({
    line,
    face,
    focused,
    fresh,
    selected,
    wayBack,
    onOpenSheet,
    onOpenChunk,
    onAnswer,
    onOpenAgent,
    onStop,
}: {
    line: BriefLine;
    face: RunRowFace;
    focused: boolean;
    fresh: boolean;
    selected: boolean;
    // a run's RunWayBack, which draws nothing until its lead or worker stops
    wayBack: React.ReactNode;
    onOpenSheet?: (e: React.MouseEvent) => void;
    onOpenChunk: () => void;
    onAnswer: () => void;
    onOpenAgent: () => void;
    onStop: () => void;
}) {
    const stop = (fn: () => void) => (e: React.MouseEvent) => {
        e.stopPropagation();
        fn();
    };
    // the run moving to another chunk under the user washes the label once
    const chunkFlash = useChangeFlash(face.chunkLabel);
    return (
        <div
            data-jarvis-brief-row="session"
            data-peek={onOpenSheet != null ? "" : undefined}
            {...cursorAttrs(focused)}
            onClick={onOpenSheet}
            className={cn(
                "flex items-center gap-3 py-[7px] hover:bg-surface-hover",
                ROW_BORDER,
                line.nested && "pl-[15px]",
                onOpenSheet != null && "cursor-pointer",
                selected && "bg-surface-selected",
                focused && CURSOR_RING,
                fresh && "fresh-mark"
            )}
        >
            {line.nested ? (
                <span
                    aria-hidden
                    className="-mt-3.5 -mr-[3px] h-[18px] w-[9px] flex-none rounded-bl-[4px] border-b border-l border-edge-strong"
                />
            ) : null}
            <span className={cn("h-[7px] w-[7px] flex-none rounded-full", RUN_DOT[face.dot])} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex min-w-0 items-center gap-2">
                    <span
                        className={cn(
                            "flex-none rounded-[5px] border px-1.5 font-mono text-[10.5px] leading-[17px]",
                            TYPE_BADGE[face.type]
                        )}
                    >
                        {face.type}
                    </span>
                    <span
                        title={line.detail || line.title}
                        className={cn(
                            "min-w-0 truncate text-[13px]",
                            face.stopped ? "text-ink-mid" : "text-ink-hi",
                            face.type === "conductor" && "font-semibold"
                        )}
                    >
                        {line.title}
                    </span>
                </div>
                <div className={cn("flex min-w-0 items-center gap-2", MONO_FAINT)}>
                    <span className="flex-none whitespace-nowrap">
                        {[face.meta, face.elapsed].filter(Boolean).join(" · ")}
                    </span>
                    {face.downWords !== "" ? (
                        <span
                            data-jarvis-run-down
                            className={cn("flex-none whitespace-nowrap font-semibold", TONE_TEXT[face.stateTone])}
                        >
                            {face.downWords}
                        </span>
                    ) : null}
                    {line.fold != null ? (
                        <FoldChip
                            label={line.fold.label}
                            open={line.fold.open}
                            onToggle={() => toggleBriefConductor(line.fold.conductorId)}
                            ariaShow="Show what the conductor started"
                            ariaHide="Hide what the conductor started"
                            turn
                        />
                    ) : null}
                    {line.fold != null && !line.fold.open && line.fold.asking > 0 ? (
                        <span className="flex-none rounded-[5px] border border-asking/45 bg-askingbg px-1.5 font-semibold text-asking">
                            {line.fold.asking} asking
                        </span>
                    ) : null}
                    {face.chunkLabel !== "" ? (
                        <button
                            type="button"
                            title={face.chunkTip}
                            data-jarvis-run-chunk
                            onClick={stop(onOpenChunk)}
                            className={cn(
                                "flex min-w-0 cursor-pointer items-center gap-1 font-mono text-[10.5px] text-muted hover:text-accent-soft",
                                chunkFlash && changeFlashClass
                            )}
                        >
                            <CornerDownRight size={11} aria-hidden className="flex-none" />
                            <span className="truncate">{face.chunkLabel}</span>
                        </button>
                    ) : null}
                </div>
            </div>
            {/* a run starting to ask, stopping or ending brings its control in or out with a fade rather than a cut */}
            <div className="flex min-w-0 items-start justify-end gap-1">
                {wayBack}
                <AnimatePresence initial={false}>
                    {face.asking ? (
                        <motion.button
                            key="answer"
                            type="button"
                            variants={microFade}
                            initial="initial"
                            animate="animate"
                            exit="exit"
                            onClick={stop(onAnswer)}
                            className="cursor-pointer rounded-[6px] border border-asking/35 bg-asking/12 px-2 py-[3px] text-[10.5px] font-bold text-asking hover:bg-asking/20"
                        >
                            Answer
                        </motion.button>
                    ) : null}
                </AnimatePresence>
                <AnimatePresence initial={false}>
                    {face.canStop ? (
                        <motion.button
                            key="stop"
                            type="button"
                            title="Stop this session"
                            variants={microFade}
                            initial="initial"
                            animate="animate"
                            exit="exit"
                            onClick={stop(onStop)}
                            className={cn(SMALL_BTN, "text-ink-mid hover:border-error/50 hover:text-error")}
                        >
                            Stop
                        </motion.button>
                    ) : null}
                </AnimatePresence>
                <button type="button" onClick={stop(onOpenAgent)} className={SMALL_BTN}>
                    Open
                </button>
            </div>
            <span
                className={cn(
                    "w-[62px] flex-none text-right font-mono text-[11px] font-semibold",
                    TONE_TEXT[face.stateTone]
                )}
            >
                {face.state}
            </span>
        </div>
    );
}

// A Runs row reads its live run and the roster, and hooks cannot run inside the region's map, so the row
// is its own component.
const NO_RUN = atom<Run | undefined>(undefined);
export function BriefRunRow({
    model,
    line,
    focused,
    fresh,
    selected,
    onOpenSheet,
    onOpenChunk,
}: {
    model: AgentsViewModel;
    line: BriefLine;
    focused: boolean;
    fresh: boolean;
    selected: boolean;
    onOpenSheet?: (e?: React.MouseEvent) => void; // Answer and Open fall back to the sheet with no gesture
    onOpenChunk: (effortOref: string, chunk: string) => void;
}) {
    const run = useAtomValue((line.runOid ? runAtom(line.runOid) : NO_RUN) as Atom<Run | undefined>);
    const agents = useAtomValue(model.agentsAtom);
    const lineage = useAtomValue(model.lineageAtom);
    const projects = useAtomValue(projectsAtom);
    const channelPath = useAtomValue(channelPathAtom(run?.channeloid));
    const index = useAtomValue(briefEffortIndexAtom);
    const asker = run != null ? leadAsker(run, agents) : agents.find((a) => a.id === line.agentId);
    // a dead lead's task workers still run, so a cancel counts them too
    const liveCount = run != null ? runLiveWorkers(run, agents, lineage).length : 0;
    const face = runRowFace({
        line,
        run,
        asking: run != null ? asker != null : line.state === "asking",
        project: runProject(run, channelPath, projects),
        effort: run?.effortref != null ? index.get(run.effortref.effortoid) : undefined,
    });
    return (
        <RunRowView
            line={line}
            face={face}
            focused={focused}
            fresh={fresh}
            selected={selected}
            wayBack={
                line.runOid != null ? (
                    <RunWayBack
                        channelId={run?.channeloid ?? ""}
                        runId={line.runOid}
                        stopped={face.down}
                        liveCount={liveCount}
                    />
                ) : null
            }
            onOpenSheet={onOpenSheet}
            onOpenChunk={() => onOpenChunk(face.effortOref, face.chunk)}
            onAnswer={() => (asker != null ? openAsk(model, asker) : onOpenSheet?.())}
            onOpenAgent={() => {
                const worker = run != null ? leadWorker(run, agents) : undefined;
                const id = worker?.id ?? line.agentId;
                if (id != null) {
                    jumpToAgent(model, id);
                } else {
                    onOpenSheet?.();
                }
            }}
            onStop={() => run != null && confirmCancelRun(run.channeloid ?? "", run.id, liveCount, briefUndo.error)}
        />
    );
}
