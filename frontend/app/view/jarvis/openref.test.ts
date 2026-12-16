// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => ({
    GetDossierCommand: vi.fn(),
    ListTaskDossiersCommand: vi.fn(),
    ListChannelRunsCommand: vi.fn(),
    GetChannelRunChangesCommand: vi.fn(),
    GetChannelMessagesCommand: vi.fn(),
    SetChannelReadCommand: vi.fn(),
    EffortGetCommand: vi.fn(),
    FileInfoCommand: vi.fn(),
    FileReadCommand: vi.fn(),
    SetMetaCommand: vi.fn(),
    ReadVaultNoteCommand: vi.fn(),
    NoteListCommand: vi.fn(),
    ListMemoryHygieneCommand: vi.fn(),
    BoardListCommand: vi.fn(),
    GetSessionsActivityCommand: vi.fn(),
}));
const loadAndPin = vi.hoisted(() => vi.fn());
const pushToast = vi.hoisted(() => vi.fn());
const openInCode = vi.hoisted(() => vi.fn());

// the Code surface's own landing is tested with it; here only that the router hands a code target to it
vi.mock("@/app/view/code/codestore", () => ({ openInCode: (...a: unknown[]) => openInCode(...a) }));

vi.mock("@/app/store/wshclientapi", () => ({ RpcApi: rpc }));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));
vi.mock("@/app/store/wos", async () => {
    const { atom } = await import("jotai");
    return {
        loadAndPinWaveObject: (...a: unknown[]) => loadAndPin(...a),
        makeORef: (otype: string, oid: string) => `${otype}:${oid}`,
        getWaveObjectAtom: () => atom(null),
    };
});
vi.mock("@/app/cockpit/notificationstore", () => ({ pushToast: (...a: unknown[]) => pushToast(...a) }));

import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom } from "jotai";
import type { AgentsViewModel, SurfaceKey } from "../agents/agents";
import type { AgentVM } from "../agents/agentsviewmodel";
import { attachBrainstorm, detachBrainstorm, getBrainstorm, setBrainstormMode } from "../agents/brainstormstore";
import { attachCanvas, detachCanvas, getCanvas, setCanvasMode, setMark } from "../agents/canvasstore";
import { activeChannelIdAtom } from "../agents/channelsstore";
import { cockpitZoomAtom } from "../agents/cockpitsessionstore";
import { memorySelectedAtom } from "../agents/memorystore";
import { viewModeAtom } from "../agents/renderedmode";
import { sessionsArchiveAtom } from "../agents/sessionsarchivestore";
import { setupTabAtom } from "../agents/setupstore";
import { EMPTY_WORKSPACE, HUB_PANE, tabKey, type WorkspaceTab } from "../agents/workspacemodel";
import { noteTabAtom } from "../agents/workspacenotestore";
import { closeWorkspaceTab, stepWorkspace, workspaceAtom } from "../agents/workspacestore";
import { boardFormAtom } from "../boards/boardformrequest";
import {
    boardsBackAtom,
    boardsChannelAtom,
    boardViewportAtom,
    openBoardByChannelAtom,
    runBoardEscape,
    setBoardsBack,
    setOpenBoard,
} from "../boards/boardstore";
import { dagModalStateAtom, dismissDagModal } from "../orchestrate/dagmodalstate";
import { selectedTaskIdAtom } from "../orchestrate/dagstore";
import type { OpenTarget } from "./address";
import { effortDetailAtom } from "./effortstore";
import { openHubTab, setHubNarrow, showHubHistory } from "./jarvisstore";
import { recordDetailAtom } from "./jarvissubjectstore";
import {
    isPeekable,
    landOnBoardsFrom,
    openAddress,
    openAfter,
    openBoardAsk,
    openNewNote,
    openOrPeek,
    openOrPeekAddress,
    openTarget,
    peekAddress,
    peekTarget,
} from "./openref";
import { peekItemAtom, type PeekItem } from "./peekstore";
import { petPeekOpenAtom } from "./petstore";
import { taskListAtom, tasksErrorAtom } from "./tasksstore";

const objects = new Map<string, unknown>();

const HISTORY: WorkspaceTab = { kind: "history" };

function hubPane() {
    return globalStore.get(workspaceAtom(HUB_PANE));
}

// Hub's tabs and the one shown; History always leads
function hubTabs() {
    const ws = hubPane();
    return { tabs: ws.tabs, active: ws.active };
}

const runTab = (runId: string): WorkspaceTab => ({ kind: "run", runId, view: "tasks" });

