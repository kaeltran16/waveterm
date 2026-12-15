// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A finished run's report, structured (design L508-537): the lead line, then each section with its count,
// a commit hash that opens its diff, and the task tag. A report the sections cannot hold whole renders as markdown
// instead. "raw markdown" shows the file as filed.

import { viewFade } from "@/app/element/motiontokens";
import { openRunDiff } from "@/app/view/agents/agentdiffnav";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { InlineMarkdown } from "@/app/view/agents/inlinemarkdown";
import { MarkdownMessage } from "@/app/view/agents/markdownmessage";
import { SectionLabel } from "@/app/view/agents/sectionlabel";
import { cn, fireAndForget } from "@/util/util";
import { ArrowUpRight } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { memo, useState } from "react";
import { briefUndo } from "./briefundo";
import { parseRunReport, type ReportItem } from "./runreport";

const LINK = "cursor-pointer font-mono text-[10.5px] text-accent-soft hover:text-accent";
const DOT: Record<ReportItem["dot"], string> = {
    ok: "bg-success",
    warn: "bg-asking",
    accent: "bg-accent-soft",
    faint: "bg-edge-strong",
    muted: "bg-ink-mid",
};

// memoized: the run tab re-renders on the 1s clock, and a long report's rows are worth skipping when the run is unchanged
export const RunReportView = memo(function RunReportView({
    model,
    run,
    compact,
}: {
    model: AgentsViewModel;
    run: Run;
    compact?: boolean;
}) {
    const [raw, setRaw] = useState(false);
    const report = parseRunReport(run.report ?? "");
    if (report == null) {
        return null;
    }
    const structured = report.sections != null;
    const face = structured ? "structured" : "markdown";
    return (
        <div data-jarvis-run-report className={cn("flex flex-col", compact ? "gap-2.5" : "gap-3.5 pt-4")}>
            <div className="flex items-center gap-2.5">
                <SectionLabel>run report</SectionLabel>
                {/* the markdown face opens with the title itself */}
                <span className="min-w-0 truncate font-mono text-[10.5px] text-muted">
                    {structured ? report.title : ""}
                </span>
                <span className="flex-1" />
                <button type="button" onClick={() => setRaw(!raw)} className={cn(LINK, "flex-none")}>
                    {raw ? (structured ? "structured" : "rendered") : "raw markdown"}
                </button>
                <button
                    type="button"
                    onClick={() => {
                        void navigator.clipboard?.writeText(run.report ?? "");
                        briefUndo.notify("Copied the run report");
                    }}
                    className={cn(LINK, "flex-none")}
                >
                    copy
                </button>
            </div>
            {structured && report.lead !== "" ? (
                <div className="break-words font-mono text-[11px] leading-[1.55] text-secondary">
                    <InlineMarkdown text={report.lead} />
                </div>
            ) : null}
            {/* the toggle trades the structured report for the file as filed: the new face fades in where the old
                one was (no exit, so the two never stack) */}
            <AnimatePresence initial={false} mode="wait">
                <motion.div
                    key={raw ? "raw" : face}
                    variants={viewFade}
                    initial="initial"
                    animate="animate"
                    data-jarvis-run-report-face={raw ? "raw" : face}
                    className={cn("flex flex-col", compact ? "gap-2.5" : "gap-3.5")}
                >
                    {raw ? (
                        <pre className="m-0 max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-[8px] border border-border bg-surface px-[13px] py-3 font-mono text-[11px] leading-[1.6] text-secondary">
                            {run.report}
                        </pre>
                    ) : (
                        <>
                            {structured ? null : (
                                <MarkdownMessage
                                    text={run.report ?? ""}
                                    breaks
                                    className="min-w-0 break-words text-[12.5px] leading-[1.55] text-ink-hi"
                                />
                            )}
                            {report.sections?.map((sec) => (
                                <div key={sec.heading} className="flex flex-col gap-0.5">
                                    <div className="flex items-center gap-2 pb-1">
                                        <SectionLabel>{sec.heading}</SectionLabel>
                                        <span className="font-mono text-[10.5px] text-muted">{sec.count}</span>
                                    </div>
                                    {sec.items.map((it, n) => (
                                        <div
                                            key={n}
                                            className="flex items-baseline gap-2.5 border-b border-edge-faint py-[7px]"
                                        >
                                            <span
                                                className={cn(
                                                    "h-1.5 w-1.5 flex-none -translate-y-px rounded-full",
                                                    DOT[it.dot]
                                                )}
                                            />
                                            {it.hash !== "" ? (
                                                <button
                                                    type="button"
                                                    title="Open this commit's diff"
                                                    onClick={() => fireAndForget(() => openRunDiff(model, run))}
                                                    className="w-16 flex-none cursor-pointer text-left font-mono text-[11px] text-accent-soft hover:underline"
                                                >
                                                    {it.hash}
                                                </button>
                                            ) : null}
                                            <span
                                                className={cn(
                                                    "min-w-0 flex-1 text-pretty break-words text-[12.5px] leading-[1.5]",
                                                    it.dim ? "text-ink-mid" : "text-ink-hi"
                                                )}
                                            >
                                                <InlineMarkdown text={it.text} />
                                            </span>
                                            {it.tag !== "" ? (
                                                <span className="flex-none rounded-[5px] border border-edge-mid px-1.5 font-mono text-[10.5px] leading-[17px] text-ink-mid">
                                                    {it.tag}
                                                </span>
                                            ) : null}
                                        </div>
                                    ))}
                                </div>
                            ))}
                            <button
                                type="button"
                                onClick={() => fireAndForget(() => openRunDiff(model, run))}
                                className={cn(LINK, "inline-flex items-center gap-1 self-start")}
                            >
                                open the repository diff
                                <ArrowUpRight size={11} aria-hidden />
                            </button>
                        </>
                    )}
                </motion.div>
            </AnimatePresence>
        </div>
    );
});
