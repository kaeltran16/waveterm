// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A handed-off conductor's Conductor tab: its state line, the status it wrote (Where it stands) over the chunk bar,
// what waits on you, the work live now and what happened since you looked. conductortabmodel.ts decides it all; the
// plan itself stays on the Initiative tab, which `#n` and a parked card's notes open on that chunk.

import { barFillClass, cardVariants } from "@/app/element/motiontokens";
import * as WOS from "@/app/store/wos";
import { briefingCursorAtom } from "@/app/view/jarvis/briefingstore";
import { effortDetailAtom, loadEffortDetail } from "@/app/view/jarvis/effortstore";
import { useHubTimeline } from "@/app/view/jarvis/hubtimeline";
import { openTarget } from "@/app/view/jarvis/openref";
import { ChunkSegments } from "@/app/view/jarvis/peek/chunksegments";
import { ALWAYS_REFETCH } from "@/app/view/jarvis/peek/peekeffort";
import { cn, fireAndForget } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import { Clock, TriangleAlert } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import { ReportBody, ReportFooter, useConductorReport } from "./conductorreport";
import {
    conductorTab,
    type ConductorFeed,
    type ConductorLine,
    type ConductorLineTone,
    type ConductorStanding,
    type FeedRow,
    type FeedTone,
    type WorkingRow,
} from "./conductortabmodel";
import { OnScreenContext } from "./railgit";
import { datedChars } from "./sessionstime";
import { openWorkRef } from "./workrefnav";
import type { WorkspaceTab } from "./workspacemodel";
import { cardKey, ReportCard, useOverview, WaitCardView } from "./workspaceoverview";
import { openWorkspaceTab, updateWorkspaceTab } from "./workspacestore";

const RUN_PREFIX = "run:";
const AGENT_PREFIX = "agent:";
const DONE_BADGE = "done";
const NO_STATUS = "No status yet. The conductor writes one once its first chunk starts, and rewrites it at every wake.";

const LINE_DOT: Record<ConductorLineTone, string> = {
    working: "bg-accent ring-[3px] ring-accent/20",
    watching: "bg-accent ring-[3px] ring-accent/20",
    asks: "bg-warning ring-[3px] ring-warning/20",
    idle: "bg-ink-faint",
};
const FEED_DOT: Record<FeedTone, string> = {
    live: "bg-accent",
    ok: "bg-success",
    held: "bg-warning",
    failed: "bg-error",
    quiet: "bg-ink-faint",
};
const SECTION_HEAD =
    "mb-1 flex items-baseline gap-2 border-b border-edge-faint px-2 pb-[6px] text-[11.5px] font-semibold text-ink-mid";
const SECTION_COUNT = "font-mono text-[10.5px] font-normal text-ink-faint";
const LINK = "cursor-pointer text-[12px] font-semibold text-accent-soft hover:text-foreground";

type Actions = {
    // the Initiative tab, on chunk n
    onChunk: (n: number) => void;
    onHub: () => void;
};

// the fixture's refetch fails and keeps the cached entry, as the Initiative tab's does
export function ConductorTab({
    model,
    agent,
    tab,
}: {
    model: AgentsViewModel;
    agent: AgentVM;
    tab: Extract<WorkspaceTab, { kind: "conductor" }>;
}) {
    const oref = "effort:" + tab.effortId;
    const effort = useAtomValue(effortDetailAtom).get(oref);
    useEffect(() => {
        loadEffortDetail(oref, ALWAYS_REFETCH).catch((e) =>
            console.error(`conductor tab: loading initiative ${oref} failed`, e)
        );
    }, [oref]);
    if (effort == null) {
        return <div data-conductor-tab={tab.effortId} className="flex min-h-0 flex-1 flex-col" />;
    }
    return <ConductorBody model={model} agent={agent} effort={effort} />;
}

