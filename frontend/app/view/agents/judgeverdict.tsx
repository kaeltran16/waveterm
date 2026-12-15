// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The bodies of a /judge record, drawn by the Judge tab, the Terminal Judge view and the transcript card: the judge at
// work (its two steps, the active one's clock), and its verdict or failure with Send to agent and Judge again.

import { DrawCheck } from "@/app/element/drawcheck";
import { useChangeFlash } from "@/app/element/motionhooks";
import { changeFlashClass, composerReveal, turnTransition } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { atoms } from "@/app/store/global";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import {
    ArrowUp,
    Check,
    ChevronRight,
    CircleCheck,
    CircleHelp,
    CircleX,
    Scale,
    Split,
    X,
    type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { clockText } from "./brainstormmodel";
import { SMALL_DOT } from "./brainstormui";
import {
    allKept,
    claimCountLabel,
    diffStat,
    DIRECTION_SAME,
    editsOpenAtFirst,
    isJudgeWorking,
    judgeSendState,
    judgeSteps,
    modelLabel,
    pickLead,
    sortClaims,
    stanceTone,
    tokenLabel,
    type JudgeSendState,
    type JudgeStep,
    type JudgeTone,
} from "./judgemodel";
import { stagedJudgeAtom, unstageJudge } from "./judgestore";
import { MarkdownMessage } from "./markdownmessage";
import { fmtDuration } from "./runcompletion";
import { eventTime } from "./sessionstime";
import { BTN_PRIMARY, BTN_SECONDARY } from "./setupparts";

const CLOCK_TICK_MS = 1000;

type BodyProps = {
    record: JudgeRecord;
    // scrolls to the judged message; without it (Terminal, which has no transcript) the line is plain text
    onOpenJudged?: () => void;
    // the agent's block, which Send and Judge again act on; the record's own block when not given
    blockId?: string;
};

// compact: the transcript card's verdict (rows without their claims, no whole-proposal claims, the alternative
// clamped). composerAgent: the agent whose Rendered composer a staged verdict rides with; absent in Terminal, which has
// none, so there a staged verdict reads as unsent
type VerdictProps = BodyProps & { compact?: boolean; composerAgent?: string };

const TONE_TEXT: Record<JudgeTone, string> = { success: "text-success", warning: "text-warning", error: "text-error" };
const STANCE_ICON: Record<JudgeTone, LucideIcon> = { success: CircleCheck, warning: CircleHelp, error: CircleX };
const CLAIM_LOOK: Record<string, { label: string; tone: JudgeTone; icon: LucideIcon }> = {
    wrong: { label: "Wrong", tone: "error", icon: CircleX },
    unverified: { label: "Unverified", tone: "warning", icon: CircleHelp },
    held: { label: "Held", tone: "success", icon: Check },
};
// a drop's text is muted, never struck through
const EDIT_LOOK: Record<
    string,
    { sign: string; action: string; actionClass: string; rowClass: string; textClass: string }
> = {
    add: {
        sign: "+",
        action: "Add",
        actionClass: "text-diff-added",
        rowClass: "diff-line-added",
        textClass: "text-primary",
    },
    drop: {
        sign: "−",
        action: "Drop",
        actionClass: "text-diff-removed",
        rowClass: "diff-line-removed",
        textClass: "text-ink-mid",
    },
    change: { sign: "~", action: "Change", actionClass: "text-secondary", rowClass: "", textClass: "text-primary" },
    keep: { sign: "", action: "Keep", actionClass: "text-muted", rowClass: "", textClass: "text-primary" },
};
const STAT_TONE: Record<string, string> = {
    add: "text-diff-added",
    drop: "text-diff-removed",
    change: "text-ink-mid",
};
const NO_EDITS_LINE = "No edits: its own pick lands on the same plan.";
const SEND_NOTE: Record<JudgeSendState, string> = {
    unsent: "The agent has not seen this",
    staged: "Goes with your next message",
    sent: "Sent to the agent",
};
const STEP_LABEL: Record<JudgeStep["key"], string> = {
    pick: "Forming its own pick from your turns and the tool output",
    check: "Checking the proposal and its claims",
};

const CHIP =
    "inline-flex items-center gap-[5px] whitespace-nowrap rounded-[6px] bg-surface-raised px-[8px] py-[2px] font-semibold";
const SECTION_HEAD = "text-[12px] font-semibold text-secondary";
const BODY_TEXT = "text-[13.5px] leading-[1.55] text-primary";
const RULE = <div className="h-px flex-none bg-edge-faint" />;

// now, ticking each second while `running`
export function useJudgeNow(running: boolean): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!running) {
            return;
        }
        setNow(Date.now());
        const t = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
        return () => clearInterval(t);
    }, [running]);
    return now;
}

