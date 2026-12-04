// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { describe, expect, it } from "vitest";
import { runSteerLead } from "./briefcomposertarget";

function agent(over: Partial<AgentVM> = {}): AgentVM {
    return { id: "t1", name: "claude", state: "working", blockId: "b1", ...over } as AgentVM;
}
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
        goal: "g",
        workspaceid: "w1",
        projectpath: "/p",
        status: "executing",
        phases: [phase({ state: "running", workerorefs: ["tab:t1"] })],
        createdts: 1,
        ...over,
    };
}
describe("runSteerLead", () => {
    it("is the live lead with a terminal to write to", () => {
        expect(runSteerLead(run(), [agent()])?.id).toBe("t1");
    });
    it("is none on a terminal run or for a lead with no block", () => {
        expect(runSteerLead(run({ status: "done" }), [agent()])).toBeUndefined();
        expect(runSteerLead(run(), [agent({ blockId: "" })])).toBeUndefined();
    });
});
