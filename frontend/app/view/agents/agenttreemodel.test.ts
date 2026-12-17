import { describe, expect, it } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import {
    buildAgentTree,
    doneFoldLabel,
    placeJobs,
    rowFocusKey,
    runRowLine,
    stageOutcome,
    stageRowAge,
    stageSubline,
    stageVerdictText,
    treeAgentCount,
    treeFocusOrder,
    UNGROUPED_PROJECT,
    withJobRows,
    workerRowTone,
    type AgentTreeRow,
    type TreeFolds,
} from "./agenttreemodel";
import type { BuilderCheckRecord } from "./brainstormmodel";
import { finalRowFocusId } from "./finalstage";
import { endedReviewerId, endedWorkerId, lineageOf, type Lineage, type RunInfo } from "./runlineage";

function vm(id: string, state: AgentVM["state"], path?: string): AgentVM {
    return { id, name: id, task: "", state, transcriptPath: path };
}

// transcript paths whose project segment (after "projects/") is the repo dir
const WAVE = "/home/u/.claude/projects/home-u-waveterm/abc.jsonl"; // -> "waveterm"
const LOOM = "/home/u/.claude/projects/home-u-loom/def.jsonl"; // -> "loom"

describe("buildAgentTree", () => {
    it("returns [] for no agents", () => {
        expect(buildAgentTree([])).toEqual([]);
    });

    it("emits one group header then its parents", () => {
        const agents = [vm("a", "working", WAVE), vm("b", "idle", WAVE)];
        const rows = buildAgentTree(agents);
        expect(rows.map((r) => r.kind)).toEqual(["group", "parent", "parent"]);
        expect(rows[0]).toMatchObject({ kind: "group", project: "waveterm", count: 2, attn: 0 });
    });

    it("counts asking agents in the group's attn", () => {
        const agents = [vm("a", "asking", WAVE), vm("b", "working", WAVE)];
        const rows = buildAgentTree(agents);
        expect(rows[0]).toMatchObject({ kind: "group", attn: 1 });
    });

    it("groups by project in the roster's first-seen order", () => {
        const agents = [vm("l", "working", LOOM), vm("w", "working", WAVE)];
        const groups = buildAgentTree(agents).filter((r) => r.kind === "group");
        expect(groups.map((g: any) => g.project)).toEqual(["loom", "waveterm"]);
    });

    it("falls back to UNGROUPED_PROJECT when no transcript path", () => {
        const rows = buildAgentTree([vm("a", "idle")]);
        expect(rows[0]).toMatchObject({ kind: "group", project: UNGROUPED_PROJECT });
    });

    it("rows follow roster order, pinned first", () => {
        const pinned = (a: AgentVM): AgentVM => ({ ...a, pinned: true });
        const agents = [
            vm("l", "working", LOOM),
            vm("a", "idle", WAVE),
            pinned(vm("c", "working", WAVE)),
            vm("x", "working", WAVE),
            pinned(vm("b", "working", WAVE)),
        ];
        const rows = buildAgentTree(agents);
        expect(rows.map((r: any) => (r.kind === "group" ? r.project : r.agent.id))).toEqual([
            "loom",
            "l",
            "waveterm",
            "c",
            "b",
            "a",
            "x",
        ]);
    });
});

describe("buildAgentTree with agent-started workers", () => {
    const worker = (id: string, parentTabId: string, path = WAVE): AgentVM => ({
        ...vm(id, "working", path),
        parentTabId,
    });
    const shape = (rows: AgentTreeRow[]) =>
        rows.map((r: any) => (r.kind === "group" ? `${r.project}:${r.count}` : `${r.agent.id}@${r.depth ?? 0}`));

    it("nests a worker under its parent and a worker's worker under it, in roster order", () => {
        const agents = [
            worker("w2", "w1"),
            vm("other", "idle", WAVE),
            worker("w1", "p"),
            vm("p", "idle", WAVE),
            worker("w3", "p"),
        ];
        expect(shape(buildAgentTree(agents))).toEqual(["waveterm:5", "other@0", "p@0", "w1@1", "w2@2", "w3@1"]);
    });

    it("keeps a row for workers whose parents name each other", () => {
        const agents = [worker("a", "b"), worker("b", "a")];
        expect(shape(buildAgentTree(agents))).toEqual(["waveterm:2", "a@0", "b@0"]);
    });

    it("gives a worker whose parent is not in the roster a top-level row in its own project", () => {
        const agents = [vm("p", "idle", WAVE), worker("orphan", "gone", LOOM)];
        expect(shape(buildAgentTree(agents))).toEqual(["waveterm:1", "p@0", "loom:1", "orphan@0"]);
    });

    it("counts an asking worker in its parent's group attn", () => {
        const agents = [vm("p", "idle", WAVE), { ...worker("w", "p"), state: "asking" as const }];
        expect(buildAgentTree(agents)[0]).toMatchObject({ kind: "group", count: 2, attn: 1 });
    });

    it("places the worker in the focus order right after its parent", () => {
        const agents = [worker("w", "p"), vm("a", "idle", WAVE), vm("p", "idle", WAVE)];
        expect(treeFocusOrder(buildAgentTree(agents), [])).toEqual(["a", "p", "w"]);
    });
});

describe("rowFocusKey and treeFocusOrder", () => {
    const task = (id: string, state: string, merged = false): TaskNode =>
        ({ id, label: id, state, merged }) as TaskNode;
    const run = (tasks: TaskNode[], final?: TaskGroup["final"]): RunInfo => ({
        runId: "run-1",
        channelId: "ch",
        title: "t",
        project: "waveterm",
        dag: { oid: "dag-1", runid: "run-1", tasks, final } as TaskGroup,
    });
    const agent = (id: string, runId?: string): AgentVM => ({ ...vm(id, "working", WAVE), project: "waveterm", runId });

    it("rowFocusKey for each row kind", () => {
        const r = run([task("t-1", "running"), task("t-2", "done"), task("t-3", "verifying", true)], {
            state: "verifying",
            round: 1,
            verifierrunid: "vr",
        } as TaskGroup["final"]);
        const a = agent("a");
        expect(rowFocusKey({ kind: "group", project: "p", count: 1, attn: 0 })).toBeUndefined();
        expect(rowFocusKey({ kind: "parent", agent: a, project: "p" })).toBe("a");
        expect(rowFocusKey({ kind: "check", agent: a, project: "p", stageRole: "x", state: "reading" })).toBe("a");
        expect(rowFocusKey({ kind: "lead", agent: a, project: "p", run: r, open: true, live: 0 })).toBe("a");
        expect(rowFocusKey({ kind: "stage", agent: a, project: "p", run: r, stageRole: "x" })).toBe("a");
        expect(rowFocusKey({ kind: "run", project: "p", run: r, open: true, live: 0 })).toBeUndefined();
        expect(
            rowFocusKey({
                kind: "done",
                project: "p",
                run: r,
                count: 1,
                merged: 1,
                skipped: 0,
                cancelled: 0,
                stages: 0,
                planReviews: 0,
                failedReviews: 0,
                open: true,
            })
        ).toBeUndefined();
        expect(rowFocusKey({ kind: "queued", project: "p", run: r, count: 1, open: true })).toBeUndefined();
        // a live worker is its tab; a done task, or one merged with its tab reaped, is its ended worker
        const [running, done, merged] = r.dag.tasks;
        expect(rowFocusKey({ kind: "worker", agent: a, project: "p", run: r, task: running })).toBe("a");
        expect(rowFocusKey({ kind: "worker", project: "p", run: r, task: running })).toBeUndefined();
        expect(rowFocusKey({ kind: "worker", agent: a, project: "p", run: r, task: done })).toBe(
            endedWorkerId("run-1", "t-2")
        );
        expect(rowFocusKey({ kind: "worker", project: "p", run: r, task: merged })).toBe(endedWorkerId("run-1", "t-3"));
        expect(rowFocusKey({ kind: "worker", agent: a, project: "p", run: r, task: done, nested: true })).toBe("a");
        // the final stage is its verifier's session while that is in the roster, else the stage itself
        expect(rowFocusKey({ kind: "final", project: "p", run: r, agent: agent("v", "vr") })).toBe("v");
        expect(rowFocusKey({ kind: "final", project: "p", run: r })).toBe(finalRowFocusId(r, []));
    });

    it("treeFocusOrder appends terminals after the rows", () => {
        const rows = buildAgentTree([agent("a"), agent("b")]);
        const t = { ...vm("t", "idle"), kind: "terminal" } as AgentVM;
        expect(treeFocusOrder(rows, [t])).toEqual(["a", "b", "t"]);
    });

    it("treeFocusOrder skips workers of a folded run", () => {
        const r = run([task("t-1", "running")]);
        const lineage: Lineage = {
            roles: { lead: { kind: "lead", runId: "run-1" }, w: { kind: "worker", leadRunId: "run-1", taskId: "t-1" } },
            runs: { "run-1": r },
        };
        const agents = [agent("lead"), agent("w"), agent("solo")];
        expect(treeFocusOrder(buildAgentTree(agents, lineage), [])).toEqual(["lead", "w", "solo"]);
        const folds = {
            collapsed: new Set(["run-1"]),
            doneOpen: new Map<string, number>(),
            queuedOpen: new Set<string>(),
            extrasOpen: new Set<string>(),
            landedOpen: new Set<string>(),
        };
        expect(treeFocusOrder(buildAgentTree(agents, lineage, folds), [])).toEqual(["lead", "solo"]);
    });
});

