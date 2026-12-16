// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The cockpit's one router. A caller holding a string goes through openAddress (parseAddress, then
// openTarget); a caller holding an id builds the target. A landing is a load, then a select. The load awaits
// what proves its target exists and writes no selection; the select writes the destination's selection, then
// switches surface, so the destination renders the item on its first frame and a click never flashes the wrong
// one. A peek is the load alone, shown in the avatar popup (peekstore.ts) without moving the user. A landing
// that cannot open says why and leaves the user where they were — a silent no-op is the failure this module
// exists to remove.

import { pushToast } from "@/app/cockpit/notificationstore";
import { isEngineChild } from "@/app/cockpit/palette-data";
import { loadPaletteNotes, paletteNotesAtom } from "@/app/cockpit/palette-notesstore";
import { globalStore } from "@/app/store/global";
import * as WOS from "@/app/store/wos";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { joinRepoPath } from "@/util/paths";
import { showPane } from "../agents/agentpanes";
import type { AgentsViewModel } from "../agents/agents";
import { brainstormFilePath } from "../agents/brainstormmodel";
import { pollBrainstormNow } from "../agents/brainstormpoller";
import { attachBrainstorm, brainstormOwner, getBrainstorm, SESSION_BRAINSTORM } from "../agents/brainstormstore";
import { canvasDir, canvasProjectDir } from "../agents/canvasmodel";
import { attachCanvas, canvasOwner, getCanvas, selectCanvasBoard } from "../agents/canvasstore";
import { jumpToAgent } from "../agents/channelsprimitives";
import { selectChannel } from "../agents/channelsstore";
import { cockpitZoomAtom } from "../agents/cockpitsessionstore";
import { landMemoryProject } from "../agents/memorystore";
import { runRoleOf } from "../agents/runlineage";
import { loadSessionsArchive, sessionsArchiveAtom } from "../agents/sessionsarchivestore";
import { sessionSelection } from "../agents/sessionsruns";
import { setupTabAtom } from "../agents/setupstore";
import { usageLensAtom } from "../agents/usagestore";
import { workflowScanRunAtom } from "../agents/workflowscanstart";
import { HUB_PANE, tabKey, type WorkspaceTab } from "../agents/workspacemodel";
import { openNewNoteTab, openNoteTab } from "../agents/workspacenotestore";
import { rendersNow, updateWorkspaceTab } from "../agents/workspacestore";
import { boardFormAtom } from "../boards/boardformrequest";
import { boardsChannelAtom, followBoard, loadBoardList, selectBoard, setBoardsBack } from "../boards/boardstore";
import { openInCode } from "../code/codestore";
import { openDagLive, openDagTask } from "../orchestrate/dagmodalstate";
import { isCanvasSegment, parseAddress, type AddressHint, type OpenTarget } from "./address";
import { chunkKey, pendingDeleteKeysAtom } from "./briefundo";
import { effortDetailAtom, loadEffortDetail } from "./effortstore";
import { openHubTab } from "./jarvisstore";
import { loadRecordDetail } from "./jarvissubjectstore";
import { clearLoadingPeek, settlePeek, startPeek, type PeekTarget } from "./peekstore";
import { landOn, returnWhenClosed } from "./returnsurface";
import { refreshTaskList, taskListAtom, tasksErrorAtom } from "./tasksstore";

type OpenFailure = { ok: false; reason: "unsupported" | "unavailable" | "failed" | "superseded"; message: string };

export type OpenResult = { ok: true; notice?: string } | OpenFailure;

export type ReportOpen = (result: OpenResult) => void;

// what a load proved, for its select to write; a notice still lands, and says something on the way
type Loaded<T = undefined> = { ok: true; facts: T; notice?: string } | OpenFailure;

// the click (or key) that asked; Ctrl turns an open into a peek
export type OpenGesture = { ctrlKey: boolean; preventDefault(): void; stopPropagation(): void };

type ChannelTarget = Extract<OpenTarget, { kind: "channel" }>;
type AgentTarget = Extract<OpenTarget, { kind: "agent" }>;
type DagTarget = Extract<OpenTarget, { kind: "dag" }>;
type EffortTarget = Extract<OpenTarget, { kind: "effort" }>;
type RecordTarget = Extract<OpenTarget, { kind: "record" }>;
type CanvasTarget = Extract<OpenTarget, { kind: "canvas" }>;
type BrainstormTarget = Extract<OpenTarget, { kind: "brainstorm" }>;
type NoteTarget = Extract<OpenTarget, { kind: "note" }>;
type MemHygieneTarget = Extract<OpenTarget, { kind: "memhygiene" }>;
type WorkflowScanTarget = Extract<OpenTarget, { kind: "workflowscan" }>;
type CodeTarget = Extract<OpenTarget, { kind: "code" }>;
type BoardTarget = Extract<OpenTarget, { kind: "board" }>;
type Caller = AddressHint["caller"];

const OK: OpenResult = { ok: true };
const SUPERSEDED: OpenFailure = { ok: false, reason: "superseded", message: "" };

function loaded<T>(facts?: T, notice?: string): Loaded<T> {
    return notice != null ? { ok: true, facts, notice } : { ok: true, facts };
}

