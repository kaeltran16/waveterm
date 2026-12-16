// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The kickoff in the workspace pane's Initiative tab (boards R1, S1-S6): the four lines the conductor is held to, the
// asked one opened as its question, the conductor's working line, and the Hand off footer; and, once handed off, the
// Held to fold. Every line, question and send is the conductor's brainstorm's own (kickoffmodel.ts, brainstormsend.ts).

import { useChangeFlash } from "@/app/element/motionhooks";
import { changeFlashClass, composerReveal, turnTransition } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { TickNumber } from "@/app/element/ticknumber";
import { ViewSwap } from "@/app/element/viewswap";
import { cn } from "@/util/util";
import type { Atom } from "jotai";
import { Check, ChevronRight } from "lucide-react";
import { useState } from "react";
import type { AgentVM } from "./agentsviewmodel";
import { approveBlocker, type BrainstormFile, type BrainstormQuestion, type PartPick } from "./brainstormmodel";
import { handOffKickoff, pickPart, sendBrainstorm } from "./brainstormsend";
import { shownPicks, type BrainstormState } from "./brainstormstore";
import { ErrorLine, FIELD, onEnter, PART_BTN, PickButton, useWorkingTurn, type useAction } from "./brainstormui";
import { CANVAS_BTN, CANVAS_PRIMARY_BTN } from "./canvaspane";
import { workingLine, type KickoffLine, type KickoffView } from "./kickoffmodel";
import { questionRows } from "./renderedbsquestionmodel";
import type { KickoffFooter as Footer, HeldTo } from "./workspaceinitiativemodel";

export type KickoffAction = ReturnType<typeof useAction>;

const RECORD_HEAD = "What the conductor is held to";
const NARROW_HEAD = "Held to";
const HANDOFF_TITLE = "Hand off to the conductor";
const HANDOFF_NOTE =
    "Hand off saves these four lines as the kickoff file. The conductor, the judge and every worker weigh their calls against it.";
const OWN_WORDS = "Or say it in your own words";
const KICKOFF_FILE = "kickoff.md";
const GUESS_NOTE = "The conductor’s guess";
const CHANGED_NOTE = "The conductor changed yours";

// a line's label and text side by side, stacked under the tab's 420px breakpoint (S5)
const LINE_ROW =
    "grid grid-cols-[92px_minmax(0,1fr)] gap-3 border-b border-edge-faint px-[14px] last:border-b-0 @max-[420px]:flex @max-[420px]:flex-col @max-[420px]:gap-[2px] @max-[420px]:px-3";
const LINE_LABEL = "flex items-center gap-[6px] text-[12px] font-semibold";
const DOT = "h-[6px] w-[6px] flex-none rounded-full";

export function KickoffRecord({
    agent,
    s,
    f,
    view,
    act,
    whatsLeft,
    nowAtom,
}: {
    agent: AgentVM;
    s: BrainstormState;
    f: BrainstormFile;
    view: KickoffView;
    act: KickoffAction;
    whatsLeft: string | null;
    nowAtom: Atom<number>;
}) {
    const ready = view.phase === "ready";
    const total = view.lines.length;
    // the green "All settled" is the ready state's, and a guess left to confirm keeps it from being ready
    const allSettled = ready && view.settled === total;
    const locked = act.busy || f.working != null;
    return (
        <section
            aria-label="Kickoff"
            data-kickoff-record={view.phase}
            className="flex flex-col rounded-[9px] border border-border bg-surface"
        >
            <div className="flex flex-col gap-[2px] border-b border-border px-[14px] py-[9px] @max-[420px]:px-3 @max-[420px]:py-2">
                <div className="flex items-baseline gap-2">
                    <span data-kickoff-head className="text-[12.5px] font-semibold text-secondary">
                        <span className="@max-[420px]:hidden">{RECORD_HEAD}</span>
                        <span className="hidden @max-[420px]:inline">{NARROW_HEAD}</span>
                    </span>
                    <span className="flex-1" />
                    {allSettled ? (
                        <span data-kickoff-settled className="flex items-center gap-[5px] text-[12px] text-success">
                            <Check size={11} strokeWidth={2.6} aria-hidden />
                            All {total} settled
                        </span>
                    ) : (
                        <span data-kickoff-settled className="flex items-baseline gap-[3px] text-[12px] text-muted">
                            <TickNumber value={view.settled} />
                            <span>of {total} settled</span>
                        </span>
                    )}
                </div>
                {whatsLeft != null ? (
                    <span data-kickoff-whats-left className="text-[12px] text-muted">
                        {whatsLeft}
                    </span>
                ) : null}
            </div>
            {view.lines.map((l) =>
                l.state === "asked" && f.question != null ? (
                    <AskedLine key={l.key} agent={agent} line={l} q={f.question} act={act} />
                ) : l.state === "guess" || l.state === "changed" ? (
                    <GuessRow key={l.key} agent={agent} s={s} line={l} act={act} locked={locked} />
                ) : (
                    <LineRow key={l.key} line={l} ready={ready} />
                )
            )}
            {/* a question naming no line once every line is settled still waits on you */}
            {view.phase === "asking" && view.asked == null && f.question != null ? (
                <AskedLine agent={agent} line={null} q={f.question} act={act} />
            ) : null}
            {view.phase === "writing" && f.working != null ? (
                <WorkingRow agent={agent} s={s} working={f.working} nowAtom={nowAtom} />
            ) : null}
        </section>
    );
}

