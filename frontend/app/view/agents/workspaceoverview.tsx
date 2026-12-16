// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Initiative tab's overview: where the whole initiative stands, what waits on you, and the runs and agents working
// each chunk (initiativeoverviewmodel.ts decides it all). Every pick lands on its run's or agent's own row.

import { pushToast } from "@/app/cockpit/notificationstore";
import { DrawCheck } from "@/app/element/drawcheck";
import { useChangeFlash } from "@/app/element/motionhooks";
import {
    barFillClass,
    cardVariants,
    changeFlashClass,
    composerReveal,
    morphTransition,
    turnTransition,
} from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import * as WOS from "@/app/store/wos";
import { ClosedConductorLine } from "@/app/view/jarvis/autonomyband";
import { canStop, conductorClosed } from "@/app/view/jarvis/autonomymodel";
import { UnblockField, useUnblock } from "@/app/view/jarvis/chunkunblock";
import type { UnblockUndo } from "@/app/view/jarvis/chunkunblockstore";
import { ContinueField, useContinue } from "@/app/view/jarvis/effortcontinue";
import { openTarget } from "@/app/view/jarvis/openref";
import { ChunkSegments } from "@/app/view/jarvis/peek/chunksegments";
import { cn, fireAndForget } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import { ArrowUpRight, Bot, ChevronRight, CircleCheck, Workflow } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState, type ReactNode } from "react";
import type { AgentsViewModel } from "./agents";
import { formatAgeShort, type AgentVM } from "./agentsviewmodel";
import { isLiveRun } from "./cockpitsessionmodel";
import { runWaitAtom, standingsAtomFor } from "./cockpitsessionstore";
import { ReportBody, ReportFooter, useConductorReport } from "./conductorreport";
import { MERGE_ACTION, useInitiativeAct } from "./initiativeact";
import {
    initiativeOverview,
    type InitiativeOverview,
    type OverviewBar,
    type OverviewGroup,
    type OverviewMarker,
    type OverviewRow,
    type OverviewRunRead,
    type WaitCard,
    type WorkLine,
} from "./initiativeoverviewmodel";
import type { RunInfo } from "./runlineage";
import { runDigestsAtom, useRunDigests } from "./runlineagestore";
import { eventTime } from "./sessionstime";
import { openWorkRef } from "./workrefnav";
import { heldTo } from "./workspaceinitiativemodel";
import { HeldToFold } from "./workspacekickoff";
import { openWorkspaceTab } from "./workspacestore";

const RUN_PREFIX = "run:";
const AGENT_PREFIX = "agent:";
const DONE_BADGE = "done";

// a chunk's label ink by its marker: the chunks being worked read brightest
const LABEL_INK: Record<OverviewMarker, string> = {
    dot: "font-semibold text-ink-hi",
    amber: "font-semibold text-ink-hi",
    ring: "text-secondary",
    check: "text-ink-mid",
    dash: "text-ink-mid",
};

// titleSlot replaces the title in place (Hub's rename field), menu follows the badge (Hub's initiative menu)
export function TitleRow({
    title,
    badge,
    titleSlot,
    menu,
}: {
    title: string;
    badge: string;
    titleSlot?: ReactNode;
    menu?: ReactNode;
}) {
    return (
        <div className="flex flex-none items-center gap-[10px] @max-[420px]:gap-2">
            {titleSlot ?? (
                <span
                    data-workspace-initiative-title
                    className="min-w-0 flex-1 truncate text-[15.5px] font-semibold text-ink-hi @max-[420px]:text-[15px]"
                >
                    {title}
                </span>
            )}
            <span
                data-workspace-initiative-badge
                className={cn(
                    "flex-none rounded-[6px] border border-border bg-surface-raised px-2 py-[2px] font-mono text-[10.5px] font-semibold",
                    badge === DONE_BADGE ? "text-success" : "text-accent-soft"
                )}
            >
                {badge}
            </span>
            {menu}
        </div>
    );
}

