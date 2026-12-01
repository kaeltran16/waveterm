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
import { globalStore } from "@/app/store/global";
import * as WOS from "@/app/store/wos";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { joinRepoPath } from "@/util/paths";
import { fireAndForget } from "@/util/util";
import { showPane } from "../agents/agentpanes";
import type { AgentsViewModel } from "../agents/agents";
import { brainstormFilePath } from "../agents/brainstormmodel";
import { pollBrainstormNow } from "../agents/brainstormpoller";
import { attachBrainstorm, brainstormOwner, getBrainstorm, SESSION_BRAINSTORM } from "../agents/brainstormstore";
import { canvasDir, canvasProjectDir } from "../agents/canvasmodel";
import { attachCanvas, canvasOwner, getCanvas, selectCanvasBoard } from "../agents/canvasstore";
import { jumpToAgent } from "../agents/channelsprimitives";
import { selectChannel } from "../agents/channelsstore";
import { landMemoryProject } from "../agents/memorystore";
import { runRoleOf } from "../agents/runlineage";
import { setupTabAtom } from "../agents/setupstore";
import { usageLensAtom } from "../agents/usagestore";
import { workflowScanRunAtom } from "../agents/workflowscanstart";
import { boardFormAtom } from "../boards/boardformrequest";
import { boardsChannelAtom, followBoard, loadBoardList, selectBoard, setBoardsBack } from "../boards/boardstore";
import { openInCode } from "../code/codestore";
import { openDagLive, openDagTask } from "../orchestrate/dagmodalstate";
import { isCanvasSegment, parseAddress, type AddressHint, type OpenTarget } from "./address";
import { effortDetailAtom, loadEffortDetail } from "./effortstore";
import { briefPeekRecordAtom, briefSheetOpenAtom } from "./jarvisstore";
import {
    clearSubject,
    loadRecordDetail,
    reloadRecordDetail,
    selectSubject,
    setActiveRunId,
} from "./jarvissubjectstore";
import { clearLoadingPeek, settlePeek, startPeek, type PeekTarget } from "./peekstore";
import { pendingDecisionAnchorAtom } from "./petstore";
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
type DagTarget = Extract<OpenTarget, { kind: "dag" }>;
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
    // a note has no surface to land on: opening one is peeking it
    if (target.kind === "note") {
        return peekTarget(model, target, report);
    }
    const current = nextOpen();
    // the peek still loading is superseded, so its spinner goes back to whatever it replaced
    clearLoadingPeek();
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
            return select(await loadChannel(target.channelId, target.runId, current), (s) =>
                selectSheet(model, s, current)
            );
        case "run":
            return select(await loadRun(target.runId, current), (s) => selectSheet(model, s, current));
        case "dag":
            return select(await loadDag(target.dagId, current), (s) => selectDag(model, target, s, current));
        case "agent":
            return select(loadAgent(model, target.tabId), () => selectAgent(model, target.tabId));
        case "record":
            return select(await loadRecord(target, current), () => selectRecord(model, target));
        case "effort":
            return select(await loadEffort(target.effortId, current), () => selectEffort(model, target.effortId));
        case "canvas":
            return select(await loadCanvas(model, target, current, caller), (c) => selectCanvas(model, target, c));
        case "brainstorm":
            return select(await loadBrainstorm(model, target, current, caller), (b) =>
                selectBrainstorm(model, target, b)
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
    const channel = await loadChannel(target.channelId, undefined, current);
    if ("reason" in channel) {
        return channel;
    }
    const rtn = await RpcApi.GetChannelRunsCommand(TabRpcClient, { channelid: target.channelId });
    if (!current()) {
        return SUPERSEDED;
    }
    const newest = [...(rtn?.runs ?? [])].sort((a, b) => b.createdts - a.createdts)[0];
    if (newest == null) {
        return unavailable("That channel has no run to peek");
    }
    return loaded<PeekTarget>({ kind: "run", runId: newest.id });
}

// A dag has no peek of its own either: it shows its owner run.
async function dagRun(dagId: string, current: () => boolean): Promise<Loaded<PeekTarget>> {
    const group = await loadGroup(dagId, current);
    if ("reason" in group) {
        return group;
    }
    return loaded<PeekTarget>({ kind: "run", runId: group.facts.runid });
}

type Sheet = { channelId: string; runId?: string };

async function loadChannel(
    channelId: string,
    runId: string | undefined,
    current: () => boolean
): Promise<Loaded<Sheet>> {
    const channel = await WOS.loadAndPinWaveObject<Channel>(WOS.makeORef("channel", channelId));
    if (!current()) {
        return SUPERSEDED;
    }
    if (channel == null) {
        return unavailable("That channel no longer exists");
    }
    return loaded({ channelId, runId });
}

// A run is not a subject kind of its own: it resolves from its channel plus the selected run id, which is what
// stageRunAtom reads. The channel comes off the run's own object, because a run row projected from WorkState
// carries no channel.
async function loadRun(runId: string, current: () => boolean): Promise<Loaded<Sheet>> {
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
    const sheetRunId = sheetRunOf(run, dag);
    if (sheetRunId == null) {
        return unavailable("That run is part of another run and has no sheet of its own");
    }
    return loadChannel(sheetRunId === run.oid ? run.channeloid : dag.channelid, sheetRunId, current);
}

