// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure decisions behind the Cockpit's sessions: which roster agents are sessions, the state each is in and its tile
// shows, each agent's standing, the runs a conductor lists, and whose each wait is: the user's, the lead's or the
// conductor's. The shell store (cockpitsessionstore.ts) feeds these from the roster, the runs it loads and the server's
// attention list.

import { runAutonomous } from "@/app/view/jarvis/runsettings";
import { keepUnchanged } from "@/util/util";
import { hasAnswerableAsk, turnOpen, type AgentEntry, type AgentState, type AgentVM } from "./agentsviewmodel";
import { plural } from "./cockpitsurfacemodel";
import { DOC_REVIEW_COPY, parseDocReview } from "./docreview";
import { finalStageHold } from "./finalstage";
import { bareEffortId } from "./initiativecards";
import { samePath } from "./projectoverviewmodel";
import { fmtClock } from "./runcompletion";
import { isTerminal } from "./runmodel";
import { runStopped, type StoppedAgent } from "./runstopped";
import type { SubagentVM } from "./session-models/sessionviewmodel";
import { isStandingBy, type ShellTask } from "./shelltasks";
import { ownedWord, type AgentStanding, type WaitOwner } from "./statuswords";
import { layoutTranscript, stepRows, type LayoutItem } from "./transcriptlayout";

export type SessionState = "asks" | "turn" | "watching" | "working";
export type WaitWhy = "turn" | "timer" | "exit" | "none";

export interface RunWait {
    runId: string;
    key: string;
    // the server's item it is read from
    item: AttentionItem;
    short: string;
    label: string;
    owner: WaitOwner;
    // why it came to you from its conductor; null for one that is not yours or was yours from the start
    why: WaitWhy | null;
    minutesLeft: number | null;
    conductorName: string | null;
    // when the wait opened: its attention item's waitingsince
    since: number;
}

// an agent at a prompt of its own in its terminal (pkg/jarvis/attentionagent.go): only the user can press a key there
const AGENT_PROMPT_KINDS = new Set(["agent-permission", "agent-trust", "agent-dialog"]);
const TAB_PREFIX = "tab:";
const BLOCK_PREFIX = "block:";

export function isAgentPrompt(item: AttentionItem): boolean {
    return AGENT_PROMPT_KINDS.has(item.kind);
}

// the block oref an agent's prompt is keyed by ("permission:block:<id>")
export function promptBlock(item: AttentionItem): string | null {
    const at = item.key.indexOf(`:${BLOCK_PREFIX}`);
    return isAgentPrompt(item) && at >= 0 ? item.key.slice(at + 1) : null;
}

// The agent has reported past its prompt, which the server's list drops only at the next poll. A report that it waits,
// or one that came while its permission request is still open (a tool beside it ended), is not past it.
export function promptOver(
    item: AttentionItem,
    report: Pick<AgentStatusData, "state" | "ts"> | null,
    requestOpen: boolean
): boolean {
    const moved = report?.state === "working" || report?.state === "idle";
    return moved && !requestOpen && (report.ts ?? 0) > item.waitingsince;
}

// the agent whose own question or prompt an item is
export function itemAgentId(item: AttentionItem, agents: Pick<AgentVM, "id" | "blockId">[]): string | undefined {
    if (item.oref?.startsWith(TAB_PREFIX)) {
        return item.oref.slice(TAB_PREFIX.length);
    }
    return item.askoref ? agents.find((a) => BLOCK_PREFIX + a.blockId === item.askoref)?.id : undefined;
}

// who has a wait from its item alone, whatever the run's conductor does; null leaves it to the conductor's clock
export function itemOwner(item: AttentionItem): WaitOwner | null {
    if (isAgentPrompt(item)) {
        return "you";
    }
    return item.leadhas ? "lead" : null;
}

