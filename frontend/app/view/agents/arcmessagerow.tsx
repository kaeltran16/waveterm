// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// One message Arc typed into an agent's transcript, drawn as an event: a wake (one row per line it holds, with the
// Waited fold and a passed plan review before it), a brief (folded, opening to its text), a conductor's kickoff (a pill
// opening to its text), a brainstorm line (the judge's result, the builder check, a pane action, a kickoff's hand off),
// another agent's message (who sent it, then its body), a worker's finished notice, the lines owed a conductor, Arc's
// /compact (a pill opening to its instructions) or a job's end line (a pill opening to its output's tail).
// arcmessagemodel.ts reads the text; this words and draws it.

import * as WOS from "@/app/store/wos";
import { openTarget } from "@/app/view/jarvis/openref";
import { cn, fireAndForget } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import {
    ArrowUpRight,
    Bell,
    Check,
    CheckCheck,
    ChevronDown,
    ChevronRight,
    FileText,
    Flag,
    GitBranch,
    Lightbulb,
    MessageSquare,
    Scale,
    SquarePen,
    X,
} from "lucide-react";
import { Fragment, useEffect, useState, type HTMLAttributes, type ReactNode } from "react";
import { shortId } from "./agentscards";
import type { ArcMessage } from "./arcmessage";
import {
    brainstormFileFor,
    brainstormLineView,
    briefView,
    builderCountsOf,
    failingLogLine,
    finalDefectCount,
    finalRoundOf,
    fmtGap,
    initiativeLines,
    judgeResultOf,
    planPassedInGap,
    settledTasks,
    waitedSummary,
    wakeEvents,
    wakeParts,
    type BriefRun,
    type PaneAction,
    type WakeEvents,
    type WakePart,
} from "./arcmessagemodel";
import { parseBrainstorm, parseBrainstormPath, type BrainstormFile } from "./brainstormmodel";
import { tauriBrainstormIO } from "./brainstormpoller";
import { ClampedText } from "./clampedtext";
import { MarkdownMessage } from "./markdownmessage";
import { KickoffHandedOffRow } from "./renderedkickoff";
import { fmtDuration } from "./runcompletion";
import { ensureRunEvents, runEventsAtom } from "./runeventstore";
import { roleRunId, stageLabel, type RunRole } from "./runlineage";
import { openRunBeside } from "./runrailsections";
import { eventText } from "./runtimeline";
import { datedChars, eventTime } from "./sessionstime";
import type { TranscriptContext } from "./transcriptcontext";
import { FinalVerdictCard } from "./wshcards-dag";
import { useWshData, type WshDataState } from "./wshdata";

export interface ArcMessageRowProps {
    message: ArcMessage;
    ts?: number;
    idleMs?: number; // the gap before it, for the Waited fold
    // the feed's last wake: only it draws its sections open
    latest?: boolean;
    ctx: TranscriptContext;
    compact: boolean;
}

type Tone = "fail" | "warn" | "pass" | "plain";

const TONE_TEXT: Record<Tone, string> = {
    fail: "text-error",
    warn: "text-warning",
    pass: "text-success",
    plain: "text-foreground",
};

const NO_EVENTS = atom<RunEvent[]>([]);
const NO_AGENTS = atom<{ id: string; name: string }[]>([]);

// the run this agent belongs to, its events loaded once and kept live (seeded by the fixture seam)
function useRunEventsOf(ctx: TranscriptContext): RunEvent[] {
    const runId = ctx.role ? roleRunId(ctx.role) : undefined;
    const events = useAtomValue(runId ? runEventsAtom(runId) : NO_EVENTS);
    useEffect(() => {
        if (runId && ctx.channelId) ensureRunEvents(runId, ctx.channelId);
    }, [runId, ctx.channelId]);
    return events;
}

async function fetchBriefRun(runId: string): Promise<BriefRun> {
    const run = await WOS.reloadWaveObject<Run>(WOS.makeORef("run", runId));
    if (run == null) throw new Error(`run ${runId} not found`);
    // dagoref holds the dag's bare id, not an oref
    const dag = run.dagoref ? await WOS.reloadWaveObject<TaskGroup>(WOS.makeORef("dag", run.dagoref)) : null;
    return {
        goal: run.goal,
        planSkill: run.planskill,
        autonomous: dag?.autonomous ?? run.autonomous,
        mergerequired: dag?.mergerequired,
        tasks: (dag?.tasks ?? []).map((t) => ({ id: t.id, label: t.label, state: t.state, merged: t.merged })),
    };
}

// the role a brief reads as: a quick run's agent has none in the lineage, and its brief reads as a lead's, its run's goal
function briefRoleOf(ctx: TranscriptContext): RunRole | undefined {
    return ctx.role ?? (ctx.quickRunId ? { kind: "lead", runId: ctx.quickRunId } : undefined);
}

// the run a brief and a run-finished wake read their goal and tasks from; keyed so the seam can seed it
function useBriefRun(ctx: TranscriptContext): WshDataState<BriefRun> {
    const role = briefRoleOf(ctx);
    const runId = role ? roleRunId(role) : undefined;
    return useWshData(runId ? `arc-run:${runId}` : null, () => fetchBriefRun(runId!));
}

async function fetchBrainstorm(path: string): Promise<BrainstormFile> {
    const parsed = parseBrainstorm(await tauriBrainstormIO.read(path));
    if ("error" in parsed) throw new Error(parsed.error);
    return parsed.file;
}

function useBrainstormFile(path: string | undefined): WshDataState<BrainstormFile> {
    return useWshData(path ? `brainstorm:${path}` : null, () => fetchBrainstorm(path!));
}

// a load that failed still leaves the row drawn from its text, with why in muted text (decision 5)
function LoadError({ state, compact }: { state: WshDataState<unknown>; compact: boolean }) {
    return state.status === "error" ? (
        <div data-load-error className={cn("text-muted", compact ? "text-[11.5px]" : "text-[12px]")}>
            {state.error}
        </div>
    ) : null;
}

