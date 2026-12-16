// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A finished initiative's report (boards Main and HG-Questions): a header, one card of six questions whose rows open in
// place, and the landing footer. conductorreportmodel.ts decides every word; the Conductor tab draws it as its whole
// body, the Initiative tab in its report card's place.

import { composerReveal, turnTransition } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { ContinueField, useContinue } from "@/app/view/jarvis/effortcontinue";
import { mergeEffort } from "@/app/view/jarvis/effortmerge";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { ChevronRight, CircleCheck, FileText, GitMerge, Shield, TriangleAlert } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { AgentsViewModel } from "./agents";
import {
    conductorReport,
    hasRange,
    type ChangeGroupView,
    type ConductorReport,
    type ReportGuard,
    type ReportLine,
    type ReportQuestion,
    type ReportQuestionKey,
    type ReportRef,
    type ReportTone,
} from "./conductorreportmodel";
import { openChangeRange, openReportRef, reportRepo, useChangeMap } from "./conductorreportstore";

// the six area colors in the model's order, and the same at 35% for tests
const AREA = ["bg-graphlane-1", "bg-graphlane-6", "bg-graphlane-4", "bg-graphlane-3", "bg-graphlane-2", "bg-ink-mid"];
const AREA_TEST = [
    "bg-graphlane-1/35",
    "bg-graphlane-6/35",
    "bg-graphlane-4/35",
    "bg-graphlane-3/35",
    "bg-graphlane-2/35",
    "bg-ink-mid/35",
];

const ANSWER_INK: Record<ReportTone, string> = { ok: "text-success", warn: "text-warning", plain: "text-foreground" };
const DOT: Record<ReportTone, string> = { ok: "bg-success", warn: "bg-warning", plain: "bg-ink-faint" };
const GUARD_INK: Record<ReportTone, string> = { ok: "text-success", warn: "text-warning", plain: "text-ink-mid" };
const BADGE_INK = { done: "text-success", review: "text-warning" };
const BADGE_DOT = { done: "bg-success ring-success/20", review: "bg-warning ring-warning/20" };

const LINK =
    "cursor-pointer text-[12px] font-semibold whitespace-nowrap text-accent-soft hover:text-foreground disabled:cursor-default disabled:text-ink-faint";
const REF =
    "cursor-pointer rounded-[5px] border border-edge-mid px-[6px] font-mono text-[10.5px] leading-[17px] whitespace-nowrap text-accent-soft hover:border-edge-strong hover:text-foreground";
const SECONDARY_BTN =
    "cursor-pointer rounded-[8px] border border-edge-mid bg-surface-raised px-3 py-[6px] text-[12px] font-semibold text-ink-mid hover:border-edge-strong hover:bg-surface-hover hover:text-secondary disabled:cursor-default disabled:opacity-50";
const PRIMARY_BTN =
    "cursor-pointer rounded-[8px] bg-accent px-4 py-[6px] text-[12px] font-semibold text-background hover:bg-accenthover disabled:cursor-default disabled:opacity-50";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
// a run's uuid or a full sha would crowd the line out of its column; the title keeps the whole ref
const RUN_LABEL = 8;
const SHA_LABEL = 9;
const NO_RANGE_TITLE = "No commits recorded for this landing";
const refLabel = (r: ReportRef) =>
    r.kind === "run" ? `run:${r.id.slice(0, RUN_LABEL)}` : r.kind === "commit" ? r.sha.slice(0, SHA_LABEL) : r.text;

export type ReportHost = {
    // the plan on chunk n: the Initiative tab from the Conductor tab, the row itself on the Initiative tab
    onChunk: (n: number) => void;
    onFile: (path: string) => void;
};

// null for an initiative that filed no report data: the caller draws its report card
export function useConductorReport(model: AgentsViewModel, effort: Effort): ConductorReport | null {
    const map = useChangeMap(effort);
    const now = useAtomValue(model.structuralNowAtom);
    return useMemo(() => conductorReport({ effort, map, now }), [effort, map, now]);
}

const okMap = (r: ConductorReport): EffortChangeMap | null => (r.changes.kind === "ok" ? r.changes.map : null);

