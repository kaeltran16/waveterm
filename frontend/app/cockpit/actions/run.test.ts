// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { RpcApi } from "@/app/store/wshclientapi";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import type { Lineage, RunInfo } from "@/app/view/agents/runlineage";
import { atom, createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/view/jarvis/openref", () => ({ openTarget: vi.fn(), openBoardAsk: vi.fn() }));

import { openBoardAsk, openTarget } from "@/app/view/jarvis/openref";
import { allRunsAtom } from "../palette-data";
import { buildRunThing, RUN_KIND, type RunThing } from "./run";

function phase(over: Partial<RunPhase> = {}): RunPhase {
    return { kind: "execute", state: "pending", ...over };
}
function run(over: Partial<Run> = {}): Run {
    return {
        otype: "run",
        oid: "r1",
        version: 1,
        meta: {},
        id: "r1",
        goal: "Ship auth",
        workspaceid: "w1",
        projectpath: "/p",
        status: "executing",
        phases: [phase({ state: "running", workerorefs: ["tab:lead"] })],
        createdts: 1,
        ...over,
    };
}
function agent(id: string, over: Partial<AgentVM> = {}): AgentVM {
    return { id, name: id, task: "", state: "working", blockId: `b-${id}`, project: "arc", ...over } as AgentVM;
}
function info(over: Partial<RunInfo> = {}): RunInfo {
    return {
        runId: "r1",
        channelId: "c1",
        title: "Ship auth",
        project: "arc",
        dag: { oid: "D", runid: "r1", parallelism: 3, status: "running", tasks: [] } as TaskGroup,
        ...over,
    };
}
function lineage(runInfo?: RunInfo, roles: Lineage["roles"] = {}): Lineage {
    return { roles, runs: runInfo ? { [runInfo.runId]: runInfo } : {} };
}

const orchestrator = (over: Partial<Run> = {}) => run({ mode: "orchestrator", dagoref: "D", ...over });
const lead = agent("lead", { runId: "r1" });

function thing(r: Run, agents: AgentVM[] = [lead], lin: Lineage = lineage(), extra = {}): RunThing {
    return buildRunThing({ channelId: "c1", run: r }, agents, lin, extra);
}
function applies(id: string, t: RunThing): boolean {
    const action = RUN_KIND.actions.find((a) => a.id === id);
    if (action == null) {
        throw new Error(`no action ${id}`);
    }
    return action.applies(t);
}
function options(id: string, t: RunThing) {
    const input = RUN_KIND.actions.find((a) => a.id === id)?.input;
    return input?.kind === "pick" ? input.options(t) : [];
}

describe("buildRunThing", () => {
    it("counts every live worker a cancel would stop, DAG task workers included", () => {
        const worker = agent("w1");
        const lin = lineage(info(), { w1: { kind: "worker", leadRunId: "r1", taskId: "t1" } });
        const t = thing(orchestrator(), [lead, worker, agent("idle", { state: "idle" })], lin);
        expect(t.liveCount).toBe(2);
        expect(t.info?.runId).toBe("r1");
    });
});

describe("RUN_KIND.entries", () => {
    it("lists every project's runs keyed run:<id> with the goal as title", () => {
        const store = createStore();
        store.set(allRunsAtom, [
            { channelId: "c1", run: run() },
            { channelId: "c2", run: run({ id: "r2", oid: "r2", goal: "" }) },
        ]);
        const model = { agentsAtom: atom([lead]), lineageAtom: atom(lineage()) } as unknown as AgentsViewModel;
        const entries = RUN_KIND.entries(store.get, model);
        expect(entries.map((e) => [e.key, e.title])).toEqual([
            ["run:r1", "Ship auth"],
            ["run:r2", "(untitled run)"],
        ]);
        expect(entries[1].thing.channelId).toBe("c2");
    });
});

describe("run actions", () => {
    it("open in Hub always applies", () => {
        expect(applies("run:open", thing(run({ status: "done" }), []))).toBe(true);
    });

    // the run object always carries its dag; the lineage holds only rostered runs, so a finished run has none
    it("the DAG opens for any run that has a dag, rostered or not", () => {
        expect(applies("run:dag", thing(orchestrator(), [lead], lineage(info())))).toBe(true);
        expect(applies("run:dag", thing(orchestrator({ status: "done" }), []))).toBe(true);
        expect(applies("run:dag", thing(run({ dagoref: undefined }), [lead], lineage(info())))).toBe(false);
    });

    it("the DAG opens through the dag's own address", async () => {
        const model = {} as AgentsViewModel;
        await RUN_KIND.actions
            .find((a) => a.id === "run:dag")!
            .run(thing(orchestrator({ status: "done" }), []), {
                model,
            } as never);
        expect(openTarget).toHaveBeenCalledWith(model, { kind: "dag", dagId: "D" });
    });

    it("the diff opens where the run sheet offers it: a done run's parsed report or sealed evidence", () => {
        const evidence = { addtotal: 1, deltotal: 0 } as RunEvidence;
        expect(applies("run:diff", thing(run({ status: "done", evidence })))).toBe(true);
        expect(applies("run:diff", thing(run({ status: "done" })))).toBe(false);
        expect(applies("run:diff", thing(run({ evidence })))).toBe(false);
    });

    it("the lead's terminal opens for a live orchestrator's lead", () => {
        expect(applies("run:lead-terminal", thing(orchestrator()))).toBe(true);
        expect(applies("run:lead-terminal", thing(orchestrator({ status: "done" })))).toBe(false);
        expect(applies("run:lead-terminal", thing(run()))).toBe(false);
    });

    it("the lead takes a message while a live lead has a terminal", () => {
        expect(applies("run:message", thing(orchestrator()))).toBe(true);
        expect(applies("run:message", thing(orchestrator({ status: "cancelled" })))).toBe(false);
        expect(applies("run:message", thing(orchestrator(), [agent("lead", { blockId: "" })]))).toBe(false);
    });

    // the roster moved between the palette opening and the send: the error names the lead as the run does
    it("a message that does not land names a dag'd run's lead by its plan title", async () => {
        const t = { ...thing(orchestrator(), [lead], lineage(info({ title: "Plan title" }))), agents: [] };
        const message = RUN_KIND.actions.find((a) => a.id === "run:message")!;
        await expect(message.run(t, {} as never, "hello")).rejects.toThrow(
            "Plan title is no longer live — nothing was sent."
        );
    });

    it("workers at once adjusts an unfinished engine run", () => {
        const lin = lineage(info());
        expect(applies("run:workers", thing(orchestrator(), [lead], lin))).toBe(true);
        const finished = lineage(info({ dag: { ...info().dag, status: "done" } }));
        expect(applies("run:workers", thing(orchestrator(), [lead], finished))).toBe(false);
        expect(applies("run:workers", thing(orchestrator()))).toBe(false);
        expect(options("run:workers", thing(orchestrator(), [lead], lin)).map((o) => o.value)).toEqual([
            "1",
            "2",
            "3",
            "4",
            "5",
            "6",
            "7",
            "8",
        ]);
    });

    describe("go autonomous", () => {
        const engine = (over: Partial<Run> = {}) => orchestrator({ orchestration: "engine", ...over });
        const routes = {
            workerroute: { runtime: "claude", model: "sonnet" },
            reviewerroute: { runtime: "pi", model: "opus" },
        };
        const autonomous = RUN_KIND.actions.find((a) => a.id === "run:autonomous");
        const row = (t: RunThing) => ({
            title: autonomous.title(t),
            verb: autonomous.verb(t),
            status: autonomous.status(t),
            echo: autonomous.echo(t),
        });

        it("sits in Steer right after workers at once", () => {
            const steer = RUN_KIND.actions.filter((a) => a.group === "steer").map((a) => a.id);
            expect(steer.indexOf("run:autonomous")).toBe(steer.indexOf("run:workers") + 1);
            expect(autonomous.label).toBe("Go autonomous");
        });

        it("applies to an editable engine run before its dag and after", () => {
            const pending = engine({ dagoref: undefined });
            expect(applies("run:autonomous", thing(pending))).toBe(true);
            expect(applies("run:autonomous", thing(engine(), [lead], lineage(info())))).toBe(true);
        });

        it("does not apply to a quick, done, cancelled or adaptive run, or one whose dag has not loaded", () => {
            expect(applies("run:autonomous", thing(run({ orchestration: "engine" })))).toBe(false);
            expect(applies("run:autonomous", thing(engine({ status: "done" }), [lead], lineage(info())))).toBe(false);
            expect(applies("run:autonomous", thing(engine({ status: "cancelled" }), [lead], lineage(info())))).toBe(
                false
            );
            expect(applies("run:autonomous", thing(orchestrator(), [lead], lineage(info())))).toBe(false);
            expect(applies("run:autonomous", thing(engine()))).toBe(false);
        });

        it("offers going autonomous while the run asks you", () => {
            expect(row(thing(engine({ dagoref: undefined })))).toEqual({
                title: "Go autonomous",
                verb: "Go",
                status: { label: "asks you", tone: "muted" },
                echo: "The lead answers everything from now on.",
            });
        });

        it("names the lead question it hands back", () => {
            const asking = agent("lead", {
                runId: "r1",
                state: "asking",
                ask: { questions: [{ question: "Proceed with the plan?", header: "Plan review" }] },
            });
            expect(autonomous.echo(thing(engine({ dagoref: undefined }), [asking]))).toBe(
                "The lead answers everything from now on, starting with the Plan review it is waiting on."
            );
        });

        it("offers asking again once the group is autonomous", () => {
            const lin = lineage(info({ dag: { ...info().dag, autonomous: true } }));
            expect(row(thing(engine(), [lead], lin))).toEqual({
                title: "Ask me again",
                verb: "Ask me",
                status: { label: "autonomous", tone: "accent" },
                echo: "The lead asks you again from its next decision. Calls it already made stand.",
            });
        });

        it("flips the setting, sends the routes as they stand and leaves the width alone", async () => {
            const save = vi.spyOn(RpcApi, "SetRunSettingsCommand").mockResolvedValue(undefined);
            const base = { channelid: "c1", runid: "r1", reviewerpicks: false, ...routes };
            await autonomous.run(thing(engine({ dagoref: undefined, parallelism: 2, ...routes })), { model: null });
            expect(save.mock.lastCall[1]).toEqual({ ...base, autonomous: true });
            const lin = lineage(info({ dag: { ...info().dag, ...routes, autonomous: true } }));
            await autonomous.run(thing(engine(), [lead], lin), { model: null });
            expect(save.mock.lastCall[1]).toEqual({ ...base, autonomous: false });
            save.mockRestore();
        });
    });

    it("relaunch applies exactly when it is the stopped lead's way back", () => {
        const leaddown = { ts: 10, state: "exited" };
        expect(applies("run:relaunch", thing(orchestrator({ leaddown })))).toBe(true);
        expect(applies("run:relaunch", thing(orchestrator({ leaddown: { ...leaddown, returning: true } })))).toBe(
            false
        );
        expect(applies("run:relaunch", thing(orchestrator({ leaddown, status: "done" })))).toBe(false);
        expect(applies("run:relaunch", thing(orchestrator()))).toBe(false);
    });

    // the command spawns a process, which outlasts the default 5 s RPC budget
    it("relaunch addresses the run's lead and waits up to a minute", async () => {
        const send = vi.spyOn(RpcApi, "DagActionCommand").mockResolvedValueOnce(undefined);
        await RUN_KIND.actions.find((a) => a.id === "run:relaunch").run(thing(orchestrator()), { model: null });
        expect(send.mock.lastCall.slice(1)).toEqual([
            { channelid: "c1", runid: "r1", taskid: "", action: "relaunch-lead" },
            { timeout: 60_000 },
        ]);
        send.mockRestore();
    });

    it("a refused relaunch or workers change rejects, so the palette shows it for runs off the grid", async () => {
        const action = (id: string) => RUN_KIND.actions.find((a) => a.id === id);
        vi.spyOn(RpcApi, "DagActionCommand").mockRejectedValueOnce(new Error("lead is live"));
        await expect(action("run:relaunch").run(thing(orchestrator()), { model: null }, undefined)).rejects.toThrow(
            /lead is live/
        );
        vi.spyOn(RpcApi, "SetRunSettingsCommand").mockRejectedValueOnce(new Error("run finished"));
        const lin = lineage(info());
        await expect(
            action("run:workers").run(thing(orchestrator(), [lead], lin), { model: null }, "2")
        ).rejects.toThrow(/run finished/);
    });

    it("stop a worker lists a cancelled run's survivors", () => {
        const cancelled = orchestrator({ status: "cancelled" });
        expect(applies("run:stop-worker", thing(cancelled))).toBe(true);
        expect(options("run:stop-worker", thing(cancelled))).toEqual([{ value: "lead", label: "lead" }]);
        expect(applies("run:stop-worker", thing(orchestrator()))).toBe(false);
        expect(applies("run:stop-worker", thing(cancelled, [agent("lead", { state: "idle" })]))).toBe(false);
    });

    it("cancel applies to a live run not already cancelling", () => {
        expect(applies("run:cancel", thing(run()))).toBe(true);
        expect(applies("run:cancel", thing(run({ status: "done" })))).toBe(false);
        expect(applies("run:cancel", thing(run(), [lead], lineage(), { cancelling: true }))).toBe(false);
    });

    it("resume applies only to a failed phase with a session to reopen", () => {
        const failed = run({
            sessionid: "s1",
            runtime: "claude",
            phases: [phase({ state: "failed", workerorefs: ["tab:lead"] })],
        });
        expect(applies("run:resume", thing(failed))).toBe(true);
        expect(applies("run:resume", thing({ ...failed, sessionid: "" }))).toBe(false);
        expect(applies("run:resume", thing({ ...failed, dagoref: "D" }))).toBe(false);
        expect(applies("run:resume", thing(run()))).toBe(false);
    });

    it("ending the final stage applies while it runs", () => {
        const final = lineage(info({ dag: { ...info().dag, final: { state: "verifying" } as FinalStage } }));
        expect(applies("run:end-final-unverified", thing(orchestrator(), [lead], final))).toBe(true);
        expect(applies("run:end-final-failed", thing(orchestrator(), [lead], final))).toBe(true);
        expect(applies("run:end-final-unverified", thing(orchestrator(), [lead], lineage(info())))).toBe(false);
        const cancelled = lineage(
            info({ dag: { ...info().dag, status: "cancelled", final: { state: "verifying" } as FinalStage } })
        );
        expect(applies("run:end-final-failed", thing(orchestrator(), [lead], cancelled))).toBe(false);
    });

    it("rerunning the final stage applies once it failed", () => {
        const failed = lineage(
            info({ dag: { ...info().dag, status: "blocked", final: { state: "failed" } as FinalStage } })
        );
        expect(applies("run:rerun-final", thing(orchestrator(), [lead], failed))).toBe(true);
        const running = lineage(info({ dag: { ...info().dag, final: { state: "verifying" } as FinalStage } }));
        expect(applies("run:rerun-final", thing(orchestrator(), [lead], running))).toBe(false);
        expect(applies("run:rerun-final", thing(orchestrator(), [lead], lineage(info())))).toBe(false);
    });

    it("refuses to end the final stage without a reason", async () => {
        const action = RUN_KIND.actions.find((a) => a.id === "run:end-final-failed");
        await expect(action.run(thing(orchestrator()), { model: null }, "  ")).rejects.toThrow(/reason/);
    });
});

describe("run Ask a board about this…", () => {
    const ask = RUN_KIND.actions.find((a) => a.id === "run:ask-board")!;
    it("is listed under Open for any run", () => {
        expect(ask.label).toBe("Ask a board about this…");
        expect(ask.group).toBe("open");
        expect(applies("run:ask-board", thing(run({ status: "done" }), []))).toBe(true);
    });
    it("asks in the run's own project, titled by its id's first 8", () => {
        const t = thing(run({ id: "690cc20a-1234-5678" }));
        const model = {} as AgentsViewModel;
        void ask.run(t, { model });
        expect(openBoardAsk).toHaveBeenCalledWith(model, "c1", {
            kind: "run",
            ref: "690cc20a-1234-5678",
            channelid: "c1",
            title: "run 690cc20a",
        });
    });
});
