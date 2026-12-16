// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import { finalStageId } from "./finalstage";
import {
    agentProject,
    agentTitle,
    allEndedPlanReviewers,
    endedPlanReviewers,
    endedReviewerId,
    endedReviewerOf,
    endedReviewerVM,
    endedRoles,
    endedRowRunId,
    endedVerifierId,
    endedVerifierOf,
    endedVerifierVM,
    endedWorkerId,
    endedWorkerVM,
    finalStageRoles,
    finalStageVM,
    formatLeft,
    holdsTask,
    isEndedWorkerId,
    leadAgentOf,
    leadDisplayName,
    leadRunTabIds,
    lineageOf,
    mergeGateLine,
    planReviewerOf,
    runAgentOf,
    runAgentsOf,
    runEngineBusy,
    runInfoOf,
    runProgress,
    runRoleOf,
    runTitle,
    stageLabel,
    stripEffortRefs,
    taskAgentOf,
    taskElapsed,
    taskStateLabel,
    unmetDeps,
    verifierStepTarget,
    verifyFailLine,
    workerAsk,
    workerSubtext,
    type Lineage,
    type RunInfo,
} from "./runlineage";

const dag = {
    oid: "dag-1",
    runid: "lead-run",
    title: "",
    tasks: [{ id: "t-1", runid: "child-run", state: "running" }],
} as TaskGroup;

describe("runRoleOf", () => {
    it("reads the dag's owning run as the lead", () => {
        const run = { oid: "lead-run", dagoref: "dag:dag-1", mode: "orchestrator" } as Run;
        expect(runRoleOf(run, dag)).toEqual({ kind: "lead", runId: "lead-run" });
    });

    it("reads a task's child run as a worker of the lead run", () => {
        const run = { oid: "child-run", dagoref: "dag:dag-1", mode: "quick" } as Run;
        expect(runRoleOf(run, dag)).toEqual({ kind: "worker", leadRunId: "lead-run", taskId: "t-1" });
    });

    it("drops a child run no task points at any more", () => {
        expect(runRoleOf({ oid: "old-attempt", dagoref: "dag:dag-1", mode: "quick" } as Run, dag)).toBeNull();
    });

    it("reads an orchestrator run with no dag yet as a lead, and a Quick run as nothing", () => {
        expect(runRoleOf({ oid: "planning", mode: "orchestrator" } as Run, undefined)).toEqual({
            kind: "lead",
            runId: "planning",
        });
        expect(runRoleOf({ oid: "quick", mode: "quick" } as Run, undefined)).toBeNull();
        expect(runRoleOf(undefined, undefined)).toBeNull();
    });
});

describe("lineageOf", () => {
    const leadRun = { oid: "lead-run", dagoref: "dag-1", mode: "orchestrator" } as Run;
    const reads = (runs: Run[]) => ({
        run: (id: string) => runs.find((r) => r.oid === id),
        dag: (id: string) => (id === "dag-1" ? dag : undefined),
        block: (): Block => undefined,
        digests: {},
        channelPath: (id: string) => (id === "ch-1" ? "C:/dev/ux-scratch-1" : undefined),
        projects: { tally: { path: "C:\\dev\\ux-scratch-1" } },
    });
    const lead = { id: "lead", runId: "lead-run" };
    const worker = { id: "w", runId: "child-run" };
    const workerRole = { kind: "worker", leadRunId: "lead-run", taskId: "t-1" };

    // F3: the tab must sit in its task's row from its first frame, not as a row of its own that later moves
    it("places a worker whose own run has not loaded by the lead's dag naming its run, wherever it sits", () => {
        expect(lineageOf([lead, worker], reads([leadRun])).roles.w).toEqual(workerRole);
        expect(lineageOf([worker, lead], reads([leadRun])).roles.w).toEqual(workerRole);
    });

    it("places it the same once its run loads", () => {
        const childRun = { oid: "child-run", dagoref: "dag-1", mode: "quick" } as Run;
        expect(lineageOf([lead, worker], reads([leadRun, childRun])).roles.w).toEqual(workerRole);
    });

    // W1-28: a run with no lead tab grouped under its folder's name, apart from the project's other agents
    it("puts a run with no lead tab under its channel's registered project, whatever tree it runs in", () => {
        const at = (projectpath: string) => {
            const run = { ...leadRun, channeloid: "ch-1", projectpath } as Run;
            return lineageOf([worker], reads([run, { oid: "child-run", dagoref: "dag-1" } as Run])).runs["lead-run"];
        };
        expect(at("C:\\dev\\ux-scratch-1").project).toBe("tally");
        expect(at("C:\\arc-wt\\init-5b9a027d").project).toBe("tally");
    });

    it("leaves a tab no dag in view names as a plain agent", () => {
        expect(lineageOf([worker], reads([])).roles.w).toBeUndefined();
        expect(lineageOf([lead, { id: "x", runId: "other-run" }], reads([leadRun])).roles.x).toBeUndefined();
    });

    it("names the initiative of a conductor's quick run on its plain agent, and of no run tree's tab", () => {
        const quick = { oid: "quick-run", mode: "quick", conductoreffort: "e-1" } as Run;
        const stale = { oid: "old-attempt", dagoref: "dag-1", mode: "quick", conductoreffort: "e-1" } as Run;
        const got = lineageOf(
            [
                { id: "q", runId: "quick-run" },
                { id: "s", runId: "old-attempt" },
            ],
            reads([quick, stale])
        );
        expect(got.conducted).toEqual({ q: "e-1" });
    });

    // W1-33: a held run whose tabs are closed still waits on someone, and its ended workers still open from its rows
    it("keeps a landing run with no tab in the roster, with its ended workers' roles", () => {
        const held = { ...leadRun, status: "done", channeloid: "ch-1", land: { state: "held" } } as Run;
        const doneDag = { ...dag, tasks: [{ id: "t-1", runid: "child-run", state: "done" }] } as TaskGroup;
        const got = lineageOf([], { ...reads([held]), dag: () => doneDag, landing: ["lead-run", "gone-run"] });
        expect(got.landing).toEqual(["lead-run"]);
        expect(got.runs["lead-run"]).toMatchObject({ project: "tally", land: { state: "held" }, dag: doneDag });
        expect(got.roles["ended:lead-run:t-1"]).toEqual(workerRole);
    });
});