function makeModel(roster: string[] = [], terminals: string[] = []): AgentsViewModel {
    const vm = (id: string) => ({ id, name: id, task: "", state: "working", blockId: `block-${id}` }) as AgentVM;
    return {
        surfaceAtom: atom<SurfaceKey>("cockpit"),
        focusIdAtom: atom<string | undefined>(undefined),
        agentsAtom: atom(roster.map(vm)),
        terminalsAtom: atom<AgentVM[]>(terminals.map(vm)),
        baseRosterAtom: atom(roster.map(vm)),
        sessionsSelAtom: atom("all"),
        sessionsMemberAtom: atom("lead"),
    } as unknown as AgentsViewModel;
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

// a channel's run list as the server answers it: newest first, under the limit
function serveRuns(runs: { id: string; createdts: number }[]) {
    rpc.ListChannelRunsCommand.mockImplementation(async (_client: unknown, data: CommandListChannelRunsData) => ({
        runs: [...runs].sort((a, b) => b.createdts - a.createdts).slice(0, data.limit || undefined),
    }));
}

beforeEach(() => {
    vi.resetAllMocks();
    objects.clear();
    loadAndPin.mockImplementation((oref: string) => Promise.resolve(objects.get(oref) ?? null));
    rpc.ListChannelRunsCommand.mockResolvedValue({ runs: [] });
    rpc.GetChannelRunChangesCommand.mockResolvedValue({ runids: [], runs: [] });
    rpc.GetChannelMessagesCommand.mockResolvedValue({ messages: [] });
    rpc.SetChannelReadCommand.mockResolvedValue(undefined);
    rpc.EffortGetCommand.mockResolvedValue({ effort: null });
    rpc.NoteListCommand.mockResolvedValue([]);
    globalStore.set(taskListAtom, null);
    globalStore.set(tasksErrorAtom, null);
    stepWorkspace(HUB_PANE, () => EMPTY_WORKSPACE);
    setHubNarrow(false);
    globalStore.set(recordDetailAtom, {});
    globalStore.set(effortDetailAtom, new Map());
    globalStore.set(peekItemAtom, null);
    globalStore.set(petPeekOpenAtom, false);
    globalStore.set(setupTabAtom, "instructions");
    globalStore.set(memorySelectedAtom, null);
});

describe("run and channel landings", () => {
    it("lands a run as its tab in Hub's pane, behind History", async () => {
        const model = makeModel();
        objects.set("run:r1", { oid: "r1", channeloid: "c1" });
        objects.set("channel:c1", { oid: "c1" });
        expect(await openTarget(model, { kind: "run", runId: "r1" })).toEqual({ ok: true });
        expect(hubTabs()).toEqual({ tabs: [HISTORY, runTab("r1")], active: "run:r1" });
        expect(globalStore.get(model.surfaceAtom)).toBe("jarvis");
    });

    it("replaces the pane's item on the next open, and History shown keeps it", async () => {
        const model = makeModel();
        objects.set("run:r1", { oid: "r1", channeloid: "c1" });
        objects.set("run:r2", { oid: "r2", channeloid: "c1" });
        objects.set("channel:c1", { oid: "c1" });
        await openAddress(model, "run:r1");
        expect(await openAddress(model, "run:r2")).toEqual({ ok: true });
        expect(hubTabs()).toEqual({ tabs: [HISTORY, runTab("r2")], active: "run:r2" });
        showHubHistory();
        expect(hubTabs()).toEqual({ tabs: [HISTORY, runTab("r2")], active: "history" });
    });

    it("reopening the pane's item keeps its tab as it was", () => {
        openHubTab({ kind: "initiative", effortId: "e1", view: "plan", open: 3 });
        openHubTab({ kind: "initiative", effortId: "e1" });
        expect(hubTabs()).toEqual({
            tabs: [HISTORY, { kind: "initiative", effortId: "e1", view: "plan", open: 3 }],
            active: "initiative:e1",
        });
    });

    it.each([
        ["names", "r1", [{ id: "r2", createdts: 2 }], "run:r1"],
        [
            "has newest",
            undefined,
            [
                { id: "r-old", createdts: 1 },
                { id: "r-new", createdts: 2 },
            ],
            "run:r-new",
        ],
        ["has none: its launcher", undefined, [], "launcher:c1"],
    ])("lands a channel on the run it %s", async (_name, runId, runs, active) => {
        const model = makeModel();
        objects.set("channel:c1", { oid: "c1" });
        serveRuns(runs);
        expect(await openTarget(model, { kind: "channel", channelId: "c1", runId })).toEqual({ ok: true });
        expect(hubPane().active).toBe(active);
        expect(hubPane().tabs).toHaveLength(2);
        expect(globalStore.get(model.surfaceAtom)).toBe("jarvis");
    });

    it("reads only the channel's newest run, the engine's task runs among them", async () => {
        objects.set("channel:c1", { oid: "c1" });
        serveRuns([{ id: "r-new", createdts: 2 }]);
        await openTarget(makeModel(), { kind: "channel", channelId: "c1" });
        expect(rpc.ListChannelRunsCommand.mock.calls.map((c) => c[1])).toEqual([
            { channelid: "c1", limit: 1, tasks: true },
        ]);
    });

    it("says why when the channel's newest run cannot be read", async () => {
        const model = makeModel();
        objects.set("channel:c1", { oid: "c1" });
        rpc.ListChannelRunsCommand.mockRejectedValue(new Error("runs store unavailable"));
        expect(await openTarget(model, { kind: "channel", channelId: "c1" })).toMatchObject({ ok: false });
        expect(hubPane().tabs).toEqual([]);
        expect(pushToast).toHaveBeenCalledTimes(1);
    });

    // the pane is only its strip beside an index under its minimum, so an open shows over the index
    it("expands the pane over the index when the window holds only its strip", async () => {
        const model = makeModel();
        objects.set("run:r1", { oid: "r1", channeloid: "c1" });
        objects.set("channel:c1", { oid: "c1" });
        setHubNarrow(true);
        await openTarget(model, { kind: "run", runId: "r1" });
        expect(hubPane().expanded).toBe(true);
    });

    // off Hub the window's width is unknown (the last visit's is stale), so the reveal waits for Hub to measure it
    it.each([
        ["narrow", true, { expanded: true, collapsed: false }],
        ["wide", false, { expanded: false, collapsed: false }],
    ])("an open made off Hub reveals the pane once Hub measures it %s", async (_name, narrow, shape) => {
        const model = makeModel();
        objects.set("run:r1", { oid: "r1", channeloid: "c1" });
        objects.set("channel:c1", { oid: "c1" });
        setHubNarrow(!narrow);
        setHubNarrow(null);
        await openTarget(model, { kind: "run", runId: "r1" });
        expect(hubPane().expanded).toBe(false);
        setHubNarrow(narrow);
        expect(hubPane()).toMatchObject(shape);
    });

    // Hub's pane is apart from every agent's, both ways
    it("leaves an agent's pane alone, and an agent's open leaves Hub's alone", async () => {
        const model = makeModel();
        objects.set("run:r1", { oid: "r1", channeloid: "c1" });
        objects.set("channel:c1", { oid: "c1" });
        await openTarget(model, { kind: "run", runId: "r1" });
        expect(globalStore.get(workspaceAtom("a1")).tabs).toEqual([]);
        stepWorkspace("a1", (s) => ({ ...s, tabs: [runTab("r9")], active: "run:r9" }));
        expect(hubTabs()).toEqual({ tabs: [HISTORY, runTab("r1")], active: "run:r1" });
    });

    it("reports a missing run and leaves the user where they were", async () => {
        const model = makeModel();
        const result = await openTarget(model, { kind: "run", runId: "r-gone" });
        expect(result).toEqual({ ok: false, reason: "unavailable", message: "That run no longer exists" });
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
        expect(pushToast).toHaveBeenCalledWith({ title: "That run no longer exists", message: "", level: "warn" });
    });

    it("reports a run that has no channel to open it in", async () => {
        const model = makeModel();
        objects.set("run:r1", { oid: "r1", channeloid: "" });
        expect(await openTarget(model, { kind: "run", runId: "r1" })).toEqual({
            ok: false,
            reason: "unavailable",
            message: "That run has no channel to open it in",
        });
        expect(hubPane().tabs).toEqual([]);
    });

    it("reports a channel that no longer exists", async () => {
        const model = makeModel();
        expect(await openTarget(model, { kind: "channel", channelId: "c-gone" })).toEqual({
            ok: false,
            reason: "unavailable",
            message: "That channel no longer exists",
        });
        expect(rpc.ListChannelRunsCommand).not.toHaveBeenCalled();
    });

    it("names the target when a load throws", async () => {
        const model = makeModel();
        loadAndPin.mockRejectedValue(new Error("db closed"));
        expect(await openTarget(model, { kind: "run", runId: "r1" })).toEqual({
            ok: false,
            reason: "failed",
            message: "Couldn't open run r1: db closed",
        });
        expect(pushToast).toHaveBeenCalledWith({
            title: "Couldn't open run r1: db closed",
            message: "",
            level: "error",
        });
    });
});

// a run hidden from the lists (isEngineChild) opens as its owner's tab, never as whatever run the channel falls back to
describe("hidden run landings", () => {
    beforeEach(() => {
        objects.set("channel:c1", { oid: "c1" });
        objects.set("run:lead", { oid: "lead", channeloid: "c1", mode: "orchestrator", dagoref: "d1" });
        objects.set("dag:d1", { oid: "d1", runid: "lead", channelid: "c1", tasks: [{ id: "t-1", runid: "w1" }] });
    });

    it("opens a stage session's run as its dag owner's tab", async () => {
        const model = makeModel();
        objects.set("run:v1", { oid: "v1", channeloid: "c1", mode: "quick", dagoref: "d1", stagerole: "verifier" });
        expect(await openTarget(model, { kind: "run", runId: "v1" })).toEqual({ ok: true });
        expect(hubPane().active).toBe("run:lead");
    });

    it("opens a run that is not an engine child as its own tab, a dag's lead included", async () => {
        const model = makeModel();
        expect(await openTarget(model, { kind: "run", runId: "lead" })).toEqual({ ok: true });
        expect(hubPane().active).toBe("run:lead");
    });

    it("keeps a task child, worker or reviewer, on its own tab", async () => {
        const model = makeModel();
        objects.set("run:w1", { oid: "w1", channeloid: "c1", mode: "quick", dagoref: "d1", taskid: "t-1" });
        objects.set("run:rv1", {
            oid: "rv1",
            channeloid: "c1",
            mode: "quick",
            dagoref: "d1",
            taskid: "t-1",
            review: true,
        });
        expect(await openTarget(model, { kind: "run", runId: "w1" })).toEqual({ ok: true });
        expect(hubPane().active).toBe("run:w1");
        expect(await openTarget(model, { kind: "run", runId: "rv1" })).toEqual({ ok: true });
        expect(hubPane().active).toBe("run:rv1");
    });

    // the channel's run list leaves brainstorm sessions out, so selecting one landed on another run
    it.each([
        ["a brainstorm judge", { stagerole: "brainstorm-judge" }],
        ["a stage session whose dag is gone", { stagerole: "verifier", dagoref: "d-gone" }],
    ])("refuses %s, which has no owner tab, and opens nothing", async (_name, fields) => {
        const model = makeModel();
        objects.set("run:j1", { oid: "j1", channeloid: "c1", mode: "quick", ...fields });
        expect(await openTarget(model, { kind: "run", runId: "j1" })).toEqual({
            ok: false,
            reason: "unavailable",
            message: "That run is part of another run and has no tab of its own",
        });
        expect(hubPane().tabs).toEqual([]);
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });
});

describe("dag landing", () => {
    afterEach(() => dismissDagModal());

    // the dag names its owner, so the tab underneath is the owner's whichever run asked
    it("opens the owner run's tab and the modal on the dag, with the task selected", async () => {
        const model = makeModel();
        objects.set("dag:d1", { oid: "d1", runid: "r1", channelid: "c1" });
        objects.set("channel:c1", { oid: "c1" });
        expect(await openTarget(model, { kind: "dag", dagId: "d1", taskId: "t-2" })).toEqual({ ok: true });
        expect(hubTabs()).toEqual({ tabs: [HISTORY, runTab("r1")], active: "run:r1" });
        expect(globalStore.get(model.surfaceAtom)).toBe("jarvis");
        expect(globalStore.get(dagModalStateAtom)).toEqual({ kind: "live", dagOref: "dag:d1", error: "" });
        expect(globalStore.get(selectedTaskIdAtom)).toBe("t-2");
    });

    it("opens the modal with nothing selected when no task is named", async () => {
        const model = makeModel();
        objects.set("dag:d1", { oid: "d1", runid: "r1", channelid: "c1" });
        objects.set("channel:c1", { oid: "c1" });
        expect(await openAddress(model, "dag:d1")).toEqual({ ok: true });
        expect(globalStore.get(dagModalStateAtom)).toMatchObject({ dagOref: "dag:d1" });
        expect(globalStore.get(selectedTaskIdAtom)).toBeNull();
    });

    it("reports a dag that no longer exists, and opens nothing", async () => {
        const model = makeModel();
        expect(await openTarget(model, { kind: "dag", dagId: "gone" })).toEqual({
            ok: false,
            reason: "unavailable",
            message: "That DAG no longer exists",
        });
        expect(hubPane().tabs).toEqual([]);
        expect(globalStore.get(dagModalStateAtom)).toBeNull();
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    it("peeks the owner run on Ctrl, and leaves the modal shut", async () => {
        const model = makeModel();
        objects.set("dag:d1", { oid: "d1", runid: "r1", channelid: "c1" });
        objects.set("run:r1", { oid: "r1", channeloid: "c1" });
        objects.set("channel:c1", { oid: "c1" });
        const event = { ctrlKey: true, preventDefault: vi.fn(), stopPropagation: vi.fn() };
        expect(await openOrPeek(model, { kind: "dag", dagId: "d1", taskId: "t-2" }, event)).toEqual({ ok: true });
        expect(globalStore.get(peekItemAtom)?.target).toEqual({ kind: "run", runId: "r1" });
        expect(globalStore.get(dagModalStateAtom)).toBeNull();
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });
});

describe("agent landing", () => {
    it("focuses an agent still in the roster", async () => {
        const model = makeModel(["t1"]);
        expect(await openAddress(model, "tab:t1")).toEqual({ ok: true });
        expect(globalStore.get(model.focusIdAtom)).toBe("t1");
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
    });

    it("reports an agent that has left the roster", async () => {
        const model = makeModel(["t1"]);
        expect(await openAddress(model, "agent:t2")).toEqual({
            ok: false,
            reason: "unavailable",
            message: "That agent session has ended",
        });
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    // an ended worker's tab is gone, but its initiative's worker-started event recorded its session
    const started = (tabId: string, session?: string) => ({
        kind: "worker-started",
        ts: 1,
        text: `${tabId} Measure the gate`,
        ...(session != null ? { session } : {}),
    });
    const solo = { id: "s-1", runtime: "claude" } as SessionActivity;
    const member = { id: "s-1", runtime: "claude", runid: "r-1", role: "worker", taskid: "t-3" } as SessionActivity;
    const ENDED = { ok: false, reason: "unavailable", message: "That agent session has ended" };

    it.each([
        {
            name: "a tab in the roster opens on Agent",
            roster: ["t1"],
            events: [started("t1", "s-1")],
            loadedArchive: null as SessionActivity[] | null,
            served: [] as SessionActivity[],
            result: { ok: true },
            surface: "agent",
            sel: "all",
            member: "lead",
            loads: 0,
        },
        {
            name: "a gone tab lands on Sessions at its session, loading the archive first",
            roster: [],
            events: [started("t0", "s-0"), started("t1", "s-1")],
            loadedArchive: null,
            served: [solo],
            result: { ok: true },
            surface: "sessions",
            sel: "claude:s-1",
            member: "lead",
            loads: 1,
        },
        {
            name: "a gone run member's session is put in view in its run, from the archive already loaded",
            roster: [],
            events: [started("t1", "s-1")],
            loadedArchive: [member],
            served: [],
            result: { ok: true },
            surface: "sessions",
            sel: "run:r-1",
            member: "t-3",
            loads: 0,
        },
        {
            name: "a gone tab whose session the loaded archive misses reloads it once",
            roster: [],
            events: [started("t1", "s-1")],
            loadedArchive: [],
            served: [solo],
            result: { ok: true },
            surface: "sessions",
            sel: "claude:s-1",
            member: "lead",
            loads: 1,
        },
        {
            name: "a gone tab with no worker-started event keeps the toast",
            roster: [],
            events: [started("t0", "s-1")],
            loadedArchive: [solo],
            served: [],
            result: ENDED,
            surface: "cockpit",
            sel: "all",
            member: "lead",
            loads: 0,
        },
        {
            name: "a worker-started event with an empty session keeps the toast",
            roster: [],
            events: [started("t1", "")],
            loadedArchive: [solo],
            served: [],
            result: ENDED,
            surface: "cockpit",
            sel: "all",
            member: "lead",
            loads: 0,
        },
        {
            name: "a session not in the archive keeps the toast",
            roster: [],
            events: [started("t1", "s-old")],
            loadedArchive: [solo],
            served: [solo],
            result: ENDED,
            surface: "cockpit",
            sel: "all",
            member: "lead",
            loads: 1,
        },
    ])("$name", async ({ roster, events, loadedArchive, served, result, surface, sel, member, loads }) => {
        const model = makeModel(roster);
        globalStore.set(sessionsArchiveAtom, loadedArchive);
        rpc.EffortGetCommand.mockResolvedValue({ effort: { oid: "e-1", events } });
        rpc.GetSessionsActivityCommand.mockResolvedValue({ sessions: served });
        expect(await openTarget(model, { kind: "agent", tabId: "t1", effortId: "e-1" })).toEqual(result);
        expect(globalStore.get(model.surfaceAtom)).toBe(surface);
        expect(globalStore.get(model.sessionsSelAtom)).toBe(sel);
        expect(globalStore.get(model.sessionsMemberAtom)).toBe(member);
        expect(rpc.GetSessionsActivityCommand).toHaveBeenCalledTimes(loads);
    });

    it("keeps the toast for a gone tab whose initiative is gone", async () => {
        const model = makeModel();
        rpc.EffortGetCommand.mockRejectedValue(new Error("effort e-gone: not found"));
        expect(await openTarget(model, { kind: "agent", tabId: "t1", effortId: "e-gone" })).toEqual(ENDED);
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });
});

describe("record landing", () => {
    it("opens a decision's record as its tab", async () => {
        const model = makeModel();
        globalStore.set(taskListAtom, [{ id: "task-a" } as SpaceSummary]);
        expect(await openAddress(model, "task:task-a", { sourceType: "decision" })).toEqual({
            ok: true,
        });
        expect(hubTabs()).toEqual({
            tabs: [HISTORY, { kind: "record", dossierId: "task-a" }],
            active: "record:task-a",
        });
        expect(globalStore.get(model.surfaceAtom)).toBe("jarvis");
        expect(rpc.ListTaskDossiersCommand).not.toHaveBeenCalled();
    });

    it("keeps the cached record", async () => {
        const model = makeModel();
        globalStore.set(taskListAtom, [{ id: "task-a" } as SpaceSummary]);
        globalStore.set(recordDetailAtom, { "task-a": { id: "task-a" } as unknown as DossierDetail });
        await openAddress(model, "task:task-a");
        expect(rpc.GetDossierCommand).not.toHaveBeenCalled();
    });

    it("loads the record list before calling a record gone, and says so", async () => {
        const model = makeModel();
        rpc.ListTaskDossiersCommand.mockResolvedValue({ dossiers: [{ id: "other" }] });
        expect(await openAddress(model, "task:task-a")).toEqual({
            ok: false,
            reason: "unavailable",
            message: "That record no longer exists",
        });
        expect(rpc.ListTaskDossiersCommand).toHaveBeenCalled();
        expect(hubPane().tabs).toEqual([]);
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    // the list loads once per Brief mount, so a record created since is not in it yet
    it("refreshes a loaded list once before calling a record gone", async () => {
        const model = makeModel();
        globalStore.set(taskListAtom, [{ id: "old" } as SpaceSummary]);
        rpc.ListTaskDossiersCommand.mockResolvedValue({ dossiers: [{ id: "old" }, { id: "task-new" }] });
        expect(await openAddress(model, "task:task-new")).toEqual({ ok: true });
        expect(hubPane().active).toBe("record:task-new");
    });

    it("reports a list that failed to load as a failure, not as a missing record", async () => {
        const model = makeModel();
        rpc.ListTaskDossiersCommand.mockRejectedValue(new Error("vault locked"));
        const result = await openAddress(model, "task:task-a");
        expect(result.ok).toBe(false);
        expect("reason" in result ? result.reason : null).toBe("failed");
        expect("reason" in result ? result.message : "").toContain("record task-a");
    });

    it("a record target loads the record and opens its tab", async () => {
        const model = makeModel();
        globalStore.set(taskListAtom, [{ id: "task-a" } as SpaceSummary]);
        rpc.GetDossierCommand.mockResolvedValue({ id: "task-a", status: "active", decisions: [] });
        expect(await openTarget(model, { kind: "record", dossierId: "task-a" })).toEqual({ ok: true });
        expect(hubPane().active).toBe("record:task-a");
        expect(globalStore.get(model.surfaceAtom)).toBe("jarvis");
        await vi.waitFor(() => expect(globalStore.get(recordDetailAtom)["task-a"]).toBeDefined());
    });
});

// a vault memory note has no surface, so opening one peeks it: a plain click and wsh ui reveal both show the popup
describe("memory note landing", () => {
    it("opens a note as a ready peek, writing no selection", async () => {
        for (const open of [
            (model: AgentsViewModel) => openTarget(model, { kind: "note", noteId: "n1" }),
            (model: AgentsViewModel) => openAddress(model, "memnote:n1"),
        ]) {
            const model = makeModel();
            rpc.ReadVaultNoteCommand.mockResolvedValue({ id: "n1", title: "n1", body: "", updated: 1 });
            seedSelections(model);
            globalStore.set(peekItemAtom, null);
            globalStore.set(petPeekOpenAtom, false);
            const before = selections(model);

            expect(await open(model)).toEqual({ ok: true });

            expect(selections(model)).toEqual(before);
            expect(globalStore.get(peekItemAtom)).toEqual({
                target: { kind: "note", noteId: "n1" },
                status: "ready",
            });
            expect(globalStore.get(petPeekOpenAtom)).toBe(true);
            expect(rpc.ReadVaultNoteCommand).toHaveBeenLastCalledWith({}, { id: "n1" });
        }
    });

    it("says a missing note no longer exists and opens nothing", async () => {
        const model = makeModel();
        rpc.ReadVaultNoteCommand.mockRejectedValue(new Error('wavevault: node "n-gone" not in scope'));
        expect(await openTarget(model, { kind: "note", noteId: "n-gone" })).toEqual({
            ok: false,
            reason: "unavailable",
            message: "That note no longer exists",
        });
        expect(pushToast).toHaveBeenCalledWith({ title: "That note no longer exists", message: "", level: "warn" });
        expect(globalStore.get(peekItemAtom)).toBeNull();
        expect(globalStore.get(petPeekOpenAtom)).toBe(false);
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });
});

// a user note lands as a tab in its agent's pane where that pane can show; everywhere else it peeks as before
describe("user note landing", () => {
    const NOTE: UserNote = { id: "n1", title: "Restart checklist", body: "1. Close Arc", day: "2026-10-08", rev: "r1" };
    const AGENTS = ["na1", "na2"];
    const PEEK_NOTE = { target: { kind: "note", noteId: "n1" }, status: "ready" };

    // claude agents, which render; view: each one's view mode
    function noteModel(view: Record<string, "rendered" | "terminal">, surface: SurfaceKey, focus?: string) {
        const vm = (id: string) => ({ id, name: id, task: "", state: "idle", agent: "claude", blockId: `block-${id}` });
        const model = {
            ...makeModel(AGENTS),
            agentsAtom: atom(AGENTS.map(vm) as AgentVM[]),
        } as unknown as AgentsViewModel;
        for (const id of AGENTS) {
            globalStore.set(viewModeAtom(id), view[id] ?? "terminal");
        }
        globalStore.set(model.surfaceAtom, surface);
        globalStore.set(model.focusIdAtom, focus);
        return model;
    }
    const tabsOf = (paneKey: string) => globalStore.get(workspaceAtom(paneKey)).tabs.map(tabKey);
    const activeOf = (paneKey: string) => globalStore.get(workspaceAtom(paneKey)).active;
    const noTabs = () => [HUB_PANE, ...AGENTS].every((p) => tabsOf(p).length === 0);

    beforeEach(() => {
        for (const id of AGENTS) {
            stepWorkspace(id, () => EMPTY_WORKSPACE);
        }
        globalStore.set(cockpitZoomAtom, null);
        rpc.NoteListCommand.mockResolvedValue([NOTE]);
        rpc.ReadVaultNoteCommand.mockResolvedValue({ id: "n1", title: NOTE.title, body: NOTE.body, updated: 1 });
    });

    afterEach(() => {
        for (const id of AGENTS) {
            globalStore.set(viewModeAtom(id), "terminal");
        }
        globalStore.set(cockpitZoomAtom, null);
    });

    it.each([
        { name: "from Hub, the selected agent's", surface: "jarvis" as SurfaceKey, focus: "na1", from: undefined },
        { name: "from Code, the agent it came from", surface: "code" as SurfaceKey, focus: "na2", from: "na1" },
        {
            name: "on the Agent surface, the agent shown",
            surface: "agent" as SurfaceKey,
            focus: "na1",
            from: undefined,
        },
    ])("opens a user note as a reading tab in $name pane and lands on the Agent surface there", async (c) => {
        const model = noteModel({ na1: "rendered", na2: "rendered" }, c.surface, c.focus);
        expect(await openTarget(model, { kind: "note", noteId: "n1", from: c.from })).toEqual({ ok: true });
        expect(tabsOf("na1")).toEqual(["note:n1"]);
        expect(activeOf("na1")).toBe("note:n1");
        expect(globalStore.get(noteTabAtom("na1", "n1")).mode).toBe("read");
        expect(tabsOf("na2")).toEqual([]);
        expect(tabsOf(HUB_PANE)).toEqual([]);
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
        expect(globalStore.get(model.focusIdAtom)).toBe("na1");
        expect(globalStore.get(peekItemAtom)).toBeNull();
    });

    it("shows the note's open tab on a second open rather than adding one", async () => {
        const model = noteModel({ na1: "rendered" }, "agent", "na1");
        await openTarget(model, { kind: "note", noteId: "n1" });
        stepWorkspace("na1", (s) => ({
            ...s,
            tabs: [...s.tabs, { kind: "changes", selected: null }],
            active: "changes",
        }));
        await openTarget(model, { kind: "note", noteId: "n1" });
        expect(tabsOf("na1")).toEqual(["note:n1", "changes"]);
        expect(activeOf("na1")).toBe("note:n1");
    });

    it("opens it in the editor when the open asks to edit", async () => {
        const model = noteModel({ na1: "rendered" }, "agent", "na1");
        await openTarget(model, { kind: "note", noteId: "n1", edit: true });
        expect(globalStore.get(noteTabAtom("na1", "n1"))).toMatchObject({ mode: "edit", draft: { id: "n1" } });
    });

    it("opens it in the Cockpit zoom's pane on that agent, whatever its view, and keeps the user on Cockpit", async () => {
        const model = noteModel({}, "cockpit", "na1");
        globalStore.set(cockpitZoomAtom, "na1");
        expect(await openTarget(model, { kind: "note", noteId: "n1" })).toEqual({ ok: true });
        expect(tabsOf("na1")).toEqual(["note:n1"]);
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    it.each([
        {
            name: "a vault memory note",
            arrange: () => rpc.NoteListCommand.mockResolvedValue([]),
            open: (m: AgentsViewModel) => openTarget(m, { kind: "note", noteId: "n1" }),
        },
        {
            name: "an agent's reveal",
            arrange: () => {},
            open: (m: AgentsViewModel) =>
                openAddress(m, "memnote:n1", { caller: { blockId: "block-na1", cwd: "C:\\p" } }),
        },
        {
            name: "a Ctrl+click",
            arrange: () => {},
            open: (m: AgentsViewModel) =>
                openOrPeek(
                    m,
                    { kind: "note", noteId: "n1" },
                    { ctrlKey: true, preventDefault: () => {}, stopPropagation: () => {} }
                ),
        },
        {
            name: "an agent in its Terminal view",
            arrange: () => globalStore.set(viewModeAtom("na1"), "terminal"),
            open: (m: AgentsViewModel) => openTarget(m, { kind: "note", noteId: "n1" }),
        },
        {
            name: "no selected agent",
            arrange: (m: AgentsViewModel) => globalStore.set(m.focusIdAtom, undefined),
            open: (m: AgentsViewModel) => openTarget(m, { kind: "note", noteId: "n1" }),
        },
        {
            name: "a Cockpit zoom on another agent",
            arrange: (m: AgentsViewModel) => {
                globalStore.set(viewModeAtom("na1"), "terminal");
                globalStore.set(m.surfaceAtom, "cockpit");
                globalStore.set(cockpitZoomAtom, "na2");
            },
            open: (m: AgentsViewModel) => openTarget(m, { kind: "note", noteId: "n1" }),
        },
    ])("peeks the note for $name, opening no tab and moving nothing", async (c) => {
        const model = noteModel({ na1: "rendered" }, "code", "na1");
        c.arrange(model);
        const surface = globalStore.get(model.surfaceAtom);
        expect(await c.open(model)).toEqual({ ok: true });
        expect(globalStore.get(peekItemAtom)).toEqual(PEEK_NOTE);
        expect(noTabs()).toBe(true);
        expect(globalStore.get(model.surfaceAtom)).toBe(surface);
    });

    it("says a note gone from both the list and the vault no longer exists", async () => {
        const model = noteModel({ na1: "rendered" }, "agent", "na1");
        rpc.NoteListCommand.mockResolvedValue([]);
        rpc.ReadVaultNoteCommand.mockRejectedValue(new Error("not in scope"));
        expect(await openTarget(model, { kind: "note", noteId: "n1" }, () => {})).toEqual({
            ok: false,
            reason: "unavailable",
            message: "That note no longer exists",
        });
        expect(noTabs()).toBe(true);
    });

    it("opens a new note in the selected agent's pane, in the editor, titled with the trimmed query", () => {
        const model = noteModel({ na1: "rendered" }, "jarvis", "na1");
        expect(openNewNote(model, "  shelf tags ")).toEqual({ ok: true });
        const [ref] = tabsOf("na1");
        expect(ref).toMatch(/^note:new:/);
        expect(activeOf("na1")).toBe(ref);
        expect(globalStore.get(noteTabAtom("na1", ref.slice("note:".length)))).toMatchObject({
            mode: "edit",
            draft: { id: null, title: "shelf tags" },
        });
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
        expect(tabsOf(HUB_PANE)).toEqual([]);
    });

    it.each([
        { name: "no agent is selected", view: "rendered" as const, focus: undefined },
        { name: "the agent shows its terminal", view: "terminal" as const, focus: "na1" },
    ])("refuses a new note when $name, naming why and opening nothing", (c) => {
        const model = noteModel({ na1: c.view }, "jarvis", c.focus);
        const result = openNewNote(model, "shelf tags");
        expect(result).toMatchObject({ ok: false, reason: "unavailable" });
        expect("reason" in result ? result.message : "").not.toBe("");
        expect(noTabs()).toBe(true);
        expect(globalStore.get(model.surfaceAtom)).toBe("jarvis");
    });
});

describe("effort landing", () => {
    it("opens the initiative's tab in Hub's pane", async () => {
        const model = makeModel();
        rpc.EffortGetCommand.mockResolvedValue({ effort: { oid: "e-1" } });
        expect(await openAddress(model, "effort:e-1")).toEqual({ ok: true });
        expect(hubTabs()).toEqual({
            tabs: [HISTORY, { kind: "initiative", effortId: "e-1" }],
            active: "initiative:e-1",
        });
        expect(globalStore.get(model.surfaceAtom)).toBe("jarvis");
    });

    // the router opens at most one Initiative tab per initiative, so a chunk landing re-aims the one already open
    it.each([
        { name: "a new tab", open: [] as WorkspaceTab[] },
        {
            name: "the tab already open on Timeline",
            open: [{ kind: "initiative", effortId: "e-1", view: "timeline", open: 1 }] as WorkspaceTab[],
        },
    ])("lands a chunk target on Plan with that chunk open: $name", async ({ open }) => {
        const model = makeModel();
        for (const tab of open) {
            openHubTab(tab);
        }
        rpc.EffortGetCommand.mockResolvedValue({
            effort: { oid: "e-1", chunks: [{ label: "first" }, { label: "second" }, { label: "third" }] },
        });
        expect(await openTarget(model, { kind: "effort", effortId: "e-1", chunk: "third" })).toEqual({ ok: true });
        expect(hubTabs()).toEqual({
            tabs: [HISTORY, { kind: "initiative", effortId: "e-1", view: "plan", open: 3 }],
            active: "initiative:e-1",
        });
    });

    it("opens the initiative as it is when the chunk is gone from its plan", async () => {
        const model = makeModel();
        rpc.EffortGetCommand.mockResolvedValue({ effort: { oid: "e-1", chunks: [{ label: "first" }] } });
        expect(await openTarget(model, { kind: "effort", effortId: "e-1", chunk: "renamed" })).toEqual({ ok: true });
        expect(hubTabs()).toEqual({
            tabs: [HISTORY, { kind: "initiative", effortId: "e-1" }],
            active: "initiative:e-1",
        });
    });

    it("reports an initiative the store cannot find, instead of opening an empty tab", async () => {
        const model = makeModel();
        rpc.EffortGetCommand.mockRejectedValue(new Error("effort e-gone: not found"));
        expect(await openAddress(model, "effort:e-gone")).toEqual({
            ok: false,
            reason: "unavailable",
            message: "That initiative no longer exists",
        });
        expect(hubPane().tabs).toEqual([]);
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    it("reports an initiative whose fetch returns nothing", async () => {
        const model = makeModel();
        expect(await openAddress(model, "effort:e-none")).toEqual({
            ok: false,
            reason: "unavailable",
            message: "That initiative no longer exists",
        });
        expect(hubPane().tabs).toEqual([]);
    });
});

describe("memory hygiene landing", () => {
    // a failed check is a project's one waiting row
    const projects = (...names: string[]) => ({
        projects: names.map((project) => ({ project, changes: [], lasterror: project === "quiet" ? "" : "boom" })),
    });

    it("writes the Memory tab and selects the project's first waiting row before it switches to Setup", async () => {
        const model = makeModel();
        rpc.ListMemoryHygieneCommand.mockResolvedValue(projects("other", "a:b"));
        globalStore.set(memorySelectedAtom, "failed/other");
        let atSwitch: unknown = null;
        const unsub = globalStore.sub(model.surfaceAtom, () => {
            atSwitch = { tab: globalStore.get(setupTabAtom), selected: globalStore.get(memorySelectedAtom) };
        });
        expect(await openAddress(model, "memhygiene:a:b")).toEqual({ ok: true });
        unsub();
        expect(atSwitch).toEqual({ tab: "memory", selected: "failed/a:b" });
        expect(globalStore.get(model.surfaceAtom)).toBe("setup");
    });

    it("lands on the tab with nothing selected for a project with nothing waiting", async () => {
        const model = makeModel();
        rpc.ListMemoryHygieneCommand.mockResolvedValue(projects("other", "quiet"));
        globalStore.set(memorySelectedAtom, "failed/other");
        expect(await openAddress(model, "memhygiene:quiet")).toEqual({ ok: true });
        expect(globalStore.get(memorySelectedAtom)).toBeNull();
        expect(globalStore.get(model.surfaceAtom)).toBe("setup");
    });

    it("refuses a project that is not registered, and switches nothing", async () => {
        const model = makeModel();
        rpc.ListMemoryHygieneCommand.mockResolvedValue(projects("other"));
        expect(await openAddress(model, "memhygiene:gone")).toEqual({
            ok: false,
            reason: "unavailable",
            message: "gone is not a registered project",
        });
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
        expect(globalStore.get(setupTabAtom)).toBe("instructions");
        expect(globalStore.get(memorySelectedAtom)).toBeNull();
    });

    it("says the list failed rather than that the project is missing", async () => {
        const model = makeModel();
        rpc.ListMemoryHygieneCommand.mockRejectedValue(new Error("EC-TIME"));
        expect(await openAddress(model, "memhygiene:waveterm")).toEqual({
            ok: false,
            reason: "failed",
            message: "Couldn't open memory of waveterm: EC-TIME",
        });
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    it("is not peekable: a peek lands", async () => {
        const model = makeModel();
        rpc.ListMemoryHygieneCommand.mockResolvedValue(projects("waveterm"));
        const target: OpenTarget = { kind: "memhygiene", project: "waveterm" };
        expect(isPeekable(target)).toBe(false);
        expect(await peekTarget(model, target)).toEqual({ ok: true });
        expect(globalStore.get(model.surfaceAtom)).toBe("setup");
        expect(globalStore.get(peekItemAtom)).toBeNull();
    });
});

describe("a newer open", () => {
    it("supersedes a landing still loading, which then writes and reports nothing", async () => {
        const model = makeModel(["t1"]);
        const slow = deferred<unknown>();
        objects.set("channel:c1", { oid: "c1" });
        loadAndPin.mockImplementation((oref: string) =>
            oref === "run:r-slow" ? slow.promise : Promise.resolve(objects.get(oref) ?? null)
        );
        const first = openTarget(model, { kind: "run", runId: "r-slow" });
        expect(await openTarget(model, { kind: "agent", tabId: "t1" })).toEqual({ ok: true });

        slow.resolve({ oid: "r-slow", channeloid: "c1" });
        expect(await first).toEqual({ ok: false, reason: "superseded", message: "" });
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
        expect(hubPane().tabs).toEqual([]);
        expect(rpc.ListChannelRunsCommand).not.toHaveBeenCalled();
        expect(pushToast).not.toHaveBeenCalled();
    });

    it("supersedes a launcher landing while it selects its channel, leaving the newer tab alone", async () => {
        const model = makeModel();
        // the first channel load is the lookup, the second is selectChannel's: hold only the select
        const channel = deferred<unknown>();
        let channelLoads = 0;
        loadAndPin.mockImplementation((oref: string) =>
            oref === "channel:c1" && ++channelLoads === 2
                ? channel.promise
                : Promise.resolve(oref === "channel:c1" ? { oid: "c1" } : (objects.get(oref) ?? null))
        );
        rpc.EffortGetCommand.mockResolvedValue({ effort: { oid: "e-1" } });
        const first = openTarget(model, { kind: "channel", channelId: "c1" });
        await vi.waitFor(() => expect(channelLoads).toBe(2));
        expect(await openAddress(model, "effort:e-1")).toEqual({ ok: true });

        channel.resolve({ oid: "c1" });
        expect(await first).toEqual({ ok: false, reason: "superseded", message: "" });
        expect(hubTabs()).toEqual({
            tabs: [HISTORY, { kind: "initiative", effortId: "e-1" }],
            active: "initiative:e-1",
        });
    });

    // Go to it on a closed conductor waits for the reopened tab to reach the roster
    describe("an open waiting for its target", () => {
        const agentListed = (model: AgentsViewModel, id: string) =>
            globalStore.set(model.agentsAtom as PrimitiveAtom<AgentVM[]>, [
                { id, name: id, task: "", state: "working", blockId: `block-${id}` } as AgentVM,
            ]);

        it("lands once the wait ends with nothing done meanwhile", async () => {
            const model = makeModel();
            const wait = deferred<OpenTarget & { kind: "agent" }>();
            const opening = openAfter(model, () => wait.promise);
            agentListed(model, "t1");
            wait.resolve({ kind: "agent", tabId: "t1" });
            expect(await opening).toEqual({ ok: true });
            expect(globalStore.get(model.surfaceAtom)).toBe("agent");
            expect(globalStore.get(model.focusIdAtom)).toBe("t1");
        });

        const meanwhiles = [
            {
                name: "an open made during the wait",
                meanwhile: async (model: AgentsViewModel) => {
                    rpc.EffortGetCommand.mockResolvedValue({ effort: { oid: "e-1" } });
                    expect(await openAddress(model, "effort:e-1")).toEqual({ ok: true });
                },
            },
            {
                name: "a surface switched to during the wait",
                meanwhile: async (model: AgentsViewModel) => globalStore.set(model.surfaceAtom, "files"),
            },
        ];
        const settles = [
            {
                ending: "ends",
                settle: (wait: ReturnType<typeof deferred<OpenTarget & { kind: "agent" }>>) =>
                    wait.resolve({ kind: "agent", tabId: "t1" }),
            },
            {
                ending: "fails",
                settle: (wait: ReturnType<typeof deferred<OpenTarget & { kind: "agent" }>>) =>
                    wait.reject(new Error("not listed")),
            },
        ];
        it.each(meanwhiles.flatMap((m) => settles.map((s) => ({ ...m, ...s }))))(
            "is superseded by $name, and jumps nowhere when the wait $ending",
            async ({ meanwhile, settle }) => {
                const model = makeModel();
                const wait = deferred<OpenTarget & { kind: "agent" }>();
                const opening = openAfter(model, () => wait.promise);
                await meanwhile(model);
                const surface = globalStore.get(model.surfaceAtom);
                agentListed(model, "t1");
                settle(wait);
                expect(await opening).toEqual({ ok: false, reason: "superseded", message: "" });
                expect(globalStore.get(model.surfaceAtom)).toBe(surface);
                expect(globalStore.get(model.focusIdAtom)).toBeUndefined();
                expect(pushToast).not.toHaveBeenCalled();
            }
        );

        it("throws on a failed wait nothing superseded", async () => {
            const model = makeModel();
            const wait = deferred<OpenTarget & { kind: "agent" }>();
            const opening = openAfter(model, () => wait.promise);
            wait.reject(new Error("not listed"));
            await expect(opening).rejects.toThrow("not listed");
        });
    });

    it("includes a click on an address nothing can open", async () => {
        const model = makeModel();
        const slow = deferred<unknown>();
        loadAndPin.mockImplementation(() => slow.promise);
        const first = openTarget(model, { kind: "run", runId: "r-slow" });
        await openAddress(model, "bogus:x");
        slow.resolve({ oid: "r-slow", channeloid: "c1" });
        expect(await first).toEqual({ ok: false, reason: "superseded", message: "" });
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });
});

describe("unsupported addresses", () => {
    it("reports an address nothing can open, and stays put", async () => {
        const model = makeModel();
        expect(await openAddress(model, "bogus:x")).toEqual({
            ok: false,
            reason: "unsupported",
            message: "This item can't be opened",
        });
        expect(pushToast).toHaveBeenCalledWith({ title: "This item can't be opened", message: "", level: "warn" });
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    it("hands the result to a caller that renders failure itself, instead of toasting", async () => {
        const model = makeModel();
        const report = vi.fn();
        await openAddress(model, "vault:dec-1", { sourceType: "decision" }, report);
        expect(report).toHaveBeenCalledWith({
            ok: false,
            reason: "unsupported",
            message: "This citation can't locate its record",
        });
        expect(pushToast).not.toHaveBeenCalled();
    });
});

describe("canvas landing", () => {
    const CWD = "C:\\p";
    const DIR = "C:\\p\\.superpowers\\design\\t";
    const caller = { blockId: "block-a1", cwd: CWD };
    const noReport = () => {};

    afterEach(() => {
        for (const id of ["a1", "a2", "t9"]) {
            detachCanvas(id);
        }
    });

    it("refuses a caller that is no roster agent, and changes nothing", async () => {
        const model = makeModel(["a1"]);
        const result = await openAddress(model, "canvas:t", { caller: { ...caller, blockId: "block-x" } }, noReport);
        expect("reason" in result ? result.reason : null).toBe("unavailable");
        expect("reason" in result ? result.message : "").toContain("wsh ui reveal canvas:t");
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
        expect(getCanvas("a1")).toBeNull();
        expect(rpc.FileInfoCommand).not.toHaveBeenCalled();
    });

    it("refuses a caller whose working directory is unknown", async () => {
        const model = makeModel(["a1"]);
        const result = await openAddress(model, "canvas:t", { caller: { ...caller, cwd: "" } }, noReport);
        expect("reason" in result ? result.message : "").toContain("wsh ui reveal canvas:t");
        expect(getCanvas("a1")).toBeNull();
    });

    it("refuses a canvas folder that does not exist, naming it", async () => {
        const model = makeModel(["a1"]);
        rpc.FileInfoCommand.mockResolvedValue({ notfound: true });
        const result = await openAddress(model, "canvas:t", { caller }, noReport);
        expect("reason" in result ? result.reason : null).toBe("unavailable");
        expect("reason" in result ? result.message : "").toContain(`${DIR}\\project`);
        expect(rpc.FileInfoCommand).toHaveBeenCalledWith(expect.anything(), {
            info: { path: `${DIR}\\project` },
        });
        expect(getCanvas("a1")).toBeNull();
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    it("attaches the caller's canvas without moving the user or leaving the terminal", async () => {
        const model = makeModel(["a1", "a2"]);
        globalStore.set(model.focusIdAtom, "a2");
        rpc.FileInfoCommand.mockResolvedValue({ path: "x" });
        expect(await openAddress(model, "canvas:t", { caller }, noReport)).toEqual({ ok: true });
        const s = getCanvas("a1");
        expect(s?.topic).toBe("t");
        expect(s?.dir).toBe(DIR);
        expect(s?.projectDir).toBe(CWD);
        expect(s?.mode).toBe("terminal");
        expect(globalStore.get(model.focusIdAtom)).toBe("a2");
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    it("with show, attaches the caller's canvas and takes the user to it in canvas mode", async () => {
        const model = makeModel(["a1", "a2"]);
        globalStore.set(model.focusIdAtom, "a2");
        rpc.FileInfoCommand.mockResolvedValue({ path: "x" });
        expect(await openAddress(model, "canvas:t", { caller: { ...caller, show: true } }, noReport)).toEqual({
            ok: true,
        });
        expect(getCanvas("a1")?.mode).toBe("canvas");
        expect(globalStore.get(model.focusIdAtom)).toBe("a1");
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
    });

    it("leaves a canvas the user is already looking at in canvas mode", async () => {
        const model = makeModel(["a1"]);
        rpc.FileInfoCommand.mockResolvedValue({ path: "x" });
        attachCanvas("a1", { topic: "t", dir: DIR, projectDir: CWD }, 1);
        setCanvasMode("a1", "canvas", 2);
        expect(await openAddress(model, "canvas:t", { caller }, noReport)).toEqual({ ok: true });
        expect(getCanvas("a1")?.mode).toBe("canvas");
    });

    it("attaches a background terminal as readily as an agent", async () => {
        const model = makeModel(["a1"], ["t9"]);
        rpc.FileInfoCommand.mockResolvedValue({ path: "x" });
        const result = await openAddress(model, "canvas:t", { caller: { ...caller, blockId: "block-t9" } }, noReport);
        expect(result).toEqual({ ok: true });
        expect(getCanvas("t9")?.topic).toBe("t");
    });

    it("sets the board a reveal names", async () => {
        const model = makeModel(["a1"]);
        rpc.FileInfoCommand.mockResolvedValue({ path: "x" });
        expect(await openAddress(model, "canvas:t/States", { caller }, noReport)).toEqual({ ok: true });
        expect(getCanvas("a1")?.board).toBe("States.dc.html");
    });

    it("without a caller, lands on the agent that already has the canvas", async () => {
        const model = makeModel(["a1", "a2"]);
        attachCanvas("a2", { topic: "t", dir: DIR, projectDir: CWD }, 1);
        expect(await openAddress(model, "canvas:t", undefined, noReport)).toEqual({ ok: true });
        expect(getCanvas("a2")?.mode).toBe("canvas");
        expect(globalStore.get(model.focusIdAtom)).toBe("a2");
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
        expect(rpc.FileInfoCommand).not.toHaveBeenCalled();
    });

    it("without a caller, lands on an owner in Rendered with its Canvas tab open beside the transcript", async () => {
        const claude = { id: "a2", name: "a2", task: "", state: "working", agent: "claude", blockId: "block-a2" };
        const model = { ...makeModel(["a2"]), agentsAtom: atom([claude as AgentVM]) } as unknown as AgentsViewModel;
        globalStore.set(viewModeAtom("a2"), "rendered");
        attachCanvas("a2", { topic: "t", dir: DIR, projectDir: CWD }, 1);
        expect(await openAddress(model, "canvas:t", undefined, noReport)).toEqual({ ok: true });
        expect(globalStore.get(workspaceAtom("a2")).active).toBe("canvas");
        expect(getCanvas("a2")?.mode).toBe("terminal");
        expect(globalStore.get(model.focusIdAtom)).toBe("a2");
        closeWorkspaceTab("a2", "canvas");
        globalStore.set(viewModeAtom("a2"), "terminal");
    });

    it("without a caller, skips a closed agent that still held the canvas", async () => {
        const model = makeModel(["a2"]);
        attachCanvas("a1", { topic: "t", dir: DIR, projectDir: CWD }, 1);
        attachCanvas("a2", { topic: "t", dir: DIR, projectDir: CWD }, 1);
        expect(await openAddress(model, "canvas:t", undefined, noReport)).toEqual({ ok: true });
        expect(globalStore.get(model.focusIdAtom)).toBe("a2");
        expect(getCanvas("a2")?.mode).toBe("canvas");
    });

    it("without a caller or an owner, says no agent has it open", async () => {
        const model = makeModel(["a1"]);
        expect(await openAddress(model, "canvas:t", undefined, noReport)).toEqual({
            ok: false,
            reason: "unavailable",
            message: "No agent has the canvas t open",
        });
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    it("refuses a target built in code with a path in its topic", async () => {
        const model = makeModel(["a1"]);
        rpc.FileInfoCommand.mockResolvedValue({ path: "x" });
        const result = await openTarget(model, { kind: "canvas", topic: ".." }, noReport, caller);
        expect(result).toEqual({ ok: false, reason: "unsupported", message: "Not a canvas name: .." });
        expect(rpc.FileInfoCommand).not.toHaveBeenCalled();
        expect(getCanvas("a1")).toBeNull();
    });

    it("refuses a target built in code with a path in its board", async () => {
        const model = makeModel(["a1"]);
        rpc.FileInfoCommand.mockResolvedValue({ path: "x" });
        const result = await openTarget(model, { kind: "canvas", topic: "t", board: ".." }, noReport, caller);
        expect(result).toEqual({ ok: false, reason: "unsupported", message: "Not a canvas name: t" });
        expect(rpc.FileInfoCommand).not.toHaveBeenCalled();
        expect(getCanvas("a1")).toBeNull();
    });

    it("does not match a caller with no block to an agent that has none", async () => {
        const blockless = { ...makeModel(), agentsAtom: atom([{ id: "a1", name: "a1" } as AgentVM]) };
        const result = await openAddress(
            blockless as unknown as AgentsViewModel,
            "canvas:t",
            { caller: { blockId: undefined as unknown as string, cwd: CWD } },
            noReport
        );
        expect("reason" in result ? result.message : "").toContain("wsh ui reveal canvas:t");
        expect(rpc.FileInfoCommand).not.toHaveBeenCalled();
        expect(getCanvas("a1")).toBeNull();
    });

    it("drops a reveal that a newer open superseded while it probed the folder", async () => {
        const model = makeModel(["a1"]);
        const slow = deferred<unknown>();
        rpc.FileInfoCommand.mockReturnValue(slow.promise);
        const first = openAddress(model, "canvas:t", { caller }, noReport);
        expect(await openTarget(model, { kind: "agent", tabId: "a1" })).toEqual({ ok: true });

        slow.resolve({ path: "x" });
        expect(await first).toEqual({ ok: false, reason: "superseded", message: "" });
        expect(getCanvas("a1")).toBeNull();
    });

    it("without a caller, switches the owner to the board the address names", async () => {
        const model = makeModel(["a1", "a2"]);
        attachCanvas("a2", { topic: "t", dir: DIR, projectDir: CWD }, 1);
        expect(await openAddress(model, "canvas:t/States", undefined, noReport)).toEqual({ ok: true });
        expect(getCanvas("a2")?.board).toBe("States.dc.html");
    });

    it("without a caller, keeps the owner's board when the address names none", async () => {
        const model = makeModel(["a1", "a2"]);
        attachCanvas("a2", { topic: "t", dir: DIR, projectDir: CWD, board: "States.dc.html" }, 1);
        expect(await openAddress(model, "canvas:t", undefined, noReport)).toEqual({ ok: true });
        expect(getCanvas("a2")?.board).toBe("States.dc.html");
    });

    it("without a caller, keeps a mark drawn on the board the address names", async () => {
        const model = makeModel(["a1", "a2"]);
        const mark = { x: 1, y: 2, w: 3, h: 4, note: "n" };
        attachCanvas("a2", { topic: "t", dir: DIR, projectDir: CWD, board: "States.dc.html" }, 1);
        setMark("a2", mark);
        expect(await openAddress(model, "canvas:t/States", undefined, noReport)).toEqual({ ok: true });
        expect(getCanvas("a2")?.mark).toEqual(mark);
    });
});

describe("brainstorm landing", () => {
    const CWD = "C:\\p";
    const PATH = "C:\\p\\.superpowers\\brainstorm\\lag\\brainstorm.json";
    const caller = { blockId: "block-a1", cwd: CWD };
    const noReport = () => {};

    afterEach(() => {
        for (const id of ["a1", "a2", "t9"]) {
            detachBrainstorm(id);
        }
    });

    it("refuses a brainstorm file that does not exist, naming it", async () => {
        const model = makeModel(["a1"]);
        rpc.FileInfoCommand.mockResolvedValue({ notfound: true });
        const result = await openAddress(model, "brainstorm:lag", { caller }, noReport);
        expect(result).toEqual({ ok: false, reason: "unavailable", message: `No brainstorm at ${PATH}` });
        expect(rpc.FileInfoCommand).toHaveBeenCalledWith(expect.anything(), { info: { path: PATH } });
        expect(getBrainstorm("a1")).toBeNull();
        expect(rpc.SetMetaCommand).not.toHaveBeenCalled();
    });

    it("attaches the caller's brainstorm with its pane open, without moving the user, and records it on the tab", async () => {
        const model = makeModel(["a1", "a2"]);
        globalStore.set(model.focusIdAtom, "a2");
        rpc.FileInfoCommand.mockResolvedValue({ path: PATH });
        rpc.SetMetaCommand.mockResolvedValue(undefined);
        expect(await openAddress(model, "brainstorm:lag", { caller }, noReport)).toEqual({ ok: true });
        expect(getBrainstorm("a1")).toMatchObject({ topic: "lag", path: PATH, cwd: CWD, mode: "brainstorm" });
        expect(globalStore.get(model.focusIdAtom)).toBe("a2");
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
        expect(rpc.SetMetaCommand).toHaveBeenCalledWith(expect.anything(), {
            oref: "tab:a1",
            meta: { "session:brainstorm": PATH },
        });
    });

    it("with show, takes the user to the caller's brainstorm even when it was already attached", async () => {
        const model = makeModel(["a1", "a2"]);
        globalStore.set(model.focusIdAtom, "a2");
        rpc.FileInfoCommand.mockResolvedValue({ path: PATH });
        rpc.SetMetaCommand.mockResolvedValue(undefined);
        await openAddress(model, "brainstorm:lag", { caller }, noReport);
        setBrainstormMode("a1", "terminal", 1);
        expect(await openAddress(model, "brainstorm:lag", { caller: { ...caller, show: true } }, noReport)).toEqual({
            ok: true,
        });
        expect(getBrainstorm("a1")?.mode).toBe("brainstorm");
        expect(globalStore.get(model.focusIdAtom)).toBe("a1");
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
    });

    it("reads the brainstorm file on each reveal instead of waiting for the next poll", async () => {
        const model = makeModel(["a1"]);
        const text = (title: string) =>
            JSON.stringify({
                v: 1,
                title,
                spec: "",
                question: null,
                working: null,
                parts: [],
                history: [],
                done: false,
            });
        rpc.SetMetaCommand.mockResolvedValue(undefined);
        rpc.FileInfoCommand.mockResolvedValue({ path: PATH, modtime: 1 });
        rpc.FileReadCommand.mockResolvedValue({ data64: btoa(text("first")) });
        await openAddress(model, "brainstorm:lag", { caller }, noReport);
        await vi.waitFor(() => expect(getBrainstorm("a1")?.file?.title).toBe("first"));
        rpc.FileInfoCommand.mockResolvedValue({ path: PATH, modtime: 2 });
        rpc.FileReadCommand.mockResolvedValue({ data64: btoa(text("second")) });
        await openAddress(model, "brainstorm:lag", { caller }, noReport);
        await vi.waitFor(() => expect(getBrainstorm("a1")?.file?.title).toBe("second"));
    });

    describe("a kickoff not yet read", () => {
        const EFFORT = "e-lag";
        const KICKOFF = JSON.stringify({
            v: 1,
            title: "Lag paging",
            spec: "",
            question: null,
            working: null,
            parts: [],
            history: [],
            done: false,
            kickoff: { effort: EFFORT, done: "", notdoing: "", failedif: "", landing: null },
        });
        // claude agents with a block, so they can render the Initiative tab
        const conductorModel = () => {
            const model = makeModel(["a1", "a2"]);
            const agents = globalStore.get(model.agentsAtom).map((a) => ({ ...a, agent: "claude" }) as AgentVM);
            return { ...model, agentsAtom: atom(agents), baseRosterAtom: atom(agents) } as unknown as AgentsViewModel;
        };
        const tabKinds = (id: string) => globalStore.get(workspaceAtom(id)).tabs.map((t) => t.kind);

        beforeEach(() => {
            rpc.FileInfoCommand.mockResolvedValue({ path: PATH, modtime: 1 });
            rpc.SetMetaCommand.mockResolvedValue(undefined);
        });
        afterEach(() => {
            for (const id of ["a1", "a2"]) {
                stepWorkspace(id, () => EMPTY_WORKSPACE);
                globalStore.set(viewModeAtom(id), "terminal");
            }
        });

        it("reads it before it shows, so the reveal opens the Initiative tab in Rendered and no Brainstorm tab", async () => {
            const model = conductorModel();
            globalStore.set(viewModeAtom("a1"), "terminal");
            rpc.FileReadCommand.mockResolvedValue({ data64: btoa(KICKOFF) });
            expect(await openAddress(model, "brainstorm:lag", { caller }, noReport)).toEqual({ ok: true });
            expect(globalStore.get(viewModeAtom("a1"))).toBe("rendered");
            expect(globalStore.get(workspaceAtom("a1")).tabs).toContainEqual({ kind: "initiative", effortId: EFFORT });
            expect(tabKinds("a1")).not.toContain("brainstorm");
        });

        it("shows nothing when a later open lands during the read", async () => {
            const model = conductorModel();
            const read = deferred<{ data64: string }>();
            rpc.FileReadCommand.mockReturnValue(read.promise);
            const reveal = openAddress(model, "brainstorm:lag", { caller: { ...caller, show: true } }, noReport);
            await vi.waitFor(() => expect(rpc.FileReadCommand).toHaveBeenCalled());
            await openAddress(model, "agent:a2", undefined, noReport);
            read.resolve({ data64: btoa(KICKOFF) });
            expect(await reveal).toMatchObject({ ok: false, reason: "superseded" });
            expect(globalStore.get(model.focusIdAtom)).toBe("a2");
            expect(tabKinds("a1")).toEqual([]);
            expect(getBrainstorm("a1")?.topic).toBe("lag");
        });
    });

    it("still attaches when the tab meta write fails", async () => {
        const model = makeModel(["a1"]);
        rpc.FileInfoCommand.mockResolvedValue({ path: PATH });
        rpc.SetMetaCommand.mockRejectedValue(new Error("no route"));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        expect(await openAddress(model, "brainstorm:lag", { caller }, noReport)).toEqual({ ok: true });
        expect(getBrainstorm("a1")?.topic).toBe("lag");
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    it("attaches a background terminal as readily as an agent", async () => {
        const model = makeModel(["a1"], ["t9"]);
        rpc.FileInfoCommand.mockResolvedValue({ path: PATH });
        rpc.SetMetaCommand.mockResolvedValue(undefined);
        const result = await openAddress(
            model,
            "brainstorm:lag",
            { caller: { ...caller, blockId: "block-t9" } },
            noReport
        );
        expect(result).toEqual({ ok: true });
        expect(getBrainstorm("t9")?.topic).toBe("lag");
    });

    it("refuses a caller that is no roster agent, and changes nothing", async () => {
        const model = makeModel(["a1"]);
        const result = await openAddress(
            model,
            "brainstorm:lag",
            { caller: { ...caller, blockId: "block-x" } },
            noReport
        );
        expect("reason" in result ? result.reason : null).toBe("unavailable");
        expect("reason" in result ? result.message : "").toContain("wsh ui reveal brainstorm:lag");
        expect(getBrainstorm("a1")).toBeNull();
        expect(rpc.FileInfoCommand).not.toHaveBeenCalled();
    });

    it("without a caller, lands on the agent that has the brainstorm, in brainstorm mode", async () => {
        const model = makeModel(["a1", "a2"]);
        attachBrainstorm("a2", { topic: "lag", cwd: CWD }, 1);
        expect(await openAddress(model, "brainstorm:lag", undefined, noReport)).toEqual({ ok: true });
        expect(getBrainstorm("a2")?.mode).toBe("brainstorm");
        expect(globalStore.get(model.focusIdAtom)).toBe("a2");
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
        expect(rpc.FileInfoCommand).not.toHaveBeenCalled();
    });

    it("without a caller or an owner, says no agent has it open", async () => {
        const model = makeModel(["a1"]);
        expect(await openAddress(model, "brainstorm:lag", undefined, noReport)).toEqual({
            ok: false,
            reason: "unavailable",
            message: "No agent has the brainstorm lag open",
        });
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    it("refuses a target built in code with a path in its topic", async () => {
        const model = makeModel(["a1"]);
        const result = await openTarget(model, { kind: "brainstorm", topic: ".." }, noReport, caller);
        expect(result.ok).toBe(false);
        expect(rpc.FileInfoCommand).not.toHaveBeenCalled();
        expect(getBrainstorm("a1")).toBeNull();
    });

    it("is not peekable: a peek opens it", async () => {
        const model = makeModel(["a1"]);
        attachBrainstorm("a1", { topic: "lag", cwd: CWD }, 1);
        expect(isPeekable({ kind: "brainstorm", topic: "lag" })).toBe(false);
        expect(await peekTarget(model, { kind: "brainstorm", topic: "lag" })).toEqual({ ok: true });
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
        expect(globalStore.get(peekItemAtom)).toBeNull();
    });
});

// every atom an open writes to land somewhere; a peek must leave each one where it was
function selections(model: AgentsViewModel) {
    return {
        hub: globalStore.get(workspaceAtom(HUB_PANE)),
        channel: globalStore.get(activeChannelIdAtom),
        focus: globalStore.get(model.focusIdAtom),
        surface: globalStore.get(model.surfaceAtom),
    };
}

// priors that are not the defaults, so a write of the default would still show
function seedSelections(model: AgentsViewModel): void {
    stepWorkspace(HUB_PANE, () => ({ ...EMPTY_WORKSPACE, tabs: [{ kind: "history" }], active: "history" }));
    globalStore.set(activeChannelIdAtom, "c-prior");
    globalStore.set(model.focusIdAtom, "t0");
    globalStore.set(model.surfaceAtom, "code");
}

type PeekCase = { kind: string; arrange: () => void; target: OpenTarget; shown: PeekItem["target"] };

const LOADABLE: PeekCase[] = [
    {
        kind: "run",
        arrange: () => {
            objects.set("run:r1", { oid: "r1", channeloid: "c1" });
            objects.set("channel:c1", { oid: "c1" });
        },
        target: { kind: "run", runId: "r1" },
        shown: { kind: "run", runId: "r1" },
    },
    {
        kind: "channel",
        arrange: () => {
            objects.set("channel:c1", { oid: "c1" });
            objects.set("run:r-new", { oid: "r-new", channeloid: "c1" });
            serveRuns([
                { id: "r-old", createdts: 1 },
                { id: "r-new", createdts: 2 },
            ]);
        },
        target: { kind: "channel", channelId: "c1" },
        shown: { kind: "run", runId: "r-new" },
    },
    {
        kind: "agent",
        arrange: () => {},
        target: { kind: "agent", tabId: "t1" },
        shown: { kind: "agent", tabId: "t1" },
    },
    {
        kind: "record",
        arrange: () => globalStore.set(taskListAtom, [{ id: "task-a" } as SpaceSummary]),
        target: { kind: "record", dossierId: "task-a" },
        shown: { kind: "record", dossierId: "task-a" },
    },
    {
        kind: "effort",
        arrange: () => rpc.EffortGetCommand.mockResolvedValue({ effort: { oid: "e-1" } }),
        target: { kind: "effort", effortId: "e-1" },
        shown: { kind: "effort", effortId: "e-1" },
    },
    {
        kind: "note",
        arrange: () => rpc.ReadVaultNoteCommand.mockResolvedValue({ id: "n1", title: "n1", body: "", updated: 1 }),
        target: { kind: "note", noteId: "n1" },
        shown: { kind: "note", noteId: "n1" },
    },
];

const UNLOADABLE: { kind: string; arrange: () => void; target: OpenTarget; message: string }[] = [
    { kind: "run", arrange: () => {}, target: { kind: "run", runId: "r-gone" }, message: "That run no longer exists" },
    {
        kind: "channel",
        arrange: () => objects.set("channel:c1", { oid: "c1" }),
        target: { kind: "channel", channelId: "c1" },
        message: "That channel has no run to peek",
    },
    {
        kind: "agent",
        arrange: () => {},
        target: { kind: "agent", tabId: "t-gone" },
        message: "That agent session has ended",
    },
    {
        kind: "record",
        arrange: () => rpc.ListTaskDossiersCommand.mockResolvedValue({ dossiers: [{ id: "other" }] }),
        target: { kind: "record", dossierId: "task-gone" },
        message: "That record no longer exists",
    },
    {
        kind: "effort",
        arrange: () => rpc.EffortGetCommand.mockRejectedValue(new Error("not found")),
        target: { kind: "effort", effortId: "e-gone" },
        message: "That initiative no longer exists",
    },
    {
        kind: "note",
        arrange: () => rpc.ReadVaultNoteCommand.mockRejectedValue(new Error("not in scope")),
        target: { kind: "note", noteId: "n-gone" },
        message: "That note no longer exists",
    },
];

const FROM = [
    { from: "closed" as const, popupOpen: false },
    { from: "hub" as const, popupOpen: true },
];

describe("peek", () => {
    for (const c of LOADABLE) {
        for (const { from, popupOpen } of FROM) {
            it(`shows a ${c.kind} in the popup from ${from}, writing no selection`, async () => {
                const model = makeModel(["t1"]);
                c.arrange();
                seedSelections(model);
                globalStore.set(petPeekOpenAtom, popupOpen);
                const before = selections(model);

                expect(await peekTarget(model, c.target)).toEqual({ ok: true });

                expect(selections(model)).toEqual(before);
                expect(globalStore.get(peekItemAtom)).toEqual({ target: c.shown, status: "ready" });
                expect(globalStore.get(petPeekOpenAtom)).toBe(true);
                expect(pushToast).not.toHaveBeenCalled();
            });
        }
    }

    for (const c of UNLOADABLE) {
        for (const { from, popupOpen } of FROM) {
            it(`says a ${c.kind} cannot be peeked and leaves the popup ${from}`, async () => {
                const model = makeModel(["t1"]);
                c.arrange();
                seedSelections(model);
                globalStore.set(petPeekOpenAtom, popupOpen);
                const before = selections(model);

                expect(await peekTarget(model, c.target)).toEqual({
                    ok: false,
                    reason: "unavailable",
                    message: c.message,
                });

                expect(pushToast).toHaveBeenCalledWith({ title: c.message, message: "", level: "warn" });
                expect(globalStore.get(peekItemAtom)).toBeNull();
                expect(globalStore.get(petPeekOpenAtom)).toBe(popupOpen);
                expect(selections(model)).toEqual(before);
            });
        }
    }

    it("opens the popup on a loading item before the load lands", async () => {
        const model = makeModel();
        const slow = deferred<unknown>();
        objects.set("channel:c1", { oid: "c1" });
        loadAndPin.mockImplementation((oref: string) =>
            oref === "run:r1" ? slow.promise : Promise.resolve(objects.get(oref) ?? null)
        );
        const peeking = peekTarget(model, { kind: "run", runId: "r1" });
        expect(globalStore.get(peekItemAtom)).toEqual({
            target: { kind: "run", runId: "r1" },
            status: "loading",
        });
        expect(globalStore.get(petPeekOpenAtom)).toBe(true);
        slow.resolve({ oid: "r1", channeloid: "c1" });
        expect(await peeking).toEqual({ ok: true });
        expect(globalStore.get(peekItemAtom)?.status).toBe("ready");
    });

    it("peeks the run a channel target names", async () => {
        const model = makeModel();
        objects.set("run:r1", { oid: "r1", channeloid: "c1" });
        objects.set("channel:c1", { oid: "c1" });
        expect(await peekTarget(model, { kind: "channel", channelId: "c1", runId: "r1" })).toEqual({ ok: true });
        expect(globalStore.get(peekItemAtom)?.target).toEqual({ kind: "run", runId: "r1" });
        expect(rpc.ListChannelRunsCommand).not.toHaveBeenCalled();
    });

    it("a failed peek over an item already shown puts that item back", async () => {
        const model = makeModel(["t1"]);
        const shown: PeekItem = { target: { kind: "agent", tabId: "t1" }, status: "ready" };
        globalStore.set(peekItemAtom, shown);
        globalStore.set(petPeekOpenAtom, true);
        await peekTarget(model, { kind: "run", runId: "r-gone" });
        expect(globalStore.get(peekItemAtom)).toEqual(shown);
        expect(globalStore.get(petPeekOpenAtom)).toBe(true);
    });

    it("keeps only the later of two peeks, and says nothing about the first", async () => {
        const model = makeModel(["t1"]);
        const slow = deferred<unknown>();
        loadAndPin.mockImplementation((oref: string) =>
            oref === "run:r-slow" ? slow.promise : Promise.resolve(objects.get(oref) ?? null)
        );
        const first = peekTarget(model, { kind: "run", runId: "r-slow" });
        expect(await peekTarget(model, { kind: "agent", tabId: "t1" })).toEqual({ ok: true });

        // gone by the time it lands: a current peek would toast this
        slow.resolve(null);
        expect(await first).toEqual({ ok: false, reason: "superseded", message: "" });
        expect(globalStore.get(peekItemAtom)).toEqual({
            target: { kind: "agent", tabId: "t1" },
            status: "ready",
        });
        expect(globalStore.get(petPeekOpenAtom)).toBe(true);
        expect(pushToast).not.toHaveBeenCalled();
    });

    it("an open started while a peek loads clears the loading item", async () => {
        const model = makeModel(["t1"]);
        const slow = deferred<unknown>();
        objects.set("channel:c1", { oid: "c1" });
        loadAndPin.mockImplementation((oref: string) =>
            oref === "run:r-slow" ? slow.promise : Promise.resolve(objects.get(oref) ?? null)
        );
        const peeking = peekTarget(model, { kind: "run", runId: "r-slow" });
        expect(globalStore.get(peekItemAtom)?.status).toBe("loading");

        expect(await openTarget(model, { kind: "agent", tabId: "t1" })).toEqual({ ok: true });
        expect(globalStore.get(peekItemAtom)).toBeNull();
        expect(globalStore.get(petPeekOpenAtom)).toBe(false);

        slow.resolve({ oid: "r-slow", channeloid: "c1" });
        expect(await peeking).toEqual({ ok: false, reason: "superseded", message: "" });
        expect(globalStore.get(peekItemAtom)).toBeNull();
        expect(globalStore.get(petPeekOpenAtom)).toBe(false);
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
    });

    it("a dead address clears a peek still loading", async () => {
        const model = makeModel();
        const slow = deferred<unknown>();
        loadAndPin.mockImplementation(() => slow.promise);
        const peeking = peekTarget(model, { kind: "run", runId: "r-slow" });
        expect(await peekAddress(model, "bogus:x")).toEqual({
            ok: false,
            reason: "unsupported",
            message: "This item can't be opened",
        });
        expect(globalStore.get(peekItemAtom)).toBeNull();
        expect(globalStore.get(petPeekOpenAtom)).toBe(false);
        slow.resolve(null);
        expect(await peeking).toEqual({ ok: false, reason: "superseded", message: "" });
    });

    it("hands a canvas to openTarget: there is nothing to peek", async () => {
        const model = makeModel(["a1"]);
        attachCanvas("a1", { topic: "t", dir: "C:\\p\\t", projectDir: "C:\\p" }, 1);
        expect(isPeekable({ kind: "canvas", topic: "t" })).toBe(false);
        expect(await peekTarget(model, { kind: "canvas", topic: "t" })).toEqual({ ok: true });
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
        expect(globalStore.get(peekItemAtom)).toBeNull();
        detachCanvas("a1");
    });
});

describe("a code target", () => {
    const target: OpenTarget = { kind: "code", projectPath: "C:\\repo", rel: "src/a.ts", line: 12 };

    it("lands on the Code surface at its line", async () => {
        const model = makeModel();
        rpc.FileInfoCommand.mockResolvedValue({ path: "x" });
        expect(await openTarget(model, target)).toEqual({ ok: true });
        expect(rpc.FileInfoCommand).toHaveBeenCalledWith(expect.anything(), { info: { path: "C:\\repo\\src\\a.ts" } });
        expect(openInCode).toHaveBeenCalledWith(model, { projectPath: "C:\\repo", rel: "src/a.ts", line: 12 });
    });

    it("reports a file that is gone and stays put", async () => {
        const model = makeModel();
        rpc.FileInfoCommand.mockResolvedValue({ notfound: true });
        expect(await openTarget(model, target)).toEqual({
            ok: false,
            reason: "unavailable",
            message: "No such file: src/a.ts",
        });
        expect(openInCode).not.toHaveBeenCalled();
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
    });

    it("is never peeked: a peek opens it", async () => {
        const model = makeModel();
        rpc.FileInfoCommand.mockResolvedValue({ path: "x" });
        expect(isPeekable(target)).toBe(false);
        expect(await peekTarget(model, target)).toEqual({ ok: true });
        expect(openInCode).toHaveBeenCalledTimes(1);
        expect(globalStore.get(peekItemAtom)).toBeNull();
    });
});

describe("openOrPeek", () => {
    const gesture = (ctrlKey: boolean) => ({ ctrlKey, preventDefault: vi.fn(), stopPropagation: vi.fn() });

    it("peeks on Ctrl and consumes the click", async () => {
        const model = makeModel(["t1"]);
        const event = gesture(true);
        expect(await openOrPeek(model, { kind: "agent", tabId: "t1" }, event)).toEqual({ ok: true });
        expect(globalStore.get(peekItemAtom)?.target).toEqual({ kind: "agent", tabId: "t1" });
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
        expect(event.preventDefault).toHaveBeenCalled();
        expect(event.stopPropagation).toHaveBeenCalled();
    });

    it("opens without Ctrl and leaves the click alone", async () => {
        const model = makeModel(["t1"]);
        const event = gesture(false);
        expect(await openOrPeek(model, { kind: "agent", tabId: "t1" }, event)).toEqual({ ok: true });
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
        expect(globalStore.get(peekItemAtom)).toBeNull();
        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(event.stopPropagation).not.toHaveBeenCalled();
    });

    it("opens a canvas even with Ctrl", async () => {
        const model = makeModel(["a1"]);
        attachCanvas("a1", { topic: "t", dir: "C:\\p\\t", projectDir: "C:\\p" }, 1);
        const event = gesture(true);
        expect(await openOrPeek(model, { kind: "canvas", topic: "t" }, event)).toEqual({ ok: true });
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
        expect(globalStore.get(peekItemAtom)).toBeNull();
        expect(event.preventDefault).not.toHaveBeenCalled();
        detachCanvas("a1");
    });

    it("does the same for an address", async () => {
        const model = makeModel(["t1"]);
        const ctrl = gesture(true);
        expect(await openOrPeekAddress(model, "tab:t1", ctrl)).toEqual({ ok: true });
        expect(globalStore.get(peekItemAtom)?.target).toEqual({ kind: "agent", tabId: "t1" });
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
        expect(ctrl.stopPropagation).toHaveBeenCalled();

        const plain = gesture(false);
        expect(await openOrPeekAddress(model, "tab:t1", plain)).toEqual({ ok: true });
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
        expect(plain.stopPropagation).not.toHaveBeenCalled();
    });
});

describe("board landings", () => {
    const target: OpenTarget = { kind: "board", channelId: "c1", boardId: "0a1b2c3d" };

    beforeEach(() => {
        globalStore.set(boardsChannelAtom, null);
        globalStore.set(openBoardByChannelAtom, {});
        globalStore.set(boardFormAtom, null);
        setBoardsBack(null);
    });

    it("lands a listed board on the Boards surface, selected in its project", async () => {
        const model = makeModel();
        rpc.BoardListCommand.mockResolvedValue({
            project: "waveterm",
            boards: [{ id: "0a1b2c3d", name: "Escalation", channelid: "c1", path: "", createdts: 1 }],
        });
        expect(await openTarget(model, target)).toEqual({ ok: true });
        expect(rpc.BoardListCommand).toHaveBeenCalledWith({}, { channelid: "c1" });
        expect(globalStore.get(boardsChannelAtom)).toBe("c1");
        expect(globalStore.get(openBoardByChannelAtom)).toEqual({ c1: "0a1b2c3d" });
        expect(globalStore.get(model.surfaceAtom)).toBe("boards");
    });

    it("says a missing board is gone and stays put", async () => {
        const model = makeModel();
        rpc.BoardListCommand.mockResolvedValue({ project: "waveterm", boards: [] });
        expect(await openTarget(model, target)).toEqual({
            ok: false,
            reason: "unavailable",
            message: "This board is gone",
        });
        expect(pushToast).toHaveBeenCalledWith({ title: "This board is gone", message: "", level: "warn" });
        expect(globalStore.get(model.surfaceAtom)).toBe("cockpit");
        expect(globalStore.get(openBoardByChannelAtom)).toEqual({});
    });

    // a claude agent in the Rendered view, focused on the Agent surface: once, a tied board opened beside it
    function tiedModel(agentId: string): AgentsViewModel {
        const model = makeModel();
        globalStore.set(model.agentsAtom as PrimitiveAtom<AgentVM[]>, [
            { id: agentId, name: agentId, task: "", state: "idle", agent: "claude", blockId: `block-${agentId}` },
        ]);
        globalStore.set(model.focusIdAtom, agentId);
        globalStore.set(model.surfaceAtom as PrimitiveAtom<SurfaceKey>, "agent");
        rpc.BoardListCommand.mockResolvedValue({
            project: "waveterm",
            boards: [
                { id: "0a1b2c3d", name: "Escalation", channelid: "c1", path: "", createdts: 1, agenttabid: agentId },
                { id: "9f8e7d6c", name: "Scratch", channelid: "c1", path: "", createdts: 1 },
            ],
        });
        return model;
    }

    it("lands a board tied to an agent shown Rendered on Boards, following its newest drawing, with no workspace tab", async () => {
        const agentId = `tied-${Date.now()}`;
        const model = tiedModel(agentId);
        globalStore.set(boardViewportAtom("0a1b2c3d"), { scrollX: 1, scrollY: 2, zoom: 1, following: false });
        expect(await openTarget(model, target)).toEqual({ ok: true });
        expect(globalStore.get(model.surfaceAtom)).toBe("boards");
        expect(globalStore.get(openBoardByChannelAtom)).toEqual({ c1: "0a1b2c3d" });
        expect(globalStore.get(boardViewportAtom("0a1b2c3d"))?.following).toBe(true);
        expect(globalStore.get(workspaceAtom(agentId)).tabs).toEqual([]);
        expect(globalStore.get(boardsBackAtom)).toBeNull();
    });

    it("with from, starts Back to that agent, which focuses it on the Agent surface and ends", async () => {
        const agentId = `back-${Date.now()}`;
        const model = tiedModel(agentId);
        globalStore.set(model.surfaceAtom as PrimitiveAtom<SurfaceKey>, "cockpit");
        expect(await openTarget(model, { ...target, from: agentId })).toEqual({ ok: true });
        expect(globalStore.get(model.surfaceAtom)).toBe("boards");
        expect(globalStore.get(boardsBackAtom)?.agentId).toBe(agentId);
        expect(runBoardEscape()).toBe(true);
        expect(globalStore.get(model.surfaceAtom)).toBe("agent");
        expect(globalStore.get(model.focusIdAtom)).toBe(agentId);
        expect(globalStore.get(boardsBackAtom)).toBeNull();
    });

    it("keeps Back across a board switch on Boards, and ends it when Boards is left another way", async () => {
        const agentId = `switch-${Date.now()}`;
        const model = tiedModel(agentId);
        await openTarget(model, { ...target, from: agentId });
        await openTarget(model, { kind: "board", channelId: "c1", boardId: "9f8e7d6c" });
        setOpenBoard("c1", "0a1b2c3d");
        expect(globalStore.get(boardsBackAtom)?.agentId).toBe(agentId);
        globalStore.set(model.surfaceAtom as PrimitiveAtom<SurfaceKey>, "cockpit");
        expect(globalStore.get(boardsBackAtom)).toBeNull();
        globalStore.set(model.surfaceAtom as PrimitiveAtom<SurfaceKey>, "boards");
        expect(globalStore.get(boardsBackAtom)).toBeNull();
    });

    it("ends Back when its agent closes", async () => {
        const agentId = `closes-${Date.now()}`;
        const model = tiedModel(agentId);
        await openTarget(model, { ...target, from: agentId });
        globalStore.set(model.agentsAtom as PrimitiveAtom<AgentVM[]>, []);
        expect(globalStore.get(boardsBackAtom)).toBeNull();
        expect(globalStore.get(model.surfaceAtom)).toBe("boards");
    });

    it("starts no Back for an agent already gone", async () => {
        const model = tiedModel(`here-${Date.now()}`);
        expect(await openTarget(model, { ...target, from: "gone" })).toEqual({ ok: true });
        expect(globalStore.get(model.surfaceAtom)).toBe("boards");
        expect(globalStore.get(boardsBackAtom)).toBeNull();
    });

    it("landOnBoardsFrom lands on Boards with Back to the agent, the form left to its caller", () => {
        const agentId = `from-${Date.now()}`;
        const model = tiedModel(agentId);
        landOnBoardsFrom(model, agentId);
        expect(globalStore.get(model.surfaceAtom)).toBe("boards");
        expect(globalStore.get(boardsBackAtom)?.agentId).toBe(agentId);
        expect(globalStore.get(boardFormAtom)).toBeNull();
    });

    it("is not peekable", () => {
        expect(isPeekable(target)).toBe(false);
    });
});

describe("openBoardAsk", () => {
    it("pins the project, asks for the form on the thing, and lands on Boards", () => {
        globalStore.set(boardsChannelAtom, null);
        globalStore.set(boardFormAtom, null);
        const model = makeModel();
        const about: BoardSource = { kind: "agent", ref: "t1", title: "claude", runtime: "claude" };
        openBoardAsk(model, "c1", about);
        expect(globalStore.get(boardsChannelAtom)).toBe("c1");
        expect(globalStore.get(boardFormAtom)).toEqual({ kind: "about", channelId: "c1", about });
        expect(globalStore.get(model.surfaceAtom)).toBe("boards");
    });
});