// every run the chunks name, read from the object store: its dag through the lineage when its lead is in the roster,
// else its own dagoref; its digest and its wait as the Cockpit holds them
function runReadsAtom(model: AgentsViewModel, runIds: string[]) {
    return atom((get) => {
        const lineage = get(model.lineageAtom);
        const digests = get(runDigestsAtom);
        const reads: Record<string, OverviewRunRead> = {};
        for (const id of runIds) {
            const run = get(WOS.getWaveObjectAtom<Run>(WOS.makeORef("run", id)));
            if (run == null) {
                continue;
            }
            const info = lineage.runs[id];
            const dag =
                info?.dag ??
                (run.dagoref ? get(WOS.getWaveObjectAtom<TaskGroup>(WOS.makeORef("dag", run.dagoref))) : undefined);
            reads[id] = { run, dag, digest: info?.digest ?? digests[id], wait: get(runWaitAtom(id)) };
        }
        return reads;
    });
}

export function useOverview(model: AgentsViewModel, effort: Effort): InitiativeOverview {
    return useOverviewOf(model, effort)!;
}

// the wait cards an initiative's overview holds, 0 while it is not loaded: the Conductor tab's dot and the strip's count
export function useWaitCardCount(model: AgentsViewModel, effort: Effort | undefined): number {
    return useOverviewOf(model, effort)?.cards.length ?? 0;
}

function useOverviewOf(model: AgentsViewModel, effort: Effort | undefined): InitiativeOverview | null {
    const runKey = [
        ...new Set(
            (effort?.chunks ?? [])
                .flatMap((c) => c.workrefs ?? [])
                .filter((r) => r.oref.startsWith(RUN_PREFIX))
                .map((r) => r.oref.slice(RUN_PREFIX.length))
        ),
    ].join(",");
    const reads = useAtomValue(useMemo(() => runReadsAtom(model, runKey ? runKey.split(",") : []), [model, runKey]));
    // only a live run's stage and question move
    useRunDigests(
        Object.values(reads)
            .filter((r) => isLiveRun(r.run))
            .map((r) => ({ runId: r.run.id, channelId: r.run.channeloid ?? "", dag: r.dag }) as RunInfo)
    );
    const agents = useAtomValue(model.agentsAtom);
    const standings = useAtomValue(standingsAtomFor(model));
    const now = useAtomValue(model.structuralNowAtom);
    return useMemo(
        () => (effort != null ? initiativeOverview({ effort, runs: reads, agents, standings, now }) : null),
        [effort, reads, agents, standings, now]
    );
}

// an age from a stamp; 0 or null is unknown
const ageOf = (since: number | null, now: number): string => (since ? formatAgeShort(Math.max(0, now - since)) : "");

const chunkAt = (n: number | null, chunk: string | null): string => (chunk ? `· ${n} · ${chunk}` : "");

export function InitiativeOverviewView({
    model,
    agent,
    effort,
    open,
    onToggle,
    jobsOf,
}: {
    model: AgentsViewModel;
    agent: AgentVM;
    effort: Effort;
    open: number | null;
    onToggle: (n: number) => void;
    jobsOf: (chunk: string) => ReactNode;
}) {
    const o = useOverview(model, effort);
    const now = useAtomValue(model.structuralNowAtom);
    const held = heldTo(effort);
    const openFile = (path: string) => openWorkspaceTab(agent.id, { kind: "file", path, line: null });
    const report = useConductorReport(model, effort);
    // the report's footer holds Merge, so the review card, with its own Merge, is not drawn beside it
    const cards = report != null ? o.cards.filter((c) => c.kind !== "review") : o.cards;
    const onHub = () => fireAndForget(() => openTarget(model, { kind: "effort", effortId: effort.oid }));
    return (
        <div data-workspace-initiative={effort.oid} className="@container flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto px-[18px] py-[16px]">
                <Header o={o} />
                <AnimatePresence initial={false}>
                    {effort.autonomy != null && conductorClosed(effort.autonomy) ? (
                        <motion.div
                            key="conductor-closed"
                            variants={cardVariants}
                            initial="initial"
                            animate="animate"
                            exit="exit"
                            className="flex-none"
                        >
                            <ClosedConductorLine model={model} effort={effort} />
                        </motion.div>
                    ) : null}
                    {cards.map((c) => (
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
                                onNotes={(n) => n !== open && onToggle(n)}
                                onFile={openFile}
                                onHub={onHub}
                            />
                        </motion.div>
                    ))}
                </AnimatePresence>
                {report != null ? (
                    <div className="flex flex-none flex-col gap-3">
                        <ReportBody
                            model={model}
                            effort={effort}
                            report={report}
                            host={{ onChunk: (n) => n !== open && onToggle(n), onFile: openFile }}
                        />
                        <ReportFooter model={model} effort={effort} report={report} inline />
                    </div>
                ) : o.report != null ? (
                    <ReportCard report={o.report} onFile={openFile} />
                ) : null}
                {held != null ? <HeldToFold held={held} onOpenFile={openFile} /> : null}
                <ChunkGroups
                    groups={o.groups}
                    open={open}
                    now={now}
                    onToggle={onToggle}
                    onOpen={(ref) => openWorkRef(model, ref)}
                    jobsOf={(r) => jobsOf(r.label)}
                />
            </div>
            <div className="flex flex-none items-center gap-2 border-t border-edge-faint px-[18px] py-[10px]">
                <span className="text-[11.5px] text-muted">Read-only. Ask the agent to change it.</span>
                <span className="flex-1" />
                <button
                    type="button"
                    data-workspace-initiative-hub
                    onClick={onHub}
                    className="cursor-pointer text-[12px] font-semibold text-accent-soft hover:text-foreground"
                >
                    Open in Hub
                </button>
            </div>
        </div>
    );
}