export function ReportBody({
    model,
    effort,
    report,
    host,
}: {
    model: AgentsViewModel;
    effort: Effort;
    report: ConductorReport;
    host: ReportHost;
}) {
    // every row starts closed, one open at a time
    const [open, setOpen] = useState<ReportQuestionKey | null>(null);
    const repo = reportRepo(effort, okMap(report));
    const onRef = (ref: ReportRef) => openReportRef(model, effort, ref, repo, host.onChunk);
    const map = okMap(report);
    return (
        <div data-conductor-report={report.header.badge} className="flex flex-none flex-col gap-4">
            <Header header={report.header} onFile={host.onFile} />
            <section
                aria-label="Report"
                className="flex flex-col overflow-hidden rounded-[10px] border border-edge-mid bg-surface-raised"
            >
                {report.questions.map((q, i) => (
                    <Question
                        key={q.key}
                        q={q}
                        first={i === 0}
                        open={open === q.key}
                        onToggle={() => setOpen(open === q.key ? null : q.key)}
                    >
                        {q.key === "break" ? (
                            <Break
                                report={report}
                                status={q.sub}
                                repo={repo}
                                onRef={onRef}
                                onDiff={(file) => map && openChangeRange(model, effort, map, file)}
                            />
                        ) : (
                            <Lines lines={q.lines} repo={repo} onRef={onRef} />
                        )}
                    </Question>
                ))}
            </section>
        </div>
    );
}

function Header({ header, onFile }: { header: ConductorReport["header"]; onFile: (path: string) => void }) {
    return (
        <header className="flex flex-col gap-2 px-[2px]">
            <div className="flex items-center gap-[9px]">
                <span
                    aria-hidden
                    className={cn("h-[6px] w-[6px] flex-none rounded-full ring-[3px]", BADGE_DOT[header.badge])}
                />
                <span data-report-title className="min-w-0 flex-1 truncate text-[12px] text-ink-mid">
                    {header.title}
                </span>
                <span
                    data-report-badge={header.badge}
                    className={cn(
                        "flex-none rounded-[6px] border border-border bg-surface-raised px-2 py-[2px] font-mono text-[10.5px] font-semibold",
                        BADGE_INK[header.badge]
                    )}
                >
                    {header.badge}
                </span>
            </div>
            {header.summary ? (
                <div
                    data-report-summary
                    className="text-[17px] leading-[1.35] font-semibold tracking-[-0.005em] break-words text-foreground"
                >
                    {header.summary}
                </div>
            ) : null}
            <div className="flex items-center gap-2 text-[12px] text-muted">
                <span data-report-meta>{header.meta}</span>
                {header.report ? (
                    <>
                        <span aria-hidden className="text-edge-strong">
                            ·
                        </span>
                        <button
                            type="button"
                            data-report-file
                            title="Open the full report as a File tab"
                            onClick={() => onFile(header.report!)}
                            className="flex cursor-pointer items-center gap-[5px] font-mono text-[11px] text-accent-soft hover:text-foreground"
                        >
                            <FileText size={11} aria-hidden />
                            report.md
                        </button>
                    </>
                ) : null}
            </div>
        </header>
    );
}

function Question({
    q,
    first,
    open,
    onToggle,
    children,
}: {
    q: ReportQuestion;
    first: boolean;
    open: boolean;
    onToggle: () => void;
    children: ReactNode;
}) {
    return (
        <div data-report-question={q.key} className={cn("flex flex-col", !first && "border-t border-border")}>
            <button
                type="button"
                aria-expanded={open}
                onClick={onToggle}
                className={cn(
                    "grid h-[46px] cursor-pointer grid-cols-[172px_minmax(0,1fr)_12px] items-center gap-x-[14px] px-[14px] text-left transition-colors hover:bg-surface-hover",
                    open && "bg-surface-hover"
                )}
            >
                <span className="truncate text-[12.5px] text-ink-mid">{q.question}</span>
                <span className="flex min-w-0 items-center gap-2">
                    {q.tone === "ok" ? (
                        <CircleCheck size={14} strokeWidth={2.4} aria-label="ok" className="flex-none text-success" />
                    ) : null}
                    {q.tone === "warn" ? (
                        <TriangleAlert
                            size={14}
                            strokeWidth={2.4}
                            aria-label="look at this"
                            className="flex-none text-warning"
                        />
                    ) : null}
                    <span
                        data-report-answer={q.tone}
                        className={cn("flex-none text-[15px] font-semibold tabular-nums", ANSWER_INK[q.tone])}
                    >
                        {q.answer}
                    </span>
                    <span data-report-sub className="min-w-0 truncate text-[12px] text-muted">
                        {q.sub}
                    </span>
                </span>
                <ChevronRight
                    size={12}
                    strokeWidth={2.2}
                    aria-hidden
                    style={turnTransition}
                    className={cn(
                        "transition-transform motion-reduce:transition-none",
                        open ? "rotate-90 text-secondary" : "text-ink-faint"
                    )}
                />
            </button>
            <PaneReveal open={open}>
                <div data-report-detail className="bg-surface-hover">
                    {children}
                </div>
            </PaneReveal>
        </div>
    );
}

