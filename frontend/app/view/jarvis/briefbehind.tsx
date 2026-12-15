// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Behind you line: what finished and moved since you last looked, with the rest of the 7-day window one click
// away in History, the tab Hub's pane rests on (hubhistorytab.tsx), which BehindHistory draws.

import { PaneReveal } from "@/app/element/panereveal";
import { TickNumber } from "@/app/element/ticknumber";
import { datedChars } from "@/app/view/agents/sessionstime";
import { cn } from "@/util/util";
import { atom, useSetAtom, type PrimitiveAtom } from "jotai";
import { Check, Flag, ScrollText, Workflow, type LucideIcon } from "lucide-react";
import type { BehindLineModel } from "./briefbehindline";
import { markBriefingSeen } from "./briefingstore";
import type { HistoryRows } from "./briefnav";
import { LegMissing, NoMatch } from "./briefprimitives";
import { historyText, type BriefLine, type HistoryMark, type HistoryOutcome, type LineTarget } from "./briefrows";
import { CURSOR_RING, cursorAttrs, MONO_FAINT, REGION_LABEL } from "./briefstyle";
import { briefUndo } from "./briefundo";

// whether the Waiting tray is open: the toolbar chip opens it, and so does the line's "N unverified"
export const briefTrayOpenAtom = atom(false) as PrimitiveAtom<boolean>;

const FACT = "flex-none whitespace-nowrap font-mono text-[11px] text-ink-mid";
const FACT_N = "text-secondary";
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

type OpenLine = (target: LineTarget, e?: React.MouseEvent) => void;

const plural = (n: number, word: string) => `${word}${n === 1 ? "" : "s"}`;

export function BehindLine({
    lineRef,
    behind,
    runsMissing,
    onOpenLatest,
    historyShown,
    onHistory,
}: {
    // the dwell's in-view observer watches this line
    lineRef: (el: HTMLElement | null) => void;
    behind: BehindLineModel;
    // the snapshot could not read the runs leg, so no run count here can be trusted
    runsMissing: boolean;
    onOpenLatest: OpenLine;
    // History is the pane's shown tab
    historyShown: boolean;
    onHistory: () => void;
}) {
    const openTray = useSetAtom(briefTrayOpenAtom);

    const latest = behind.latest;
    return (
        <div
            ref={lineRef}
            data-jarvis-behind-line
            className="flex min-h-[40px] flex-none items-center gap-4 rounded-[10px] border border-border bg-surface px-3.5 py-2"
        >
            <span data-jarvis-behind="since" className={cn(REGION_LABEL, "whitespace-nowrap text-ink-mid")}>
                {behind.since}
            </span>
            {runsMissing ? <LegMissing what="shipped runs" /> : null}
            {latest != null && !runsMissing ? (
                <span data-jarvis-behind="finished" className={FACT}>
                    <span className={FACT_N}>{behind.finished}</span> {plural(behind.finished, "run")} finished
                </span>
            ) : null}
            {behind.unverified > 0 ? (
                <button
                    type="button"
                    data-jarvis-behind="unverified"
                    title="Open them in Waiting on you"
                    onClick={() => openTray(true)}
                    className={cn(
                        "flex-none cursor-pointer whitespace-nowrap rounded-[4px] font-mono text-[11px] text-asking hover:underline",
                        FOCUS
                    )}
                >
                    <TickNumber value={behind.unverified} /> unverified
                </button>
            ) : null}
            {latest != null ? (
                <>
                    <span data-jarvis-behind="moved" className={FACT}>
                        <span className={FACT_N}>{behind.moved}</span> {plural(behind.moved, "initiative")} moved
                    </span>
                    <button
                        type="button"
                        data-jarvis-behind="latest"
                        data-peek={latest.target != null ? "" : undefined}
                        disabled={latest.target == null}
                        title={latest.title}
                        onClick={(e) => onOpenLatest(latest.target, e)}
                        className={cn(
                            "min-w-0 flex-1 truncate rounded-[4px] text-left text-[12.5px] text-secondary",
                            latest.target != null && "cursor-pointer hover:text-ink-hi",
                            FOCUS
                        )}
                    >
                        <span className="mr-2 font-mono text-[11px] text-muted">latest {latest.time}</span>
                        {latest.title}
                    </button>
                </>
            ) : (
                <span data-jarvis-behind="nothing" className="min-w-0 flex-1 truncate text-[12.5px] text-ink-mid">
                    {runsMissing ? null : "nothing new since you last looked"}
                </span>
            )}
            {runsMissing ? null : (
                <span data-jarvis-behind="counts" className={cn(FACT, "text-muted")}>
                    today <span className={FACT_N}>{behind.today}</span> · week{" "}
                    <span className={FACT_N}>{behind.week}</span>
                </span>
            )}
            <button
                type="button"
                data-jarvis-behind="history"
                aria-pressed={historyShown}
                onClick={onHistory}
                className={cn(
                    "flex-none cursor-pointer rounded-[6px] border border-edge-strong px-2 py-0.5 font-mono text-[10.5px] font-semibold text-secondary hover:text-ink-hi",
                    historyShown && "bg-surface-hover text-ink-hi",
                    FOCUS
                )}
            >
                History
            </button>
        </div>
    );
}