function Chevron({ open, compact }: { open: boolean; compact: boolean }) {
    const Icon = open ? ChevronDown : ChevronRight;
    return <Icon size={compact ? 12 : 13} strokeWidth={2} className="shrink-0 text-muted" aria-hidden />;
}

function LinkButton({ label, onClick, compact }: { label: string; onClick: () => void; compact: boolean }) {
    return (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation();
                onClick();
            }}
            className={cn(
                "inline-flex shrink-0 cursor-pointer items-center gap-1 text-ink-mid hover:text-foreground",
                compact ? "text-[11.5px]" : "text-[12px]"
            )}
        >
            {label}
            <ArrowUpRight size={11} strokeWidth={2.2} aria-hidden />
        </button>
    );
}

interface HeadProps {
    icon?: ReactNode;
    label?: string;
    headline?: string;
    tone?: Tone;
    meta?: string;
    link?: ReactNode;
    // set when the row opens to a body
    open?: boolean;
    onToggle?: () => void;
    compact: boolean;
}

// an event's head: who acted, what happened in its tone, the facts after it, a link and the chevron
function EventHead({ icon, label, headline, tone = "plain", meta, link, open, onToggle, compact }: HeadProps) {
    const toggles = onToggle != null;
    const ToneIcon = tone === "fail" ? X : tone === "pass" ? Check : null;
    const content = (
        <>
            {!compact && icon}
            {label ? <span className="shrink-0 text-ink-mid">{label}</span> : null}
            {headline ? (
                <span className={cn("inline-flex min-w-0 items-center gap-[5px] font-semibold", TONE_TEXT[tone])}>
                    {ToneIcon && !compact ? <ToneIcon size={11} strokeWidth={3} aria-hidden /> : null}
                    <span data-event-headline className="truncate">
                        {headline}
                    </span>
                </span>
            ) : null}
            {compact ? <span className="flex-1" /> : null}
            {/* the facts give way first, so a narrow row never cuts the status */}
            {meta ? (
                <span
                    data-event-meta
                    className={cn(
                        "min-w-0 shrink-[999] truncate text-muted",
                        compact ? "text-[11.5px]" : "text-[12.5px]"
                    )}
                >
                    {meta}
                </span>
            ) : null}
            {compact ? null : <span className="flex-1" />}
            {link}
            {toggles ? <Chevron open={open === true} compact={compact} /> : null}
        </>
    );
    const cls = cn(
        "flex w-full items-center text-left font-sans",
        compact ? "gap-[7px] text-[12.5px]" : "gap-2.5 text-[13.5px]"
    );
    return toggles ? (
        <button type="button" aria-expanded={open} onClick={onToggle} className={cn(cls, "cursor-pointer")}>
            {content}
        </button>
    ) : (
        <div className={cls}>{content}</div>
    );
}

// the opened body under an event's head, indented past its icon; compact draws no icon, so it sits flush
function EventBody({ children, mono, compact }: { children: ReactNode; mono?: boolean; compact: boolean }) {
    return (
        <div
            data-event-body
            className={cn(
                "overflow-hidden border border-edge-faint",
                mono ? "bg-surface-code font-mono text-ink-mid" : "bg-surface font-sans text-secondary",
                compact
                    ? "mt-1.5 rounded-[6px] px-2.5 py-[7px] text-[12px] leading-[1.5]"
                    : cn(
                          "mt-2 ml-6 rounded-[8px] px-3.5 py-[11px] leading-[1.55]",
                          mono ? "text-[12px]" : "text-[13px]"
                      )
            )}
        >
            {children}
        </div>
    );
}

// a wake's body lines; prose ones are markdown, as the engine quotes reports and reviews, a failure's stay literal
function Rows({ items, mono, compact, clamp }: { items: string[]; mono: boolean; compact: boolean; clamp?: boolean }) {
    return (
        <>
            {items.map((t, i) => (
                <div key={i} data-wake-item={clamp || undefined} className={cn(i > 0 && (compact ? "mt-1" : "mt-1.5"))}>
                    <ClampedText lines="wakeItem" clamp={clamp === true} className="[overflow-wrap:break-word]">
                        {mono ? t : <MarkdownMessage text={t} />}
                    </ClampedText>
                </div>
            ))}
        </>
    );
}

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const join = (...parts: (string | false | undefined | null)[]) => parts.filter(Boolean).join(" · ");

interface PartWords {
    tone: Tone;
    headline: string;
    meta?: string;
    body?: "findings" | "items" | "mono" | "files";
}