function unavailable(message: string): OpenFailure {
    return { ok: false, reason: "unavailable", message };
}

function failed(target: OpenTarget, why: string): OpenFailure {
    return { ok: false, reason: "failed", message: `Couldn't open ${targetName(target)}: ${why}` };
}

function targetName(target: OpenTarget): string {
    switch (target.kind) {
        case "channel":
            return `channel ${target.channelId}`;
        case "run":
            return `run ${target.runId}`;
        case "agent":
            return `agent ${target.tabId}`;
        case "record":
            return `record ${target.dossierId}`;
        case "effort":
            return `initiative ${target.effortId}`;
        case "canvas":
            return `canvas ${target.topic}`;
        case "brainstorm":
            return `brainstorm ${target.topic}`;
        case "note":
            return `note ${target.noteId}`;
        case "memhygiene":
            return `memory of ${target.project}`;
        case "workflowscan":
            return `workflow scan ${target.runId}`;
        case "dag":
            return `DAG ${target.dagId}`;
        case "code":
            return `file ${target.rel}`;
        case "board":
            return `board ${target.boardId}`;
    }
}

// A landing waits on its load, so a second click can start before the first lands. Each open or peek takes the
// next number, and one that finds the counter moved on during an await is superseded and writes nothing more.
let openSeq = 0;

function nextOpen(): () => boolean {
    const token = ++openSeq;
    return () => token === openSeq;
}

function errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

export async function openTarget(
    model: AgentsViewModel,
    target: OpenTarget,
    report: ReportOpen = toast,
    caller?: Caller
): Promise<OpenResult> {
    // an agent's reveal never moves the user, so it peeks; openNote routes any other open (a tab or a peek)
    if (target.kind === "note") {
        return caller == null ? openNote(model, target, report) : peekTarget(model, target, report);
    }
    const current = nextOpen();
    // the peek still loading is superseded, so its spinner goes back to whatever it replaced
    clearLoadingPeek();
    return landAndReport(model, target, current, report, caller);
}

// An open whose target is there only after a wait (a conductor tab the server is reopening, listed once its first
// status arrives) takes its number before the wait, so an open the user makes meanwhile supersedes it, as does a
// surface they switch to. A wait that throws opens nothing: superseded, it is silent, since the user has moved on;
// otherwise it throws on.
export async function openAfter(
    model: AgentsViewModel,
    ready: () => Promise<Exclude<OpenTarget, NoteTarget>>,
    report: ReportOpen = toast
): Promise<OpenResult> {
    const current = nextOpen();
    clearLoadingPeek();
    const surface = globalStore.get(model.surfaceAtom);
    const superseded = () => !current() || globalStore.get(model.surfaceAtom) !== surface;
    let target: Exclude<OpenTarget, NoteTarget>;
    try {
        target = await ready();
    } catch (e) {
        if (superseded()) {
            return SUPERSEDED;
        }
        throw e;
    }
    if (superseded()) {
        return SUPERSEDED;
    }
    return landAndReport(model, target, current, report);
}

async function landAndReport(
    model: AgentsViewModel,
    target: Exclude<OpenTarget, NoteTarget>,
    current: () => boolean,
    report: ReportOpen,
    caller?: Caller
): Promise<OpenResult> {
    let result: OpenResult;
    try {
        result = await land(model, target, current, caller);
    } catch (e) {
        result = current() ? failed(target, errorText(e)) : SUPERSEDED;
    }
    deliver(result, report);
    return result;
}

export async function openAddress(
    model: AgentsViewModel,
    address: string,
    hint?: AddressHint,
    report: ReportOpen = toast
): Promise<OpenResult> {
    const parsed = parseAddress(address, hint);
    if (parsed.kind === "unsupported") {
        return refuse(parsed.message, report);
    }
    return openTarget(model, parsed, report, hint?.caller);
}

export function isPeekable(target: OpenTarget): boolean {
    return (
        target.kind !== "canvas" &&
        target.kind !== "brainstorm" &&
        target.kind !== "memhygiene" &&
        target.kind !== "workflowscan" &&
        target.kind !== "code" &&
        target.kind !== "board"
    );
}

// an address that does not parse still peeks, so the refusal is the peek's own toast
export function isPeekableAddress(address: string, hint?: AddressHint): boolean {
    const parsed = parseAddress(address, hint);
    return parsed.kind === "unsupported" || isPeekable(parsed);
}

// Load the target and show it in the avatar popup, writing no destination selection. The popup opens at once on
// a loading item; a failed load puts it back as it was and says why.
export async function peekTarget(
    model: AgentsViewModel,
    target: OpenTarget,
    report: ReportOpen = toast
): Promise<OpenResult> {
    if (
        target.kind === "canvas" ||
        target.kind === "brainstorm" ||
        target.kind === "memhygiene" ||
        target.kind === "workflowscan" ||
        target.kind === "code" ||
        target.kind === "board"
    ) {
        return openTarget(model, target, report);
    }
    const current = nextOpen();
    let result: OpenResult;
    try {
        result = await peek(model, target, current);
    } catch (e) {
        result = current() ? failed(target, errorText(e)) : SUPERSEDED;
    }
    if ("reason" in result && result.reason !== "superseded") {
        clearLoadingPeek();
    }
    deliver(result, report);
    return result;
}

