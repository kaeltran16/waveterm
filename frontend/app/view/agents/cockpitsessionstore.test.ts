// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";

const getChannels = vi.fn();
const runChanges = vi.fn();
vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: {
        GetChannelsCommand: (...a: any[]) => getChannels(...a),
        GetChannelRunChangesCommand: (...a: any[]) => runChanges(...a),
    },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));

import { globalStore } from "@/app/store/jotaiStore";
import * as WOS from "@/app/store/wos";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import { popupBubble } from "./attentionpopup";
import { attentionAtom } from "./attentionstore";
import { brainstormsAtom, type BrainstormState } from "./brainstormstore";
import {
    cockpitRunsAtom,
    cockpitViewAtomFor,
    dismissSession,
    escalationStateAtom,
    fetchChannelRuns,
    hubRunCountsAtomFor,
    needsYouAtomFor,
    promptedAtom,
    refreshCockpitRuns,
    runWaitAtom,
    standingsAtomFor,
    stepCockpit,
    tileWaitsAtomFor,
    undismissSession,
} from "./cockpitsessionstore";
import { devMockEffortsAtom } from "./devmock";
import { NO_LINEAGE, runInfoOf, type Lineage } from "./runlineage";
import { getAgentStatusAtom } from "./session-models/agentstatusstore";
import type { AgentStanding } from "./statuswords";

const TRANSCRIPT = "C:\\t\\det.jsonl";
const run = (id: string, over: Partial<Run> = {}): Run =>
    ({ oid: id, id, version: 1, status: "executing", createdts: Date.now(), ...over }) as Run;
const item = (over: Partial<AttentionItem>): AttentionItem =>
    ({
        kind: "dag-blocked",
        key: "k",
        source: "s",
        text: "t",
        action: "Review",
        waitingsince: 0,
        phaseidx: 0,
        ...over,
    }) as AttentionItem;

function fakeModel(agents: AgentVM[], base: AgentVM[] = []) {
    const agentsAtom = atom(agents) as PrimitiveAtom<AgentVM[]>;
    const lineageAtom = atom(NO_LINEAGE) as PrimitiveAtom<Lineage>;
    const model = {
        agentsAtom,
        baseRosterAtom: atom<AgentVM[]>(base),
        lineageAtom,
        structuralNowAtom: atom(Date.now()),
    } as unknown as AgentsViewModel;
    return {
        model,
        setAgents: (next: AgentVM[]) => globalStore.set(agentsAtom, next),
        setLineage: (next: Lineage) => globalStore.set(lineageAtom, next),
    };
}

const det = (state: AgentVM["state"], over: Partial<AgentVM> = {}): AgentVM => ({
    id: "det",
    name: "Detector",
    task: "",
    state,
    transcriptPath: TRANSCRIPT,
    idleSince: state === "idle" ? Date.now() : undefined,
    ...over,
});

// a store that has loaded, holding these channels' runs
function loaded(byChannel: Record<string, Run[]>) {
    const at = Date.now() - 1000;
    globalStore.set(cockpitRunsAtom, {
        byChannel,
        fetchedAt: Object.fromEntries(Object.keys(byChannel).map((c) => [c, at])),
        loadedAt: at,
    });
}

afterEach(() => {
    getChannels.mockReset();
    runChanges.mockReset();
    globalStore.set(attentionAtom, []);
    globalStore.set(escalationStateAtom, {});
    globalStore.set(devMockEffortsAtom, null);
    globalStore.set(cockpitRunsAtom, { byChannel: {}, fetchedAt: {}, loadedAt: null });
    globalStore.set(brainstormsAtom, {});
});