describe("agentTitle", () => {
    const agent = { id: "a", name: "Build Tally" };
    const run = { runId: "lead-run", title: "Category totals", planTitled: true } as RunInfo;
    const roles = { a: { kind: "lead" as const, runId: "lead-run" } };
    it.each<[string, Lineage, string]>([
        ["a lead by its plan's title", { roles, runs: { "lead-run": run } }, "Category totals"],
        [
            "a lead with no plan in by its own name",
            { roles, runs: { "lead-run": { ...run, planTitled: false } } },
            "Build Tally",
        ],
        ["any other agent by its own name", { roles: {}, runs: {} }, "Build Tally"],
    ])("names %s", (_name, lineage, want) => {
        expect(agentTitle(lineage, agent)).toBe(want);
    });
});

const EFFORT = "89d8c1f2-3a4b-4c5d-8e9f-0a1b2c3d4e5f";

describe("run facts", () => {
    it("names a run lead by its run's title once the run has a plan", () => {
        const agent = { name: "make the live-run fixes" };
        expect(leadDisplayName(agent, { title: "Resource linking", dag: { tasks: [] } as TaskGroup })).toBe(
            "Resource linking"
        );
        expect(leadDisplayName(agent, { title: "Make the live-run fixes", dag: undefined })).toBe(
            "make the live-run fixes"
        );
        expect(leadDisplayName(agent, undefined)).toBe("make the live-run fixes");
    });

    it("titles a run by its plan, else its goal's first line", () => {
        expect(runTitle({ goal: "ignored" } as Run, { title: "Resource linking" } as TaskGroup)).toBe(
            "Resource linking"
        );
        expect(runTitle({ goal: "Link resources\nacross surfaces" } as Run, undefined)).toBe("Link resources");
        expect(runTitle({ goal: "Fix the close. It leaves a card. Find the root cause." } as Run, undefined)).toBe(
            "Fix the close."
        );
        expect(runTitle(undefined, undefined)).toBe("Orchestrator run");
        // the run carries its plan's title from submit, so it names the run before the dag loads; the dag's wins
        expect(runTitle({ goal: "Link resources", title: "Resource linking" } as Run, undefined)).toBe(
            "Resource linking"
        );
        expect(runTitle({ goal: "g", title: "Old plan" } as Run, { title: "Revised plan" } as TaskGroup)).toBe(
            "Revised plan"
        );
        expect(runTitle({ goal: `Fix every chunk of initiative effort:${EFFORT}\nmore` } as Run, undefined)).toBe(
            "Fix every chunk of initiative"
        );
        // a goal pasted from a document names its run by its first line of text, without the heading's mark
        expect(runTitle({ goal: "\n\n#\n## Port the importer\nKeep the API." } as Run, undefined)).toBe(
            "Port the importer"
        );
        expect(runTitle({ goal: "#42 crashes the tray" } as Run, undefined)).toBe("#42 crashes the tray");
    });

    it("stripEffortRefs", () => {
        expect(stripEffortRefs(`Fix the bug (effort:${EFFORT})`)).toBe("Fix the bug");
        expect(stripEffortRefs(`Fix every chunk of initiative effort:${EFFORT}`)).toBe("Fix every chunk of initiative");
        expect(stripEffortRefs(`Ship  effort:${EFFORT}  the  header`)).toBe("Ship the header");
        expect(stripEffortRefs("Keep effort:later and (notes)")).toBe("Keep effort:later and (notes)");
    });

    it("says who holds a task's question", () => {
        const digest = {
            tasks: [
                { taskid: "t-1", waitreason: "lead-ask", askdeadline: 5000 },
                { taskid: "t-2", waitreason: "ask" },
                { taskid: "t-3", waitreason: "none" },
            ],
        } as DagStatusDigest;
        expect(workerAsk(digest, "t-1")).toEqual({ owner: "lead", deadline: 5000 });
        expect(workerAsk(digest, "t-2")).toEqual({ owner: "you" });
        expect(workerAsk(digest, "t-3")).toBeUndefined();
    });

    it("writes a worker's second line from its question, else its age", () => {
        expect(workerSubtext({ taskId: "t-2", ask: { owner: "lead", deadline: 481_000 }, age: "6m" })).toBe(
            "t-2 · asked the lead · 6m"
        );
        expect(workerSubtext({ taskId: "t-3", ask: { owner: "you" }, age: "3m" })).toBe("t-3 · asks you · 3m");
        expect(workerSubtext({ taskId: "t-2", age: "6m" })).toBe("t-2 · 6m");
        expect(workerSubtext({ taskId: "t-1", age: "", outcome: "merged" })).toBe("t-1 · merged");
        expect(workerSubtext({ taskId: "t-4", age: "", waits: ["t-2", "t-3"] })).toBe("t-4 · waits on t-2, t-3");
        expect(workerSubtext({ taskId: "t-4", age: "", waits: [] })).toBe("t-4 · queued");
        expect(formatLeft(59_000)).toBe("<1m left");
    });

    it("lists what a not-started task still waits on, and nothing once it has started", () => {
        const g = {
            tasks: [
                { id: "t-1", state: "done" },
                { id: "t-2", state: "running" },
                { id: "t-3", state: "pending", deps: ["t-1", "t-2"] },
                { id: "t-4", state: "ready", deps: ["t-1"] },
            ],
        } as TaskGroup;
        expect(unmetDeps(g, g.tasks[2])).toEqual(["t-2"]);
        expect(unmetDeps(g, g.tasks[3])).toEqual([]);
        expect(unmetDeps(g, g.tasks[1])).toBeUndefined();
    });

    it("finds the roster agents leading a run and working its tasks", () => {
        const lineage = {
            roles: { w: { kind: "worker", leadRunId: "r1", taskId: "t-1" }, l: { kind: "lead", runId: "r1" } },
            runs: {},
        } as const;
        const agents = [{ id: "w" }, { id: "l" }];
        expect(leadAgentOf(lineage, agents, "r1")).toEqual({ id: "l" });
        expect(leadAgentOf(lineage, agents, "r2")).toBeUndefined();
        expect(taskAgentOf(lineage, agents, "r1", "t-1")).toEqual({ id: "w" });
        expect(taskAgentOf(lineage, agents, "r1", "t-2")).toBeUndefined();
        expect(taskAgentOf(lineage, agents, "r2", "t-1")).toBeUndefined();
        // a lead tab a relaunch replaced stays stamped with the run, so the run's own record picks the lead
        const relaunched = {
            roles: { old: { kind: "lead", runId: "r1" }, l: { kind: "lead", runId: "r1" } },
            runs: { r1: { leadTabIds: ["l"] } },
        } as unknown as Lineage;
        expect(leadAgentOf(relaunched, [{ id: "old" }, { id: "l" }], "r1")).toEqual({ id: "l" });
    });

    it("finds a quick run's own agent, and no agent of a run tree", () => {
        const lineage = { roles: { l: { kind: "lead", runId: "r1" } }, runs: {} } as const;
        const agents = [{ id: "l", runId: "r1" }, { id: "q", runId: "r9" }, { id: "plain" }];
        expect(runAgentOf(lineage, agents, "r9")).toEqual({ id: "q", runId: "r9" });
        expect(runAgentOf(lineage, agents, "r1")).toBeUndefined();
    });

    it("finds every roster tab a run still holds, its lead and all its task tabs", () => {
        const lineage = {
            roles: {
                w1: { kind: "worker", leadRunId: "r1", taskId: "t-1" },
                w2: { kind: "worker", leadRunId: "r1", taskId: "t-6" },
                l: { kind: "lead", runId: "r1" },
                other: { kind: "worker", leadRunId: "r2", taskId: "t-1" },
            },
            runs: {},
        } as const;
        const agents = [{ id: "w1" }, { id: "plain" }, { id: "w2" }, { id: "l" }, { id: "other" }];
        expect(runAgentsOf(lineage, agents, "r1").map((a) => a.id)).toEqual(["w1", "w2", "l"]);
        expect(runAgentsOf(lineage, agents, "r3")).toEqual([]);
    });

    it("offers a lead's whole run to close only when the run holds tabs besides the lead", () => {
        const lineage = {
            roles: {
                l: { kind: "lead", runId: "r1" },
                w: { kind: "worker", leadRunId: "r1", taskId: "t-1" },
                s: { kind: "stage", leadRunId: "r1", stageRole: "plan-reviewer" },
                alone: { kind: "lead", runId: "r2" },
            },
            runs: {},
        } as const;
        const agents = [{ id: "l" }, { id: "w" }, { id: "s" }, { id: "alone" }, { id: "plain" }];
        expect(leadRunTabIds(lineage, agents, "l")).toEqual(["l", "w", "s"]);
        expect(leadRunTabIds(lineage, agents, "alone")).toBeUndefined();
        expect(leadRunTabIds(lineage, agents, "w")).toBeUndefined();
        expect(leadRunTabIds(lineage, agents, "plain")).toBeUndefined();
    });

    it("shows a worker under its lead's project, else its run's", () => {
        const lineage = {
            roles: { w: { kind: "worker", leadRunId: "r1", taskId: "t-1" }, l: { kind: "lead", runId: "r1" } },
            runs: { r1: { runId: "r1", channelId: "c", title: "", project: "accept-ask" } },
        } as const;
        const worker = { id: "w", name: "w", task: "", state: "working", project: "3" } as const;
        const lead = { id: "l", name: "l", task: "", state: "idle", project: "waveterm" } as const;
        expect(agentProject(lineage, [worker, lead], worker)).toBe("waveterm");
        expect(agentProject(lineage, [worker], worker)).toBe("accept-ask");
        expect(agentProject(lineage, [worker, lead], lead)).toBe("waveterm");
    });

    const merged = (state: string) => ({ state, merged: true });
    it.each<[string, Partial<TaskGroup> | undefined, ReturnType<typeof runProgress>]>([
        [
            "done and skipped tasks of a plan that merges nothing",
            { tasks: [{ state: "done" }, { state: "skipped" }, { state: "running" }] as TaskNode[] },
            { done: 2, skipped: 1, total: 3 },
        ],
        [
            "merged and skipped tasks of a plan that merges, not one done and waiting to",
            {
                mergerequired: true,
                tasks: [merged("done"), { state: "done" }, { state: "skipped" }, { state: "running" }] as TaskNode[],
            },
            { done: 2, skipped: 1, total: 4 },
        ],
        [
            "no task while a merging plan has only finished ones",
            { mergerequired: true, tasks: [{ state: "done" }, { state: "running" }] as TaskNode[] },
            { done: 0, skipped: 0, total: 2 },
        ],
        [
            "a merged task whose Verify still runs or failed",
            { mergerequired: true, tasks: [merged("verifying"), merged("verify-failed")] as TaskNode[] },
            { done: 2, skipped: 0, total: 2 },
        ],
        [
            "merged tasks of a dag that does not say it merges",
            { tasks: [merged("done"), { state: "done" }] as TaskNode[] },
            { done: 1, skipped: 0, total: 2 },
        ],
        ["nothing without a dag", undefined, { done: 0, skipped: 0, total: 0 }],
    ])("runProgress counts %s", (_, group, want) => {
        expect(runProgress(group as TaskGroup | undefined)).toEqual(want);
    });
});