// a wake line in words: the headline and its facts (decision 9's card wording for the rest)
function partWords(p: WakePart, ev: WakeEvents, run: BriefRun | undefined): PartWords {
    const t = p.taskId ?? "";
    const roundMeta = p.round != null ? `round ${p.round}${p.last ? ", the last" : ""}` : undefined;
    switch (p.kind) {
        case "plan-review-failed":
            return {
                tone: "fail",
                headline: "Plan review failed",
                meta: join(roundMeta, plural(p.findings?.length ?? 0, "finding")),
                body: "findings",
            };
        case "plan-reviewer-lost":
            return { tone: "warn", headline: "Plan reviewer did not finish", meta: join(roundMeta, p.reason) };
        case "light-review-failed":
            return {
                tone: "fail",
                headline: "Light plan review failed",
                meta: plural(p.findings?.length ?? 0, "finding"),
                body: "findings",
            };
        case "light-reviewer-lost":
            return {
                tone: "warn",
                headline: "Light plan reviewer did not finish",
                meta: join(p.count != null && plural(p.count, "time"), p.reason),
            };
        case "merge-refused":
            return {
                tone: "fail",
                headline: "Git refused the merge",
                meta: `landing the lane ending at ${t}`,
                body: "mono",
            };
        case "land-failed":
            return {
                tone: "fail",
                headline: `Landing ${t} failed`,
                meta: `\`${p.command}\` failed after the call timed out`,
                body: "mono",
            };
        case "final-rerun":
            return { tone: "plain", headline: "The human reran the Final", meta: join(roundMeta, "outside the code") };
        case "base-check-failed":
            return { tone: "warn", headline: "Check already fails on the base", meta: p.command, body: "mono" };
        case "never-started":
            return {
                tone: "warn",
                headline: `${t} never started`,
                meta: `no worker process ${p.minutes}m after spawn`,
            };
        case "merge-conflict":
            return { tone: "fail", headline: "Merge conflict", meta: `landing the lane ending at ${t}`, body: "files" };
        case "may-be-stuck":
            return { tone: "warn", headline: `${t} may be stuck`, meta: p.reason };
        case "task-failed":
            return {
                tone: "fail",
                headline: `${t} failed`,
                meta: join(p.failKind, p.retrySpent && "retry spent"),
                body: "mono",
            };
        case "task-hung":
            return { tone: "warn", headline: `${t} hung`, meta: `silent ${p.minutes}m, process alive` };
        case "worker-idle":
            return {
                tone: "warn",
                headline: `${t}'s worker is idle`,
                meta: p.reason ?? "ended its turn without completing",
            };
        case "worker-exited":
            return { tone: "warn", headline: `${t}'s worker exited`, meta: "without reporting complete" };
        case "final-failed": {
            const r = finalRoundOf(p);
            const defects = finalDefectCount(p);
            const rounds = r
                ? `round ${r.round}${r.of != null ? ` of ${r.of}` : ""}${p.last ? ", the last" : ""}`
                : undefined;
            return {
                tone: "fail",
                headline: "Final failed",
                meta: join(
                    rounds,
                    p.sha ? `on the merged result ${p.sha}` : "on the merged result",
                    defects != null && plural(defects, "defect")
                ),
                body: "items",
            };
        }
        case "final-killed":
            return {
                tone: "warn",
                headline: "A Final step was killed",
                meta: join(roundMeta, "before it judged anything"),
                body: "items",
            };
        case "run-finished": {
            const n = settledTasks(run);
            const meta =
                n == null
                    ? undefined
                    : n.settled === n.total
                      ? `all ${plural(n.total, "task")} ${n.word}`
                      : `${n.settled} of ${plural(n.total, "task")} ${n.word}`;
            return { tone: "plain", headline: "Run finished", meta, body: "items" };
        }
        case "questions":
            if (ev.ask && p.count === 1) {
                const left =
                    ev.ask.deadlineMs > 0 ? `deadline in ${fmtDuration(ev.ask.deadlineMs)}` : "deadline passed";
                return { tone: "warn", headline: `${ev.ask.taskId} asks a question`, meta: left, body: "items" };
            }
            return { tone: "warn", headline: plural(p.count ?? 0, "question") + " waiting" };
        case "verify-failed":
            return { tone: "fail", headline: `Verify failed after merging ${t}`, meta: p.reason, body: "mono" };
        case "review-failed":
            return { tone: "fail", headline: `Review failed for ${t}`, meta: p.reason };
        case "review-note":
            return { tone: "pass", headline: `${t} passed review with a note`, body: "items" };
        case "engine-stuck":
            return { tone: "fail", headline: "The engine is stuck", meta: p.reason };
        case "autonomous-on":
            return { tone: "plain", headline: "Approvals are autonomous", meta: "the human is away" };
        case "autonomous-off":
            return { tone: "plain", headline: "Approvals are back to Ask me" };
        case "caveats":
            return { tone: "warn", headline: "Unverified", body: "items" };
        case "quiet":
            return { tone: "plain", headline: "Since the last wake", body: "items" };
        case "unknown":
            return { tone: "plain", headline: "" };
    }
}

function FindingsBody({ part, compact }: { part: WakePart; compact: boolean }) {
    const findings = part.findings ?? [];
    // compact shows the first finding and how many more
    const shown = compact ? findings.slice(0, 1) : findings;
    return (
        <EventBody compact={compact}>
            {shown.map((f, i) => (
                <div key={i} data-finding className={cn(i > 0 && "mt-2")}>
                    {!compact && f.lens && f.lens !== shown[i - 1]?.lens ? (
                        <div className="mb-1 text-[12px] font-semibold text-ink-mid">{f.lens}</div>
                    ) : null}
                    <div className="flex gap-1.5 [overflow-wrap:break-word]">
                        {compact ? null : <span className="shrink-0">{i + 1})</span>}
                        <MarkdownMessage text={f.text} className="min-w-0" />
                    </div>
                    {compact && findings.length > 1 ? (
                        <div className="mt-1 text-muted">+{findings.length - 1} more</div>
                    ) : null}
                </div>
            ))}
        </EventBody>
    );
}

function PartBody({
    part,
    words,
    ev,
    clampItems,
    compact,
}: {
    part: WakePart;
    words: PartWords;
    ev: WakeEvents;
    clampItems: boolean;
    compact: boolean;
}) {
    if (words.body === "findings") return part.findings?.length ? <FindingsBody part={part} compact={compact} /> : null;
    if (words.body === "files") {
        return part.files?.length ? (
            <EventBody compact={compact}>
                {part.files.map((f) => (
                    <div key={f} className="font-mono text-[12px] text-foreground [overflow-wrap:anywhere]">
                        {f}
                    </div>
                ))}
            </EventBody>
        ) : null;
    }
    const items = part.kind === "questions" && ev.ask?.question ? [ev.ask.question] : (part.items ?? []);
    if (items.length === 0) return null;
    // the failing command's log as one block, its indentation kept and its failing lines in the error tone
    if (part.kind === "final-failed") {
        return (
            <EventBody mono compact={compact}>
                <div data-final-log className="whitespace-pre-wrap [overflow-wrap:break-word]">
                    {items.map((t, i) => {
                        const failing = failingLogLine(t);
                        return (
                            <div
                                key={i}
                                data-defect
                                data-failing={failing || undefined}
                                className={cn(failing && "text-error")}
                            >
                                {t}
                            </div>
                        );
                    })}
                </div>
            </EventBody>
        );
    }
    const mono = words.body === "mono";
    return (
        <EventBody mono={mono} compact={compact}>
            <Rows items={items} mono={mono} compact={compact} clamp={clampItems && part.kind === "quiet"} />
        </EventBody>
    );
}