describe("buildAgentTree with a builder check", () => {
    // the brainstorming agent's tab names its check's run (brainstorm:checkrun); the reviewer's tab is that run's
    const brainstorm = (state: BuilderCheckRecord["state"], runId = "chk-1"): AgentVM => ({
        ...vm("bs", "idle", WAVE),
        builderCheck: { state, ts: 1, runId },
    });
    const reviewer = (state: AgentVM["state"] = "working", path = WAVE): AgentVM => ({
        ...vm("rv", state, path),
        runId: "chk-1",
    });
    const shape = (rows: AgentTreeRow[]) =>
        rows.map((r) =>
            r.kind === "group"
                ? `group:${r.project}:${r.count}:${r.attn}`
                : r.kind === "check"
                  ? `  check:${r.agent.id}:${r.state}`
                  : `${r.kind}:${"agent" in r ? r.agent?.id : ""}`
        );

    it("nests the reviewer under the brainstorm that started it, wherever the roster orders it", () => {
        const rows = buildAgentTree([reviewer(), vm("other", "idle", WAVE), brainstorm("reading")]);
        expect(shape(rows)).toEqual(["group:waveterm:3:0", "parent:other", "parent:bs", "  check:rv:reading"]);
    });

    it("keeps the reviewer under the brainstorm after the check answers or fails", () => {
        for (const state of ["answered", "failed"] as const) {
            const rows = buildAgentTree([brainstorm(state), reviewer("idle")]);
            expect(shape(rows)).toEqual(["group:waveterm:2:0", "parent:bs", `  check:rv:${state}`]);
        }
    });

    it("gives the reviewer its own row once the brainstorm's tab is gone", () => {
        const rows = buildAgentTree([reviewer(), vm("other", "idle", WAVE)]);
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "parent:rv", "parent:other"]);
    });

    it("gives the reviewer its own row when the brainstorm's record names another check", () => {
        const rows = buildAgentTree([brainstorm("reading", "chk-2"), reviewer()]);
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "parent:bs", "parent:rv"]);
    });

    it("counts the reviewer in the brainstorm's group, and in its attn while it asks", () => {
        const rows = buildAgentTree([brainstorm("reading"), reviewer("asking")]);
        expect(shape(rows)).toEqual(["group:waveterm:2:1", "parent:bs", "  check:rv:reading"]);
        expect(treeAgentCount(rows)).toBe(2);
    });

    it("draws the reviewer in the brainstorm's group, leaving no group for its own project", () => {
        const rows = buildAgentTree([brainstorm("reading"), reviewer("working", LOOM)]);
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "parent:bs", "  check:rv:reading"]);
    });

    it("leaves the reviewer its own row when the brainstorm's row is a run's", () => {
        const r: RunInfo = { runId: "run-1", channelId: "ch", title: "t", project: "waveterm" };
        const rows = buildAgentTree([brainstorm("reading"), reviewer()], {
            roles: { bs: { kind: "lead", runId: "run-1" } },
            runs: { "run-1": r },
        });
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "lead:bs", "parent:rv"]);
    });
});

describe("buildAgentTree with a brainstorm judge", () => {
    // the brainstorming agent's tab names its judge's run (brainstorm:judgerun) as it names its check's
    const brainstorm = (judge?: BuilderCheckRecord, check?: BuilderCheckRecord): AgentVM => ({
        ...vm("bs", "idle", WAVE),
        ...(judge ? { brainstormJudge: judge } : {}),
        ...(check ? { builderCheck: check } : {}),
    });
    const session = (id: string, runId: string, state: AgentVM["state"] = "working"): AgentVM => ({
        ...vm(id, state, WAVE),
        runId,
    });
    const shape = (rows: AgentTreeRow[]) =>
        rows.map((r) =>
            r.kind === "group"
                ? `group:${r.project}:${r.count}:${r.attn}`
                : r.kind === "check"
                  ? `  check:${r.agent.id}:${r.stageRole}:${r.state}`
                  : `${r.kind}:${"agent" in r ? r.agent?.id : ""}`
        );

    it("nests the judge's session under the agent whose record names its run, with the judge's role and state", () => {
        const rows = buildAgentTree([session("jd", "jdg-1"), brainstorm({ state: "reading", ts: 1, runId: "jdg-1" })]);
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "parent:bs", "  check:jd:brainstorm-judge:reading"]);
        for (const state of ["answered", "failed"] as const) {
            const later = buildAgentTree([
                brainstorm({ state, ts: 1, runId: "jdg-1" }),
                session("jd", "jdg-1", "idle"),
            ]);
            expect(shape(later)).toEqual(["group:waveterm:2:0", "parent:bs", `  check:jd:brainstorm-judge:${state}`]);
        }
    });

    it("nests both sessions under one agent that holds both records, each with its own role and state", () => {
        const rows = buildAgentTree([
            session("rv", "chk-1"),
            session("jd", "jdg-1"),
            brainstorm({ state: "answered", ts: 1, runId: "jdg-1" }, { state: "reading", ts: 1, runId: "chk-1" }),
        ]);
        expect(shape(rows)).toEqual([
            "group:waveterm:3:0",
            "parent:bs",
            "  check:rv:builder-check:reading",
            "  check:jd:brainstorm-judge:answered",
        ]);
        expect(treeAgentCount(rows)).toBe(3);
    });

    it("gives the judge's session a plain row once the brainstorming agent is gone", () => {
        const rows = buildAgentTree([session("jd", "jdg-1"), vm("other", "idle", WAVE)]);
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "parent:jd", "parent:other"]);
    });

    it("counts the judge in the agent's group, and in its attn while it asks", () => {
        const rows = buildAgentTree([
            brainstorm({ state: "reading", ts: 1, runId: "jdg-1" }),
            session("jd", "jdg-1", "asking"),
        ]);
        expect(shape(rows)).toEqual(["group:waveterm:2:1", "parent:bs", "  check:jd:brainstorm-judge:reading"]);
        expect(treeAgentCount(rows)).toBe(2);
    });
});

describe("buildAgentTree with a quick judge", () => {
    // a /judge's run names the agent it judges by that agent's Claude session (brainstormlead claude:<session id>)
    const AGENT_SESSION = "/home/u/.claude/projects/home-u-waveterm/sess-a.jsonl";
    const judgeRun = (oid: string, status: string, report?: string): Run =>
        ({ oid, stagerole: "mini-judge", brainstormlead: "claude:sess-a", status, report }) as Run;
    const judge = (id: string, runId: string): AgentVM => ({ ...vm(id, "working", WAVE), runId });
    const tree = (agents: AgentVM[], runs: Run[]) =>
        buildAgentTree(
            agents,
            lineageOf(agents, {
                run: (id) => runs.find((r) => r.oid === id),
                dag: () => undefined,
                block: () => undefined,
                digests: {},
                channelPath: () => undefined,
                projects: {},
            })
        );
    const shape = (rows: AgentTreeRow[]) =>
        rows.map((r) =>
            r.kind === "group"
                ? `group:${r.project}:${r.count}:${r.attn}`
                : r.kind === "check"
                  ? `  check:${r.agent.id}:${r.stageRole}:${r.state}`
                  : `${r.kind}:${"agent" in r ? r.agent?.id : ""}`
        );

    it.each([
        ["executing", undefined, "reading"],
        ["done", "the verdict", "answered"],
        ["cancelled", undefined, "failed"],
        ["blocked", undefined, "failed"],
    ])("nests a %s judge under the agent whose session its run names, as %s", (status, report, state) => {
        const rows = tree([judge("jd", "jdg-1"), vm("ag", "idle", AGENT_SESSION)], [judgeRun("jdg-1", status, report)]);
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "parent:ag", `  check:jd:mini-judge:${state}`]);
    });

    it("nests two judges of one agent under it", () => {
        const rows = tree(
            [vm("ag", "idle", AGENT_SESSION), judge("jd1", "jdg-1"), judge("jd2", "jdg-2")],
            [judgeRun("jdg-1", "done", "the verdict"), judgeRun("jdg-2", "executing")]
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:3:0",
            "parent:ag",
            "  check:jd1:mini-judge:answered",
            "  check:jd2:mini-judge:reading",
        ]);
    });

    it("gives a judge a plain row once its agent's tab is gone", () => {
        const rows = tree([judge("jd", "jdg-1"), vm("other", "idle", WAVE)], [judgeRun("jdg-1", "executing")]);
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "parent:jd", "parent:other"]);
    });
});

