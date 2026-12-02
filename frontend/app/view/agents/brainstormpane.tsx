// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The agent's brainstorm, shown on the Agent surface in place of its (still mounted, hidden) terminal. Thin: what it
// shows comes from brainstormmodel, what it knows from the agent's brainstorm state (BrainstormPoller keeps it
// current), and every action is one line typed into the agent (brainstormsend).

import { cardVariants, composerReveal, turnTransition, viewFade } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { StepSwap } from "@/app/element/stepswap";
import { useDimensionsWithCallbackRef } from "@/app/hook/useDimensions";
import * as WOS from "@/app/store/wos";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { cn } from "@/util/util";
import { atom, useAtomValue, type Atom } from "jotai";
import { History } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { AgentsViewModel } from "./agents";
import { type AgentVM } from "./agentsviewmodel";
import { Check, KickoffBar } from "./brainstormcheck";
import {
    bodyBeyondGist,
    brainstormGoneText,
    builderCheckView,
    checkClock,
    checkSpan,
    decidedCount,
    designUnder,
    drawnDecisionParts,
    droppedQuestion,
    editLock,
    foldedHistory,
    historyRows,
    isNote,
    kickoffReady,
    leftPanel,
    lineBox,
    mainView,
    noteParts,
    optionNumber,
    paneView,
    partAnswer,
    partGist,
    partView,
    pickCount,
    pickLabel,
    reviewHead,
    unseenSince,
    type BrainstormAction,
    type BrainstormFile,
    type BrainstormPart,
    type BuilderCheckRecord,
    type BuilderCheckView,
    type EditLock,
    type HistoryRow,
    type PartPick,
    type PartView,
    type Unseen,
} from "./brainstormmodel";
import { PicksBar } from "./brainstormreview";
import { RunStep } from "./brainstormrun";
import { pickPart, sendBrainstorm } from "./brainstormsend";
import {
    brainstormAtom,
    brainstormSeenAtom,
    clearPartTarget,
    dismissBrainstorm,
    markBrainstormSeen,
    openBrainstormDesign,
    openBrainstormHistory,
    shownBrainstormFile,
    shownPicks,
    type BrainstormState,
} from "./brainstormstore";
import {
    BS_NARROW_PX,
    BS_RAIL_STACK,
    BS_SPLIT,
    BsNarrowContext,
    ChangeDiff,
    CheckMark,
    CHIP,
    DesignHead,
    DOT,
    DOT_ASKED,
    DOT_GUESS,
    DOT_OPEN,
    DOT_YOURS,
    ERROR_LINE,
    ErrorLine,
    FIELD,
    JudgingMain,
    LineBar,
    LINK,
    lockTitle,
    onEnter,
    PART_BTN,
    PartMockups,
    PickButton,
    QuestionMain,
    ReasonList,
    SaidLine,
    SECTION_HEAD,
    SMALL_DOT,
    StaleBanner,
    Toolbar,
    useAction,
    useAnswer,
    useBsNarrow,
    useWorkingTurn,
    WorkingMain,
    WorkingStepLine,
} from "./brainstormui";
import { bandPickable } from "./brainstormwindowmodel";
import type { WorkingTurn } from "./brainstormworking";
import { CANVAS_BTN, CANVAS_PRIMARY_BTN, EdgeState, EXPLAINER } from "./canvaspane";
import { closeCanvasWindow } from "./canvasstore";
import type { ScopeBand, WindowScope } from "./canvaswindowmodel";

export const NO_RUN: Atom<Run | undefined> = atom(undefined as Run | undefined);

const PART_DOT: Record<PartView, string> = {
    yours: DOT_YOURS,
    guess: DOT_GUESS,
    changed: DOT_GUESS,
    asked: DOT_ASKED,
    writing: DOT_YOURS,
    open: DOT_OPEN,
};
const NOTE_DOT = "box-border h-[7px] w-[7px] flex-none rounded-[2px] border-[1.5px] border-ink-faint";

function scrollToPart(root: RefObject<HTMLElement>, id: string): void {
    root.current
        ?.querySelector(`[data-brainstorm-part="${CSS.escape(id)}"]`)
        ?.scrollIntoView({ block: "start", behavior: "smooth" });
}

const BAND_TITLE = "text-[15px] font-semibold leading-[1.35] text-primary";
const BAND_DETAIL = "text-[13px] leading-[1.5] text-ink-mid";

// The canvas window's band over a tab's board: the answers it shows, each with its reasoning and Pick, the line that it
// shows every answer, or the part it belongs to. Pick answers the live question, so it shows only while the scope's
// question is still the one asked (bandPickable); sent, the window closes on the agent writing it up, and a send that
// fails stays open with its reason
function ScopeBandView({ agent, band, scope }: { agent: AgentVM; band: ScopeBand; scope: WindowScope }) {
    const s = useAtomValue(brainstormAtom(agent.id));
    const ans = useAnswer(agent);
    const f = shownBrainstormFile(s);
    const pickable = f != null && bandPickable(f, scope.source, s?.sent != null);
    const pickMark = pickLabel(scope.source.kind === "question" && scope.source.judged, f?.kickoff != null);
    const pick = async (label: string) => {
        if (await ans.sendText(label)) {
            closeCanvasWindow();
        }
    };
    return (
        <div
            data-brainstorm-band={band.kind}
            className="flex max-h-[40vh] flex-col gap-[12px] overflow-y-auto border-b border-edge-faint bg-surface-raised px-[22px] py-[12px]"
        >
            {band.kind === "every" ? (
                <span className={BAND_DETAIL}>This mockup applies to every answer.</span>
            ) : band.kind === "part" ? (
                <div className="flex min-w-0 flex-col gap-[4px]">
                    <span className={BAND_TITLE}>{band.title}</span>
                    {band.gist ? <span className={BAND_DETAIL}>{band.gist}</span> : null}
                </div>
            ) : (
                band.answers.map((a) => (
                    <div key={a.index} data-brainstorm-band-answer={a.index} className="flex items-start gap-[24px]">
                        <div className="flex min-w-0 flex-1 flex-col gap-[4px]">
                            <span className="flex flex-wrap items-baseline gap-x-[10px]">
                                <span data-brainstorm-band-label className={BAND_TITLE}>
                                    {optionNumber(a.index)} · {a.label}
                                </span>
                                {a.pick ? (
                                    <span
                                        data-brainstorm-band-pickmark
                                        className="text-[12px] font-semibold text-accent-soft"
                                    >
                                        {pickMark}
                                    </span>
                                ) : null}
                            </span>
                            {a.detail ? (
                                <span data-brainstorm-band-detail className={BAND_DETAIL}>
                                    {a.detail}
                                </span>
                            ) : null}
                        </div>
                        {a.pros.length > 0 || a.cons.length > 0 ? (
                            <div data-brainstorm-band-proscons className="flex w-[40%] flex-none flex-col gap-[6px]">
                                <ReasonList
                                    label={`${a.label}: for`}
                                    mark="+"
                                    tone="text-success"
                                    items={a.pros}
                                    compact={true}
                                />
                                <ReasonList
                                    label={`${a.label}: against`}
                                    mark="−"
                                    tone="text-error"
                                    items={a.cons}
                                    compact={true}
                                />
                            </div>
                        ) : null}
                        {pickable ? (
                            <button
                                type="button"
                                data-brainstorm-band-pick={a.index}
                                title={a.label}
                                disabled={ans.act.busy}
                                onClick={() => void pick(a.label)}
                                className={cn(CANVAS_PRIMARY_BTN, "flex-none")}
                            >
                                Pick {optionNumber(a.index)}
                            </button>
                        ) : null}
                    </div>
                ))
            )}
            <ErrorLine error={ans.act.error} attrs={{ "data-brainstorm-band-error": "" }} />
        </div>
    );
}

