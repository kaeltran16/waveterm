// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Hub's Initiative tab's Timeline (boards HubPane, HubPaused, InitTimeline): the live runs and workers pinned, then
// one feed newest first, split at the seen mark History and the Behind you dwell move. hubTimeline decides every
// entry (hubtimelinemodel.ts); this file only words and draws them. It reads the mark and never moves it.

import { cardVariants, computeEntrances, initialEntranceState } from "@/app/element/motiontokens";
import * as WOS from "@/app/store/wos";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { formatAgeShort } from "@/app/view/agents/agentsviewmodel";
import { isLiveRun, type RunRead } from "@/app/view/agents/cockpitsessionmodel";
import { readRun, runIndexAtom, standingsAtomFor } from "@/app/view/agents/cockpitsessionstore";
import { plural } from "@/app/view/agents/cockpitsurfacemodel";
import type { RunInfo } from "@/app/view/agents/runlineage";
import { useRunDigests } from "@/app/view/agents/runlineagestore";
import { datedChars, eventTime } from "@/app/view/agents/sessionstime";
import type { WordTone } from "@/app/view/agents/statuswords";
import { cn } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import { ArrowUpRight, Bot, MessagesSquare, Pause, Play, Square, Workflow } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from "react";
import { briefingCursorAtom } from "./briefingstore";
import {
    hubTimeline,
    unnamedLiveRuns,
    type HubTimeline,
    type PinnedLine,
    type TimelineEntry,
} from "./hubtimelinemodel";
import { ofInitiative } from "./initiativewaits";

const SHORT_ID = 8;

// the feed's time column, its width set once on the feed (timeColumn) in the column's own font, whose ch it counts
const TIME_COL = "w-[var(--timeline-time)] flex-none font-mono text-[11px]";
const CLOCK_COL = "56px";

// a clock's width, or what the longest time needs once one carries its date
function timeColumn(times: string[]): CSSProperties {
    const chars = datedChars(times);
    return { "--timeline-time": chars == null ? CLOCK_COL : `max(${CLOCK_COL}, ${chars}ch)` } as CSSProperties;
}

type Entry = TimelineEntry & { isNew?: true };
type CardTone = "live" | "ok" | "held" | "failed" | "quiet";

const STATE_TONE: Record<string, CardTone> = {
    started: "live",
    resumed: "live",
    continued: "live",
    answered: "live",
    orphaned: "held",
    exited: "failed",
};
const STATE_INK: Record<CardTone, string> = {
    live: "text-accent-soft",
    ok: "text-success",
    held: "text-warning",
    failed: "text-error",
    quiet: "text-ink-mid",
};
const RING_EDGE: Record<CardTone, string> = {
    live: "border-accent-soft",
    ok: "border-success",
    held: "border-warning",
    failed: "border-error",
    quiet: "border-ink-mid",
};
const CARD_FILL: Record<CardTone, string> = {
    live: "border-edge-mid bg-surface-raised",
    ok: "border-edge-mid bg-surface-raised",
    held: "border-warning/35 bg-warning/6",
    failed: "border-error/35 bg-error/6",
    quiet: "border-edge-mid bg-surface-raised",
};

// a run's card takes its word's tone
const WORD_TONE: Record<WordTone, CardTone> = {
    working: "live",
    success: "ok",
    warning: "held",
    error: "failed",
    muted: "quiet",
};
const toneOf = (state: string): CardTone => STATE_TONE[state] ?? "quiet";
const shortId = (id: string) => id.slice(0, SHORT_ID);
const ageOf = (since: number, now: number) => formatAgeShort(Math.max(0, now - since));

export type TimelineActions = {
    onChunk: (n: number) => void;
    onOpenRun: (runId: string) => void;
    onOpenAgent: (tabId: string) => void;
};

// every run the app has loaded, not just those a chunk names: a conductor's run never attached to a chunk still has
// its cards. Only the initiative's unfinished runs are read further: the rest draw from their record alone
function runsAtomFor(effortOid: string) {
    return atom((get) => {
        const runs = get(runIndexAtom).runs;
        const reads: Record<string, RunRead> = {};
        for (const r of runs) {
            if (ofInitiative(r, effortOid) && isLiveRun(r)) {
                reads[r.id] = readRun(get, r);
            }
        }
        return { runs, reads };
    });
}