describe("buildAgentTree with run lineage", () => {
    const task = (id: string, state: string): TaskNode => ({ id, label: id, state }) as TaskNode;
    const run = (runId: string, tasks: TaskNode[], digest?: DagStatusDigest): RunInfo => ({
        runId,
        channelId: "ch",
        title: "Resource linking",
        project: "waveterm",
        dag: { oid: "dag-1", runid: runId, tasks } as TaskGroup,
        digest,
    });
    // a worker's own project is the engine's empty spawn name, so nesting must not depend on it
    const agent = (id: string, state: AgentVM["state"], project = "waveterm"): AgentVM => ({
        id,
        name: id,
        task: "",
        state,
        project,
        transcriptPath: project ? undefined : LOOM,
    });
    const lineage = (runs: RunInfo[], roles: Lineage["roles"]): Lineage => ({
        roles,
        runs: Object.fromEntries(runs.map((r) => [r.runId, r])),
    });
    const shape = (rows: AgentTreeRow[]) =>
        rows.map((r) => {
            switch (r.kind) {
                case "group":
                    return `group:${r.project}:${r.count}:${r.attn}`;
                case "worker":
                    return `${r.nested ? "  nested" : "worker"}:${r.task.id}:${r.agent?.id ?? "-"}${r.extras ? `:+${r.extras}${r.extrasOpen ? "v" : ">"}` : ""}`;
                case "done":
                    return `done:${r.count}${r.stages ? `+${r.stages}` : ""}:${r.open}`;
                case "queued":
                    return `${r.kind}:${r.count}:${r.open}`;
                case "parent":
                    return `parent:${r.agent.id}`;
                case "check":
                    return `check:${r.agent.id}:${r.state}`;
                case "stage":
                    return `stage:${r.stageRole}:${r.agent.id}${r.lens ? `@${r.lens}` : ""}${r.outcome ? `:${r.outcome}` : ""}`;
                case "final":
                    return `final:${r.agent?.id ?? "-"}`;
                case "lead":
                case "run":
                    return `${r.kind}:${r.run.runId}:${r.live}`;
                default:
                    return r.kind;
            }
        });

    it("lifts a pinned lead to the top of its project with its workers under it", () => {
        const r = run("run-1", [task("t-1", "running")]);
        const rows = buildAgentTree(
            [agent("solo", "idle"), { ...agent("lead", "working"), pinned: true }, agent("w1", "working", "")],
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                w1: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
            })
        );
        expect(shape(rows)).toEqual(["group:waveterm:3:0", "lead:run-1:1", "worker:t-1:w1", "parent:solo"]);
    });

    it("keeps a row for a task whose worker's tab was reaped while its merge verifies", () => {
        const r = run("run-1", [
            task("t-1", "verifying"),
            task("t-2", "running"),
            task("t-3", "skipped"),
            task("t-4", "pending"),
        ]);
        const rows = buildAgentTree(
            [agent("lead", "working"), agent("w2", "working", "")],
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                w2: { kind: "worker", leadRunId: "run-1", taskId: "t-2" },
            })
        );
        // the verifying task is under way but has no session, so neither count takes it; the skipped one folds with
        // what finished
        expect(shape(rows)).toEqual([
            "group:waveterm:2:0",
            "lead:run-1:1",
            "done:0:false",
            "worker:t-1:-",
            "worker:t-2:w2",
            "queued:1:false",
        ]);
    });

    // F3: a worker tab that joins the roster before its own run object loads
    it("puts a worker whose run has not loaded in its task's row, never a row of its own", () => {
        const dag = {
            oid: "dag-1",
            runid: "run-1",
            tasks: [{ id: "t-1", label: "t-1", state: "running", runid: "child" }],
        };
        const leadRun = { oid: "run-1", dagoref: "dag-1", mode: "orchestrator" } as Run;
        const agents = [agent("lead", "working"), { ...agent("w1", "working", ""), runId: "child" }];
        const loaded = lineageOf([{ ...agents[0], runId: "run-1" }, agents[1]], {
            run: (id) => (id === "run-1" ? leadRun : undefined),
            dag: (id) => (id === "dag-1" ? (dag as TaskGroup) : undefined),
            block: () => undefined,
            digests: {},
            channelPath: () => undefined,
            projects: {},
        });
        expect(shape(buildAgentTree(agents, loaded))).toEqual(["group:waveterm:2:0", "lead:run-1:1", "worker:t-1:w1"]);
    });

    it("nests the engine's stage sessions under their run, between its tasks and its queued fold", () => {
        const r = run("run-1", [task("t-1", "pending")]);
        const rows = buildAgentTree(
            [agent("lead", "idle"), agent("rev", "working", "")],
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                rev: { kind: "stage", leadRunId: "run-1", stageRole: "plan-reviewer" },
            })
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:2:0",
            "lead:run-1:1",
            "stage:plan-reviewer:rev",
            "queued:1:false",
        ]);
    });

    it("places a stage session's run in its place when the lead is not in the roster", () => {
        const r = run("run-1", [task("t-1", "done")]);
        const rows = buildAgentTree(
            [agent("ver", "working", "")],
            lineage([r], { ver: { kind: "stage", leadRunId: "run-1", stageRole: "verifier" } })
        );
        expect(shape(rows)).toEqual(["group:waveterm:1:0", "run:run-1:1", "done:1:false", "stage:verifier:ver"]);
    });

    describe("a lane tip at the merge gate (D6)", () => {
        const gated = (mergestate: string) =>
            run("run-1", [task("t-1", "done"), task("t-2", "done"), task("t-3", "verifying")], {
                tasks: [
                    { taskid: "t-1", mergestate: "merged" },
                    { taskid: "t-2", mergestate, ...(mergestate === "held" ? { mergeheldby: "t-3" } : {}) },
                ],
            } as DagStatusDigest);
        const roles: Lineage["roles"] = { lead: { kind: "lead", runId: "run-1" } };
        const gateOf = (rows: AgentTreeRow[]) =>
            rows.flatMap((r) => (r.kind === "worker" && r.task.id === "t-2" ? [r.gate] : []));

        it("keeps a held tip among the live rows with the gate's line, out of the done fold", () => {
            const rows = buildAgentTree([agent("lead", "idle")], lineage([gated("held")], roles));
            expect(shape(rows)).toEqual([
                "group:waveterm:1:0",
                "lead:run-1:0",
                "done:1:false",
                "worker:t-2:-",
                "worker:t-3:-",
            ]);
            expect(gateOf(rows)).toEqual(["merge ready · waits on t-3's Verify"]);
        });

        it("keeps a ready tip live too, reading merge ready", () => {
            const rows = buildAgentTree([agent("lead", "idle")], lineage([gated("ready")], roles));
            expect(shape(rows)).toContain("worker:t-2:-");
            expect(gateOf(rows)).toEqual(["merge ready"]);
        });

        it("folds a done task past the gate as before", () => {
            const rows = buildAgentTree([agent("lead", "idle")], lineage([gated("merged")], roles));
            expect(shape(rows)).toEqual(["group:waveterm:1:0", "lead:run-1:0", "done:2:false", "worker:t-3:-"]);
        });
    });

    describe("a stage session with a verdict", () => {
        const stageAgent = (id: string, runId: string) => ({ ...agent(id, "idle", ""), runId });
        // run 6c7652be's shape: round 1's plan review failed, round 2's follow-up passed, the final verifier is judging
        const finishing = () => {
            const r = run("run-1", [task("t-1", "done"), task("t-2", "done")]);
            r.dag.planreview = {
                state: "passed",
                round: 2,
                reviewers: [{ lens: "followup", state: "passed", runid: "rv2" }],
            };
            r.dag.final = { state: "final", round: 1, verifierrunid: "ver" };
            const roles: Lineage["roles"] = {
                lead: { kind: "lead", runId: "run-1" },
                rev2: { kind: "stage", leadRunId: "run-1", stageRole: "plan-reviewer" },
                rev1: { kind: "stage", leadRunId: "run-1", stageRole: "plan-reviewer" },
                ver: { kind: "stage", leadRunId: "run-1", stageRole: "verifier" },
            };
            const agents = [
                agent("lead", "idle"),
                stageAgent("rev2", "rv2"),
                stageAgent("rev1", "rv1"),
                { ...stageAgent("ver", "ver"), state: "working" as const },
            ];
            return { r, roles, agents };
        };

        it("folds into the done fold, and only a stage still judging counts as live", () => {
            const { r, roles, agents } = finishing();
            const rows = buildAgentTree(agents, lineage([r], roles));
            expect(shape(rows)).toEqual(["group:waveterm:2:0", "lead:run-1:1", "done:2+2:false", "final:ver"]);
        });

        it("lists the plan reviews oldest round first, before the tasks, and a final verdict after them", () => {
            const { r, roles, agents } = finishing();
            r.dag.final = { state: "passed", round: 1, verifierrunid: "ver" };
            const folds = {
                collapsed: new Set<string>(),
                doneOpen: new Map([["run-1", 2]]),
                queuedOpen: new Set<string>(),
                extrasOpen: new Set<string>(),
                landedOpen: new Set<string>(),
            };
            const rows = buildAgentTree(agents, lineage([r], roles), folds);
            expect(shape(rows)).toEqual([
                "group:waveterm:1:0",
                "lead:run-1:0",
                "done:2+3:true",
                "stage:plan-reviewer:rev1:failed",
                "stage:plan-reviewer:rev2@followup:passed",
                "worker:t-1:-",
                "worker:t-2:-",
                "final:ver",
            ]);
        });

        it("reads an earlier final round's verifier as failed", () => {
            const r = run("run-1", [task("t-1", "done")]);
            r.dag.final = { state: "final", round: 2, verifierrunid: "ver2" };
            const rows = buildAgentTree(
                [stageAgent("ver1", "ver1"), { ...stageAgent("ver2", "ver2"), state: "working" as const }],
                lineage([r], {
                    ver1: { kind: "stage", leadRunId: "run-1", stageRole: "verifier" },
                    ver2: { kind: "stage", leadRunId: "run-1", stageRole: "verifier" },
                })
            );
            expect(shape(rows)).toEqual(["group:waveterm:1:0", "run:run-1:1", "done:1+1:false", "final:ver2"]);
        });

        describe("a plan reviewer", () => {
            const reviewing = (round: number, reviewers: PlanReviewer[]) => {
                const r = run("run-1", [task("t-1", "pending")]);
                r.dag.planreview = { state: "reviewing", round, reviewers };
                return r;
            };
            const roundOne: PlanReviewer[] = [
                { lens: "full", state: "passed", runid: "rv-full" },
                { lens: "spec", state: "failed", runid: "rv-spec" },
                { lens: "order", state: "lost", runid: "rv-order" },
                { lens: "tests", state: "reviewing", runid: "rv-tests" },
                { lens: "final", state: "passed", runid: "rv-final" },
            ];

            it("reads its own verdict, a lost one as failed and one still reviewing as none", () => {
                const r = reviewing(1, roundOne);
                expect(roundOne.map((rv) => stageOutcome(r, "plan-reviewer", rv.runid))).toEqual([
                    "passed",
                    "failed",
                    "failed",
                    undefined,
                    "passed",
                ]);
            });

            it("reads a round-1 reviewer as failed in round 2, whatever its own verdict was", () => {
                const r = reviewing(2, [{ lens: "followup", state: "reviewing", runid: "rv-followup" }]);
                expect(stageOutcome(r, "plan-reviewer", "rv-full")).toBe("failed");
                expect(stageOutcome(r, "plan-reviewer", "rv-followup")).toBeUndefined();
            });

            it("names its lens on its row", () => {
                const r = reviewing(1, roundOne);
                const rows = buildAgentTree(
                    [agent("lead", "idle"), stageAgent("full", "rv-full"), stageAgent("spec", "rv-spec")],
                    lineage([r], {
                        lead: { kind: "lead", runId: "run-1" },
                        full: { kind: "stage", leadRunId: "run-1", stageRole: "plan-reviewer" },
                        spec: { kind: "stage", leadRunId: "run-1", stageRole: "plan-reviewer" },
                    }),
                    {
                        collapsed: new Set<string>(),
                        doneOpen: new Map([["run-1", 0]]),
                        queuedOpen: new Set<string>(),
                        extrasOpen: new Set<string>(),
                        landedOpen: new Set<string>(),
                    }
                );
                expect(shape(rows).filter((s) => s.startsWith("stage:"))).toEqual([
                    "stage:plan-reviewer:spec@spec:failed",
                    `stage:plan-reviewer:${endedReviewerId("run-1", "rv-order")}@order:failed`,
                    "stage:plan-reviewer:full@full:passed",
                    `stage:plan-reviewer:${endedReviewerId("run-1", "rv-final")}@final:passed`,
                ]);
            });

            // the engine stops a reviewer with its tab once its verdict is recorded, so the dag alone still has it
            describe("whose tab the engine closed after its verdict", () => {
                const failedRound = () => {
                    const r = run("run-1", [task("t-1", "pending")]);
                    r.dag.planreview = {
                        state: "failed",
                        round: 1,
                        reviewers: [
                            { lens: "full", state: "passed", runid: "rv-full" },
                            { lens: "second", state: "failed", runid: "rv-second" },
                        ],
                    };
                    return r;
                };
                const LEAD_ONLY: Lineage["roles"] = { lead: { kind: "lead", runId: "run-1" } };
                const doneOpen = {
                    collapsed: new Set<string>(),
                    doneOpen: new Map([["run-1", 0]]),
                    queuedOpen: new Set<string>(),
                    extrasOpen: new Set<string>(),
                    landedOpen: new Set<string>(),
                };

                it("reads every row of a review the human accepted as accepted by you, in plan review words", () => {
                    const r = failedRound();
                    r.dag.planreview = { ...r.dag.planreview, state: "accepted", round: 2 };
                    const rows = buildAgentTree(
                        [agent("lead", "idle"), stageAgent("old", "rv-round-1")],
                        lineage([r], {
                            ...LEAD_ONLY,
                            old: { kind: "stage", leadRunId: "run-1", stageRole: "plan-reviewer" },
                        }),
                        doneOpen
                    );
                    // the round-1 tab, older, stays first; the stage's accepted wins over a reviewer's own failed
                    expect(shape(rows).filter((s) => s.startsWith("stage:"))).toEqual([
                        "stage:plan-reviewer:old:accepted",
                        `stage:plan-reviewer:${endedReviewerId("run-1", "rv-full")}@full:accepted`,
                        `stage:plan-reviewer:${endedReviewerId("run-1", "rv-second")}@second:accepted`,
                    ]);
                    expect(stageVerdictText("accepted")).toBe("accepted by you");
                    const done = rows.find((row) => row.kind === "done");
                    expect(done?.kind === "done" && doneFoldLabel(done)).toBe("3 plan reviews");
                });

                it("keeps a row from the dag, with its lens and verdict, in the done fold", () => {
                    const r = failedRound();
                    expect(shape(buildAgentTree([agent("lead", "idle")], lineage([r], LEAD_ONLY)))).toEqual([
                        "group:waveterm:1:0",
                        "lead:run-1:0",
                        "done:0+2:false",
                        "queued:1:false",
                    ]);
                    const rows = buildAgentTree([agent("lead", "idle")], lineage([r], LEAD_ONLY), doneOpen);
                    expect(shape(rows)).toEqual([
                        "group:waveterm:1:0",
                        "lead:run-1:0",
                        "done:0+2:true",
                        `stage:plan-reviewer:${endedReviewerId("run-1", "rv-second")}@second:failed`,
                        `stage:plan-reviewer:${endedReviewerId("run-1", "rv-full")}@full:passed`,
                        "queued:1:false",
                    ]);
                    const stage = rows.find((row) => row.kind === "stage");
                    expect(stage && rowFocusKey(stage)).toBe(endedReviewerId("run-1", "rv-second"));
                });

                // W1-42: a green check over two failed rows
                it.each<[string, Partial<PlanReviewStage>, number]>([
                    ["failed", {}, 1],
                    [
                        "failed and at its next round",
                        {
                            state: "reviewing",
                            round: 2,
                            pastrounds: [{ round: 1, reviewers: failedRound().dag.planreview.reviewers }],
                            reviewers: [{ lens: "followup", state: "reviewing", runid: "rv-2" }],
                        },
                        1,
                    ],
                    [
                        "passed after a failed round",
                        {
                            state: "passed",
                            round: 2,
                            pastrounds: [{ round: 1, reviewers: failedRound().dag.planreview.reviewers }],
                            reviewers: [{ lens: "followup", state: "passed", runid: "rv-2" }],
                        },
                        0,
                    ],
                    ["accepted by you", { state: "accepted" }, 0],
                ])("counts the failed sessions of a review that %s", (_name, review, want) => {
                    const r = failedRound();
                    r.dag.planreview = { ...r.dag.planreview, ...review };
                    const folded = buildAgentTree([agent("lead", "idle")], lineage([r], LEAD_ONLY));
                    expect(folded.find((row) => row.kind === "done")).toMatchObject({ failedReviews: want });
                    const open = buildAgentTree([agent("lead", "idle")], lineage([r], LEAD_ONLY), doneOpen);
                    expect(open.find((row) => row.kind === "done")).toMatchObject({ open: true, failedReviews: want });
                });

                it("gives a reviewer whose tab is still in the roster only that tab's row", () => {
                    const r = failedRound();
                    const rows = buildAgentTree(
                        [agent("lead", "idle"), stageAgent("full", "rv-full")],
                        lineage([r], {
                            ...LEAD_ONLY,
                            full: { kind: "stage", leadRunId: "run-1", stageRole: "plan-reviewer" },
                        }),
                        doneOpen
                    );
                    expect(shape(rows).filter((s) => s.startsWith("stage:"))).toEqual([
                        `stage:plan-reviewer:${endedReviewerId("run-1", "rv-second")}@second:failed`,
                        "stage:plan-reviewer:full@full:passed",
                    ]);
                });

                const stageRounds = (rows: AgentTreeRow[]) =>
                    rows.flatMap((row) => (row.kind === "stage" ? [row.round] : []));

                it("gives a one-round review's rows no round", () => {
                    const rows = buildAgentTree([agent("lead", "idle")], lineage([failedRound()], LEAD_ONLY), doneOpen);
                    expect(stageRounds(rows)).toEqual([undefined, undefined]);
                });

                it("reads a review stored without past rounds as one round", () => {
                    const r = failedRound();
                    r.dag.planreview = { ...r.dag.planreview, round: 2, pastrounds: undefined };
                    const rows = buildAgentTree([agent("lead", "idle")], lineage([r], LEAD_ONLY), doneOpen);
                    expect(stageRounds(rows)).toEqual([undefined, undefined]);
                });

                describe("of a review with an earlier round", () => {
                    const twoRounds = (state: string) => {
                        const r = run("run-1", [task("t-1", "pending")]);
                        r.dag.planreview = {
                            state,
                            round: 2,
                            reviewers: [{ lens: "followup", state: "passed", runid: "rv2-followup" }],
                            pastrounds: [
                                {
                                    round: 1,
                                    reviewers: [
                                        { lens: "full", state: "failed", runid: "rv1-full" },
                                        { lens: "second", state: "failed", runid: "rv1-second" },
                                    ],
                                },
                            ],
                        };
                        return r;
                    };

                    it("lists every round's reviewers oldest round first, each with its round", () => {
                        const rows = buildAgentTree(
                            [agent("lead", "idle")],
                            lineage([twoRounds("passed")], LEAD_ONLY),
                            doneOpen
                        );
                        expect(shape(rows)).toEqual([
                            "group:waveterm:1:0",
                            "lead:run-1:0",
                            "done:0+3:true",
                            `stage:plan-reviewer:${endedReviewerId("run-1", "rv1-full")}@full:failed`,
                            `stage:plan-reviewer:${endedReviewerId("run-1", "rv1-second")}@second:failed`,
                            `stage:plan-reviewer:${endedReviewerId("run-1", "rv2-followup")}@followup:passed`,
                            "queued:1:false",
                        ]);
                        expect(stageRounds(rows)).toEqual([1, 1, 2]);
                        const done = rows.find((row) => row.kind === "done");
                        expect(done?.kind === "done" && done.planReviews).toBe(3);
                    });

                    it("reads a past round's reviewer by its own verdict in a review the human accepted", () => {
                        const r = twoRounds("accepted");
                        r.dag.planreview.pastrounds[0].reviewers[1].state = "passed";
                        const rows = buildAgentTree([agent("lead", "idle")], lineage([r], LEAD_ONLY), doneOpen);
                        expect(shape(rows).filter((s) => s.startsWith("stage:"))).toEqual([
                            `stage:plan-reviewer:${endedReviewerId("run-1", "rv1-full")}@full:failed`,
                            `stage:plan-reviewer:${endedReviewerId("run-1", "rv1-second")}@second:passed`,
                            `stage:plan-reviewer:${endedReviewerId("run-1", "rv2-followup")}@followup:accepted`,
                        ]);
                        expect(stageRounds(rows)).toEqual([1, 1, 2]);
                        expect(stageOutcome(r, "plan-reviewer", "rv1-full")).toBe("failed");
                        expect(stageOutcome(r, "plan-reviewer", "rv2-followup")).toBe("accepted");
                    });

                    it("places a past round's reviewer whose tab is still in the roster in its round", () => {
                        const rows = buildAgentTree(
                            [agent("lead", "idle"), stageAgent("old", "rv1-second")],
                            lineage([twoRounds("passed")], {
                                ...LEAD_ONLY,
                                old: { kind: "stage", leadRunId: "run-1", stageRole: "plan-reviewer" },
                            }),
                            doneOpen
                        );
                        // within a round, a tab still in the roster lists before the rows the dag gives
                        expect(shape(rows).filter((s) => s.startsWith("stage:"))).toEqual([
                            "stage:plan-reviewer:old@second:failed",
                            `stage:plan-reviewer:${endedReviewerId("run-1", "rv1-full")}@full:failed`,
                            `stage:plan-reviewer:${endedReviewerId("run-1", "rv2-followup")}@followup:passed`,
                        ]);
                        expect(stageRounds(rows)).toEqual([1, 1, 2]);
                    });
                });
            });
        });

        it("stays live while the dag has no verdict for it", () => {
            const r = run("run-1", [task("t-1", "pending")]);
            r.dag.planreview = { state: "reviewing", round: 1 };
            const rows = buildAgentTree(
                [agent("lead", "idle"), { ...stageAgent("rev1", "rv1"), state: "working" }],
                lineage([r], {
                    lead: { kind: "lead", runId: "run-1" },
                    rev1: { kind: "stage", leadRunId: "run-1", stageRole: "plan-reviewer" },
                })
            );
            expect(shape(rows)).toEqual([
                "group:waveterm:2:0",
                "lead:run-1:1",
                "stage:plan-reviewer:rev1",
                "queued:1:false",
            ]);
        });
    });

    describe("the final stage's row", () => {
        const LEAD: Lineage["roles"] = { lead: { kind: "lead", runId: "run-1" } };
        const VERIFIER: Lineage["roles"][string] = { kind: "stage", leadRunId: "run-1", stageRole: "verifier" };
        const verifierAgent = (id: string, state: AgentVM["state"] = "working") => ({
            ...agent(id, state, ""),
            runId: id,
        });
        const openDone = (count: number) => ({
            collapsed: new Set<string>(),
            doneOpen: new Map([["run-1", count]]),
            queuedOpen: new Set<string>(),
            extrasOpen: new Set<string>(),
            landedOpen: new Set<string>(),
        });
        const staged = (tasks: TaskNode[], status: string, final?: FinalStage) => {
            const r = run("run-1", tasks);
            r.dag.status = status;
            r.dag.final = final;
            return r;
        };
        const tree = (r: RunInfo, verifiers: string[] = [], folds?: ReturnType<typeof openDone>, focusId?: string) =>
            shape(
                buildAgentTree(
                    [agent("lead", "idle"), ...verifiers.map((id) => verifierAgent(id))],
                    lineage([r], { ...LEAD, ...Object.fromEntries(verifiers.map((id) => [id, VERIFIER])) }),
                    folds,
                    focusId
                )
            );

        it("is absent while tasks run and the stage has no state", () => {
            const r = staged([task("t-1", "done"), task("t-2", "running")], "running");
            expect(tree(r)).toEqual(["group:waveterm:1:0", "lead:run-1:0", "done:1:false", "worker:t-2:-"]);
        });

        it("is there once the dag is finalizing, before any verifier session", () => {
            const r = staged([task("t-1", "done")], "finalizing", { state: "checking", round: 1, step: "tree" });
            // a stage at its commands has no session: none for the lead's chip, and no agent for the group
            expect(tree(r)).toEqual(["group:waveterm:1:0", "lead:run-1:0", "done:1:false", "final:-"]);
        });

        it("is the current round's verifier session once that is in the roster, with no second row", () => {
            const r = staged([task("t-1", "done")], "finalizing", {
                state: "verifying",
                round: 1,
                verifierrunid: "v1",
            });
            const rows = tree(r, ["v1"]);
            expect(rows).toEqual(["group:waveterm:2:0", "lead:run-1:1", "done:1:false", "final:v1"]);
            expect(rows.filter((s) => s.startsWith("final:") || s.startsWith("stage:"))).toHaveLength(1);
        });

        it("leaves an earlier round's verifier tab a failed stage row beside it", () => {
            const r = staged([task("t-1", "done")], "finalizing", {
                state: "verifying",
                round: 2,
                verifierrunid: "v2",
            });
            expect(tree(r, ["v1", "v2"], openDone(1))).toEqual([
                "group:waveterm:2:0",
                "lead:run-1:1",
                "done:1+1:true",
                "worker:t-1:-",
                "stage:verifier:v1:failed",
                "final:v2",
            ]);
        });

        it("folds into the finished group once passed, and is counted there", () => {
            const r = staged([task("t-1", "done")], "done", { state: "passed", round: 1 });
            expect(tree(r)).toEqual(["group:waveterm:1:0", "lead:run-1:0", "done:1+1:false"]);
            expect(tree(r, [], openDone(1))).toEqual([
                "group:waveterm:1:0",
                "lead:run-1:0",
                "done:1+1:true",
                "worker:t-1:-",
                "final:-",
            ]);
        });

        it("keeps the finished group open while the passed row is the one being read", () => {
            const r = staged([task("t-1", "done")], "done", { state: "passed", round: 1 });
            expect(tree(r, [], undefined, "final:run-1")).toContain("final:-");
        });

        it("stays out of the fold, and is not live, when failed or unverified", () => {
            for (const state of ["failed", "unverified"]) {
                const r = staged([task("t-1", "done")], "finalizing", { state, round: 1 });
                expect(tree(r)).toEqual(["group:waveterm:1:0", "lead:run-1:0", "done:1:false", "final:-"]);
            }
        });

        it("has a row while a fix round is under way, after the fix tasks and not live", () => {
            const r = staged([task("t-1", "done"), task("t-2", "running"), task("t-3", "pending")], "running", {
                state: "",
                round: 2,
            });
            expect(tree(r)).toEqual([
                "group:waveterm:1:0",
                "lead:run-1:0",
                "done:1:false",
                "worker:t-2:-",
                "final:-",
                "queued:1:false",
            ]);
        });

        it("is a row with no agent when its verifier session is named but not in the roster", () => {
            const r = staged([task("t-1", "done")], "finalizing", {
                state: "verifying",
                round: 1,
                verifierrunid: "v1",
            });
            expect(tree(r)).toEqual(["group:waveterm:1:0", "lead:run-1:0", "done:1:false", "final:-"]);
        });

        it("does not take a verifier session with no run id as the row's agent when no verifier is named", () => {
            const r = staged([task("t-1", "done")], "finalizing");
            const rows = buildAgentTree(
                [agent("lead", "idle"), agent("s1", "working")],
                lineage([r], { ...LEAD, s1: VERIFIER })
            );
            expect(shape(rows)).toEqual([
                "group:waveterm:2:0",
                "lead:run-1:1",
                "done:1:false",
                "stage:verifier:s1",
                "final:-",
            ]);
        });

        it("leaves a verifier session a stage row while the stage is not showing yet", () => {
            const r = staged([task("t-1", "running")], "running", { state: "", round: 1, verifierrunid: "v1" });
            expect(tree(r, ["v1"])).toEqual([
                "group:waveterm:2:0",
                "lead:run-1:1",
                "worker:t-1:-",
                "stage:verifier:v1",
            ]);
        });

        it("gives a verifier session no lens, even when a plan reviewer shares its run", () => {
            const r = staged([task("t-1", "running")], "running", { state: "", round: 1, verifierrunid: "v1" });
            r.dag.planreview = {
                state: "reviewing",
                round: 1,
                reviewers: [{ lens: "full", state: "reviewing", runid: "v1" }],
            };
            const rows = buildAgentTree(
                [agent("lead", "idle"), verifierAgent("v1")],
                lineage([r], { ...LEAD, v1: VERIFIER })
            );
            expect(rows.find((x) => x.kind === "stage")).toMatchObject({ stageRole: "verifier", lens: undefined });
            expect(shape(rows)).toContain("stage:verifier:v1");
        });

        it("counts its verifier's session toward the lead's live only while the stage runs", () => {
            const live = (state: string) =>
                tree(staged([task("t-1", "done")], "finalizing", { state, round: 1, verifierrunid: "v1" }), [
                    "v1",
                ]).find((s) => s.startsWith("lead:"));
            expect(live("final")).toBe("lead:run-1:1");
            expect(live("verifying")).toBe("lead:run-1:1");
            expect(live("failed")).toBe("lead:run-1:0");
            expect(live("passed")).toBe("lead:run-1:0");
        });
    });

    it.each([
        ["the first in the roster, with no tab named by the run", undefined, "lead1", "lead2"],
        ["the tab the run names, over a replaced one before it", ["lead2"], "lead2", "lead1"],
    ])("leads a run with two lead tabs by %s, the other nested under its head", (_, leadTabIds, lead, former) => {
        const r = { ...run("run-1", [task("t-1", "pending")]), leadTabIds };
        const rows = buildAgentTree(
            [agent("lead1", "idle"), agent("lead2", "working")],
            lineage([r], {
                lead1: { kind: "lead", runId: "run-1" },
                lead2: { kind: "lead", runId: "run-1" },
            })
        );
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "lead:run-1:0", `parent:${former}`, "queued:1:false"]);
        expect(rows[1]).toMatchObject({ agent: { id: lead } });
        expect(rows[2]).toMatchObject({ depth: 1 });
    });

    it("places a run whose only lead tabs were replaced as a run row, with them under it", () => {
        const r = { ...run("run-1", [task("t-1", "pending")]), leadTabIds: ["gone"] };
        const rows = buildAgentTree([agent("old", "idle")], lineage([r], { old: { kind: "lead", runId: "run-1" } }));
        expect(shape(rows)).toEqual(["group:waveterm:1:0", "run:run-1:0", "parent:old", "queued:1:false"]);
    });

    it("adds an asking lead to the group's attn on top of the workers waiting on you", () => {
        const r = run("run-1", [task("t-1", "running")]);
        const rows = buildAgentTree(
            [agent("lead", "asking"), agent("w1", "asking", "")],
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                w1: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
            })
        );
        expect(rows[0]).toStrictEqual({ kind: "group", project: "waveterm", count: 2, attn: 2 });
    });

    it("keeps the worker the task is waiting on as the row, and nests the other tabs held first, in roster order", () => {
        const r = run("run-1", [
            { id: "t-1", label: "t-1", state: "running", runid: "work-run", reviewrunid: "review-run" } as TaskNode,
        ]);
        const rows = buildAgentTree(
            [
                agent("lead", "working"),
                { ...agent("old1", "idle", ""), runId: "old-run-1" },
                { ...agent("reviewer", "asking", ""), runId: "review-run" },
                { ...agent("old2", "idle", ""), runId: "old-run-2" },
                { ...agent("worker", "working", ""), runId: "work-run" },
            ],
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                old1: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
                reviewer: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
                old2: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
                worker: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
            })
        );
        // an asking tab opens the fold, even though the others in it are not asking
        expect(shape(rows)).toEqual([
            "group:waveterm:2:1",
            "lead:run-1:2",
            "worker:t-1:worker:+3v",
            "  nested:t-1:reviewer",
            "  nested:t-1:old1",
            "  nested:t-1:old2",
        ]);
    });

    it("leads with the reviewer's tab when the worker's is gone, ahead of an earlier attempt's", () => {
        const rows = buildAgentTree(
            [
                agent("lead", "working"),
                { ...agent("old", "idle", ""), runId: "old-run" },
                { ...agent("reviewer", "working", ""), runId: "review-run" },
            ],
            lineage([reviewing()], {
                ...reviewRoles,
                old: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
            })
        );
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "lead:run-1:1", "worker:t-1:reviewer:+1>"]);
    });

    it("reports a task with no extra tabs as not extras-open, even when its fold key is set", () => {
        const r = run("run-1", [task("t-1", "running")]);
        const rows = buildAgentTree(
            [agent("lead", "working"), agent("w1", "working", "")],
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                w1: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
            }),
            {
                collapsed: new Set(),
                doneOpen: new Map(),
                queuedOpen: new Set(),
                extrasOpen: new Set(["run-1:t-1"]),
                landedOpen: new Set(),
            }
        );
        expect(rows.find((x) => x.kind === "worker")).toMatchObject({ extras: 0, extrasOpen: false });
    });

    it("nests the done fold, then live workers in plan order, then a closed queued fold under their lead", () => {
        const r = run("run-1", [
            task("t-1", "done"),
            task("t-2", "running"),
            task("t-3", "running"),
            task("t-4", "pending"),
        ]);
        const agents = [
            agent("w3", "working", ""),
            agent("lead", "working"),
            agent("solo", "idle"),
            agent("w2", "working", ""),
        ];
        const rows = buildAgentTree(
            agents,
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                w2: { kind: "worker", leadRunId: "run-1", taskId: "t-2" },
                w3: { kind: "worker", leadRunId: "run-1", taskId: "t-3" },
            })
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:4:0",
            "lead:run-1:2",
            "done:1:false",
            "worker:t-2:w2",
            "worker:t-3:w3",
            "queued:1:false",
            "parent:solo",
        ]);
        // a queued task has no session, so it is not counted as an agent
        expect(treeAgentCount(rows)).toBe(4);
    });

    it("lists queued tasks when their fold is open", () => {
        const r = run("run-1", [task("t-1", "running"), task("t-2", "pending"), task("t-3", "ready")]);
        const rows = buildAgentTree(
            [agent("lead", "working"), agent("w1", "working", "")],
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                w1: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
            }),
            {
                collapsed: new Set(),
                doneOpen: new Map(),
                queuedOpen: new Set(["run-1"]),
                extrasOpen: new Set(),
                landedOpen: new Set(),
            }
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:2:0",
            "lead:run-1:1",
            "worker:t-1:w1",
            "queued:2:true",
            "worker:t-2:-",
            "worker:t-3:-",
        ]);
    });

    it("lists done workers when their fold is open, including ones whose session is gone", () => {
        const r = run("run-1", [{ ...task("t-1", "done"), runid: "w1-run" }, task("t-2", "done")]);
        const rows = buildAgentTree(
            [agent("lead", "idle"), { ...agent("w1", "idle", ""), runId: "w1-run" }],
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                w1: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
            }),
            {
                collapsed: new Set(),
                doneOpen: new Map([["run-1", 2]]),
                queuedOpen: new Set(),
                extrasOpen: new Set(),
                landedOpen: new Set(),
            }
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:1:0",
            "lead:run-1:0",
            "done:2:true",
            "worker:t-1:w1",
            "worker:t-2:-",
        ]);
        // the header's total agrees with the group's, so a done worker's open session is counted in neither
        expect(treeAgentCount(rows)).toBe(1);
    });

    describe("a done fold opened before a task landed", () => {
        // opened at one done task; t-2 has landed since, and t-3 is still running
        const landed = (focusId?: string) =>
            buildAgentTree(
                [agent("lead", "working"), agent("w3", "working", "")],
                lineage([run("run-1", [task("t-1", "done"), task("t-2", "done"), task("t-3", "running")])], {
                    lead: { kind: "lead", runId: "run-1" },
                    w3: { kind: "worker", leadRunId: "run-1", taskId: "t-3" },
                }),
                {
                    collapsed: new Set(),
                    doneOpen: new Map([["run-1", 1]]),
                    queuedOpen: new Set(),
                    extrasOpen: new Set(),
                    landedOpen: new Set(),
                },
                focusId
            );

        it("closes, so the landing does not push the live workers down", () => {
            expect(shape(landed())).toEqual(["group:waveterm:2:0", "lead:run-1:1", "done:2:false", "worker:t-3:w3"]);
        });

        it("stays open while the focus is one of its workers", () => {
            expect(shape(landed(endedWorkerId("run-1", "t-1")))).toEqual([
                "group:waveterm:2:0",
                "lead:run-1:1",
                "done:2:true",
                "worker:t-1:-",
                "worker:t-2:-",
                "worker:t-3:w3",
            ]);
        });
    });

    it("hides a collapsed run's workers but still counts them", () => {
        const r = run("run-1", [task("t-1", "running")]);
        const rows = buildAgentTree(
            [agent("lead", "working"), agent("w1", "working", "")],
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                w1: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
            }),
            {
                collapsed: new Set(["run-1"]),
                doneOpen: new Map(),
                queuedOpen: new Set(),
                extrasOpen: new Set(),
                landedOpen: new Set(),
            }
        );
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "lead:run-1:1"]);
    });

    it("puts a run with no lead in the roster where its first worker would be, in the run's project", () => {
        const r = { ...run("run-2", [task("t-1", "running"), task("t-2", "running")]), project: "accept-ask" };
        const rows = buildAgentTree(
            [agent("solo", "idle"), agent("g2", "working", ""), agent("g1", "working", "")],
            lineage([r], {
                g1: { kind: "worker", leadRunId: "run-2", taskId: "t-1" },
                g2: { kind: "worker", leadRunId: "run-2", taskId: "t-2" },
            })
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:1:0",
            "parent:solo",
            "group:accept-ask:2:0",
            "run:run-2:2",
            "worker:t-1:g1",
            "worker:t-2:g2",
        ]);
    });

    it("counts a worker as needing you only when the human holds its question", () => {
        const digest = {
            tasks: [
                { taskid: "t-1", waitreason: "lead-ask" },
                { taskid: "t-2", waitreason: "ask" },
            ],
        } as DagStatusDigest;
        const r = run("run-1", [task("t-1", "running"), task("t-2", "running")], digest);
        const rows = buildAgentTree(
            [agent("lead", "working"), agent("w1", "asking", ""), agent("w2", "asking", "")],
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                w1: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
                w2: { kind: "worker", leadRunId: "run-1", taskId: "t-2" },
            })
        );
        expect(rows[0]).toMatchObject({ kind: "group", count: 3, attn: 1 });
    });

    it("folds a tab left on a task by an earlier attempt under the task's current worker, closed", () => {
        const r = run("run-1", [{ id: "t-1", label: "t-1", state: "running", runid: "new-run" } as TaskNode]);
        const rows = buildAgentTree(
            [
                agent("lead", "working"),
                { ...agent("old", "idle", ""), runId: "old-run" },
                { ...agent("new", "working", ""), runId: "new-run" },
            ],
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                old: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
                new: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
            })
        );
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "lead:run-1:1", "worker:t-1:new:+1>"]);
    });

    const reviewing = () =>
        run("run-1", [
            { id: "t-1", label: "t-1", state: "reviewing", runid: "work-run", reviewrunid: "review-run" } as TaskNode,
        ]);
    const reviewRoles = {
        lead: { kind: "lead", runId: "run-1" },
        worker: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
        reviewer: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
    } as const;

    it("keeps a task's row on its worker while a reviewer judges it, the reviewer folded beneath", () => {
        const rows = buildAgentTree(
            [
                agent("lead", "working"),
                { ...agent("reviewer", "working", ""), runId: "review-run" },
                { ...agent("worker", "idle", ""), runId: "work-run" },
            ],
            lineage([reviewing()], reviewRoles)
        );
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "lead:run-1:1", "worker:t-1:worker:+1>"]);
    });

    it("lists the reviewer one level down when the task's fold is open", () => {
        const rows = buildAgentTree(
            [
                agent("lead", "working"),
                { ...agent("reviewer", "working", ""), runId: "review-run" },
                { ...agent("worker", "idle", ""), runId: "work-run" },
            ],
            lineage([reviewing()], reviewRoles),
            {
                collapsed: new Set(),
                doneOpen: new Map(),
                queuedOpen: new Set(),
                extrasOpen: new Set(["run-1:t-1"]),
                landedOpen: new Set(),
            }
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:2:0",
            "lead:run-1:1",
            "worker:t-1:worker:+1v",
            "  nested:t-1:reviewer",
        ]);
    });

    it("opens the fold on its own when a tab in it is asking", () => {
        const rows = buildAgentTree(
            [
                agent("lead", "working"),
                { ...agent("reviewer", "asking", ""), runId: "review-run" },
                { ...agent("worker", "idle", ""), runId: "work-run" },
            ],
            lineage([reviewing()], reviewRoles)
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:2:1",
            "lead:run-1:1",
            "worker:t-1:worker:+1v",
            "  nested:t-1:reviewer",
        ]);
    });

    it("folds a finished reviewer's tab under its done task's ended worker", () => {
        const r = run("run-1", [{ id: "t-1", label: "t-1", state: "done", runid: "work-run" } as TaskNode]);
        const rows = buildAgentTree(
            [{ ...agent("reviewer", "idle", ""), runId: "review-run" }, agent("lead", "idle")],
            lineage([r], {
                lead: { kind: "lead", runId: "run-1" },
                reviewer: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
            }),
            {
                collapsed: new Set(),
                doneOpen: new Map([["run-1", 1]]),
                queuedOpen: new Set(),
                extrasOpen: new Set(),
                landedOpen: new Set(),
            }
        );
        expect(shape(rows)).toEqual(["group:waveterm:1:0", "lead:run-1:0", "done:1:true", "worker:t-1:-:+1>"]);
    });

    it("keeps an agent whose run is not loaded as a plain row", () => {
        const rows = buildAgentTree(
            [agent("w1", "working")],
            lineage([], { w1: { kind: "worker", leadRunId: "gone", taskId: "t-1" } })
        );
        expect(shape(rows)).toEqual(["group:waveterm:1:0", "parent:w1"]);
    });

    it("gives an agent-started worker whose parent is a run's lead a top-level row", () => {
        const rows = buildAgentTree(
            [agent("lead", "working"), { ...agent("w", "working"), parentTabId: "lead" }],
            lineage([run("r1", [])], { lead: { kind: "lead", runId: "r1" } })
        );
        expect(rows.map((r: any) => r.kind)).toEqual(["group", "lead", "parent"]);
    });
});

