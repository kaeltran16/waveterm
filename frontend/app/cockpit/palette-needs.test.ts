// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import type { OpenTarget } from "@/app/view/jarvis/address";
import { describe, expect, it } from "vitest";
import { askAgent, inlineSelections, needsGroups, needsRows, needsTarget } from "./palette-needs";

const agent = (over: Partial<AgentVM>) =>
    ({ id: "t1", name: "juno", state: "asking", blockId: "b1", ...over }) as AgentVM;
const item = (kind: string, key = `${kind}:x`) =>
    ({ kind, key, source: "", text: "", action: "", phaseidx: 0, waitingsince: 0 }) as AttentionItem;
const oneQ = { questions: [{ question: "Which?", options: [{ label: "A" }, { label: "B" }] }] };

describe("palette-needs", () => {
    it("resolves an ask to its agent by block, with or without a channel", () => {
        expect(askAgent(item("ask", "ask:block:b1"), [agent({})])?.id).toBe("t1");
        expect(askAgent(item("ask", "ask:block:zz"), [agent({})])).toBeUndefined();
    });

    it("never resolves a non-ask item, even one whose key names a block", () => {
        expect(askAgent(item("dag-blocked", "ask:block:b1"), [agent({})])).toBeUndefined();
    });

    it("groups by kind", () => {
        const g = needsGroups(
            needsRows(
                [item("escalation"), item("ask", "ask:block:b1"), item("dag-blocked"), item("run-unverified")],
                [agent({ ask: oneQ })]
            )
        );
        expect(g.map((x) => [x.group, x.rows.length])).toEqual([
            ["asks", 2],
            ["blocked", 2],
        ]);
    });

    it("escalations are asks, and dag, run and unknown kinds blocked", () => {
        const rows = needsRows([item("escalation"), item("dag-blocked"), item("run-land-held"), item("mystery")], []);
        expect(rows.map((r) => r.group)).toEqual(["asks", "blocked", "blocked", "blocked"]);
    });

    it("an agent's own prompt and a kickoff are asks, and a blocked chunk is blocked", () => {
        const kinds = ["agent-permission", "agent-trust", "agent-dialog", "brainstorm", "chunk-blocked"];
        const rows = needsRows(
            kinds.map((k) => item(k)),
            []
        );
        expect(rows.map((r) => r.group)).toEqual(["asks", "asks", "asks", "asks", "blocked"]);
    });

    it("resolves a prompt to its agent by tab, with none of the options an earlier question left", () => {
        const prompt = { ...item("agent-permission", "permission:block:b1"), oref: "tab:t1" };
        const [row] = needsRows([prompt], [agent({ ask: oneQ })]);
        expect(row).toMatchObject({ agent: { id: "t1" }, review: false, options: [] });
    });

    it("a workflow scan waiting on picks is a review", () => {
        expect(needsRows([item("workflow-scan", "workflow-scan:r1")], [])[0].group).toBe("reviews");
    });

    it("keeps server order within a group and drops empty groups", () => {
        const g = needsGroups(
            needsRows([item("dag-blocked", "a"), item("escalation", "g"), item("run-unverified", "b")], [])
        );
        expect(g.map((x) => [x.group, x.rows.map((r) => r.item.key)])).toEqual([
            ["asks", ["g"]],
            ["blocked", ["a", "b"]],
        ]);
    });

    it("a doc review ask is a review with no inline options", () => {
        const review = {
            questions: [
                {
                    header: "Plan review",
                    question: "/abs/plan.md\n- one",
                    options: [{ label: "Accept all and proceed" }, { label: "Request changes" }],
                },
            ],
        };
        const [row] = needsRows([item("ask", "ask:block:b1")], [agent({ ask: review })]);
        expect(row).toMatchObject({ group: "reviews", review: true, options: [] });
    });

    it("inline options only for one single-select question", () => {
        expect(needsRows([item("ask", "ask:block:b1")], [agent({ ask: oneQ })])[0].options).toEqual(["A", "B"]);
        const multi = { questions: [{ question: "q", multiSelect: true, options: [{ label: "A" }] }] };
        expect(needsRows([item("ask", "ask:block:b1")], [agent({ ask: multi })])[0].options).toEqual([]);
        const two = { questions: [oneQ.questions[0], oneQ.questions[0]] };
        expect(needsRows([item("ask", "ask:block:b1")], [agent({ ask: two })])[0].options).toEqual([]);
        expect(needsRows([item("ask", "ask:block:none")], [agent({ ask: oneQ })])[0].options).toEqual([]);
    });

    it("inlineSelections rejects an out-of-range digit", () => {
        const [row] = needsRows([item("ask", "ask:block:b1")], [agent({ ask: oneQ })]);
        expect(inlineSelections(row, 1)).toEqual({ 0: new Set([1]) });
        expect(inlineSelections(row, 5)).toBeNull();
        expect(inlineSelections(row, -1)).toBeNull();
        const [bare] = needsRows([item("ask", "ask:block:none")], [agent({ ask: oneQ })]);
        expect(inlineSelections(bare, 0)).toBeNull();
    });

    describe("needsTarget", () => {
        const at = (over: Partial<AttentionItem>) => ({ ...item("run-land-held"), ...over }) as AttentionItem;
        const target = (it: AttentionItem, agents: AgentVM[] = []) => needsTarget(needsRows([it], agents)[0]);

        it("opens a resolved ask's agent, and a doc review as a review", () => {
            expect(target(item("ask", "ask:block:b1"), [agent({ ask: oneQ })])).toEqual({
                kind: "agent",
                agentId: "t1",
            });
            const review = { questions: [{ header: "Plan review", question: "/abs/plan.md", options: [] }] };
            expect(target(item("ask", "ask:block:b1"), [agent({ ask: review })])).toEqual({
                kind: "review",
                agentId: "t1",
            });
        });

        it("opens a dag item on its task graph, with the task when the item names one", () => {
            const failed = at({
                kind: "dag-blocked",
                key: "dag-blocked:g1",
                taskid: "t4",
                channelid: "c1",
                runid: "r1",
            });
            expect(target(failed)).toEqual({ kind: "dag", channelId: "c1", runId: "r1", dagId: "g1", taskId: "t4" });
            const blocked = at({ kind: "dag-blocked", key: "dag-blocked:g2", channelid: "c1", runid: "r1" });
            expect(target(blocked)).toEqual({ kind: "dag", channelId: "c1", runId: "r1", dagId: "g2" });
        });

        it("opens a held land on its run, and falls back to the channel, then to nothing", () => {
            expect(target(at({ channelid: "c1", runid: "r1" }))).toEqual({ kind: "run", channelId: "c1", runId: "r1" });
            expect(target(at({ channelid: "c1" }))).toEqual({ kind: "channel", channelId: "c1" });
            expect(target(at({}))).toBeNull();
        });

        it("opens a workflow scan by its oref, not its run", () => {
            const scan = at({
                kind: "workflow-scan",
                key: "workflow-scan:r1",
                oref: "workflowscan:r1",
                channelid: "c1",
                runid: "r1",
            });
            expect(target(scan)).toEqual({ kind: "open", target: { kind: "workflowscan", runId: "r1" } });
        });

        it("opens an orphaned worker's tab by its oref, and nothing without one", () => {
            const orphan = at({ kind: "worker-orphan", key: "worker-orphan:w1", oref: "tab:w1" });
            expect(target(orphan)).toEqual({ kind: "open", target: { kind: "agent", tabId: "w1" } });
            expect(target(at({ kind: "worker-orphan", key: "worker-orphan:w1" }))).toBeNull();
        });

        it.each<[string, Partial<AttentionItem>, OpenTarget]>([
            [
                "an agent's prompt in a run, at the agent the roster does not list",
                { kind: "agent-trust", oref: "tab:new", channelid: "c1", runid: "r1" },
                { kind: "agent", tabId: "new" },
            ],
            ["a kickoff's form", { kind: "brainstorm", oref: "brainstorm:lag" }, { kind: "brainstorm", topic: "lag" }],
            [
                "a blocked chunk, at the chunk",
                { kind: "chunk-blocked", effortoid: "e1", chunklabel: "Tray" },
                { kind: "effort", effortId: "e1", chunk: "Tray" },
            ],
            [
                "a check-in, at its initiative",
                { kind: "initiative-checkin", effortoid: "e1" },
                { kind: "effort", effortId: "e1" },
            ],
        ])("opens %s", (_, over, want) => {
            expect(target(at(over))).toEqual({ kind: "open", target: want });
        });

        it("opens a prompt's agent in the roster as a question's", () => {
            const prompt = at({ kind: "agent-dialog", oref: "tab:t1", channelid: "c1", runid: "r1" });
            expect(target(prompt, [agent({})])).toEqual({ kind: "agent", agentId: "t1" });
        });

        it("an ask whose agent left the roster opens its channel, never an answer", () => {
            expect(target({ ...item("ask", "ask:block:gone"), channelid: "c1" } as AttentionItem)).toEqual({
                kind: "channel",
                channelId: "c1",
            });
        });
    });
});