// what useRunDigests reads of the live runs the overview beside the timeline does not load digests for: each one's dag,
// through the lineage when its lead is in the roster, else by its own dagoref
function unnamedDigestReadsAtom(model: AgentsViewModel, effort: Effort) {
    return atom((get) => {
        const lineage = get(model.lineageAtom);
        return unnamedLiveRuns(effort, get(runIndexAtom).runs).map((r) => {
            const dag =
                lineage.runs[r.id]?.dag ??
                (r.dagoref ? get(WOS.getWaveObjectAtom<TaskGroup>(WOS.makeORef("dag", r.dagoref))) : undefined);
            return { runId: r.id, channelId: r.channeloid ?? "", dag } as RunInfo;
        });
    });
}

export function useHubTimeline(model: AgentsViewModel, effort: Effort): HubTimeline {
    const { runs, reads } = useAtomValue(useMemo(() => runsAtomFor(effort.oid), [effort.oid]));
    useRunDigests(useAtomValue(useMemo(() => unnamedDigestReadsAtom(model, effort), [model, effort])));
    const standings = useAtomValue(standingsAtomFor(model));
    const workers = useAtomValue(model.agentsAtom);
    const seenTs = useAtomValue(briefingCursorAtom);
    const now = useAtomValue(model.structuralNowAtom);
    return useMemo(
        () => hubTimeline({ effort, runs, workers, seenTs, now, standings, reads }),
        [effort, runs, workers, seenTs, now, standings, reads]
    );
}

// one line per live run and worker; one leaving lets the rest close up (moment 2)
export function PinnedLines({ pinned, now, actions }: { pinned: PinnedLine[]; now: number; actions: TimelineActions }) {
    if (pinned.length === 0) {
        return null;
    }
    return (
        <div data-hub-timeline-pinned className="flex flex-none flex-col gap-[5px]">
            <AnimatePresence mode="popLayout" initial={false}>
                {pinned.map((p) => (
                    <motion.div
                        key={`${p.kind}:${p.id}`}
                        layout
                        variants={cardVariants}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                    >
                        <button
                            type="button"
                            data-hub-timeline-pin={p.kind}
                            title={p.kind === "run" ? "Open its run tab" : "Go to its row on the Agent surface"}
                            onClick={() => (p.kind === "run" ? actions.onOpenRun(p.id) : actions.onOpenAgent(p.id))}
                            className="flex w-full min-w-0 cursor-pointer items-center gap-[9px] rounded-[7px] border border-edge-mid bg-surface-raised px-[10px] py-[6px] text-left hover:bg-surface-hover"
                        >
                            <span className="h-[7px] w-[7px] flex-none rounded-full bg-accent ring-[3px] ring-accent/20" />
                            <span className="flex-none font-mono text-[10.5px] font-semibold text-secondary">
                                {p.kind === "run" ? "Run" : "Agent"}
                            </span>
                            <span className="flex-none font-mono text-[10.5px] text-accent-soft">{shortId(p.id)}</span>
                            <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-hi">
                                {p.work}
                                {p.chunk != null ? ` · #${p.chunk}` : ""}
                            </span>
                            <span className="flex-none text-[12px] text-accent-soft">{p.state}</span>
                            <span className="flex-none font-mono text-[11px] text-muted">{ageOf(p.since, now)}</span>
                        </button>
                    </motion.div>
                ))}
            </AnimatePresence>
        </div>
    );
}

function entryKey(e: Entry): string {
    switch (e.kind) {
        case "run":
            return `run:${e.runId}:${e.state}`;
        case "worker":
            return `worker:${e.tabId}:${e.state}`;
        case "ask":
            return `ask:${e.tabId}:${e.ts}`;
        case "call":
            return `call:${e.ts}:${e.chunk}:${e.text.slice(0, 40)}`;
        case "parked":
            return `parked:${e.ts}:${e.label}`;
        case "checkin":
            return `checkin:${e.ts}:${e.answer}`;
    }
    return `${e.kind}:${e.ts}`;
}