// one wake line: its head, and its body open in the latest wake (the boards draw findings, defects and failures open);
// an earlier wake's is closed, as it is history
function WakePartRow({
    part,
    label,
    events,
    ts,
    run,
    latest,
    ctx,
    compact,
}: {
    part: WakePart;
    label?: string;
    events: RunEvent[];
    ts?: number;
    run: BriefRun | undefined;
    latest: boolean;
    ctx: TranscriptContext;
    compact: boolean;
}) {
    const [open, setOpen] = useState(latest);
    const ev = wakeEvents(part, events, ts);
    const words = partWords(part, ev, run);
    const runId = ctx.role ? roleRunId(ctx.role) : undefined;
    const shots =
        part.kind === "final-failed" && ctx.model && runId ? (
            <LinkButton
                label="Shots"
                compact={compact}
                onClick={() => fireAndForget(() => openTarget(ctx.model!, { kind: "run", runId }))}
            />
        ) : null;
    if (part.kind === "unknown") {
        return (
            <div data-wake-part="unknown">
                <EventHead
                    icon={<Bell size={14} strokeWidth={2} className="shrink-0 text-ink-mid" aria-hidden />}
                    label={label}
                    compact={compact}
                />
                <EventBody compact={compact}>
                    <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                        {part.text.replace(/^wake:\s*/, "")}
                    </div>
                </EventBody>
            </div>
        );
    }
    const body = <PartBody part={part} words={words} ev={ev} clampItems={latest} compact={compact} />;
    const hasBody = words.body != null && hasPartBody(part, ev);
    return (
        <div data-wake-part={part.kind}>
            <EventHead
                icon={<Bell size={14} strokeWidth={2} className="shrink-0 text-ink-mid" aria-hidden />}
                label={label}
                headline={words.headline}
                tone={words.tone}
                meta={words.meta}
                link={shots}
                open={hasBody ? open : undefined}
                onToggle={hasBody ? () => setOpen(!open) : undefined}
                compact={compact}
            />
            {hasBody && open ? body : null}
            {part.kind === "run-finished" && ev.finalPassed ? (
                <div className={compact ? "mt-2" : "mt-2.5"}>
                    <FinalVerdictCard passed round={ev.finalPassed.round} runId={runId} ctx={ctx} compact={compact} />
                </div>
            ) : null}
        </div>
    );
}

function hasPartBody(part: WakePart, ev: WakeEvents): boolean {
    if (part.findings != null) return part.findings.length > 0;
    if (part.kind === "merge-conflict") return (part.files?.length ?? 0) > 0;
    if (part.kind === "questions") return ev.ask?.question != null;
    return (part.items?.length ?? 0) > 0;
}

const WOKE = "Arc woke the lead";

// the lead's silence before the wake, folded; opened, the run's events in it
function WaitedFold({
    summary,
    compact,
}: {
    summary: NonNullable<ReturnType<typeof waitedSummary>>;
    compact: boolean;
}) {
    const [open, setOpen] = useState(false);
    const phrase = [
        summary.merged > 0 && `${plural(summary.merged, "task")} merged`,
        summary.failed > 0 && `${summary.failed} failed`,
        summary.finalRuns > 0 && "Final ran",
        summary.merged + summary.failed + summary.finalRuns === 0 &&
            summary.events.length > 0 &&
            plural(summary.events.length, "event"),
    ]
        .filter(Boolean)
        .join(", ");
    const now = Date.now();
    const times = summary.events.map((e) => eventTime(e.ts, now));
    const dated = datedChars(times);
    return (
        <div data-waited className={compact ? "mb-2" : "mb-3"}>
            <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 font-sans text-muted",
                    compact ? "text-[12.5px]" : "text-[14px]"
                )}
            >
                <span className="text-secondary">Waited {fmtGap(summary.gapMs)}</span>
                {phrase ? <span>· {phrase}</span> : null}
                {summary.events.length > 0 ? <Chevron open={open} compact={compact} /> : null}
            </button>
            {open && summary.events.length > 0 ? (
                <EventBody compact={compact}>
                    {summary.events.map((e, i) => (
                        <div key={e.id} data-waited-event className="flex gap-2.5">
                            <span
                                style={dated != null ? { width: `${dated}ch` } : undefined}
                                className="shrink-0 font-mono text-[11.5px] whitespace-nowrap text-muted"
                            >
                                {times[i]}
                            </span>
                            <span className="min-w-0 [overflow-wrap:anywhere]">{eventText(e)}</span>
                        </div>
                    ))}
                </EventBody>
            ) : null}
        </div>
    );
}

