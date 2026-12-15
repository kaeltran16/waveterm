// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// What a board says about its talk: on the Boards surface the talk column's items, the ask box and its input, the
// facts, the agent chip and its picker, and the switcher's rows; in its agent's Board tab, its row. Pure: no React, no
// RPC.

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { liveAgentsForProject } from "@/app/view/code/codehandoff";
import type { BoardFormRequest } from "./boardformrequest";

export const SLOW_AFTER_MS = 90_000; // the 11-11 live check drew 16 shapes in ~16 s; a code-reading follow-up takes longer

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PROJECT_KINDS = new Set(["", "project"]);
const ABOUT_NOUN: Record<string, string> = {
    agent: "agent's session",
    session: "session",
    run: "run",
    effort: "effort",
    record: "record",
    briefing: "briefing",
};

// only these runtimes' replies can be copied back, so only they are tied to a board (decision 7)
const BOARD_AGENT_RUNTIMES = new Set(["claude", "pi"]);
// the roster and the server both read an agent with no runtime as claude
const DEFAULT_RUNTIME = "claude";

// a forwarded turn's forward; "sending" is the moment between the drawer's flag and the forwarder's first state
export type ForwardState = "held" | "sent" | "replied" | "needsagent" | "sending";

// send the other way (decision 3): a drawn turn can go to the agent, a forwarded one can be drawn
export type Reroute = "agent" | "draw";

export type TalkItem =
    | { kind: "question"; turnId: string; text: string; on?: string; rerouted?: string }
    | { kind: "briefing"; turnId: string; from: string; time: string; text: string; ask?: string }
    | {
          kind: "reply";
          turnId: string;
          text: string;
          card?: { title: string; summary: string; shapeIds: string[] };
          reroute?: Reroute;
      }
    | {
          kind: "forward";
          turnId: string;
          state: ForwardState;
          line: string;
          reply?: string; // the copied reply, where the transcript is not in view
          reason?: string; // needsagent: why
          agentTabId?: string; // replied: the agent that answered, which Open agent opens
          reroute: Reroute;
      }
    | { kind: "working"; turnId: string; slow: boolean; elapsed: string; waiting: boolean }
    | { kind: "failed"; turnId: string; time: string; text: string }
    | { kind: "stopped"; turnId: string }
    | { kind: "asks"; turnId: string; text: string; choice?: "keep" | "new" };

function pad2(n: number): string {
    return String(n).padStart(2, "0");
}

