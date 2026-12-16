// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A finished run's body at the top of the Run tab's Tasks view: its filed report, or with none its sealed evidence
// (what it built, named as landed only once it is, then the run's own numbers). Ported from the run sheet, which drew it until the sheet was removed;
// doneBody, builtHeading and evidenceLines in runsheetmodel.ts decide what it says. A live run shows neither.

import { viewFade } from "@/app/element/motiontokens";
import { Skeleton } from "@/app/element/skeleton";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { RunReportView } from "@/app/view/jarvis/runreportview";
import { builtHeading, doneBody, evidenceLines } from "@/app/view/jarvis/runsheetmodel";
import { taskBriefs } from "@/app/view/orchestrate/dagdigest";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { ArrowUpRight } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { openRunDiff } from "./agentdiffnav";
import type { AgentsViewModel } from "./agents";
import { runAtom } from "./channelsstore";
import { needsEvidenceSeal } from "./runcompletion";
import type { RunInfo } from "./runlineage";
import { SectionLabel } from "./sectionlabel";

const LINK =
    "cursor-pointer font-mono text-[10.5px] text-accent-soft hover:text-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent";
// past this many changed files the list says how many more rather than drawing them
const FILES_SHOWN = 8;

export function RunDoneBody({ model, info }: { model: AgentsViewModel; info: RunInfo }) {
    const run = useAtomValue(runAtom(info.runId));
    // a run sealed before evidence existed is backfilled once; the mirrored update re-renders this with it present
    useEffect(() => {
        if (run != null && needsEvidenceSeal(run)) {
            fireAndForget(() =>
                RpcApi.SealRunEvidenceCommand(TabRpcClient, { channelid: info.channelId, runid: run.id })
            );
        }
    }, [run?.id, run?.status, run?.evidence]);
    const body = run != null ? doneBody(run) : null;
    // a run finishing under the open tab fades its body in (motion-system: content swap); keyed by run, so another
    // run's tab shows its body at once
    return (
        <AnimatePresence key={info.runId} initial={false} mode="wait">
            {body != null ? (
                <motion.div
                    key={body}
                    data-workspace-run-done={body}
                    variants={viewFade}
                    initial="initial"
                    animate="animate"
                    className="pb-[14px]"
                >
                    {body === "report" ? (
                        <RunReportView model={model} run={run} />
                    ) : (
                        <Evidence model={model} run={run} info={info} />
                    )}
                </motion.div>
            ) : null}
        </AnimatePresence>
    );
}

function Evidence({ model, run, info }: { model: AgentsViewModel; run: Run; info: RunInfo }) {
    const ev = run.evidence;
    if (ev == null) {
        return (
            <div data-workspace-run-done-sealing className="flex flex-col gap-[11px] pt-[18px]">
                <Skeleton className="h-[30px] rounded-[8px]" />
                <span className="text-[12px] text-ink-mid">Sealing this run's evidence…</span>
            </div>
        );
    }
    const briefs = taskBriefs(info.dag);
    const commits = info.digest?.report?.commits ?? [];
    const files = ev.files ?? [];
    const lines = evidenceLines(ev, info.digest);
    return (
        <div className="flex flex-col gap-4 pt-4" data-evidence-block>
            <div className="flex flex-col gap-[9px]">
                <SectionLabel>{builtHeading(run)}</SectionLabel>
                {commits.length > 0
                    ? commits.map((c) => (
                          <div
                              key={`${c.taskid}:${c.commit}`}
                              className="grid grid-cols-[72px_minmax(0,1fr)] items-baseline gap-3 border-b border-edge-faint py-[9px]"
                          >
                              <span className="font-mono text-[11px] font-medium text-ink-mid">
                                  {c.commit.slice(0, 7)}
                              </span>
                              <span className="min-w-0 text-[12.5px] leading-[1.35] text-ink-hi">
                                  {briefs.get(c.taskid)?.label || c.taskid}
                              </span>
                          </div>
                      ))
                    : files.slice(0, FILES_SHOWN).map((f) => (
                          <button
                              key={f.path}
                              type="button"
                              onClick={() => fireAndForget(() => openRunDiff(model, run, f.path))}
                              className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 border-b border-edge-faint py-[9px] text-left hover:bg-surface-hover"
                          >
                              <span className="truncate font-mono text-[11.5px] text-ink-hi">{f.path}</span>
                              <span className="font-mono text-[10.5px]">
                                  <span className="text-diff-added">+{f.add}</span>{" "}
                                  <span className="text-diff-removed">−{f.del}</span>
                              </span>
                          </button>
                      ))}
                {commits.length === 0 && files.length === 0 ? (
                    <span className="text-[12px] text-muted">It changed nothing in the repository.</span>
                ) : null}
                {commits.length === 0 && files.length > FILES_SHOWN ? (
                    <span className="font-mono text-[10.5px] text-muted">+{files.length - FILES_SHOWN} more files</span>
                ) : null}
            </div>
            <div className="flex flex-col gap-[7px]">
                <SectionLabel>sealed evidence</SectionLabel>
                <div data-evidence-lines className="flex flex-col font-mono text-[11px] leading-[1.6] text-secondary">
                    {lines.map((l) => (
                        <span key={l}>{l}</span>
                    ))}
                </div>
                {ev.summary ? (
                    <p className="text-pretty text-[12px] leading-[1.55] text-secondary">{ev.summary}</p>
                ) : null}
                <button
                    type="button"
                    onClick={() => fireAndForget(() => openRunDiff(model, run))}
                    className={cn(LINK, "inline-flex items-center gap-1 self-start")}
                >
                    open the repository diff
                    <ArrowUpRight size={11} aria-hidden />
                </button>
            </div>
        </div>
    );
}