// a session as the wait rules read it
export interface SessionRow {
    agent: AgentVM;
    state: SessionState;
    // the autonomous initiative this session conducts (conductorstore.ts)
    initiative?: EffortSummary;
    // the run this session leads, or the quick run it was working when it stopped
    lead?: Run;
    // a conductor's: the agents it started that are at work
    helpers?: number;
}

export interface CockpitSession extends SessionRow {
    // the state its tile shows
    state: SessionState;
    conductor: boolean;
    // a lead's own run included
    runs: Run[];
}

export interface CockpitView {
    sessions: CockpitSession[];
    idle: CockpitSession[];
    turnCount: number;
    loaded: boolean;
}

// a watching conductor's grace before its run's wait comes to the user
export const WAIT_TIMER_MIN = 5;
export const WAIT_TIMER_MS = WAIT_TIMER_MIN * 60_000;

const MINUTE_MS = 60_000;

// how long a conductor must read gone, without a live read between, before its wait is yours: one poll tick, so a
// conductor whose status has not arrived yet at app start is not taken for exited
export const CONDUCTOR_GONE_GRACE_MS = 10_000;

export function isCockpitSession(agent: AgentVM, hasLineageRole: boolean): boolean {
    return (agent.kind ?? "agent") === "agent" && !agent.runId && !hasLineageRole && !agent.parentTabId;
}

// The run whose lead keeps a tile: live, and able to bring you a decision. One whose dag has not loaded is neither yet.
// A finished run's lead ends with its turn and its tab stays, so a run still landing has no lead left once it is idle.
// A lead that stopped for good is your decision even in an autonomous run.
export function leadHasTile(run: Run | undefined, dag: TaskGroup | undefined, leadState: AgentState): boolean {
    if (run == null || !isLiveRun(run) || (isTerminal(run.status) && leadState === "idle")) {
        return false;
    }
    const stopped = runStopped(run);
    if (stopped != null && !stopped.returning) {
        return true;
    }
    return (!run.dagoref || dag != null) && !runAutonomous(run, dag ?? null);
}

// Arc wakes an idle conductor and an idle lead for what comes next, so neither has left its turn to you: the conductor
// past its kickoff and before it is done, the lead once its run has a dag
function arcWakes({ initiative, lead }: Pick<SessionRow, "initiative" | "lead">): boolean {
    const auto = initiative?.autonomy?.state;
    return (auto != null && auto !== "kickoff" && auto !== "done") || !!lead?.dagoref;
}

export const inTurn = (agent: Pick<AgentVM, "state" | "booting" | "midTurn">): boolean =>
    turnOpen(agent) || !!agent.booting;

export function sessionState(
    agent: AgentVM,
    tasks: ShellTask[],
    subagents: SubagentVM[],
    bound: Pick<SessionRow, "initiative" | "lead"> = {}
): SessionState {
    if (agent.state === "asking") {
        return "asks";
    }
    // before its own state, which a killed process never got to update
    const stopped = runStopped(bound.lead);
    if (stopped != null) {
        return stopped.returning ? "watching" : "turn";
    }
    if (inTurn(agent)) {
        return "working";
    }
    return isStandingBy(agent.state, tasks, subagents) || arcWakes(bound) ? "watching" : "turn";
}

const onYou = (state: SessionState) => state === "asks" || state === "turn";

function startOfDay(now: number): number {
    return new Date(now).setHours(0, 0, 0, 0);
}

// a held land still waits on someone, so it counts as live with a landing in flight
export function isLiveRun(run: Run): boolean {
    if (!isTerminal(run.status)) {
        return true;
    }
    return run.land?.state === "pending" || (run.land?.state === "held" && !run.land.dismissed);
}

function inWindow(run: Run, midnight: number): boolean {
    return isLiveRun(run) || (run.completedts || run.createdts) >= midnight;
}

// a run's workers at work; its reviewers and stage sessions are not its workers
export function runWorkers(dag: TaskGroup | undefined): number {
    return (dag?.tasks ?? []).filter((t) => t.state === "running").length;
}