describe("ended workers", () => {
    const done = { id: "t-1", label: "link model", state: "done", runid: "child-1", merged: true } as TaskNode;
    const runs = {
        r1: {
            runId: "r1",
            channelId: "c",
            title: "",
            project: "p",
            dag: { tasks: [done, { id: "t-2", state: "running" }, { id: "t-3", state: "skipped" }] } as TaskGroup,
        },
    };

    it("gives each done task a worker role under an id no roster agent has", () => {
        const id = endedWorkerId("r1", "t-1");
        expect(endedRoles(runs)).toEqual({ [id]: { kind: "worker", leadRunId: "r1", taskId: "t-1" } });
        expect(isEndedWorkerId(id)).toBe(true);
        expect(isEndedWorkerId("5c1e9a4e-tab")).toBe(false);
    });

    it("names the lead run of any ended row, and of nothing else", () => {
        expect(endedRowRunId(endedWorkerId("r1", "t-1"))).toBe("r1");
        expect(endedRowRunId(endedVerifierId("r1", "v9"))).toBe("r1");
        expect(endedRowRunId(endedReviewerId("r1", "p2"))).toBe("r1");
        expect(endedRowRunId(finalStageId("r1"))).toBeUndefined();
        expect(endedRowRunId("5c1e9a4e-tab")).toBeUndefined();
        expect(endedRowRunId("ended:r1")).toBeUndefined();
    });

    it("reads a done task's worker from the child run it last ran", () => {
        const child = { runtime: "claude", model: "claude-sonnet-4-6", completedts: 5000 } as Run;
        expect(endedWorkerVM("r1", done, child, "C:/t.jsonl")).toEqual({
            id: endedWorkerId("r1", "t-1"),
            name: "link model",
            task: "link model",
            state: "idle",
            agent: "claude",
            model: "sonnet",
            idleSince: 5000,
            transcriptPath: "C:/t.jsonl",
            runId: "child-1",
        });
        expect(endedWorkerVM("r1", done, undefined, "")).toMatchObject({
            agent: undefined,
            idleSince: undefined,
            transcriptPath: undefined,
        });
    });
});