export async function peekAddress(
    model: AgentsViewModel,
    address: string,
    hint?: AddressHint,
    report: ReportOpen = toast
): Promise<OpenResult> {
    const parsed = parseAddress(address, hint);
    if (parsed.kind === "unsupported") {
        return refuse(parsed.message, report);
    }
    return peekTarget(model, parsed, report);
}

// A peek consumes its click: a link nested in a row with its own handler must not peek and then open the row.
export function openOrPeek(model: AgentsViewModel, target: OpenTarget, event?: OpenGesture): Promise<OpenResult> {
    if (event?.ctrlKey && isPeekable(target)) {
        event.preventDefault();
        event.stopPropagation();
        return peekTarget(model, target);
    }
    return openTarget(model, target);
}

export function openOrPeekAddress(
    model: AgentsViewModel,
    address: string,
    event?: OpenGesture,
    hint?: AddressHint
): Promise<OpenResult> {
    if (event?.ctrlKey && isPeekableAddress(address, hint)) {
        event.preventDefault();
        event.stopPropagation();
        return peekAddress(model, address, hint);
    }
    return openAddress(model, address, hint);
}

// a click on a dead address is still the user's latest; a slower landing must not arrive over its toast
async function refuse(message: string, report: ReportOpen): Promise<OpenResult> {
    nextOpen();
    clearLoadingPeek();
    const result: OpenResult = { ok: false, reason: "unsupported", message };
    deliver(result, report);
    return result;
}

// superseded is never reported: the open that replaced it is the one the user is waiting on
function deliver(result: OpenResult, report: ReportOpen): void {
    if ("reason" in result ? result.reason !== "superseded" : result.notice != null) {
        report(result);
    }
}

// narrowed with `in`: the tsconfig is not strict, so the `ok` literal does not discriminate the union
function toast(result: OpenResult): void {
    if ("reason" in result) {
        pushToast({ title: result.message, message: "", level: result.reason === "failed" ? "error" : "warn" });
        return;
    }
    pushToast({ title: result.notice ?? "", message: "", level: "info" });
}

async function land(
    model: AgentsViewModel,
    target: Exclude<OpenTarget, NoteTarget>,
    current: () => boolean,
    caller: Caller
): Promise<OpenResult> {
    switch (target.kind) {
        case "channel":
            return select(await loadChannelTab(target.channelId, target.runId, current), (tab) =>
                selectHubTab(model, tab)
            );
        case "run":
            return select(await loadRun(target.runId, current), (r) => selectHubTab(model, runTab(r.runId)));
        case "dag":
            return select(await loadDag(target.dagId, current), (d) => selectDag(model, target, d));
        case "agent":
            return landAgent(model, target, current);
        case "record":
            return select(await loadRecord(target, current), () => selectRecord(model, target));
        case "effort":
            return select(await loadEffort(target.effortId, current), (e) => selectEffort(model, target, e));
        case "canvas":
            return select(await loadCanvas(model, target, current, caller), (c) => selectCanvas(model, target, c));
        case "brainstorm":
            return select(await loadBrainstorm(model, target, current, caller), (b) =>
                selectBrainstorm(model, target, b, current)
            );
        case "memhygiene":
            return select(await loadMemHygiene(target, current), (listed) =>
                selectMemHygiene(model, listed, target.project)
            );
        // the lens follows the run's own object, so there is nothing to load first
        case "workflowscan":
            return selectWorkflowScan(model, target.runId);
        case "code":
            return landCode(model, target, current);
        case "board":
            return select(await loadBoard(target, current), () => selectBoardTarget(model, target));
    }
}

// Code stats before it jumps: openInCode on a missing file lands the user on an empty editor, which says nothing.
async function landCode(model: AgentsViewModel, target: CodeTarget, current: () => boolean): Promise<OpenResult> {
    const info = await RpcApi.FileInfoCommand(TabRpcClient, {
        info: { path: joinRepoPath(target.projectPath, target.rel) },
    });
    if (!current()) {
        return SUPERSEDED;
    }
    if (info == null || info.notfound) {
        return unavailable(`No such file: ${target.rel}`);
    }
    await openInCode(model, { projectPath: target.projectPath, rel: target.rel, line: target.line });
    return OK;
}

// the list proves the board is there, and is what the surface renders on its first frame
async function loadBoard(target: BoardTarget, current: () => boolean): Promise<Loaded> {
    const list = await loadBoardList(target.channelId);
    if (!current()) {
        return SUPERSEDED;
    }
    const board = list.boards.find((b) => b.id === target.boardId);
    return board != null ? loaded() : unavailable("This board is gone");
}

// every drawn board opens on Boards, following its newest drawing, wherever its agent is; from names the agent a
// toast or row opened it from, for Back
function selectBoardTarget(model: AgentsViewModel, target: BoardTarget): OpenResult {
    selectBoard(target.channelId, target.boardId);
    followBoard(target.boardId);
    if (target.from != null) {
        landOnBoardsFrom(model, target.from);
    } else {
        landOn(model.surfaceAtom, "boards");
    }
    return OK;
}

