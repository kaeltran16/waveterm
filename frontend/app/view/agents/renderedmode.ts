// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Terminal | Rendered: two views of one claude or pi process in the Agent surface center. Every agent opens in the
// view the Settings default names (one canRender refuses shows the terminal); a toggle overrides it for that agent
// until restart. A picker command sent from the rendered composer flips the agent to the terminal until its next prompt
// boundary, since the picker only exists in the TUI.

import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom, type WritableAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { contextLevel } from "./agentrailmodel";
import { hasAnswerableAsk, turnOpen, type AgentVM } from "./agentsviewmodel";
import {
    brainstormPhase,
    confirmableGuesses,
    judgeWait,
    lineBox,
    shownFile,
    type BuilderCheckView,
} from "./brainstormmodel";
import { sendBrainstorm, typedPromptIO, type PromptIO } from "./brainstormsend";
import type { BrainstormState } from "./brainstormstore";
import { isFinalStageId } from "./finalstage";
import { AUTONOMY_KICKOFF } from "./kickoffmodel";
import { isPiPickerCommand, PI_HARNESS } from "./picommands";
import { isEndedWorkerId } from "./runlineage";
import { runtimeMeta } from "./runtimemeta";
import { sessionSection } from "./sessiontabmodel";

export type ViewMode = "terminal" | "rendered";

export const DEFAULT_VIEW_MODE: ViewMode = "rendered";

// what a field hands the keyboard to when Esc leaves it: the Agent surface's wrapper, or the Cockpit's container in
// its zoom
export const HOST_SURFACE = "[data-cockpit-surface-wrap], [data-cockpit-surface]";

// getOnInit: toggleViewMode reads it outside React, before anything has mounted the atom
export const defaultViewModeAtom = atomWithStorage<ViewMode>("agent.view.default", DEFAULT_VIEW_MODE, undefined, {
    getOnInit: true,
}) as PrimitiveAtom<ViewMode>;

type ViewModeAtom = WritableAtom<ViewMode, [ViewMode], void>;

const viewModeAtoms = new Map<string, ViewModeAtom>();
const pickerFlipAtoms = new Map<string, PrimitiveAtom<number | null>>();

// the agent's toggled view, else the Settings default, so changing the default moves every untoggled agent
export function viewModeAtom(agentId: string): ViewModeAtom {
    let a = viewModeAtoms.get(agentId);
    if (a == null) {
        const chosen = atom(null) as PrimitiveAtom<ViewMode | null>;
        a = atom(
            (get) => get(chosen) ?? get(defaultViewModeAtom),
            (_get, set, mode: ViewMode) => set(chosen, mode)
        );
        viewModeAtoms.set(agentId, a);
    }
    return a;
}

// when a picker command was sent from the composer (Date.now()); null when no picker holds the terminal
export function pickerFlipAtom(agentId: string): PrimitiveAtom<number | null> {
    let a = pickerFlipAtoms.get(agentId);
    if (a == null) {
        a = atom(null) as PrimitiveAtom<number | null>;
        pickerFlipAtoms.set(agentId, a);
    }
    return a;
}

export function effectiveViewMode(mode: ViewMode, flipTs: number | null): ViewMode {
    return flipTs != null ? "terminal" : mode;
}

// the rendered view shows an asking agent's choices as a card in its column, so the question is answered there
export function askDocked(agent: AgentVM): boolean {
    return agent.state === "asking" && hasAnswerableAsk(agent);
}

// what a line typed in the box answers in the agent's brainstorm: the talk question open, the builder's question
// open, or (no question open) the brainstorm itself, as pushback or a question back. hint: the box says so, unless
// the talk phase's design card already says what it waits on (a guess to confirm)
export type BrainstormRoute = { kind: "talk"; n: number } | { kind: "builder" } | { kind: "line"; hint: boolean };

// null while the pane's view is working (a sent line not yet taken included), once a run started, once a kickoff's
// initiative moved on from it (autonomy: brainstormWaitOf's), or with no brainstorm: the box is then the normal one.
// The judge's wait routes to its question, since an answer stops it
export function brainstormRoute(
    s: BrainstormState | null,
    check: BuilderCheckView,
    autonomy?: string
): BrainstormRoute | null {
    if (s == null || s.removed || s.file == null) {
        return null;
    }
    // a handed-off kickoff's file stays done and open, so a line routed to it would go to a brainstorm that is over:
    // the conductor never answers it, and the next line, sent while that one reads as pending, is the one it gets
    if (s.file.kickoff != null && autonomy != null && autonomy !== AUTONOMY_KICKOFF) {
        return null;
    }
    const f = shownFile(s.file, s.sent, s.judging === true);
    if (f.run != null) {
        return null;
    }
    if (f.question != null && (f.working == null || judgeWait(f, s.sent != null))) {
        return { kind: "talk", n: f.question.n };
    }
    if (f.working != null) {
        return null;
    }
    if (f.check?.yours.some((y) => y.a == null)) {
        return { kind: "builder" };
    }
    if (lineBox(f, check.kind === "pending") !== "open") {
        return null;
    }
    return { kind: "line", hint: !(brainstormPhase(f) === "talk" && confirmableGuesses(f) > 0) };
}