describe("workerRowTone (D18)", () => {
    const t = (state: string) => ({ id: "t-1", state }) as TaskNode;

    it("reads a failed task as an error, a stalled one as a warning", () => {
        for (const state of ["failed", "verify-failed", "blocked-merge", "review-failed"]) {
            expect(workerRowTone(t(state))).toBe("error");
        }
        expect(workerRowTone(t("stalled"))).toBe("warning");
    });

    it("gives every other state no tone", () => {
        for (const state of ["pending", "ready", "running", "reviewing", "verifying", "done", "skipped", "cancelled"]) {
            expect(workerRowTone(t(state))).toBeUndefined();
        }
    });
});

describe("stageOutcome", () => {
    const stageRun = (dag?: Partial<TaskGroup>): RunInfo =>
        ({
            runId: "run-1",
            channelId: "ch",
            title: "t",
            project: "waveterm",
            dag: dag && ({ oid: "dag-1", runid: "run-1", tasks: [], ...dag } as TaskGroup),
        }) as RunInfo;

    it("is undefined for a stage the dag has no record of, whoever asks", () => {
        for (const r of [stageRun(), stageRun({ tasks: [] })]) {
            expect(stageOutcome(r, "plan-reviewer", "rv")).toBeUndefined();
            expect(stageOutcome(r, "verifier", "ver")).toBeUndefined();
        }
    });

    it("is undefined for a session with no run id, even in a later round", () => {
        const r = stageRun({
            planreview: { state: "reviewing", round: 2 },
            final: { state: "final", round: 2, verifierrunid: "ver" },
        });
        expect(stageOutcome(r, "plan-reviewer", undefined)).toBeUndefined();
        expect(stageOutcome(r, "verifier", undefined)).toBeUndefined();
    });

    it("reads the current final verifier's verdict from the stage's state", () => {
        const verdict = (state: string) =>
            stageOutcome(stageRun({ final: { state, round: 1, verifierrunid: "ver" } }), "verifier", "ver");
        expect(verdict("passed")).toBe("passed");
        expect(verdict("unverified")).toBe("unverified");
        expect(verdict("failed")).toBe("failed");
        expect(verdict("verifying")).toBeUndefined();
    });

    it("does not read a verifier's verdict from the plan review", () => {
        const r = stageRun({
            planreview: { state: "failed", round: 1, reviewers: [{ lens: "full", state: "failed", runid: "ver" }] },
            final: { state: "passed", round: 1, verifierrunid: "ver" },
        });
        expect(stageOutcome(r, "verifier", "ver")).toBe("passed");
    });

    it("reads an end reviewer by the stage's end review when its run id matches", () => {
        const verdict = (state: string, runid = "er") =>
            stageOutcome(
                stageRun({
                    final: { state: "verifying", round: 1, verifierrunid: "ver", endreview: { state, runid } },
                }),
                "end-reviewer",
                "er"
            );
        expect(verdict("passed")).toBe("passed");
        expect(verdict("failed")).toBe("failed");
        expect(verdict("lost")).toBe("failed");
        expect(verdict("reviewing")).toBeUndefined();
        expect(verdict("passed", "other")).toBeUndefined();
    });

    it("reads an amended plan review as the lead's amendment, and a plain accept as accepted by you", () => {
        const review = (amended: boolean): PlanReviewStage => ({
            state: "accepted",
            round: 1,
            amended,
            reviewers: [{ lens: "light", state: "failed", runid: "rv" }],
        });
        const text = (amended: boolean) =>
            stageVerdictText(stageOutcome(stageRun({ planreview: review(amended) }), "plan-reviewer", "rv"));
        expect(text(true)).toBeDefined();
        expect(text(true)).not.toBe("accepted by you");
        expect(text(false)).toBe("accepted by you");
    });

    it("reads a verifier from an earlier final round as failed, and a first-round stranger as none", () => {
        const later = stageRun({ final: { state: "verifying", round: 2, verifierrunid: "v2" } });
        expect(stageOutcome(later, "verifier", "v1")).toBe("failed");
        expect(stageOutcome(later, "verifier", "v2")).toBeUndefined();
        const first = stageRun({ final: { state: "verifying", round: 1, verifierrunid: "v2" } });
        expect(stageOutcome(first, "verifier", "v1")).toBeUndefined();
    });
});