// a live run works on until something holds it, and past that while any of its tasks still runs
function runWorks(run: Run, dag: TaskGroup | undefined, wait: RunWait | undefined): boolean {
    return isLiveRun(run) && ((wait == null && run.land?.state !== "held") || runWorkers(dag) > 0);
}

const ofInitiative = (run: Run, row: SessionRow) =>
    !!run.conductoreffort && row.initiative != null && bareEffortId(row.initiative.oref) === run.conductoreffort;
const ofTranscript = (run: Run, row: SessionRow) => samePath(row.agent.transcriptPath, run.origintranscript);

const newestFirst = (a: Run, b: Run) => b.createdts - a.createdts;

// the run a zoom shows first and a tile's footer names: the one that waits, else the newest live, else the newest
// (runs are newest first)
export function defaultRun(runs: Run[], waits: Record<string, RunWait | null>): Run | undefined {
    return runs.find((r) => waits[r.id] != null) ?? runs.find(isLiveRun) ?? runs[0];
}

// the most run lines a selected tile's footer lists; the rest show as a count
export const PREVIEW_RUN_CAP = 4;

// a selected tile's footer: the default run first, then the session's other runs in their order, up to the cap
export function previewRuns(runs: Run[], first: Run | undefined): { lines: Run[]; more: number } {
    if (first == null) {
        return { lines: [], more: 0 };
    }
    const lines = [first, ...runs.filter((r) => r !== first)].slice(0, PREVIEW_RUN_CAP);
    return { lines, more: runs.length - lines.length };
}

// the box under an asking tile's last turn: its first structured question. A prose ask has none: its turn says it
export function askSummary(session: CockpitSession): { question: string; meta: string } | null {
    const { agent } = session;
    const first = agent.state === "asking" && hasAnswerableAsk(agent) ? agent.ask.questions[0] : null;
    if (first == null) {
        return null;
    }
    const review = parseDocReview(agent.ask);
    const question = review != null ? DOC_REVIEW_COPY[review.kind].title : first.question;
    return { question, meta: `${plural(first.options?.length ?? 0, "option")} · Space to answer` };
}

// in memory only: when a session was dismissed (or found quiet), whether it has been prompted since it was first
// seen booting, and the state it was last seen in
export interface SessionSight {
    dismissedAt: number | null;
    // dismissed because it was found quiet, not by you
    quiet?: boolean;
    prompted: boolean;
    state: AgentState | null;
}

// A session with no sight yet is judged by the first-sight rule, so it does not flash into the grid before the store
// has observed it. underway: it has work going on while it is idle, so only your own dismissal puts it here
function inIdleLine(agent: AgentVM, sight: SessionSight | undefined, underway: boolean): boolean {
    if (sight == null) {
        return agent.state === "idle" && !underway;
    }
    if (sight.dismissedAt == null || (sight.quiet && underway)) {
        return false;
    }
    return !(agent.state === "idle" && (agent.idleSince ?? 0) > sight.dismissedAt);
}

// A session idle at first sight is quiet, and so is one first seen booting that goes idle before it ever worked:
// both start dismissed. An ask counts as a finished turn, so a session that starts asking leaves the Idle line.
// Returns prev itself when nothing moved, so an unchanged roster does not re-render the view.
export function observeSessions(
    prev: Record<string, SessionSight>,
    agents: AgentVM[],
    now: number
): Record<string, SessionSight> {
    const next = { ...prev };
    let changed = false;
    const put = (id: string, s: SessionSight) => {
        const old = prev[id];
        // quiet only moves with dismissedAt
        if (old == null || old.dismissedAt !== s.dismissedAt || old.prompted !== s.prompted || old.state !== s.state) {
            next[id] = s;
            changed = true;
        }
    };
    for (const a of agents) {
        const seen = prev[a.id];
        if (seen == null) {
            const quiet = a.state === "idle";
            put(a.id, { dismissedAt: quiet ? now : null, quiet, prompted: !a.booting, state: a.state });
            continue;
        }
        const s: SessionSight = { ...seen, state: a.state };
        if (!seen.prompted && a.state === "idle") {
            s.dismissedAt = now;
            s.quiet = true;
            s.prompted = true;
        } else if (!seen.prompted && !a.booting) {
            s.prompted = true;
        }
        if (a.state === "asking" && seen.state != null && seen.state !== "asking") {
            s.dismissedAt = null;
        }
        put(a.id, s);
    }
    return changed ? next : prev;
}