export function Header({ o, titleSlot, menu }: { o: InitiativeOverview; titleSlot?: ReactNode; menu?: ReactNode }) {
    return (
        <div className="flex flex-none flex-col gap-[9px]">
            <TitleRow title={o.title} badge={o.badge} titleSlot={titleSlot} menu={menu} />
            <div className="flex min-w-0 items-baseline gap-2">
                <span
                    data-workspace-initiative-progress
                    className="flex-none text-[12.5px] font-semibold text-secondary"
                >
                    {o.progress}
                </span>
                {o.word ? (
                    <span data-overview-word className="flex-none text-[12px] font-semibold text-warning">
                        {o.word}
                    </span>
                ) : null}
                {o.live ? (
                    <span data-overview-live className="min-w-0 truncate text-[12px] text-muted">
                        {o.live}
                    </span>
                ) : null}
                <span className="flex-1" />
                {o.branch ? (
                    <span data-overview-branch className="flex-none font-mono text-[10.5px] text-muted">
                        {o.branch}
                    </span>
                ) : null}
            </div>
            <Bar bar={o.bar} />
        </div>
    );
}

function Bar({ bar }: { bar: OverviewBar }) {
    if (bar.kind === "segments") {
        return <ChunkSegments segments={bar.segments} />;
    }
    return (
        <div aria-hidden data-overview-plain-bar className="flex h-1 overflow-hidden rounded-[2px] bg-edge-mid">
            <span className={cn("bg-success", barFillClass)} style={{ width: `${bar.donePct}%` }} />
            <span className={cn("bg-accent", barFillClass)} style={{ width: `${bar.activePct}%` }} />
        </div>
    );
}

export function cardKey(c: WaitCard): string {
    switch (c.kind) {
        case "ask":
            return `ask:${c.ref.oref}`;
        case "parked":
            return `parked:${c.n}`;
        case "agent-ask":
            return `agent-ask:${c.agentId}`;
    }
    return c.kind;
}

function CardLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            data-overview-card-link
            onClick={onClick}
            className="flex cursor-pointer items-center gap-[5px] self-start text-[12px] font-semibold text-accent-soft hover:text-foreground"
        >
            {children}
            <ArrowUpRight size={12} strokeWidth={2.2} aria-hidden />
        </button>
    );
}

const CARD_BTN =
    "cursor-pointer rounded-[6px] border px-[9px] py-[3px] text-[11px] font-semibold disabled:cursor-default disabled:opacity-60";
const CARD_BTN_QUIET = cn(CARD_BTN, "border-border bg-surface-raised text-ink-mid hover:text-primary");
const CARD_BTN_PRIMARY = cn(CARD_BTN, "border-accent bg-accent text-background hover:bg-accenthover");