export type BehindHistoryProps = {
    behind: BehindLineModel;
    // what the filter keeps of behind.history
    rows: HistoryRows;
    runsMissing: boolean;
    filtering: boolean;
    openDay: string | null;
    onDay: (label: string | null) => void;
    cursor: string | undefined;
    onOpen: OpenLine;
};

export function BehindHistory({
    behind,
    rows,
    runsMissing,
    filtering,
    openDay,
    onDay,
    cursor,
    onOpen,
}: BehindHistoryProps) {
    // mark seen acts on everything new, not on the matches
    const anyNew = behind.history.since.length > 0;
    const noMatch =
        filtering && rows.since.length + rows.earlierToday.length + rows.days.flatMap((d) => d.lines).length === 0;
    // a burst of moves shares a minute: the clock prints once, on its first row
    const list = (lines: BriefLine[]) => {
        const dated = datedChars(lines.map((l) => l.age));
        return lines.map((l, i) => (
            <HistoryRow
                key={l.id}
                line={l}
                dated={dated}
                clock={i > 0 && lines[i - 1].age === l.age ? "" : l.age}
                focused={cursor === l.id}
                onOpen={onOpen}
            />
        ));
    };
    return (
        <div
            role="region"
            aria-label="Behind you"
            data-jarvis-history
            className="@container/history flex min-h-0 flex-1 flex-col overflow-y-auto px-2.5 pb-3 pt-3"
        >
            <div data-jarvis-history-head className="flex flex-none items-center gap-[9px] px-[11px]">
                <span className={cn(REGION_LABEL, "text-ink-mid")}>Behind you</span>
                <span className="h-px min-w-3 flex-1 bg-edge-mid" />
                {runsMissing ? null : (
                    <span className={cn("flex-none", MONO_FAINT)}>
                        {behind.today} today · {behind.week} this week
                    </span>
                )}
                {anyNew ? (
                    <button
                        type="button"
                        data-jarvis-brief-mark-seen
                        onClick={() => {
                            const undo = markBriefingSeen();
                            briefUndo.notify("Marked seen", undo);
                        }}
                        className={cn(
                            "flex-none cursor-pointer whitespace-nowrap rounded-[4px] font-mono text-[10.5px] text-accent-soft hover:underline",
                            FOCUS
                        )}
                    >
                        mark seen
                    </button>
                ) : null}
            </div>
            {runsMissing ? <LegMissing what="shipped runs" /> : null}
            {noMatch ? <NoMatch /> : null}
            {!anyNew && !runsMissing ? (
                <div className="px-[11px] pt-2.5 text-[12.5px] text-ink-mid">Nothing new since you last looked.</div>
            ) : null}
            {rows.since.length > 0 ? (
                <>
                    <GroupHead label="Since you looked" meta={behind.since.replace(/^since (today )?/, "")} />
                    {list(rows.since)}
                </>
            ) : null}
            {rows.earlierToday.length > 0 ? (
                <>
                    <GroupHead
                        label="Earlier today"
                        meta={`${rows.earlierN} ${plural(behind.history.earlierToday.length, "run")}`}
                    />
                    {list(rows.earlierToday)}
                </>
            ) : null}
            {rows.days.length > 0 ? (
                <div className="flex flex-none flex-wrap gap-1.5 px-[11px] pb-1 pt-3">
                    {rows.days.map((d) => (
                        <button
                            key={d.label}
                            type="button"
                            data-jarvis-history-day={d.label}
                            aria-expanded={openDay === d.label}
                            onClick={() => onDay(openDay === d.label ? null : d.label)}
                            className={cn(
                                "cursor-pointer rounded-[6px] border px-2 py-[3px] font-mono text-[10.5px] text-ink-mid hover:text-ink-hi",
                                openDay === d.label ? "border-edge-strong bg-surface-hover" : "border-border",
                                FOCUS
                            )}
                        >
                            {d.label} <span className={FACT_N}>{d.n}</span>
                        </button>
                    ))}
                </div>
            ) : null}
            {rows.days.map((d) => (
                <PaneReveal key={d.label} open={openDay === d.label} className="flex-none">
                    {list(d.lines)}
                </PaneReveal>
            ))}
        </div>
    );
}

