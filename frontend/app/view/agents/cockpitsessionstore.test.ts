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
    navBadgesAtomFor,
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
import { shellTasksByIdAtom } from "./shelltasksstore";
import type { AgentStanding } from "./statuswords";

const TRANSCRIPT = "C:\\t\\det.jsonl";
const run = (id: string, over: Partial<Run> = {}): Run =>
    ({ oid: id, id, version: 1, status: "executing", createdts: Date.now(), ...over }) as Run;
const item = (over: Partial<AttentionItem>): AttentionItem =>
    ({
        kind: "run-land-held",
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
        const wait = item({ key: "run-land-held:r1", runid: "r1", channelid: "c1" });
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

    it("in a conducted run, holds each agent's prompt and a land only the checkout holds at once, and never what the lead has", () => {
        const { model } = fakeModel([det("working")]);
        loaded({ c1: ["r1", "r2", "r3"].map((id) => run(id, { origintranscript: TRANSCRIPT })) });
        const prompts = ["agent-permission", "agent-trust", "agent-dialog"].map((kind) =>
            item({ kind, key: `${kind}:block:b-${kind}`, runid: "r1", channelid: "c1", oref: `tab:${kind}` })
        );
        const leads = item({ ...BLOCK, runid: "r2", leadhas: true });
        const held = item({ key: "run-land-held:r3", runid: "r3", channelid: "c1", checkout: true });
        globalStore.set(attentionAtom, [leads, held, ...prompts]);
        stepCockpit(model);
        // it came from no conductor, so it says no reason
        expect(globalStore.get(needsYouAtomFor(model))).toEqual([held, ...prompts]);
        expect(globalStore.get(runWaitAtom("r1"))).toMatchObject({ owner: "you", item: prompts[0] });
        expect(globalStore.get(runWaitAtom("r2"))).toMatchObject({ owner: "lead", item: leads });
        expect(globalStore.get(hubRunCountsAtomFor(model)).waits).toBe(2);
    });

    const BLOCK = { kind: "dag-blocked", key: "dag-blocked:d1", runid: "r1", channelid: "c1" };
    const FIVE_MIN = 5 * 60_000;

    it("gives what the lead has to you once the lead sat idle for five minutes, and never to the conductor", () => {
        const lead = det("working", { id: "lead", transcriptPath: "C:\\t\\lead.jsonl" });
        const { model, setAgents, setLineage } = fakeModel([det("working"), lead]);
        setLineage({ ...NO_LINEAGE, roles: { lead: { kind: "lead", runId: "r1" } } });
        loaded({ c1: [run("r1", { origintranscript: TRANSCRIPT })] });
        globalStore.set(attentionAtom, [item({ ...BLOCK, leadhas: true, why: "The lead was woken." })]);
        const wait = () => globalStore.get(runWaitAtom("r1"));
        const start = Date.now();
        stepCockpit(model, start);
        stepCockpit(model, start + 2 * FIVE_MIN);
        expect(wait()).toMatchObject({ owner: "lead", minutesLeft: null });

        setAgents([det("working"), { ...lead, state: "idle" }]);
        stepCockpit(model, start + 2 * FIVE_MIN);
        expect(wait()).toMatchObject({ owner: "lead", minutesLeft: 5 });
        expect(globalStore.get(needsYouAtomFor(model))).toEqual([]);

        stepCockpit(model, start + 3 * FIVE_MIN);
        expect(wait()).toMatchObject({ owner: "you", why: "lead" });
        expect(globalStore.get(needsYouAtomFor(model))).toMatchObject([
            {
                key: BLOCK.key,
                escalated: "Its lead didn't pick it up within 5 min.",
                why: "The lead sat idle for 5 min. The lead was woken.",
            },
        ]);
    });

    describe("in a run whose conductor is watching", () => {
        const conducted = { origintranscript: TRANSCRIPT };
        const leadDown = run("r1", { ...conducted, leaddown: { ts: 1, state: "exited" } });
        const stopped = item({ kind: "run-stopped", key: "run-stopped:r1", runid: "r1", channelid: "c1" });
        const MINUTE = FIVE_MIN / 5;
        // an idle conductor with a job running
        const watching = () => {
            globalStore.set(shellTasksByIdAtom, { det: [{ id: "m", kind: "monitor", description: "wait" }] });
            return fakeModel([det("idle")]).model;
        };
        afterEach(() => globalStore.set(shellTasksByIdAtom, {}));

        it("starts the conductor's five minutes when a block leaves the lead for it, not before", () => {
            const model = watching();
            loaded({ c1: [run("r1", conducted)] });
            const start = Date.now();
            // the lead is not in the roster, so its own clock runs
            globalStore.set(attentionAtom, [item({ ...BLOCK, leadhas: true })]);
            stepCockpit(model, start);
            stepCockpit(model, start + 4 * MINUTE);
            expect(globalStore.get(runWaitAtom("r1"))).toMatchObject({ owner: "lead", minutesLeft: 1 });

            loaded({ c1: [leadDown] });
            globalStore.set(attentionAtom, [item(BLOCK)]);
            stepCockpit(model, start + 4 * MINUTE);
            expect(globalStore.get(runWaitAtom("r1"))).toMatchObject({ owner: "conductor", minutesLeft: 5 });
        });

        it("gives both of a stopped lead's items one owner, however much later its dag blocked", () => {
            const model = watching();
            loaded({ c1: [leadDown] });
            const keys = () => globalStore.get(needsYouAtomFor(model)).map((i) => i.key);
            const start = Date.now();
            globalStore.set(attentionAtom, [stopped]);
            stepCockpit(model, start);
            stepCockpit(model, start + 4 * MINUTE);
            globalStore.set(attentionAtom, [stopped, item(BLOCK)]);
            stepCockpit(model, start + 4 * MINUTE);
            expect(globalStore.get(runWaitAtom("r1"))).toMatchObject({ owner: "conductor", minutesLeft: 1 });
            expect(keys()).toEqual([]);

            stepCockpit(model, start + FIVE_MIN);
            expect(keys()).toEqual([stopped.key, BLOCK.key]);
        });
    });

    it("gives a block the lead handed over to you past a working conductor, once the run was read again", async () => {
        const { model } = fakeModel([det("working")]);
        const r1 = run("r1", { origintranscript: TRANSCRIPT });
        loaded({ c1: [r1] });
        runChanges.mockResolvedValue({ runids: ["r1"], runs: [] });
        globalStore.set(attentionAtom, [item(BLOCK)]);
        stepCockpit(model);
        // the run it holds could predate its lead's exit, so nobody is named yet
        expect(globalStore.get(runWaitAtom("r1"))).toBeNull();
        await vi.waitFor(() => {
            stepCockpit(model);
            expect(globalStore.get(runWaitAtom("r1"))).toMatchObject({ owner: "you", why: "handed" });
        });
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

    it("dates a brainstorm's wait from when its agent stopped", () => {
        const { model } = fakeModel([asker], [{ ...asker, idleSince: 1234 }]);
        globalStore.set(brainstormsAtom, { det: brainstorm });
        expect(globalStore.get(needsYouAtomFor(model))).toMatchObject([{ kind: "brainstorm", waitingsince: 1234 }]);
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

describe("tileWaitsAtomFor, and the nav badges it splits the list by", () => {
    const at = (kind: string, over: Partial<AttentionItem>) => item({ kind, key: `${kind}:x`, ...over });
    it.each<[string, AttentionItem, boolean]>([
        ["its own question", at("ask", { askoref: "block:b-own" }), true],
        ["its own prompt", at("agent-permission", { oref: "tab:det" }), true],
        ["the question of an agent it started", at("ask", { askoref: "block:b-helper" }), true],
        ["the prompt of an agent that one started", at("agent-dialog", { oref: "tab:deep" }), true],
        ["its initiative's check-in", at("initiative-checkin", { effortoid: "e1" }), true],
        ["another initiative's check-in", at("initiative-checkin", { effortoid: "e2" }), false],
        ["its initiative's review", at("initiative-review", { effortoid: "e1" }), false],
        ["a blocked chunk of its initiative", at("chunk-blocked", { effortoid: "e1", chunklabel: "a" }), false],
        ["a run's question", at("ask", { askoref: "block:b-worker", runid: "r1", channelid: "c1" }), false],
        ["a held land", at("run-land-held", { runid: "r1", channelid: "c1" }), false],
        ["the trust prompt of an agent not in the roster", at("agent-trust", { oref: "tab:new" }), false],
    ])("%s", (_, it_, onTile) => {
        const initiatives = [{ oref: "effort:e1", title: "E", autonomy: { state: "auto", conductor: "tab:det" } }];
        globalStore.set(devMockEffortsAtom, initiatives as EffortSummary[]);
        const { model } = fakeModel([
            det("working", { blockId: "b-own" }),
            det("working", { id: "helper", blockId: "b-helper", parentTabId: "det" }),
            det("working", { id: "deep", blockId: "b-deep", parentTabId: "helper" }),
            det("working", { id: "worker", blockId: "b-worker", runId: "w" }),
        ]);
        loaded({ c1: [run("r1")] });
        globalStore.set(attentionAtom, [it_]);
        stepCockpit(model);
        const list = globalStore.get(needsYouAtomFor(model));
        expect(list.map((i) => i.key)).toEqual([it_.key]);
        expect(globalStore.get(tileWaitsAtomFor(model))).toEqual(onTile ? { det: list } : {});
        expect(globalStore.get(navBadgesAtomFor(model))).toEqual(
            onTile ? { cockpit: 1, hub: 0 } : { cockpit: 0, hub: 1 }
        );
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
    const EIGHT_DAYS = 8 * 24 * 60 * 60_000;
    it("counts live runs as Hub does, and runs with a wait that is yours but not one its conductor has", () => {
        const { model, setAgents } = fakeModel([det("working")]);
        const conducted = run("conducted", { origintranscript: TRANSCRIPT });
        loaded({
            c1: [
                conducted,
                run("bare"),
                run("held", { status: "done", land: { state: "held" } } as Partial<Run>),
                run("landed", { status: "done" }),
                run("worker", { taskid: "t-1" }),
                run("quiet", { createdts: Date.now() - EIGHT_DAYS }),
                run("quiet-asks", { createdts: Date.now() - EIGHT_DAYS }),
            ],
        });
        globalStore.set(attentionAtom, [
            item({ key: "w-conducted", runid: "conducted", channelid: "c1" }),
            item({ key: "w-bare", runid: "bare", channelid: "c1" }),
            item({ key: "w-quiet", runid: "quiet-asks", channelid: "c1" }),
        ]);
        stepCockpit(model);
        const counts = hubRunCountsAtomFor(model);
        expect(globalStore.get(counts)).toEqual({ live: 4, waits: 2 });

        setAgents([det("idle")]);
        stepCockpit(model);
        expect(globalStore.get(counts)).toEqual({ live: 4, waits: 3 });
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

    const exited = { ts: 1, state: "exited" };
    // the list as the last poll left it: holding the run's stop
    const stopListed = true;
    it.each<[string, Partial<Run>, Partial<TaskGroup> | undefined, AgentStanding, boolean?]>([
        ["planning on its own", { autonomous: true }, undefined, "idle"],
        ["planning, for you to approve", { autonomous: false }, undefined, "your-turn"],
        ["with a plan at work", { autonomous: true, dagoref: DAG }, { autonomous: true }, "watching"],
        ["with a plan not loaded yet", { autonomous: false, dagoref: DAG }, undefined, "watching"],
        ["of a run that is over", { status: "done", dagoref: DAG }, { status: "done" }, "idle"],
        ["stopped, with a plan", { dagoref: DAG, leaddown: exited }, { autonomous: false }, "your-turn", stopListed],
        ["back from a stop the list still holds", { dagoref: DAG }, { autonomous: false }, "watching", stopListed],
    ])("a lead at its prompt stands, %s, as its run says, and its worker idle", (_, over, dag, want, listed) => {
        // seen at work first, so the tile is not quiet
        const { model, setAgents, setLineage } = fakeModel([lead, worker]);
        const r = store(over);
        setLineage(lineage(r, dag));
        if (listed) {
            loaded({ c1: [r] });
            globalStore.set(attentionAtom, [
                item({ kind: "run-stopped", key: `run-stopped:${LEAD}`, runid: LEAD, channelid: "c1" }),
            ]);
        }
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

describe("a tile whose agent's worker waits on you", () => {
    it("reads asking over a dismissal, says which worker asks what, and goes back once it is answered", () => {
        const worker = (state: AgentVM["state"]) =>
            det(state, { id: "w1", name: "Scout", blockId: "b-w1", parentTabId: "det" });
        const { model, setAgents } = fakeModel([det("working"), worker("working")]);
        stepCockpit(model);
        setAgents([det("idle"), worker("asking")]);
        dismissSession("det");
        const ask = item({ kind: "ask", key: "ask:block:b-w1", askoref: "block:b-w1", text: "Round up?" });
        globalStore.set(attentionAtom, [ask]);
        stepCockpit(model);
        const view = () => globalStore.get(cockpitViewAtomFor(model));
        expect(view().sessions).toMatchObject([
            { state: "asks", asks: { worker: { agentId: "w1", name: "Scout", text: "Round up?", more: 0 } } },
        ]);
        expect(globalStore.get(standingsAtomFor(model))).toEqual({ det: "asking", w1: "asking" });
        globalStore.set(attentionAtom, []);
        setAgents([det("idle"), worker("working")]);
        stepCockpit(model);
        expect(view().sessions.map((s) => [s.state, s.asks])).toEqual([["turn", undefined]]);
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

    it("never reads Your turn for a run of its that landed unverified, which is yours to acknowledge at once", () => {
        globalStore.set(devMockEffortsAtom, auto as EffortSummary[]);
        const { model } = fakeModel([{ ...det("idle"), id: "con" }]);
        loaded({ c1: [run("r1", { status: "done", conductoreffort: "e1" })] });
        const ack = item({ kind: "run-unverified", key: "run-unverified:r1", runid: "r1", action: "Acknowledge" });
        globalStore.set(attentionAtom, [ack]);
        const start = Date.now();
        stepCockpit(model, start);
        stepCockpit(model, start + 5 * 60_000);
        expect(globalStore.get(cockpitViewAtomFor(model)).sessions[0]?.state).toBe("watching");
        expect(globalStore.get(runWaitAtom("r1"))).toBeNull();
        expect(globalStore.get(needsYouAtomFor(model)).map((i) => i.key)).toEqual([ack.key]);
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