export interface CockpitViewInput {
    sessions: SessionRow[];
    // every loaded run, engine children already dropped
    runs: Run[];
    // by run id: each run's most urgent wait, and the dag of each run with an agent in the roster
    waits?: Record<string, RunWait>;
    dags?: Record<string, TaskGroup | undefined>;
    sights: Record<string, SessionSight>;
    loaded: boolean;
    now: number;
}

// The state a session's tile shows. A conductor's is its initiative's: only while it is auto does it follow what the
// conductor, its runs and its agents are doing. A lead is on your turn only when its run is.
function tileState(row: SessionRow, runs: Run[], { waits = {}, dags = {} }: CockpitViewInput): SessionState {
    const needsYou = runs.some((r) => waits[r.id]?.owner === "you");
    const stopped = runStopped(row.lead);
    if (stopped != null && row.state !== "asks") {
        return needsYou && !stopped.returning ? "turn" : "watching";
    }
    switch (row.initiative?.autonomy?.state) {
        case undefined:
        case "kickoff":
            return row.lead != null && row.state === "watching" && needsYou ? "turn" : row.state;
        case "auto":
            if (row.state === "asks") {
                return "asks";
            }
            if (needsYou) {
                return "turn";
            }
            return row.state === "working" || row.helpers > 0 || runs.some((r) => runWorks(r, dags[r.id], waits[r.id]))
                ? "working"
                : "watching";
        case "checkin":
            return "asks";
    }
    return "watching";
}

export function cockpitView(input: CockpitViewInput): CockpitView {
    const midnight = startOfDay(input.now);
    const sessions: CockpitSession[] = [];
    const idle: CockpitSession[] = [];
    for (const row of input.sessions) {
        const { agent, initiative, lead } = row;
        const own = input.runs.filter((r) => r.id !== lead?.id && (ofInitiative(r, row) || ofTranscript(r, row)));
        // a conductor's tile says a run waits on you, so it lists that run however old it is
        const listed = own.filter(
            (r) => inWindow(r, midnight) || (initiative != null && input.waits?.[r.id]?.owner === "you")
        );
        const session: CockpitSession = {
            ...row,
            state: tileState(row, lead != null ? [lead] : own, input),
            // bound to an initiative, a session conducts before it starts any run
            conductor: own.length > 0 || initiative != null,
            runs: (lead != null ? [lead, ...listed] : listed).sort(newestFirst),
        };
        const underway = lead != null || (initiative != null && initiative.autonomy?.state !== "done");
        (inIdleLine(agent, input.sights[agent.id], underway) ? idle : sessions).push(session);
    }
    return {
        sessions,
        idle,
        turnCount: sessions.filter((s) => onYou(s.state)).length,
        loaded: input.loaded,
    };
}

const STANDINGS: Record<SessionState, AgentStanding> = {
    asks: "asking",
    turn: "your-turn",
    watching: "watching",
    working: "working",
};

// dismissed, a session reads idle at its prompt; what it asks is still yours, and its own turn still runs
function dismissedStanding({ agent, state }: CockpitSession): AgentStanding {
    if (state === "asks") {
        return "asking";
    }
    return inTurn(agent) ? "working" : "idle";
}