// ends the Back running now, if any
let endBack: (() => void) | null = null;

// Lands on Boards with Back to the agent, for a caller that sets the Boards selection or form itself. Back lasts
// while Boards shows, across board switches, and ends when Boards is left any way or the agent closes.
export function landOnBoardsFrom(model: AgentsViewModel, agentId: string): void {
    landOn(model.surfaceAtom, "boards");
    endBack?.();
    const present = () => globalStore.get(model.agentsAtom).some((a) => a.id === agentId);
    if (!present()) {
        return;
    }
    const end = () => {
        unsubSurface();
        unsubAgents();
        if (endBack === end) {
            endBack = null;
            setBoardsBack(null);
        }
    };
    const unsubSurface = globalStore.sub(model.surfaceAtom, () => {
        if (globalStore.get(model.surfaceAtom) !== "boards") {
            end();
        }
    });
    const unsubAgents = globalStore.sub(model.agentsAtom, () => {
        if (!present()) {
            end();
        }
    });
    endBack = end;
    // set by hand, not landOn: Back closes the round trip, so it leaves no trail back to Boards
    const go = () => {
        globalStore.set(model.focusIdAtom, agentId);
        globalStore.set(model.surfaceAtom, "agent");
    };
    setBoardsBack({ agentId, go });
}

// Ask a board about this…: pins the project, asks the Boards surface for its form on the thing, and lands there.
// Nothing to load: the form makes the board.
export function openBoardAsk(model: AgentsViewModel, channelId: string, about: BoardSource): void {
    globalStore.set(boardsChannelAtom, channelId);
    globalStore.set(boardFormAtom, { kind: "about", channelId, about });
    landOn(model.surfaceAtom, "boards");
}

async function select<T>(load: Loaded<T>, write: (facts: T) => OpenResult | Promise<OpenResult>): Promise<OpenResult> {
    if ("reason" in load) {
        return load;
    }
    const result = await write(load.facts);
    return "reason" in result || load.notice == null ? result : { ok: true, notice: load.notice };
}

async function peek(
    model: AgentsViewModel,
    target: Exclude<
        OpenTarget,
        CanvasTarget | BrainstormTarget | MemHygieneTarget | WorkflowScanTarget | CodeTarget | BoardTarget
    >,
    current: () => boolean
): Promise<OpenResult> {
    const resolved =
        target.kind === "channel"
            ? await channelRun(target, current)
            : target.kind === "dag"
              ? await dagRun(target.dagId, current)
              : loaded<PeekTarget>(target);
    if ("reason" in resolved) {
        return resolved;
    }
    const item = startPeek(resolved.facts);
    const load = await loadPeek(model, resolved.facts, current);
    if ("reason" in load) {
        return load;
    }
    settlePeek(item);
    return load.notice != null ? { ok: true, notice: load.notice } : OK;
}

function loadPeek(
    model: AgentsViewModel,
    target: PeekTarget,
    current: () => boolean
): Loaded<unknown> | Promise<Loaded<unknown>> {
    switch (target.kind) {
        case "run":
            return loadRun(target.runId, current);
        case "agent":
            return loadAgent(model, target.tabId);
        case "record":
            return loadRecord(target, current);
        case "effort":
            return loadEffort(target.effortId, current);
        case "note":
            return loadNote(target.noteId, current);
    }
}

// A channel has no peek of its own: it shows the run it names, else its newest.
async function channelRun(target: ChannelTarget, current: () => boolean): Promise<Loaded<PeekTarget>> {
    if (target.runId) {
        return loaded<PeekTarget>({ kind: "run", runId: target.runId });
    }
    const channel = await loadChannel(target.channelId, current);
    if ("reason" in channel) {
        return channel;
    }
    const newest = await newestRun(target.channelId, current);
    if ("reason" in newest) {
        return newest;
    }
    if (newest.facts == null) {
        return unavailable("That channel has no run to peek");
    }
    return loaded<PeekTarget>({ kind: "run", runId: newest.facts });
}

// A dag has no peek of its own either: it shows its owner run.
async function dagRun(dagId: string, current: () => boolean): Promise<Loaded<PeekTarget>> {
    const group = await loadGroup(dagId, current);
    if ("reason" in group) {
        return group;
    }
    return loaded<PeekTarget>({ kind: "run", runId: group.facts.runid });
}

// the run a landing opens, and the channel that proved it has somewhere to live
type RunLanding = { channelId: string; runId: string };

async function loadChannel(channelId: string, current: () => boolean): Promise<Loaded> {
    const channel = await WOS.loadAndPinWaveObject<Channel>(WOS.makeORef("channel", channelId));
    if (!current()) {
        return SUPERSEDED;
    }
    return channel != null ? loaded() : unavailable("That channel no longer exists");
}

async function loadRunLanding(channelId: string, runId: string, current: () => boolean): Promise<Loaded<RunLanding>> {
    const channel = await loadChannel(channelId, current);
    return "reason" in channel ? channel : loaded({ channelId, runId });
}