describe("ended plan reviewers", () => {
    const reviewers: PlanReviewer[] = [
        { lens: "full", state: "passed", runid: "rv-full" },
        { lens: "second", state: "failed", runid: "rv-second" },
        { lens: "order", state: "lost", runid: "rv-order" },
        { lens: "tests", state: "reviewing", runid: "rv-tests" },
        { lens: "spec", state: "lost", runid: "" },
    ];
    const run: RunInfo = {
        runId: "r1",
        channelId: "c",
        title: "",
        project: "p",
        dag: { tasks: [], planreview: { state: "failed", round: 1, reviewers } } as TaskGroup,
    };

    it("lists the round's reviewers with a verdict and a run, not one still reviewing or never started", () => {
        expect(endedPlanReviewers(run).map((r) => r.runid)).toEqual(["rv-full", "rv-second", "rv-order"]);
        expect(endedPlanReviewers({ ...run, dag: undefined })).toEqual([]);
    });

    it("gives each a plan-reviewer stage role under an ended id no roster agent has", () => {
        const id = endedReviewerId("r1", "rv-full");
        const roles = endedRoles({ r1: run });
        expect(roles[id]).toEqual({ kind: "stage", leadRunId: "r1", stageRole: "plan-reviewer" });
        expect(Object.keys(roles)).toHaveLength(3);
        expect(roles[endedReviewerId("r1", "rv-tests")]).toBeUndefined();
        expect(isEndedWorkerId(id)).toBe(true);
    });

    it("finds the reviewer an ended id names, and none for a worker's ended id", () => {
        expect(endedReviewerOf(run, endedReviewerId("r1", "rv-second"))?.lens).toBe("second");
        expect(endedReviewerOf(run, endedReviewerId("r1", "rv-tests"))).toBeUndefined();
        expect(endedReviewerOf(run, endedWorkerId("r1", "t-1"))).toBeUndefined();
    });

    describe("of a review with earlier rounds", () => {
        const roundOne: PlanReviewer[] = [
            { lens: "full", state: "failed", runid: "rv1-full" },
            { lens: "second", state: "passed", runid: "rv1-second" },
            { lens: "tests", state: "lost", runid: "" },
        ];
        const review: PlanReviewStage = {
            state: "reviewing",
            round: 2,
            reviewers: [
                { lens: "followup", state: "passed", runid: "rv2-followup" },
                { lens: "spec", state: "reviewing", runid: "rv2-spec" },
            ],
            pastrounds: [{ round: 1, reviewers: roundOne }],
        };
        const twoRounds: RunInfo = { ...run, dag: { tasks: [], planreview: review } as TaskGroup };

        it("lists every round's ended reviewers with their round, oldest round first", () => {
            expect(allEndedPlanReviewers(twoRounds).map(({ reviewer, round }) => [reviewer.runid, round])).toEqual([
                ["rv1-full", 1],
                ["rv1-second", 1],
                ["rv2-followup", 2],
            ]);
            expect(allEndedPlanReviewers({ ...run, dag: undefined })).toEqual([]);
        });

        it("reads a review stored before past rounds were kept as its one round", () => {
            expect(allEndedPlanReviewers(run).map(({ reviewer, round }) => [reviewer.runid, round])).toEqual([
                ["rv-full", 1],
                ["rv-second", 1],
                ["rv-order", 1],
            ]);
        });

        it("keeps endedPlanReviewers to the current round", () => {
            expect(endedPlanReviewers(twoRounds).map((r) => r.runid)).toEqual(["rv2-followup"]);
        });

        it("gives a past round's ended reviewer a role and finds it by its ended id", () => {
            const id = endedReviewerId("r1", "rv1-full");
            expect(endedRoles({ r1: twoRounds })[id]).toEqual({
                kind: "stage",
                leadRunId: "r1",
                stageRole: "plan-reviewer",
            });
            expect(endedReviewerOf(twoRounds, id)?.lens).toBe("full");
        });

        it("finds a past round's reviewer by its run, with its round and own verdict", () => {
            expect(planReviewerOf(review, "rv1-full")).toEqual({ lens: "full", verdict: "failed", round: 1 });
            expect(planReviewerOf(review, "rv1-second")).toEqual({ lens: "second", verdict: "passed", round: 1 });
            expect(planReviewerOf(review, "rv2-followup")).toEqual({ lens: "followup", verdict: "passed", round: 2 });
            expect(planReviewerOf(review, "rv2-spec")).toEqual({ lens: "spec", verdict: undefined, round: 2 });
            expect(planReviewerOf(review, "nope")).toBeUndefined();
        });
    });

    it("reads an ended reviewer from its own run, named by its lens", () => {
        const child = { runtime: "claude", model: "claude-haiku-4-5", completedts: 7000 } as Run;
        expect(endedReviewerVM("r1", reviewers[1], child, "C:/r.jsonl")).toEqual({
            id: endedReviewerId("r1", "rv-second"),
            name: "Plan review · Second pass",
            task: "",
            state: "idle",
            agent: "claude",
            model: "haiku",
            idleSince: 7000,
            transcriptPath: "C:/r.jsonl",
            runId: "rv-second",
        });
        expect(endedReviewerVM("r1", reviewers[0])).toMatchObject({
            agent: undefined,
            idleSince: undefined,
            transcriptPath: undefined,
            runId: "rv-full",
        });
    });
});