function WakeRow({ message, ts, idleMs, latest, ctx, compact }: ArcMessageRowProps) {
    const events = useRunEventsOf(ctx);
    const parts = wakeParts(message.text);
    const runFinished = parts.some((p) => p.kind === "run-finished");
    const runState = useBriefRun(runFinished ? ctx : {});
    const waited = waitedSummary(ctx.role, ts, idleMs, events);
    const passed = planPassedInGap(ctx.role, ts, idleMs, events);
    const bell = <Bell size={14} strokeWidth={2} className="shrink-0 text-ink-mid" aria-hidden />;
    const several = parts.length > 1;
    return (
        <div data-arc-message="wake" className={compact ? "my-2" : "mt-1 mb-4"}>
            {waited ? <WaitedFold summary={waited} compact={compact} /> : null}
            {passed ? (
                <div data-wake-part="plan-review-passed" className={compact ? "mb-2" : "mb-3"}>
                    <EventHead
                        icon={bell}
                        label={WOKE}
                        headline="Plan review passed"
                        tone="pass"
                        meta={join(
                            passed.round != null && `round ${passed.round}`,
                            passed.tasks > 0 && `${passed.tasks} tasks dispatched`
                        )}
                        compact={compact}
                    />
                </div>
            ) : null}
            {several ? <EventHead icon={bell} label={WOKE} compact={compact} /> : null}
            <div
                className={cn(several && (compact ? "mt-1.5 flex flex-col gap-2" : "mt-2 ml-6 flex flex-col gap-2.5"))}
            >
                {parts.map((p, i) => (
                    <WakePartRow
                        key={i}
                        part={p}
                        label={several ? undefined : WOKE}
                        events={events}
                        ts={ts}
                        run={runState.data}
                        latest={!!latest}
                        ctx={ctx}
                        compact={compact}
                    />
                ))}
            </div>
            {runFinished ? <LoadError state={runState} compact={compact} /> : null}
        </div>
    );
}

const BRIEF_LABEL: Record<Extract<ArcMessage, { kind: "brief" }>["role"], string> = {
    lead: "Run brief from Arc",
    quick: "Run brief from Arc",
    worker: "Task brief from Arc",
    stage: "Brief from Arc",
};

// a run agent's first prompt: folded to who sent it and what it is about; opened, the brief whole
function BriefRow({ message, ctx, compact }: ArcMessageRowProps & { message: Extract<ArcMessage, { kind: "brief" }> }) {
    const [open, setOpen] = useState(false);
    const runState = useBriefRun(ctx);
    const role = briefRoleOf(ctx);
    const view = role ? briefView(role, message.text, runState.data) : null;
    const subject =
        view?.role === "lead"
            ? view.goal
            : view?.role === "worker"
              ? view.label
                  ? `${view.taskId}: ${view.label}`
                  : view.taskId
              : view?.role === "stage"
                ? stageLabel(view.stageRole)
                : "";
    const meta =
        view?.role === "lead"
            ? join(view.planSkill && `plan skill ${view.planSkill}`, view.autonomous && "autonomous")
            : "";
    return (
        <div data-arc-message="brief" data-brief-role={message.role} className={compact ? "mb-3" : "mb-5"}>
            <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                className={cn(
                    "flex w-full cursor-pointer items-center border border-edge-mid bg-surface text-left font-sans",
                    compact
                        ? "gap-[7px] rounded-[8px] px-2.5 py-2 text-[12.5px]"
                        : "gap-2.5 rounded-[10px] px-3.5 py-[11px] text-[13.5px]"
                )}
            >
                {compact ? null : <FileText size={14} strokeWidth={2} className="shrink-0 text-ink-mid" aria-hidden />}
                <span className="shrink-0 text-ink-mid">{BRIEF_LABEL[message.role]}</span>
                <span className="min-w-0 truncate text-foreground">{subject}</span>
                <span className="flex-1" />
                {meta ? (
                    <span className={cn("shrink-0 text-muted", compact ? "text-[11.5px]" : "text-[12px]")}>{meta}</span>
                ) : null}
                <Chevron open={open} compact={compact} />
            </button>
            {open ? (
                <div
                    data-brief-text
                    className={cn(
                        "mt-2 rounded-[8px] border border-edge-faint bg-surface font-sans text-secondary",
                        compact ? "px-2.5 py-2 text-[12px] leading-[1.5]" : "px-3.5 py-3 text-[13px] leading-[1.55]"
                    )}
                >
                    <MarkdownMessage text={message.text} />
                </div>
            ) : null}
            <LoadError state={runState} compact={compact} />
        </div>
    );
}

// a pane action as "You <phrase>", its count or detail after it: it may come from the pane or the Rendered transcript's
// card, so the row names no place (decision 6)
function paneWords(a: PaneAction): { phrase: string; meta?: string } {
    switch (a.kind) {
        case "confirm-all":
            return { phrase: "You confirmed every guess" };
        case "keep-all":
            return { phrase: "You kept every change" };
        case "guess":
            return { phrase: "You asked the agent to guess" };
        case "skip":
            return { phrase: "You skipped the questions" };
        case "check":
            return { phrase: "You asked for the builder check" };
        case "approved":
            return { phrase: "You approved the design" };
        case "keep-talking":
            return { phrase: "You chose to keep talking" };
        case "settle":
            return { phrase: "You settled your picks", meta: plural(a.count ?? 0, "part") };
        case "edit":
            return { phrase: `You edited ${a.part}`, meta: a.text };
        case "builder-answer":
            return { phrase: "You answered the builder", meta: a.text };
        case "builder-decide":
            return { phrase: "You left the builder's questions to the agent" };
        case "run":
            return { phrase: "Started run" };
    }
}

// "Started run <short id> from the spec": the run's own row, not a centered note. It only links to the run: where the
// run stands and Close live in the workspace pane's Brainstorm tab
function RunStartedRow({ runId, ctx, compact }: { runId: string; ctx: TranscriptContext; compact: boolean }) {
    const model = ctx.model;
    return (
        <div
            data-pane-action="run"
            className={cn(
                "flex items-center px-0.5 py-0.5 font-sans text-ink-mid",
                compact ? "gap-2 text-[12.5px]" : "gap-2.5 text-[13.5px]"
            )}
        >
            <GitBranch size={14} strokeWidth={2} className="shrink-0" aria-hidden />
            <span>Started run</span>
            <span className={cn("font-mono text-foreground", compact ? "text-[11.5px]" : "text-[12px]")}>
                {shortId(runId)}
            </span>
            <span>from the spec</span>
            <span className="flex-1" />
            {model && runId ? (
                <span data-run-row-open className="flex">
                    <LinkButton
                        label="Open run"
                        compact={compact}
                        onClick={() => openRunBeside(model, ctx.agentId, runId)}
                    />
                </span>
            ) : null}
        </div>
    );
}