function Refs({ refs, repo, onRef }: { refs: ReportRef[]; repo: string | null; onRef: (ref: ReportRef) => void }) {
    if (refs.length === 0) {
        return <span />;
    }
    return (
        <span className="flex flex-wrap justify-end gap-1">
            {refs.map((r) =>
                // a commit with no known repository has nowhere to open
                r.kind === "commit" && repo == null ? (
                    <span
                        key={r.text}
                        data-report-ref={r.kind}
                        title={r.text}
                        className={cn(REF, "cursor-default text-ink-mid")}
                    >
                        {refLabel(r)}
                    </span>
                ) : (
                    <button
                        key={r.text}
                        type="button"
                        data-report-ref={r.kind}
                        data-report-ref-text={r.text}
                        title={r.text}
                        onClick={() => onRef(r)}
                        className={REF}
                    >
                        {refLabel(r)}
                    </button>
                )
            )}
        </span>
    );
}

function Lines({ lines, repo, onRef }: { lines: ReportLine[]; repo: string | null; onRef: (ref: ReportRef) => void }) {
    if (lines.length === 0) {
        return null;
    }
    return (
        <div className="flex flex-col gap-[7px] pt-[2px] pr-[14px] pb-[14px] pl-[200px] @max-[520px]:pl-[14px]">
            {lines.map((l, i) => (
                <div
                    key={i}
                    data-report-line={l.tone}
                    className="grid grid-cols-[7px_minmax(0,1fr)_auto] items-baseline gap-x-[9px] text-[12.5px] leading-[1.45]"
                >
                    <span aria-hidden className={cn("h-[6px] w-[6px] -translate-y-px rounded-full", DOT[l.tone])} />
                    <span className="min-w-0 break-words text-secondary">{l.text}</span>
                    <Refs refs={l.refs} repo={repo} onRef={onRef} />
                </div>
            ))}
        </div>
    );
}

function Guard({ g, repo, onRef }: { g: ReportGuard; repo: string | null; onRef: (ref: ReportRef) => void }) {
    return (
        <div data-report-guard={g.tone} className="grid grid-cols-[14px_minmax(0,1fr)_auto] items-start gap-x-[10px]">
            <Shield size={13} strokeWidth={2.2} aria-hidden className={cn("mt-[2px]", GUARD_INK[g.tone])} />
            <span className="flex min-w-0 flex-col gap-[2px] text-[12.5px] leading-[1.45]">
                <span className="text-[12px] text-muted">Failed if: {lowerFirst(g.risk)}</span>
                <span className="break-words text-ink-hi">{g.text}</span>
            </span>
            <Refs refs={g.refs} repo={repo} onRef={onRef} />
        </div>
    );
}