export type ComposerBox = {
    kind: "new" | "idle" | "working";
    placeholder: string;
    // while the ask card is shown, a sent line is the typed answer to its active question rather than a prompt
    askAnswer: boolean;
    // a ! bash line typed into the pty while the agent's question picker is open would land in the picker, so Run waits
    askBlocks: boolean;
    // the line above the box while askBlocks holds; null otherwise
    notice: string | null;
    // a turn is in progress (working, or held on a question), so an empty box offers Stop
    live: boolean;
    // the Send button's aria-label and title
    sendLabel: "Send" | "Steer" | "Run";
    // where a sent line goes in the brainstorm; null sends it as a normal prompt
    route: BrainstormRoute | null;
    // what a filled box answers (answersLabel)
    answers: string | null;
    hint: string | null;
};

export const BASH_PLACEHOLDER = "Run a shell command; its output joins the transcript";
const LINE_HINT = "No question open · your line reaches the brainstorm as pushback or a question back";
// a resumed session is named by its whole first prompt, which wraps the placeholder out of the one-line box
const PLACEHOLDER_NAME_MAX = 32;

function placeholderName(name: string): string {
    return name.length > PLACEHOLDER_NAME_MAX ? `${name.slice(0, PLACEHOLDER_NAME_MAX).trimEnd()}…` : name;
}

// who asked, in the box's notice: Claude's wording stays as it was
function askerName(agent: AgentVM): string {
    return agent.agent === PI_HARNESS ? runtimeMeta(PI_HARNESS).label : "Claude";
}

// the question a line answers while the ask card is shown: a batch names its active tab
function askTarget(agent: AgentVM, askQi: number): string {
    const qs = agent.ask?.questions ?? [];
    if (qs.length <= 1) {
        return `${askerName(agent)}'s question`;
    }
    const qi = Math.max(0, Math.min(askQi, qs.length - 1));
    return qs[qi].header || `question ${qi + 1}`;
}

function routePlaceholder(route: BrainstormRoute | null): string | null {
    if (route?.kind === "talk") {
        return `Answer question ${route.n} in your own words, or push back`;
    }
    return route?.kind === "builder" ? "Answer the builder's question in your own words, or push back" : null;
}

function routeAnswers(route: BrainstormRoute | null): string | null {
    if (route?.kind === "talk") {
        return `Answers question ${route.n}`;
    }
    return route?.kind === "builder" ? "Answers the builder's question" : null;
}

// the message box's state from the agent's: which placeholder, whether Send is held, whether a turn can be stopped.
// bash: the box is in ! bash mode, which changes only the placeholder and the Send label (the text runs as a command,
// not a steer, whatever the agent's state) and drops the brainstorm route. route: brainstormRoute's. askQi: the ask
// card's active question, which a line typed while the card is shown answers. name: what the agent is called
// (agentTitle), a lead by its run's title
export function composerBox(
    agent: AgentVM,
    hasTranscript: boolean,
    bash = false,
    brainstorm: BrainstormRoute | null = null,
    askQi = 0,
    name = agent.name
): ComposerBox {
    const docked = askDocked(agent);
    const askAnswer = docked && !bash;
    const askBlocks = docked && bash;
    const working = turnOpen(agent);
    const kind = working ? "working" : hasTranscript ? "idle" : "new";
    const route = bash || askAnswer ? null : brainstorm;
    const target = askAnswer ? askTarget(agent, askQi) : null;
    const placeholder = bash
        ? BASH_PLACEHOLDER
        : target != null
          ? `Answer ${target} in your own words`
          : (routePlaceholder(route) ??
            (kind === "working"
                ? "Steer the agent; it reads this before its next step"
                : kind === "idle"
                  ? `Reply to ${placeholderName(name)}, @ to mention, / for commands`
                  : `Message ${placeholderName(name)}, @ to mention, / for commands`));
    const sendLabel = bash ? "Run" : working ? "Steer" : "Send";
    const hint = route?.kind === "line" && route.hint ? LINE_HINT : null;
    return {
        kind,
        placeholder,
        askAnswer,
        askBlocks,
        notice: askBlocks ? `Answer ${askerName(agent)}'s question first` : null,
        live: working || docked,
        sendLabel,
        route,
        answers: target != null ? `Answers ${target}` : routeAnswers(route),
        hint,
    };
}

// the label beside the model chip: what the line answers, once there is a line
export function answersLabel(box: ComposerBox, filled: boolean): string | null {
    return filled ? box.answers : null;
}

// a routed line goes as the pane's own answer, so waiting picks ride along and a running judge stops; the answer is
// recorded as picked here. It is still the person's typed line, so it is typed (typedPromptIO)
export function sendRoutedLine(
    agent: AgentVM,
    route: BrainstormRoute,
    text: string,
    io: PromptIO = typedPromptIO,
    now: number = Date.now()
): Promise<void> {
    return sendBrainstorm(
        agent,
        { kind: route.kind === "builder" ? "builder-answer" : "answer", text },
        io,
        now,
        "transcript"
    );
}