// Every roster agent's standing, by id: a session's is its tile's state. others are the agents with no tile, a run's
// members and those another agent started, whose prompt is never your turn.
export function agentStandings(
    view: CockpitView,
    others: Pick<SessionRow, "agent" | "state">[]
): Record<string, AgentStanding> {
    return Object.fromEntries([
        ...view.sessions.map((s) => [s.agent.id, STANDINGS[s.state]]),
        ...view.idle.map((s) => [s.agent.id, dismissedStanding(s)]),
        ...others.map(({ agent, state }) => [agent.id, state === "turn" ? "idle" : STANDINGS[state]]),
    ]);
}

// next, keeping each of prev's session objects whose content is unchanged, so a change to one agent re-renders that
// agent's tile alone
export function keepUnchangedSessions(prev: CockpitView | undefined, next: CockpitView): CockpitView {
    // a session moves between the grid and the idle line, so either of prev's lists may hold its old object
    const held = prev && [...prev.sessions, ...prev.idle];
    const id = (s: CockpitSession) => s.agent.id;
    return { ...next, sessions: keepUnchanged(held, next.sessions, id), idle: keepUnchanged(held, next.idle, id) };
}

// what the shell knows of a wait's conductor. unknown: the run is not loaded; checkedAt is when the store last
// started a fetch that would have found it (null before the store has loaded at all). Only a fetch begun strictly
// after the wait opened can say the run has no conductor: one begun the same moment may predate the run.
export type ConductorRead =
    | { kind: "unknown"; checkedAt: number | null }
    | { kind: "none" }
    | { kind: "gone" }
    | { kind: "live"; name: string; state: SessionState };

export function conductorRead(run: Run | undefined, sessions: SessionRow[], checkedAt: number | null): ConductorRead {
    if (run == null) {
        return { kind: "unknown", checkedAt };
    }
    if (!run.origintranscript && !run.conductoreffort) {
        return { kind: "none" };
    }
    // the initiative first: a conductor given a fresh session has a new transcript
    const c = sessions.find((s) => ofInitiative(run, s)) ?? sessions.find((s) => ofTranscript(run, s));
    return c ? { kind: "live", name: c.agent.name, state: c.state } : { kind: "gone" };
}

// One wait's escalation. Watching time accumulates over the spans the conductor was Watching at their start,
// pauses while it works and never resets. Once yours, a wait stays yours.
export interface WaitTrack {
    openedAt: number;
    watchedMs: number;
    lastTs: number;
    yours: boolean;
    why: WaitWhy | null;
    state: SessionState | null;
    conductorName: string | null;
    // when the conductor started reading gone, unbroken since; null while it reads anything else
    goneSince: number | null;
}

// null while pending: the wait is neither the conductor's nor yours yet
export function waitVerdict(
    track: WaitTrack | undefined,
    read: ConductorRead
): { owner: WaitOwner; why: WaitWhy | null; minutesLeft: number | null } | null {
    if (track == null) {
        return null;
    }
    const yours = (why: WaitWhy) => ({ owner: "you" as const, why, minutesLeft: null });
    if (track.yours) {
        return yours(track.why);
    }
    switch (read.kind) {
        case "unknown":
            return read.checkedAt != null && read.checkedAt > track.openedAt ? yours("none") : null;
        case "none":
            return yours("none");
        case "gone":
            return track.goneSince != null && track.lastTs - track.goneSince >= CONDUCTOR_GONE_GRACE_MS
                ? yours("exit")
                : null;
    }
    if (onYou(read.state)) {
        return yours("turn");
    }
    if (read.state !== "watching") {
        return { owner: "conductor", why: null, minutesLeft: null };
    }
    if (track.watchedMs >= WAIT_TIMER_MS) {
        return yours("timer");
    }
    return { owner: "conductor", why: null, minutesLeft: Math.ceil((WAIT_TIMER_MS - track.watchedMs) / MINUTE_MS) };
}