function Break({
    report,
    status,
    repo,
    onRef,
    onDiff,
}: {
    report: ConductorReport;
    // the row's sub-line: the counts, or the map's loading line or failure
    status: string;
    repo: string | null;
    onRef: (ref: ReportRef) => void;
    onDiff: (file?: string) => void;
}) {
    const changes = report.changes;
    const noRange = changes.kind === "ok" && !hasRange(changes.map);
    return (
        <div className="flex flex-col gap-[14px] px-[14px] pt-1 pb-4">
            {report.guards.length > 0 ? (
                <div className="flex flex-col gap-[10px]">
                    {report.guards.map((g, i) => (
                        <Guard key={i} g={g} repo={repo} onRef={onRef} />
                    ))}
                </div>
            ) : null}
            <div
                data-report-map={changes.kind}
                className="flex flex-col gap-[9px] rounded-[8px] border border-border bg-surface px-3 pt-3 pb-2"
            >
                <div className="flex items-center gap-[10px]">
                    <span className="text-[12px] font-semibold text-secondary">What it touched</span>
                    {changes.kind === "ok" ? (
                        <span className="font-mono text-[11px] text-muted">
                            {changes.map.files} files <span className="text-diff-added">+{changes.map.add}</span>{" "}
                            <span className="text-diff-removed">−{changes.map.del}</span>
                        </span>
                    ) : null}
                    <span className="flex-1" />
                    <button
                        type="button"
                        data-report-map-diff
                        disabled={changes.kind !== "ok" || noRange}
                        title={noRange ? NO_RANGE_TITLE : undefined}
                        onClick={() => onDiff()}
                        className={LINK}
                    >
                        Open the diff
                    </button>
                </div>
                {changes.kind === "ok" ? (
                    <ChangeMapView groups={changes.groups} onDiff={onDiff} />
                ) : (
                    <span
                        data-report-map-message
                        className={cn("pb-1 text-[12px]", changes.kind === "error" ? "text-error" : "text-muted")}
                    >
                        {status}
                    </span>
                )}
            </div>
        </div>
    );
}

function ChangeMapView({ groups, onDiff }: { groups: ChangeGroupView[]; onDiff: (file?: string) => void }) {
    // one folder picked at a time, the others dimmed in the bar
    const [picked, setPicked] = useState<string | null>(null);
    const dim = (name: string) => picked != null && picked !== name;
    return (
        <>
            <div aria-hidden className="flex h-2 gap-[2px] overflow-hidden rounded-[4px]">
                {groups.map((g) => (
                    <span
                        key={g.name}
                        data-report-bar={g.name}
                        data-report-dim={dim(g.name) || undefined}
                        title={`${g.name} · ${g.split}`}
                        style={{ flex: g.code + g.test, ...turnTransition }}
                        className={cn(
                            "flex min-w-[4px] transition-opacity motion-reduce:transition-none",
                            dim(g.name) && "opacity-40"
                        )}
                    >
                        <span style={{ flex: g.code }} className={AREA[g.color]} />
                        <span style={{ flex: g.test }} className={AREA_TEST[g.color]} />
                    </span>
                ))}
            </div>
            <div className="-mx-[6px] flex flex-col">
                {groups.map((g) => {
                    const on = picked === g.name;
                    return (
                        <div
                            key={g.name}
                            data-report-group={g.name}
                            className={cn("flex flex-col rounded-[6px]", on && "bg-surface-raised")}
                        >
                            <button
                                type="button"
                                aria-expanded={on}
                                onClick={() => setPicked(on ? null : g.name)}
                                className="grid h-7 cursor-pointer grid-cols-[8px_minmax(0,1fr)_118px_104px] items-center gap-x-[10px] rounded-[6px] px-[6px] text-left hover:bg-surface-hover"
                            >
                                <span aria-hidden className={cn("h-2 w-2 rounded-[2px]", AREA[g.color])} />
                                <span className="truncate font-mono text-[11.5px] text-ink-hi">{g.name}</span>
                                <span className="text-right text-[11.5px] text-ink-mid tabular-nums">{g.split}</span>
                                <span className="text-right font-mono text-[11px]">
                                    <span className="text-diff-added">+{g.add}</span>{" "}
                                    <span className="text-diff-removed">−{g.del}</span>
                                </span>
                            </button>
                            <PaneReveal open={on} variants={composerReveal}>
                                <div className="flex items-baseline gap-[14px] pr-[6px] pb-2 pl-6">
                                    <span
                                        data-report-group-top
                                        className="flex flex-1 flex-wrap gap-x-[14px] gap-y-[3px] font-mono text-[11px] text-ink-mid"
                                    >
                                        {g.top.map((t) => (
                                            <span key={t}>{t}</span>
                                        ))}
                                    </span>
                                    <button
                                        type="button"
                                        data-report-group-diff
                                        disabled={g.paths.length === 0}
                                        title={g.paths[0] ? `Opens the range on ${g.paths[0]}` : undefined}
                                        onClick={() => onDiff(g.paths[0])}
                                        className={LINK}
                                    >
                                        Diff of these
                                    </button>
                                </div>
                            </PaneReveal>
                        </div>
                    );
                })}
            </div>
            <div className="flex gap-[14px] pt-[2px] text-[11px] text-ink-faint">
                <span className="flex items-center gap-[5px]">
                    <span aria-hidden className="h-[6px] w-[10px] rounded-[2px] bg-graphlane-1" />
                    code
                </span>
                <span className="flex items-center gap-[5px]">
                    <span aria-hidden className="h-[6px] w-[10px] rounded-[2px] bg-graphlane-1/35" />
                    tests
                </span>
                <span>grouped by top-level folder</span>
            </div>
        </>
    );
}