// something the human did, as one centred muted phrase with no rules: a pane action, an interruption. One look for all.
export function HumanActionRow({
    icon,
    phrase,
    meta,
    compact,
    className,
    ...rest
}: { icon: ReactNode; phrase: string; meta?: string; compact: boolean } & HTMLAttributes<HTMLDivElement>) {
    return (
        <div
            {...rest}
            className={cn(
                "flex min-w-0 items-center justify-center gap-2 py-0.5 font-sans text-muted",
                compact ? "text-[12px]" : "text-[12.5px]",
                className
            )}
        >
            {icon}
            <span className="shrink-0">{phrase}</span>
            {meta ? <span className="min-w-0 truncate text-ink-mid">· {meta}</span> : null}
        </div>
    );
}

// a kickoff's approved line is its hand off, which stays where it happened as the Kickoff handed off row
function ApprovedRow({ action, ctx, compact }: { action: PaneAction; ctx: TranscriptContext; compact: boolean }) {
    const kickoff = useBrainstormFile(ctx.brainstormFile).data?.kickoff;
    if (kickoff != null) {
        return <KickoffHandedOffRow model={ctx.model} agentId={ctx.agentId} kickoff={kickoff} compact={compact} />;
    }
    return <PaneActionRow action={action} compact={compact} />;
}

function PaneRow({ action, ctx, compact }: { action: PaneAction; ctx: TranscriptContext; compact: boolean }) {
    if (action.kind === "run") {
        return <RunStartedRow runId={action.text ?? ""} ctx={ctx} compact={compact} />;
    }
    if (action.kind === "approved" && ctx.brainstormFile) {
        return <ApprovedRow action={action} ctx={ctx} compact={compact} />;
    }
    return <PaneActionRow action={action} compact={compact} />;
}

function PaneActionRow({ action, compact }: { action: PaneAction; compact: boolean }) {
    const { phrase, meta } = paneWords(action);
    const approved = action.kind === "approved";
    const Icon = approved ? Check : Lightbulb;
    return (
        <HumanActionRow
            data-pane-action={action.kind}
            icon={<Icon size={13} strokeWidth={approved ? 2.8 : 2} className="shrink-0" aria-hidden />}
            phrase={phrase}
            meta={meta}
            compact={compact}
        />
    );
}

function SpecLink({ ctx, compact }: { ctx: TranscriptContext; compact: boolean }) {
    const topic = ctx.brainstormFile ? parseBrainstormPath(ctx.brainstormFile)?.topic : undefined;
    return ctx.model && topic ? (
        <LinkButton
            label="Spec"
            compact={compact}
            onClick={() => fireAndForget(() => openTarget(ctx.model!, { kind: "brainstorm", topic }))}
        />
    ) : null;
}

// the builder check folded to one row above "You chose to keep talking": what the check settled, and the spec
function CheckFoldRow({ ctx, compact }: { ctx: TranscriptContext; compact: boolean }) {
    const state = useBrainstormFile(ctx.brainstormFile);
    const counts = state.data ? builderCountsOf(state.data) : null;
    return (
        <div
            data-check-fold
            className={cn(
                "flex min-w-0 items-center border border-edge-mid bg-surface font-sans",
                compact ? "gap-2 rounded-[8px] px-2.5 py-2" : "gap-3 rounded-[10px] px-3.5 py-[11px]"
            )}
        >
            <Check size={12} strokeWidth={2.8} className="shrink-0 text-success" aria-hidden />
            <span className={cn("shrink-0 font-semibold text-foreground", compact ? "text-[12.5px]" : "text-[13.5px]")}>
                A builder read the design
            </span>
            {counts ? (
                <span className={cn("min-w-0 truncate text-muted", compact ? "text-[11.5px]" : "text-[12.5px]")}>
                    {plural(counts.total, "question")} settled
                </span>
            ) : null}
            <span className="flex-1" />
            <SpecLink ctx={ctx} compact={compact} />
        </div>
    );
}

// name over detail, as the pane's dropped list: side by side, ragged name widths left every detail at its own indent
const JUDGE_ROW = "flex flex-col gap-0.5";
const JUDGE_ROW_RULE = "mt-2 border-t border-edge-faint pt-2";

// the judge's result on a question, from the brainstorm file's record of it
function JudgedRow({ path, n, ctx, compact }: { path: string; n?: number; ctx: TranscriptContext; compact: boolean }) {
    const [open, setOpen] = useState(true);
    const state = useBrainstormFile(brainstormFileFor(path, ctx.brainstormFile));
    const result = state.data ? judgeResultOf(state.data, n) : null;
    const scale = <Scale size={14} strokeWidth={2} className="shrink-0 text-ink-mid" aria-hidden />;
    const weighedN = result?.n ?? n;
    const label = weighedN != null ? `The judge weighed question ${weighedN}` : "The judge weighed the question";
    const rows = result ? result.kept.length + result.dropped.length : 0;
    return (
        <div>
            <EventHead
                icon={scale}
                label={label}
                headline={result?.pick ? `picks ${result.pick}` : undefined}
                meta={result ? `dropped ${result.dropped.length}` : undefined}
                open={rows > 0 ? open : undefined}
                onToggle={rows > 0 ? () => setOpen(!open) : undefined}
                compact={compact}
            />
            {result && rows > 0 && open ? (
                <EventBody compact={compact}>
                    {result.kept.map((k, i) => (
                        <div
                            key={`k${i}`}
                            data-judge-kept
                            className={cn(JUDGE_ROW, i > 0 && JUDGE_ROW_RULE, !k.pick && "text-ink-mid")}
                        >
                            <span className={cn("font-semibold", k.pick ? "text-foreground" : "text-secondary")}>
                                {k.name}
                            </span>
                            {k.detail ? (
                                <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{k.detail}</span>
                            ) : null}
                        </div>
                    ))}
                    {result.dropped.map((d, i) => (
                        <div key={`d${i}`} data-judge-dropped className={cn(JUDGE_ROW, JUDGE_ROW_RULE, "text-muted")}>
                            <span className="font-semibold line-through">{d.name}</span>
                            <span className="[overflow-wrap:anywhere]">{d.reason}</span>
                        </div>
                    ))}
                </EventBody>
            ) : null}
            <LoadError state={state} compact={compact} />
        </div>
    );
}