// a key for a list's AnimatePresence that changes when the list changes while the Agent surface is off-screen: an
// exit started under display:none can stall unstarted, keeping the old rows, and the user never saw them leave, so
// the list is replaced rather than animated
function useOffscreenSwapKey(rowsKey: string): number {
    const onScreen = useContext(OnScreenContext);
    const [seen, setSeen] = useState({ rowsKey, swaps: 0 });
    if (seen.rowsKey === rowsKey) {
        return seen.swaps;
    }
    const swaps = onScreen ? seen.swaps : seen.swaps + 1;
    setSeen({ rowsKey, swaps });
    return swaps;
}

// each pinned run's dag: through the lineage when its lead is in the roster, else its own dagoref
function dagsAtom(model: AgentsViewModel, runIds: string[]) {
    return atom((get) => {
        const lineage = get(model.lineageAtom);
        const dags: Record<string, TaskGroup | undefined> = {};
        for (const id of runIds) {
            const run = get(WOS.getWaveObjectAtom<Run>(WOS.makeORef("run", id)));
            dags[id] =
                lineage.runs[id]?.dag ??
                (run?.dagoref ? get(WOS.getWaveObjectAtom<TaskGroup>(WOS.makeORef("dag", run.dagoref))) : undefined);
        }
        return dags;
    });
}

function ConductorBody({ model, agent, effort }: { model: AgentsViewModel; agent: AgentVM; effort: Effort }) {
    const overview = useOverview(model, effort);
    const timeline = useHubTimeline(model, effort);
    const workers = useAtomValue(model.agentsAtom);
    const seenTs = useAtomValue(briefingCursorAtom);
    const now = useAtomValue(model.structuralNowAtom);
    const runKey = timeline.pinned
        .filter((p) => p.kind === "run")
        .map((p) => p.id)
        .join(",");
    const dags = useAtomValue(useMemo(() => dagsAtom(model, runKey ? runKey.split(",") : []), [model, runKey]));
    const m = useMemo(
        () => conductorTab({ effort, overview, timeline, conductor: agent, workers, dags, seenTs, now }),
        [effort, overview, timeline, agent, workers, dags, seenTs, now]
    );
    const cardsSwap = useOffscreenSwapKey(m.cards.map(cardKey).join("|"));
    const report = useConductorReport(model, effort);
    const initiative: WorkspaceTab = { kind: "initiative", effortId: effort.oid };
    const actions: Actions = {
        onChunk: (n) => {
            openWorkspaceTab(agent.id, initiative);
            updateWorkspaceTab(agent.id, `initiative:${effort.oid}`, { open: n });
        },
        onHub: () => fireAndForget(() => openTarget(model, { kind: "effort", effortId: effort.oid })),
    };
    const openFile = (path: string) => openWorkspaceTab(agent.id, { kind: "file", path, line: null });
    // once finished with report data, the report is the whole tab, its landing pinned at the bottom
    if (report != null) {
        return (
            <div data-conductor-tab={effort.oid} className="@container flex min-h-0 flex-1 flex-col">
                <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-[18px] pt-[18px] pb-5">
                    <ReportBody
                        model={model}
                        effort={effort}
                        report={report}
                        host={{ onChunk: actions.onChunk, onFile: openFile }}
                    />
                </div>
                <ReportFooter model={model} effort={effort} report={report} />
            </div>
        );
    }
    return (
        <div data-conductor-tab={effort.oid} className="@container flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-[18px] pt-[14px] pb-[18px]">
                <StateLine line={m.line} />
                <Standing standing={m.standing} footer={m.footer} />
                {m.report != null ? <ReportCard report={m.report} onFile={openFile} /> : null}
                {m.cards.length > 0 ? (
                    <Section name="waits" title="Waits on you" count={m.cards.length} gap="gap-2">
                        <AnimatePresence key={cardsSwap} initial={false}>
                            {m.cards.map((c) => (
                                <motion.div
                                    key={cardKey(c)}
                                    variants={cardVariants}
                                    initial="initial"
                                    animate="animate"
                                    exit="exit"
                                    className="flex-none"
                                >
                                    <WaitCardView
                                        effort={effort}
                                        card={c}
                                        now={now}
                                        onOpen={(ref) => openWorkRef(model, ref)}
                                        onNotes={actions.onChunk}
                                        onFile={openFile}
                                        onHub={actions.onHub}
                                    />
                                </motion.div>
                            ))}
                        </AnimatePresence>
                    </Section>
                ) : null}
                {m.working.length > 0 ? (
                    <Section name="working" title="Working now" count={m.working.length} gap="gap-[2px]">
                        {m.working.map((w) => (
                            <WorkRow key={`${w.kind}:${w.id}`} row={w} model={model} />
                        ))}
                    </Section>
                ) : null}
                {m.feed.rows.length > 0 ? <Feed feed={m.feed} actions={actions} /> : null}
            </div>
            <div className="flex flex-none items-center gap-2 border-t border-edge-faint px-[18px] py-[10px]">
                <span className="text-[11.5px] text-muted">The plan is on the Initiative tab.</span>
                <span className="flex-1" />
                <button type="button" data-conductor-hub onClick={actions.onHub} className={LINK}>
                    Open in Hub
                </button>
            </div>
        </div>
    );
}

