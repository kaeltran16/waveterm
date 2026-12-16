// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Rendered mode's message box (the boards' pill): the checkout's changes when it has any, the text, then attach, the
// model and permission-mode chips, the
// context ring and one button, Send or (while a turn is live and the box is empty) Stop. Attachments sit above
// the text and reach the agent as paths appended to the prompt, as an agent picked with @ (filemention.tsx) does.
// While the agent's question card is shown the line is the typed answer to its active question (answerAskText), and a !
// bash line is held, since typing into the pty would land in its picker. In ! bash mode the text runs in the agent's shell instead, and the
// tray's attachments wait for the next message. ↑ in the empty box takes back what the arc mod holds, or with nothing
// held steps through the session's typed prompts (boxrecallmodel.ts).
// With the agent's brainstorm asking (or open to pushback) the line goes to it as the pane's own answer
// (brainstormRoute). A landed /judge verdict staged on the box (judgestore.ts) rides with the next typed message, after
// its text, through JudgeSendCommand; a bash line, a routed answer or a slash command leaves it staged.

import { pushToast } from "@/app/cockpit/notificationstore";
import { composerReveal, microFade } from "@/app/element/motiontokens";
import { PopoverReveal } from "@/app/element/popoverreveal";
import { useEscapeClose } from "@/app/hook/useEscapeClose";
import { useDrawnForKeys } from "@/app/store/keybindings/usekeycontext";
import { cn, fireAndForget } from "@/util/util";
import { atom, useAtom, useAtomValue } from "jotai";
import { ArrowUp, ChevronRight, FileDiff } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
    forwardRef,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type KeyboardEvent,
    type RefObject,
} from "react";
import { canSendComposer, useAgentComposer, useComposerHandle, type AgentComposerHandle } from "./agentcomposer";
import { FilesSummary } from "./agentdetailsrail";
import { openAgentDiff } from "./agentdiffnav";
import type { ContextFacts } from "./agentrailmodel";
import type { AgentsViewModel } from "./agents";
import { sendAgentBash, sendTypedText } from "./agentsend";
import type { AgentVM } from "./agentsviewmodel";
import { AttachButton, AttachmentTray } from "./attachmenttray";
import { bashOffKey, bashOnInput, blockBashAtom } from "./bashmodemodel";
import { boxKey, promptHistory } from "./boxrecallmodel";
import { builderCheckView } from "./brainstormmodel";
import { brainstormAtom } from "./brainstormstore";
import { appendAttachments, pickFilePaths, useComposerAttachments } from "./composerattachments";
import { conductorsAtom } from "./conductorstore";
import { MIRRORED_TEXTAREA, useAgentCwd, useFileMention } from "./filemention";
import { BoxControls } from "./headercontrols";
import { carriesJudge } from "./judgemodel";
import { judgeRecordsAtom, sendWithJudge, stagedJudgeAtom, unstageJudge } from "./judgestore";
import { JudgeStagedChip } from "./judgeverdict";
import { entriesAtomFor } from "./livetranscriptatoms";
import { useCheckoutFacts, useRailGit } from "./railgit";
import {
    answersLabel,
    boxButton,
    boxEscape,
    brainstormRoute,
    composerBox,
    contextRing,
    HOST_SURFACE,
    pickerRefusal,
    sendRoutedLine,
    type BrainstormRoute,
} from "./renderedmode";
import { agentTitle } from "./runlineage";
import { ContextLine, SessionLine, useSessionLoaders, useSessionView } from "./sessionfacts";
import { sessionSection } from "./sessiontabmodel";
import { useSlashPanel } from "./slashpanel";
import { TokenUsageSection } from "./tokenusagesection";
import { openBeside, openWorkspaceTab } from "./workspacestore";

const BoxMinH = 22; // one line of 14px text
const BoxMaxShare = 0.4; // of the window: grows to here, then the textarea scrolls
const SENDS_BOTH_HINT = "Enter sends both";
// the ring's circle (r 5.5 in a 14 box): its circumference sets the dash the percent fills
const RING_R = 5.5;
const RING_C = 2 * Math.PI * RING_R;

const RING_STROKE: Record<ContextFacts["level"], string> = {
    ok: "stroke-accent",
    warn: "stroke-warning",
    hot: "stroke-error",
};
// closed, the ring's percent reads muted until the context is worth a look
const RING_TEXT: Record<ContextFacts["level"], string> = { ok: "text-muted", warn: "text-warning", hot: "text-error" };