describe("the needs-you list", () => {
    it("holds a run wait only once it is yours, with the reason, and keeps it yours", () => {
        const { model, setAgents } = fakeModel([det("working")]);
        loaded({ c1: [run("r1", { origintranscript: TRANSCRIPT })] });
        const wait = item({ key: "dag-blocked:d1", runid: "r1", channelid: "c1" });
        const other = item({ key: "worker-orphan:t1", kind: "worker-orphan" });
        globalStore.set(attentionAtom, [wait, other]);
        stepCockpit(model);
        const outward = needsYouAtomFor(model);

        const before = globalStore.get(outward);
        expect(before.map((i) => i.key)).toEqual([other.key]);
        expect(globalStore.get(runWaitAtom("r1"))).toMatchObject({ owner: "conductor", key: wait.key });

        setAgents([det("idle")]);
        const after = globalStore.get(outward);
        expect(after.map((i) => i.key)).toEqual([wait.key, other.key]);
        const bubble = popupBubble(before, after, false);
        expect(bubble).toMatchObject({ key: wait.key, more: 0 });
        expect(bubble.detail).toContain("Detector");

        stepCockpit(model);
        setAgents([det("working")]);
        stepCockpit(model);
        expect(globalStore.get(outward).map((i) => i.key)).toContain(wait.key);
        expect(globalStore.get(runWaitAtom("r1"))).toMatchObject({ owner: "you", why: "turn" });
    });

    it("leaves a run wait pending before the runs store loads", () => {
        const { model } = fakeModel([det("idle")]);
        globalStore.set(attentionAtom, [item({ key: "w", runid: "r1" })]);
        stepCockpit(model);
        expect(globalStore.get(needsYouAtomFor(model))).toEqual([]);
        expect(globalStore.get(runWaitAtom("r1"))).toBeNull();
    });

    it("in a conducted run, holds each agent's prompt at once and never what the lead has", () => {
        const { model } = fakeModel([det("working")]);
        loaded({ c1: [run("r1", { origintranscript: TRANSCRIPT }), run("r2", { origintranscript: TRANSCRIPT })] });
        const prompts = ["agent-permission", "agent-trust", "agent-dialog"].map((kind) =>
            item({ kind, key: `${kind}:block:b-${kind}`, runid: "r1", channelid: "c1", oref: `tab:${kind}` })
        );
        const leads = item({ key: "dag-blocked:d2", runid: "r2", channelid: "c1", leadhas: true });
        globalStore.set(attentionAtom, [leads, ...prompts]);
        stepCockpit(model);
        // it came from no conductor, so it says no reason
        expect(globalStore.get(needsYouAtomFor(model))).toEqual(prompts);
        expect(globalStore.get(runWaitAtom("r1"))).toMatchObject({ owner: "you", item: prompts[0] });
        expect(globalStore.get(runWaitAtom("r2"))).toMatchObject({ owner: "lead", item: leads });
        expect(globalStore.get(hubRunCountsAtomFor(model)).waits).toBe(1);
    });

    it("starts a conductor's five minutes when a block leaves the lead, not before", () => {
        const { model } = fakeModel([det("idle")]);
        loaded({ c1: [run("r1", { origintranscript: TRANSCRIPT })] });
        const block = item({ key: "dag-blocked:d1", runid: "r1", channelid: "c1" });
        globalStore.set(attentionAtom, [{ ...block, leadhas: true }]);
        stepCockpit(model);
        expect(globalStore.get(escalationStateAtom)).toEqual({});
    });

    const block = "b-prompt";
    const asker = det("idle", { blockId: block, atPrompt: true });
    const brainstorm = {
        topic: "chat-ux",
        file: { title: "Chat", parts: [], question: { n: 2, text: "Which side?" } },
    } as unknown as BrainstormState;
    it.each<[string, Partial<AttentionItem> | null, string]>([
        ["nothing else", null, "brainstorm"],
        ["its own question", { kind: "ask", key: `ask:block:${block}`, askoref: `block:${block}` }, "ask"],
        ["a permission request", { kind: "agent-permission", key: `permission:block:${block}` }, "agent-permission"],
        ["a dialog", { kind: "agent-dialog", key: `dialog:block:${block}` }, "agent-dialog"],
    ])("gives an agent whose brainstorm asks one item, beside %s", (_, over, want) => {
        const { model } = fakeModel([asker], [asker]);
        globalStore.set(brainstormsAtom, { det: brainstorm });
        globalStore.set(attentionAtom, over ? [item({ oref: "tab:det", ...over })] : []);
        const list = globalStore.get(needsYouAtomFor(model));
        expect(list.map((i) => i.kind)).toEqual([want]);
        expect(globalStore.get(tileWaitsAtomFor(model))).toEqual({ det: list });
    });

    it("drops an agent's prompt once the agent reports past it, before the next poll does", () => {
        const { model } = fakeModel([det("working", { blockId: "b-past" })]);
        const dialog = item({ kind: "agent-dialog", key: "dialog:block:b-past", oref: "tab:det", waitingsince: 100 });
        globalStore.set(attentionAtom, [dialog]);
        expect(globalStore.get(needsYouAtomFor(model))).toEqual([dialog]);
        expect([...globalStore.get(promptedAtom)]).toEqual([["det", 100]]);
        const oref = "block:b-past";
        globalStore.set(getAgentStatusAtom(oref), { oref, state: "working", ts: 200 } as AgentStatusData);
        expect(globalStore.get(needsYouAtomFor(model))).toEqual([]);
        expect(globalStore.get(promptedAtom).size).toBe(0);
    });
});