function StateLine({ line }: { line: ConductorLine }) {
    return (
        <div data-conductor-line={line.tone} className="flex flex-none items-center gap-[9px] px-[2px]">
            <span aria-hidden className={cn("h-[6px] w-[6px] flex-none rounded-full", LINE_DOT[line.tone])} />
            <span data-conductor-line-text className="min-w-0 flex-1 truncate text-[12.5px] text-secondary">
                {line.text}
            </span>
            {line.time ? (
                <span data-conductor-line-time className="flex-none font-mono text-[10.5px] text-muted">
                    {line.time}
                </span>
            ) : null}
            {line.word ? (
                <span
                    data-conductor-badge
                    className={cn(
                        "flex-none rounded-[6px] border border-border bg-surface-raised px-2 py-[2px] font-mono text-[10.5px] font-semibold",
                        line.word === DONE_BADGE ? "text-success" : "text-accent-soft"
                    )}
                >
                    {line.word}
                </span>
            ) : null}
        </div>
    );
}

function Standing({
    standing,
    footer,
}: {
    standing: ConductorStanding;
    footer: ReturnType<typeof conductorTab>["footer"];
}) {
    const stale = standing.kind === "status" && standing.stale != null;
    return (
        <section
            aria-label="Where it stands"
            data-conductor-standing={standing.kind}
            data-conductor-stale-status={stale || undefined}
            className="flex flex-none flex-col rounded-[10px] border border-edge-mid bg-surface-raised"
        >
            {standing.kind === "none" ? (
                <div className="flex flex-col gap-[10px] px-4 py-[14px]">
                    <span className="text-[12px] font-semibold text-ink-mid">Where it stands</span>
                    <div
                        data-conductor-no-status
                        className="rounded-[8px] border border-dashed border-edge-strong p-[14px] text-[13px] leading-[1.5] text-ink-mid"
                    >
                        {NO_STATUS}
                    </div>
                </div>
            ) : (
                <div className="flex flex-col gap-[9px] px-[14px] py-3">
                    <div className="flex items-baseline gap-2">
                        <span className="text-[12px] font-semibold text-ink-mid">Where it stands</span>
                        <span className="flex-1" />
                        <span data-conductor-age className="font-mono text-[10.5px] text-muted">
                            {standing.age}
                        </span>
                    </div>
                    {standing.stale != null ? (
                        <div
                            data-conductor-stale
                            className="flex items-center gap-2 rounded-[7px] bg-surface px-[10px] py-[7px] text-[12px] text-secondary"
                        >
                            <Clock size={13} aria-hidden className="flex-none text-ink-mid" />
                            <span>{standing.stale}</span>
                        </div>
                    ) : null}
                    <div
                        data-conductor-headline
                        className={cn(
                            "text-[15px] leading-[1.4] font-semibold break-words",
                            stale ? "text-ink-mid" : "text-foreground"
                        )}
                    >
                        {standing.headline}
                    </div>
                    {standing.points.length > 0 || standing.risk != null ? (
                        <dl className="m-0 grid grid-cols-[64px_minmax(0,1fr)] gap-x-[10px] gap-y-[5px] text-[12.5px] leading-[1.45]">
                            {standing.points.map((p, i) => (
                                <Point key={i} label={p.label} text={p.text} stale={stale} />
                            ))}
                            {standing.risk != null ? (
                                <Point
                                    label={
                                        <>
                                            <TriangleAlert size={11} strokeWidth={2.2} aria-hidden />
                                            Risk
                                        </>
                                    }
                                    text={standing.risk}
                                    stale={stale}
                                    risk
                                />
                            ) : null}
                        </dl>
                    ) : null}
                </div>
            )}
            <div
                data-conductor-footer
                className="flex flex-col gap-[7px] rounded-b-[10px] border-t border-border bg-surface px-[14px] pt-[10px] pb-[11px]"
            >
                <ChunkSegments segments={footer.segments} />
                <div className="flex min-w-0 items-baseline gap-2">
                    <span data-conductor-progress className="flex-none text-[12.5px] font-semibold text-secondary">
                        {footer.progress}
                    </span>
                    <span data-conductor-live className="min-w-0 truncate text-[12px] text-muted">
                        {footer.live}
                    </span>
                    <span className="flex-1" />
                    {footer.branch ? (
                        <span data-conductor-branch className="flex-none font-mono text-[10.5px] text-muted">
                            {footer.branch}
                        </span>
                    ) : null}
                </div>
            </div>
        </section>
    );
}