// the popover's facts and their loaders mount only while it is open, so a closed ring keeps no 1 s clock
function SessionPopoverBody({ model, agent }: { model: AgentsViewModel; agent: AgentVM }) {
    const view = useSessionView(model, agent);
    useSessionLoaders(agent, { id: agent.id, path: agent.transcriptPath });
    return (
        <>
            <div className="flex flex-col gap-[6px]">
                <SessionLine view={view} />
                {view.context ? <ContextLine ctx={view.context} blockId={agent.blockId} /> : null}
            </div>
            <div className="border-t border-border pt-[12px]">
                <TokenUsageSection />
            </div>
        </>
    );
}

// the context ring is the session popover's button: Session, Context and Token usage, the details rail's facts for
// this view. Esc or the ring again closes it and hands focus back to the box; a click outside closes it and leaves
// focus where the click put it
function ContextRing({
    model,
    agent,
    boxRef,
}: {
    model: AgentsViewModel;
    agent: AgentVM;
    boxRef: RefObject<HTMLTextAreaElement | null>;
}) {
    const ring = contextRing(agent.usage);
    const [open, setOpen] = useState(false);
    const ringRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const close = useCallback(() => setOpen(false), []);
    useEscapeClose(open, close, boxRef);
    useEffect(() => {
        if (!open) {
            return;
        }
        const onDown = (e: PointerEvent) => {
            const t = e.target as Node | null;
            if (!panelRef.current?.contains(t) && !ringRef.current?.contains(t)) {
                close();
            }
        };
        window.addEventListener("pointerdown", onDown, true);
        return () => window.removeEventListener("pointerdown", onDown, true);
    }, [open, close]);
    const toggle = () => {
        if (open) {
            close();
            boxRef.current?.focus();
        } else {
            setOpen(true);
        }
    };
    // positioned against the box, so the popover sits above the whole composer, right-aligned
    return (
        <>
            <button
                ref={ringRef}
                type="button"
                data-context-ring
                aria-expanded={open}
                title="Session, context and token usage"
                onClick={toggle}
                className={cn(
                    "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] border px-[7px] py-[4px] text-[12px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                    open
                        ? "border-edge-strong bg-surface-hover text-secondary"
                        : cn("border-transparent hover:bg-surface-hover", RING_TEXT[ring.level])
                )}
            >
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
                    <circle cx="7" cy="7" r={RING_R} fill="none" strokeWidth="2" className="stroke-edge-strong" />
                    <circle
                        cx="7"
                        cy="7"
                        r={RING_R}
                        fill="none"
                        strokeWidth="2"
                        strokeDasharray={`${ring.arc * RING_C} ${RING_C}`}
                        transform="rotate(-90 7 7)"
                        className={RING_STROKE[ring.level]}
                    />
                </svg>
                {ring.pct != null ? `${ring.pct}%` : null}
            </button>
            <PopoverReveal
                open={open}
                origin="bottom right"
                className="absolute bottom-[calc(100%+8px)] right-0 z-10 w-[320px]"
            >
                <div
                    ref={panelRef}
                    role="dialog"
                    aria-label="Session"
                    data-session-popover
                    className="flex flex-col gap-[12px] rounded-[12px] border border-edge-mid bg-surface-raised p-[14px] shadow-popover"
                >
                    <SessionPopoverBody model={model} agent={agent} />
                </div>
            </PopoverReveal>
        </>
    );
}

