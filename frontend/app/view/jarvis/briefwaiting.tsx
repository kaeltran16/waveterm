// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Waiting on you: the queue's summary card, its rows behind a reveal, and the acknowledge-all control.

import { cardVariants, MOTION, paneReveal } from "@/app/element/motiontokens";
import { cn } from "@/util/util";
import { AnimatePresence, motion } from "motion/react";
import { INITIATIVE_CHECKIN_KIND } from "./autonomymodel";
import { queueActions, type QueueAct, type QueueRow, type QueueSummary } from "./briefingmodel";
import { keyOf, NoMatch, Region } from "./briefprimitives";
import type { BriefLine } from "./briefrows";
import { CURSOR_RING, cursorAttrs, ROW_BORDER, SMALL_BTN, TONE_TEXT } from "./briefstyle";

export function WaitingRegion({
    queue,
    countLabel,
    lines,
    summary,
    open,
    shown,
    only,
    onOnly,
    onToggle,
    ackable,
    onAckAll,
    entering,
    fresh,
    cursor,
    onOpenRow,
    onAct,
}: {
    queue: QueueRow[];
    // the head's count, "N of M" while a filter is active
    countLabel: string | undefined;
    lines: BriefLine[];
    summary: QueueSummary | null;
    // the summary's own toggle
    open: boolean;
    // whether the rows are drawn: open, or a filter is reaching into them
    shown: boolean;
    only: boolean;
    onOnly: () => void;
    onToggle: () => void;
    ackable: number;
    onAckAll: () => void;
    entering: Set<string>;
    fresh: Set<string>;
    cursor: string | undefined;
    // a click hands its event over, so Ctrl can peek instead
    onOpenRow: (q: QueueRow, l: BriefLine, e: React.MouseEvent) => void;
    onAct: (q: QueueRow, l: BriefLine, act: QueueAct) => void;
}) {
    const queueOf = (l: BriefLine) => queue.find((q) => "waiting:" + q.key === l.id)!;
    return (
        <Region
            id="waiting"
            alert={queue.length > 0}
            count={countLabel}
            empty={queue.length === 0}
            gap="gap-[9px]"
            meta="gates before asks"
            only={only}
            onOnly={onOnly}
            tools={
                ackable > 1 ? (
                    <button
                        type="button"
                        data-jarvis-queue-ack-all
                        onClick={onAckAll}
                        className={cn(SMALL_BTN, "flex-none font-mono")}
                    >
                        Acknowledge {ackable} unverified
                    </button>
                ) : undefined
            }
        >
            {summary != null ? (
                <div className="flex flex-col gap-[9px]">
                    <QueueSummaryView
                        summary={summary}
                        count={queue.length}
                        expanded={open}
                        error={queue.some((q) => q.tone === "error")}
                        onToggle={onToggle}
                    />
                    <AnimatePresence initial={false}>
                        {shown ? (
                            <motion.div
                                id="jarvis-attention-details"
                                key="attention-details"
                                variants={paneReveal}
                                initial="initial"
                                animate="animate"
                                exit="exit"
                                className="flex flex-col overflow-hidden"
                            >
                                {lines.length === 0 ? <NoMatch /> : null}
                                {lines.map((l) => (
                                    <motion.div
                                        key={l.id}
                                        layout
                                        variants={cardVariants}
                                        initial={entering.has(keyOf(l)) ? "initial" : false}
                                        animate="animate"
                                        exit="exit"
                                        transition={{
                                            duration: MOTION.durMacro,
                                            ease: MOTION.easeFluid,
                                        }}
                                    >
                                        <WaitingRow
                                            line={l}
                                            focused={cursor === l.id}
                                            fresh={fresh.has(keyOf(l))}
                                            acts={queueActions(queueOf(l))}
                                            pulse={queueOf(l).wireKind === INITIATIVE_CHECKIN_KIND}
                                            onOpen={l.target != null ? (e) => onOpenRow(queueOf(l), l, e) : undefined}
                                            onAct={(act) => onAct(queueOf(l), l, act)}
                                        />
                                    </motion.div>
                                ))}
                            </motion.div>
                        ) : null}
                    </AnimatePresence>
                </div>
            ) : null}
        </Region>
    );
}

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

export function QueueSummaryView({
    summary,
    count,
    expanded,
    error,
    onToggle,
}: {
    summary: QueueSummary;
    count: number;
    expanded: boolean;
    error: boolean;
    onToggle: () => void;
}) {
    return (
        <div className="grid w-full grid-cols-[3px_minmax(0,1fr)_auto] items-center gap-3 rounded-[10px] border border-border bg-surface py-[9px] pl-3 pr-[11px]">
            <span className={cn("self-stretch rounded-[2px]", error ? "bg-error" : "bg-asking")} />
            <span className="min-w-0">
                <span data-jarvis-brief-summary-title className="block truncate text-[13px] font-semibold text-ink-hi">
                    {summary.title}
                </span>
                <span
                    data-jarvis-brief-summary-detail
                    className="mt-0.5 block truncate font-mono text-[10.5px] text-ink-mid"
                >
                    {summary.detail}
                </span>
            </span>
            <button
                type="button"
                aria-expanded={expanded}
                aria-controls="jarvis-attention-details"
                onClick={onToggle}
                data-jarvis-brief-attention-summary
                className="flex-none cursor-pointer rounded-[7px] border border-edge-mid bg-surface-raised px-2.5 py-1 font-mono text-[10.5px] font-semibold text-ink-mid hover:border-edge-strong hover:bg-surface-hover hover:text-ink-hi focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
                {expanded ? "Hide" : `Review ${count}`}
            </button>
        </div>
    );
}
