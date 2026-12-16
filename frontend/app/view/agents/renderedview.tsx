// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Agent surface center's Rendered mode: the focused claude or pi agent's live transcript as a readable timeline,
// with a message box that drives the same pty the terminal shows. The terminal block stays mounted beside it.
// The working line is the timeline's tail, under the messages still waiting on the agent; once your last prompt has
// scrolled out of view, a bar pinned at the top holds it. A file path in a reply opens in a File tab of the workspace
// pane beside the transcript.

import { composerReveal } from "@/app/element/motiontokens";
import { PopoverReveal } from "@/app/element/popoverreveal";
import { globalStore } from "@/app/store/jotaiStore";
import { useDrawnForKeys } from "@/app/store/keybindings/usekeycontext";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { ArrowUp } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { AgentComposerHandle } from "./agentcomposer";
import type { AgentsViewModel } from "./agents";
import { sentPromptsAtom } from "./agentsend";
import { askSentKey, turnOpen, type AgentEntry, type AgentVM } from "./agentsviewmodel";
import { AnswerBar } from "./answerbar";
import { useAutoOpen } from "./autoopen";
import { JudgeCard } from "./judgecard";
import { anchorJudges } from "./judgemodel";
import { judgeRecordsAtom } from "./judgestore";
import { showEarlierTranscript } from "./livetranscript";
import { earlierAtomFor, entriesAtomFor, waitingAtomFor } from "./livetranscriptatoms";
import { FileLinkContext } from "./markdownmessage";
import { CommandChip, NarrationTimeline, PersonBubble } from "./narrationtimeline";
import { NoTranscript } from "./notranscript";
import { useTurnLive, useWorkingTail } from "./nowlineview";
import { PermissionBand } from "./permissionband";
import { anchorMarks, type PermissionMark, type TimelineMark } from "./permissionmodel";
import { permissionLogAtom } from "./permissionstore";
import { PI_HARNESS } from "./picommands";
import { lastPrompt, pinnedPrompt, samePin, type PinnedPrompt, type RowOf } from "./pinnedprompt";
import { footList, piFootList, type FootItem } from "./queuedprompts";
import { NeedsInputPill, RenderedBrainstorm } from "./renderedbrainstorm";
import { PinnedRow, useEntryRowView, useRenderedEntryRow } from "./renderedbsrows";
import { RenderedComposer } from "./renderedcomposer";
import { askDocked, isPickerCommand, pickerFlipAtom, shouldUnflip, shouldUnflipAtBoundary } from "./renderedmode";
import type { ReplyFileLink } from "./replyfilelinks";
import { getLastHookAtom, getPromptBoundaryAtom } from "./session-models/agentstatusstore";
import { ShowEarlier } from "./showearlier";
import { JumpToLatestPill, useStickToBottom } from "./sticktobottom";
import { stopAgent } from "./stopsend";
import { subagentsByIdAtom } from "./subagentsstore";
import { useTranscriptContext, type TranscriptContext } from "./transcriptcontext";
import { ASK_STOP } from "./transcriptcursormodel";
import { lastCanvasReveal } from "./transcriptlayout";
import { TranscriptSkeleton } from "./transcriptskeleton";
import { CURSOR_CLASS, useTranscriptCursor } from "./usetranscriptcursor";
import { openFileBeside } from "./workspacedocsstore";

// the transcript column's measure, and the pinned bar's (the Working board)
const COLUMN = "mx-auto w-full max-w-[736px]";
// the transcript column, shared with an ended worker's read-back. Only a markdown message's top-level text blocks keep
// a reading measure; cards, code and diffs use the width
export const TRANSCRIPT_COLUMN = `${COLUMN} flex min-h-full flex-col [&_.agent-md>:is(p,ul,ol,h1,h2,h3,h4,h5,h6,blockquote)]:max-w-[75ch]`;

// a reply's file link opens beside the transcript: a doc the agent wrote in the Docs tab, any other file in a File tab
// landed on the cited line. openFileBeside declines only off the Agent surface or outside Rendered, where this view is
// not on screen to be clicked. The click reads the agent as it is then, so a roster update does not redraw every link
export function useReplyFileLink(model: AgentsViewModel, agent: AgentVM) {
    const agentRef = useRef(agent);
    agentRef.current = agent;
    return useCallback(
        (link: ReplyFileLink) => {
            openFileBeside(model, agentRef.current, { path: link.path, line: link.line });
        },
        [model, agent.id]
    );
}

