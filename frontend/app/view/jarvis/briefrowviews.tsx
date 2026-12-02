// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// One row component per Brief region, each drawn to the design's own anatomy
// (docs/prototype/jarvis-brief-editing.dc.html). The regions stopped sharing one LineRow because the
// design gives them different anatomies: Waiting acts in place, Runs is two lines under a type badge,
// Behind you is two lines under a wording column.

import { useChangeFlash } from "@/app/element/motionhooks";
import { changeFlashClass, microFade } from "@/app/element/motiontokens";
import { getSettingsKeyAtom } from "@/app/store/global";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import { ChevronDown, ChevronRight, CornerDownRight, Pause } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";
import type { AutonomyFace } from "./autonomymodel";
import type { QueueAct } from "./briefingmodel";
import type { BriefLine, RunRowFace } from "./briefrows";
import { CURSOR_RING, cursorAttrs, MONO_FAINT, ROW_BORDER, SMALL_BTN, TONE_TEXT } from "./briefstyle";
import type { InitiativeResume } from "./initiativework";
import { ticketUrl } from "./jiraticket";
import { ProgressBar } from "./progressbar";
import { TicketKeyLink } from "./ticketbarview";

const PULSE = "pulse-dot-slow";

export function WaitingRow({
    line,
    focused,
    fresh,
    acts,
    pulse,
    onOpen,
    onAct,
}: {
    line: BriefLine;
    focused: boolean;
    fresh: boolean;
    acts: QueueAct[];
    // the attention glow on the kind word, until the row is answered (an initiative's check-in)
    pulse?: boolean;
    onOpen?: (e: React.MouseEvent) => void;
    onAct: (act: QueueAct) => void;
}) {
    return (
        <div
            data-jarvis-brief-row="queue"
            data-peek={onOpen != null ? "" : undefined}
            {...cursorAttrs(focused)}
            onClick={onOpen}
            className={cn(
                "flex items-center gap-[13px] py-1.5 hover:bg-surface-hover",
                ROW_BORDER,
                onOpen != null && "cursor-pointer",
                focused && CURSOR_RING,
                fresh && "fresh-mark"
            )}
        >
            <span className="w-[92px] flex-none truncate">
                <span
                    data-jarvis-queue-kind
                    className={cn(
                        "font-mono text-[10.5px] font-semibold tracking-[.02em]",
                        TONE_TEXT[line.kindTone],
                        pulse && "pulse-glow"
                    )}
                >
                    {line.kind}
                </span>
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
                <span
                    title={line.why ? `${line.title} — ${line.why}` : line.title}
                    className="truncate text-[13px] text-ink-hi"
                >
                    {line.title}
                    {line.why ? <span className="text-ink-mid"> — {line.why}</span> : null}
                </span>
                {line.detail ? (
                    <span
                        data-jarvis-queue-latest
                        title={line.detail}
                        className="truncate font-mono text-[11px] text-muted"
                    >
                        {line.detail}
                    </span>
                ) : null}
            </span>
            <span className="w-[200px] flex-none truncate text-right font-mono text-[11px] text-ink-mid">
                {line.meta}
            </span>
            {/* one width for every row, the width of "just now" at 11px mono, so the column stays aligned */}
            <span
                data-jarvis-queue-age
                className={cn(
                    "w-[58px] flex-none whitespace-nowrap text-right font-mono text-[11px] font-semibold",
                    TONE_TEXT[line.kindTone]
                )}
            >
                {line.age}
            </span>
            {acts.map((act) => (
                <button
                    key={act.kind}
                    type="button"
                    data-jarvis-queue-act={act.kind}
                    data-primary={act.primary ? "" : undefined}
                    onClick={(e) => {
                        e.stopPropagation();
                        onAct(act);
                    }}
                    className={cn(
                        "min-w-[66px] flex-none cursor-pointer whitespace-nowrap rounded-[6px] border px-1.5 py-[3px] font-mono text-[10.5px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                        act.primary
                            ? "border-accent bg-accent font-bold text-background hover:border-accent-300 hover:bg-accent-300"
                            : "border-edge-mid text-secondary hover:border-edge-strong hover:text-ink-hi"
                    )}
                >
                    {act.label}
                </button>
            ))}
        </div>
    );
}

