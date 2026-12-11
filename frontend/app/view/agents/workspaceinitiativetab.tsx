// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { AutoHeight } from "@/app/element/autoheight";
import { useChangeFlash } from "@/app/element/motionhooks";
import { cardVariants, CHANGE_FLASH_MS, changeFlashClass, composerReveal } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import type { ChunkTone } from "@/app/view/jarvis/effortmodel";
import { effortDetailAtom, loadEffortDetail } from "@/app/view/jarvis/effortstore";
import { useFollowOpen } from "@/app/view/jarvis/hubplanview";
import { SEGMENT_FILL } from "@/app/view/jarvis/peek/chunksegments";
import { ALWAYS_REFETCH } from "@/app/view/jarvis/peek/peekeffort";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AgentsViewModel } from "./agents";
import { projectOf, type AgentVM } from "./agentsviewmodel";
import type { BrainstormFile } from "./brainstormmodel";
import { brainstormAtom, shownBrainstormFile, type BrainstormState } from "./brainstormstore";
import { useAction } from "./brainstormui";
import { JobRow } from "./jobrow";
import { jobsAtom } from "./jobsstore";
import { kickoffChunkHead, kickoffView, tabBadge } from "./kickoffmodel";
import {
    chunkAside,
    chunkJobs,
    goneChunks,
    initiativeChunkRows,
    initiativeGone,
    kickoffFooter,
    openChunk,
    showsKickoff,
    whatsLeftLine,
    type InitiativeChunkRow,
} from "./workspaceinitiativemodel";
import { KickoffFooter, KickoffNote, KickoffRecord } from "./workspacekickoff";
import { tabKey, type WorkspaceTab } from "./workspacemodel";
import { InitiativeOverviewView, TitleRow } from "./workspaceoverview";
import { closeWorkspaceTab, updateWorkspaceTab } from "./workspacestore";

// the row's label and status word by tone: the active chunk reads brightest, a parked one in warning
const LABEL_INK: Partial<Record<ChunkTone, string>> = { active: "text-ink-hi" };
const STATUS_INK: Partial<Record<ChunkTone, string>> = {
    done: "text-success",
    active: "text-accent-soft",
    blocked: "text-warning-soft",
    deferred: "text-warning-soft",
};

// a chunk job's peek opens from its chunk row alone, never also from its tree row
const CHUNK_JOB_SCOPE = "chunk-job";

const JUST_ADDED = "just added";
const REMOVED = "removed";

// The workspace pane's Initiative tab: the initiative's overview (workspaceoverview.tsx), read-only, except in the
// conductor's own session during the kickoff, where it holds the kickoff (workspacekickoff.tsx). The effort:update sync mounted in the shell
// keeps the cached detail current and drops a deleted one; this tab only loads it once, past any cache.
export function InitiativeTab({
    model,
    agent,
    tab,
}: {
    model: AgentsViewModel;
    agent: AgentVM;
    tab: Extract<WorkspaceTab, { kind: "initiative" }>;
}) {
    const oref = "effort:" + tab.effortId;
    const effort = useAtomValue(effortDetailAtom).get(oref);
    const brainstorm = useAtomValue(brainstormAtom(agent.id));
    const [failed, setFailed] = useState(false);
    // the sync drops a deleted initiative's entry, so an entry gone after the tab drew it is a deletion, not a load
    const shown = useRef(false);
    if (effort != null) {
        shown.current = true;
    }

    useEffect(() => {
        setFailed(false);
        loadEffortDetail(oref, ALWAYS_REFETCH).catch(() => setFailed(true));
    }, [oref]);

    const rows = useMemo(() => (effort != null ? initiativeChunkRows(effort) : []), [effort]);
    const key = tabKey(tab);
    // the tab keeps the open chunk by place, so it follows the chunk's label when the plan adds, moves or removes one
    // above it; the first active chunk, opened while the tab has made no choice, needs no following
    useFollowOpen(rows, tab.open ?? null, (n) => updateWorkspaceTab(agent.id, key, { open: n }));
    if (initiativeGone(effort, failed, shown.current)) {
        return (
            <div data-workspace-initiative={tab.effortId} className="flex min-h-0 flex-1 flex-col">
                {/* the S1-States board's quiet notice, entering as an item does (moment 1) */}
                <motion.div
                    data-workspace-initiative-gone
                    variants={cardVariants}
                    initial="initial"
                    animate="animate"
                    className="flex flex-1 flex-col items-center justify-center gap-2 p-5 text-center"
                >
                    <span className="text-[13.5px] font-semibold text-secondary">This initiative is gone</span>
                    <span className="text-[12.5px] text-ink-mid">It was deleted after the agent linked it.</span>
                    <button
                        type="button"
                        data-workspace-initiative-close
                        onClick={() => closeWorkspaceTab(agent.id, key)}
                        className="mt-1 cursor-pointer rounded-[6px] border border-edge-mid bg-surface-raised px-[10px] py-1 text-[12px] font-semibold text-ink-mid hover:bg-surface-hover hover:text-ink-hi"
                    >
                        Close tab
                    </button>
                </motion.div>
            </div>
        );
    }
    if (effort == null) {
        return <div data-workspace-initiative={tab.effortId} className="flex min-h-0 flex-1 flex-col" />;
    }
    const open = openChunk(rows, tab.open);
    const toggle = (n: number) => updateWorkspaceTab(agent.id, key, { open: open === n ? null : n });
    const jobsOf = (chunk: string) => <ChunkJobs model={model} effortOid={effort.oid} chunk={chunk} />;
    const shownFile = shownBrainstormFile(brainstorm);
    if (brainstorm != null && shownFile != null && showsKickoff(shownFile, effort)) {
        return (
            <KickoffBody
                model={model}
                agent={agent}
                effort={effort}
                s={brainstorm}
                f={shownFile}
                rows={rows}
                open={open}
                onToggle={toggle}
                jobsOf={jobsOf}
            />
        );
    }
    return (
        <InitiativeOverviewView
            model={model}
            agent={agent}
            effort={effort}
            open={open}
            onToggle={toggle}
            jobsOf={jobsOf}
        />
    );
}