// what the canvas window adds while it shows the agent's brainstorm's own canvas: the band over a tab's board.
// Its presence also marks the canvas as the brainstorm's, whose brainstorm owns the run launch. null for any other
// canvas
export function useBrainstormBoards(
    agent: AgentVM | undefined,
    topic: string | undefined
): ((band: ScopeBand, scope: WindowScope) => ReactNode) | null {
    const s = useAtomValue(brainstormAtom(agent?.id ?? ""));
    const f = s != null ? shownBrainstormFile(s) : null;
    if (agent == null || f?.canvas == null || f.canvas !== topic) {
        return null;
    }
    return (band, scope) => <ScopeBandView agent={agent} band={band} scope={scope} />;
}

// inTab: the pane is the workspace's Brainstorm tab, not the Terminal center, so its copy names the tab
export function BrainstormPane({ model, agent, inTab }: { model: AgentsViewModel; agent: AgentVM; inTab?: boolean }) {
    const s = useAtomValue(brainstormAtom(agent.id));
    const [measure, , rect] = useDimensionsWithCallbackRef<HTMLDivElement>();
    const narrow = rect != null && rect.width < BS_NARROW_PX;
    // only the narrow pane draws the history over the question, so a wide one must not leave it open for Esc to take
    const wide = rect != null && !narrow;
    const historyOpen = s?.historyOpen === true;
    useEffect(() => {
        if (wide && historyOpen) {
            openBrainstormHistory(agent.id, false);
        }
    }, [wide, historyOpen, agent.id]);
    if (s == null) {
        return null;
    }
    const f = shownBrainstormFile(s);
    const view = paneView(s);
    return (
        // keyed so a step change or another agent's brainstorm fades in, and the lists inside start over without
        // replaying every row's entrance
        <motion.div
            key={`${agent.id}:${view}`}
            ref={measure}
            variants={viewFade}
            initial="initial"
            animate="animate"
            data-brainstorm-pane
            data-brainstorm-view={view}
            data-brainstorm-narrow={narrow ? "" : undefined}
            className="@container/bs flex min-h-0 flex-1 flex-col"
        >
            <BsNarrowContext.Provider value={narrow}>
                {view === "removed" ? (
                    <Removed agent={agent} topic={s.topic} path={s.path} inTab={inTab === true} />
                ) : view === "error" ? (
                    <Unreadable s={s} />
                ) : view === "run" ? (
                    <RunStep model={model} agent={agent} s={s} f={f!} />
                ) : view === "check" ? (
                    <Check model={model} agent={agent} s={s} f={f!} />
                ) : f == null ? (
                    <>
                        <Toolbar topic={s.topic} />
                        <EdgeState>
                            <span className={EXPLAINER}>Reading {s.path}…</span>
                        </EdgeState>
                    </>
                ) : (
                    <Design agent={agent} s={s} f={f} nowAtom={model.nowAtom} />
                )}
            </BsNarrowContext.Provider>
        </motion.div>
    );
}