// Work on / Go to it. In flow at a fixed width and shown by opacity, so the row never reflows under the
// cursor, and a hidden button can still be tabbed to.
function WorkOnButton({ resume, focused, onWork }: { resume: InitiativeResume; focused: boolean; onWork: () => void }) {
    const go = resume.kind === "go";
    return (
        <button
            type="button"
            data-jarvis-work-on={resume.kind}
            title={go ? "Go to the agent open on this initiative (w)" : "Work on this in a new agent (w)"}
            onClick={(e) => {
                e.stopPropagation();
                onWork();
            }}
            className={cn(
                "flex w-[84px] flex-none cursor-pointer items-center justify-center gap-1.5 rounded-[6px] border py-[3px] font-mono text-[10.5px] font-semibold opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                go
                    ? "border-success/45 bg-success/12 text-success"
                    : "border-accent/45 bg-accentbg text-accent-soft hover:text-accent-50",
                focused && "opacity-100"
            )}
        >
            {go ? "Go to it" : "Work on"}
            <span className="rounded-[4px] border border-current/35 px-1 text-[10.5px] leading-[15px]">w</span>
        </button>
    );
}

// Run autonomously's column: every live row holds it, so the meta and state columns line up row to row
const RUN_AUTO_SLOT = "w-[124px] flex-none";

// Run autonomously, on a row the conductor does not drive. Shown like Work on: by hover or the cursor.
function RunAutonomouslyButton({ focused, onRun }: { focused: boolean; onRun: () => void }) {
    return (
        <button
            type="button"
            data-jarvis-run-autonomously
            title="Start a kickoff; then the conductor works it alone"
            onClick={(e) => {
                e.stopPropagation();
                onRun();
            }}
            className={cn(
                SMALL_BTN,
                RUN_AUTO_SLOT,
                "whitespace-nowrap font-mono opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                focused && "opacity-100"
            )}
        >
            Run autonomously
        </button>
    );
}

// the state word of an initiative the conductor drives: a live dot while it works, pause bars while it waits
function AutonomyMark({ mark }: { mark: AutonomyFace["mark"] }) {
    if (mark === "live") {
        return <span className="h-1.5 w-1.5 flex-none rounded-full bg-accent ring-[3px] ring-accent/20" />;
    }
    if (mark === "paused") {
        return <Pause size={9} aria-hidden className="flex-none" />;
    }
    return null;
}

// the line under an autonomous initiative's title: the conductor's latest move, or who paused it and when
function AutonomyLine({ face }: { face: AutonomyFace }) {
    return (
        <div
            data-jarvis-autonomy-line
            className={cn("flex min-w-0 items-baseline gap-2 pl-[105px] pr-[110px]", MONO_FAINT)}
        >
            <span className={cn("flex-none", face.who === "conductor" ? "text-accent-soft" : "text-ink-mid")}>
                {face.who}
            </span>
            {face.when !== "" ? <span className="flex-none text-ink-mid">{face.when}</span> : null}
            <span title={face.text} className="min-w-0 truncate">
                {face.text}
            </span>
        </div>
    );
}