// "0:42" while it works, how long it took once it ended
function elapsed(r: JudgeRecord, now: number): string {
    if (isJudgeWorking(r)) {
        return clockText(now - r.startedts);
    }
    return r.endts ? fmtDuration(r.endts - r.startedts) : "";
}

// the Judge tab's and the full card's head: the judge, its model and how long it has run
export function JudgeHeader({ record }: { record: JudgeRecord | null }) {
    const now = useJudgeNow(record != null && isJudgeWorking(record));
    const took = record != null ? elapsed(record, now) : "";
    return (
        <div className="flex items-center gap-[8px] text-[13.5px]">
            <Scale size={15} strokeWidth={2} aria-hidden className="text-secondary" />
            <span className="text-secondary">Judge</span>
            <span className="flex-1" />
            {record != null ? (
                <span data-judge-elapsed className="text-[12px] text-muted">
                    {[modelLabel(record.model), took].filter(Boolean).join(" · ")}
                </span>
            ) : null}
        </div>
    );
}

// the verdict's headline in its stance's tone
export function StanceChip({ verdict, className }: { verdict: JudgeVerdict; className: string }) {
    const tone = stanceTone(verdict.stance);
    const StanceIcon = STANCE_ICON[tone];
    return (
        <span data-judge-chip={verdict.stance} className={cn(CHIP, TONE_TEXT[tone], className)}>
            <StanceIcon size={13} strokeWidth={2.5} aria-hidden />
            {verdict.headline}
        </span>
    );
}

// the verdict staged on the composer, which rides with the next message, shaped as an attachment chip
export function JudgeStagedChip({ verdict, onRemove }: { verdict: JudgeVerdict; onRemove: () => void }) {
    return (
        <span
            data-judge-staged={verdict.stance}
            className="inline-flex h-[30px] max-w-full items-center gap-1.5 rounded-[7px] border border-edge-mid bg-surface pl-2 pr-1.5 text-[12.5px]"
        >
            <Scale size={13} strokeWidth={2} aria-hidden className="shrink-0 text-secondary" />
            <span className="shrink-0 text-secondary">Judge's verdict</span>
            <span
                data-judge-staged-headline
                className={cn("min-w-0 truncate font-semibold", TONE_TEXT[stanceTone(verdict.stance)])}
            >
                {verdict.headline}
            </span>
            <button
                type="button"
                data-judge-unstage
                title="Don't send the verdict"
                aria-label="Don't send the verdict"
                onClick={onRemove}
                className="inline-flex shrink-0 cursor-pointer p-[2px] text-muted hover:text-error"
            >
                <X size={12} strokeWidth={2.4} aria-hidden />
            </button>
        </span>
    );
}

// "<prefix> at 13:44: three targeted fixes", the way back to the message judged
function JudgedLine({
    record,
    prefix,
    onOpenJudged,
    className,
    oneLine,
}: {
    record: JudgeRecord;
    prefix: string;
    onOpenJudged?: () => void;
    className: string;
    // in the edits box's head bar, where it ellipsizes before the direction and the stat
    oneLine?: boolean;
}) {
    const full = `${prefix} at ${eventTime(record.judgedts, Date.now())}: ${record.subject}`;
    const text = oneLine ? <span className="block truncate">{full}</span> : full;
    if (onOpenJudged == null) {
        return (
            <div data-judge-subject className={cn(className, oneLine && "min-w-0")}>
                {text}
            </div>
        );
    }
    return (
        <button
            type="button"
            data-judge-subject
            onClick={onOpenJudged}
            title="Show the message judged"
            className={cn(
                "flex cursor-pointer items-center gap-[5px] self-start border-0 bg-transparent p-0 text-left hover:underline",
                oneLine && "min-w-0 whitespace-nowrap",
                className
            )}
        >
            <ArrowUp size={12} strokeWidth={2} aria-hidden className="flex-none" />
            {text}
        </button>
    );
}