describe("runRoleOf for a reviewer", () => {
    it("reads a task's reviewer run as that task's worker", () => {
        const reviewed = {
            ...dag,
            tasks: [{ id: "t-1", runid: "child-run", reviewrunid: "review-run", state: "reviewing" }],
        } as TaskGroup;
        const run = { oid: "review-run", dagoref: "dag:dag-1", mode: "quick" } as Run;
        expect(runRoleOf(run, reviewed)).toEqual({ kind: "worker", leadRunId: "lead-run", taskId: "t-1" });
    });

    it("keeps a reviewer under its task by its stamped task id once its verdict clears the task's link", () => {
        const passed = {
            ...dag,
            tasks: [{ id: "t-1", runid: "child-run", reviewrunid: "", reviewverdict: "pass", state: "done" }],
        } as TaskGroup;
        const run = { oid: "review-run", dagoref: "dag:dag-1", mode: "quick" } as Run;
        expect(runRoleOf(run, passed, "t-1")).toEqual({ kind: "worker", leadRunId: "lead-run", taskId: "t-1" });
        // a stamp naming no task of the dag places nothing
        expect(runRoleOf(run, passed, "t-9")).toBeNull();
    });

    it("tells a task's current agent from a tab an earlier run left on it", () => {
        const info = { runId: "lead-run", channelId: "c", title: "", project: "", dag };
        expect(holdsTask(info, "t-1", { runId: "child-run" })).toBe(true);
        expect(holdsTask(info, "t-1", { runId: "old-attempt" })).toBe(false);
        expect(holdsTask(info, "t-1", {})).toBe(false);
        const roles = {
            stale: { kind: "worker", leadRunId: "lead-run", taskId: "t-1" },
            live: { kind: "worker", leadRunId: "lead-run", taskId: "t-1" },
        } as const;
        const agents = [
            { id: "stale", runId: "old-attempt" },
            { id: "live", runId: "child-run" },
        ];
        expect(taskAgentOf({ roles, runs: { "lead-run": info } }, agents, "lead-run", "t-1")?.id).toBe("live");
    });
});