// A picker the composer flipped to the terminal has closed once the agent's next prompt boundary lands: Claude's
// prompt-boundary hook, or pi's boundary state report. Called by the surface, not the view, because the view is
// unmounted while the flip holds the terminal.
export function useUnflipOnPrompt(agent: AgentVM | undefined) {
    const flipAtom = pickerFlipAtom(agent?.id ?? "");
    const flipTs = useAtomValue(flipAtom);
    const oref = agent?.blockId ? `block:${agent.blockId}` : "";
    const last = useAtomValue(getLastHookAtom(oref));
    const boundary = useAtomValue(getPromptBoundaryAtom(oref));
    const pi = agent?.agent === PI_HARNESS;
    useEffect(() => {
        if (agent != null && (pi ? shouldUnflipAtBoundary(flipTs, boundary) : shouldUnflip(flipTs, last))) {
            globalStore.set(flipAtom, null);
        }
    }, [agent?.id, pi, flipTs, last, boundary]);
}

// the agent's question, after the last item in the column: the Needs your input label, then the ask card. The
// transcript cursor's last stop, where Enter stays the answer's
function AskCard({ model, agent }: { model: AgentsViewModel; agent: AgentVM }) {
    const selections = useAtomValue(model.answerSelAtom)[agent.id] ?? {};
    const texts = useAtomValue(model.answerTextAtom)[agent.id] ?? {};
    const activeQuestion = useAtomValue(model.answerTabAtom)[agent.id] ?? 0;
    const sent = useAtomValue(model.sentIdsAtom).has(askSentKey(agent) ?? "");
    useDrawnForKeys(agent.ask?.questions?.length);
    return (
        <div data-rendered-ask data-transcript-stop={ASK_STOP} className="mt-1 flex flex-col pb-2">
            <NeedsInputPill />
            <AnswerBar
                agent={agent}
                variant="card"
                selections={selections}
                texts={texts}
                sent={sent}
                numbered
                activeQuestion={activeQuestion}
                onToggle={(qi, oi) => model.toggleAnswer(agent.id, qi, oi)}
                onText={(qi, value) => model.setAnswerText(agent.id, qi, value)}
                onSubmit={() => model.submitAnswer(agent.id)}
                onSelectQuestion={(qi) => globalStore.set(model.answerTabAtom, (prev) => ({ ...prev, [agent.id]: qi }))}
                onDismiss={
                    agent.ask?.oref
                        ? () => fireAndForget(() => RpcApi.AgentAskClearCommand(TabRpcClient, agent.ask!.oref!))
                        : undefined
                }
            />
        </div>
    );
}

// the timeline's row for an entry: its bubble, or the row a host drew in its place (NarrationTimeline)
function promptRow(scroller: HTMLElement | null, index: number | undefined): HTMLElement | null {
    return index == null ? null : (scroller?.querySelector<HTMLElement>(`[data-entry-index="${index}"]`) ?? null);
}

// which prompt the bar pins, re-read on each scroll and after each layout of the timeline
function usePinnedPrompt(
    scrollRef: RefObject<HTMLDivElement>,
    entries: AgentEntry[],
    ctx: TranscriptContext,
    rowOf: RowOf
) {
    const [prompt, setPrompt] = useState<PinnedPrompt | null>(null);
    const update = () => {
        const el = scrollRef.current;
        if (el == null) {
            return;
        }
        const last = lastPrompt(entries, ctx, rowOf);
        const next = pinnedPrompt(
            last,
            promptRow(el, last?.index)?.getBoundingClientRect() ?? null,
            el.getBoundingClientRect()
        );
        setPrompt((prev) => (samePin(prev, next) ? prev : next));
    };
    useLayoutEffect(update, [entries, ctx, rowOf]);
    const jump = () => {
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        promptRow(scrollRef.current, prompt?.index)?.scrollIntoView({
            block: "start",
            behavior: reduce ? "auto" : "smooth",
        });
    };
    return { prompt, update, jump };
}