// the feed's keys, made unique where two entries share a stamp and a source
function keysOf(entries: Entry[]): string[] {
    const seen = new Map<string, number>();
    return entries.map((e) => {
        const k = entryKey(e);
        const n = seen.get(k) ?? 0;
        seen.set(k, n + 1);
        return n === 0 ? k : `${k}#${n}`;
    });
}

function ChunkLink({ n, onChunk }: { n: number; onChunk: (n: number) => void }) {
    return (
        <button
            type="button"
            data-hub-timeline-chunk={n}
            title={`Open chunk ${n} on Plan`}
            onClick={() => onChunk(n)}
            className="inline-flex cursor-pointer items-center gap-[3px] font-mono text-[10.5px] text-ink-mid hover:text-ink-hi"
        >
            <ArrowUpRight size={10} strokeWidth={2.2} aria-hidden />#{n}
        </button>
    );
}

function Foot({ children }: { children: ReactNode }) {
    return <span className="flex items-center gap-2 font-mono text-[10.5px] text-muted">{children}</span>;
}

function OpenLink({ kind, onClick, children }: { kind: string; onClick: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            data-hub-timeline-open={kind}
            onClick={onClick}
            className="cursor-pointer font-mono text-[10.5px] text-accent-soft hover:text-foreground"
        >
            {children}
        </button>
    );
}

function checkinText(e: Extract<Entry, { kind: "checkin" }>): string {
    switch (e.answer) {
        case "raised":
            return `Check-in: the plan grew from ${e.from} to ${e.to} chunks`;
        case "cleared":
            return "The check-in cleared by itself";
    }
    return `You answered the check-in: ${e.answer}`;
}

// a line's words and its tag, for the entries that are not cards
function lineOf(e: Entry): { text: string; why?: string | null; tag: string; chunk: number | null } | null {
    switch (e.kind) {
        case "call":
            return { text: e.text, why: e.why, tag: "call", chunk: e.chunk };
        case "chunks-added":
            return { text: `Added ${plural(e.count, "chunk")}`, tag: "plan", chunk: e.chunk };
        case "done-line":
            return { text: `Done line moved to ${e.done} of ${e.total}`, tag: "plan", chunk: e.chunk };
        case "parked":
            return { text: `Parked: ${e.label}`, tag: "parked", chunk: e.chunk };
        case "checkin":
            return { text: checkinText(e), tag: "check-in", chunk: null };
    }
    return null;
}

function Row({ time, ts, mark, children }: { time: string; ts: number; mark: ReactNode; children: ReactNode }) {
    return (
        <div className="flex items-start gap-2 py-[5px]">
            <span
                title={new Date(ts).toLocaleString()}
                className={cn(TIME_COL, "pt-[3px] text-right whitespace-nowrap text-muted")}
            >
                {time}
            </span>
            <span className="relative z-1 flex w-[19px] flex-none justify-center pt-1">{mark}</span>
            {children}
        </div>
    );
}

function LineEntry({ e, time, actions }: { e: Entry; time: string; actions: TimelineActions }) {
    const line = lineOf(e)!;
    return (
        <Row
            time={time}
            ts={e.ts}
            mark={
                <span
                    className={cn(
                        "mt-[2px] box-border h-[9px] w-[9px] rounded-full border-2 bg-surface",
                        e.isNew ? "border-accent" : "border-edge-strong"
                    )}
                />
            }
        >
            <div className="flex min-w-0 flex-1 flex-col gap-[2px]">
                <span
                    className={cn("text-[12.5px] leading-[1.5] break-words", e.isNew ? "text-ink-hi" : "text-ink-mid")}
                >
                    {line.text}
                </span>
                {line.why ? (
                    <span data-hub-timeline-why className="text-[12px] leading-[1.45] break-words text-ink-mid">
                        {line.why}
                    </span>
                ) : null}
                <Foot>
                    {line.chunk != null ? <ChunkLink n={line.chunk} onChunk={actions.onChunk} /> : null}
                    <span>{line.tag}</span>
                </Foot>
            </div>
        </Row>
    );
}