function StepMark({ status }: { status: JudgeStep["status"] }) {
    const reduce = useAtomValue(atoms.prefersReducedMotionAtom);
    return (
        <span className="inline-flex w-[14px] flex-none justify-center text-success">
            <DrawCheck done={status === "done"} />
            {status === "active" ? (
                <span data-judge-step-dot className={cn(SMALL_DOT, "bg-success", !reduce && "pulse-dot")} />
            ) : status === "pending" ? (
                <span data-judge-step-dot className={cn(SMALL_DOT, "border border-ink-faint")} />
            ) : null}
        </span>
    );
}

export function JudgeWorking({ record, onOpenJudged }: BodyProps) {
    const now = useJudgeNow(isJudgeWorking(record));
    return (
        <div data-judge-working className="flex flex-col gap-[16px]">
            <JudgedLine
                record={record}
                prefix="Judging the agent's proposal"
                onOpenJudged={onOpenJudged}
                className="text-[15px] font-medium leading-[1.5] text-primary"
            />
            <div className="flex flex-col gap-[12px] py-[4px]">
                {judgeSteps(record).map((s) => {
                    const facts = [
                        s.key === "pick" ? tokenLabel(record.cuttokens) : null,
                        s.since != null ? clockText(now - s.since) : null,
                    ].filter((f) => f != null);
                    return (
                        <div
                            key={s.key}
                            data-judge-step={s.key}
                            data-state={s.status}
                            className={cn(
                                "flex items-center gap-[10px] text-[13.5px]",
                                s.status === "pending" ? "text-muted" : "text-primary"
                            )}
                        >
                            <StepMark status={s.status} />
                            <span className="flex-1">{STEP_LABEL[s.key]}</span>
                            <span data-judge-step-facts className="font-mono text-[12px] text-muted">
                                {facts.join(" · ")}
                            </span>
                        </div>
                    );
                })}
            </div>
            {RULE}
            <div className="text-[12.5px] leading-[1.5] text-muted">
                Arc hands the judge the proposal only once its own pick is written. You can keep working with the agent
                meanwhile; it does not see the judge.
            </div>
        </div>
    );
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
    return (
        <section className="flex flex-col gap-[6px]">
            <div className="flex items-center gap-[10px]">
                <span className={SECTION_HEAD}>{title}</span>
                <span className="flex-1" />
                {aside}
            </div>
            {children}
        </section>
    );
}

// a claim inside an edit may have no text: the step is the claim, and only its evidence shows
function ClaimRow({ claim }: { claim: JudgeClaim }) {
    const look = CLAIM_LOOK[claim.status] ?? CLAIM_LOOK.unverified;
    const Icon = look.icon;
    return (
        <div data-judge-claim={claim.status} className="grid grid-cols-[96px_minmax(0,1fr)] items-start gap-[8px]">
            <span
                className={cn(
                    "inline-flex items-center gap-[5px] pt-px text-[12px] font-semibold",
                    TONE_TEXT[look.tone]
                )}
            >
                <Icon size={12} strokeWidth={2.5} aria-hidden />
                {look.label}
            </span>
            <div className="min-w-0">
                {claim.claim ? (
                    <div data-judge-claim-text className="text-[13px] leading-[1.5] text-primary">
                        {claim.claim}
                    </div>
                ) : null}
                {claim.evidence ? (
                    <div data-judge-claim-evidence className="text-[12.5px] leading-[1.5] text-muted">
                        {claim.evidence}
                    </div>
                ) : null}
            </div>
        </div>
    );
}