function PinnedPromptBar({
    prompt,
    agent,
    onJump,
    barRef,
}: {
    prompt: PinnedPrompt | null;
    agent: AgentVM;
    onJump: () => void;
    barRef: RefObject<HTMLButtonElement>;
}) {
    // the bar keeps what it shows while it leaves
    const shownRef = useRef<PinnedPrompt | null>(null);
    if (prompt != null) {
        shownRef.current = prompt;
    }
    const shown = shownRef.current;
    return (
        <PopoverReveal
            open={prompt != null}
            origin="top"
            className="pointer-events-none absolute inset-x-0 top-0 z-20 px-6 pt-2.5"
        >
            {/* the tint layers over an opaque fill, so the feed scrolling underneath never shows through */}
            <button
                ref={barRef}
                type="button"
                data-pinned-prompt
                aria-label="Jump to your last message"
                onClick={onJump}
                className={`${COLUMN} group pointer-events-auto flex cursor-pointer items-center gap-2.5 rounded-[10px] border border-accent-800 bg-surface-raised bg-[linear-gradient(var(--color-accentbg),var(--color-accentbg))] px-3 py-[7px] text-left text-[13px] text-ink-hi shadow-popover-sm hover:border-accent`}
            >
                {shown?.row != null ? (
                    <span data-pinned-row={shown.row.kind} className="flex min-w-0 flex-1 items-center gap-2">
                        <PinnedRow view={shown.row} agent={agent} />
                    </span>
                ) : (
                    <span className="min-w-0 flex-1 truncate">{shown?.text ?? ""}</span>
                )}
                <ArrowUp
                    size={13}
                    strokeWidth={2.2}
                    aria-hidden
                    className="shrink-0 text-accent-soft group-hover:text-accent"
                />
            </button>
        </PopoverReveal>
    );
}

// the line under the last waiting message, counting them. It names Esc only while the box holds the keyboard:
// anywhere else Esc leaves and the turn runs on
function QueuedLine({ count }: { count: number }) {
    return (
        <div data-queued-line className="mt-1.5 flex items-center gap-1.5 text-[12px] text-muted">
            {count === 1 ? "Queued" : `${count} queued`}
            <span className="hidden group-has-[[data-rendered-composer]_textarea:focus]/rendered:contents">
                {" · "}
                <kbd className="rounded-[4px] border border-edge-strong px-[5px] font-mono text-[10.5px] text-ink-mid">
                    Esc
                </kbd>
                {" to stop and send now"}
            </span>
        </div>
    );
}

// The messages waiting on the agent, after the timeline and above the working line. A message lands at once and has
// no exit, since the transcript row that shows it read takes its place in the same frame: any fade there blinks the
// bubble. The Queued line reveals and leaves in place (moment 6).
function QueuedFoot({ items }: { items: FootItem[] }) {
    const last = items.length - 1;
    return (
        <div data-queued-foot>
            {items.map((item, i) => (
                <div
                    key={item.key}
                    data-queued-item
                    className={item.command != null ? "flex flex-col" : "my-6 flex flex-col items-end"}
                >
                    {item.command != null ? (
                        <CommandChip name={item.command.name} args={item.command.args} compact={false} />
                    ) : (
                        <PersonBubble text={item.text} clamp compact={false} />
                    )}
                    <AnimatePresence initial={false}>
                        {i === last ? (
                            <motion.div
                                key="line"
                                variants={composerReveal}
                                initial="initial"
                                animate="animate"
                                exit="exit"
                                className="flex justify-end overflow-hidden"
                            >
                                <QueuedLine count={items.length} />
                            </motion.div>
                        ) : null}
                    </AnimatePresence>
                </div>
            ))}
        </div>
    );
}