// the builder check's questions back: how many, and how they split between answered, the agent's calls and yours
function BuilderRow({ ctx, compact }: { ctx: TranscriptContext; compact: boolean }) {
    const state = useBrainstormFile(ctx.brainstormFile);
    const counts = state.data ? builderCountsOf(state.data) : null;
    const pad = compact ? "px-2.5" : "px-3.5";
    return (
        <div
            className={cn(
                "overflow-hidden border border-edge-mid font-sans",
                compact ? "rounded-[8px]" : "rounded-[10px]"
            )}
        >
            <div
                className={cn(
                    "flex items-center",
                    pad,
                    compact ? "gap-2 py-2 text-[12.5px]" : "gap-2.5 py-3 text-[13.5px]"
                )}
            >
                <span className="text-ink-mid">Builder check</span>
                {counts ? (
                    <span className="font-semibold text-foreground">{plural(counts.total, "question")} back</span>
                ) : null}
                <span className="flex-1" />
                <SpecLink ctx={ctx} compact={compact} />
            </div>
            {state.data?.spec ? (
                <div
                    className={cn(
                        "border-t border-edge-faint pt-[9px] pb-1 font-mono text-[12px] text-ink-mid [overflow-wrap:anywhere]",
                        pad
                    )}
                >
                    {state.data.spec}
                </div>
            ) : null}
            {counts ? (
                <div
                    data-builder-counts
                    className={cn("flex flex-wrap gap-x-4 pt-1.5 pb-[11px] text-[12.5px] text-muted", pad)}
                >
                    <span>
                        <span className="text-secondary">{counts.answered}</span> answered already
                    </span>
                    <span>
                        <span className="text-secondary">{counts.calls}</span> minor, my call
                    </span>
                    <span>
                        <span className="text-warning">{counts.yours}</span> for you
                    </span>
                </div>
            ) : null}
            <div className={pad}>
                <LoadError state={state} compact={compact} />
            </div>
        </div>
    );
}

function BrainstormRow({ message, ctx, compact }: ArcMessageRowProps) {
    const view = brainstormLineView(message.text);
    let inner: ReactNode;
    switch (view.kind) {
        case "judged":
            inner = <JudgedRow path={view.path} n={view.n} ctx={ctx} compact={compact} />;
            break;
        case "judge-failed":
            inner = (
                <EventHead
                    icon={<Scale size={14} strokeWidth={2} className="shrink-0 text-ink-mid" aria-hidden />}
                    label="The judge"
                    headline="failed"
                    tone="fail"
                    meta={view.reason}
                    compact={compact}
                />
            );
            break;
        case "builder":
            inner = <BuilderRow ctx={ctx} compact={compact} />;
            break;
        case "pane":
            inner = view.actions.map((a, i) =>
                a.kind === "keep-talking" ? (
                    <Fragment key={i}>
                        <CheckFoldRow ctx={ctx} compact={compact} />
                        <PaneRow action={a} ctx={ctx} compact={compact} />
                    </Fragment>
                ) : (
                    <PaneRow key={i} action={a} ctx={ctx} compact={compact} />
                )
            );
            break;
        case "unknown":
            inner = (
                <div className="font-mono text-[11.5px] whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">
                    {message.text}
                </div>
            );
    }
    return (
        <div
            data-arc-message="brainstorm"
            data-brainstorm-line={view.kind}
            className={cn("flex flex-col", compact ? "my-2 gap-2" : "mt-1 mb-4 gap-3")}
        >
            {inner}
        </div>
    );
}

// a message Arc typed as one centred pill, opening to its body when it has one
function ArcPill({
    kind,
    label,
    body,
    compact,
}: {
    kind: ArcMessage["kind"];
    label: string;
    body?: ReactNode;
    compact: boolean;
}) {
    const [open, setOpen] = useState(false);
    const opens = body != null;
    return (
        <div
            data-arc-message={kind}
            className={cn("flex flex-col items-center", compact ? "mb-3 gap-2" : "mb-5 gap-2.5")}
        >
            <button
                type="button"
                aria-expanded={opens ? open : undefined}
                disabled={!opens}
                title={label}
                onClick={() => setOpen(!open)}
                className={cn(
                    "max-w-full truncate rounded-full border-0 bg-pill px-3 py-1 font-sans text-[12px] text-muted",
                    opens && "cursor-pointer hover:text-ink-mid"
                )}
            >
                {label}
            </button>
            {opens && open ? (
                <div
                    className={cn(
                        "w-full rounded-[8px] border border-edge-faint bg-surface font-sans text-secondary",
                        compact ? "px-2.5 py-2 text-[12px] leading-[1.5]" : "px-3.5 py-3 text-[13px] leading-[1.55]"
                    )}
                >
                    {body}
                </div>
            ) : null}
        </div>
    );
}

// Arc's kickoff prompt to an initiative's conductor: one pill naming the initiative, opening to the prompt
function ConductorRow({ message, compact }: { message: Extract<ArcMessage, { kind: "conductor" }>; compact: boolean }) {
    return (
        <ArcPill
            kind="conductor"
            label={`Arc · kickoff for ${message.title}`}
            body={
                <div data-conductor-text>
                    <MarkdownMessage text={message.text} />
                </div>
            }
            compact={compact}
        />
    );
}

// a /compact Arc typed (a lead's handoff, a conductor's chunk boundary): the command, opening to its instructions
function CompactRow({ message, compact }: { message: Extract<ArcMessage, { kind: "compact" }>; compact: boolean }) {
    return (
        <ArcPill
            kind="compact"
            label="Arc · /compact"
            body={<div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</div>}
            compact={compact}
        />
    );
}