function CardButton({
    act,
    primary,
    disabled,
    onClick,
    children,
}: {
    act: string;
    primary?: boolean;
    disabled?: boolean;
    onClick: () => void;
    children: ReactNode;
}) {
    return (
        <button
            type="button"
            data-overview-card-act={act}
            disabled={disabled}
            onClick={onClick}
            className={primary ? CARD_BTN_PRIMARY : CARD_BTN_QUIET}
        >
            {children}
        </button>
    );
}

function WaitFrame({
    kind,
    title,
    sub,
    time,
    text,
    children,
}: {
    kind: WaitCard["kind"];
    title: string;
    sub: string;
    time: string;
    text: string;
    children: ReactNode;
}) {
    return (
        <div
            data-overview-card={kind}
            className="flex flex-col gap-[6px] rounded-[9px] border border-edge-mid bg-askingbg px-[13px] py-[11px]"
        >
            <div className="flex min-w-0 items-center gap-2 text-[12px]">
                <span aria-hidden className="h-[7px] w-[7px] flex-none rounded-full bg-warning" />
                <span className="flex-none font-semibold text-warning-soft">{title}</span>
                <span className="min-w-0 truncate text-ink-mid">{sub}</span>
                <span className="flex-1" />
                <span className="flex-none font-mono text-[11px] text-muted">{time}</span>
            </div>
            {text ? <div className="text-[13px] leading-[1.5] break-words text-foreground">{text}</div> : null}
            {children}
        </div>
    );
}

// the Agent surface has no autonomy band, so the cards that answer the initiative carry its controls
export function WaitCardView({
    effort,
    card,
    now,
    onOpen,
    onNotes,
    onFile,
    onHub,
}: {
    effort: Effort;
    card: WaitCard;
    now: number;
    onOpen: (ref: ChunkWorkRef) => void;
    onNotes: (n: number) => void;
    onFile: (path: string) => void;
    onHub: () => void;
}) {
    const { busy, act } = useInitiativeAct(effort.oid, effort.title);
    const continuing = useContinue(effort);
    switch (card.kind) {
        case "ask":
            return (
                <WaitFrame
                    kind={card.kind}
                    title="Asks you"
                    sub={chunkAt(card.n, card.chunk)}
                    time={ageOf(card.since, now)}
                    text={card.text}
                >
                    <CardLink onClick={() => onOpen(card.ref)}>Answer on its row</CardLink>
                </WaitFrame>
            );
        case "agent-ask":
            return (
                <WaitFrame
                    kind={card.kind}
                    title="Asks you"
                    sub={chunkAt(card.n, card.chunk)}
                    time={ageOf(card.since, now)}
                    text={card.text}
                >
                    <CardLink onClick={() => onOpen({ kind: "agent", oref: AGENT_PREFIX + card.agentId, ts: 0 })}>
                        Answer on its row
                    </CardLink>
                </WaitFrame>
            );
        case "paused":
            return (
                <WaitFrame
                    kind={card.kind}
                    title="Paused"
                    sub=""
                    time={card.since ? eventTime(card.since, now) : ""}
                    text="Runs already going keep going. Nothing new starts until you resume."
                >
                    <div className="flex gap-1.5">
                        {effort.autonomy != null && canStop(effort.autonomy) ? (
                            <CardButton act="stop" disabled={busy} onClick={() => act("stop")}>
                                Stop
                            </CardButton>
                        ) : null}
                        <CardButton act="resume" primary disabled={busy} onClick={() => act("resume")}>
                            Resume
                        </CardButton>
                    </div>
                </WaitFrame>
            );
        case "parked":
            return <ParkedCard effort={effort} card={card} now={now} onNotes={onNotes} />;
        case "checkin":
            return (
                <WaitFrame
                    kind={card.kind}
                    title="Check-in"
                    sub=""
                    time=""
                    text={`The plan grew from ${card.from} to ${card.to} chunks. Keep going?`}
                >
                    <div className="flex gap-1.5">
                        <CardButton act="added" onClick={onHub}>
                            What it added
                        </CardButton>
                        <CardButton act="stop" disabled={busy} onClick={() => act("stop")}>
                            Stop
                        </CardButton>
                        <CardButton act="keepgoing" primary disabled={busy} onClick={() => act("keepgoing")}>
                            Keep going
                        </CardButton>
                    </div>
                </WaitFrame>
            );
        case "review":
            return (
                <WaitFrame kind={card.kind} title="Final review" sub="" time="" text={card.summary}>
                    {card.report ? (
                        <CardLink onClick={() => onFile(card.report!)}>Open the full report</CardLink>
                    ) : null}
                    <div className="flex gap-1.5">
                        {continuing.open ? null : (
                            <CardButton act="continue" disabled={busy} onClick={continuing.start}>
                                Continue
                            </CardButton>
                        )}
                        <CardButton
                            act="merge"
                            primary={card.mergePrimary}
                            disabled={busy}
                            onClick={() => act(MERGE_ACTION)}
                        >
                            Merge
                        </CardButton>
                    </div>
                    <ContinueField effort={effort} />
                </WaitFrame>
            );
    }
}