describe("stageSubline", () => {
    it("says the verdict and the age, not the role the title already names", () => {
        expect(stageSubline("passed", "14m")).toBe("passed · 14m");
    });
    it("is just the age while the stage is judging", () => {
        expect(stageSubline(undefined, "2m")).toBe("2m");
    });
    it("says a plan reviewer's round after its verdict when the review had more than one", () => {
        expect(stageSubline("failed", undefined, 1)).toBe("failed · round 1");
        expect(stageSubline("passed", "3m", 2)).toBe("passed · round 2 · 3m");
    });
});

describe("stageRowAge", () => {
    const NOW = 10 * 60_000;
    it("is a live stage session's age", () => {
        expect(stageRowAge({ ...vm("rev", "idle"), idleSince: NOW - 5 * 60_000 }, NOW)).toBe("5m");
    });
    it("is none for an ended reviewer, whose end the tree does not know", () => {
        const ended = { ...vm(endedReviewerId("run-1", "rv-full"), "idle"), idleSince: NOW - 5 * 60_000 };
        expect(stageRowAge(ended, NOW)).toBeUndefined();
        expect(stageSubline("passed", stageRowAge(ended, NOW))).toBe("passed");
    });
});

describe("doneFoldLabel", () => {
    const NONE = { count: 0, merged: 0, skipped: 0, cancelled: 0, stages: 0, planReviews: 0, failedReviews: 0 };
    // "2/14 done" counted a skipped task the fold said nothing of ("1 done")
    it("names what merged apart from what was skipped or cancelled", () => {
        expect(doneFoldLabel({ ...NONE, count: 1, merged: 1, skipped: 1 })).toBe("1 merged · 1 skipped");
        expect(doneFoldLabel({ ...NONE, count: 2, merged: 1, cancelled: 2, stages: 1 })).toBe(
            "1 merged · 1 done · 2 cancelled · 1 review"
        );
    });
    it("counts plan review sessions apart from the other stages", () => {
        expect(doneFoldLabel({ ...NONE, count: 2, merged: 2, stages: 3, planReviews: 2 })).toBe(
            "2 merged · 2 plan reviews · 1 review"
        );
        expect(doneFoldLabel({ ...NONE, stages: 1, planReviews: 1 })).toBe("1 plan review");
    });
    it("says how many plan reviews failed", () => {
        expect(doneFoldLabel({ ...NONE, stages: 2, planReviews: 2, failedReviews: 1 })).toBe(
            "2 plan reviews, 1 failed"
        );
    });
});