describe("runEngineBusy", () => {
    const runOf = (over: Partial<TaskGroup>) => ({
        runId: "lead-run",
        channelId: "c",
        title: "",
        project: "",
        dag: { ...dag, status: "running", tasks: [], ...over } as TaskGroup,
    });
    const tasks = (...states: string[]) => states.map((state, i) => ({ id: `t-${i}`, state }) as TaskNode);

    it("is busy while a worker, reviewer or merge Verify is at work", () => {
        for (const state of ["running", "reviewing", "verifying", "preparing"]) {
            expect(runEngineBusy(runOf({ tasks: tasks("done", state) }))).toBe(true);
        }
    });

    it("is busy while the plan is reviewed or the final stage runs", () => {
        expect(runEngineBusy(runOf({ planreview: { state: "reviewing", round: 1 } }))).toBe(true);
        for (const state of ["checking", "final", "verifying"]) {
            expect(runEngineBusy(runOf({ final: { state, round: 1 } }))).toBe(true);
        }
    });

    it("is not busy when every task waits, ended, or needs a judgment", () => {
        expect(runEngineBusy(runOf({ tasks: tasks("pending", "failed", "stalled", "review-failed", "done") }))).toBe(
            false
        );
        expect(
            runEngineBusy(runOf({ planreview: { state: "failed", round: 1 }, final: { state: "passed", round: 1 } }))
        ).toBe(false);
        expect(runEngineBusy({ ...runOf({}), dag: undefined })).toBe(false);
    });
});

describe("stage sessions", () => {
    it("reads a run the engine started for a stage as that stage of the lead run", () => {
        const run = { oid: "reviewer-run", dagoref: "dag-1", mode: "quick", stagerole: "plan-reviewer" } as Run;
        expect(runRoleOf(run, dag)).toEqual({ kind: "stage", leadRunId: "lead-run", stageRole: "plan-reviewer" });
    });

    it("counts a stage session among its run's tabs, under the run's project", () => {
        const lineage = {
            roles: {
                lead: { kind: "lead", runId: "lead-run" },
                rev: { kind: "stage", leadRunId: "lead-run", stageRole: "verifier" },
                other: { kind: "lead", runId: "other-run" },
            },
            runs: { "lead-run": { runId: "lead-run", channelId: "ch", title: "t", project: "waveterm" } },
        } as Lineage;
        const tabs = [{ id: "lead" }, { id: "rev" }, { id: "other" }];
        expect(runAgentsOf(lineage, tabs, "lead-run").map((a) => a.id)).toEqual(["lead", "rev"]);
        const rev = { id: "rev", name: "rev", task: "", state: "working", project: "b01cfdd6-wt" } as AgentVM;
        expect(agentProject(lineage, [], rev)).toBe("waveterm");
    });

    it("titles a stage row by its stage", () => {
        expect(stageLabel("plan-reviewer")).toBe("Plan review");
        expect(stageLabel("verifier")).toBe("Final verification");
        expect(stageLabel("end-reviewer")).toBe("End review");
    });
});

describe("a task past its worker", () => {
    it("names verifying with how long its Verify has run, and leaves the states a row already shows unsaid", () => {
        const now = 1_000_000;
        expect(taskStateLabel({ id: "t", state: "verifying", verifystartedts: now - 125_000 } as TaskNode, now)).toBe(
            "verifying 2m"
        );
        expect(taskStateLabel({ id: "t", state: "verify-failed" } as TaskNode, now)).toBe("verify failed");
        for (const state of ["pending", "ready", "running", "done"]) {
            expect(taskStateLabel({ id: "t", state } as TaskNode, now)).toBeUndefined();
        }
    });

    it("times a worker from its spawn, and says nothing for a task spawned before the stamp", () => {
        const now = 1_000_000;
        expect(taskElapsed({ id: "t", state: "running", spawnedts: now - 9 * 60_000 } as TaskNode, now)).toBe("9m");
        expect(taskElapsed({ id: "t", state: "running", spawnedts: now - 20_000 } as TaskNode, now)).toBe("<1m");
        expect(taskElapsed({ id: "t", state: "running" } as TaskNode, now)).toBe("");
    });

    it("shows the worker row's state in place of its age", () => {
        expect(workerSubtext({ taskId: "t-1", age: "3m", state: "verifying 2m" })).toBe("t-1 · verifying 2m");
        expect(workerSubtext({ taskId: "t-2", age: "1m", state: "reviewing" })).toBe("t-2 · reviewing");
    });

    it("gives a merged task still verifying an ended worker, so its transcript opens", () => {
        const tasks = [
            { id: "t-1", state: "verifying", merged: true },
            { id: "t-2", state: "running" },
        ] as TaskNode[];
        const runs = { r: { runId: "r", channelId: "ch", title: "t", project: "p", dag: { tasks } as TaskGroup } };
        expect(Object.keys(endedRoles(runs))).toEqual([endedWorkerId("r", "t-1")]);
    });

    // a failed task's tab is reaped with its tree; its transcript is what says why it failed
    it("gives a failed task that ran a child run an ended worker, but not a stalled one or one never run", () => {
        const tasks = [
            { id: "t-1", state: "failed", runid: "c1" },
            { id: "t-2", state: "verify-failed", runid: "c2" },
            { id: "t-3", state: "stalled", runid: "c3" },
            { id: "t-4", state: "failed" },
        ] as TaskNode[];
        const runs = { r: { runId: "r", channelId: "ch", title: "t", project: "p", dag: { tasks } as TaskGroup } };
        expect(Object.keys(endedRoles(runs))).toEqual([endedWorkerId("r", "t-1"), endedWorkerId("r", "t-2")]);
    });
});