export function stepWait(prev: WaitTrack | undefined, read: ConductorRead, now: number): WaitTrack {
    const t: WaitTrack = prev
        ? { ...prev }
        : {
              openedAt: now,
              watchedMs: 0,
              lastTs: now,
              yours: false,
              why: null,
              state: null,
              conductorName: null,
              goneSince: null,
          };
    if (prev?.state === "watching") {
        t.watchedMs += Math.max(0, now - prev.lastTs);
    }
    t.lastTs = now;
    t.goneSince = read.kind === "gone" ? (prev?.goneSince ?? now) : null;
    t.state = read.kind === "live" ? read.state : null;
    if (read.kind === "live") {
        t.conductorName = read.name;
    }
    const v = waitVerdict(t, read);
    if (!t.yours && v?.owner === "you") {
        t.yours = true;
        t.why = v.why;
    }
    return t;
}

// steps every open wait; a wait no longer open drops out
export function stepEscalation(
    prev: Record<string, WaitTrack>,
    reads: Record<string, ConductorRead>,
    now: number
): Record<string, WaitTrack> {
    const next: Record<string, WaitTrack> = {};
    for (const [key, read] of Object.entries(reads)) {
        next[key] = stepWait(prev[key], read, now);
    }
    return next;
}

const FINAL_FAILED_TEXT = /final stage/i;

// a stopped agent as a heading reads it: "Lead exited", "Lead exited · restarting"
export function stoppedTitle({ word, returning }: StoppedAgent): string {
    return word.charAt(0).toUpperCase() + word.slice(1) + (returning ? " · restarting" : "");
}

export function waitShort(item: AttentionItem, run: Run | undefined): string {
    if (isAgentPrompt(item)) {
        return "Asks";
    }
    // before the run's status, which a lead can stop in any of
    if (item.kind === "run-stopped") {
        const stopped = runStopped(run);
        return stopped != null ? stoppedTitle(stopped) : "Stopped";
    }
    if (run?.status === "awaiting-review") {
        return "Plan to approve";
    }
    switch (item.kind) {
        case "ask":
        case "escalation":
            return "Asks";
        case "dag-blocked":
            return FINAL_FAILED_TEXT.test(item.text) ? "Final failed" : "Blocked";
        case "run-land-held":
            return "Landing held";
        case "run-unverified":
            return "Unverified";
    }
    return item.action;
}

export function waitLabel(item: AttentionItem): string {
    return item.kind === "ask" || item.kind === "escalation" ? `Asks: ${item.text}` : item.text;
}

export function runWaitOf(
    item: AttentionItem,
    runId: string,
    run: Run | undefined,
    track: WaitTrack | undefined,
    read: ConductorRead
): RunWait | null {
    const fixed = itemOwner(item);
    const v = fixed != null ? { owner: fixed, why: null, minutesLeft: null } : waitVerdict(track, read);
    if (v == null) {
        return null;
    }
    return {
        runId,
        key: item.key,
        item,
        short: waitShort(item, run),
        label: waitLabel(item),
        owner: v.owner,
        why: v.why,
        minutesLeft: v.minutesLeft,
        conductorName: read.kind === "live" ? read.name : (track?.conductorName ?? null),
        since: item.waitingsince,
    };
}

// the popup's second line: why the wait came to you from its conductor (why is set)
export function escalationReason(wait: RunWait): string {
    const name = wait.conductorName;
    switch (wait.why) {
        case "timer":
            return `${name} is Watching but didn't pick it up within ${WAIT_TIMER_MIN} min.`;
        case "exit":
            return name
                ? `Its conductor ${name} exited, so it comes to you.`
                : "Its conductor exited, so it comes to you.";
        case "turn":
            return `${name} ended its turn with this still open.`;
    }
    return "This run has no conductor.";
}