// the box's button: Stop while a turn is live and the box is empty, else Send (a steer while working)
export function boxButton(box: ComposerBox, filled: boolean): "send" | "stop" {
    return box.live && !filled ? "stop" : "send";
}

// the box's Esc interrupts only a live turn: at an idle prompt it would type Esc into the TUI, where two open Claude's
// rewind picker and the next send lands in it. Idle, it leaves the box instead. The header's Stop still interrupts
// unconditionally
export function boxEscape(box: ComposerBox, interrupt: () => void, leave: () => void): () => void {
    return () => {
        if (box.live) {
            interrupt();
        } else {
            leave();
        }
    };
}

// a picker command sent mid-turn waits in the agent's queue and opens only after the turn's own boundary, which
// would already have unflipped the view, so the picker would open in the hidden terminal. It waits for the prompt
export function pickerRefusal(box: ComposerBox, text: string, harness: string | undefined): string | null {
    if (!box.live || !isPickerCommand(text, harness)) {
        return null;
    }
    return `${text.trim()} opens a picker in the terminal: send it once the turn ends`;
}

const RING_FULL = 1;

// the box's context ring: the reported percent, the arc it fills (0-1) and the gauge's level. It is always drawn, as
// the session popover's button, so with no reading it is empty and has no percent
export function contextRing(usage: AgentUsage | undefined): {
    pct: number | null;
    arc: number;
    level: ReturnType<typeof contextLevel>;
} {
    const pct = usage?.contextpct;
    if (pct == null) {
        return { pct: null, arc: 0, level: "ok" };
    }
    return {
        pct: Math.round(pct),
        arc: Math.min(RING_FULL, Math.max(0, pct / 100)),
        level: contextLevel(pct, usage.contextmax),
    };
}

// only a live claude or pi session has the control paths the rendered view drives. A booting pi row has not reported
// its harness yet, so it stays in its terminal
function rendersHarness(agent: AgentVM): boolean {
    return agent.agent === "claude" || (agent.agent === PI_HARNESS && !agent.booting);
}

export function canRender(agent: AgentVM, opts: { ended: boolean; stage: boolean }): boolean {
    return rendersHarness(agent) && agent.blockId != null && agent.kind !== "terminal" && !opts.ended && !opts.stage;
}

// whether the agent's center reads as a transcript with the workspace pane beside it, never the details rail: the
// Rendered view, or a row whose session ended (a done worker, an ended plan reviewer or verifier) or the Final stage's
// own row, whatever the view. rendered: the agent shows the Rendered view (canRender and its effective view)
export function transcriptLook(agentId: string, rendered: boolean): boolean {
    return rendered || isEndedWorkerId(agentId) || isFinalStageId(agentId);
}

// commands that open a full-screen picker in Claude's TUI; /model with an alias switches without one
const PICKER_COMMANDS = new Set([
    "/config",
    "/settings",
    "/resume",
    "/rewind",
    "/permissions",
    "/agents",
    "/mcp",
    "/hooks",
    "/memory",
    "/login",
    "/logout",
    "/status",
    "/doctor",
    "/theme",
    "/plugin",
    "/plugins",
    "/ide",
    "/export",
    "/add-dir",
    "/output-style",
    "/statusline",
    "/terminal-setup",
    "/usage",
    "/cost",
    "/context",
]);

// pi's set for a pi agent (picommands.ts), Claude's for any other. A bare command the Session tab answers opens there,
// not in the TUI
export function isPickerCommand(text: string, harness: string | undefined): boolean {
    if (sessionSection(text, harness) != null) {
        return false;
    }
    const [cmd, ...rest] = text.trim().split(/\s+/);
    if (harness === PI_HARNESS) {
        return cmd.startsWith("/") && isPiPickerCommand(cmd.slice(1), rest.length > 0);
    }
    if (cmd === "/model") {
        return rest.length === 0;
    }
    return PICKER_COMMANDS.has(cmd);
}

// the hooks that fire only once the TUI is back at (or past) its prompt; Notification and background tool hooks
// fire while a picker is still open
export const UNFLIP_HOOKS = ["UserPromptSubmit", "Stop", "SessionStart"];

export function shouldUnflip(flipTs: number | null, last: { hook: string; ts: number } | null): boolean {
    return flipTs != null && last != null && UNFLIP_HOOKS.includes(last.hook) && last.ts > flipTs;
}

// pi reports no hooks, so its flip waits on the last state report that was a prompt boundary (agentstatusstore's
// isPromptBoundary)
export function shouldUnflipAtBoundary(flipTs: number | null, boundaryTs: number | null): boolean {
    return flipTs != null && boundaryTs != null && boundaryTs > flipTs;
}

export function toggleViewMode(agentId: string): void {
    const flipAtom = pickerFlipAtom(agentId);
    const shown = effectiveViewMode(globalStore.get(viewModeAtom(agentId)), globalStore.get(flipAtom));
    globalStore.set(flipAtom, null);
    globalStore.set(viewModeAtom(agentId), shown === "rendered" ? "terminal" : "rendered");
}