function Point({ label, text, stale, risk }: { label: ReactNode; text: string; stale: boolean; risk?: boolean }) {
    return (
        <>
            <dt className="flex items-center gap-[5px] self-start text-muted">{label}</dt>
            <dd
                data-conductor-point={risk ? "risk" : "point"}
                className={cn("m-0 break-words", stale ? "text-ink-mid" : "text-secondary")}
            >
                {text}
            </dd>
        </>
    );
}

function Section({
    name,
    title,
    count,
    gap,
    children,
}: {
    name: string;
    title: string;
    count: number;
    gap: string;
    children: ReactNode;
}) {
    return (
        <section aria-label={title} data-conductor-section={name} className={cn("flex flex-none flex-col", gap)}>
            <div className={SECTION_HEAD}>
                {title} <span className={SECTION_COUNT}>{count}</span>
            </div>
            {children}
        </section>
    );
}

function WorkRow({ row, model }: { row: WorkingRow; model: AgentsViewModel }) {
    const open = () =>
        openWorkRef(model, { kind: row.kind, oref: (row.kind === "run" ? RUN_PREFIX : AGENT_PREFIX) + row.id, ts: 0 });
    return (
        <button
            type="button"
            data-conductor-work={row.kind}
            onClick={open}
            title={row.kind === "run" ? "Go to its lead's row" : "Go to its row"}
            className="grid cursor-pointer grid-cols-[40px_12px_minmax(0,1fr)_auto] items-center gap-x-[10px] gap-y-[3px] rounded-[7px] p-2 text-left hover:bg-surface-hover"
        >
            <span className="font-mono text-[10.5px] text-ink-faint">{row.n != null ? `#${row.n}` : ""}</span>
            <span aria-hidden className="h-2 w-2 rounded-full bg-accent" />
            <span className="truncate text-[13px] font-semibold text-ink-hi">{row.title}</span>
            <span className="font-mono text-[10.5px] text-muted">{row.age}</span>
            <span />
            <span />
            <span className="flex min-w-0 items-center gap-2 text-[12px]">
                <b className="flex-none font-semibold text-secondary">{row.who}</b>
                {row.progress != null ? (
                    <span
                        aria-hidden
                        data-conductor-work-bar
                        className="flex h-1 w-[44px] flex-none overflow-hidden rounded-[2px] bg-edge-mid"
                    >
                        <span className={cn("bg-accent", barFillClass)} style={{ width: `${row.progress * 100}%` }} />
                    </span>
                ) : null}
                <span className="min-w-0 flex-1 truncate text-ink-mid">{row.text}</span>
            </span>
            <span />
        </button>
    );
}