describe("runRowLine", () => {
    const task = (id: string, state: string, merged = false): TaskNode =>
        ({ id, label: id, state, merged }) as TaskNode;
    const TASKS = [task("t-1", "done", true), task("t-2", "running"), task("t-3", "pending")];
    const run = (over: Partial<RunInfo> = {}, dag: Partial<TaskGroup> = {}): RunInfo => ({
        runId: "run-1",
        channelId: "ch",
        title: "t",
        project: "waveterm",
        mode: "orchestrator",
        status: "executing",
        leadStarted: true,
        planIn: true,
        dag: {
            oid: "dag-1",
            runid: "run-1",
            mergerequired: true,
            status: "running",
            tasks: TASKS,
            ...dag,
        } as TaskGroup,
        ...over,
    });
    const noPlan = (over: Partial<RunInfo> = {}) => run({ dag: undefined, planIn: undefined, ...over });
    const down = { who: "lead", word: "lead exited", returning: false } as RunInfo["stopped"];

    it.each<[string, RunInfo, Partial<Parameters<typeof runRowLine>[1]>, Omit<ReturnType<typeof runRowLine>, "rest">]>([
        [
            "sessions at work: the chip counts them and the count follows the word",
            run(),
            { live: 2 },
            { chip: "2 live", text: "running · 1/3 tasks", tone: "muted", title: "running · 1/3 tasks" },
        ],
        [
            "nobody at work: the chip is the count",
            run(),
            {},
            { chip: "1/3 tasks", text: "running", tone: "muted", title: "running" },
        ],
        // W1-50: a task done and not merged yet is not counted
        [
            "a task done and not merged",
            run({}, { tasks: [task("t-1", "done"), task("t-2", "done")] }),
            {},
            { chip: "0/2 tasks", text: "running", tone: "muted", title: "running" },
        ],
        // W1-11: "executing" while its lead wrote the plan
        ["a lead with no plan in", noPlan(), {}, { text: "planning", tone: "muted", title: "planning" }],
        [
            "a failed plan review",
            run({}, { status: "plan-review", planreview: { state: "failed" } as PlanReviewStage }),
            {},
            { chip: "1/3 tasks", text: "plan review failed", tone: "error", title: "plan review failed" },
        ],
        [
            "blocked, its lead's: grey, with the owner in its tooltip",
            run({}, { status: "blocked" }),
            { owner: "lead" },
            { chip: "1/3 tasks", text: "blocked", tone: "muted", title: "blocked · lead has it" },
        ],
        [
            "blocked, yours",
            run({}, { status: "blocked" }),
            { owner: "you" },
            { chip: "1/3 tasks", text: "blocked", tone: "warning", title: "blocked · waits on you" },
        ],
        [
            "a worker's question you hold leaves a running run its own word",
            run(),
            { owner: "you" },
            { chip: "1/3 tasks", text: "running", tone: "muted", title: "running" },
        ],
        [
            "a lead wrapping up",
            run({}, { status: "done", tasks: [task("t-1", "done", true)] }),
            {},
            { chip: "1/1 tasks", text: "lead wrapping up", tone: "muted", title: "lead wrapping up" },
        ],
        [
            "landed",
            run({ status: "done", land: { state: "landed" } as RunLand }, { status: "done" }),
            {},
            { chip: "1/3 tasks", text: "landed", tone: "success", title: "landed" },
        ],
        [
            "a held land with no lead tab says nothing of the lead",
            run({ status: "done", land: { state: "held" } as RunLand }, { status: "done" }),
            { leadless: true, owner: "you" },
            { chip: "1/3 tasks", text: "land held", tone: "warning", title: "land held · waits on you" },
        ],
        [
            "a run whose first lead has not started",
            run({ leadStarted: false }),
            { leadless: true },
            { chip: "1/3 tasks", text: "running · no lead yet", tone: "muted", title: "running · no lead yet" },
        ],
        [
            "a run whose lead's tab is closed, at work",
            run(),
            { leadless: true, live: 1 },
            {
                chip: "1 live",
                text: "running · 1/3 tasks · lead closed",
                tone: "muted",
                title: "running · 1/3 tasks · lead closed",
            },
        ],
        // the row says who stopped beside its title
        ["a stopped lead", run({ stopped: down }), {}, { chip: "1/3 tasks", text: "", tone: "muted", title: "" }],
        [
            "a stopped lead with a worker still at work keeps the count",
            run({ stopped: down }),
            { live: 1 },
            { chip: "1 live", text: "1/3 tasks", tone: "muted", title: "1/3 tasks" },
        ],
    ])("%s", (_name, r, over, want) => {
        const { rest, ...line } = runRowLine(r, { live: 0, leadless: false, owner: null, ...over });
        expect({ ...line, text: line.text + rest.join("") }).toEqual(want);
    });
});