function plural(n: number, word: string): string {
    return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export function elapsedText(ms: number): string {
    const total = Math.max(0, Math.floor(ms / MS_PER_SECOND));
    if (total < SECONDS_PER_MINUTE) {
        return `${total} s`;
    }
    return `${Math.floor(total / SECONDS_PER_MINUTE)} min ${pad2(total % SECONDS_PER_MINUTE)} s`;
}

export function talkTime(ts: number, now: number): string {
    const d = new Date(ts);
    const today = new Date(now);
    const sameDay =
        d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
    return sameDay ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function aboutTitle(about: BoardSource | undefined, project: string): string {
    if (about == null || PROJECT_KINDS.has(about.kind) || !about.title) {
        return `the ${project} code`;
    }
    return about.title;
}

export function aboutLine(about: BoardSource | undefined): string {
    if (about == null || PROJECT_KINDS.has(about.kind)) {
        return "the drawer reads the project's code";
    }
    const noun = ABOUT_NOUN[about.kind] ?? about.kind;
    return `The drawer starts from this ${noun} and reads the project's code.`;
}

function capitalize(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1);
}

function failedText(reason: string | undefined): string {
    const why = (reason ?? "").trim().replace(/[.\s]+$/, "");
    const lead = why ? `${capitalize(why)}. ` : "";
    return `${lead}Nothing on the board changed. Retry asks the same question again.`;
}

function drewOnly(t: BoardTurn): boolean {
    return (t.added ?? 0) > 0 && !t.changed && !t.removed;
}

// decision 8: "drew N shapes" for the first answered turn when it only added shapes
function cardSummary(t: BoardTurn, first: boolean, now: number): string {
    const added = t.added ?? 0;
    const parts: string[] = [];
    if (first && drewOnly(t)) {
        parts.push(`drew ${plural(added, "shape")}`);
    } else {
        if (added > 0) {
            parts.push(`added ${plural(added, "shape")}`);
        }
        if (t.changed) {
            parts.push(`changed ${t.changed}`);
        }
        if (t.removed) {
            parts.push(`removed ${t.removed}`);
        }
    }
    parts.push(talkTime(t.answeredts || t.ts, now));
    return parts.join(" · ");
}

function hasDrawing(t: BoardTurn): boolean {
    return (t.added ?? 0) + (t.changed ?? 0) + (t.removed ?? 0) > 0;
}

function headItem(t: BoardTurn, now: number): TalkItem | null {
    if (t.briefing != null) {
        return {
            kind: "briefing",
            turnId: t.id,
            from: t.briefing.from,
            time: talkTime(t.ts, now),
            text: t.briefing.text,
            ask: t.briefing.ask || undefined,
        };
    }
    if (t.kept || !t.question) {
        return null;
    }
    const item: TalkItem = { kind: "question", turnId: t.id, text: t.question, on: t.on || undefined };
    if (t.from) {
        item.rerouted =
            t.state === "forwarded" ? "sent to the agent instead of drawn" : "drawn instead of sent to the agent";
    }
    return item;
}

// a line you asked, as opposed to an agent's request (a briefing, or its ask kept on this board)
function yours(t: BoardTurn): boolean {
    return t.briefing == null && !t.kept && !!t.question;
}

function forwardState(f: BoardForward | undefined): ForwardState {
    switch (f?.state) {
        case "held":
        case "sent":
        case "replied":
        case "needsagent":
            return f.state;
        default:
            return "sending";
    }
}

function forwardLine(t: BoardTurn, agent: BoardAgent | undefined, now: number): string {
    const f = t.forward;
    const who = f?.title || agent?.title || "the agent";
    switch (forwardState(f)) {
        case "held":
            return `waiting for ${who}`;
        case "sent":
            return "sent to the agent";
        case "replied":
            return `${who} answered · ${talkTime(f.replyts || f.sentts || t.ts, now)}`;
        case "needsagent":
            return "needs an agent";
        default:
            return "sending to the agent";
    }
}

function forwardItem(t: BoardTurn, agent: BoardAgent | undefined, now: number): TalkItem {
    const f = t.forward;
    const state = forwardState(f);
    const item: Extract<TalkItem, { kind: "forward" }> = {
        kind: "forward",
        turnId: t.id,
        state,
        line: forwardLine(t, agent, now),
        reroute: "draw",
    };
    if (state === "replied") {
        item.reply = f.reply ?? "";
        item.agentTabId = f.tabid;
    }
    if (state === "needsagent" && f.reason) {
        item.reason = capitalize(f.reason.trim());
    }
    return item;
}

function stateItem(t: BoardTurn, first: boolean, now: number, agent: BoardAgent | undefined): TalkItem | null {
    switch (t.state) {
        case "waiting":
            return { kind: "working", turnId: t.id, slow: false, elapsed: "", waiting: true };
        case "answering": {
            const ms = now - t.ts;
            return {
                kind: "working",
                turnId: t.id,
                slow: ms >= SLOW_AFTER_MS,
                elapsed: elapsedText(ms),
                waiting: false,
            };
        }
        case "answered": {
            const item: TalkItem = { kind: "reply", turnId: t.id, text: t.reply ?? "" };
            if (hasDrawing(t)) {
                item.card = { title: t.title ?? "", summary: cardSummary(t, first, now), shapeIds: t.shapeids ?? [] };
            }
            if (yours(t)) {
                item.reroute = "agent";
            }
            return item;
        }
        case "forwarded":
            return forwardItem(t, agent, now);
        case "asks":
            return {
                kind: "asks",
                turnId: t.id,
                text: t.reply ?? "",
                choice: t.choice === "keep" || t.choice === "new" ? t.choice : undefined,
            };
        case "failed":
            return {
                kind: "failed",
                turnId: t.id,
                time: talkTime(t.answeredts || t.ts, now),
                text: failedText(t.reason),
            };
        case "stopped":
            return { kind: "stopped", turnId: t.id };
        default:
            return null;
    }
}

export function talkItems(talk: BoardTalk, now: number): TalkItem[] {
    const items: TalkItem[] = [];
    let seenAnswered = false;
    for (const t of talk.turns ?? []) {
        const head = headItem(t, now);
        if (head != null) {
            items.push(head);
        }
        const state = stateItem(t, !seenAnswered, now, talk.agent);
        if (state != null) {
            items.push(state);
        }
        if (t.state === "answered") {
            seenAnswered = true;
        }
    }
    return items;
}

// what a board's row in its agent's Board tab says beyond its facts: its newest turn while it draws, waits on your
// choice (New board from this, Keep it here), or failed (Retry)
export type BoardRowStatus =
    | { kind: "drawing" }
    | { kind: "asks"; turnId: string; text: string }
    | { kind: "failed"; turnId: string; reason: string };

export interface BoardRow {
    name: string;
    facts: string; // "2 drawings · drawn 10:27"
    newest: string | null; // the newest drawing's title
    status: BoardRowStatus | null;
}

function rowStatus(t: BoardTurn | undefined): BoardRowStatus | null {
    switch (t?.state) {
        case "waiting":
        case "answering":
            return { kind: "drawing" };
        case "asks":
            // the agent's request, else the line you asked
            return t.choice
                ? null
                : { kind: "asks", turnId: t.id, text: t.briefing?.ask || t.briefing?.text || t.question || "" };
        case "failed":
            return { kind: "failed", turnId: t.id, reason: capitalize((t.reason ?? "").trim()) };
        default:
            return null;
    }
}

// the facts are the list's; the newest drawing's title and what waits are the talk's, none until it is read
export function boardRow(info: BoardInfo, talk: BoardTalk | null, now: number): BoardRow {
    const drawings = info.drawings ?? 0;
    const drawn = info.drawnts ? ` · drawn ${talkTime(info.drawnts, now)}` : "";
    const facts = drawings === 0 ? "no drawings yet" : `${plural(drawings, "drawing")}${drawn}`;
    const turns = talk?.turns ?? [];
    const newest = turns.filter((t) => t.state === "answered" && hasDrawing(t) && !!t.title).at(-1)?.title ?? null;
    return { name: info.name, facts, newest, status: rowStatus(turns.at(-1)) };
}

function turnInFlight(talk: BoardTalk | null): boolean {
    return (talk?.turns ?? []).some((t) => t.state === "waiting" || t.state === "answering");
}

export interface AskState {
    disabled: boolean;
    hint: string;
    placeholder: string;
    stoppable: boolean; // Stop takes Ask's place
    selected: string | null; // the selection the next ask is about
}

// one box, one Ask: the drawer draws the line or flags it for the agent. In view mode a selection (Show's) is not
// what the ask is about, so it shows no chip
export function askBox(
    talk: BoardTalk | null,
    selection: string | null,
    busy: boolean,
    wontOpen: boolean,
    editing: boolean
): AskState {
    const placeholder = "Ask the board";
    if (wontOpen) {
        return {
            disabled: true,
            hint: "This board won't open, so the drawer can't answer on it",
            placeholder,
            stoppable: false,
            selected: null,
        };
    }
    // a waiting turn is not running yet, and Stop only ends the running one
    const stoppable = (talk?.turns ?? []).some((t) => t.state === "answering");
    if (busy || turnInFlight(talk)) {
        return { disabled: true, hint: "You can ask once this answer lands", placeholder, stoppable, selected: null };
    }
    if (!editing) {
        return { disabled: false, hint: "Press Edit to ask about shapes", placeholder, stoppable, selected: null };
    }
    const selected = selection || null;
    const hint = selected != null ? `Selected ${selected}` : "Select shapes to ask about them";
    return { disabled: false, hint, placeholder, stoppable, selected };
}

// an ask in flight locks only its own board's box, not one switched to meanwhile
export function askingHere(askingBoardId: string | null, boardId: string | null): boolean {
    return askingBoardId != null && askingBoardId === boardId;
}

// the box's text once an ask settles: a failed ask keeps the question, and so does anything typed since
export function askTextAfter(current: string, asked: string, ok: boolean): string {
    return ok && current.trim() === asked ? "" : current;
}

// a form acts on the project it was opened in, so it closes when Boards shows another
export function formBelongs(req: BoardFormRequest, channelId: string | null): boolean {
    return req.channelId === channelId;
}

// the ask bar's one-line input (decision 5): the hint is the placeholder unless a selection chip says it
export function askInput(ask: AskState): {
    placeholder: string;
    disabled: boolean;
    chip: string | null;
    stop: boolean;
} {
    return {
        placeholder: ask.selected != null ? ask.placeholder : ask.hint,
        disabled: ask.disabled,
        chip: ask.selected,
        stop: ask.stoppable,
    };
}

// "3 drawings · 14 shapes · drawn 15:20" (decision 13). canvasDrawings is the drawings row's count once the canvas has
// loaded, so the facts agree with the row; null reads the list's count
export function boardFacts(info: BoardInfo, shapes: number, now: number, canvasDrawings: number | null = null): string {
    const drawings = canvasDrawings ?? info.drawings ?? 0;
    if ((info.questions ?? 0) === 0 && drawings === 0 && shapes === 0) {
        return `empty · created ${talkTime(info.createdts, now)}`;
    }
    const facts = [plural(drawings, "drawing"), plural(shapes, "shape")];
    if (info.drawnts) {
        facts.push(`drawn ${talkTime(info.drawnts, now)}`);
    }
    return facts.join(" · ");
}

export interface AgentChoice {
    tabId: string;
    name: string;
    runtime: string;
    current: boolean; // the board's agent now
}

// the picker's agents: the project's live claude and pi agents, the ones a forward can be typed into
export function agentChoices(
    agents: readonly AgentVM[],
    project: string,
    currentTabId: string | undefined
): AgentChoice[] {
    return liveAgentsForProject(agents, project)
        .filter((a) => !a.booting && BOARD_AGENT_RUNTIMES.has(a.agent || DEFAULT_RUNTIME))
        .map((a) => ({
            tabId: a.id,
            name: a.name,
            runtime: a.agent || DEFAULT_RUNTIME,
            current: a.id === currentTabId,
        }));
}

// the header's agent chip (decision 10)
export function agentChip(agent: BoardAgent | undefined): { label: string; runtime?: string } {
    return agent != null ? { label: agent.title, runtime: agent.runtime } : { label: "No agent" };
}

export interface SwitcherRow {
    id: string;
    name: string;
    time: string;
    sub: string;
    mark: "answering" | "asks" | "failed" | "wontopen" | null;
}

function switcherMark(b: BoardInfo): SwitcherRow["mark"] {
    if (b.loaderror) {
        return "wontopen";
    }
    return b.state === "answering" || b.state === "asks" || b.state === "failed" ? b.state : null;
}

export function switcherRows(
    boards: BoardInfo[],
    project: string,
    now: number
): { heading: string; rows: SwitcherRow[] } {
    const rows = boards.map((b) => ({
        id: b.id,
        name: b.name,
        time: talkTime(b.activets || b.createdts, now),
        sub: `${plural(b.questions ?? 0, "question")} · ${b.about || `the ${project} code`}`,
        mark: switcherMark(b),
    }));
    return { heading: `${plural(boards.length, "board")} in ${project}`, rows };
}

export interface SwitcherList {
    channelId: string;
    project: string;
    boards: BoardInfo[];
}

export interface SwitcherGroup {
    channelId: string;
    heading: string;
    rows: SwitcherRow[];
}

function lastActive(boards: BoardInfo[]): number {
    return Math.max(0, ...boards.map((b) => b.activets || b.createdts));
}

// the project Boards shows; a picked one can have no channel on the page, and its first board makes one at its path
export interface BoardsProject {
    name: string;
    path?: string;
    channel?: Channel;
}

// a project picked in the switcher is the one shown, channel or not; only "All projects" follows another's channel
export function boardsProject(filter: string, rows: BoardsProject[], followed: Channel | null): BoardsProject | null {
    if (filter !== "all") {
        return rows.find((r) => r.name === filter) ?? null;
    }
    return followed != null ? { name: followed.name, channel: followed } : null;
}

// the project whose board was active last, for "All projects" with no project to follow; null when none has a board
export function latestBoardChannel(lists: { channelId: string; boards: BoardInfo[] }[]): string | null {
    let latest: { channelId: string; ts: number } | null = null;
    for (const l of lists) {
        const ts = lastActive(l.boards);
        if (l.boards.length > 0 && (latest == null || ts > latest.ts)) {
            latest = { channelId: l.channelId, ts };
        }
    }
    return latest?.channelId ?? null;
}

// one group per project: the open board's project first, then the others with boards, most recently active first
export function switcherGroups(lists: SwitcherList[], currentId: string, now: number): SwitcherGroup[] {
    const isCurrent = (l: SwitcherList) => Number(l.channelId === currentId);
    return lists
        .filter((l) => isCurrent(l) || l.boards.length > 0)
        .sort((a, b) => isCurrent(b) - isCurrent(a) || lastActive(b.boards) - lastActive(a.boards))
        .map((l) => ({ channelId: l.channelId, ...switcherRows(l.boards, l.project, now) }));
}