export function InitiativeRow({
    line,
    focused,
    fresh,
    expanded,
    titleSlot,
    resume,
    onOpen,
    onWork,
    onRunAutonomously,
    onContextMenu,
}: {
    line: BriefLine;
    focused: boolean;
    fresh: boolean;
    expanded: boolean;
    // the rename input replaces the title in place, keeping the progress, meta and state columns
    titleSlot?: ReactNode;
    // where the initiative was left and what Work on does; absent on an archived initiative
    resume?: InitiativeResume;
    onOpen: () => void;
    onWork?: () => void;
    // offered on a live initiative the conductor does not drive
    onRunAutonomously?: () => void;
    onContextMenu?: (e: React.MouseEvent) => void;
}) {
    const p = line.progress ?? { done: 0, total: 0, pct: 0 };
    const site = useAtomValue(getSettingsKeyAtom("jira:site"));
    const ticket = line.ticket ?? "";
    const auto = line.autonomy;
    // the conductor moving the initiative to another state washes the word once
    const stateFlash = useChangeFlash(auto?.state);
    return (
        <div
            role="button"
            tabIndex={-1}
            aria-expanded={expanded}
            aria-label={expanded ? `Collapse ${line.title}` : `Open ${line.title}`}
            data-jarvis-brief-row="initiative"
            {...cursorAttrs(focused)}
            onClick={onOpen}
            onContextMenu={onContextMenu}
            className={cn(
                "group relative flex cursor-pointer flex-col gap-[3px] border px-[11px] py-[7px]",
                expanded
                    ? "rounded-t-[10px] border-border bg-surface-selected"
                    : "rounded-[9px] border-transparent border-b-edge-faint hover:bg-surface-hover",
                focused && CURSOR_RING,
                fresh && "fresh-mark"
            )}
        >
            <div className="flex min-w-0 items-center gap-[13px]">
                <span className="flex w-[92px] flex-none items-center gap-[7px]">
                    <ProgressBar
                        pct={p.pct}
                        tone={line.stateTone === "asking" ? "asking" : "success"}
                        className="h-1 min-w-0 flex-1 rounded-[2px]"
                    />
                    <span className="flex-none font-mono text-[10.5px] text-ink-mid">
                        {p.done}/{p.total}
                    </span>
                </span>
                {titleSlot ?? (
                    <span
                        title={line.note ? `${line.title} — ${line.note}` : line.title}
                        className="min-w-0 flex-1 truncate text-[13px] text-ink-hi"
                    >
                        {line.title}
                        {line.note ? <span className="text-ink-mid"> — {line.note}</span> : null}
                    </span>
                )}
                <span
                    data-jarvis-brief-meta
                    className="w-[190px] flex-none truncate text-right font-mono text-[11px] text-ink-mid"
                >
                    {ticket !== "" && line.meta.startsWith(ticket) ? (
                        <>
                            <TicketKeyLink ticketKey={ticket} url={ticketUrl(site, ticket)} />
                            {line.meta.slice(ticket.length)}
                        </>
                    ) : (
                        line.meta
                    )}
                </span>
                <span
                    data-jarvis-initiative-state={auto != null ? auto.state : undefined}
                    className={cn(
                        "flex w-[76px] flex-none items-center justify-end gap-1.5 truncate text-right font-mono text-[11px] font-semibold",
                        TONE_TEXT[line.stateTone],
                        stateFlash && changeFlashClass
                    )}
                >
                    {auto != null ? <AutonomyMark mark={auto.mark} /> : null}
                    {line.state}
                </span>
                {auto == null && onRunAutonomously != null ? (
                    <RunAutonomouslyButton focused={focused} onRun={onRunAutonomously} />
                ) : null}
                {auto != null ? (
                    // the conductor works it, so there is nothing to start or Work on; the columns keep their width
                    <>
                        <span className={RUN_AUTO_SLOT} />
                        <span className="w-[84px] flex-none" />
                    </>
                ) : resume != null && onWork != null ? (
                    <WorkOnButton resume={resume} focused={focused} onWork={onWork} />
                ) : null}
                {expanded ? (
                    <ChevronDown size={12} aria-hidden className="flex-none text-muted" />
                ) : (
                    <ChevronRight size={12} aria-hidden className="flex-none text-muted" />
                )}
            </div>
            {auto != null ? (
                <AutonomyLine face={auto} />
            ) : resume != null ? (
                // lined up under the title, past the progress column
                <div className={cn("flex min-w-0 items-baseline gap-2 pl-[105px] pr-[110px]", MONO_FAINT)}>
                    <span
                        className={cn(
                            "flex flex-none items-center gap-[5px]",
                            resume.kind === "go" ? "text-success" : "text-ink-mid"
                        )}
                    >
                        <span
                            className={cn(
                                "h-1.5 w-1.5 rounded-full",
                                resume.kind === "go" ? "bg-success" : "bg-ink-faint"
                            )}
                        />
                        {resume.status}
                    </span>
                    {resume.kind === "work" && resume.when !== "" ? (
                        <>
                            <span className="flex-none text-ink-mid">{resume.when}</span>
                            <span title={resume.note} className="min-w-0 truncate">
                                {resume.note}
                            </span>
                        </>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}

const DOT = {
    live: cn("bg-success", PULSE),
    asking: cn("bg-asking", PULSE),
    done: "bg-success/45",
    idle: "bg-feed-glyph",
};
const TYPE_BADGE = {
    orchestrator: "border-accent-soft/35 text-accent-soft",
    agent: "border-edge-mid text-ink-mid",
    "quick run": "border-edge-mid text-secondary",
};

export function RunRowView({
    line,
    face,
    focused,
    fresh,
    selected,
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
                onOpenSheet != null && "cursor-pointer",
                selected && "bg-surface-selected",
                focused && CURSOR_RING,
                fresh && "fresh-mark"
            )}
        >
            <span className={cn("h-[7px] w-[7px] flex-none rounded-full", DOT[face.dot])} />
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
                        title={line.title}
                        className={cn("min-w-0 truncate text-[13px]", face.stopped ? "text-ink-mid" : "text-ink-hi")}
                    >
                        {line.title}
                    </span>
                </div>
                <div className={cn("flex min-w-0 items-center gap-2", MONO_FAINT)}>
                    <span className="flex-none whitespace-nowrap">
                        {face.meta} · {face.elapsed}
                    </span>
                    {face.chunkLabel !== "" ? (
                        <button
                            type="button"
                            title="Open this chunk"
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
            <span
                className={cn(
                    "w-[62px] flex-none text-right font-mono text-[11px] font-semibold",
                    TONE_TEXT[face.stateTone]
                )}
            >
                {face.state}
            </span>
            {/* a run starting to ask, or ending, brings its control in or out with a fade rather than a cut */}
            <div className="flex flex-none justify-end gap-1">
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
                <button type="button" onClick={stop(onOpenAgent)} className={SMALL_BTN}>
                    Open
                </button>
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
            </div>
        </div>
    );
}

export function DeltaRowView({
    line,
    focused,
    onOpen,
}: {
    line: BriefLine;
    focused: boolean;
    onOpen?: (e: React.MouseEvent) => void;
}) {
    return (
        <div
            data-jarvis-brief-row="delta"
            data-peek={onOpen != null ? "" : undefined}
            {...cursorAttrs(focused)}
            onClick={onOpen}
            className={cn(
                "flex gap-[13px] py-[7px]",
                line.note ? "items-start" : "items-center",
                ROW_BORDER,
                onOpen != null && "cursor-pointer hover:bg-surface-hover",
                focused && CURSOR_RING
            )}
        >
            <span
                className={cn(
                    "w-28 flex-none truncate font-mono text-[10.5px] font-semibold",
                    line.note && "pt-0.5",
                    TONE_TEXT[line.kindTone]
                )}
            >
                {line.kind}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span title={line.title} className="truncate text-[13px] text-ink-hi">
                    {line.title}
                </span>
                {line.note ? (
                    <span title={line.note} className="line-clamp-2 text-[12px] leading-4 text-ink-mid">
                        {line.note}
                    </span>
                ) : null}
                {line.detail ? <span className={cn("truncate", MONO_FAINT)}>{line.detail}</span> : null}
            </div>
            <span
                className={cn(
                    "min-w-12 flex-none whitespace-nowrap text-right font-mono text-[11px] text-ink-mid",
                    line.note && "pt-0.5"
                )}
            >
                {line.state}
            </span>
        </div>
    );
}

export function ShippedRowView({
    line,
    focused,
    selected,
    onOpen,
}: {
    line: BriefLine;
    focused: boolean;
    selected: boolean;
    onOpen?: (e: React.MouseEvent) => void;
}) {
    return (
        <div
            data-jarvis-brief-row="shipped"
            data-peek={onOpen != null ? "" : undefined}
            {...cursorAttrs(focused)}
            onClick={onOpen}
            className={cn(
                "flex items-start gap-3 py-[7px] hover:bg-surface-hover",
                ROW_BORDER,
                onOpen != null ? "cursor-pointer" : "cursor-default",
                selected && "bg-surface-selected",
                focused && CURSOR_RING
            )}
        >
            <span className="mt-1.5 h-[7px] w-[7px] flex-none rounded-full bg-success/45" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex min-w-0 items-start gap-2">
                    {line.runType ? (
                        <span
                            className={cn(
                                "flex-none rounded-[5px] border px-1.5 font-mono text-[10.5px] leading-[17px]",
                                TYPE_BADGE[line.runType]
                            )}
                        >
                            {line.runType}
                        </span>
                    ) : null}
                    <span title={line.title} className="line-clamp-2 min-w-0 text-[13px] leading-[18px] text-ink-hi">
                        {line.title}
                    </span>
                    {line.fresh ? (
                        <span className="flex-none rounded-[5px] border border-accent/40 px-1.5 font-mono text-[10.5px] leading-4 text-accent-soft">
                            new
                        </span>
                    ) : null}
                </div>
                {line.initiative ? (
                    <span className="truncate font-mono text-[10.5px] text-ink-mid">
                        {line.initiative.title}
                        {line.initiative.chunk ? (
                            <>
                                <span className="text-ink-faint"> · </span>
                                <span className="text-muted">{line.initiative.chunk}</span>
                            </>
                        ) : null}
                    </span>
                ) : null}
                {line.detail ? <span className={cn("truncate", MONO_FAINT)}>{line.detail}</span> : null}
            </div>
            {line.hasReport ? (
                <span className="flex-none pt-px font-mono text-[10.5px] text-ink-mid">report</span>
            ) : null}
            <span className="min-w-12 flex-none whitespace-nowrap pt-px text-right font-mono text-[11px] text-ink-mid">
                {line.state}
            </span>
        </div>
    );
}