describe("the final stage's own id", () => {
    const info = (runId: string, status: string, final?: FinalStage) => ({
        runId,
        channelId: "ch",
        title: "t",
        project: "p",
        dag: { status, final, tasks: [{ id: "t-1", state: "done" }] } as TaskGroup,
    });

    it("has a verifier stage role under its run once the stage has a row", () => {
        const runs = {
            r1: info("r1", "finalizing", { state: "checking", round: 1, step: "tree" }),
            r2: info("r2", "running"),
            r3: info("r3", "running", { state: "", round: 2 }),
            r4: { runId: "r4", channelId: "ch", title: "t", project: "p" },
        };
        expect(finalStageRoles(runs)).toEqual({
            [finalStageId("r1")]: { kind: "stage", leadRunId: "r1", stageRole: "verifier" },
            [finalStageId("r3")]: { kind: "stage", leadRunId: "r3", stageRole: "verifier" },
        });
    });

    it("is shown as a session named for the stage, with no terminal to mount", () => {
        const vm = finalStageVM("r1");
        expect(vm).toMatchObject({ id: finalStageId("r1"), name: stageLabel("verifier"), state: "idle" });
        expect(vm.blockId).toBeUndefined();
        expect(vm.runId).toBeUndefined();
    });
});

describe("runInfoOf", () => {
    it("reads a run's title, project, base and land from the lead's run", () => {
        const lead = {
            oid: "r-1",
            channeloid: "ch-1",
            goal: "Ship it\nmore",
            projectpath: "C:\\code\\arc",
            mode: "orchestrator",
            dagoref: "dag-1",
            status: "done",
            landpath: "C:\\code\\.arc-land\\r-1",
            basebranch: "main",
            land: { state: "landed", commit: "7867142abc" },
            phases: [{ workerorefs: ["run:w", "tab:lead-tab"] }],
        } as unknown as Run;
        const digest = { dagversion: 3 } as DagStatusDigest;
        expect(runInfoOf("r-1", lead, dag, digest, "arc")).toEqual({
            runId: "r-1",
            channelId: "ch-1",
            title: "Ship it",
            project: "arc",
            leadStarted: true,
            mode: "orchestrator",
            planIn: true,
            status: "done",
            landPath: "C:\\code\\.arc-land\\r-1",
            base: "main",
            land: { state: "landed", commit: "7867142abc" },
            planTitled: true,
            leadTabIds: ["lead-tab"],
            dag,
            digest,
        });
    });

    // the Brief composer and the cockpit's run action name the lead before the dag loads
    it("names the lead by the run's plan title before the dag loads, else by its tab name", () => {
        const agent = { name: "make the live-run fixes" };
        const lead = { oid: "r-4", goal: "make the live-run fixes" } as Run;
        const titled = runInfoOf("r-4", { ...lead, title: "Live fixes" }, undefined, undefined, "");
        expect(titled).toMatchObject({ title: "Live fixes", planTitled: true });
        expect(leadDisplayName(agent, titled)).toBe("Live fixes");
        const untitled = runInfoOf("r-4", lead, undefined, undefined, "");
        expect(untitled.planTitled).toBe(false);
        expect(leadDisplayName(agent, untitled)).toBe("make the live-run fixes");
    });

    it("carries the lead run's worker route, for the footer before a dag exists", () => {
        const lead = { oid: "r-3", workerroute: { runtime: "claude", model: "claude-haiku-5-5" } } as unknown as Run;
        expect(runInfoOf("r-3", lead, undefined, undefined, "").workerRoute).toEqual({
            runtime: "claude",
            model: "claude-haiku-5-5",
        });
        expect(runInfoOf("r-2", undefined, undefined, undefined, "").workerRoute).toBeUndefined();
    });

    it("carries the initiative whose conductor started the run", () => {
        const lead = { oid: "r-5", conductoreffort: "e-1" } as Run;
        expect(runInfoOf("r-5", lead, undefined, undefined, "").conductorEffort).toBe("e-1");
        expect(runInfoOf("r-7", { oid: "r-7" } as Run, undefined, undefined, "").conductorEffort).toBeUndefined();
    });

    it("says the run's agent stopped, and nothing of a run that has not", () => {
        const down = { oid: "r-8", dagoref: "d-1", leaddown: { ts: 5, state: "exited" } } as Run;
        expect(runInfoOf("r-8", down, undefined, undefined, "").stopped).toMatchObject({
            word: "lead exited",
            since: 5,
        });
        expect(runInfoOf("r-9", { oid: "r-9" } as Run, undefined, undefined, "").stopped).toBeUndefined();
    });

    // a run tab's Open DAG lands on the task, as the run sheet's "Open in the run's DAG" did
    it("carries the task a child run works, stamped on it when the dag no longer links it", () => {
        const dag = { id: "d-1", runid: "lead", tasks: [{ id: "t-1", runid: "w-now" }] } as unknown as TaskGroup;
        const stale = { oid: "w-old", dagoref: "d-1", taskid: "t-1" } as Run;
        expect(runInfoOf("w-old", stale, dag, undefined, "").taskId).toBe("t-1");
        expect(runInfoOf("w-now", { oid: "w-now", dagoref: "d-1" } as Run, dag, undefined, "").taskId).toBe("t-1");
        expect(runInfoOf("lead", { oid: "lead", dagoref: "d-1" } as Run, dag, undefined, "").taskId).toBeUndefined();
    });

    it("reads a run it has not loaded as an untitled run with no base", () => {
        const info = runInfoOf("r-2", undefined, undefined, undefined, "");
        expect(info).toMatchObject({ runId: "r-2", channelId: "", title: "Orchestrator run", project: "" });
        expect(info.base).toBeUndefined();
        expect(info.leadStarted).toBe(false);
    });
});