// Hub alone draws the Brief's toast, so here an unblock's Undo is on the app's
const APP_UNDO: UnblockUndo = {
    notify: (text, undo) =>
        pushToast({
            title: text,
            message: "The conductor picks it up again.",
            level: "info",
            action: undo != null ? { label: "Undo", run: undo } : undefined,
        }),
    error: (text) => pushToast({ title: "Couldn't undo the unblock", message: text, level: "error" }),
};

function ParkedCard({
    effort,
    card,
    now,
    onNotes,
}: {
    effort: Effort;
    card: Extract<WaitCard, { kind: "parked" }>;
    now: number;
    onNotes: (n: number) => void;
}) {
    const unblock = useUnblock(effort.oid, card.chunk);
    // an ordinary initiative has no conductor to take an answer: its blocked chunk stays read-only here
    const conducted = effort.autonomy != null;
    return (
        <WaitFrame
            kind={card.kind}
            title="Parked"
            sub={chunkAt(card.n, card.chunk)}
            time={card.since ? `since ${eventTime(card.since, now)}` : ""}
            text={card.text}
        >
            <div className="flex items-center gap-3">
                {unblock.open || !conducted ? null : (
                    <CardButton act="unblock" primary onClick={unblock.start}>
                        Unblock
                    </CardButton>
                )}
                <div className="flex">
                    <CardLink onClick={() => onNotes(card.n)}>Open its notes</CardLink>
                </div>
            </div>
            {conducted ? <UnblockField effort={effort} label={card.chunk} undo={APP_UNDO} /> : null}
        </WaitFrame>
    );
}

export function ReportCard({
    report,
    onFile,
}: {
    report: NonNullable<InitiativeOverview["report"]>;
    onFile: (path: string) => void;
}) {
    return (
        <div
            data-overview-report
            className="flex flex-none flex-col gap-[6px] rounded-[9px] border border-edge-mid bg-surface-raised px-[13px] py-[11px]"
        >
            <div className="flex items-center gap-2 text-[12px]">
                <CircleCheck size={13} strokeWidth={2.2} aria-hidden className="text-success" />
                <span className="font-semibold text-secondary">Report</span>
            </div>
            {report.summary ? (
                <div className="text-[13px] leading-[1.5] break-words text-foreground">{report.summary}</div>
            ) : null}
            {report.path ? <CardLink onClick={() => onFile(report.path!)}>Open the full report</CardLink> : null}
        </div>
    );
}

function GroupHead({ group, fold }: { group: OverviewGroup; fold?: { open: boolean; onClick: () => void } }) {
    const cells = (
        <>
            {fold ? (
                <ChevronRight
                    size={12}
                    strokeWidth={2.2}
                    aria-hidden
                    style={turnTransition}
                    className={cn("transition-transform motion-reduce:transition-none", fold.open && "rotate-90")}
                />
            ) : null}
            <span>{group.name}</span>
            <span className="font-mono text-[10.5px] text-ink-faint">{group.count}</span>
        </>
    );
    const head =
        "mb-[3px] flex items-center gap-2 border-b border-edge-faint px-2 pb-[5px] text-[11.5px] font-semibold text-muted";
    return fold ? (
        <button
            type="button"
            data-overview-done-fold
            aria-expanded={fold.open}
            onClick={fold.onClick}
            className={cn(head, "cursor-pointer text-left hover:text-secondary")}
        >
            {cells}
        </button>
    ) : (
        <div className={head}>{cells}</div>
    );
}