// the chunk's running jobs as the tree draws them, whether or not their starting agent's tab is open: one arrives as an
// item does (moment 1) and leaves when it ends (moment 2); its bar fills as the tree's does (moment 11)
function ChunkJobs({ model, effortOid, chunk }: { model: AgentsViewModel; effortOid: string; chunk: string }) {
    const all = useAtomValue(jobsAtom);
    const jobs = useMemo(() => chunkJobs(all, effortOid, chunk), [all, effortOid, chunk]);
    return (
        <div data-chunk-jobs className="ml-[44px] flex flex-col">
            <AnimatePresence initial={false}>
                {jobs.map((j) => (
                    <motion.div key={j.oid} variants={cardVariants} initial="initial" animate="animate" exit="exit">
                        <JobRow model={model} job={j} depth={0} scope={CHUNK_JOB_SCOPE} />
                    </motion.div>
                ))}
            </AnimatePresence>
        </div>
    );
}

// the chunk labels that joined after the list first drew, each held for one wash (moment 14)
function useJustAdded(labels: string[]): Set<string> {
    const known = useRef<Set<string> | null>(null);
    const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
    const [fresh, setFresh] = useState<Set<string>>(() => new Set());
    const key = labels.join("\n");
    useEffect(() => {
        const now = key === "" ? [] : key.split("\n");
        const prev = known.current;
        known.current = new Set(now);
        const added = prev == null ? [] : now.filter((l) => !prev.has(l));
        if (added.length === 0) {
            return;
        }
        setFresh((f) => new Set([...f, ...added]));
        const drop = () => setFresh((f) => new Set([...f].filter((l) => !added.includes(l))));
        timers.current.push(setTimeout(drop, CHANGE_FLASH_MS));
    }, [key]);
    useEffect(() => () => timers.current.forEach(clearTimeout), []);
    return fresh;
}

// the kickoff in the conductor's session: the record, the chunks it sizes (one just added reads so while it washes, a
// removed one stays struck through), and the Hand off footer. One action state, so every send reports in the footer
function KickoffBody({
    model,
    agent,
    effort,
    s,
    f,
    rows,
    open,
    onToggle,
    jobsOf,
}: {
    model: AgentsViewModel;
    agent: AgentVM;
    effort: Effort;
    s: BrainstormState;
    f: BrainstormFile;
    rows: InitiativeChunkRow[];
    open: number | null;
    onToggle: (n: number) => void;
    jobsOf: (chunk: string) => ReactNode;
}) {
    const act = useAction();
    const fresh = useJustAdded(rows.map((r) => r.label));
    // the caller checked f.kickoff
    const view = kickoffView(f)!;
    const aside = chunkAside(view.phase, effort);
    const gone = goneChunks(effort);
    const footer = kickoffFooter(view, projectOf(agent), f.kickoff!.landing);
    return (
        <div
            data-workspace-initiative={effort.oid}
            data-kickoff-tab={view.phase}
            className="@container flex min-h-0 flex-1 flex-col"
        >
            <div className="flex min-h-0 flex-1 flex-col gap-[14px] overflow-y-auto px-[18px] py-[16px] @max-[420px]:gap-3 @max-[420px]:p-[14px]">
                <TitleRow title={effort.title} badge={tabBadge(effort)} />
                <AutoHeight className="flex-none">
                    <KickoffRecord
                        agent={agent}
                        s={s}
                        f={f}
                        view={view}
                        act={act}
                        whatsLeft={whatsLeftLine(effort)}
                        nowAtom={model.nowAtom}
                    />
                </AutoHeight>
                {view.phase === "ready" ? <KickoffNote /> : null}
                <div className="flex flex-none items-baseline gap-2">
                    <span data-kickoff-chunk-head className="text-[12.5px] font-semibold text-secondary">
                        {kickoffChunkHead(effort)}
                    </span>
                    <span className="flex-1" />
                    {aside != null ? (
                        <span
                            data-kickoff-chunk-aside
                            className={cn(
                                "text-muted @max-[420px]:hidden",
                                view.phase === "ready" ? "text-[12px]" : "font-mono text-[10.5px]"
                            )}
                        >
                            {aside}
                        </span>
                    ) : null}
                </div>
                <div
                    role="list"
                    aria-label="Chunks"
                    className="flex flex-none flex-col rounded-[9px] border border-border bg-surface-code"
                >
                    {rows.map((r) => (
                        <ChunkRow
                            key={r.n}
                            row={r}
                            open={open === r.n}
                            onToggle={() => onToggle(r.n)}
                            fresh={fresh.has(r.label)}
                            jobs={jobsOf(r.label)}
                        />
                    ))}
                    {gone.map((label, i) => (
                        <ChunkRow key={`gone:${label}`} row={goneRow(rows.length + i + 1, label)} open={false} gone />
                    ))}
                </div>
            </div>
            <KickoffFooter agent={agent} s={s} footer={footer} act={act} />
        </div>
    );
}