function runTab(runId: string): WorkspaceTab {
    return { kind: "run", runId, view: "tasks" };
}

// A channel opens the run it names, else its newest, else its launcher. The launcher reads the active channel's runs,
// so its channel is selected before it shows
async function loadChannelTab(
    channelId: string,
    runId: string | undefined,
    current: () => boolean
): Promise<Loaded<WorkspaceTab>> {
    const channel = await loadChannel(channelId, current);
    if ("reason" in channel) {
        return channel;
    }
    if (runId) {
        return loaded(runTab(runId));
    }
    const newest = await newestRun(channelId, current);
    if ("reason" in newest) {
        return newest;
    }
    if (newest.facts != null) {
        return loaded(runTab(newest.facts));
    }
    await selectChannel(channelId);
    return current() ? loaded<WorkspaceTab>({ kind: "launcher", channelId }) : SUPERSEDED;
}

// the channel's newest run id, null when it has none; the engine's task runs count
async function newestRun(channelId: string, current: () => boolean): Promise<Loaded<string | null>> {
    const rtn = await RpcApi.ListChannelRunsCommand(TabRpcClient, { channelid: channelId, limit: 1, tasks: true });
    if (!current()) {
        return SUPERSEDED;
    }
    return loaded(rtn?.runs?.[0]?.id ?? null);
}

// The channel comes off the run's own object, because a run row projected from WorkState carries no channel.
async function loadRun(runId: string, current: () => boolean): Promise<Loaded<RunLanding>> {
    const run = await WOS.loadAndPinWaveObject<Run>(WOS.makeORef("run", runId));
    if (!current()) {
        return SUPERSEDED;
    }
    if (run == null) {
        return unavailable("That run no longer exists");
    }
    if (!run.channeloid) {
        return unavailable("That run has no channel to open it in");
    }
    let dag: TaskGroup | undefined;
    if (isEngineChild(run) && !run.taskid && run.dagoref) {
        dag = (await WOS.loadAndPinWaveObject<TaskGroup>(WOS.makeORef("dag", run.dagoref))) ?? undefined;
        if (!current()) {
            return SUPERSEDED;
        }
    }
    const tabRunId = tabRunOf(run, dag);
    if (tabRunId == null) {
        return unavailable("That run is part of another run and has no tab of its own");
    }
    return loadRunLanding(tabRunId === run.oid ? run.channeloid : dag.channelid, tabRunId, current);
}

// tabRunOf is the run whose tab shows run, or null when there is none. An engine child the lists hide shows on its
// owner's: the channel's run list leaves brainstorm sessions out, so selecting one there fell back to another run.
// A task child keeps its own, which offers its task in the run's DAG.
function tabRunOf(run: Run, dag: TaskGroup | undefined): string | null {
    if (!isEngineChild(run) || run.taskid) {
        return run.oid;
    }
    const role = runRoleOf(run, dag);
    return role?.kind === "stage" ? role.leadRunId : null;
}

const DAG_GONE = "That DAG no longer exists";

async function loadGroup(dagId: string, current: () => boolean): Promise<Loaded<TaskGroup>> {
    const group = await WOS.loadAndPinWaveObject<TaskGroup>(WOS.makeORef("dag", dagId));
    if (!current()) {
        return SUPERSEDED;
    }
    return group != null ? loaded(group) : unavailable(DAG_GONE);
}

// A dag lands on its owner run's tab, the DAG modal over Hub: the run and channel come off the dag, never off whoever
// asked, which is what let a worker run pose as the owner.
async function loadDag(dagId: string, current: () => boolean): Promise<Loaded<RunLanding>> {
    const group = await loadGroup(dagId, current);
    if ("reason" in group) {
        return group;
    }
    return loadRunLanding(group.facts.channelid, group.facts.runid, current);
}

function selectDag(model: AgentsViewModel, target: DagTarget, landing: RunLanding): OpenResult {
    selectHubTab(model, runTab(landing.runId));
    const dagOref = WOS.makeORef("dag", target.dagId);
    if (target.taskId) {
        openDagTask(dagOref, target.taskId);
    } else {
        openDagLive(dagOref);
    }
    returnWhenClosed("dag");
    return OK;
}

// every Hub landing: the tab in Hub's pane, then Hub
function selectHubTab(model: AgentsViewModel, tab: WorkspaceTab): OpenResult {
    openHubTab(tab);
    landOn(model.surfaceAtom, "jarvis");
    return OK;
}

const AGENT_ENDED = "That agent session has ended";
// pkg/jarvis/effortops.go EffortEvent_WorkerStarted; its text is "<tabId> <worker name>"
const WORKER_STARTED = "worker-started";

function loadAgent(model: AgentsViewModel, tabId: string): Loaded {
    // the Agent surface shows a background terminal as readily as an agent, so both count as the roster
    const roster = [...globalStore.get(model.agentsAtom), ...globalStore.get(model.terminalsAtom)];
    return roster.some((a) => a.id === tabId) ? loaded() : unavailable(AGENT_ENDED);
}

