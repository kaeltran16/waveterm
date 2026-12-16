// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { describe, expect, it } from "vitest";
import { initiativeWaits, waitsText, type InitiativeWait } from "./initiativewaits";

const run = (id: string, over: Partial<Run> = {}): Run =>
    ({ oid: id, id, goal: `Goal of ${id}`, status: "executing", createdts: 1, conductoreffort: "e1", ...over }) as Run;
const agent = (id: string, over: Partial<AgentVM> = {}): AgentVM => ({
    id,
    name: `Bench: ${id}`,
    task: "",
    state: "working",
    initiativeId: "e1",
    ...over,
});
const job = (oid: string, over: Partial<Job> = {}): Job =>
    ({ oid, effortoid: "e1", chunk: `chunk of ${oid}`, startedts: 1, ...over }) as Job;

const waits = (i: { conductor?: string; runs?: Run[]; agents?: AgentVM[]; jobs?: Job[] }) =>
    initiativeWaits({ effortOid: "e1", runs: [], agents: [], jobs: [], ...i });
const ids = (i: Parameters<typeof waits>[0]) => waits(i).map((w) => w.id);

describe("initiativeWaits", () => {
    it("lists live runs, then workers, then running chunk jobs, oldest first in each", () => {
        expect(
            waits({
                jobs: [job("j2", { startedts: 5 }), job("j1", { startedts: 3 })],
                agents: [agent("w1"), agent("w2")],
                runs: [run("r2", { createdts: 9 }), run("r1", { createdts: 4, title: "Fix pager" })],
            })
        ).toEqual([
            { kind: "run", id: "r1", name: "Fix pager" },
            { kind: "run", id: "r2", name: "Goal of r2" },
            { kind: "worker", id: "w1", name: "Bench: w1" },
            { kind: "worker", id: "w2", name: "Bench: w2" },
            { kind: "job", id: "j1", name: "chunk of j1" },
            { kind: "job", id: "j2", name: "chunk of j2" },
        ]);
    });

    it.each<[string, Partial<Run>, boolean]>([
        ["planning", { status: "planning" }, true],
        ["waiting on a review", { status: "awaiting-review" }, true],
        ["done, its land still going", { status: "done", land: { state: "pending" } }, true],
        [
            "of the initiative by its chunk alone",
            { conductoreffort: undefined, effortref: { effortoid: "e1", chunklabel: "a" } },
            true,
        ],
        ["held on whoever started it", { status: "blocked" }, false],
        ["done, its land held", { status: "done", land: { state: "held" } }, false],
        ["landed", { status: "done", land: { state: "landed" } }, false],
        ["cancelled", { status: "cancelled" }, false],
        ["of another initiative", { conductoreffort: "e2" }, false],
    ])("a run %s", (_name, over, waited) => {
        expect(ids({ runs: [run("r1", over)] })).toEqual(waited ? ["r1"] : []);
    });

    it.each<[string, Partial<AgentVM>, string | undefined, boolean]>([
        ["stamped, whatever tab started it", { parentTabId: "gone" }, undefined, true],
        ["of before the stamp, under the conductor", { initiativeId: undefined, parentTabId: "con" }, "tab:con", true],
        [
            "of before the stamp, its conductor closed",
            { initiativeId: undefined, parentTabId: "con" },
            undefined,
            false,
        ],
        ["of an agent that is no conductor", { initiativeId: undefined, parentTabId: "other" }, "tab:con", false],
        ["of another initiative", { initiativeId: "e2" }, undefined, false],
        ["stopped", { stopped: true }, undefined, false],
    ])("a worker %s", (_name, over, conductor, waited) => {
        expect(ids({ agents: [agent("w1", over)], conductor })).toEqual(waited ? ["w1"] : []);
    });

    it.each<[string, Partial<Job>, boolean]>([
        ["naming the initiative by its oref", { effortoid: "effort:e1" }, true],
        ["ended", { end: "exit" }, false],
        ["on no chunk", { chunk: undefined }, false],
        ["of another initiative", { effortoid: "e2" }, false],
    ])("a job %s", (_name, over, waited) => {
        expect(ids({ jobs: [job("j1", over)] })).toEqual(waited ? ["j1"] : []);
    });
});

describe("waitsText", () => {
    const RUN: InitiativeWait = { kind: "run", id: "r1", name: "Fix pager" };
    const WORKER: InitiativeWait = { kind: "worker", id: "w1", name: "Bench: worker" };
    it.each<[InitiativeWait[], string]>([
        [[], ""],
        [[RUN], "run “Fix pager”"],
        [[WORKER, RUN, RUN], "worker “Bench: worker” and 2 more"],
    ])("%j", (list, text) => {
        expect(waitsText(list)).toBe(text);
    });
});