// what a chunk row draws beyond the overview's: Hub's Plan passes these, the overview none
export type ChunkRowExtras = {
    // the row's own controls after its aside
    trail?: ReactNode;
    // stands in for the label while the chunk or its stage is renamed
    renaming?: ReactNode;
    // stands in for the overview's newest notes under the open row
    notes: ReactNode;
    // added since handoff
    added?: boolean;
    // the chunk's status: a change the row stays in its group for flashes it (moment 14); a group change slides
    status: string;
};

type GroupsProps = {
    groups: OverviewGroup[];
    open: number | null;
    now: number;
    onToggle: (n: number) => void;
    onOpen: (ref: ChunkWorkRef) => void;
    extrasOf?: (row: OverviewRow) => ChunkRowExtras;
    // the chunk's running jobs, under its work lines: the overview passes these, Hub's Plan none
    jobsOf?: (row: OverviewRow) => ReactNode;
};

// the chunks in their groups, one row design for the overview and Hub's Plan
export function ChunkGroups(props: GroupsProps) {
    return (
        <div role="list" aria-label="Chunks" className="flex flex-none flex-col gap-[14px]">
            {props.groups.map((g) => (
                <Group key={g.name} {...props} group={g} />
            ))}
        </div>
    );
}

function Group({
    group,
    open,
    now,
    onToggle,
    onOpen,
    extrasOf,
    jobsOf,
}: Omit<GroupsProps, "groups"> & { group: OverviewGroup }) {
    const [expanded, setExpanded] = useState(false);
    // with extras a row keys by its label, so a moved chunk keeps its element and slides to its place
    const row = (r: OverviewRow) => (
        <ChunkRow
            key={extrasOf != null ? r.label : r.n}
            row={r}
            open={open === r.n}
            now={now}
            onToggle={() => onToggle(r.n)}
            onOpen={onOpen}
            extras={extrasOf?.(r)}
            jobs={jobsOf?.(r)}
        />
    );
    if (group.folded) {
        return (
            <div data-overview-group={group.name} className="flex flex-col gap-px">
                <GroupHead group={group} fold={{ open: expanded, onClick: () => setExpanded(!expanded) }} />
                <PaneReveal open={expanded}>
                    <div className="flex flex-col gap-px">{group.rows.map(row)}</div>
                </PaneReveal>
            </div>
        );
    }
    return (
        <div data-overview-group={group.name} className="flex flex-col gap-px">
            <GroupHead group={group} />
            {group.rows.slice(0, group.shown).map(row)}
            {group.more > 0 ? (
                <>
                    <PaneReveal open={expanded}>
                        <div className="flex flex-col gap-px">{group.rows.slice(group.shown).map(row)}</div>
                    </PaneReveal>
                    {!expanded ? (
                        <button
                            type="button"
                            data-overview-more
                            onClick={() => setExpanded(true)}
                            className="ml-[52px] cursor-pointer self-start py-1 text-[12px] font-semibold text-accent-soft hover:text-foreground"
                        >
                            {group.more} more
                        </button>
                    ) : null}
                </>
            ) : null}
        </div>
    );
}

function Marker({ marker }: { marker: OverviewMarker }) {
    switch (marker) {
        case "dot":
            return <span className="h-2 w-2 rounded-full bg-accent" />;
        case "amber":
            return <span className="h-2 w-2 rounded-full bg-warning" />;
        case "ring":
            return <span className="box-border h-2 w-2 rounded-full border-[1.5px] border-ink-faint" />;
        case "check":
            return <DrawCheck done className="text-success" />;
        case "dash":
            return <span className="h-[1.5px] w-2 rounded-full bg-ink-faint" />;
    }
}