// the foot's list for the agent: Claude's own queue, or for pi, which writes none, the box's sends it has not taken.
// Its pi rule is piFootList, which stopAgent reads from the same atoms
function useQueuedFoot(agent: AgentVM, entries: AgentEntry[]): FootItem[] {
    const waiting = useAtomValue(waitingAtomFor(agent.id));
    const sent = useAtomValue(sentPromptsAtom(agent.blockId ?? ""));
    const since = useAtomValue(getPromptBoundaryAtom(agent.blockId ? `block:${agent.blockId}` : ""));
    // pi's inputs only, so a Claude foot is not recomputed on each transcript change
    const pi = agent.agent === PI_HARNESS;
    const piEntries = pi ? entries : null;
    const piWorking = pi && agent.state === "working";
    const piSince = pi ? since : null;
    return useMemo(
        () => (piEntries != null ? piFootList(sent, piEntries, piWorking, piSince) : footList(waiting, sent)),
        [waiting, sent, piEntries, piWorking, piSince]
    );
}

// the permission answers' rows and the judge cards, where each was raised. Kept while no card comes, goes or moves,
// so a judge changing state redraws its card alone, not the timeline
function useTimelineMarks(
    model: AgentsViewModel,
    agent: AgentVM,
    entries: AgentEntry[],
    marks: PermissionMark[]
): TimelineMark[] {
    const judges = useAtomValue(judgeRecordsAtom(agent.id));
    const judgesKey = judges.map((r) => `${r.id}@${r.askedts}`).join(",");
    const blockId = agent.blockId ?? "";
    return useMemo(
        () => [
            ...anchorMarks(entries, marks),
            ...anchorJudges(entries, judges).map(({ afterEntry, id }) => ({
                afterEntry,
                key: `judge:${id}`,
                node: <JudgeCard model={model} agentId={agent.id} blockId={blockId} id={id} />,
            })),
        ],
        [model, agent.id, blockId, entries, marks, judgesKey]
    );
}