function Design({
    agent,
    s,
    f,
    nowAtom,
}: {
    agent: AgentVM;
    s: BrainstormState;
    f: BrainstormFile;
    nowAtom: Atom<number>;
}) {
    const partsRef = useRef<HTMLDivElement>(null);
    // a part to scroll to once the design is drawn: a link in the rail or over the question opens it first
    const [target, setTarget] = useState<string | null>(null);
    // the design's rows the user opened or closed; kept here so they survive the question taking the main area
    const [opened, setOpened] = useState<Record<string, boolean>>({});
    const check = builderCheckView(
        agent.builderCheck,
        s.sentCheckAt,
        s.file,
        s.modifiedMs,
        agent,
        s.turnStartMs,
        s.checkTakenTs
    );
    const lock = editLock(f, check);
    const view = mainView(f, s.designOpen, s.sent != null);
    const talkKey = view === "question" ? `question:${f.question!.n}` : view;
    const dir = useTalkDir(talkKey, view === "question" ? f.question!.n : null);
    const seen = useAtomValue(brainstormSeenAtom)[s.path] ?? null;
    const unseen = unseenSince(f, seen);
    const narrow = useBsNarrow();
    const rows = historyRows(f, unseen).reverse();
    // what the main area shows with the design closed: the history covers only a question or the judge's wait, and
    // sits under the working line on its own
    const talk = mainView(f, false, s.sent != null);
    const coverable = talk === "question" || talk === "judging";
    const historyShown = narrow && s.historyOpen && coverable;
    const historyUnderWorking = narrow && view === "working" && rows.length > 0;
    const decided = decidedCount(f);
    // the history opened over a question ends with it, so the next question is not hidden behind it
    useEffect(() => {
        if (s.historyOpen && !coverable) {
            openBrainstormHistory(agent.id, false);
        }
    }, [s.historyOpen, coverable, agent.id]);
    // opens the parts' rows in the design and scrolls to the first
    const openParts = (ids: string[]) => {
        setOpened((o) => ({ ...o, ...Object.fromEntries(ids.map((id) => [id, true])) }));
        setTarget(ids[0]);
        openBrainstormDesign(agent.id, true);
    };
    const goTo = (id: string) => openParts([id]);
    const openDesign = () => openBrainstormDesign(agent.id, true);
    useEffect(() => {
        if (view === "design" && target != null) {
            scrollToPart(partsRef, target);
            setTarget(null);
        }
    }, [view, target]);
    // a part opened from outside the pane (the transcript's Edit) opens as a link here does, once
    useEffect(() => {
        if (s.partTarget != null) {
            openParts([s.partTarget]);
            clearPartTarget(agent.id);
        }
    }, [s.partTarget]);

    return (
        <>
            <Toolbar
                topic={s.topic}
                f={f}
                trailing={
                    narrow && (coverable || talk === "working") && decided > 0 ? (
                        <DecidedToggle
                            n={decided}
                            pressed={historyShown || view === "working"}
                            // the history under the working line has nothing to cover, so the toggle rests pressed
                            onClick={
                                view === "working"
                                    ? undefined
                                    : historyShown
                                      ? () => openBrainstormHistory(agent.id, false)
                                      : coverable
                                        ? () => openBrainstormHistory(agent.id, true)
                                        : () => openBrainstormDesign(agent.id, false)
                            }
                        />
                    ) : undefined
                }
            />
            <StaleBanner s={s} />
            <div className={BS_SPLIT}>
                <div className="flex min-w-0 flex-1 flex-col bg-background">
                    {/* opening or closing the design fades; the talk itself (a question, the agent writing, the next
                        question) slides forward, keyed per question so each one starts over */}
                    <motion.div
                        key={view === "design" ? "design" : historyShown ? "history" : "talk"}
                        variants={viewFade}
                        initial="initial"
                        animate="animate"
                        className="flex min-h-0 flex-1 flex-col"
                    >
                        {view === "design" ? (
                            <DesignMain
                                agent={agent}
                                s={s}
                                f={f}
                                check={check}
                                lock={lock}
                                nowAtom={nowAtom}
                                partsRef={partsRef}
                                unseen={unseen}
                                opened={opened}
                                setOpen={(id, open) => setOpened((o) => ({ ...o, [id]: open }))}
                            />
                        ) : historyShown ? (
                            <HistoryMain n={f.question!.n} onBack={() => openBrainstormHistory(agent.id, false)}>
                                <DecidedHistory f={f} rows={rows} goTo={goTo} fold />
                            </HistoryMain>
                        ) : (
                            <StepSwap stepKey={talkKey} dir={dir} className="flex min-h-0 flex-1 flex-col">
                                {view === "question" ? (
                                    <QuestionMain
                                        agent={agent}
                                        s={s}
                                        f={f}
                                        goTo={goTo}
                                        openDesign={openDesign}
                                        findings={
                                            unseen.notes.length > 0
                                                ? { count: unseen.notes.length, open: () => openParts(unseen.notes) }
                                                : undefined
                                        }
                                        openParts={openParts}
                                    />
                                ) : view === "judging" ? (
                                    <JudgingMain
                                        agent={agent}
                                        s={s}
                                        f={f}
                                        goTo={goTo}
                                        openDesign={openDesign}
                                        openParts={openParts}
                                    />
                                ) : (
                                    <WorkingMain agent={agent} s={s} f={f} nowAtom={nowAtom} openDesign={openDesign}>
                                        {historyUnderWorking ? (
                                            <div className="border-t border-border pt-[14px]">
                                                <DecidedHistory f={f} rows={rows} goTo={goTo} fold />
                                            </div>
                                        ) : null}
                                    </WorkingMain>
                                )}
                            </StepSwap>
                        )}
                    </motion.div>
                    {view === "design" ? (
                        <LineBar
                            agent={agent}
                            box={lineBox(f, check.kind === "pending")}
                            lock={lock}
                            carrying={pickCount(f, s.picks).picked}
                        />
                    ) : null}
                    <PaneReveal open={view === "design" && kickoffReady(f)} variants={composerReveal}>
                        {f.kickoff != null ? <KickoffBar agent={agent} s={s} f={f} kickoff={f.kickoff} /> : null}
                    </PaneReveal>
                </div>
                {narrow ? null : <DecidedRail f={f} rows={rows} goTo={goTo} />}
            </div>
        </>
    );
}

// the talk moves forward (a question, the agent writing, the next question) unless an earlier question comes back;
// derived during render, so the step that mounts with the new key already slides from the right side
function useTalkDir(key: string, n: number | null): number {
    const [last, setLast] = useState<{ key: string; n: number | null; dir: number }>({ key, n, dir: 1 });
    if (last.key !== key) {
        setLast({ key, n: n ?? last.n, dir: n != null && last.n != null && n < last.n ? -1 : 1 });
    }
    return last.dir;
}

// over the design while the agent writes: its current step once one is known, never its boards
function WorkingNote({ turn }: { turn: WorkingTurn | null }) {
    const note = "flex rounded-[8px] bg-surface px-[14px] py-[8px] text-[12.5px] text-ink-mid";
    const dot = <span className={cn(SMALL_DOT, "pulse-dot bg-success")} />;
    if (turn?.step == null) {
        return (
            <div data-brainstorm-working-note className={cn(note, "items-center gap-[8px]")}>
                {dot}
                The agent is writing. Confirm, edit and keep open again when it asks its next question.
            </div>
        );
    }
    return (
        <div data-brainstorm-working-note className={cn(note, "flex-col gap-[4px]")}>
            <div className="flex items-center gap-[8px]">
                {dot}
                <div className="min-w-0 flex-1">
                    <WorkingStepLine step={turn.step} elapsed={turn.elapsed} />
                </div>
            </div>
            <span className="pl-[14px]">Confirm, edit and keep open again when it asks its next question.</span>
        </div>
    );
}