function selectAgent(model: AgentsViewModel, tabId: string): OpenResult {
    jumpToAgent(model, tabId);
    return OK;
}

async function landAgent(model: AgentsViewModel, target: AgentTarget, current: () => boolean): Promise<OpenResult> {
    const live = loadAgent(model, target.tabId);
    if (!("reason" in live) || target.effortId == null) {
        return select(live, () => selectAgent(model, target.tabId));
    }
    return select(await loadEndedWorker(target.tabId, target.effortId, current), (s) => selectSession(model, s));
}

// An ended worker's tab is gone, but its initiative's worker-started event recorded its session, which Sessions still
// shows. With no such record, or a session past the archive's window, the agent has ended as before.
async function loadEndedWorker(
    tabId: string,
    effortId: string,
    current: () => boolean
): Promise<Loaded<SessionActivity>> {
    const effort = await loadEffort(effortId, current);
    if ("reason" in effort) {
        return effort.reason === "superseded" ? effort : unavailable(AGENT_ENDED);
    }
    const started = (effort.facts.events ?? [])
        .filter((ev) => ev.kind === WORKER_STARTED && ev.text?.split(" ")[0] === tabId)
        .at(-1);
    const id = started?.session;
    if (!id) {
        return unavailable(AGENT_ENDED);
    }
    const find = () => globalStore.get(sessionsArchiveAtom)?.find((s) => s.id === id);
    // the archive loads with the Sessions surface and may predate the worker, so a miss loads it once
    if (find() == null) {
        await loadSessionsArchive();
        if (!current()) {
            return SUPERSEDED;
        }
    }
    const session = find();
    return session != null ? loaded(session) : unavailable(AGENT_ENDED);
}

// as Sessions' own list selects a session: its own entry, else its run with it in view
function selectSession(model: AgentsViewModel, s: SessionActivity): OpenResult {
    const to = sessionSelection(s);
    globalStore.set(model.sessionsSelAtom, to.sel);
    if (to.member != null) {
        globalStore.set(model.sessionsMemberAtom, to.member);
    }
    landOn(model.surfaceAtom, "sessions");
    return OK;
}

// A reveal names its caller: the canvas is that agent's, in its cwd. The agent reveals on every revision, so its
// reveal only attaches: the user may be anywhere, and moving them there each time pulls them off their work. The
// trail toast and the header's Canvas toggle say it is there. A palette or citation open has no caller, so it is
// the user asking to see it: it lands on whichever agent already has the topic open, in canvas mode. A caller's
// reveal with show is the user asking through the agent: it attaches, then lands the same way.
type CanvasLanding = { owner: string } | { agentId: string; dir: string; cwd: string; show: boolean };

async function loadCanvas(
    model: AgentsViewModel,
    target: CanvasTarget,
    current: () => boolean,
    caller: Caller
): Promise<Loaded<CanvasLanding>> {
    const { topic, board } = target;
    // parseAddress refuses path characters, but a target built in code never went through it
    if (!isCanvasSegment(topic) || (board != null && !isCanvasSegment(board))) {
        return { ok: false, reason: "unsupported", message: `Not a canvas name: ${topic}` };
    }
    const roster = [...globalStore.get(model.agentsAtom), ...globalStore.get(model.terminalsAtom)];
    if (caller == null) {
        const owner = canvasOwner(topic, new Set(roster.map((a) => a.id)));
        return owner != null ? loaded({ owner }) : unavailable(`No agent has the canvas ${topic} open`);
    }
    const agent = roster.find((a) => a.blockId != null && a.blockId === caller.blockId);
    if (agent == null || !caller.cwd) {
        return unavailable(`Run wsh ui reveal canvas:${topic} from the agent's terminal`);
    }
    const dir = canvasDir(caller.cwd, topic);
    const project = canvasProjectDir(dir);
    const info = await RpcApi.FileInfoCommand(TabRpcClient, { info: { path: project } });
    if (!current()) {
        return SUPERSEDED;
    }
    if (info == null || info.notfound) {
        return unavailable(`No canvas at ${project}`);
    }
    return loaded({ agentId: agent.id, dir, cwd: caller.cwd, show: caller.show === true });
}

function selectCanvas(model: AgentsViewModel, target: CanvasTarget, landing: CanvasLanding): OpenResult {
    const { topic, board } = target;
    if ("owner" in landing) {
        if (board != null && board !== getCanvas(landing.owner)?.board) {
            selectCanvasBoard(landing.owner, board);
        }
        showPane(model, landing.owner, "canvas", true, Date.now());
        jumpToAgent(model, landing.owner);
        return OK;
    }
    attachCanvas(landing.agentId, { topic, dir: landing.dir, projectDir: landing.cwd, board }, Date.now());
    if (landing.show) {
        showPane(model, landing.agentId, "canvas", true, Date.now());
        jumpToAgent(model, landing.agentId);
    }
    return OK;
}

// A brainstorm lands as a canvas does: an agent's reveal only attaches, and an open with no caller lands on the
// agent that has the topic, in brainstorm mode. The attach is also written to the tab's meta, which is what
// re-attaches it after a restart.
type BrainstormLanding = { owner: string } | { agentId: string; cwd: string; path: string; show: boolean };