// the pane's waiting row: who has the wait and, while the conductor watches, how long until it comes to you
export function waitNote(wait: RunWait): string {
    const name = wait.conductorName ?? "";
    if (wait.owner === "conductor" && wait.minutesLeft != null) {
        return `${name} has it: it is Watching. This comes to you in ${wait.minutesLeft} min if it doesn't act.`;
    }
    if (wait.owner === "conductor") {
        return `${name} has it while it works. No timer runs while it is Working.`;
    }
    if (wait.owner === "lead") {
        return "The lead has it. It comes to you if the lead asks or stops.";
    }
    if (isAgentPrompt(wait.item)) {
        return "Waits on you: only you can answer this prompt.";
    }
    switch (wait.why) {
        case "timer":
            return `Waits on you: ${name} didn't pick it up within ${WAIT_TIMER_MIN} min.`;
        case "exit":
            return name ? `Waits on you: its conductor ${name} exited.` : "Waits on you: its conductor exited.";
        case "none":
            return "Waits on you: this run has no conductor.";
    }
    return `Waits on you: ${name} is on your turn, so it can't see this.`;
}

function when(ts: number, now: number): string {
    if (ts >= startOfDay(now)) {
        return fmtClock(ts);
    }
    return new Date(ts).toLocaleDateString([], { month: "short", day: "numeric" });
}

function ended(word: string, run: Run, now: number): string {
    return run.completedts ? `${word} ${when(run.completedts, now)}` : word;
}

// the run line's stage, from the run and, for a dag run, its digest
export function runStage(run: Run, digest: DagStatusDigest | undefined, now: number): string {
    const land = run.land;
    if (land?.state === "held" && !land.dismissed) {
        return "Landing held";
    }
    if (land?.state === "pending") {
        return "Landing";
    }
    switch (run.status) {
        case "done":
            return ended(land?.state === "landed" || land == null ? "Landed" : "Done", run, now);
        case "failed":
            return ended("Failed", run, now);
        case "cancelled":
            return ended("Cancelled", run, now);
        case "planning":
            return "Planning";
        case "awaiting-review":
            return "Plan review passed";
        case "plan-review":
            return "Reviewing plan";
        case "blocked":
            return "Blocked";
    }
    const final = digest?.final;
    if (final?.state === "failed") {
        return final.step ? `Final failed · ${final.step}` : "Final failed";
    }
    if (final != null && final.state !== "passed" && final.state !== "unverified") {
        const doing = finalStageHold(final) ?? final.step;
        return doing ? `Final · ${doing}` : "Final";
    }
    const counts = digest?.counts;
    if (counts != null && counts.total > 0) {
        return `Task ${Math.min(counts.done + 1, counts.total)} of ${counts.total}`;
    }
    return "Running";
}

// conductor: a wait its conductor or its lead has
export type RunLineTone = "yours" | "conductor" | "live" | "failed" | "done";

export function runLineFace(run: Run, stage: string, wait: RunWait | null): { text: string; tone: RunLineTone } {
    if (wait != null) {
        return { text: ownedWord(wait.short, wait.owner), tone: wait.owner === "you" ? "yours" : "conductor" };
    }
    if (run.status === "failed") {
        return { text: stage, tone: "failed" };
    }
    return { text: stage, tone: isLiveRun(run) ? "live" : "done" };
}

// the entry each row an item draws starts at, in order: a finished turn's fold is its one Worked line, the live turn
// draws its items open, a stretch of steps draws a row per step (or per image group)
function rowStarts(item: LayoutItem): number[] {
    if (item.kind === "turn") {
        return item.live ? item.items.flatMap(rowStarts) : [item.startIndex];
    }
    if (item.kind === "steps") {
        return stepRows(item.steps).map((r) =>
            r.kind === "step" ? r.step.index : r.kind === "images" ? r.steps[0].index : r.index
        );
    }
    return [item.index];
}

// the thumbnail's cut: back from the newest entry, across turns, until the rows the timeline draws for them reach
// rows. Laid out as the timeline lays them out (layoutTranscript), so the count is of rendered rows, not entries
export function fillEntries(entries: AgentEntry[], rows: number, active: boolean): AgentEntry[] {
    if (rows <= 0) {
        return [];
    }
    const starts = layoutTranscript(entries, { active }).flatMap(rowStarts);
    return starts.length <= rows ? entries : entries.slice(starts[starts.length - rows]);
}