function DesignMain({
    agent,
    s,
    f,
    check,
    lock,
    nowAtom,
    partsRef,
    unseen,
    opened,
    setOpen,
}: {
    agent: AgentVM;
    s: BrainstormState;
    f: BrainstormFile;
    check: BuilderCheckView;
    lock: EditLock;
    nowAtom: Atom<number>;
    partsRef: RefObject<HTMLDivElement>;
    unseen: Unseen;
    opened: Record<string, boolean>;
    setOpen: (id: string, open: boolean) => void;
}) {
    // what the design drew last is what the user has seen once they leave it (the question back in the main area, a
    // board, another agent): what came while it was open showed marked new
    const drawn = useRef(f);
    useEffect(() => {
        drawn.current = f;
    });
    useEffect(() => () => markBrainstormSeen(s.path, drawn.current), [s.path]);
    const working = f.working != null;
    const turn = useWorkingTurn(agent, s, nowAtom);
    const fresh = f.history.length === 0;
    const decisions = drawnDecisionParts(f);
    const notes = noteParts(f);
    // a changed part opens on its own: what changed is what it asks you to read
    const isOpen = (p: BrainstormPart) => opened[p.id] ?? partView(f, p) === "changed";
    // a part the agent adds arrives and pushes the rest down; the motion.div is AnimatePresence's direct child so a
    // removed part pops out of flow instead of leaving a gap
    const row = (p: BrainstormPart) => (
        <motion.div
            key={p.id}
            layout="position"
            variants={cardVariants}
            initial="initial"
            animate="animate"
            exit="exit"
        >
            <PartRow
                agent={agent}
                s={s}
                f={f}
                part={p}
                lock={lock}
                unseen={unseen.parts.includes(p.id)}
                open={isOpen(p)}
                setOpen={(open) => setOpen(p.id, open)}
            />
        </motion.div>
    );
    // the design opened over the question or the working note: the way back to it
    const back = designUnder(f, s.designOpen, s.sent != null);
    const backToQuestion = back === "question" || back === "judging";
    return (
        <>
            {back !== "design" ? (
                <div className="flex flex-none items-center border-b border-border px-[22px] py-[8px]">
                    <button
                        type="button"
                        data-brainstorm-back
                        onClick={() => openBrainstormDesign(agent.id, false)}
                        className={cn(
                            CHIP,
                            "flex items-center gap-[8px]",
                            backToQuestion && "border-warning/45 bg-warning/12"
                        )}
                    >
                        <span className={cn(SMALL_DOT, backToQuestion ? "bg-warning" : "bg-success")} />
                        {backToQuestion
                            ? `Back to question ${f.question!.n}`
                            : "Back to what the agent is writing"}
                    </button>
                </div>
            ) : null}
            <div ref={partsRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
                <div className="flex flex-col gap-[14px] px-[22px] pb-[40px] pt-[20px]">
                    <DesignHead f={f} />
                    {working ? <WorkingNote turn={turn} /> : null}
                    {check.kind === "pending" ? (
                        <CheckWait record={agent.builderCheck} check={check} nowAtom={nowAtom} />
                    ) : leftPanel(f) !== "none" ? (
                        <ReviewHead agent={agent} s={s} f={f} check={check} />
                    ) : null}
                    {/* apart from the head, which a question in the main area hides: picks made over it still need Send */}
                    <PicksBar agent={agent} s={s} f={f} className="px-[14px]" />
                    <section
                        data-brainstorm-decisions
                        aria-label="Decisions"
                        className="@container relative flex flex-col"
                    >
                        <div className="flex items-baseline gap-[8px] px-[14px] pb-[6px]">
                            <h2 className={SECTION_HEAD}>Decisions · {decisions.length}</h2>
                            <span className="text-[12px] text-muted">
                                what the run builds; each one has to be yours
                            </span>
                        </div>
                        <AnimatePresence mode="popLayout" initial={false}>
                            {decisions.map(row)}
                        </AnimatePresence>
                    </section>
                    {notes.length > 0 ? (
                        <section
                            data-brainstorm-notes
                            aria-label="What the agent found"
                            className="@container relative flex flex-col"
                        >
                            <div className="flex items-baseline gap-[8px] px-[14px] py-[6px]">
                                <h2 className={SECTION_HEAD}>What the agent found · {notes.length}</h2>
                                <span className="text-[12px] text-muted">
                                    background the decisions stand on; it goes into the spec as context, nothing to
                                    confirm
                                </span>
                            </div>
                            <AnimatePresence mode="popLayout" initial={false}>
                                {notes.map(row)}
                            </AnimatePresence>
                        </section>
                    ) : null}
                    {fresh ? (
                        <p className="m-0 px-[14px] text-[12.5px] leading-[1.5] text-muted">
                            More parts appear as the conversation finds them.
                        </p>
                    ) : null}
                </div>
            </div>
        </>
    );
}

// how long this machine's past builder checks took; null until read, or when they could not be. Read again for each
// check (key, its run), so the one before it counts
export function useCheckTimes(key: string | undefined): BrainstormCheckTimes | null {
    const [times, setTimes] = useState<BrainstormCheckTimes | null>(null);
    useEffect(() => {
        let live = true;
        RpcApi.BrainstormCheckTimesCommand(TabRpcClient)
            .then((t) => live && setTimes(t))
            .catch((e) => console.error("brainstorm: reading past builder check times:", e));
        return () => {
            live = false;
        };
    }, [key]);
    return times;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

// the pending builder check in the review head's place: its time against how long checks here usually take
function CheckWait({
    record,
    check,
    nowAtom,
}: {
    record: BuilderCheckRecord | undefined;
    check: Extract<BuilderCheckView, { kind: "pending" }>;
    nowAtom: Atom<number>;
}) {
    const run = useAtomValue(record?.runId ? WOS.getWaveObjectAtom<Run>(WOS.makeORef("run", record.runId)) : NO_RUN);
    const now = useAtomValue(nowAtom);
    const times = useCheckTimes(record?.runId);
    const clock = checkClock(check, checkSpan(record, run ?? null), times, now);
    return (
        <section
            data-brainstorm-check-pending={check.stage}
            aria-label="Builder check"
            className="flex flex-col gap-[8px] px-[14px] py-[4px]"
        >
            <h2 className="m-0 text-[15px] font-semibold text-primary">Builder check</h2>
            <div
                aria-live="polite"
                className="flex flex-col gap-[10px] rounded-[8px] border border-edge-mid bg-surface px-[16px] py-[12px]"
            >
                <div className="flex items-center gap-[10px]">
                    <span className={cn(SMALL_DOT, "bg-success", clock.running && "pulse-dot")} />
                    <span className="text-[13.5px] font-semibold text-primary">{clock.line}</span>
                    <div className="flex-1" />
                    {clock.elapsed != null ? (
                        <span
                            data-brainstorm-check-clock={clock.running ? "running" : "stopped"}
                            className={cn(
                                "font-mono text-[13px] font-semibold",
                                clock.running ? "text-secondary" : "text-ink-mid"
                            )}
                        >
                            {clock.elapsed}
                        </span>
                    ) : null}
                </div>
                {clock.bar != null ? (
                    <div data-brainstorm-check-bar className="relative h-[6px] rounded-[3px] bg-edge-mid">
                        <div
                            className="absolute inset-y-0 left-0 rounded-[3px] bg-success"
                            style={{ width: pct(clock.bar.fill) }}
                        />
                        <div
                            data-brainstorm-check-usual
                            className="absolute top-[-3px] h-[12px] w-[2px] rounded-[1px] bg-ink-mid"
                            style={{ left: pct(clock.bar.usual) }}
                        />
                    </div>
                ) : null}
                <div className="flex items-baseline gap-[12px] text-[12px] text-muted">
                    <span data-brainstorm-check-note className={clock.over ? "text-ink-mid" : undefined}>
                        {clock.note}
                    </span>
                    <div className="flex-1" />
                    {clock.times != null ? (
                        <span
                            data-brainstorm-check-times
                            className="flex-none whitespace-nowrap font-mono text-[10.5px]"
                        >
                            {clock.times}
                        </span>
                    ) : null}
                </div>
            </div>
        </section>
    );
}

// what stands before the builder check, in one line, and the one press that moves it on
function ReviewHead({
    agent,
    s,
    f,
    check,
}: {
    agent: AgentVM;
    s: BrainstormState;
    f: BrainstormFile;
    check: BuilderCheckView;
}) {
    const head = reviewHead(f, check);
    // with picks waiting, their Send is the press that moves the design on
    const picking = pickCount(f, s.picks).picked > 0;
    const act = useAction();
    const send = (action: BrainstormAction) => void act.run(() => sendBrainstorm(agent, action));
    return (
        <section data-brainstorm-review className="flex flex-col gap-[6px] px-[14px] py-[4px]">
            <div className="flex items-center gap-[14px]">
                <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                    <h2 className="m-0 text-[15px] font-semibold text-primary">Confirm the design</h2>
                    <span data-brainstorm-review-line className="text-[13px] leading-[1.5] text-ink-mid">
                        {head.line}
                    </span>
                </div>
                {head.action === "confirm-all" ? (
                    <button
                        type="button"
                        data-brainstorm-confirm-all
                        disabled={act.busy}
                        onClick={() => send({ kind: "confirm-all" })}
                        className={cn(picking ? CANVAS_BTN : CANVAS_PRIMARY_BTN, "flex-none")}
                    >
                        Confirm all {head.guesses} guesses
                    </button>
                ) : null}
                {head.action === "check" ? (
                    <button
                        type="button"
                        data-brainstorm-check-btn
                        disabled={act.busy}
                        onClick={() => send({ kind: "check" })}
                        className={cn(CANVAS_PRIMARY_BTN, "flex-none")}
                    >
                        Check with a builder
                    </button>
                ) : null}
            </div>
            {check.kind === "failed" ? (
                <div
                    data-brainstorm-check-failed
                    className="flex items-center gap-[14px] rounded-[8px] border border-error/40 bg-error/10 px-[14px] py-[10px]"
                >
                    <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                        <span className="flex items-center gap-[8px] text-[13px] font-semibold text-primary">
                            <span className={cn(SMALL_DOT, "bg-error")} />
                            The builder check did not finish
                        </span>
                        <span className="text-[12.5px] leading-[1.5] text-ink-mid">{check.reason}</span>
                    </div>
                    <button
                        type="button"
                        data-brainstorm-check-retry
                        disabled={act.busy}
                        onClick={() => send({ kind: "check" })}
                        className={cn(CANVAS_BTN, "flex-none")}
                    >
                        Try again
                    </button>
                </div>
            ) : null}
            {act.error != null ? <span className={ERROR_LINE}>{act.error}</span> : null}
        </section>
    );
}

function Chevron({ open, onClick }: { open: boolean; onClick: () => void }) {
    return (
        <span
            aria-hidden="true"
            onClick={onClick}
            style={turnTransition}
            className={cn(
                "flex h-[20px] w-[12px] flex-none cursor-pointer items-center text-muted transition-transform motion-reduce:transition-none",
                open && "rotate-180"
            )}
        >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M3 4.5l3 3 3-3" />
            </svg>
        </span>
    );
}

// a decision or a note in one line: dot, title, gist, where it came from, what to do; opened, the whole of it
function PartRow({
    agent,
    s,
    f,
    part,
    lock,
    unseen,
    open,
    setOpen,
}: {
    agent: AgentVM;
    s: BrainstormState;
    f: BrainstormFile;
    part: BrainstormPart;
    lock: EditLock;
    unseen: boolean;
    open: boolean;
    setOpen: (open: boolean) => void;
}) {
    const note = isNote(part);
    const view = partView(f, part);
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState("");
    const act = useAction();
    const locked = lock != null || act.busy;
    const title = lockTitle(lock);
    const send = (action: BrainstormAction) => act.run(() => sendBrainstorm(agent, action));
    const startEdit = () => {
        setDraft(part.body);
        setEditing(true);
        setOpen(true);
    };
    const btn = (label: string, onClick: () => void, quiet = false) => (
        <button
            type="button"
            disabled={locked}
            title={title}
            onClick={onClick}
            className={cn(PART_BTN, quiet && "text-secondary")}
        >
            {label}
        </button>
    );
    const quietEdit = editing ? null : (
        <button
            type="button"
            disabled={locked}
            title={title}
            onClick={startEdit}
            className="cursor-pointer border-0 bg-transparent p-0 text-[12px] text-muted hover:text-secondary disabled:cursor-default disabled:opacity-50"
        >
            Edit
        </button>
    );
    const askedHere = f.question?.part === part.id;
    const picked = shownPicks(s)[part.id];
    const pickBtn = (label: string, pick: PartPick, quiet = false) => (
        <PickButton
            label={label}
            pressed={picked === pick}
            dimmed={picked != null}
            className={cn(PART_BTN, quiet && "text-secondary")}
            disabled={locked}
            title={title}
            onClick={() => void act.run(() => pickPart(agent, part.id, pick))}
        />
    );
    let right: ReactNode = null;
    if (note) {
        right = quietEdit;
    } else if (view === "guess") {
        right = editing ? null : (
            <>
                {pickBtn("That’s right", "confirm")}
                {btn("Edit", startEdit, true)}
            </>
        );
    } else if (view === "changed") {
        right = (
            <>
                {pickBtn("Keep the change", "keep")}
                {pickBtn("Put mine back", "restore", true)}
            </>
        );
    } else if (view === "yours") {
        right = (
            <>
                <span className="text-[11.5px] text-success">Yours</span>
                {quietEdit}
            </>
        );
    } else if (view === "asked") {
        right = (
            <span className="text-[11.5px] text-warning">
                Asked now{askedHere ? ` · question ${f.question!.n}` : ""}
            </span>
        );
    } else if (view === "writing") {
        right = <span className="text-[11.5px] text-success">Being written</span>;
    } else {
        const dropped = droppedQuestion(f, part);
        right = (
            <span className="text-[11.5px] text-muted">
                Open{dropped != null ? ` · question ${dropped} dropped` : ""}
            </span>
        );
    }
    const dim = view === "open" && !note;
    const said = partAnswer(f, part);

    return (
        <div
            data-brainstorm-part={part.id}
            data-state={note ? "note" : view}
            data-unseen={unseen ? "" : undefined}
            className="flex scroll-mt-[20px] flex-col border-t border-edge-faint"
        >
            {/* the section is an @container. Wide, the row is 447px of fixed columns (padding, dot, the 200px title,
                the 150px actions, chevron, gaps) plus the gist; below 690px that leaves the gist under ~240px, so the
                row stacks: the title over the gist, the actions on their own line under it */}
            <div
                className={cn(
                    "flex items-start gap-[12px] px-[14px] @max-[690px]:flex-wrap @max-[690px]:gap-y-[6px]",
                    note ? "py-[8px]" : "py-[9px]"
                )}
            >
                <span className={cn(note ? NOTE_DOT : PART_DOT[view], "mt-[6px]")} />
                <button
                    type="button"
                    data-brainstorm-row-toggle
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                    className="flex min-w-0 flex-1 cursor-pointer items-baseline gap-[14px] border-0 bg-transparent p-0 text-left @max-[690px]:flex-col @max-[690px]:items-stretch @max-[690px]:gap-[2px]"
                >
                    <span
                        data-brainstorm-part-title
                        className={cn(
                            "w-[200px] flex-none font-semibold @max-[690px]:w-auto",
                            note ? "text-[13px] text-secondary" : "text-[13.5px]",
                            !note && (dim ? "text-ink-mid" : "text-primary")
                        )}
                    >
                        {part.title}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
                        <span
                            data-brainstorm-gist
                            className={cn(
                                "leading-[1.45]",
                                note ? "text-[13px] text-ink-mid" : "text-[13.5px]",
                                !note && (dim ? "text-muted" : "text-secondary")
                            )}
                        >
                            {partGist(f, part)}
                        </span>
                        {/* the answer line names where the part came from, so the from line would only repeat it */}
                        {said != null ? (
                            <SaidLine said={said} open={open} />
                        ) : part.from ? (
                            <span title={part.from} className="truncate font-mono text-[10.5px] text-muted">
                                {part.from}
                            </span>
                        ) : null}
                    </span>
                </button>
                <span
                    data-brainstorm-part-actions
                    className="flex h-[20px] min-w-[150px] flex-none items-center justify-end gap-[8px] @max-[690px]:order-last @max-[690px]:basis-full @max-[690px]:justify-start @max-[690px]:pl-[19px] @max-[690px]:empty:hidden"
                >
                    {unseen ? <span className="text-[11px] font-semibold text-accent-soft">New</span> : null}
                    {right}
                </span>
                <Chevron open={open} onClick={() => setOpen(!open)} />
            </div>
            <PaneReveal open={open}>
                <div
                    data-brainstorm-row-body
                    className="mb-[12px] ml-[233px] mr-[14px] flex flex-col gap-[8px] @max-[690px]:ml-[14px]"
                >
                    {editing ? (
                        <>
                            <textarea
                                data-brainstorm-edit
                                aria-label={`Edit ${part.title}`}
                                autoFocus
                                rows={3}
                                value={draft}
                                onChange={(e) => setDraft(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setEditing(false);
                                        return;
                                    }
                                    onEnter(e, () => {
                                        if (draft.trim() === "" || locked) {
                                            return;
                                        }
                                        void send({ kind: "edit", part: part.id, text: draft }).then((ok) => {
                                            if (ok) {
                                                setEditing(false);
                                            }
                                        });
                                    });
                                }}
                                className={FIELD}
                            />
                            <span className="text-[11.5px] text-muted">Enter sends · Esc cancels</span>
                        </>
                    ) : view === "writing" ? (
                        <>
                            <div aria-hidden="true" className="h-[10px] w-[92%] rounded-[4px] bg-surface-hover" />
                            <div aria-hidden="true" className="h-[10px] w-[78%] rounded-[4px] bg-surface-hover" />
                            <div aria-hidden="true" className="h-[10px] w-[54%] rounded-[4px] bg-surface-hover" />
                        </>
                    ) : (
                        <>
                            {view === "changed" && !note ? (
                                <span className="text-[11.5px] text-accent-soft">Changed since you confirmed it</span>
                            ) : null}
                            {bodyBeyondGist(f, part) ? (
                                <div
                                    className={cn(
                                        "whitespace-pre-line rounded-[8px] bg-surface px-[14px] py-[10px] leading-[1.6]",
                                        note ? "text-[13px] text-ink-mid" : "text-[13.5px] text-secondary"
                                    )}
                                >
                                    {part.body}
                                </div>
                            ) : null}
                            {view === "changed" && !note ? <ChangeDiff part={part} /> : null}
                        </>
                    )}
                    {view === "writing" ? null : <PartMockups agentId={agent.id} s={s} f={f} part={part} />}
                </div>
            </PaneReveal>
            {act.error != null ? <span className={cn(ERROR_LINE, "px-[14px] pb-[8px]")}>{act.error}</span> : null}
        </div>
    );
}

function EmptyMark() {
    return (
        <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            className="mt-[3px] flex-none text-ink-faint"
        >
            <circle cx="8" cy="8" r="4.5" stroke="currentColor" strokeWidth="1.5" />
        </svg>
    );
}

function IntoLinks({
    into,
    goTo,
    className,
}: {
    into: HistoryRow["into"];
    goTo: (id: string) => void;
    className?: string;
}) {
    if (into.length === 0) {
        return null;
    }
    return (
        <div className={cn("text-[11.5px] text-muted", className)}>
            Went into{" "}
            {into.map((p, j) => (
                <span key={p.id}>
                    {j > 0 ? ", " : ""}
                    <button type="button" onClick={() => goTo(p.id)} className={LINK}>
                        {p.title}
                    </button>
                </span>
            ))}
        </div>
    );
}

// the wide pane's history, beside the main column
function DecidedRail({ f, rows, goTo }: { f: BrainstormFile; rows: HistoryRow[]; goTo: (id: string) => void }) {
    const railRef = useRef<HTMLElement>(null);
    const shown = useRef(0);
    // a new entry lands at the top, so follow it
    useEffect(() => {
        const el = railRef.current;
        if (el != null && shown.current > 0 && rows.length > shown.current) {
            el.scrollTo({ top: 0, behavior: "smooth" });
        }
        shown.current = rows.length;
    }, [rows.length]);
    return (
        <aside
            ref={railRef}
            data-brainstorm-rail
            aria-label="Decided so far"
            className={cn(
                "flex w-[32%] min-w-[280px] max-w-[500px] flex-none flex-col overflow-y-auto border-l border-border bg-surface px-[24px] py-[22px]",
                BS_RAIL_STACK
            )}
        >
            <DecidedHistory f={f} rows={rows} goTo={goTo} />
        </aside>
    );
}

// every question answered with all it offered, newest at the top, then the recon it all stood on: the wide rail's list,
// and the narrow pane's history over the question or under the working line, where fold shortens long questions
function DecidedHistory({
    f,
    rows,
    goTo,
    fold = false,
}: {
    f: BrainstormFile;
    rows: HistoryRow[];
    goTo: (id: string) => void;
    fold?: boolean;
}) {
    const decided = decidedCount(f);
    const working = f.working != null;
    return (
        <>
            <div className="flex items-baseline gap-[8px] pb-[8px]">
                <h2 className="m-0 text-[13px] font-semibold text-secondary">Decided so far · {decided}</h2>
                <span className="text-[12px] text-muted">newest first</span>
            </div>
            {rows.length === 0 ? (
                <p className="m-0 border-t border-border pt-[12px] text-[12.5px] leading-[1.5] text-muted">
                    Each answer lands here, with the options it was picked from.
                </p>
            ) : null}
            <div data-brainstorm-history className="relative flex flex-col">
                <AnimatePresence mode="popLayout" initial={false}>
                    {rows.map((h, i) => (
                        <motion.div
                            key={h.key}
                            layout="position"
                            variants={cardVariants}
                            initial="initial"
                            animate="animate"
                            exit="exit"
                        >
                            {h.kind === "recon" ? (
                                <div
                                    data-unseen={h.unseen ? "" : undefined}
                                    className="flex flex-col gap-[5px] border-t border-border py-[12px]"
                                >
                                    <span className="font-mono text-[10.5px] text-muted">
                                        {h.label}
                                        {h.unseen ? <span className="text-accent-soft"> · new</span> : null}
                                    </span>
                                    <span className="text-[12.5px] leading-[1.5] text-ink-mid">{h.answer}</span>
                                    <IntoLinks into={h.into} goTo={goTo} />
                                </div>
                            ) : (
                                <RailQuestion
                                    h={h}
                                    justNow={i === 0 && working}
                                    goTo={goTo}
                                    fold={fold}
                                    kickoff={f.kickoff != null}
                                />
                            )}
                        </motion.div>
                    ))}
                </AnimatePresence>
            </div>
        </>
    );
}

// the narrow pane's header toggle between the question and the history; inert (no onClick) while the agent writes
function DecidedToggle({ n, pressed, onClick }: { n: number; pressed: boolean; onClick?: () => void }) {
    return (
        <button
            type="button"
            data-brainstorm-decided
            aria-pressed={pressed}
            onClick={onClick}
            className={cn(
                CHIP,
                "flex flex-none items-center gap-[6px] whitespace-nowrap px-[10px] py-[3px]",
                pressed && "border-accent/45 bg-accent/12 text-accent-soft hover:bg-accent/12",
                onClick == null && "cursor-default"
            )}
        >
            <History size={13} aria-hidden="true" />
            Decided · {n}
        </button>
    );
}

// the narrow pane's history in the question's place, under the way back to it, in one scroll
function HistoryMain({ n, onBack, children }: { n: number; onBack: () => void; children: ReactNode }) {
    return (
        <div data-brainstorm-history-main className="flex min-h-0 flex-1 flex-col">
            <div className="flex flex-none items-center border-b border-border px-[22px] py-[8px]">
                <button
                    type="button"
                    data-brainstorm-history-back
                    onClick={onBack}
                    className={cn(CHIP, "flex items-center gap-[8px] border-warning/45 bg-warning/12")}
                >
                    <span className={cn(SMALL_DOT, "bg-warning")} />
                    Back to question {n}
                </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-[28px] py-[16px]">{children}</div>
        </div>
    );
}

// the picked answer keeps what it is; the toggle opens why it was asked and what the others were, when there is any.
// fold (the narrow history) hides a long question's other options behind one link; the reasoning opens them too,
// since it is about them
function RailQuestion({
    h,
    justNow,
    goTo,
    fold,
    kickoff,
}: {
    h: HistoryRow;
    justNow: boolean;
    goTo: (id: string) => void;
    fold: boolean;
    kickoff: boolean;
}) {
    const [open, setOpen] = useState(false);
    const [unfolded, setUnfolded] = useState(false);
    const { options, folded } = fold ? foldedHistory(h, unfolded || open) : { options: h.options, folded: 0 };
    return (
        <div
            data-brainstorm-rail-entry
            data-dropped={h.dropped ? "" : undefined}
            className="flex flex-col gap-[8px] border-t border-border py-[12px]"
        >
            <div className="flex items-baseline gap-[8px]">
                <span className="flex-none font-mono text-[10.5px] text-muted">
                    {h.label}
                    {h.dropped ? " · dropped" : justNow ? " · just now" : ""}
                </span>
                <span className={cn("text-[12.5px] leading-[1.45]", h.dropped ? "text-muted" : "text-ink-mid")}>
                    {h.q}
                </span>
            </div>
            {h.dropped ? (
                <div className="pl-[23px] text-[12px] leading-[1.5] text-muted">
                    Dropped after your pushback, unanswered: nothing was decided from it.
                </div>
            ) : null}
            {open && h.why != null ? (
                <div data-brainstorm-rail-why className="pl-[23px] text-[12px] leading-[1.5] text-muted">
                    Why: {h.why}
                </div>
            ) : null}
            <ul aria-label={`${h.label} answers`} className="m-0 flex list-none flex-col gap-[6px] p-0 pl-[2px]">
                {options.map((o, j) => (
                    <li key={j} data-picked={o.picked ? "" : undefined} className="flex items-start gap-[8px]">
                        {o.picked ? <CheckMark /> : <EmptyMark />}
                        <span className="flex min-w-0 flex-col gap-[2px]">
                            <span className="flex flex-wrap items-baseline gap-x-[8px]">
                                <span
                                    className={
                                        o.picked
                                            ? "text-[14px] font-semibold leading-[1.45] text-primary"
                                            : "text-[13px] leading-[1.45] text-muted"
                                    }
                                >
                                    {o.label}
                                </span>
                                {o.agentPick ? (
                                    <span className="text-[11px] font-semibold text-accent-soft">
                                        {pickLabel(h.judged, kickoff)}
                                    </span>
                                ) : null}
                            </span>
                            {o.detail && (o.picked || open) ? (
                                <span
                                    className={
                                        o.picked
                                            ? "text-[12.5px] leading-[1.5] text-ink-mid"
                                            : "text-[12px] leading-[1.5] text-muted"
                                    }
                                >
                                    {o.detail}
                                </span>
                            ) : null}
                        </span>
                    </li>
                ))}
                {h.answer != null ? (
                    <li data-picked="" className="flex items-start gap-[8px]">
                        <CheckMark />
                        <span className="flex flex-col gap-[1px]">
                            {h.ownWords ? <span className="text-[11px] text-success">In your words</span> : null}
                            <span className="text-[14px] font-semibold leading-[1.45] text-primary">{h.answer}</span>
                        </span>
                    </li>
                ) : null}
                {folded > 0 ? (
                    <li className="pl-[21px]">
                        <button
                            type="button"
                            data-brainstorm-unfold
                            onClick={() => setUnfolded(true)}
                            className="cursor-pointer border-0 bg-transparent p-0 text-[12px] text-accent-soft hover:underline"
                        >
                            {folded} other {folded === 1 ? "option" : "options"}
                        </button>
                    </li>
                ) : null}
            </ul>
            {h.reasons || h.into.length > 0 ? (
                <div className="flex items-baseline gap-[14px] pl-[23px]">
                    {h.reasons ? (
                        <button
                            type="button"
                            data-brainstorm-reasoning
                            aria-expanded={open}
                            onClick={() => setOpen(!open)}
                            className="flex-none cursor-pointer border-0 bg-transparent p-0 text-[11.5px] font-semibold text-accent-soft hover:underline"
                        >
                            {open ? "Hide the reasoning" : "Show the reasoning"}
                        </button>
                    ) : null}
                    <IntoLinks into={h.into} goTo={goTo} />
                </div>
            ) : null}
        </div>
    );
}

function Unreadable({ s }: { s: BrainstormState }) {
    return (
        <EdgeState>
            <span className="flex items-center gap-[8px] text-[14px] font-semibold text-primary">
                <span className={cn(DOT, "bg-error")} />
                Arc could not read this brainstorm
            </span>
            <span className={EXPLAINER}>{s.error}</span>
            <span className="max-w-full break-all font-mono text-[11px] text-muted">{s.path}</span>
        </EdgeState>
    );
}

function Removed({ agent, topic, path, inTab }: { agent: AgentVM; topic: string; path: string; inTab: boolean }) {
    return (
        <EdgeState>
            <span className="text-[14px] font-semibold text-primary">{topic}'s brainstorm file is gone</span>
            <span data-brainstorm-gone className={cn(EXPLAINER, "break-words")}>
                {brainstormGoneText(path)}{" "}
                {inTab
                    ? "The Brainstorm tab disappears once you close it."
                    : "The switch disappears once you close it."}
            </span>
            <button
                type="button"
                onClick={() => void dismissBrainstorm(agent.id)}
                className={cn("mt-[4px]", CANVAS_BTN)}
            >
                Close the brainstorm
            </button>
        </EdgeState>
    );
}
