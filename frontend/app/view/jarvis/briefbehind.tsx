// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Behind you: what landed since your last visit, grouped by day, then Shipped over the last seven days
// under its own kind filter.

import { TickNumber } from "@/app/element/ticknumber";
import { ViewSwap } from "@/app/element/viewswap";
import { cn } from "@/util/util";
import { SHIPPED_CAP } from "./briefingmodel";
import { markBriefingSeen } from "./briefingstore";
import { LegMissing, MoreControl, NoMatch, RegionHead, REGIONS, runKindFilter } from "./briefprimitives";
import { SHIPPED_LABEL, type BriefLine, type LineGroup, type LineTarget, type RunKindFilter } from "./briefrows";
import { CURSOR_RING, cursorAttrs, MONO_FAINT, ROW_BORDER, TONE_TEXT, TYPE_BADGE } from "./briefstyle";
import { briefUndo } from "./briefundo";

export function BehindRegion({
    sectionRef,
    since,
    deltaTotal,
    only,
    onOnly,
    groups,
    cursor,
    openLine,
    more,
    expanded,
    onToggleMore,
    shippedTotal,
    shippedMissing,
    shippedLines,
    shippedKind,
    onShippedKind,
    shippedCounts,
    shippedFilterShown,
    shippedOpen,
    onToggleShipped,
    filtering,
    sheetOpen,
    stageRunId,
}: {
    // the dwell's in-view observer watches this section
    sectionRef: (el: HTMLElement | null) => void;
    since: string;
    // every delta row before the filter: mark seen acts on all of them, not on the matches
    deltaTotal: number;
    only: boolean;
    onOnly: () => void;
    // the delta's day groups as drawn (folded, filtered, capped), Shipped excluded
    groups: LineGroup[];
    cursor: string | undefined;
    openLine: (target: LineTarget, e?: React.MouseEvent) => void;
    more: number;
    expanded: boolean;
    onToggleMore: () => void;
    // every shipped run the kind filter keeps, before the cap
    shippedTotal: number;
    // the snapshot could not read the runs leg, which Shipped is read from
    shippedMissing: boolean;
    shippedLines: BriefLine[];
    shippedKind: RunKindFilter;
    onShippedKind: (k: RunKindFilter) => void;
    // each kind chip's count label (kindLabels)
    shippedCounts: Record<RunKindFilter, string>;
    shippedFilterShown: boolean;
    shippedOpen: boolean;
    onToggleShipped: () => void;
    filtering: boolean;
    sheetOpen: boolean;
    // the run the sheet shows
    stageRunId: string | undefined;
}) {
    const deltaRowsN = groups.reduce((n, g) => n + g.lines.length, 0);
    const shippedFilter = shippedFilterShown ? runKindFilter(shippedKind, onShippedKind, shippedCounts) : null;
    return (
        <section ref={sectionRef} data-jarvis-brief-region="behind" className="flex flex-col gap-[9px]">
            {/* the head is the same show-only button the other regions have; since and mark seen sit beside
                it, since a control cannot nest inside a button */}
            <div className="flex items-center gap-[9px]">
                <RegionHead id="behind" label={REGIONS.behind.label} meta="" only={only} onOnly={onOnly} />
                <span className={cn("flex-none", MONO_FAINT)}>{since}</span>
                {deltaTotal > 0 ? (
                    <button
                        type="button"
                        data-jarvis-brief-mark-seen
                        onClick={() => {
                            const undo = markBriefingSeen();
                            briefUndo.notify("Marked seen", undo);
                        }}
                        className="flex-none cursor-pointer whitespace-nowrap font-mono text-[10.5px] text-accent-soft hover:underline"
                    >
                        mark seen
                    </button>
                ) : null}
            </div>
            <div className="flex flex-col">
                {deltaTotal === 0 ? (
                    <div className="px-[11px] py-[7px] text-[12.5px] text-ink-mid">
                        Nothing new since you last looked.
                    </div>
                ) : deltaRowsN === 0 ? (
                    <NoMatch />
                ) : null}
                {groups.map((g) => (
                    <div key={g.label} className="flex flex-col">
                        <div className="px-[11px] pb-0.5 pt-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[.09em] text-muted">
                            {g.label}
                        </div>
                        {g.lines.map((l) => (
                            <DeltaRowView
                                key={l.id}
                                line={l}
                                focused={cursor === l.id}
                                onOpen={l.target != null ? (e) => openLine(l.target, e) : undefined}
                            />
                        ))}
                    </div>
                ))}
                <MoreControl n={more} expanded={expanded} onToggle={onToggleMore} />
                <div className="flex items-center gap-2 px-[11px] pb-0.5 pt-3 font-mono text-[10.5px] font-bold uppercase tracking-[.09em] text-muted">
                    <span>{SHIPPED_LABEL}</span>
                    <TickNumber value={shippedTotal} className="font-normal tracking-[.04em]" />
                    {shippedFilter?.menu ? (
                        <span className="ml-auto font-normal normal-case tracking-normal">{shippedFilter.node}</span>
                    ) : null}
                </div>
                {shippedFilter != null && !shippedFilter.menu ? (
                    <div className="px-[11px] pb-1">{shippedFilter.node}</div>
                ) : null}
                {shippedMissing ? <LegMissing what="shipped runs" /> : null}
                {/* another kind picked trades the whole list, so it fades in rather than cutting */}
                <ViewSwap swapKey={shippedKind} className="flex flex-col">
                    {shippedTotal === 0 && !shippedMissing ? (
                        <div className="px-[11px] py-[7px] text-[12.5px] text-ink-mid">
                            {shippedKind === "all"
                                ? "Nothing shipped in the last seven days."
                                : `No ${shippedKind} run shipped in the last seven days.`}
                        </div>
                    ) : filtering && shippedLines.length === 0 ? (
                        <NoMatch />
                    ) : null}
                    {shippedLines.map((l) => (
                        <ShippedRowView
                            key={l.id}
                            line={l}
                            focused={cursor === l.id}
                            selected={
                                sheetOpen &&
                                stageRunId != null &&
                                l.target != null &&
                                "oref" in l.target &&
                                l.target.oref === "run:" + stageRunId
                            }
                            onOpen={l.target != null ? (e) => openLine(l.target, e) : undefined}
                        />
                    ))}
                </ViewSwap>
                {shippedTotal > SHIPPED_CAP && !filtering ? (
                    <button
                        type="button"
                        data-jarvis-brief-shipped-more
                        onClick={onToggleShipped}
                        className="cursor-pointer self-start px-[11px] py-[7px] font-mono text-[10.5px] text-accent-soft hover:underline"
                    >
                        {shippedOpen ? "show less" : `+${shippedTotal - SHIPPED_CAP} more`}
                    </button>
                ) : null}
            </div>
        </section>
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
