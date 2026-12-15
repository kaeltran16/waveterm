// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A /judge record's card in the Rendered transcript, where the command was typed. The newest is one row while the
// Judge tab shows it, and the whole verdict while it does not (the row grows into it in place); an older one is a row
// that opens in place. Each card reads its own record, so its clock ticking redraws the card alone.

import { AutoHeight } from "@/app/element/autoheight";
import { PaneReveal } from "@/app/element/panereveal";
import { ViewSwap } from "@/app/element/viewswap";
import { globalStore } from "@/app/store/jotaiStore";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import { ChevronRight, CircleX, Scale } from "lucide-react";
import { useState, type ReactNode } from "react";
import { usePaneShown } from "./agentpanes";
import type { AgentsViewModel } from "./agents";
import { clockText } from "./brainstormmodel";
import { SMALL_DOT } from "./brainstormui";
import {
    isJudgeWorking,
    judgeCardMode,
    judgedEntryIndex,
    judgeSteps,
    judgeView,
    type JudgeCardMode,
} from "./judgemodel";
import { judgeRecordsAtom } from "./judgestore";
import { JudgeHeader, JudgeVerdictBody, JudgeWorking, StanceChip, useJudgeNow } from "./judgeverdict";
import { entriesAtomFor } from "./livetranscriptatoms";
import { eventTime } from "./sessionstime";

const STEP_SHORT = { pick: "Forming its own pick", check: "Checking the proposal" } as const;
const SHOWN_IN_TAB = "Shown in the Judge tab";

// scrolls the agent's Rendered transcript to the message a judge judged: its row, or the nearest drawn row before it
// when the timeline does not draw that entry on its own (a step inside a box, a capped head)
export function scrollToJudged(agentId: string, judgedts: number): void {
    const at = judgedEntryIndex(globalStore.get(entriesAtomFor(agentId)), judgedts);
    const feed = document.querySelector(`[data-rendered-feed="${CSS.escape(agentId)}"]`);
    if (at == null || feed == null) {
        return;
    }
    const rows = [...feed.querySelectorAll<HTMLElement>("[data-entry-index]")].filter(
        (el) => Number(el.dataset.entryIndex) <= at
    );
    const row = rows.reduce<HTMLElement | null>(
        (best, el) => (best == null || Number(el.dataset.entryIndex) > Number(best.dataset.entryIndex) ? el : best),
        null
    );
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
}

// the record in a word or two: the step at work and its clock, the verdict's chip, or the failure
function Summary({ record }: { record: JudgeRecord }) {
    const working = isJudgeWorking(record);
    const now = useJudgeNow(working);
    if (working) {
        const step = judgeSteps(record).find((s) => s.status === "active");
        return (
            <>
                <span className="inline-flex min-w-0 items-center gap-[6px] text-success">
                    <span className={cn(SMALL_DOT, "bg-success")} />
                    <span className="truncate">{STEP_SHORT[step?.key ?? "pick"]}</span>
                </span>
                {step?.since != null ? (
                    <span data-judge-card-clock className="flex-none font-mono text-[12px] text-muted">
                        {clockText(now - step.since)}
                    </span>
                ) : null}
            </>
        );
    }
    if (record.verdict != null) {
        return <StanceChip verdict={record.verdict} className="flex-none text-[12px]" />;
    }
    return (
        <span className="inline-flex flex-none items-center gap-[5px] text-error">
            <CircleX size={13} strokeWidth={2.5} aria-hidden />
            The judge failed
        </span>
    );
}

// the one row: what the record is at, and what the row leaves out (the tab shows it; the fold opens it)
function RowHead({ record, mode, aside }: { record: JudgeRecord; mode: JudgeCardMode; aside: ReactNode }) {
    return (
        <>
            <Scale size={15} strokeWidth={2} aria-hidden className="flex-none text-secondary" />
            <span className="flex-none text-secondary">Judge</span>
            <Summary record={record} />
            <span className="flex-1" />
            {aside}
            {mode !== "row" ? (
                <ChevronRight
                    size={14}
                    strokeWidth={2}
                    aria-hidden
                    className={cn("flex-none text-muted transition-transform", mode === "full" && "rotate-90")}
                />
            ) : null}
        </>
    );
}

const ROW = "flex min-w-0 items-center gap-[10px] px-[14px] py-[9px] text-[13.5px]";

export function JudgeCard({
    model,
    agentId,
    blockId,
    id,
}: {
    model: AgentsViewModel;
    agentId: string;
    blockId: string;
    id: string;
}) {
    const records = useAtomValue(judgeRecordsAtom(agentId));
    const tabShown = usePaneShown(model, agentId) === "judge";
    const [opened, setOpened] = useState(false);
    const at = records.findIndex((r) => r.id === id);
    if (at < 0) {
        return null;
    }
    const record = records[at];
    const newest = at === records.length - 1;
    const mode = judgeCardMode(newest, tabShown, opened);
    const view = judgeView(record);
    const onOpenJudged = () => scrollToJudged(agentId, record.judgedts);
    const body =
        view === "working" ? (
            <JudgeWorking record={record} onOpenJudged={onOpenJudged} />
        ) : (
            <JudgeVerdictBody
                record={record}
                blockId={blockId}
                onOpenJudged={onOpenJudged}
                compact
                composerAgent={agentId}
            />
        );
    return (
        <div
            data-judge-card={mode}
            data-judge-card-id={record.id}
            className={cn(
                "my-[18px] overflow-hidden rounded-[8px] border bg-surface",
                view === "failed" ? "border-error/45" : "border-edge-mid"
            )}
        >
            {newest ? (
                // the row grows into the whole verdict in place as the Judge tab goes off screen, and back
                <AutoHeight>
                    <ViewSwap swapKey={`${mode}:${view}`}>
                        {mode === "row" ? (
                            <div className={ROW}>
                                <RowHead
                                    record={record}
                                    mode={mode}
                                    aside={<span className="flex-none text-[12px] text-muted">{SHOWN_IN_TAB}</span>}
                                />
                            </div>
                        ) : (
                            <div className="flex flex-col gap-[14px] px-[16px] py-[14px]">
                                <JudgeHeader record={record} />
                                {body}
                            </div>
                        )}
                    </ViewSwap>
                </AutoHeight>
            ) : (
                <>
                    <button
                        type="button"
                        data-judge-card-fold
                        aria-expanded={mode === "full"}
                        onClick={() => setOpened(!opened)}
                        className={cn(ROW, "w-full cursor-pointer border-0 bg-transparent text-left")}
                    >
                        <RowHead
                            record={record}
                            mode={mode}
                            aside={
                                <span className="min-w-0 truncate text-[12px] text-muted">
                                    {`${eventTime(record.judgedts, Date.now())}: ${record.subject}`}
                                </span>
                            }
                        />
                    </button>
                    <PaneReveal open={mode === "full"}>
                        <div className="border-t border-edge-faint px-[16px] pb-[14px] pt-[14px]">{body}</div>
                    </PaneReveal>
                </>
            )}
        </div>
    );
}
