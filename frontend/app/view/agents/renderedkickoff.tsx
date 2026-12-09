// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Rendered transcript's kickoff: the Kickoff card a conductor's kickoff brainstorm draws at the transcript's end
// (one row while its Initiative tab shows, else the settled lines and the asked question, or the four lines and Hand
// off), and the "Kickoff handed off" row its approved line reads as. The lines come from kickoffmodel.ts; the
// initiative's title, chunks and autonomy record from its effort.

import { openFileInCode } from "@/app/cockpit/openfilestore";
import { composerReveal } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { effortDetailAtom, loadEffortDetail } from "@/app/view/jarvis/effortstore";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { ArrowUpRight, Check, Flag } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import type { AgentsViewModel } from "./agents";
import { projectOf } from "./agentsviewmodel";
import { approveBlocker, kickoffLine, type BrainstormAction, type Kickoff } from "./brainstormmodel";
import { handOffKickoff, sendBrainstorm } from "./brainstormsend";
import { ErrorLine, SMALL_DOT, useAction } from "./brainstormui";
import { CANVAS_BTN, CANVAS_PRIMARY_BTN } from "./canvaspane";
import { handedOffLine, kickoffCardStatus, kickoffView, workingLine, type KickoffLine } from "./kickoffmodel";
import { CardFrame, CardHead, headIconSize } from "./renderedbrainstorm";
import type { CardProps } from "./renderedbrainstormmodel";
import { OPEN_LINK } from "./renderedbscheck";
import { OptionRows } from "./renderedbsquestion";
import { questionRows } from "./renderedbsquestionmodel";
import { openBeside, openWorkspaceTab } from "./workspacestore";

const KICKOFF_KIND = "Kickoff";
const READY_CHIP = "Ready to hand off";
const ANSWER_HINT = "Or answer in the message box below.";

// the kickoff's initiative, loaded once into the shared detail cache, which effort:update keeps current
export function useKickoffEffort(effortId: string | undefined): Effort | null {
    const oref = effortId ? `effort:${effortId}` : null;
    const effort = useAtomValue(effortDetailAtom).get(oref ?? "");
    useEffect(() => {
        if (oref != null) {
            loadEffortDetail(oref).catch((e) => console.error(`kickoff: loading ${oref} failed`, e));
        }
    }, [oref]);
    return effort ?? null;
}

function FlagIcon({ compact }: { compact: boolean }) {
    return <Flag size={headIconSize(compact)} strokeWidth={2} aria-hidden />;
}

// label beside its text, as the boards' rows; compact, the label sits over it
function LineRow({ line, compact }: { line: KickoffLine; compact: boolean }) {
    return (
        <div
            data-rendered-kickoff-line={line.key}
            data-state={line.state}
            className={cn("flex text-[12.5px] leading-[1.5]", compact ? "flex-col gap-0.5" : "gap-[10px]")}
        >
            <span className={cn("flex-none text-muted", !compact && "w-[84px]")}>{line.label}</span>
            <span className="min-w-0 text-secondary">{line.text}</span>
        </div>
    );
}

function Lines({ lines, compact }: { lines: KickoffLine[]; compact: boolean }) {
    return lines.length > 0 ? (
        <div className="flex flex-col gap-1">
            {lines.map((l) => (
                <LineRow key={l.key} line={l} compact={compact} />
            ))}
        </div>
    ) : null;
}

// the asked line opened as its question: answers send as the brainstorm card's do, or a line in the message box
function Asked({ agent, f, label, compact }: Pick<CardProps, "agent" | "f" | "compact"> & { label: string | null }) {
    const act = useAction();
    const q = f.question!;
    const rows = questionRows(q, false, true);
    const send = (a: BrainstormAction) =>
        void act.run(() => sendBrainstorm(agent, a, undefined, undefined, "transcript"));
    return (
        <>
            <div data-rendered-kickoff-asked className="flex flex-col gap-1.5">
                {label != null ? <span className="text-[12.5px] font-semibold text-warning">{label}</span> : null}
                <span
                    data-rendered-bs-q-text
                    className={cn(
                        "whitespace-pre-line font-semibold leading-[1.35] text-primary",
                        compact ? "text-[15.5px]" : "text-[17px]"
                    )}
                >
                    {q.text}
                </span>
                {q.why ? (
                    <span
                        data-rendered-bs-q-why
                        className={cn("leading-[1.5] text-ink-mid", compact ? "text-[12.5px]" : "text-[13px]")}
                    >
                        {q.why}
                    </span>
                ) : null}
            </div>
            <OptionRows
                options={rows.options}
                onPick={(text) => send({ kind: "answer", text })}
                locked={act.busy ? "" : null}
                badge={rows.badge}
                compact={compact}
            />
            <span data-rendered-kickoff-hint className="text-[12px] text-muted">
                {ANSWER_HINT}
            </span>
            <ErrorLine error={act.error} attrs={{ "data-rendered-bs-error": "" }} />
        </>
    );
}