// a job's end line as Arc typed it: its head line, literal (a command's backticks are not markdown), opening to the
// output's tail when the line carries one
function JobEndRow({ message, compact }: { message: Extract<ArcMessage, { kind: "job" }>; compact: boolean }) {
    const [head, ...tail] = message.text.split("\n");
    const output = tail.join("\n").trim();
    return (
        <ArcPill
            kind="job"
            label={head}
            body={
                output !== "" ? (
                    <div className="font-mono text-[11.5px] whitespace-pre-wrap text-ink-mid [overflow-wrap:anywhere]">
                        {output}
                    </div>
                ) : undefined
            }
            compact={compact}
        />
    );
}

// another agent's message, sent with wsh agents send: who sent it, then what it says
function AgentMessageRow({ message, compact }: { message: Extract<ArcMessage, { kind: "agent" }>; compact: boolean }) {
    return (
        <div data-arc-message="agent" data-agent-sender={message.sender} className={compact ? "my-2" : "mt-1 mb-4"}>
            <EventHead
                icon={<MessageSquare size={14} strokeWidth={2} className="shrink-0 text-ink-mid" aria-hidden />}
                label="Message from"
                headline={message.sender}
                compact={compact}
            />
            {message.text !== "" ? (
                <EventBody compact={compact}>
                    <MarkdownMessage text={message.text} />
                </EventBody>
            ) : null}
        </div>
    );
}

// a worker this agent started finished the turn it was given: the worker by its cockpit name (its tab name is often its
// prompt's start), and its tab
function WorkerDoneRow({
    message,
    ctx,
    compact,
}: {
    message: Extract<ArcMessage, { kind: "worker" }>;
    ctx: TranscriptContext;
    compact: boolean;
}) {
    const { model } = ctx;
    const agents = useAtomValue(model?.agentsAtom ?? NO_AGENTS);
    const name = agents.find((a) => a.id === message.tabId)?.name || message.sender;
    // the worker's tab may be gone: its initiative's record finds its session
    const effortId = ctx.conductorOf?.effortId ?? ctx.effortId;
    return (
        <div data-arc-message="worker" className={compact ? "my-2" : "mt-1 mb-4"}>
            <EventHead
                icon={<CheckCheck size={14} strokeWidth={2} className="shrink-0 text-ink-mid" aria-hidden />}
                label="Worker finished"
                headline={name}
                link={
                    model ? (
                        <LinkButton
                            label="Open agent"
                            onClick={() =>
                                fireAndForget(() =>
                                    openTarget(model, { kind: "agent", tabId: message.tabId, effortId })
                                )
                            }
                            compact={compact}
                        />
                    ) : undefined
                }
                compact={compact}
            />
        </div>
    );
}

// the lines Arc owes an initiative's conductor (pkg/conductor), one row each
function InitiativeRow({
    message,
    compact,
}: {
    message: Extract<ArcMessage, { kind: "initiative" }>;
    compact: boolean;
}) {
    const flag = <Flag size={14} strokeWidth={2} className="shrink-0 text-ink-mid" aria-hidden />;
    return (
        <div
            data-arc-message="initiative"
            className={cn("flex flex-col", compact ? "my-2 gap-1.5" : "mt-1 mb-4 gap-2")}
        >
            {initiativeLines(message.text).map((line, i) => (
                <div key={i}>
                    <EventHead
                        icon={flag}
                        label="Initiative"
                        headline={line.headline}
                        tone={line.tone}
                        meta={line.meta}
                        compact={compact}
                    />
                    {line.chunk ? (
                        <div
                            data-initiative-chunk
                            title={line.chunk}
                            className={cn(
                                "truncate font-sans text-muted",
                                compact ? "mt-0.5 text-[11.5px]" : "mt-0.5 ml-6 text-[12.5px]"
                            )}
                        >
                            {line.chunk}
                        </div>
                    ) : null}
                </div>
            ))}
        </div>
    );
}

// where a forwarded board question came from: "from <board> · on <labels>", drawn right-aligned above the person's bubble
// that holds the question (narrationtimeline.tsx), since the line is the person's own message with a source
export function BoardChip({ message, compact }: { message: Extract<ArcMessage, { kind: "board" }>; compact: boolean }) {
    return (
        <div
            data-board-chip
            className={cn(
                "inline-flex max-w-full min-w-0 items-center border border-edge-mid bg-surface font-sans text-ink-mid",
                compact
                    ? "gap-1.5 rounded-[8px] px-2 py-0.5 text-[11.5px]"
                    : "gap-2 rounded-[10px] px-2.5 py-1 text-[12px]"
            )}
        >
            <SquarePen size={compact ? 11 : 12} strokeWidth={2} className="shrink-0" aria-hidden />
            <span className="shrink-0">from</span>
            <span className="min-w-0 truncate font-semibold text-foreground">{message.board}</span>
            {message.on ? <span className="min-w-0 truncate text-muted">· on {message.on}</span> : null}
        </div>
    );
}

export function ArcMessageRow(props: ArcMessageRowProps) {
    const { message } = props;
    switch (message.kind) {
        case "board":
            // the timeline draws it as a bubble under BoardChip, never through this row
            return null;
        case "wake":
            return <WakeRow {...props} />;
        case "brief":
            return <BriefRow {...props} message={message} />;
        case "conductor":
            return <ConductorRow message={message} compact={props.compact} />;
        case "brainstorm":
            return <BrainstormRow {...props} />;
        case "agent":
            return <AgentMessageRow message={message} compact={props.compact} />;
        case "worker":
            return <WorkerDoneRow message={message} ctx={props.ctx} compact={props.compact} />;
        case "initiative":
            return <InitiativeRow message={message} compact={props.compact} />;
        case "compact":
            return <CompactRow message={message} compact={props.compact} />;
        case "job":
            return <JobEndRow message={message} compact={props.compact} />;
    }
}