function DiffStatMark({ edits }: { edits: JudgeEdit[] }) {
    const stat = diffStat(edits);
    return (
        <span data-judge-diffstat={stat.label} className="inline-flex flex-none gap-[6px] font-mono text-[12px]">
            {stat.parts.length > 0 ? (
                stat.parts.map((p) => (
                    <span key={p.kind} className={STAT_TONE[p.kind]}>
                        {p.text}
                    </span>
                ))
            ) : (
                <span className="text-muted">{stat.label}</span>
            )}
        </span>
    );
}

function DirectionMark({ direction }: { direction: string }) {
    const same = direction === DIRECTION_SAME;
    return (
        <span
            data-judge-direction={direction}
            className={cn(
                "inline-flex flex-none items-center gap-[4px] text-[12px]",
                same ? "text-success" : "text-warning"
            )}
        >
            {same ? <Check size={11} strokeWidth={3} aria-hidden /> : <Split size={11} strokeWidth={2.5} aria-hidden />}
            {same ? "Same direction" : "Different direction"}
        </span>
    );
}

// a step of the proposal as the judge would have it; its claims fold under it (not on the card)
function EditRow({
    edit,
    divided,
    labelled,
    compact,
    openAtFirst,
}: {
    edit: JudgeEdit;
    divided: boolean;
    labelled: boolean;
    compact: boolean;
    openAtFirst: boolean;
}) {
    const [open, setOpen] = useState(openAtFirst);
    const look = EDIT_LOOK[edit.kind] ?? EDIT_LOOK.change;
    const claims = compact ? [] : sortClaims(edit.claims ?? []);
    return (
        <div
            data-judge-edit={edit.kind}
            data-open={claims.length > 0 ? open : undefined}
            className={cn(divided && "border-t border-edge-faint")}
        >
            <div className={cn("flex items-start py-[5px] pl-[3px] pr-[12px]", look.rowClass)}>
                <span
                    aria-hidden
                    data-judge-edit-sign
                    className="w-[22px] flex-none pr-[8px] text-right font-mono text-[12.5px] leading-[1.6] text-ink-faint"
                >
                    {look.sign}
                </span>
                <span
                    data-judge-edit-text
                    className={cn("min-w-0 flex-1 text-[13.5px] font-medium leading-[1.6]", look.textClass)}
                >
                    {edit.text}
                </span>
                {labelled ? (
                    <span
                        data-judge-edit-action
                        className={cn("flex-none pl-[10px] text-[12px] font-semibold leading-[1.8]", look.actionClass)}
                    >
                        {look.action}
                    </span>
                ) : null}
            </div>
            {edit.note || claims.length > 0 ? (
                <div className="flex min-w-0 flex-col gap-[3px] pb-[10px] pl-[25px] pr-[12px] pt-[3px]">
                    {edit.note ? (
                        <span data-judge-edit-note className="text-[12.5px] leading-[1.5] text-ink-mid">
                            {edit.note}
                        </span>
                    ) : null}
                    {claims.length > 0 ? (
                        <>
                            <button
                                type="button"
                                data-judge-edit-toggle
                                aria-expanded={open}
                                onClick={() => setOpen(!open)}
                                className="mt-[3px] inline-flex cursor-pointer items-center gap-[5px] self-start border-0 bg-transparent p-0 text-[12px] text-muted hover:text-secondary"
                            >
                                <ChevronRight
                                    size={11}
                                    strokeWidth={2.5}
                                    aria-hidden
                                    style={turnTransition}
                                    className={cn(
                                        "transition-transform motion-reduce:transition-none",
                                        open && "rotate-90"
                                    )}
                                />
                                {claimCountLabel(claims)}
                            </button>
                            <PaneReveal open={open} variants={composerReveal}>
                                <div className="flex flex-col gap-[10px] pt-[6px]">
                                    {claims.map((c, i) => (
                                        <ClaimRow key={i} claim={c} />
                                    ))}
                                </div>
                            </PaneReveal>
                        </>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}

// the proposal's steps as the judge would have them, under a head bar with the way back to the proposal, the pick's
// direction and the stat; a verdict stored before edits shows the bar alone
function EditsBox({
    record,
    verdict,
    compact,
    onOpenJudged,
}: {
    record: JudgeRecord;
    verdict: JudgeVerdict;
    compact: boolean;
    onOpenJudged?: () => void;
}) {
    const edits = verdict.edits ?? [];
    const kept = allKept(edits);
    const openAtFirst = editsOpenAtFirst(edits);
    return (
        <div data-judge-edits className="flex flex-col gap-[8px]">
            <div className="overflow-hidden rounded-[8px] border border-edge-mid bg-surface-code">
                <div
                    className={cn(
                        "flex h-[34px] items-center gap-[10px] bg-surface-raised px-[12px]",
                        edits.length > 0 && "border-b border-edge-mid"
                    )}
                >
                    <JudgedLine
                        record={record}
                        prefix={compact ? "Proposal" : "The agent's proposal"}
                        onOpenJudged={onOpenJudged}
                        oneLine
                        className="self-center text-[12.5px] text-accent"
                    />
                    <span className="flex-1" />
                    {compact ? null : <DirectionMark direction={verdict.pick.direction} />}
                    <DiffStatMark edits={edits} />
                </div>
                {edits.map((e, i) => (
                    <EditRow
                        key={i}
                        edit={e}
                        divided={i > 0}
                        labelled={!kept}
                        compact={compact}
                        openAtFirst={openAtFirst[i]}
                    />
                ))}
            </div>
            {kept ? (
                <div data-judge-no-edits className="text-[12.5px] leading-[1.5] text-muted">
                    {NO_EDITS_LINE}
                </div>
            ) : null}
        </div>
    );
}

// the judge's own pick, folded to its lead; opened, the whole pick as the transcript renders markdown
function PickFold({ pick, compact }: { pick: JudgePick; compact: boolean }) {
    const [open, setOpen] = useState(false);
    return (
        <section data-judge-pick={open ? "open" : "folded"} className="flex flex-col gap-[8px]">
            <button
                type="button"
                data-judge-pick-fold
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                className="flex w-full cursor-pointer items-center gap-[8px] border-0 bg-transparent p-0 text-left"
            >
                <ChevronRight
                    size={12}
                    strokeWidth={2.5}
                    aria-hidden
                    style={turnTransition}
                    className={cn("text-muted transition-transform motion-reduce:transition-none", open && "rotate-90")}
                />
                <span className={SECTION_HEAD}>Its own pick, before it read the proposal</span>
            </button>
            {compact ? null : (
                <PaneReveal open={!open} variants={composerReveal}>
                    <div data-judge-pick-lead className="pl-[20px] text-[13.5px] leading-[1.55] text-ink-mid">
                        {pickLead(pick.text)}
                    </div>
                </PaneReveal>
            )}
            <PaneReveal open={open}>
                <div data-judge-pick-text className={cn(BODY_TEXT, "pl-[20px]")}>
                    <MarkdownMessage text={pick.text} />
                </div>
            </PaneReveal>
        </section>
    );
}

// Send to agent and Judge again; their outcome, or whether the agent has seen the verdict, in the note. quiet: the
// card, which notes only an error
function JudgeActions({
    record,
    blockId,
    send,
    quiet,
    composerAgent,
}: {
    record: JudgeRecord;
    blockId: string;
    send: boolean;
    quiet?: boolean;
    composerAgent?: string;
}) {
    const [busy, setBusy] = useState(false);
    const [sentHere, setSentHere] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const stagedId = useAtomValue(stagedJudgeAtom(composerAgent ?? ""));
    const state = sentHere ? "sent" : judgeSendState(record, stagedId, composerAgent != null);
    const note = error ?? SEND_NOTE[state];
    const flash = useChangeFlash(note);
    const act = async (fn: () => Promise<unknown>, onDone?: () => void) => {
        setBusy(true);
        setError(null);
        try {
            await fn();
            onDone?.();
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="flex flex-wrap items-center gap-[8px]">
            {send ? (
                <button
                    type="button"
                    data-judge-send
                    data-state={state}
                    disabled={busy || state === "sent"}
                    onClick={() =>
                        act(
                            () => RpcApi.JudgeSendCommand(TabRpcClient, { blockid: blockId, id: record.id }),
                            () => {
                                setSentHere(true);
                                if (composerAgent != null) {
                                    unstageJudge(composerAgent);
                                }
                            }
                        )
                    }
                    className={state === "staged" ? BTN_SECONDARY : BTN_PRIMARY}
                >
                    {state === "staged" ? "Send now" : "Send to agent"}
                </button>
            ) : null}
            <button
                type="button"
                data-judge-again
                disabled={busy}
                onClick={() =>
                    act(() =>
                        RpcApi.JudgeStartCommand(TabRpcClient, { blockid: blockId, again: true, earlier: record.id })
                    )
                }
                className={BTN_SECONDARY}
            >
                Judge again
            </button>
            <span className="flex-1" />
            {(send && !quiet) || error != null ? (
                <span
                    data-judge-note
                    className={cn(
                        "rounded-[4px] px-[4px] text-[12px]",
                        error != null ? "text-error" : "text-muted",
                        flash && changeFlashClass
                    )}
                >
                    {note}
                </span>
            ) : null}
        </div>
    );
}

// the landed verdict in the order the user acts on it (chip and why, the actions, the edits, the claims under the whole
// proposal, the alternative, the folded pick), or the failure and its reason with Judge again
export function JudgeVerdictBody({ record, onOpenJudged, blockId, compact, composerAgent }: VerdictProps) {
    const block = blockId ?? record.blockid;
    const v = record.verdict;
    if (v == null) {
        return (
            <div data-judge-failed className="flex flex-col gap-[14px]">
                <JudgedLine
                    record={record}
                    prefix="On the agent's proposal"
                    onOpenJudged={onOpenJudged}
                    className="text-[12.5px] text-accent"
                />
                <div className="flex items-start gap-[8px] text-[13.5px] leading-[1.5] text-primary">
                    <CircleX size={15} strokeWidth={2} aria-hidden className="mt-[2px] flex-none text-error" />
                    <span data-judge-reason>The judge failed: {record.reason || "it left no verdict."}</span>
                </div>
                <JudgeActions record={record} blockId={block} send={false} />
            </div>
        );
    }
    const claims = sortClaims(v.claims ?? []);
    const allClaims = [...(v.edits ?? []).flatMap((e) => e.claims ?? []), ...claims];
    return (
        <div data-judge-verdict className="flex flex-col gap-[16px]">
            <div className="flex flex-col gap-[8px]">
                <StanceChip verdict={v} className="self-start text-[13px]" />
                <div
                    data-judge-why
                    className={cn("font-medium leading-[1.5] text-primary", compact ? "text-[14px]" : "text-[15px]")}
                >
                    {v.why}
                </div>
            </div>
            <JudgeActions record={record} blockId={block} send quiet={compact} composerAgent={composerAgent} />
            {compact ? (
                <EditsBox record={record} verdict={v} compact onOpenJudged={onOpenJudged} />
            ) : (
                <Section
                    title="Its edits to the proposal"
                    aside={
                        <span data-judge-claim-count className="text-[12px] text-muted">
                            {claimCountLabel(allClaims)}
                        </span>
                    }
                >
                    <EditsBox record={record} verdict={v} compact={false} onOpenJudged={onOpenJudged} />
                </Section>
            )}
            {!compact && claims.length > 0 ? (
                <section data-judge-whole className="flex flex-col gap-[10px]">
                    <span className={SECTION_HEAD}>Claims under the whole proposal</span>
                    {claims.map((c, i) => (
                        <ClaimRow key={i} claim={c} />
                    ))}
                </section>
            ) : null}
            {compact ? null : RULE}
            <Section title="The strongest alternative, argued for">
                <div data-judge-alternative className={cn(BODY_TEXT, compact && "line-clamp-3 text-[13px]")}>
                    <span className="font-semibold">{v.alternative.name}.</span> {v.alternative.argument}
                </div>
            </Section>
            {compact ? null : RULE}
            <PickFold pick={v.pick} compact={!!compact} />
        </div>
    );
}
