// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Waiting tray: everything waiting on you, grouped by kind, in a popover under the toolbar's chip.

import { cardVariants, MOTION } from "@/app/element/motiontokens";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { runAtom } from "@/app/view/agents/channelsstore";
import { bindChildAsks, childAsksAtom } from "@/app/view/agents/childaskstore";
import { runLiveWorkers } from "@/app/view/agents/runmodel";
import { questionOrder } from "@/app/view/agents/runrail";
import { runStopped } from "@/app/view/agents/runstopped";
import { RunWayBack } from "@/app/view/agents/runwayback";
import { cn } from "@/util/util";
import { useAtomValue, type Atom } from "jotai";
import { Infinity as ConductorMark } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { INITIATIVE_CHECKIN_KIND } from "./autonomymodel";
import { RUN_STOPPED_KIND, type QueueAct, type QueueRow } from "./briefingmodel";
import type { TrayRows } from "./briefnav";
import { keyOf, NoMatch } from "./briefprimitives";
import { CURSOR_RING, cursorAttrs, MONO_FAINT, MONO_META, REGION_LABEL, TONE_TEXT } from "./briefstyle";
import type { TrayGroup, TrayItem } from "./briefwaitingtray";

const ACT_BTN =
    "flex-none cursor-pointer whitespace-nowrap rounded-[6px] border px-2 py-[3px] font-mono text-[10.5px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const ACT_PLAIN = "border-edge-mid text-secondary hover:border-edge-strong hover:text-ink-hi";
const ACT_OPEN = "border-accent/45 bg-accent/12 text-accent-soft hover:text-ink-hi";
const ACT_PRIMARY = "border-accent bg-accent font-bold text-background hover:border-accent-300 hover:bg-accent-300";

const ENTRY = {
    layout: "position",
    variants: cardVariants,
    animate: "animate",
    exit: "exit",
    transition: { duration: MOTION.durMacro, ease: MOTION.easeFluid },
} as const;

export function WaitingTrayView({
    model,
    rows,
    entering,
    fresh,
    cursor,
    onOpen,
    onAct,
    onAckAll,
}: {
    model: AgentsViewModel;
    // what the filter keeps of the tray
    rows: TrayRows;
    entering: Set<string>;
    fresh: Set<string>;
    cursor: string | undefined;
    // a click hands its event over, so Ctrl can peek instead
    onOpen: (item: TrayItem, e: React.MouseEvent) => void;
    onAct: (item: TrayItem, act: QueueAct) => void;
    onAckAll: (group: TrayGroup) => void;
}) {
    return (
        <div
            role="dialog"
            aria-label="Waiting on you"
            data-jarvis-waiting-tray
            // the toolbar above and room for the popover's own edge: it scrolls inside the window
            className="flex max-h-[min(640px,calc(100vh-150px))] flex-col"
        >
            <div
                data-jarvis-waiting-head
                className="flex flex-none items-center gap-[9px] border-b border-edge-faint px-3.5 pb-[9px] pt-2.5"
            >
                <span className={cn(REGION_LABEL, rows.total > 0 ? "text-asking" : "text-ink-mid")}>
                    Waiting on you
                </span>
                <span data-jarvis-waiting-count className={cn("flex-none", MONO_META)}>
                    {rows.count}
                </span>
                <span
                    data-jarvis-waiting-stats
                    title={rows.stats}
                    className={cn("min-w-0 flex-1 truncate text-right", MONO_FAINT)}
                >
                    {rows.stats}
                </span>
            </div>
            {rows.total === 0 ? (
                <div className="flex items-center gap-[11px] px-3.5 py-3">
                    <span aria-hidden className="flex-none font-mono text-[12px] font-bold text-success">
                        ✓
                    </span>
                    <span className="text-[13px] text-secondary">
                        Nothing is waiting on you. The next gate or ask arrives here.
                    </span>
                </div>
            ) : (
                <motion.div
                    layoutScroll
                    className="relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1 pb-1.5 pt-0.5"
                >
                    {rows.drawn.length === 0 ? <NoMatch /> : null}
                    {/* heads and rows are one list, so a group's head leaves with its last row and the rest reflow once */}
                    <AnimatePresence initial={false} mode="popLayout">
                        {rows.groups.flatMap((g) => [
                            <motion.div key={"group:" + g.id} {...ENTRY} initial={false} className="flex-none">
                                <GroupHead group={g} onAckAll={() => onAckAll(g)} />
                            </motion.div>,
                            ...g.items.map((item) => (
                                <motion.div
                                    key={item.line.id}
                                    {...ENTRY}
                                    initial={entering.has(keyOf(item.line)) ? "initial" : false}
                                    className="flex-none"
                                >
                                    <TrayRow
                                        model={model}
                                        item={item}
                                        focused={cursor === item.line.id}
                                        fresh={fresh.has(keyOf(item.line))}
                                        onOpen={item.line.target != null ? (e) => onOpen(item, e) : undefined}
                                        onAct={(act) => onAct(item, act)}
                                    />
                                </motion.div>
                            )),
                        ])}
                    </AnimatePresence>
                </motion.div>
            )}
        </div>
    );
}