// the landing: Merge and Open the diff on a branch in review, the landed check once it is on main; and Continue, which
// takes the initiative up again either way
export function ReportFooter({
    model,
    effort,
    report,
    inline,
}: {
    model: AgentsViewModel;
    effort: Effort;
    report: ConductorReport;
    // in a scrolling flow it is a card; pinned it spans the tab's bottom edge
    inline?: boolean;
}) {
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState<string | null>(null);
    const continuing = useContinue(effort);
    const f = report.footer;
    const map = okMap(report);
    const noRange = map != null && !hasRange(map);
    // a held merge stays in review: the landing line names the hold and Merge stays as the retry
    const merge = () => {
        setBusy(true);
        setFailed(null);
        fireAndForget(async () => {
            try {
                // the result lands on the effort's merge state, which the landing line reads
                await mergeEffort(effort.oid);
            } catch (e) {
                setFailed(`Merge failed · ${message(e)}`);
            } finally {
                setBusy(false);
            }
        });
    };
    return (
        <footer
            data-report-footer
            className={cn(
                "flex flex-none flex-col bg-surface py-[11px]",
                inline ? "rounded-[10px] border border-edge-mid px-[14px]" : "border-t border-border px-[18px]"
            )}
        >
            <div className="flex items-center gap-[10px]">
                {f.landed ? (
                    <CircleCheck
                        data-report-landed
                        size={14}
                        strokeWidth={2.2}
                        aria-hidden
                        className="flex-none text-success"
                    />
                ) : (
                    <GitMerge size={14} aria-hidden className="flex-none text-ink-mid" />
                )}
                <span
                    data-report-landing
                    title={failed ?? f.landing}
                    className={cn(
                        "min-w-0 flex-1 truncate font-mono text-[11.5px]",
                        failed != null ? "text-error" : "text-ink-mid"
                    )}
                >
                    {failed ?? f.landing}
                </span>
                <button
                    type="button"
                    data-report-open-diff
                    disabled={map == null || noRange}
                    title={
                        map == null
                            ? report.questions.find((q) => q.key === "break")?.sub
                            : noRange
                              ? NO_RANGE_TITLE
                              : undefined
                    }
                    onClick={() => map && openChangeRange(model, effort, map)}
                    className={cn(SECONDARY_BTN, "flex-none")}
                >
                    Open the diff
                </button>
                {continuing.open ? null : (
                    <button
                        type="button"
                        data-report-continue
                        disabled={busy}
                        onClick={continuing.start}
                        className={cn(SECONDARY_BTN, "flex-none")}
                    >
                        Continue
                    </button>
                )}
                {f.canMerge ? (
                    <button
                        type="button"
                        data-report-merge
                        data-primary={f.mergePrimary ? "" : undefined}
                        disabled={busy}
                        onClick={merge}
                        className={cn(f.mergePrimary ? PRIMARY_BTN : SECONDARY_BTN, "flex-none")}
                    >
                        Merge
                    </button>
                ) : null}
            </div>
            <ContinueField effort={effort} />
        </footer>
    );
}