function GroupHead({ label, meta }: { label: string; meta: string }) {
    return (
        <div
            data-jarvis-history-group={label}
            className="flex flex-none items-baseline gap-2 px-[11px] pb-[3px] pt-2.5 font-mono text-[10.5px]"
        >
            <span className="font-semibold text-secondary">{label}</span>
            <span className="text-muted">{meta}</span>
        </div>
    );
}

const MARK_ICON: Record<HistoryMark, LucideIcon> = { initiative: Flag, run: Workflow, record: ScrollText };

function Outcome({ outcome, className }: { outcome: Exclude<HistoryOutcome, null>; className: string }) {
    return outcome === "unverified" ? (
        <span
            data-jarvis-history-outcome={outcome}
            className={cn("items-center gap-[5px] font-mono text-[10.5px] font-semibold text-asking", className)}
        >
            <span className="h-1.5 w-1.5 rounded-full bg-asking" />
            unverified
        </span>
    ) : (
        <span
            data-jarvis-history-outcome={outcome}
            className={cn("items-center gap-1 font-mono text-[10.5px] font-semibold text-success", className)}
        >
            <Check size={11} strokeWidth={2.4} aria-hidden />
            landed
        </span>
    );
}

function HistoryRow({
    line,
    clock,
    dated,
    focused,
    onOpen,
}: {
    line: BriefLine;
    // "" when the row above printed the same minute
    clock: string;
    // the characters the list's times need once one carries its date, null when all are today's
    dated: number | null;
    focused: boolean;
    onOpen: OpenLine;
}) {
    const { text, meta, tip, outcome, mark } = historyText(line);
    const opens = line.target != null;
    const Icon = MARK_ICON[mark];
    return (
        <div
            data-jarvis-brief-row={line.group}
            data-peek={opens ? "" : undefined}
            {...cursorAttrs(focused)}
            title={tip}
            onClick={opens ? (e) => onOpen(line.target, e) : undefined}
            className={cn(
                "grid flex-none items-start gap-x-2.5 rounded-[9px] border-b border-edge-faint px-[11px] pb-[9px] pt-2 hover:bg-surface-hover",
                // under 420px the outcome column goes and the outcome leads the meta line, so the title keeps its width
                dated == null
                    ? "grid-cols-[40px_minmax(0,1fr)_auto] @max-[420px]/history:grid-cols-[34px_minmax(0,1fr)]"
                    : "grid-cols-[auto_minmax(0,1fr)_auto] @max-[420px]/history:grid-cols-[auto_minmax(0,1fr)]",
                opens ? "cursor-pointer" : "cursor-default",
                focused && CURSOR_RING
            )}
        >
            <span
                style={dated != null ? { width: `${dated}ch` } : undefined}
                className="pt-0.5 font-mono text-[11px] whitespace-nowrap text-muted"
            >
                {clock}
            </span>
            <span className="flex min-w-0 flex-col gap-[3px]">
                <span className="flex min-w-0 items-center gap-[7px]">
                    <Icon size={14} strokeWidth={1.8} className="flex-none text-ink-mid" aria-label={mark} />
                    <span className="truncate text-[13.5px] font-medium leading-[1.35] text-ink-hi">{line.title}</span>
                </span>
                {text !== "" ? (
                    <span className="line-clamp-2 pl-[21px] text-[12.5px] leading-[1.45] text-ink-mid">{text}</span>
                ) : null}
                {meta !== "" || outcome != null ? (
                    <span className="flex min-w-0 items-center gap-[7px] pl-[21px] font-mono text-[10.5px] text-muted">
                        {outcome != null ? (
                            <Outcome outcome={outcome} className="hidden flex-none @max-[420px]/history:flex" />
                        ) : null}
                        <span className="truncate">{meta}</span>
                    </span>
                ) : null}
            </span>
            {outcome != null ? (
                <Outcome outcome={outcome} className="flex pt-[3px] @max-[420px]/history:hidden" />
            ) : null}
        </div>
    );
}