// held: the Agent surface is off-screen but stays mounted (cockpitshell.tsx), so its feed keeps the entries it last
// showed instead of re-rendering every streamed chunk unseen, which doubled the work while the Cockpit zoom showed the
// same session; it catches up in one render on the way back
export function RenderedView({
    model,
    agent,
    held = false,
}: {
    model: AgentsViewModel;
    agent: AgentVM;
    held?: boolean;
}) {
    const live = useAtomValue(entriesAtomFor(agent.id));
    const [entries, setEntries] = useState(live);
    if (!held && entries !== live) {
        setEntries(live);
    }
    const marks = useTimelineMarks(model, agent, entries, useAtomValue(permissionLogAtom(agent.id)));
    const earlier = useAtomValue(earlierAtomFor(agent.id));
    const whole = earlier === "shown";
    const feedRef = useRef<HTMLDivElement>(null);
    // the whole file remounts the feed, so its rows come in without an entrance fade; the reader keeps their place
    const { scrollRef, onScroll, atBottom, jumpToBottom, release, reveal } = useStickToBottom(entries, {
        rows: () => feedRef.current?.firstElementChild,
        mount: whole,
    });
    const cursor = useTranscriptCursor({ agentId: agent.id, held, scrollRef, atBottom, jumpToBottom, release, reveal });
    const ctx = useTranscriptContext(model, agent);
    useAutoOpen(model, agent, entries);
    const canvasReveal = useMemo(() => lastCanvasReveal(entries) ?? undefined, [entries]);
    // following holds a turn that ends open while the reader is up the transcript (W3-9)
    const timelineCtx = useMemo(() => ({ ...ctx, canvasReveal, following: atBottom }), [ctx, canvasReveal, atBottom]);
    const working = useWorkingTail(model.nowAtom, agent, entries);
    const turnLive = useTurnLive(agent.blockId, turnOpen(agent), entries);
    const foot = useQueuedFoot(agent, entries);
    // one node per change of either, so the memoized timeline does not re-render on every view render; an idle feed
    // gets no foot element, so its list holds only the rows it draws
    const tail = useMemo(() => {
        if (foot.length === 0) {
            return working;
        }
        return (
            <>
                <QueuedFoot items={foot} />
                {working}
            </>
        );
    }, [foot, working]);
    const subagents = useAtomValue(subagentsByIdAtom)[agent.id];
    const rowOf = useEntryRowView(agent, entries);
    const pin = usePinnedPrompt(scrollRef, entries, ctx, rowOf);
    // the pinned bar covers the feed's top: a row the cursor brings into view lands below it (W3-36), and a page
    // counts only what shows under it. Layout offsets, so the bar's reveal transform does not skew the read
    const barRef = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        const el = scrollRef.current;
        const bar = barRef.current;
        if (el != null) {
            el.style.scrollPaddingTop =
                pin.prompt != null && bar != null ? `${bar.offsetTop + bar.offsetHeight}px` : "";
        }
    }, [pin.prompt]);
    const composerRef = useRef<AgentComposerHandle>(null);
    const askShown = askDocked(agent);
    const openFileLink = useReplyFileLink(model, agent);
    const entryRow = useRenderedEntryRow(model, agent, rowOf);
    // the picker only exists in the TUI, so a landed picker command flips to it (the box refuses one mid-turn); a send
    // re-sticks a feed scrolled up into its history, so the message and its answer come into view
    const onSubmitText = (text: string) => {
        jumpToBottom();
        if (isPickerCommand(text, agent.agent)) {
            globalStore.set(pickerFlipAtom(agent.id), Date.now());
        }
    };
    return (
        <div data-rendered-view className="group/rendered flex min-h-0 flex-1 flex-col">
            <div className="relative min-h-0 flex-1">
                <div
                    data-rendered-scroll
                    ref={scrollRef}
                    onScroll={() => {
                        onScroll();
                        pin.update();
                    }}
                    onClickCapture={cursor.onClickCapture}
                    className={`h-full overflow-y-auto px-6 py-[18px] ${CURSOR_CLASS}`}
                >
                    {/* min-h, not h: the stick-to-bottom observer watches this box, so it must grow with the
                        timeline (an image or chart that lays out late) for the tail to stay pinned */}
                    <div data-rendered-column className={TRANSCRIPT_COLUMN}>
                        {entries.length > 0 ? (
                            <>
                                <ShowEarlier
                                    show={earlier === "hidden" || earlier === "loading"}
                                    marker="data-rendered-earlier"
                                    onClick={() => fireAndForget(() => showEarlierTranscript(agent.id))}
                                />
                                <div data-rendered-feed={agent.id} ref={feedRef}>
                                    <FileLinkContext.Provider value={openFileLink}>
                                        <NarrationTimeline
                                            key={whole ? "whole" : "tail"}
                                            entries={entries}
                                            renderers
                                            marks={marks}
                                            accentLatest
                                            thoughts
                                            renderAll={whole}
                                            active={turnLive}
                                            ctx={timelineCtx}
                                            tail={tail}
                                            entryRow={entryRow}
                                            subagents={subagents}
                                        />
                                    </FileLinkContext.Provider>
                                </div>
                            </>
                        ) : agent.transcriptPath ? (
                            <div data-rendered-empty="skeleton" className="flex-1">
                                <TranscriptSkeleton />
                            </div>
                        ) : (
                            <NoTranscript model={model} agent={agent} />
                        )}
                        {/* after the timeline, whose working line hides while the agent asks */}
                        {askShown ? <AskCard model={model} agent={agent} /> : null}
                        {/* the brainstorm's live card is always the transcript's last item; a canvas alone has its
                            card on the reveal row instead */}
                        <RenderedBrainstorm model={model} agent={agent} />
                    </div>
                </div>
                <PinnedPromptBar prompt={pin.prompt} agent={agent} onJump={pin.jump} barRef={barRef} />
                <JumpToLatestPill show={!atBottom} onClick={jumpToBottom} />
            </div>
            <div className="shrink-0 px-6">
                <div className={COLUMN}>
                    <PermissionBand
                        agentId={agent.id}
                        blockId={agent.blockId}
                        onLastChoice={() => composerRef.current?.focus()}
                    />
                </div>
            </div>
            <div data-rendered-composer className="shrink-0 px-6 pb-4 pt-3">
                <div className={COLUMN}>
                    <RenderedComposer
                        ref={composerRef}
                        model={model}
                        agent={agent}
                        hasTranscript={entries.length > 0}
                        onInterrupt={() => stopAgent(agent)}
                        onSubmitText={onSubmitText}
                    />
                </div>
            </div>
        </div>
    );
}