// rows carry no run or tab id, so like kinds at one instant share a time and their order tells them apart
function feedKeys(rows: FeedRow[]): string[] {
    const seen = new Map<string, number>();
    return rows.map((r) => {
        const base = `${r.kind}:${r.ts}`;
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        return `${base}:${n}`;
    });
}

function Feed({ feed, actions }: { feed: ConductorFeed; actions: Actions }) {
    const keys = feedKeys(feed.rows);
    const swap = useOffscreenSwapKey(keys.join("|"));
    const dated = datedChars(feed.rows.map((r) => r.clock));
    return (
        <section aria-label="Since you looked" data-conductor-section="feed" className="flex flex-none flex-col">
            <div className={SECTION_HEAD}>
                Since you looked
                <span data-conductor-new className="font-mono text-[10.5px] font-semibold text-accent-soft">
                    {feed.newCount} new
                </span>
                <span className="flex-1" />
                {feed.seenClock ? (
                    <span className="font-mono text-[10.5px] font-normal text-muted">since {feed.seenClock}</span>
                ) : null}
            </div>
            <div role="list" className="flex flex-col">
                <AnimatePresence key={swap} initial={false}>
                    {feed.rows.map((r, i) => (
                        <motion.div
                            key={keys[i]}
                            role="listitem"
                            data-conductor-feed={r.kind}
                            variants={cardVariants}
                            initial="initial"
                            animate="animate"
                            exit="exit"
                            className={cn(
                                "grid gap-x-[10px] px-2 py-[7px]",
                                dated == null
                                    ? "grid-cols-[40px_12px_minmax(0,1fr)_auto]"
                                    : "grid-cols-[auto_12px_minmax(0,1fr)_auto]"
                            )}
                        >
                            <span
                                style={dated != null ? { width: `${dated}ch` } : undefined}
                                className="pt-[2px] font-mono text-[10.5px] whitespace-nowrap text-muted"
                            >
                                {r.clock}
                            </span>
                            <span className="pt-[5px]">
                                <span aria-hidden className={cn("block h-2 w-2 rounded-full", FEED_DOT[r.tone])} />
                            </span>
                            <div className="flex min-w-0 flex-col gap-[2px]">
                                <span className="text-[12.5px] leading-[1.45] break-words text-ink-hi">
                                    <b
                                        className={cn(
                                            "font-semibold",
                                            r.kind === "call" ? "text-accent-soft" : "text-secondary"
                                        )}
                                    >
                                        {r.who}
                                    </b>{" "}
                                    {r.text}
                                </span>
                                {r.why ? (
                                    <span
                                        data-conductor-why
                                        className="text-[12px] leading-[1.45] break-words text-ink-mid"
                                    >
                                        {r.why}
                                    </span>
                                ) : null}
                            </div>
                            {r.chunk != null ? (
                                <button
                                    type="button"
                                    data-conductor-chunk={r.chunk}
                                    aria-label={`Chunk ${r.chunk} on the Initiative tab`}
                                    title="Open its notes on the Initiative tab"
                                    onClick={() => actions.onChunk(r.chunk!)}
                                    className="cursor-pointer self-start pt-[2px] font-mono text-[10.5px] text-muted hover:text-foreground"
                                >
                                    #{r.chunk}
                                </button>
                            ) : (
                                <span />
                            )}
                        </motion.div>
                    ))}
                </AnimatePresence>
            </div>
            {feed.more > 0 ? (
                <button
                    type="button"
                    data-conductor-more
                    onClick={actions.onHub}
                    className={cn(LINK, "ml-[60px] self-start py-1")}
                >
                    {feed.more} more in Hub
                </button>
            ) : null}
        </section>
    );
}