describe("tileWaitsAtomFor", () => {
    it("gives a session its own items, and neither its run's nor another agent's", () => {
        const own = det("asking", { blockId: "b-own" });
        const helper = det("asking", { id: "helper", blockId: "b-helper", parentTabId: "det" });
        const { model } = fakeModel([own, helper]);
        loaded({ c1: [run("r1")] });
        const ask = item({ kind: "ask", key: "ask:block:b-own", askoref: "block:b-own" });
        globalStore.set(attentionAtom, [
            item({ key: "dag-blocked:d1", runid: "r1", channelid: "c1" }),
            ask,
            item({ kind: "agent-permission", key: "permission:block:b-helper", oref: "tab:helper" }),
        ]);
        stepCockpit(model);
        expect(globalStore.get(needsYouAtomFor(model))).toHaveLength(3);
        expect(globalStore.get(tileWaitsAtomFor(model))).toEqual({ det: [ask] });
    });
});

describe("a wait on a run the store has not seen", () => {
    it.each([
        [
            "a run its conductor just created stays the conductor's",
            [run("new", { origintranscript: TRANSCRIPT })],
            "conductor",
        ],
        ["a run still unknown after the fetch has no conductor", [], "you"],
    ])("fetches its channel at once: %s", async (_, fetched, owner) => {
        const { model } = fakeModel([det("working")]);
        loaded({ c1: [] });
        globalStore.set(attentionAtom, [item({ key: "w", runid: "new", channelid: "c1" })]);
        runChanges.mockResolvedValue({ runids: fetched.map((r) => r.id), runs: fetched });

        stepCockpit(model);
        expect(globalStore.get(runWaitAtom("new"))).toBeNull();
        expect(runChanges).toHaveBeenCalledWith(expect.anything(), { channelid: "c1", known: {} });

        await vi.waitFor(() => expect(runChanges.mock.results[0]?.type).toBe("return"));
        await runChanges.mock.results[0].value;
        await vi.waitFor(() => {
            stepCockpit(model);
            expect(globalStore.get(runWaitAtom("new"))).toMatchObject({ owner });
        });
    });
});

