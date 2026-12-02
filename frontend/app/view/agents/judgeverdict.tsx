// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The bodies of a /judge record, drawn by the Judge tab, the Terminal Judge view and the transcript card: the judge at
// work (its two steps, the active one's clock), and its verdict or failure with Send to agent and Judge again.

import { DrawCheck } from "@/app/element/drawcheck";
import { useChangeFlash } from "@/app/element/motionhooks";
import { changeFlashClass } from "@/app/element/motiontokens";
import { atoms } from "@/app/store/global";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import { ArrowUp, Check, CircleCheck, CircleHelp, CircleX, Scale, Split, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { clockText } from "./brainstormmodel";
import { SMALL_DOT } from "./brainstormui";
import {
    claimCountLabel,
    DIRECTION_SAME,
    isJudgeWorking,
    judgeSteps,
    modelLabel,
    sortClaims,
    stanceTone,
    tokenLabel,
    type JudgeStep,
    type JudgeTone,
} from "./judgemodel";
import { fmtClock, fmtDuration } from "./runcompletion";
import { BTN_PRIMARY, BTN_SECONDARY } from "./setupparts";

const CLOCK_TICK_MS = 1000;

type BodyProps = {
    record: JudgeRecord;
    // scrolls to the judged message; without it (Terminal, which has no transcript) the line is plain text
    onOpenJudged?: () => void;
    // the agent's block, which Send and Judge again act on; the record's own block when not given
    blockId?: string;
};

const TONE_TEXT: Record<JudgeTone, string> = { success: "text-success", warning: "text-warning", error: "text-error" };
const STANCE_ICON: Record<JudgeTone, LucideIcon> = { success: CircleCheck, warning: CircleHelp, error: CircleX };
const CLAIM_LOOK: Record<string, { label: string; tone: JudgeTone; icon: LucideIcon }> = {
    wrong: { label: "Wrong", tone: "error", icon: CircleX },
    unverified: { label: "Unverified", tone: "warning", icon: CircleHelp },
    held: { label: "Held", tone: "success", icon: Check },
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

// "<prefix> at 13:44: three targeted fixes", the way back to the message judged
function JudgedLine({
    record,
    prefix,
    onOpenJudged,
    className,
}: {
    record: JudgeRecord;
    prefix: string;
    onOpenJudged?: () => void;
    className: string;
}) {
    const text = `${prefix} at ${fmtClock(record.judgedts)}: ${record.subject}`;
    if (onOpenJudged == null) {
        return (
            <div data-judge-subject className={className}>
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

function ClaimRow({ claim }: { claim: JudgeClaim }) {
    const look = CLAIM_LOOK[claim.status] ?? CLAIM_LOOK.unverified;
    const Icon = look.icon;
    return (
        <div data-judge-claim={claim.status} className="grid grid-cols-[104px_minmax(0,1fr)] items-start gap-[10px]">
            <div className="pt-px">
                <span className={cn(CHIP, "text-[12px]", TONE_TEXT[look.tone])}>
                    <Icon size={12} strokeWidth={2.5} aria-hidden />
                    {look.label}
                </span>
            </div>
            <div>
                <div className={cn(BODY_TEXT, "leading-[1.5]")}>{claim.claim}</div>
                {claim.evidence ? (
                    <div className="mt-[2px] text-[12.5px] leading-[1.5] text-muted">{claim.evidence}</div>
                ) : null}
            </div>
        </div>
    );
}

// Send to agent and Judge again; their outcome, or whether the agent has seen the verdict, in the note
function JudgeActions({ record, blockId, send }: { record: JudgeRecord; blockId: string; send: boolean }) {
    const [busy, setBusy] = useState(false);
    const [sentHere, setSentHere] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const sent = record.sentts != null || sentHere;
    const note = error ?? (sent ? "Sent to the agent" : "The agent has not seen this");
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
        <div className="flex items-center gap-[8px]">
            {send ? (
                <button
                    type="button"
                    data-judge-send
                    disabled={busy || sent}
                    onClick={() =>
                        act(
                            () => RpcApi.JudgeSendCommand(TabRpcClient, { blockid: blockId, id: record.id }),
                            () => setSentHere(true)
                        )
                    }
                    className={BTN_PRIMARY}
                >
                    Send to agent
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
            {send || error != null ? (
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

// the landed verdict in the order the user acts on it, or the failure and its reason; both end in Judge again
export function JudgeVerdictBody({ record, onOpenJudged, blockId }: BodyProps) {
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
    const same = v.pick.direction === DIRECTION_SAME;
    const claims = sortClaims(v.claims ?? []);
    return (
        <div data-judge-verdict className="flex flex-col gap-[16px]">
            <div className="flex flex-col gap-[8px]">
                <StanceChip verdict={v} className="self-start text-[13px]" />
                <div data-judge-why className="text-[15px] font-medium leading-[1.5] text-primary">
                    {v.why}
                </div>
                <JudgedLine
                    record={record}
                    prefix="On the agent's proposal"
                    onOpenJudged={onOpenJudged}
                    className="text-[12.5px] text-accent"
                />
            </div>
            {RULE}
            <Section
                title="Its own pick, before it read the proposal"
                aside={
                    <span
                        data-judge-direction={v.pick.direction}
                        className={cn(
                            "inline-flex items-center gap-[4px] text-[12px]",
                            same ? "text-success" : "text-warning"
                        )}
                    >
                        {same ? (
                            <Check size={11} strokeWidth={3} aria-hidden />
                        ) : (
                            <Split size={11} strokeWidth={2.5} aria-hidden />
                        )}
                        {same ? "Same direction" : "Different direction"}
                    </span>
                }
            >
                <div data-judge-pick className={BODY_TEXT}>
                    {v.pick.text}
                </div>
            </Section>
            {RULE}
            <Section
                title="Claims the proposal stands on"
                aside={
                    <span data-judge-claim-count className="text-[12px] text-muted">
                        {claimCountLabel(claims)}
                    </span>
                }
            >
                <div className="flex flex-col gap-[12px]">
                    {claims.map((c, i) => (
                        <ClaimRow key={i} claim={c} />
                    ))}
                </div>
            </Section>
            {RULE}
            <Section title="The strongest alternative, argued for">
                <div data-judge-alternative className={BODY_TEXT}>
                    <span className="font-semibold">{v.alternative.name}.</span> {v.alternative.argument}
                </div>
            </Section>
            <JudgeActions record={record} blockId={block} send />
        </div>
    );
}