describe("ended verifier", () => {
    const run: RunInfo = {
        runId: "r1",
        channelId: "c",
        title: "",
        project: "p",
        dag: { tasks: [], final: { state: "passed", verifierrunid: "vr-1" } } as unknown as TaskGroup,
    };
    const noVerifier: RunInfo = { ...run, dag: { tasks: [], final: { state: "checking" } } as unknown as TaskGroup };

    it("gives the current verifier a stage role under an ended id", () => {
        const id = endedVerifierId("r1", "vr-1");
        expect(endedRoles({ r1: run })[id]).toEqual({ kind: "stage", leadRunId: "r1", stageRole: "verifier" });
        expect(isEndedWorkerId(id)).toBe(true);
        expect(Object.keys(endedRoles({ r1: noVerifier }))).toEqual([]);
    });

    it("finds the verifier run an ended id names, and none for another id", () => {
        expect(endedVerifierOf(run, endedVerifierId("r1", "vr-1"))).toBe("vr-1");
        expect(endedVerifierOf(run, endedVerifierId("r1", "vr-0"))).toBeUndefined();
        expect(endedVerifierOf(run, endedReviewerId("r1", "vr-1"))).toBeUndefined();
        expect(endedVerifierOf(noVerifier, endedVerifierId("r1", ""))).toBeUndefined();
    });

    it("reads it from its own run, named for the stage", () => {
        const child = { runtime: "claude", model: "claude-haiku-4-5", completedts: 7000 } as Run;
        expect(endedVerifierVM("r1", "vr-1", child, "C:/v.jsonl")).toEqual({
            id: endedVerifierId("r1", "vr-1"),
            name: stageLabel("verifier"),
            task: "",
            state: "idle",
            agent: "claude",
            model: "haiku",
            idleSince: 7000,
            transcriptPath: "C:/v.jsonl",
            runId: "vr-1",
        });
    });

    it("opens the live verifier agent, else its ended transcript, else nothing without a verifier", () => {
        expect(verifierStepTarget(run, [{ id: "tab-v", runId: "vr-1" }])).toBe("tab-v");
        expect(verifierStepTarget(run, [{ id: "tab-old", runId: "vr-0" }])).toBe(endedVerifierId("r1", "vr-1"));
        expect(verifierStepTarget(run, [])).toBe(endedVerifierId("r1", "vr-1"));
        expect(verifierStepTarget(noVerifier, [{ id: "tab-v", runId: "vr-1" }])).toBeUndefined();
        expect(verifierStepTarget({ ...run, dag: undefined }, [])).toBeUndefined();
    });
});

describe("mergeGateLine", () => {
    const gateRun = (holderState: string, tip: Partial<DagTaskDigest>): Pick<RunInfo, "dag" | "digest"> => ({
        dag: { tasks: [{ id: "t-2" }, { id: "t-4", state: holderState }] } as TaskGroup,
        digest: { tasks: [{ taskid: "t-2", ...tip }] } as DagStatusDigest,
    });

    it("reads a ready tip as merge ready", () => {
        expect(mergeGateLine(gateRun("done", { mergestate: "ready" }), "t-2")).toBe("merge ready");
    });

    it("names the holder and why a held tip waits", () => {
        const held = { mergestate: "held", mergeheldby: "t-4" };
        expect(mergeGateLine(gateRun("verifying", held), "t-2")).toBe("merge ready · waits on t-4's Verify");
        expect(mergeGateLine(gateRun("verify-failed", held), "t-2")).toBe("merge ready · waits on t-4's failed Verify");
        expect(mergeGateLine(gateRun("blocked-merge", held), "t-2")).toBe(
            "merge ready · waits on t-4's merge conflict"
        );
    });

    it("is undefined for any other state or a task the digest lacks", () => {
        expect(mergeGateLine(gateRun("done", { mergestate: "waiting" }), "t-2")).toBeUndefined();
        expect(mergeGateLine(gateRun("done", { mergestate: "merged" }), "t-2")).toBeUndefined();
        expect(mergeGateLine(gateRun("done", { mergestate: "ready" }), "t-9")).toBeUndefined();
        expect(mergeGateLine({ dag: undefined, digest: undefined }, "t-2")).toBeUndefined();
    });
});

describe("verifyFailLine", () => {
    const task = (verifyerror?: string) => ({ id: "t-1", verifyerror }) as TaskNode;

    it("prefers the digest's failure line", () => {
        const td = { taskid: "t-1", verifyfailline: "--- FAIL: TestAdd" } as DagTaskDigest;
        expect(verifyFailLine(task("exit 1: ✔ adds two positive numbers"), td)).toBe("--- FAIL: TestAdd");
    });

    it("falls back to the reason before the first colon, never the excerpt", () => {
        expect(verifyFailLine(task("exit 1: ✔ adds two positive numbers\nmore"), undefined)).toBe("exit 1");
        expect(verifyFailLine(task("timed out after 20m"), { taskid: "t-1" } as DagTaskDigest)).toBe(
            "timed out after 20m"
        );
    });

    it("is undefined with no verifyerror", () => {
        expect(verifyFailLine(task(undefined), undefined)).toBeUndefined();
        expect(verifyFailLine(task(""), undefined)).toBeUndefined();
    });
});