describe("refreshCockpitRuns", () => {
    it("keeps a failed channel's runs and a seeded channel the list does not name", async () => {
        const { model } = fakeModel([]);
        globalStore.set(cockpitRunsAtom, {
            byChannel: { c1: [run("kept")], seeded: [run("fixture")] },
            fetchedAt: {},
            loadedAt: null,
        });
        getChannels.mockResolvedValue({ channels: [{ oid: "c1" }, { oid: "c2" }] });
        runChanges.mockImplementation(async (_c: unknown, data: { channelid: string }) => {
            if (data.channelid === "c1") throw new Error("down");
            return { runids: ["fresh"], runs: [run("fresh")] };
        });

        await refreshCockpitRuns();

        expect(globalStore.get(cockpitViewAtomFor(model)).loaded).toBe(true);
        expect(globalStore.get(hubRunCountsAtomFor(model)).live).toBe(3);
    });

    it("drops the runs the engine started for a task or a stage", async () => {
        const { model } = fakeModel([]);
        getChannels.mockResolvedValue({ channels: [{ oid: "c1" }] });
        const runs = [run("lead"), run("worker", { taskid: "t-1" }), run("verifier", { stagerole: "verifier" })];
        runChanges.mockResolvedValue({ runids: runs.map((r) => r.id), runs });

        await refreshCockpitRuns();

        expect(globalStore.get(hubRunCountsAtomFor(model)).live).toBe(1);
    });

    it("writes every channel at once, and a refresh that moved nothing keeps what readers hold", async () => {
        const { model } = fakeModel([det("working")]);
        getChannels.mockResolvedValue({ channels: [{ oid: "c1" }, { oid: "c2" }, { oid: "c3" }] });
        const c1 = run("r-c1", { origintranscript: TRANSCRIPT });
        runChanges.mockImplementation(async (_c: unknown, data: { channelid: string }) =>
            data.channelid === "c1" ? { runids: [c1.id], runs: [c1] } : { runids: [], runs: [] }
        );
        globalStore.set(attentionAtom, [item({ key: "w", runid: "r-c1", channelid: "c1" })]);
        await refreshCockpitRuns();
        stepCockpit(model);
        const readers: Atom<unknown>[] = [
            cockpitViewAtomFor(model),
            needsYouAtomFor(model),
            standingsAtomFor(model),
            tileWaitsAtomFor(model),
            hubRunCountsAtomFor(model),
        ];
        const before = readers.map((a) => globalStore.get(a));
        let writes = 0;
        const unsub = globalStore.sub(cockpitRunsAtom, () => writes++);

        runChanges.mockImplementation(async (_c: unknown, data: { channelid: string }) => ({
            runids: data.channelid === "c1" ? [c1.id] : [],
            runs: [],
        }));
        await refreshCockpitRuns();
        stepCockpit(model);
        unsub();

        expect(writes).toBe(1);
        readers.forEach((a, i) => expect(globalStore.get(a)).toBe(before[i]));
    });

    it("a channel's read that lands after a newer one of it changes nothing", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
            vi.setSystemTime(1_000_000);
            getChannels.mockResolvedValue({ channels: [{ oid: "c" }, { oid: "slow" }] });
            let releaseSlow: (v: unknown) => void;
            runChanges.mockImplementation(async (_c: unknown, data: { channelid: string }) =>
                data.channelid === "slow"
                    ? new Promise((res) => (releaseSlow = res))
                    : { runids: ["r1"], runs: [run("r1", { version: 1, status: "executing", createdts: 1 })] }
            );
            const poll = refreshCockpitRuns();
            await vi.waitFor(() => expect(runChanges).toHaveBeenCalledTimes(2));

            vi.setSystemTime(1_000_500);
            const newer = [run("r1", { version: 2, status: "done", createdts: 1 }), run("r2", { createdts: 2 })];
            runChanges.mockResolvedValue({ runids: ["r1", "r2"], runs: newer });
            await fetchChannelRuns("c");
            releaseSlow({ runids: [], runs: [] });
            await poll;

            const held = globalStore.get(cockpitRunsAtom);
            expect(held.byChannel.c.map((r) => [r.id, r.status])).toEqual([
                ["r1", "done"],
                ["r2", "executing"],
            ]);
            expect(held.fetchedAt.c).toBe(1_000_500);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe("the Hub link's counts", () => {
    it("counts live runs, and runs with a wait that is yours but not one its conductor has", () => {
        const { model, setAgents } = fakeModel([det("working")]);
        const conducted = run("conducted", { origintranscript: TRANSCRIPT });
        loaded({
            c1: [
                conducted,
                run("bare"),
                run("held", { status: "done", land: { state: "held" } } as Partial<Run>),
                run("landed", { status: "done" }),
                run("worker", { taskid: "t-1" }),
            ],
        });
        globalStore.set(attentionAtom, [
            item({ key: "w-conducted", runid: "conducted", channelid: "c1" }),
            item({ key: "w-bare", runid: "bare", channelid: "c1" }),
        ]);
        stepCockpit(model);
        const counts = hubRunCountsAtomFor(model);
        expect(globalStore.get(counts)).toEqual({ live: 3, waits: 1 });

        setAgents([det("idle")]);
        stepCockpit(model);
        expect(globalStore.get(counts)).toEqual({ live: 3, waits: 2 });
    });

    it("counts a run once however many of its waits are yours", () => {
        const { model } = fakeModel([]);
        loaded({ c1: [run("bare")] });
        globalStore.set(attentionAtom, [
            item({ key: "w1", runid: "bare", channelid: "c1" }),
            item({ key: "w2", runid: "bare", channelid: "c1", kind: "ask" }),
        ]);
        stepCockpit(model);
        expect(globalStore.get(hubRunCountsAtomFor(model)).waits).toBe(1);
    });
});

describe("dismissal", () => {
    it("moves a session to the Idle line, and undismissSession returns it at once", () => {
        const a: AgentVM = { id: "dis", name: "n", task: "", state: "working" };
        const { model, setAgents } = fakeModel([a]);
        stepCockpit(model);
        setAgents([{ ...a, state: "idle", idleSince: Date.now() - 1000 }]);
        stepCockpit(model);
        const view = cockpitViewAtomFor(model);
        expect(globalStore.get(view).sessions.map((s) => s.agent.id)).toEqual(["dis"]);

        dismissSession("dis");
        expect(globalStore.get(view).idle.map((s) => s.agent.id)).toEqual(["dis"]);
        undismissSession("dis");
        expect(globalStore.get(view).sessions.map((s) => s.agent.id)).toEqual(["dis"]);
    });
});

describe("a run lead's tile", () => {
    const LEAD = "5f0c1d2e-1a2b-4c3d-8e4f-5a6b7c8d9e01";
    const DAG = "5f0c1d2e-1a2b-4c3d-8e4f-5a6b7c8d9e02";
    const lead: AgentVM = { id: "lead", name: "lead", task: "", state: "working", runId: LEAD };
    const worker: AgentVM = { ...lead, id: "worker", runId: "w" };
    let version = 0;
    const store = (over: Partial<Run>) => {
        const obj = run(LEAD, { otype: "run", version: ++version, ...over } as Partial<Run>);
        WOS.updateWaveObject({ updatetype: "update", otype: "run", oid: LEAD, obj });
        return obj;
    };
    const lineage = (r: Run, dag?: Partial<TaskGroup>): Lineage => ({
        roles: { lead: { kind: "lead", runId: LEAD }, worker: { kind: "worker", leadRunId: LEAD, taskId: "t-1" } },
        runs: {
            [LEAD]: runInfoOf(
                LEAD,
                r,
                dag && ({ id: DAG, runid: LEAD, tasks: [], ...dag } as TaskGroup),
                undefined,
                ""
            ),
        },
    });

    it("comes and goes with the run's approvals while the run is live", () => {
        const { model, setLineage } = fakeModel([lead, worker]);
        const tiles = () => globalStore.get(cockpitViewAtomFor(model)).sessions.map((s) => s.agent.id);
        const planning = store({ autonomous: false });
        setLineage(lineage(planning));
        expect(tiles()).toEqual(["lead"]);
        expect(globalStore.get(cockpitViewAtomFor(model)).sessions[0].lead).toEqual(planning);
        store({ autonomous: true });
        expect(tiles()).toEqual([]);

        const submitted = store({ autonomous: true, dagoref: DAG });
        setLineage(lineage(submitted));
        expect(tiles()).toEqual([]);
        setLineage(lineage(submitted, { autonomous: false }));
        expect(tiles()).toEqual(["lead"]);
        setLineage(lineage(submitted, { autonomous: true }));
        expect(tiles()).toEqual([]);

        const over = store({ status: "done", dagoref: DAG });
        setLineage(lineage(over, { autonomous: false }));
        expect(tiles()).toEqual([]);
    });

    it.each([
        ["working", ["lead"]],
        ["idle", []],
    ] as const)("of a done run whose land is held, with the lead %s", (state, want) => {
        const { model, setLineage } = fakeModel([{ ...lead, state }]);
        setLineage(lineage(store({ status: "done", autonomous: false, land: { state: "held" } as RunLand })));
        expect(globalStore.get(cockpitViewAtomFor(model)).sessions.map((s) => s.agent.id)).toEqual(want);
    });

    it.each<[string, Partial<Run>, Partial<TaskGroup> | undefined, AgentStanding]>([
        ["planning on its own", { autonomous: true }, undefined, "idle"],
        ["planning, for you to approve", { autonomous: false }, undefined, "your-turn"],
        ["with a plan at work", { autonomous: true, dagoref: DAG }, { autonomous: true }, "watching"],
        ["with a plan not loaded yet", { autonomous: false, dagoref: DAG }, undefined, "watching"],
        ["of a run that is over", { status: "done", dagoref: DAG }, { status: "done" }, "idle"],
    ])("a lead at its prompt stands, %s, as its run says, and its worker idle", (_, over, dag, want) => {
        // seen at work first, so the tile is not quiet
        const { model, setAgents, setLineage } = fakeModel([lead, worker]);
        setLineage(lineage(store(over), dag));
        stepCockpit(model);
        setAgents([lead, worker].map((a) => ({ ...a, state: "idle", idleSince: Date.now() })));
        stepCockpit(model);
        expect(globalStore.get(standingsAtomFor(model))).toEqual({ lead: want, worker: "idle" });
    });
});

describe("standingsAtomFor", () => {
    it("says your turn of a session until it is dismissed, and never of an agent it started", () => {
        const helper = (state: AgentVM["state"]) => det(state, { id: "helper", parentTabId: "det" });
        const { model, setAgents } = fakeModel([det("working"), helper("working")]);
        stepCockpit(model);
        const standings = standingsAtomFor(model);
        expect(globalStore.get(standings)).toEqual({ det: "working", helper: "working" });
        setAgents([det("idle"), helper("idle")]);
        stepCockpit(model);
        expect(globalStore.get(standings)).toEqual({ det: "your-turn", helper: "idle" });
        setAgents([det("idle"), helper("asking")]);
        dismissSession("det");
        expect(globalStore.get(standings)).toEqual({ det: "idle", helper: "asking" });
    });
});

describe("a stopped agent's tile", () => {
    const tilesOf = (r: Run, role: Lineage["roles"][string] | null, state: AgentVM["state"] = "idle") => {
        const a: AgentVM = { id: "own", name: "own", task: "", state, runId: r.id };
        WOS.updateWaveObject({ updatetype: "update", otype: "run", oid: r.id, obj: r });
        const { model, setLineage } = fakeModel([a]);
        setLineage({
            roles: role ? { own: role } : {},
            runs: role ? { [r.id]: runInfoOf(r.id, r, undefined, undefined, "") } : {},
        });
        stepCockpit(model);
        return globalStore.get(cockpitViewAtomFor(model)).sessions.map((s) => s.agent.id);
    };
    const id = (n: number) => `5f0c1d2e-1a2b-4c3d-8e4f-5a6b7c8d9e1${n}`;
    const obj = (n: number, over: Partial<Run>) => run(id(n), { otype: "run", ...over } as Partial<Run>);
    const down = (returning: boolean) => ({ ts: 1, state: "exited", returning });
    const failed = { status: "blocked", phases: [{ state: "failed" }] as RunPhase[] };

    it.each<[string, Run, boolean, string[]]>([
        ["an autonomous lead that is down", obj(0, { autonomous: true, leaddown: down(false) }), true, ["own"]],
        ["an autonomous lead Arc is restarting", obj(1, { autonomous: true, leaddown: down(true) }), true, []],
        ["a stopped quick worker, idle at first sight", obj(2, failed), false, ["own"]],
        ["a live quick worker", obj(3, { phases: [{ state: "running" }] as RunPhase[] }), false, []],
        ["a quick worker whose run is cancelled", obj(4, { ...failed, status: "cancelled" }), false, []],
        ["a stopped stage session", obj(5, { ...failed, stagerole: "judge" }), false, []],
    ])("%s", (_, r, leads, want) => {
        expect(tilesOf(r, leads ? { kind: "lead", runId: r.id } : null)).toEqual(want);
    });
});

describe("a conductor's tile", () => {
    const auto = [{ oref: "effort:e1", title: "Conductor mode", autonomy: { state: "auto", conductor: "tab:con" } }];

    it("has the waits of its initiative's runs for 5 minutes while it is idle, then reads Your turn", () => {
        globalStore.set(devMockEffortsAtom, auto as EffortSummary[]);
        const { model } = fakeModel([{ ...det("idle"), id: "con", transcriptPath: "C:\t\fresh.jsonl" }]);
        loaded({ c1: [run("r1", { conductoreffort: "e1", origintranscript: TRANSCRIPT })] });
        globalStore.set(attentionAtom, [item({ key: "w", runid: "r1", channelid: "c1", waitingsince: 42 })]);
        const tile = () => globalStore.get(cockpitViewAtomFor(model)).sessions[0]?.state;
        const start = Date.now();
        stepCockpit(model, start);
        expect(globalStore.get(runWaitAtom("r1"))).toMatchObject({ owner: "conductor", minutesLeft: 5, since: 42 });
        expect(tile()).toBe("watching");
        stepCockpit(model, start + 5 * 60_000);
        expect(tile()).toBe("turn");
    });

    it("counts the agents it started that are at work, and leaves the board only when dismissed", () => {
        globalStore.set(devMockEffortsAtom, auto as EffortSummary[]);
        const helper = (id: string, over: Partial<AgentVM>) => ({ ...det("working"), id, parentTabId: "con", ...over });
        const { model } = fakeModel([
            { ...det("idle"), id: "con" },
            helper("h1", {}),
            helper("h2", { state: "idle" }),
            helper("h3", { stopped: true }),
        ]);
        stepCockpit(model);
        const view = cockpitViewAtomFor(model);
        expect(globalStore.get(view).sessions).toMatchObject([{ helpers: 1, state: "working" }]);
        dismissSession("con");
        expect(globalStore.get(view).idle.map((s) => s.agent.id)).toEqual(["con"]);
    });
});