// sheetRunOf is the run whose sheet shows run, or null when there is none. An engine child the lists hide shows on
// its owner's: the channel's run list leaves brainstorm sessions out, so selecting one there fell back to another
// run's sheet. A task child keeps its own, which offers its task in the run's DAG.
function sheetRunOf(run: Run, dag: TaskGroup | undefined): string | null {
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

// The DAG modal lives on its owner run's sheet, so a dag lands there: the run and channel come off the dag,
// never off whoever asked, which is what let a worker run's sheet pose as the owner.
async function loadDag(dagId: string, current: () => boolean): Promise<Loaded<Sheet>> {
    const group = await loadGroup(dagId, current);
    if ("reason" in group) {
        return group;
    }
    return loadChannel(group.facts.channelid, group.facts.runid, current);
}

async function selectDag(
    model: AgentsViewModel,
    target: DagTarget,
    sheet: Sheet,
    current: () => boolean
): Promise<OpenResult> {
    const result = await selectSheet(model, sheet, current);
    if ("reason" in result) {
        return result;
    }
    const dagOref = WOS.makeORef("dag", target.dagId);
    if (target.taskId) {
        openDagTask(dagOref, target.taskId);
    } else {
        openDagLive(dagOref);
    }
    // the sheet was only the way in: left open, it would greet the user's next visit to Jarvis
    returnWhenClosed("dag", () => {
        globalStore.set(briefSheetOpenAtom, false);
        clearSubject();
    });
    return OK;
}

async function selectSheet(model: AgentsViewModel, sheet: Sheet, current: () => boolean): Promise<OpenResult> {
    if (!(await openChannelSheet(sheet.channelId, sheet.runId ?? null, current))) {
        return SUPERSEDED;
    }
    landOn(model.surfaceAtom, "jarvis", "sheet");
    return OK;
}

function loadAgent(model: AgentsViewModel, tabId: string): Loaded {
    // the Agent surface shows a background terminal as readily as an agent, so both count as the roster
    const roster = [...globalStore.get(model.agentsAtom), ...globalStore.get(model.terminalsAtom)];
    return roster.some((a) => a.id === tabId) ? loaded() : unavailable("That agent session has ended");
}

function selectAgent(model: AgentsViewModel, tabId: string): OpenResult {
    jumpToAgent(model, tabId);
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
    landing: BrainstormLanding
): Promise<OpenResult> {
    if ("owner" in landing) {
        showPane(model, landing.owner, "brainstorm", true, Date.now());
        jumpToAgent(model, landing.owner);
        return OK;
    }
    // the first reveal opens the pane: left on the terminal, the user watched the agent's tool echo the whole file.
    // The same one revealed again keeps it where the user left it
    const before = getBrainstorm(landing.agentId);
    const now = Date.now();
    attachBrainstorm(landing.agentId, { topic: target.topic, cwd: landing.cwd }, now);
    if (landing.show || getBrainstorm(landing.agentId) !== before) {
        showPane(model, landing.agentId, "brainstorm", true, now);
    }
    if (landing.show) {
        jumpToAgent(model, landing.agentId);
    }
    pollBrainstormNow(model, landing.agentId);
    // the attach stands without the meta: it only costs the re-attach after a restart
    try {
        await RpcApi.SetMetaCommand(TabRpcClient, {
            oref: WOS.makeORef("tab", landing.agentId),
            meta: { [SESSION_BRAINSTORM]: landing.path },
        });
    } catch (e) {
        console.warn("brainstorm reveal: writing session:brainstorm failed", landing.agentId, landing.path, e);
    }
    return OK;
}

// The peek renders nothing until the record's detail loads, so it cannot say a record is gone; the list can.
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

function selectRecord(model: AgentsViewModel, target: RecordTarget): OpenResult {
    globalStore.set(pendingDecisionAnchorAtom, target.anchor ?? null);
    openRecordPeek(target.dossierId, target.anchor != null);
    landOn(model.surfaceAtom, "jarvis", "record");
    return OK;
}

// A record's home is the Brief peek: it is the only surface that writes a record's status, so it was always
// the authoritative view. The Vault's second, read-only index is gone. Detail is loaded before the surface
// flips so the peek mounts on the record rather than on its own empty frame. An anchored open reads fresh: the
// anchor can name a decision appended since the record was cached, which the cached detail would not hold.
function openRecordPeek(dossierId: string, fresh: boolean): void {
    if (fresh) {
        fireAndForget(() => reloadRecordDetail(dossierId));
    } else {
        loadRecordDetail(dossierId);
    }
    globalStore.set(briefPeekRecordAtom, dossierId);
}

// A rejected fetch and one that leaves no entry both mean the initiative is gone: the store throws on a missing
// effort, and the cache entry is what the sheet reads.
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

function selectEffort(model: AgentsViewModel, effortId: string): OpenResult {
    openEffortSheet(effortId);
    landOn(model.surfaceAtom, "jarvis", "sheet");
    return OK;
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

// The Brief's detail sheet, opened on a channel. Selecting the channel is what LOADS it: the sheet's body
// resolves its run from the active channel's list (stageRunAtom), so a sheet opened on a channel that was never
// selected had a null run and read "Reading this channel…" forever. Exported for Jarvis's own flow (the
// investigation draft), not for cross-surface callers — those open a target. + Run is one of those: it
// sits on the app bar, so a launch started from any surface has to land through the router.
// `current` is the landing's guard: a newer open during the channel load owns the subject and the sheet, so
// this one writes neither and reports false.
export async function openChannelSheet(
    channelId: string,
    runId: string | null,
    current: () => boolean = () => true
): Promise<boolean> {
    await selectChannel(channelId);
    if (!current()) {
        return false;
    }
    selectSubject({ kind: "channel", id: channelId });
    if (runId != null) {
        setActiveRunId(channelId, runId);
    }
    globalStore.set(briefSheetOpenAtom, true);
    return true;
}

function openEffortSheet(effortId: string): void {
    selectSubject({ kind: "effort", id: effortId });
    globalStore.set(briefSheetOpenAtom, true);
}