function ChunkRow({
    row,
    open,
    now,
    onToggle,
    onOpen,
    extras,
    jobs,
}: {
    row: OverviewRow;
    open: boolean;
    now: number;
    onToggle: () => void;
    onOpen: (ref: ChunkWorkRef) => void;
    extras?: ChunkRowExtras;
    jobs?: ReactNode;
}) {
    const cells = (
        <>
            <span className="text-right font-mono text-[10.5px] text-ink-faint">{row.n}</span>
            <span aria-hidden className="flex h-[14px] w-[14px] items-center justify-center">
                <Marker marker={row.marker} />
            </span>
            {extras?.renaming ?? <span className={cn("truncate text-[13px]", LABEL_INK[row.marker])}>{row.label}</span>}
            <span data-overview-aside className="font-mono text-[11px] text-muted">
                {row.aside}
            </span>
        </>
    );
    const grid =
        "grid min-w-0 flex-1 grid-cols-[22px_14px_minmax(0,1fr)_auto] items-center gap-2 rounded-[6px] px-2 py-[5px] text-left";
    // every Plan row opens, since a chunk with no notes still takes one; a rename's input cannot sit in a button
    const openable = extras != null ? extras.renaming == null : row.openable;
    const added = extras?.added === true;
    // the overview passes no status, so it never flashes
    const flash = useChangeFlash(extras?.status);
    // in Plan a chunk changing group slides there (moment 17): another group's row is another element, so the label
    // names it across the two
    const move =
        extras != null
            ? { layout: "position" as const, layoutId: `plan-chunk:${row.label}`, transition: morphTransition }
            : {};
    return (
        <motion.div
            {...move}
            role="listitem"
            data-workspace-initiative-chunk={row.n}
            data-overview-marker={row.marker}
            data-chunk-added={added || undefined}
            className={cn("flex flex-none flex-col pt-[2px]", row.work.length > 0 ? "pb-[6px]" : "pb-[2px]")}
        >
            <div className="flex items-center gap-1">
                {openable ? (
                    <button
                        type="button"
                        aria-expanded={open}
                        onClick={onToggle}
                        className={cn(
                            grid,
                            "cursor-pointer",
                            open
                                ? "bg-surface-selected hover:bg-surface-selected"
                                : added
                                  ? "bg-accent/10 hover:bg-accent/15"
                                  : "hover:bg-surface-hover",
                            flash && changeFlashClass
                        )}
                    >
                        {cells}
                    </button>
                ) : (
                    <div className={grid}>{cells}</div>
                )}
                {row.landed != null ? (
                    <button
                        type="button"
                        data-overview-landed
                        aria-label="Open its landed run"
                        title="Open its landed run"
                        onClick={() => onOpen(row.landed!)}
                        className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded-[6px] text-ink-faint hover:bg-surface-hover hover:text-secondary"
                    >
                        <ChevronRight size={12} strokeWidth={2.2} aria-hidden />
                    </button>
                ) : null}
                {extras?.trail}
            </div>
            {row.work.map((w) => (
                <WorkLineRow key={w.ref.oref} line={w} now={now} onOpen={onOpen} />
            ))}
            {jobs}
            <PaneReveal open={open} variants={composerReveal}>
                {extras != null ? (
                    extras.notes
                ) : (
                    <div data-workspace-initiative-notes className="flex flex-col gap-2 pb-3 pl-[52px] pr-3 pt-1">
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
                )}
            </PaneReveal>
        </motion.div>
    );
}

function WorkLineRow({ line, now, onOpen }: { line: WorkLine; now: number; onOpen: (ref: ChunkWorkRef) => void }) {
    const Icon = line.kind === "run" ? Workflow : Bot;
    return (
        <button
            type="button"
            data-overview-work={line.kind}
            data-overview-asks={line.asks || undefined}
            onClick={() => onOpen(line.ref)}
            className="ml-[44px] grid cursor-pointer grid-cols-[14px_minmax(0,1fr)_auto_12px] items-center gap-2 rounded-[6px] px-2 py-[5px] text-left hover:bg-surface-hover"
        >
            <Icon size={13} aria-hidden className="text-muted" />
            <span className="truncate text-[12px]">
                <span className={cn("font-semibold", line.asks ? "text-warning-soft" : "text-secondary")}>
                    {line.kind === "run" ? "Run" : "Agent"}
                </span>
                <span className={line.asks ? "text-warning-soft" : "text-ink-mid"}> · {line.text}</span>
            </span>
            <span className="font-mono text-[11px] text-muted">{ageOf(line.since, now)}</span>
            <ChevronRight size={12} strokeWidth={2.2} aria-hidden className="text-ink-faint" />
        </button>
    );
}