type CardFace = {
    chip: string;
    id: string;
    title: string;
    state: string;
    reason: string | null;
    // set where the state's own word does not decide it
    tone?: CardTone;
    // an ask's answer, drawn under the worker's question
    answer?: string;
    icon: ReactNode;
    foot: ReactNode;
};

function cardOf(e: Entry, actions: TimelineActions, resumeHint: boolean): CardFace | null {
    switch (e.kind) {
        case "run":
            return {
                chip: "run",
                id: shortId(e.runId),
                title: e.title,
                state: e.state,
                tone: WORD_TONE[e.tone],
                reason: e.reason,
                icon: <Workflow size={10} aria-hidden />,
                foot: (
                    <>
                        {e.chunk != null ? <ChunkLink n={e.chunk} onChunk={actions.onChunk} /> : null}
                        <OpenLink kind="run" onClick={() => actions.onOpenRun(e.runId)}>
                            Open run
                        </OpenLink>
                    </>
                ),
            };
        case "worker":
            return {
                chip: "worker",
                id: shortId(e.tabId),
                title: e.name,
                state: e.state,
                reason: e.reason,
                icon: <Bot size={10} aria-hidden />,
                foot: (
                    <>
                        {e.chunk != null ? <ChunkLink n={e.chunk} onChunk={actions.onChunk} /> : null}
                        <OpenLink kind="agent" onClick={() => actions.onOpenAgent(e.tabId)}>
                            Open agent
                        </OpenLink>
                    </>
                ),
            };
        case "ask":
            return {
                chip: "worker",
                id: shortId(e.tabId),
                title: e.name,
                state: "answered",
                reason: e.question != null ? `Asked: ${e.question}` : null,
                answer: e.answer,
                icon: <MessagesSquare size={10} aria-hidden />,
                foot: (
                    <>
                        {e.chunk != null ? <ChunkLink n={e.chunk} onChunk={actions.onChunk} /> : null}
                        <OpenLink kind="agent" onClick={() => actions.onOpenAgent(e.tabId)}>
                            Open agent
                        </OpenLink>
                    </>
                ),
            };
        case "paused":
        case "resumed":
            return {
                chip: "conductor",
                id: "",
                title: e.kind === "paused" ? "Paused" : "Resumed",
                state: e.kind,
                reason: null,
                icon: e.kind === "paused" ? <Pause size={9} aria-hidden /> : <Play size={8} aria-hidden />,
                foot: resumeHint ? <span>Resume is in the band</span> : null,
            };
        case "stopped":
            return {
                chip: "conductor",
                id: "",
                title: "Stopped",
                state: e.kind,
                reason: null,
                icon: <Square size={8} aria-hidden />,
                foot: null,
            };
        case "continued":
            return {
                chip: "conductor",
                id: "",
                title: "Continued",
                state: e.kind,
                reason: e.next != null ? `Next: ${e.next}` : null,
                icon: <Play size={8} aria-hidden />,
                foot: null,
            };
    }
    return null;
}