function GroupHead({ group, onAckAll }: { group: TrayGroup; onAckAll: () => void }) {
    return (
        <div
            data-jarvis-waiting-group={group.id}
            className="flex items-center gap-2 px-2.5 pb-1 pt-2 font-mono text-[10.5px]"
        >
            <span className="font-semibold text-secondary">{group.label}</span>
            <span className="text-ink-mid">{group.items.length}</span>
            <span className="h-px min-w-3 flex-1 bg-edge-faint" />
            {group.ack > 0 ? (
                <button type="button" data-jarvis-queue-ack-all onClick={onAckAll} className={cn(ACT_BTN, ACT_PLAIN)}>
                    Acknowledge {group.ack}
                </button>
            ) : null}
        </div>
    );
}

// a blocked run says why through its first open question, which loads when the tray draws it
function useRunQuestion(run: TrayItem["run"]): string {
    const channelId = run?.channelId ?? "";
    const runId = run?.oid ?? "";
    useEffect(() => bindChildAsks(channelId, runId), [channelId, runId]);
    const asks = useAtomValue(childAsksAtom)[runId] ?? [];
    return questionOrder(asks)[0]?.questions[0]?.question ?? "";
}

// the item is what the last poll said; the live run takes the buttons away as soon as it is back
function StoppedRunActs({ model, queue }: { model: AgentsViewModel; queue: QueueRow }) {
    const run = useAtomValue(runAtom(queue.runId) as Atom<Run | undefined>);
    const agents = useAtomValue(model.agentsAtom);
    const lineage = useAtomValue(model.lineageAtom);
    return (
        <RunWayBack
            channelId={queue.channelId}
            runId={queue.runId}
            stopped={runStopped(run)}
            liveCount={run != null ? runLiveWorkers(run, agents, lineage).length : 0}
            cancel
        />
    );
}

function TrayRow({
    model,
    item,
    focused,
    fresh,
    onOpen,
    onAct,
}: {
    model: AgentsViewModel;
    item: TrayItem;
    focused: boolean;
    fresh: boolean;
    onOpen?: (e: React.MouseEvent) => void;
    onAct: (act: QueueAct) => void;
}) {
    const question = useRunQuestion(item.run);
    const reason = item.reason || question;
    const tone = TONE_TEXT[item.line.kindTone];
    return (
        <div
            data-jarvis-brief-row="queue"
            data-peek={onOpen != null ? "" : undefined}
            {...cursorAttrs(focused)}
            onClick={onOpen}
            className={cn(
                "flex items-start gap-3 rounded-[8px] px-2.5 py-2 hover:bg-surface-hover",
                onOpen != null && "cursor-pointer",
                focused && CURSOR_RING,
                fresh && "fresh-mark"
            )}
        >
            <span className="w-[72px] flex-none pt-0.5 font-mono text-[10.5px] font-semibold">
                <span
                    data-jarvis-queue-kind
                    className={cn(
                        tone,
                        // the attention glow on the kind word, until the check-in is answered
                        item.queue?.wireKind === INITIATIVE_CHECKIN_KIND && "pulse-glow"
                    )}
                >
                    {item.kind}
                </span>
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                <span data-jarvis-queue-title title={item.title} className="truncate text-[13px] text-ink-hi">
                    {item.title}
                </span>
                {reason !== "" ? (
                    <span
                        data-jarvis-queue-reason
                        title={reason}
                        className="line-clamp-2 font-mono text-[11px] leading-[1.5] text-ink-mid"
                    >
                        {reason}
                    </span>
                ) : null}
                {item.where !== "" ? (
                    <span data-jarvis-queue-where className={cn("flex min-w-0 items-center gap-1.5", MONO_FAINT)}>
                        {item.conductor ? (
                            <ConductorMark
                                aria-hidden
                                data-jarvis-queue-conductor
                                size={11}
                                strokeWidth={2.2}
                                className="flex-none text-accent-soft"
                            />
                        ) : null}
                        <span title={item.where} className="truncate">
                            {item.where}
                        </span>
                    </span>
                ) : null}
            </span>
            {/* the width of "just now" at 11px mono, so an age never wraps */}
            <span
                data-jarvis-queue-age
                className={cn(
                    "w-[58px] flex-none mt-0.5 whitespace-nowrap text-right font-mono text-[11px] font-semibold",
                    tone
                )}
            >
                {item.age}
            </span>
            {item.acts.length > 0 ? (
                <span className="flex flex-none gap-1">
                    {item.acts.map((act) => (
                        <button
                            key={act.kind}
                            type="button"
                            data-jarvis-queue-act={act.kind}
                            data-primary={act.primary ? "" : undefined}
                            onClick={(e) => {
                                e.stopPropagation();
                                onAct(act);
                            }}
                            className={cn(
                                ACT_BTN,
                                act.primary ? ACT_PRIMARY : act.kind === "open" ? ACT_OPEN : ACT_PLAIN
                            )}
                        >
                            {act.label}
                        </button>
                    ))}
                </span>
            ) : null}
            {item.queue?.wireKind === RUN_STOPPED_KIND && item.queue.runId != null ? (
                <StoppedRunActs model={model} queue={item.queue} />
            ) : null}
        </div>
    );
}