function goneRow(n: number, label: string): InitiativeChunkRow {
    return { n, label, status: REMOVED, tone: "pending", notes: [], older: 0, openable: false };
}

function ChunkRow({
    row,
    open,
    onToggle,
    fresh = false,
    gone = false,
    jobs,
}: {
    row: InitiativeChunkRow;
    open: boolean;
    onToggle?: () => void;
    fresh?: boolean;
    gone?: boolean;
    jobs?: ReactNode;
}) {
    // a status moved by the agent mid-session washes the word that changed
    const flashing = useChangeFlash(row.status);
    const labelInk = gone
        ? "text-ink-faint line-through"
        : fresh
          ? "text-ink-hi"
          : (LABEL_INK[row.tone] ?? "text-ink-mid");
    const cells = (
        <>
            <span className="font-mono text-[10.5px] text-muted">{row.n}</span>
            <span aria-hidden className={cn("h-[8px] w-[8px] rounded-full", SEGMENT_FILL[row.tone])} />
            <span className={cn("truncate text-[12.5px]", labelInk)}>{row.label}</span>
            <span
                data-workspace-initiative-status
                className={cn(
                    "rounded-[4px] font-mono text-[10.5px] @max-[420px]:hidden",
                    fresh ? "text-accent-soft" : (STATUS_INK[row.tone] ?? "text-muted"),
                    flashing && changeFlashClass
                )}
            >
                {fresh ? JUST_ADDED : row.status}
            </span>
        </>
    );
    const grid =
        "grid w-full grid-cols-[22px_16px_minmax(0,1fr)_auto] items-center gap-2 px-3 py-[7px] text-left @max-[420px]:grid-cols-[22px_16px_minmax(0,1fr)]";
    return (
        <div
            role="listitem"
            data-workspace-initiative-chunk={row.n}
            data-kickoff-chunk={fresh ? "fresh" : gone ? "gone" : undefined}
            className={cn("flex flex-none flex-col border-t border-border first:border-t-0", fresh && changeFlashClass)}
        >
            {row.openable ? (
                <button
                    type="button"
                    aria-expanded={open}
                    onClick={onToggle}
                    className={cn(
                        grid,
                        "cursor-pointer hover:bg-surface-hover",
                        open && "bg-surface-selected hover:bg-surface-selected"
                    )}
                >
                    {cells}
                </button>
            ) : (
                <div className={grid}>{cells}</div>
            )}
            {jobs}
            <PaneReveal open={open} variants={composerReveal}>
                <div data-workspace-initiative-notes className="flex flex-col gap-2 pb-3 pl-[58px] pr-3 pt-1">
                    {row.notes.map((n, i) => (
                        <div key={i} className="flex gap-[10px] text-[12.5px] leading-[1.55]">
                            <span className="flex-none pt-px font-mono text-[11px] text-muted">{n.at}</span>
                            <span className="min-w-0 break-words text-secondary">{n.text}</span>
                        </div>
                    ))}
                    {row.older > 0 ? (
                        <span data-workspace-initiative-older className="text-[11.5px] text-muted">
                            {row.older} older {row.older === 1 ? "note" : "notes"} in Hub
                        </span>
                    ) : null}
                </div>
            </PaneReveal>
        </div>
    );
}