describe("buildAgentTree with a conductor", () => {
    const EFFORT = { oref: "effort:e-1", title: "Initiative", status: "active", done: 0, total: 0 } as EffortSummary;
    const CONDUCTORS = { cond: EFFORT };
    const task = (id: string, state: string): TaskNode => ({ id, label: id, state }) as TaskNode;
    const dag = (runId: string, tasks: TaskNode[], status: string) =>
        ({ oid: `dag-${runId}`, runid: runId, tasks, status }) as TaskGroup;
    const live = (runId: string, extra: Partial<RunInfo> = {}): RunInfo => ({
        runId,
        channelId: "ch",
        title: runId,
        project: "waveterm",
        conductorEffort: "e-1",
        dag: dag(runId, [task("t-1", "running"), task("t-2", "running")], "running"),
        ...extra,
    });
    const landed = (runId: string): RunInfo =>
        live(runId, {
            status: "done",
            land: { state: "landed" } as RunLand,
            dag: dag(runId, [task("t-1", "done")], "done"),
        });
    const agent = (id: string, state: AgentVM["state"] = "working", extra: Partial<AgentVM> = {}): AgentVM => ({
        ...vm(id, state),
        project: "waveterm",
        ...extra,
    });
    const lineage = (runs: RunInfo[], roles: Lineage["roles"]): Lineage => ({
        roles,
        runs: Object.fromEntries(runs.map((r) => [r.runId, r])),
    });
    const folds = (f: Partial<TreeFolds> = {}): TreeFolds => ({
        collapsed: new Set(),
        doneOpen: new Map(),
        queuedOpen: new Set(),
        extrasOpen: new Set(),
        landedOpen: new Set(),
        ...f,
    });
    const shape = (rows: AgentTreeRow[]) =>
        rows.map((r) => {
            switch (r.kind) {
                case "group":
                    return `group:${r.project}:${r.count}:${r.attn}`;
                case "conductor":
                    return `conductor:${r.agent.id}:${r.runs}r:${r.agents}a:${r.attn}:${r.runsLive ? "live" : "idle"}:${r.open ? "open" : "closed"}`;
                case "landed":
                    return `landed:${r.conductorId}:${r.count}:${r.open ? "open" : "closed"}`;
                case "parent":
                    return `parent:${r.agent.id}@${r.depth ?? 0}`;
                case "check":
                    return `check:${r.agent.id}@${r.depth ?? 0}`;
                case "lead":
                case "run":
                    return `${r.kind}:${r.run.runId}@${r.depth ?? 0}`;
                case "worker":
                    return `worker:${r.task.id}@${r.depth ?? 0}`;
                default:
                    return `${r.kind}@${r.depth ?? 0}`;
            }
        });

    // a conductor, its live run (two workers), an agent it started with a worker of its own, its landed run, and the
    // user's own run
    const ROSTER = (state: Partial<Record<string, AgentVM["state"]>> = {}) => [
        agent("cond", state.cond),
        agent("lead1", state.lead1),
        agent("w1", state.w1),
        agent("w2"),
        agent("s1", state.s1, { parentTabId: "cond" }),
        agent("s2", state.s2, { parentTabId: "s1" }),
        agent("lead2", "idle"),
        agent("ulead"),
        agent("uw"),
    ];
    const LINEAGE = lineage([live("run-1"), landed("run-2"), live("run-3", { conductorEffort: undefined })], {
        lead1: { kind: "lead", runId: "run-1" },
        w1: { kind: "worker", leadRunId: "run-1", taskId: "t-1" },
        w2: { kind: "worker", leadRunId: "run-1", taskId: "t-2" },
        lead2: { kind: "lead", runId: "run-2" },
        ulead: { kind: "lead", runId: "run-3" },
        uw: { kind: "worker", leadRunId: "run-3", taskId: "t-1" },
    });

    it("nests its live runs, then the agents it started, then a landed fold", () => {
        expect(shape(buildAgentTree(ROSTER(), LINEAGE, folds(), undefined, CONDUCTORS))).toEqual([
            "group:waveterm:9:0",
            "conductor:cond:2r:1a:0:live:open",
            "lead:run-1@1",
            "worker:t-1@1",
            "worker:t-2@1",
            "parent:s1@1",
            "parent:s2@2",
            "landed:cond:1:closed",
            "lead:run-3@0",
            "worker:t-1@0",
            "worker:t-2@0",
        ]);
    });

    it("lists the landed runs under the opened fold", () => {
        const rows = buildAgentTree(ROSTER(), LINEAGE, folds({ landedOpen: new Set(["cond"]) }), undefined, CONDUCTORS);
        expect(shape(rows).slice(7, 10)).toEqual(["landed:cond:1:open", "lead:run-2@1", "done@1"]);
    });

    it("steps the focus through the conductor but not its landed fold", () => {
        const rows = buildAgentTree(ROSTER(), LINEAGE, folds(), undefined, CONDUCTORS);
        expect(treeFocusOrder(rows, [])).toEqual(["cond", "lead1", "w1", "w2", "s1", "s2", "ulead", "uw"]);
        expect(rowFocusKey(rows.find((r) => r.kind === "landed"))).toBeUndefined();
    });

    it("folds to its own row, counting what asks under it and leaving the group's totals as they were", () => {
        const asking = ROSTER({ cond: "asking", lead1: "asking", w1: "asking", s2: "asking" });
        const roster = [
            { ...asking[0], builderCheck: { state: "reading" as const, ts: 1, runId: "chk-1" } },
            ...asking.slice(1, 7),
            agent("rv", "asking", { runId: "chk-1" }),
        ];
        const open = buildAgentTree(roster, LINEAGE, folds(), undefined, CONDUCTORS);
        const folded = buildAgentTree(roster, LINEAGE, folds({ collapsed: new Set(["cond"]) }), undefined, CONDUCTORS);
        expect(shape(folded)).toEqual(["group:waveterm:8:5", "conductor:cond:2r:1a:4:live:closed"]);
        expect(open[0]).toEqual(folded[0]);
    });

    it("keeps its own check rows right under it, before its runs", () => {
        const rows = buildAgentTree(
            [
                agent("lead1"),
                agent("rv", "working", { runId: "chk-1" }),
                agent("cond", "idle", { builderCheck: { state: "reading", ts: 1, runId: "chk-1" } }),
                agent("w1"),
            ],
            LINEAGE,
            folds(),
            undefined,
            CONDUCTORS
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:4:0",
            "conductor:cond:1r:0a:0:live:open",
            "check:rv@0",
            "lead:run-1@1",
            "worker:t-1@1",
            "worker:t-2@1",
        ]);
    });

    it("nests a started agent's check and judge a level under that agent", () => {
        const rows = buildAgentTree(
            [
                agent("cond", "idle"),
                agent("s1", "idle", {
                    parentTabId: "cond",
                    builderCheck: { state: "reading", ts: 1, runId: "chk-1" },
                    brainstormJudge: { state: "reading", ts: 1, runId: "jdg-1" },
                }),
                agent("rv", "working", { runId: "chk-1" }),
                agent("jd", "working", { runId: "jdg-1" }),
            ],
            lineage([], {}),
            folds(),
            undefined,
            CONDUCTORS
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:4:0",
            "conductor:cond:0r:1a:0:idle:open",
            "parent:s1@1",
            "check:rv@1",
            "check:jd@1",
        ]);
    });

    it("nests a run with no lead in the roster as a run row in the conductor's group", () => {
        const r = live("run-5", { project: "loom", dag: dag("run-5", [task("t-1", "running")], "running") });
        const rows = buildAgentTree(
            [agent("cond", "idle"), agent("g1", "working", { project: "" })],
            lineage([r], { g1: { kind: "worker", leadRunId: "run-5", taskId: "t-1" } }),
            folds(),
            undefined,
            CONDUCTORS
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:2:0",
            "conductor:cond:1r:0a:0:live:open",
            "run:run-5@1",
            "worker:t-1@1",
        ]);
    });

    it("reads idle with only landed runs under it, matching an initiative oref given bare", () => {
        const rows = buildAgentTree([agent("cond", "idle"), agent("lead2", "idle")], LINEAGE, folds(), undefined, {
            cond: { ...EFFORT, oref: "e-1" },
        });
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "conductor:cond:1r:0a:0:idle:open", "landed:cond:1:closed"]);
    });

    it("leaves a run the conductor did not start at the top", () => {
        const human = live("run-4", { conductorEffort: undefined, dag: dag("run-4", [], "running") });
        const rows = buildAgentTree(
            [agent("cond", "idle"), agent("hlead")],
            lineage([human], { hlead: { kind: "lead", runId: "run-4" } }),
            folds(),
            undefined,
            CONDUCTORS
        );
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "conductor:cond:0r:0a:0:idle:open", "lead:run-4@0"]);
    });

    it("nests the agent of a quick run it started beside the agents it started", () => {
        const rows = buildAgentTree(
            [agent("cond", "idle"), agent("s1", "working", { parentTabId: "cond" }), agent("q1", "working")],
            { ...lineage([], {}), conducted: { q1: "e-1" } },
            folds(),
            undefined,
            CONDUCTORS
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:3:0",
            "conductor:cond:0r:2a:0:idle:open",
            "parent:s1@1",
            "parent:q1@1",
        ]);
    });

    // W1-33: with its tabs closed, a run whose land is held left the tree while it waited on the user
    it("keeps a landing run with no tab in the roster, under its conductor or its project", () => {
        const held = (runId: string, extra: Partial<RunInfo> = {}) => ({
            ...landed(runId),
            land: { state: "held" } as RunLand,
            ...extra,
        });
        const runs = [held("run-6"), held("run-7", { conductorEffort: undefined, project: "loom" })];
        const rows = buildAgentTree(
            [agent("cond", "idle")],
            { ...lineage(runs, {}), landing: ["run-6", "run-7"] },
            folds(),
            undefined,
            CONDUCTORS
        );
        expect(shape(rows)).toEqual([
            "group:waveterm:1:0",
            "conductor:cond:1r:0a:0:live:open",
            "run:run-6@1",
            "done@1",
            "group:loom:0:0",
            "run:run-7@0",
            "done@0",
        ]);
    });

    it("gives a landing run whose lead is in the roster that lead's row alone", () => {
        const held = { ...landed("run-2"), land: { state: "held" } as RunLand };
        const tree = { ...lineage([held], { lead2: { kind: "lead", runId: "run-2" } }), landing: ["run-2"] };
        expect(shape(buildAgentTree([agent("lead2", "idle")], tree))).toEqual([
            "group:waveterm:1:0",
            "lead:run-2@0",
            "done@0",
        ]);
    });

    it("leaves its runs at the top while the conductor's tab is not in the roster", () => {
        const rows = buildAgentTree([agent("lead1"), agent("w1")], LINEAGE, folds(), undefined, CONDUCTORS);
        expect(shape(rows)).toEqual(["group:waveterm:2:0", "lead:run-1@0", "worker:t-1@0", "worker:t-2@0"]);
    });
});