function LineRow({ line, ready }: { line: KickoffLine; ready: boolean }) {
    // a line just settled washes once (moment 14); mounting settled is not a change
    const changed = useChangeFlash(line.state);
    const washing = changed && line.state === "settled";
    const settled = line.state === "settled";
    return (
        <div
            data-kickoff-line={line.key}
            data-kickoff-line-state={line.state}
            data-kickoff-wash={washing ? "" : undefined}
            className={cn(LINE_ROW, ready ? "items-baseline py-[9px]" : "py-2", washing && changeFlashClass)}
        >
            <span className={cn(LINE_LABEL, settled ? "text-ink-mid" : "text-muted")}>
                {settled && !ready ? (
                    <Check size={11} strokeWidth={2.6} aria-label="Settled" className="flex-none text-success" />
                ) : null}
                {line.label}
            </span>
            <span
                data-kickoff-line-text
                className={cn(
                    "min-w-0 break-words leading-[1.5]",
                    settled ? "text-ink-hi" : "text-muted",
                    ready ? "text-[13.5px]" : "text-[13px]"
                )}
            >
                {settled ? line.text : line.note}
            </span>
        </div>
    );
}

// a line the conductor wrote for you (or rewrote from yours): it settles once you confirm or keep it, which is what
// Hand off waits on. The picks and the edit are the brainstorm pane's own, so the conductor reads them the same way
function GuessRow({
    agent,
    s,
    line,
    act,
    locked,
}: {
    agent: AgentVM;
    s: BrainstormState;
    line: KickoffLine;
    act: KickoffAction;
    locked: boolean;
}) {
    const [draft, setDraft] = useState<string | null>(null);
    const picked = shownPicks(s)[line.key];
    const pick = (label: string, p: PartPick, quiet = false) => (
        <PickButton
            label={label}
            pressed={picked === p}
            dimmed={picked != null}
            className={cn(PART_BTN, quiet && "text-secondary")}
            disabled={locked}
            onClick={() => void act.run(() => pickPart(agent, line.key, p))}
        />
    );
    const sendEdit = () => {
        if (draft == null || draft.trim() === "" || locked) {
            return;
        }
        void act
            .run(() => sendBrainstorm(agent, { kind: "edit", part: line.key, text: draft }))
            .then((ok) => ok && setDraft(null));
    };
    const changed = line.state === "changed";
    return (
        <div data-kickoff-line={line.key} data-kickoff-line-state={line.state} className={cn(LINE_ROW, "py-2")}>
            <span className={cn(LINE_LABEL, "text-ink-mid")}>{line.label}</span>
            <div className="flex min-w-0 flex-col gap-[6px]">
                <span data-kickoff-line-text className="min-w-0 break-words text-[13px] leading-[1.5] text-ink-hi">
                    {line.text}
                </span>
                {draft != null ? (
                    <textarea
                        data-kickoff-edit
                        aria-label={`Edit ${line.label}`}
                        autoFocus
                        rows={2}
                        value={draft}
                        disabled={locked}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "Escape") {
                                e.preventDefault();
                                e.stopPropagation();
                                setDraft(null);
                                return;
                            }
                            onEnter(e, sendEdit);
                        }}
                        className={cn(FIELD, "border-edge-mid px-3 py-2 disabled:opacity-50")}
                    />
                ) : (
                    <div className="flex flex-wrap items-center gap-[8px]">
                        <span data-kickoff-guess className="text-[12px] text-muted">
                            {changed ? CHANGED_NOTE : GUESS_NOTE}
                        </span>
                        <span className="flex-1" />
                        {changed ? (
                            <>
                                {pick("Keep the change", "keep")}
                                {pick("Put mine back", "restore", true)}
                            </>
                        ) : (
                            <>
                                {pick("That’s right", "confirm")}
                                <button
                                    type="button"
                                    data-kickoff-edit-open
                                    disabled={locked}
                                    onClick={() => setDraft(line.text)}
                                    className={cn(PART_BTN, "text-secondary")}
                                >
                                    Edit
                                </button>
                            </>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

// the asked line opened as its question (no line: a question past the four lines): its why, its numbered answers with
// the conductor's pick and each one's reasons, and a box for your own words (none for where it lands, which is one of
// two). A new question trades in place (moment 10)
function AskedLine({
    agent,
    line,
    q,
    act,
}: {
    agent: AgentVM;
    line: KickoffLine | null;
    q: BrainstormQuestion;
    act: KickoffAction;
}) {
    const [draft, setDraft] = useState("");
    const rows = questionRows(q, false, true);
    const answer = (text: string) => act.run(() => sendBrainstorm(agent, { kind: "answer", text }));
    const sendDraft = () => {
        if (draft.trim() === "" || act.busy) {
            return;
        }
        void answer(draft).then((ok) => ok && setDraft(""));
    };
    return (
        <div
            data-kickoff-line={line?.key}
            data-kickoff-line-state="asked"
            className="flex flex-col gap-[10px] border-b border-edge-faint bg-surface-raised px-[14px] py-3 last:rounded-b-[9px] last:border-b-0 @max-[420px]:gap-[9px] @max-[420px]:px-3 @max-[420px]:py-[10px]"
        >
            {line != null ? (
                <span className={cn(LINE_LABEL, "text-warning")}>
                    <span aria-hidden className={cn(DOT, "bg-warning")} />
                    {line.label}
                </span>
            ) : null}
            <ViewSwap swapKey={`q:${q.n}`} className="flex flex-col gap-[10px] @max-[420px]:gap-[9px]">
                <span
                    data-kickoff-q
                    className="whitespace-pre-line text-[17px] font-semibold leading-[1.35] text-primary @max-[420px]:text-[16px]"
                >
                    {q.text}
                </span>
                {q.why ? (
                    <span data-kickoff-q-why className="text-[12.5px] leading-[1.5] text-ink-mid">
                        {q.why}
                    </span>
                ) : null}
                {rows.options.length > 0 ? (
                    <div role="group" aria-label="Answers" className="flex flex-col gap-[6px]">
                        {rows.options.map((o, i) => {
                            const pick = rows.badge(i);
                            return (
                                <div
                                    key={i}
                                    data-kickoff-option-row={i}
                                    className={cn(
                                        "flex flex-col rounded-[8px] border",
                                        pick != null ? "border-accent/55 bg-accent/8" : "border-edge-mid bg-background",
                                        !act.busy && "has-[>button:hover]:border-edge-strong"
                                    )}
                                >
                                    <button
                                        type="button"
                                        data-kickoff-option={i}
                                        disabled={act.busy}
                                        onClick={() => void answer(o.label)}
                                        className="flex cursor-pointer flex-wrap items-start gap-x-[10px] gap-y-[2px] rounded-[8px] border-0 bg-transparent px-3 py-2 text-left text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default disabled:opacity-50 @max-[420px]:px-[11px]"
                                    >
                                        <span className="flex-none font-mono text-[12px] leading-[19px] text-ink-mid">
                                            {i + 1}
                                        </span>
                                        <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
                                            <span data-kickoff-option-label className="text-[13.5px] font-semibold">
                                                {o.label}
                                            </span>
                                            {o.detail ? (
                                                <span
                                                    data-kickoff-option-detail
                                                    className="whitespace-pre-wrap text-[12.5px] text-ink-mid"
                                                >
                                                    {o.detail}
                                                </span>
                                            ) : null}
                                        </span>
                                        {pick != null ? (
                                            <span
                                                data-kickoff-pick
                                                className="flex-none text-[11.5px] font-semibold leading-[19px] text-accent-soft @max-[420px]:basis-full @max-[420px]:pl-[22px]"
                                            >
                                                {pick}
                                            </span>
                                        ) : null}
                                    </button>
                                    {o.pros != null || o.cons != null ? <Reasons pros={o.pros} cons={o.cons} /> : null}
                                </div>
                            );
                        })}
                    </div>
                ) : null}
                {line?.key !== "landing" ? (
                    <textarea
                        data-kickoff-own
                        aria-label="Your answer"
                        rows={1}
                        value={draft}
                        disabled={act.busy}
                        placeholder={OWN_WORDS}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => onEnter(e, sendDraft)}
                        className={cn(FIELD, "border-edge-mid px-3 py-2 disabled:opacity-50")}
                    />
                ) : null}
            </ViewSwap>
        </div>
    );
}

function Reasons({ pros, cons }: { pros: string[] | undefined; cons: string[] | undefined }) {
    return (
        <div
            data-kickoff-reasons
            className="flex flex-col gap-[3px] pb-[9px] pl-[34px] pr-3 text-[12.5px] leading-[1.45] text-secondary"
        >
            {(pros ?? []).map((t, i) => (
                <span key={`p${i}`}>
                    <span className="text-success">+</span> {t}
                </span>
            ))}
            {(cons ?? []).map((t, i) => (
                <span key={`c${i}`}>
                    <span className="text-error">−</span> {t}
                </span>
            ))}
        </div>
    );
}

// what the conductor is doing between questions: its working line, how long the turn has run, and its latest step;
// only this re-renders each tick
function WorkingRow({
    agent,
    s,
    working,
    nowAtom,
}: {
    agent: AgentVM;
    s: BrainstormState;
    working: string;
    nowAtom: Atom<number>;
}) {
    const turn = useWorkingTurn(agent, s, nowAtom);
    return (
        <div
            data-kickoff-working
            aria-live="polite"
            className="flex flex-col gap-1 px-[14px] py-[10px] @max-[420px]:px-3"
        >
            <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
                <span aria-hidden className={cn(DOT, "pulse-dot bg-success")} />
                <span data-kickoff-working-line className="min-w-0 font-semibold text-secondary">
                    {workingLine(working)}
                </span>
                <span className="flex-1" />
                {turn?.elapsed != null ? (
                    <span data-kickoff-working-elapsed className="flex-none font-mono text-[11px] text-muted">
                        {turn.elapsed}
                    </span>
                ) : null}
            </div>
            {turn?.step != null ? (
                <span
                    data-kickoff-working-step
                    title={`${turn.step.verb} ${turn.step.target}`}
                    className="truncate pl-[14px] font-mono text-[11.5px] text-muted"
                >
                    {turn.step.verb} {turn.step.target}
                </span>
            ) : null}
        </div>
    );
}

export function KickoffNote() {
    return (
        <span data-kickoff-handoff-note className="flex-none text-[12px] leading-[1.5] text-muted">
            {HANDOFF_NOTE}
        </span>
    );
}

// Hand off opens once the four lines are settled; Keep talking reveals with it (moment 6). The footer's error line is
// the tab's shared one, so an answer that did not send and a refused Hand off (which nudges, moment 13) read here
export function KickoffFooter({
    agent,
    s,
    footer,
    act,
}: {
    agent: AgentVM;
    s: BrainstormState;
    footer: Footer;
    act: KickoffAction;
}) {
    const blocker = s.file != null ? approveBlocker(s.file) : null;
    // ready but shut (a guess to confirm, the conductor still writing): the reason is the line, not only a tooltip
    const held = footer.ready && blocker != null;
    const warn = held || footer.warn;
    return (
        <footer
            data-kickoff-footer={footer.ready ? "ready" : "open"}
            className="flex flex-none items-center gap-3 border-t border-border bg-surface px-[18px] py-[11px] @max-[420px]:flex-wrap @max-[420px]:gap-x-3 @max-[420px]:gap-y-2 @max-[420px]:px-[14px] @max-[420px]:py-[10px]"
        >
            <div className="flex min-w-0 flex-1 flex-col gap-[2px] @max-[420px]:basis-[180px]">
                <span className="text-[13px] font-semibold text-primary">{HANDOFF_TITLE}</span>
                <span
                    data-kickoff-footer-line
                    data-warn={warn ? "" : undefined}
                    className={cn(
                        "break-words",
                        footer.ready && !held
                            ? "font-mono text-[11px] text-muted"
                            : cn("text-[12px]", warn ? "text-warning" : "text-muted")
                    )}
                >
                    {held ? blocker : footer.line}
                </span>
                <ErrorLine error={act.error} attrs={{ "data-kickoff-error": "" }} />
            </div>
            <PaneReveal open={footer.ready} variants={composerReveal} className="flex-none">
                <button
                    type="button"
                    data-kickoff-keep-talking
                    disabled={act.busy}
                    onClick={() => void act.run(() => sendBrainstorm(agent, { kind: "keep-talking" }))}
                    className={cn(CANVAS_BTN, "disabled:cursor-default disabled:opacity-50")}
                >
                    Keep talking
                </button>
            </PaneReveal>
            <button
                type="button"
                data-kickoff-handoff
                disabled={!footer.ready || blocker != null || act.busy}
                title={footer.ready ? (blocker ?? undefined) : footer.line}
                onClick={() => void act.run(() => handOffKickoff(agent, s))}
                className={cn(CANVAS_PRIMARY_BTN, "ml-auto flex-none")}
            >
                Hand off
            </button>
        </footer>
    );
}

// S4: what the conductor was handed, folded to its done line; it opens to all four lines (PaneReveal, moment 6), and
// kickoff.md opens the file the agents read
export function HeldToFold({ held, onOpenFile }: { held: HeldTo; onOpenFile: (path: string) => void }) {
    const [open, setOpen] = useState(false);
    return (
        <div data-kickoff-held className="flex-none rounded-[9px] border border-border bg-surface">
            <div className="flex items-center gap-2 px-[14px] py-[9px] @max-[420px]:px-3">
                <button
                    type="button"
                    data-kickoff-held-toggle
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left"
                >
                    <ChevronRight
                        size={10}
                        strokeWidth={2.4}
                        aria-hidden
                        style={turnTransition}
                        className={cn(
                            "flex-none text-muted transition-transform motion-reduce:transition-none",
                            open && "rotate-90"
                        )}
                    />
                    <span className="flex-none text-[12.5px] font-semibold text-secondary">{NARROW_HEAD}</span>
                    <span data-kickoff-held-lead className="min-w-0 flex-1 truncate text-[12.5px] text-ink-mid">
                        {held.lead}
                    </span>
                </button>
                {held.kickoff != null ? (
                    <button
                        type="button"
                        data-kickoff-file
                        title={held.kickoff}
                        onClick={() => onOpenFile(held.kickoff!)}
                        className="flex-none cursor-pointer border-0 bg-transparent p-0 font-mono text-[11px] text-accent-soft hover:underline"
                    >
                        {KICKOFF_FILE}
                    </button>
                ) : null}
            </div>
            <PaneReveal open={open}>
                <div data-kickoff-held-lines className="flex flex-col border-t border-edge-faint">
                    {held.lines.map((l) => (
                        <div key={l.label} data-kickoff-held-line={l.label} className={cn(LINE_ROW, "py-2")}>
                            <span className={cn(LINE_LABEL, "text-ink-mid")}>{l.label}</span>
                            <span className="min-w-0 break-words text-[13px] leading-[1.5] text-ink-hi">{l.text}</span>
                        </div>
                    ))}
                </div>
            </PaneReveal>
        </div>
    );
}