// the checkout's changes as the box's first row, where the next message is decided; no row while there are none
function ChangesRow({ model, agent }: { model: AgentsViewModel; agent: AgentVM }) {
    useRailGit(agent);
    const chip = useCheckoutFacts(model, agent).chip;
    const title = chip?.title ? `${chip.title} · Open the Changes tab` : "Open the Changes tab";
    const openChanges = (e: { ctrlKey: boolean }) => {
        if (!openBeside(model, agent.id, { kind: "changes", selected: null }, e)) {
            openAgentDiff(model, agent);
        }
    };
    return (
        <AnimatePresence initial={false}>
            {chip ? (
                <motion.div
                    key="changes"
                    variants={composerReveal}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    className="overflow-hidden"
                >
                    {/* only the summary and the pill open the changes: a whole-row button caught clicks meant for
                    the box below */}
                    <div className="mb-2.5 flex w-full items-center gap-[9px] border-b border-edge-mid pb-2.5 text-ink-mid">
                        <button
                            type="button"
                            data-composer-changes-summary
                            onClick={openChanges}
                            title={title}
                            className="flex min-w-0 cursor-pointer items-center gap-[9px] rounded-[6px] hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                            <FileDiff size={13} strokeWidth={2} aria-hidden className="shrink-0" />
                            <span className="min-w-0 truncate font-mono text-[11px] font-semibold text-secondary">
                                <FilesSummary chip={chip} />
                            </span>
                        </button>
                        <span className="flex-1" />
                        <button
                            type="button"
                            data-composer-changes
                            onClick={openChanges}
                            title={title}
                            className="inline-flex shrink-0 cursor-pointer items-center gap-[3px] rounded-[6px] px-[6px] py-[2px] text-[12px] font-semibold text-accent-soft hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                            Review changes
                            <ChevronRight size={12} strokeWidth={2} aria-hidden />
                        </button>
                    </div>
                </motion.div>
            ) : null}
        </AnimatePresence>
    );
}

// ↑ / ↓ in the box (boxrecallmodel.ts)
function useBoxRecall(agentId: string, text: string, setText: (fn: (cur: string) => string) => void) {
    const entries = useAtomValue(entriesAtomFor(agentId));
    const history = useMemo(() => promptHistory(entries), [entries]);
    const [recall, setRecall] = useState<number | null>(null);
    const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
        if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) {
            return false;
        }
        const act = boxKey(e.key, { text, history, recall });
        if (act == null) {
            return false;
        }
        e.preventDefault();
        setRecall(act.recall);
        setText(() => act.text);
        return true;
    };
    return { onKeyDown };
}

// the landed verdict staged on the agent's box, if any
function useStagedJudge(agentId: string): JudgeRecord | null {
    const id = useAtomValue(stagedJudgeAtom(agentId));
    const records = useAtomValue(judgeRecordsAtom(agentId));
    return id == null ? null : (records.find((r) => r.id === id && r.verdict != null) ?? null);
}

// the agent's brainstorm route for the box, with the builder check as the pane reads it
function useBrainstormRoute(agent: AgentVM): BrainstormRoute | null {
    const s = useAtomValue(brainstormAtom(agent.id));
    const autonomy = useAtomValue(conductorsAtom)[agent.id]?.autonomy?.state;
    if (s == null) {
        return null;
    }
    const check = builderCheckView(
        agent.builderCheck,
        s.sentCheckAt,
        s.file,
        s.modifiedMs,
        agent,
        s.turnStartMs,
        s.checkTakenTs
    );
    return brainstormRoute(s, check, autonomy);
}

export const RenderedComposer = forwardRef<
    AgentComposerHandle,
    {
        model: AgentsViewModel;
        agent: AgentVM;
        hasTranscript: boolean;
        onInterrupt: () => void;
        onSubmitText?: (text: string) => void;
    }