// the four lines settled: Keep talking goes back to the conductor, Hand off gives it the initiative
function Ready({ agent, s, f, compact, kickoff }: Omit<CardProps, "model"> & { kickoff: Kickoff }) {
    const act = useAction();
    const blocker = approveBlocker(f);
    const buttons = compact ? "w-full justify-center" : "flex-none";
    return (
        <div className={cn("flex gap-4", compact ? "flex-col" : "items-end")}>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="break-words font-mono text-[11px] text-muted">
                    {kickoffLine(projectOf(agent), kickoff.landing)}
                </span>
                <PaneReveal open={blocker != null} variants={composerReveal}>
                    <span data-rendered-bs-approve-reason className="block text-[12px] leading-[1.45] text-warning">
                        {blocker}
                    </span>
                </PaneReveal>
                <ErrorLine error={act.error} attrs={{ "data-rendered-bs-error": "" }} />
            </div>
            <div className={cn("flex gap-[10px]", compact ? "flex-col" : "flex-none items-center")}>
                <button
                    type="button"
                    data-rendered-bs-keep-talking
                    disabled={act.busy}
                    onClick={() =>
                        void act.run(() =>
                            sendBrainstorm(agent, { kind: "keep-talking" }, undefined, undefined, "transcript")
                        )
                    }
                    className={cn(CANVAS_BTN, buttons, "disabled:cursor-default disabled:opacity-50")}
                >
                    Keep talking
                </button>
                <button
                    type="button"
                    data-rendered-bs-handoff
                    disabled={blocker != null || act.busy}
                    title={blocker ?? undefined}
                    onClick={() => void act.run(() => handOffKickoff(agent, s))}
                    className={cn(CANVAS_PRIMARY_BTN, buttons)}
                >
                    Hand off
                </button>
            </div>
        </div>
    );
}

// folded is the Initiative tab for this kickoff showing beside the transcript: the card is then its one row
export function KickoffCard({
    agent,
    s,
    f,
    compact,
    effort,
    folded,
}: CardProps & { effort: Effort | null; folded: boolean }) {
    const kickoff = f.kickoff;
    const v = kickoffView(f);
    if (kickoff == null || v == null) {
        return null;
    }
    const status = kickoffCardStatus(v, f.working, effort?.chunks.length ?? 0);
    const link = (
        <button
            type="button"
            data-rendered-kickoff-open
            onClick={() => openWorkspaceTab(agent.id, { kind: "initiative", effortId: kickoff.effort })}
            className={OPEN_LINK}
        >
            Open initiative
            <ArrowUpRight size={11} strokeWidth={2.2} aria-hidden />
        </button>
    );
    let body: ReactNode;
    if (v.phase === "ready") {
        body = (
            <>
                <Lines lines={v.lines} compact={compact} />
                <Ready agent={agent} s={s} f={f} compact={compact} kickoff={kickoff} />
            </>
        );
    } else {
        const asked = v.lines.find((l) => l.key === v.asked);
        // every written line, a guess among them, while the conductor still asks
        const settled = v.lines.filter((l) => l.text !== "");
        const tail =
            v.phase === "asking" && f.question != null ? (
                <Asked agent={agent} f={f} label={asked?.label ?? null} compact={compact} />
            ) : f.working != null ? (
                <span data-rendered-kickoff-working className="text-[12.5px] text-ink-mid">
                    {workingLine(f.working)}
                </span>
            ) : null;
        // nothing settled and nothing being written: the head says it all
        body =
            settled.length > 0 || tail != null ? (
                <>
                    <Lines lines={settled} compact={compact} />
                    {tail}
                </>
            ) : undefined;
    }
    return (
        <div data-rendered-kickoff={folded ? "row" : v.phase}>
            <CardFrame
                agent={agent}
                s={s}
                f={f}
                asking={v.phase !== "writing"}
                chip={v.phase === "ready" && approveBlocker(f) == null ? READY_CHIP : undefined}
                icon={<FlagIcon compact={compact} />}
                kind={KICKOFF_KIND}
                subject={effort?.title ?? s.topic}
                status={
                    v.phase === "writing" ? (
                        <>
                            <span className={cn(SMALL_DOT, "mr-1.5 inline-block bg-success align-middle")} />
                            {status}
                        </>
                    ) : (
                        status
                    )
                }
                link={link}
                title={status}
                compact={compact}
                attr="data-rendered-bs-kickoff"
            >
                {folded ? undefined : body}
            </CardFrame>
        </div>
    );
}

function openKickoffFile(model: AgentsViewModel, agentId: string | undefined, path: string): void {
    if (agentId == null || !openBeside(model, agentId, { kind: "file", path, line: null })) {
        fireAndForget(() => openFileInCode(model, path));
    }
}

// the approved line of a kickoff session: where the hand off happened, with what was handed off and its record
export function KickoffHandedOffRow({
    model,
    agentId,
    kickoff,
    compact,
}: {
    model?: AgentsViewModel;
    agentId?: string;
    kickoff: Kickoff;
    compact: boolean;
}) {
    const effort = useKickoffEffort(kickoff.effort);
    const autonomy = effort?.autonomy;
    // the chunk count the hand off took, which later chunks the conductor adds do not change
    const chunks = autonomy?.baseline ?? effort?.chunks.length;
    const meta = chunks != null && kickoff.landing != null ? handedOffLine(chunks, kickoff.landing) : null;
    const file = autonomy?.kickoff;
    return (
        <div
            data-kickoff-handed-off
            className="flex flex-col overflow-hidden rounded-[10px] border border-edge-mid bg-surface font-sans"
        >
            <CardHead
                icon={<Check size={headIconSize(compact)} strokeWidth={2.4} className="text-success" aria-hidden />}
                kind="Kickoff handed off"
                subject={effort?.title ?? ""}
                compact={compact}
            >
                <span className="flex-1" />
                {meta != null ? (
                    <span data-kickoff-handed-off-line className="min-w-0 truncate text-[12px] text-muted">
                        {meta}
                    </span>
                ) : null}
                {model != null && file ? (
                    <button
                        type="button"
                        data-kickoff-handed-off-file
                        title={file}
                        onClick={() => openKickoffFile(model, agentId, file)}
                        className={cn(OPEN_LINK, "font-mono text-[11.5px]")}
                    >
                        kickoff.md
                    </button>
                ) : null}
            </CardHead>
        </div>
    );
}