function CardEntry({ e, time, face }: { e: Entry; time: string; face: CardFace }) {
    const tone = face.tone ?? toneOf(face.state);
    return (
        <Row
            time={time}
            ts={e.ts}
            mark={
                <span
                    className={cn(
                        "box-border flex h-[19px] w-[19px] items-center justify-center rounded-full border bg-surface",
                        RING_EDGE[tone],
                        STATE_INK[tone]
                    )}
                >
                    {face.icon}
                </span>
            }
        >
            <div
                data-hub-timeline-card={e.kind}
                data-hub-timeline-state={face.state}
                className={cn(
                    "flex min-w-0 flex-1 flex-col gap-1 rounded-[8px] border px-[10px] py-[7px]",
                    CARD_FILL[tone]
                )}
            >
                <div className="flex min-w-0 items-center gap-2">
                    <span className="flex-none rounded-[5px] border border-edge-strong px-[6px] font-mono text-[10.5px] leading-[17px] text-ink-mid">
                        {face.chip}
                    </span>
                    {face.id ? (
                        <span className="flex-none font-mono text-[10.5px] text-accent-soft">{face.id}</span>
                    ) : null}
                    <span
                        className={cn(
                            "min-w-0 flex-1 truncate text-[12.5px]",
                            e.isNew ? "text-ink-hi" : "text-ink-mid"
                        )}
                    >
                        {face.title}
                    </span>
                    <span className={cn("flex-none text-[12px] font-semibold", STATE_INK[tone])}>{face.state}</span>
                </div>
                {face.reason ? (
                    <span className="text-[12px] leading-[1.45] break-words text-ink-mid">{face.reason}</span>
                ) : null}
                {face.answer != null ? (
                    <span data-hub-timeline-answer className="text-[12px] leading-[1.45] break-words text-ink-hi">
                        <span className="text-accent-soft">Conductor:</span> {face.answer}
                    </span>
                ) : null}
                {face.foot != null ? <Foot>{face.foot}</Foot> : null}
            </div>
        </Row>
    );
}

function Divider() {
    return (
        <div data-hub-timeline-divider className="flex items-center gap-2 py-[6px]">
            <span className={TIME_COL} />
            <span className="w-[19px] flex-none" />
            <span className="flex-none font-mono text-[10.5px] font-bold tracking-[.1em] text-accent-soft uppercase">
                Since you last looked
            </span>
            <span className="h-px flex-1 bg-edge-faint" />
        </div>
    );
}

// the feed: fresh entries, the divider, then the seen ones. An entry arriving while the tab is open enters at the top
// (moment 1); a burst of several lands at once, as moment 5 guards a burst of lines
export function TimelineFeed({
    effortId,
    timeline,
    now,
    paused,
    actions,
}: {
    effortId: string;
    timeline: HubTimeline;
    now: number;
    // the initiative is paused now, so its newest pause points at the band's Resume
    paused: boolean;
    actions: TimelineActions;
}) {
    const entries: Entry[] = [...timeline.fresh, ...timeline.seen];
    const keys = keysOf(entries);
    const entranceRef = useRef(initialEntranceState());
    const { animate: arrived } = computeEntrances(entranceRef.current, effortId, keys);
    const entering = arrived.size === 1 ? arrived : new Set<string>();
    const keyList = keys.join("\n");
    useLayoutEffect(() => {
        entranceRef.current = computeEntrances(entranceRef.current, effortId, keys).state;
    }, [keyList, effortId]);

    if (entries.length === 0) {
        return (
            <div data-hub-timeline className="py-2 text-[12.5px] text-muted">
                Nothing has happened here yet.
            </div>
        );
    }
    const times = entries.map((e) => eventTime(e.ts, now));
    const newestPause = entries.findIndex((e) => e.kind === "paused" || e.kind === "resumed");
    const divideAt = timeline.fresh.length > 0 && timeline.seen.length > 0 ? timeline.fresh.length : -1;
    return (
        <div data-hub-timeline style={timeColumn(times)} className="relative flex flex-col">
            <span
                aria-hidden
                className="absolute top-2 bottom-2 left-[calc(var(--timeline-time)+17px)] w-px bg-edge-mid font-mono text-[11px]"
            />
            {entries.map((e, i) => {
                const face = cardOf(e, actions, paused && i === newestPause && e.kind === "paused");
                return (
                    <motion.div
                        key={keys[i]}
                        data-hub-timeline-entry={e.kind}
                        data-hub-timeline-new={e.isNew ? "" : undefined}
                        variants={cardVariants}
                        initial={entering.has(keys[i]) ? "initial" : false}
                        animate="animate"
                    >
                        {i === divideAt ? <Divider /> : null}
                        {face != null ? (
                            <CardEntry e={e} time={times[i]} face={face} />
                        ) : (
                            <LineEntry e={e} time={times[i]} actions={actions} />
                        )}
                    </motion.div>
                );
            })}
        </div>
    );
}