>(function RenderedComposer({ model, agent, hasTranscript, onInterrupt, onSubmitText }, ref) {
    const blockId = agent.blockId;
    const [bash, setBash] = useAtom(useMemo(() => (blockId != null ? blockBashAtom(blockId) : atom(false)), [blockId]));
    const askQi = useAtomValue(model.answerTabAtom)[agent.id] ?? 0;
    const box = composerBox(
        agent,
        hasTranscript,
        bash,
        useBrainstormRoute(agent),
        askQi,
        agentTitle(useAtomValue(model.lineageAtom), agent)
    );
    const route = box.route;
    const { attachments, addPaths, remove, retry, onPaste, clear } = useComposerAttachments(blockId);
    const staged = useStagedJudge(agent.id);
    // the staged verdict goes after the typed text, as one message; a failure keeps both the text and the stage. A
    // slash command goes alone and leaves the verdict staged
    const deliver =
        route != null
            ? (_: string, t: string) => sendRoutedLine(agent, route, t)
            : staged != null
              ? (b: string, t: string) =>
                    carriesJudge(t) ? sendWithJudge(agent.id, b, staged.id, t) : sendTypedText(b, t)
              : sendTypedText;
    const focusHost = () => taRef.current?.closest<HTMLElement>(HOST_SURFACE)?.focus({ preventScroll: true });
    // in the zoom a send hands the keyboard back to the transcript, so the next Esc returns to the board instead of
    // stopping the agent just answered. As the send starts, not as it lands: an Esc in between would stop it too
    const handBack = () => {
        const composer = taRef.current?.closest("[data-composer-box]");
        if (composer?.closest("[data-cockpit-zoom-center]") && composer.contains(document.activeElement)) {
            focusHost();
        }
    };
    // a bare session command opens the Session tab instead of the TUI's dialog; resolving clears the box as a send does
    const sendOrOpen = (b: string, t: string): Promise<void> => {
        const refusal = pickerRefusal(box, t, agent.agent);
        if (refusal != null) {
            // nothing goes out, so the keyboard stays with the text
            return Promise.reject(new Error(refusal));
        }
        handBack();
        const section = sessionSection(t, agent.agent);
        if (section == null) {
            return deliver(b, t);
        }
        openWorkspaceTab(agent.id, { kind: "session", section });
        return Promise.resolve();
    };
    // bash mode sends the bare command (no attachment paths, no picker flip) and keeps the tray for the next message.
    // A line the brainstorm routes goes as the pane's own answer, its attachments' paths appended as a prompt's are
    const { text, setText, taRef, send, onKeyDown } = useAgentComposer({
        blockId,
        minH: BoxMinH,
        maxH: Math.round(window.innerHeight * BoxMaxShare),
        // idle, Esc hands the keyboard to the surface the box sits on, where the surface's keys work
        onEscape: boxEscape(box, onInterrupt, focusHost),
        ...(bash
            ? {
                  send: (b: string, t: string) => {
                      handBack();
                      return sendAgentBash(b, t);
                  },
                  onSent: () => setBash(false),
              }
            : box.askAnswer
              ? {
                    // the answer is the text alone: the tray's attachments wait for the next message
                    send: (_: string, t: string) => {
                        handBack();
                        model.answerAskText(agent.id, askQi, t);
                        return Promise.resolve();
                    },
                    compose: (t: string) => mention.compose(t),
                    onSent: () => mention.clear(),
                }
              : {
                    send: sendOrOpen,
                    onSubmitText,
                    compose: (t: string) => appendAttachments(mention.compose(t), attachments),
                    // only what this send carried leaves the box: a chip or pick added while it was in flight stays
                    onSent: () => {
                        clear(attachments.map((a) => a.id));
                        mention.clear();
                    },
                    attachments,
                }),
    });
    useComposerHandle(ref, setText, taRef);
    // the footer's i chip reads whether this box is drawn: the box can mount or leave after its agent's arrival
    useDrawnForKeys();
    const recall = useBoxRecall(agent.id, text, setText);
    // before the mention hook: its pick moves the caret in a layout effect the mention hook then reads
    const slash = useSlashPanel({ text, setText, taRef, blockId, harness: agent.agent, off: bash });
    const cwd = useAgentCwd(agent.transcriptPath, blockId);
    const mention = useFileMention({ agent, text, setText, taRef, cwd, off: bash });
    const canSend = !box.askBlocks && canSendComposer(text, blockId, bash || box.askAnswer ? [] : attachments);
    const onChange = (next: string) => {
        const on = bash ? null : bashOnInput(text, next);
        if (on != null) {
            setBash(true);
        }
        setText(on?.text ?? next);
    };
    const pickFiles = () =>
        fireAndForget(async () => {
            try {
                const paths = await pickFilePaths();
                if (paths.length > 0) {
                    addPaths(paths);
                }
            } catch (e) {
                pushToast({ title: "Could not open the file picker", message: String(e), level: "error" });
            }
        });
    const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        // the panels' keys first: their Esc closes them and must not reach onKeyDown's interrupt
        if (slash.onKeyDown(e) || mention.onKeyDown(e)) {
            return;
        }
        // in bash mode Esc leaves the mode instead of interrupting; the Stop button still interrupts
        if (bash && bashOffKey(e.key, text, slash.open || mention.open)) {
            e.preventDefault();
            setBash(false);
            return;
        }
        if (!bash && recall.onKeyDown(e)) {
            return;
        }
        if (box.askBlocks && e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            return;
        }
        onKeyDown(e);
    };
    const filled = text !== "" || (!bash && attachments.length > 0);
    const button = boxButton(box, filled);
    const answers = answersLabel(box, filled);
    const carries = text.trim() === "" || carriesJudge(text);
    const hint = box.hint ?? (staged != null && !bash && route == null && carries ? SENDS_BOTH_HINT : null);
    return (
        <div
            data-composer-box
            data-bash-mode={bash ? "" : undefined}
            data-composer-route={route?.kind}
            className={cn(
                "relative rounded-[14px] border border-edge-strong bg-surface-raised pb-2.5 pl-3.5 pr-3 pt-3 focus-within:border-accent/60",
                // quieter than focus, so a kept draft does not read as holding the keyboard
                filled && "border-accent/30",
                answers != null && "border-warning focus-within:border-warning",
                bash && "border-accent focus-within:border-accent"
            )}
        >
            {slash.panel}
            {mention.panel}
            <ChangesRow model={model} agent={agent} />
            {box.askBlocks ? (
                <div data-composer-notice className="flex items-center gap-[7px] pb-2 text-[12px] text-muted">
                    <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-warning" />
                    {box.notice}
                </div>
            ) : null}
            <AnimatePresence initial={false}>
                {staged?.verdict != null ? (
                    <motion.div
                        key="judge"
                        variants={composerReveal}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        className="overflow-hidden"
                    >
                        <div className="pb-2.5">
                            <JudgeStagedChip verdict={staged.verdict} onRemove={() => unstageJudge(agent.id)} />
                        </div>
                    </motion.div>
                ) : null}
            </AnimatePresence>
            {attachments.length > 0 ? (
                <div className="pb-2.5">
                    <AttachmentTray items={attachments} onRemove={remove} onRetry={retry} />
                </div>
            ) : null}
            {/* the textarea inherits this face, so the pill mirror behind it wraps the text the same way */}
            <div className={cn("relative text-[14px] leading-[1.55] text-foreground", bash && "flex gap-2 font-mono")}>
                {bash ? (
                    <span data-bash-label className="shrink-0 text-accent">
                        ! Bash
                    </span>
                ) : null}
                {mention.backdrop}
                <textarea
                    ref={taRef}
                    rows={1}
                    value={text}
                    onChange={(e) => onChange(e.target.value)}
                    onKeyDown={keyDown}
                    onSelect={(e) => {
                        slash.onCaret();
                        mention.onCaret();
                    }}
                    onPaste={bash ? undefined : onPaste}
                    placeholder={box.placeholder}
                    className={cn(
                        "relative block w-full min-w-0 resize-none overflow-y-auto bg-transparent pb-3.5 outline-none placeholder:text-muted",
                        mention.backdrop != null && MIRRORED_TEXTAREA
                    )}
                />
            </div>
            <div className="flex items-center gap-2">
                {bash ? null : <AttachButton onClick={pickFiles} />}
                {blockId != null ? <BoxControls agent={agent} /> : null}
                <AnimatePresence initial={false}>
                    {answers != null ? (
                        <motion.span
                            key="answers"
                            data-composer-answers
                            variants={microFade}
                            initial="initial"
                            animate="animate"
                            exit="exit"
                            className="shrink-0 whitespace-nowrap text-[12px] text-warning"
                        >
                            {answers}
                        </motion.span>
                    ) : null}
                </AnimatePresence>
                <AnimatePresence initial={false}>
                    {hint != null ? (
                        <motion.span
                            key="hint"
                            data-composer-hint
                            title={hint}
                            variants={composerReveal}
                            initial="initial"
                            animate="animate"
                            exit="exit"
                            className="min-w-0 overflow-hidden truncate text-[12px] text-muted"
                        >
                            {hint}
                        </motion.span>
                    ) : null}
                </AnimatePresence>
                <span className="flex-1" />
                <ContextRing model={model} agent={agent} boxRef={taRef} />
                {button === "stop" ? (
                    <button
                        type="button"
                        data-composer-interrupt
                        aria-label="Interrupt (Esc)"
                        title="Interrupt (Esc)"
                        onClick={onInterrupt}
                        className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded border border-edge-strong bg-surface-hover hover:bg-edge-mid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                        <span aria-hidden className="h-2.5 w-2.5 rounded-[2px] bg-foreground" />
                    </button>
                ) : (
                    <button
                        type="button"
                        data-composer-send
                        aria-label={box.sendLabel}
                        title={box.sendLabel}
                        onClick={send}
                        disabled={!canSend}
                        className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded bg-accent text-background shadow-inset-highlight hover:bg-accenthover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:border disabled:border-edge-strong disabled:bg-surface-hover disabled:text-muted disabled:shadow-none"
                    >
                        <ArrowUp size={15} strokeWidth={2.6} aria-hidden />
                    </button>
                )}
            </div>
        </div>
    );
});