describe("withJobRows", () => {
    const worker = (id: string, parentTabId: string): AgentVM => ({ ...vm(id, "idle", WAVE), parentTabId });
    const job = (oid: string, over: Partial<Job> = {}): Job => ({
        otype: "job",
        oid,
        version: 1,
        meta: {},
        command: `run ${oid}`,
        cwd: "/w",
        outputpath: `/jobs/${oid}.log`,
        tabid: "w1",
        parenttabid: "p",
        startedts: 1_000,
        ...over,
    });
    const shape = (rows: AgentTreeRow[]) =>
        rows.map((r: any) =>
            r.kind === "group"
                ? `${r.project}`
                : r.kind === "job"
                  ? `job:${r.job.oid}@${r.depth}`
                  : `${r.agent.id}@${r.depth ?? 0}`
        );
    const place = (agents: AgentVM[], jobs: Job[], folds?: TreeFolds, jobsFolded = new Set<string>()) =>
        shape(
            withJobRows(
                buildAgentTree(agents, undefined, folds),
                placeJobs(jobs, new Set(agents.map((a) => a.id)), {}),
                jobsFolded
            )
        );

    it("puts a job right under the agent that started it, a level deeper and above that agent's workers", () => {
        const agents = [vm("p", "idle", WAVE), worker("w1", "p"), worker("w2", "w1")];
        expect(place(agents, [job("j1")])).toEqual(["waveterm", "p@0", "w1@1", "job:j1@2", "w2@2"]);
    });

    it("moves a job whose starting tab closed under its parent", () => {
        expect(place([vm("p", "idle", WAVE)], [job("j1")])).toEqual(["waveterm", "p@0", "job:j1@1"]);
    });

    it("puts a job with neither tab open at the top level, ahead of every group", () => {
        expect(place([vm("other", "idle", WAVE)], [job("j1")])).toEqual(["job:j1@0", "waveterm", "other@0"]);
    });

    it("leaves a chunk job with no open tab of its own to its chunk", () => {
        const chunk = job("j1", { effortoid: "e1", chunk: "c" });
        expect(place([vm("other", "idle", WAVE)], [chunk])).toEqual(["waveterm", "other@0"]);
    });

    it("hides a folded agent's jobs but the unread, whose line waits on the user", () => {
        const unread = job("j2", { end: "exited", linestate: "held", startedts: 2_000 });
        const jobs = [job("j1"), unread];
        expect(place([vm("p", "idle", WAVE)], jobs, undefined, new Set(["p"]))).toEqual([
            "waveterm",
            "p@0",
            "job:j2@1",
        ]);
    });
});