async function loadBrainstorm(
    model: AgentsViewModel,
    target: BrainstormTarget,
    current: () => boolean,
    caller: Caller
): Promise<Loaded<BrainstormLanding>> {
    const { topic } = target;
    // parseAddress refuses path characters, but a target built in code never went through it
    if (!isCanvasSegment(topic)) {
        return { ok: false, reason: "unsupported", message: `Not a brainstorm name: ${topic}` };
    }
    if (caller == null) {
        const owner = brainstormOwner(topic);
        return owner != null ? loaded({ owner }) : unavailable(`No agent has the brainstorm ${topic} open`);
    }
    const roster = [...globalStore.get(model.agentsAtom), ...globalStore.get(model.terminalsAtom)];
    const agent = roster.find((a) => a.blockId != null && a.blockId === caller.blockId);
    if (agent == null || !caller.cwd) {
        return unavailable(`Run wsh ui reveal brainstorm:${topic} from the agent's terminal`);
    }
    const path = brainstormFilePath(caller.cwd, topic);
    const info = await RpcApi.FileInfoCommand(TabRpcClient, { info: { path } });
    if (!current()) {
        return SUPERSEDED;
    }
    if (info == null || info.notfound) {
        return unavailable(`No brainstorm at ${path}`);
    }
    return loaded({ agentId: agent.id, cwd: caller.cwd, path, show: caller.show === true });
}

async function selectBrainstorm(
    model: AgentsViewModel,
    target: BrainstormTarget,
    landing: BrainstormLanding,
    current: () => boolean
): Promise<OpenResult> {
    if ("owner" in landing) {
        showPane(model, landing.owner, "brainstorm", true, Date.now());
        jumpToAgent(model, landing.owner);
        return OK;
    }
    // the first reveal opens the pane: left on the terminal, the user watched the agent's tool echo the whole file.
    // The same one revealed again keeps it where the user left it
    const before = getBrainstorm(landing.agentId);
    attachBrainstorm(landing.agentId, { topic: target.topic, cwd: landing.cwd }, Date.now());
    const shows = landing.show || getBrainstorm(landing.agentId) !== before;
    const read = pollBrainstormNow(model, landing.agentId);
    // a kickoff shows as its Initiative tab, which showPane can only tell once the file is read. An open made during
    // the read is the one the user is waiting on, so this one shows nothing
    if (shows && getBrainstorm(landing.agentId)?.file == null) {
        await read;
    }
    const superseded = !current();
    if (shows && !superseded) {
        showPane(model, landing.agentId, "brainstorm", true, Date.now());
        if (landing.show) {
            jumpToAgent(model, landing.agentId);
        }
    }
    // the attach stands without the meta: it only costs the re-attach after a restart
    try {
        await RpcApi.SetMetaCommand(TabRpcClient, {
            oref: WOS.makeORef("tab", landing.agentId),
            meta: { [SESSION_BRAINSTORM]: landing.path },
        });
    } catch (e) {
        console.warn("brainstorm reveal: writing session:brainstorm failed", landing.agentId, landing.path, e);
    }
    return superseded ? SUPERSEDED : OK;
}

// The tab renders nothing until the record's detail loads, so it cannot say a record is gone; the list can.
// The list loads once per Brief mount, so a record created since is refreshed in before it is called missing.
async function loadRecord(target: RecordTarget, current: () => boolean): Promise<Loaded> {
    const listed = () => globalStore.get(taskListAtom)?.some((d) => d.id === target.dossierId) === true;
    if (!listed()) {
        await refreshTaskList();
        if (!current()) {
            return SUPERSEDED;
        }
        if (!listed()) {
            const loadError = globalStore.get(tasksErrorAtom);
            return loadError != null ? failed(target, loadError) : unavailable("That record no longer exists");
        }
    }
    return loaded();
}

// A record's home is its tab in Hub's pane: it is the only place that writes a record's status. Detail is loaded
// before the surface flips so the tab mounts on the record rather than on its own empty frame.
function selectRecord(model: AgentsViewModel, target: RecordTarget): OpenResult {
    loadRecordDetail(target.dossierId);
    return selectHubTab(model, { kind: "record", dossierId: target.dossierId });
}

// A rejected fetch and one that leaves no entry both mean the initiative is gone: the store throws on a missing
// effort, and the cache entry is what the tab reads.
const EFFORT_GONE = "That initiative no longer exists";

async function loadEffort(effortId: string, current: () => boolean): Promise<Loaded<Effort>> {
    const oref = "effort:" + effortId;
    try {
        await loadEffortDetail(oref);
    } catch {
        return current() ? unavailable(EFFORT_GONE) : SUPERSEDED;
    }
    if (!current()) {
        return SUPERSEDED;
    }
    const effort = globalStore.get(effortDetailAtom).get(oref);
    return effort != null ? loaded(effort) : unavailable(EFFORT_GONE);
}

// a chunk lands on Plan with it open, by its place in the plan Plan draws (pending deletes gone); a chunk no longer in
// the plan opens the initiative as it is
function selectEffort(model: AgentsViewModel, target: EffortTarget, effort: Effort): OpenResult {
    const tab: WorkspaceTab = { kind: "initiative", effortId: target.effortId };
    const result = selectHubTab(model, tab);
    const chunk = target.chunk;
    if (chunk == null) {
        return result;
    }
    const oref = "effort:" + target.effortId;
    const pending = globalStore.get(pendingDeleteKeysAtom);
    const at = (effort.chunks ?? [])
        .filter((c) => !pending.has(chunkKey(oref, c.label)))
        .findIndex((c) => c.label === chunk);
    if (at >= 0) {
        updateWorkspaceTab(HUB_PANE, tabKey(tab), { view: "plan", open: at + 1 });
    }
    return result;
}

// Any rejected read, a timeout included, reads as gone, as an initiative's does: the server names no cause.
const NOTE_GONE = "That note no longer exists";

async function loadNote(noteId: string, current: () => boolean): Promise<Loaded> {
    try {
        await RpcApi.ReadVaultNoteCommand(TabRpcClient, { id: noteId });
    } catch {
        return current() ? unavailable(NOTE_GONE) : SUPERSEDED;
    }
    return current() ? loaded() : SUPERSEDED;
}

// A user note lands as a tab in its agent's pane: the open's from, else the selected agent. The pane can take it on the
// Cockpit zoom on that agent, which draws its pane in either view, so the user stays; else where the agent renders now,
// landing on the Agent surface there. Anywhere else, and for an id not in the user note list (a vault memory note), the
// open peeks, read-only, and moves nothing.
type NotePane = { agentId: string; land: () => void } | { why: string };

const NEW_NOTE_NO_AGENT = "Select an agent first: a new note opens in an agent's Rendered pane";
const NEW_NOTE_NO_PANE = "A new note opens in an agent's Rendered pane, and this agent shows none";

function notePane(model: AgentsViewModel, from: string | undefined): NotePane {
    const agentId = from ?? globalStore.get(model.focusIdAtom);
    if (agentId == null) {
        return { why: NEW_NOTE_NO_AGENT };
    }
    const surface = globalStore.get(model.surfaceAtom);
    if (surface === "cockpit" && globalStore.get(cockpitZoomAtom) === agentId) {
        return { agentId, land: () => {} };
    }
    if (!rendersNow(model, agentId)) {
        return { why: NEW_NOTE_NO_PANE };
    }
    const there = surface === "agent" && globalStore.get(model.focusIdAtom) === agentId;
    return { agentId, land: there ? () => {} : () => jumpToAgent(model, agentId) };
}

// the list read also refreshes what the tab renders. A failed read cannot tell a user note from a vault one, so it
// peeks, which shows either
async function openNote(model: AgentsViewModel, target: NoteTarget, report: ReportOpen): Promise<OpenResult> {
    const current = nextOpen();
    clearLoadingPeek();
    try {
        await loadPaletteNotes();
    } catch (e) {
        console.warn("open note: reading the note list failed, peeking instead", target.noteId, e);
    }
    if (!current()) {
        return SUPERSEDED;
    }
    const note = globalStore.get(paletteNotesAtom)?.find((n) => n.id === target.noteId);
    const pane = note != null ? notePane(model, target.from) : null;
    if (pane == null || "why" in pane) {
        return peekTarget(model, target, report);
    }
    openNoteTab(pane.agentId, note, target.edit === true);
    pane.land();
    return OK;
}

// a new note has no peek, so where no pane can take it the open is refused, saying why
export function openNewNote(model: AgentsViewModel, title: string): OpenResult {
    nextOpen();
    clearLoadingPeek();
    const pane = notePane(model, undefined);
    if ("why" in pane) {
        return unavailable(pane.why);
    }
    openNewNoteTab(pane.agentId, title);
    pane.land();
    return OK;
}

// The Memory tab shows only registered projects, so an unregistered one has nothing to land on; a registered one
// lands with its first waiting row opened. A failed list is reported as such rather than as a missing project.
async function loadMemHygiene(target: MemHygieneTarget, current: () => boolean): Promise<Loaded<MemHygieneProject[]>> {
    let projects: MemHygieneProject[];
    try {
        projects = (await RpcApi.ListMemoryHygieneCommand(TabRpcClient))?.projects ?? [];
    } catch (e) {
        return current() ? failed(target, errorText(e)) : SUPERSEDED;
    }
    if (!current()) {
        return SUPERSEDED;
    }
    return projects.some((p) => p.project === target.project)
        ? loaded(projects)
        : unavailable(`${target.project} is not a registered project`);
}

function selectMemHygiene(model: AgentsViewModel, listed: MemHygieneProject[], project: string): OpenResult {
    globalStore.set(setupTabAtom, "memory");
    landMemoryProject(listed, project);
    landOn(model.surfaceAtom, "setup");
    return OK;
}

function selectWorkflowScan(model: AgentsViewModel, runId: string): OpenResult {
    globalStore.set(workflowScanRunAtom, runId);
    globalStore.set(usageLensAtom, "workflow");
    landOn(model.surfaceAtom, "usage");
    return OK;
}
