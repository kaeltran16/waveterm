import { describe, expect, it } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import type { Lineage, RunInfo } from "./runlineage";
import {
    canResume,
    cancelSurvivors,
    currentPhaseIndex,
    defaultRunId,
    isOrchestrator,
    isTerminal,
    leadAsker,
    leadWorker,
    liveWorkers,
    ownRunId,
    phaseWorkers,
    planDirty,
    resolveActiveRunId,
    reviewGate,
    runComplete,
    runLiveWorkers,
    runRuntimeView,
    runTree,
    steerTarget,
} from "./runmodel";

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
        status: "planning",
        phases: [],
        createdts: 1,
        ...over,
    };
}

describe("ownRunId", () => {
    const lineage: Lineage = {
        runs: {},
        roles: {
            lead: { kind: "lead", runId: "r" },
            worker: { kind: "worker", leadRunId: "r", taskId: "t-1" },
            stage: { kind: "stage", leadRunId: "r", stageRole: "verifier" },
        },
    };
    it.each([
        ["a lead's is the run it leads", { id: "lead", runId: "r" }, "r"],
        ["a quick run's agent's is that run", { id: "quick", runId: "q" }, "q"],
        ["a task's worker has none", { id: "worker", runId: "child" }, undefined],
        ["a stage session has none", { id: "stage", runId: "child" }, undefined],
        ["an agent outside a run has none", { id: "plain" }, undefined],
    ])("%s", (_, agent, want) => {
        expect(ownRunId(lineage, agent)).toBe(want);
    });
});

describe("runComplete", () => {
    const info = (status?: string, land?: RunLand, dagStatus = "done"): RunInfo => ({
        runId: "r",
        channelId: "ch",
        title: "t",
        project: "p",
        status,
        land,
        dag: { status: dagStatus } as TaskGroup,
    });
    it("is complete once the plan is done and the run landed, or had nothing to land", () => {
        expect(runComplete(info("done"))).toBe(true);
        expect(runComplete(info("done", { state: "landed" }))).toBe(true);
        expect(runComplete(info("done", { state: "landed" }, "cancelled"))).toBe(true);
    });
    it("is not complete while a land is in flight or held", () => {
        expect(runComplete(info("done", { state: "pending" }))).toBe(false);
        expect(runComplete(info("done", { state: "held" }))).toBe(false);
    });
    it("is not complete while the lead is still wrapping up", () => {
        expect(runComplete(info("executing"))).toBe(false);
        expect(runComplete(info("finalizing"))).toBe(false);
    });
    it("is not complete when cancelled or still running", () => {
        expect(runComplete(info("done", undefined, "cancelled"))).toBe(false);
        expect(runComplete(info("cancelled"))).toBe(false);
        expect(runComplete(info("done", undefined, "running"))).toBe(false);
        expect(runComplete(info("done", { state: "held" }, "cancelled"))).toBe(false);
    });
    // no dag means the lead did the goal itself without workers: the run's own status and land are the only truth
    it("follows the run's own status and land without a dag", () => {
        const dagless = (status: string, land?: RunLand) => ({ ...info(status, land), dag: undefined });
        expect(runComplete(dagless("done", { state: "landed" }))).toBe(true);
        expect(runComplete(dagless("done"))).toBe(true);
        expect(runComplete(dagless("planning"))).toBe(false);
        expect(runComplete(dagless("done", { state: "pending" }))).toBe(false);
        expect(runComplete(dagless("cancelled"))).toBe(false);
    });
});

describe("currentPhaseIndex", () => {
    it("returns the first running phase", () => {
        expect(
            currentPhaseIndex(run({ phases: [phase({ state: "done" }), phase({ state: "running" }), phase()] }))
        ).toBe(1);
    });
    it("returns the gated phase when awaiting review", () => {
        const r = run({
            status: "awaiting-review",
            phases: [phase({ state: "done" }), phase({ gate: true, state: "done" }), phase({ state: "pending" })],
        });
        expect(currentPhaseIndex(r)).toBe(1);
    });
    it("returns the last non-skipped phase otherwise", () => {
        expect(
            currentPhaseIndex(run({ status: "done", phases: [phase({ state: "done" }), phase({ state: "skipped" })] }))
        ).toBe(0);
    });
});

describe("reviewGate", () => {
    it("is null unless the run is awaiting review", () => {
        expect(
            reviewGate(run({ status: "executing", phases: [phase({ gate: true, state: "done" }), phase()] }))
        ).toBeNull();
    });
    it("returns the done gated phase whose successor is pending", () => {
        const r = run({
            status: "awaiting-review",
            phases: [phase({ state: "done" }), phase({ gate: true, state: "done" }), phase({ state: "pending" })],
        });
        expect(reviewGate(r)).toEqual({ phaseIdx: 1 });
    });
});

describe("reviewGate edge cases", () => {
    const awaiting = (...phases: RunPhase[]) => run({ status: "awaiting-review", phases });

    it("skips a running phase that is not held, and a held phase that is not running", () => {
        const r = awaiting(
            phase({ state: "done", held: true }),
            phase({ state: "running" }),
            phase({ gate: true, state: "done" }),
            phase({ state: "pending" })
        );
        expect(reviewGate(r)).toEqual({ phaseIdx: 2 });
    });
    it("returns a held running phase wherever it sits", () => {
        expect(reviewGate(awaiting(phase({ state: "done" }), phase({ state: "running", held: true })))).toEqual({
            phaseIdx: 1,
        });
    });
    it("is null when no phase is held and no gate has completed", () => {
        expect(reviewGate(awaiting(phase({ state: "done" })))).toBeNull();
        expect(reviewGate(awaiting(phase({ state: "done" }), phase({ state: "pending" })))).toBeNull();
        expect(reviewGate(awaiting(phase({ gate: true, state: "failed" }), phase({ state: "pending" })))).toBeNull();
        expect(reviewGate(awaiting(phase({ state: "running" }), phase({ state: "pending" })))).toBeNull();
    });
    it("a gate whose successor already started is passed, not awaiting", () => {
        expect(reviewGate(awaiting(phase({ gate: true, state: "done" }), phase({ state: "running" })))).toBeNull();
    });
    it("a completed gate with no successor is the gate", () => {
        expect(reviewGate(awaiting(phase({ gate: true, state: "done" })))).toEqual({ phaseIdx: 0 });
    });
});

describe("isTerminal / defaultRunId", () => {
    it("treats done/cancelled/failed as terminal", () => {
        expect(isTerminal("done")).toBe(true);
        expect(isTerminal("executing")).toBe(false);
    });
    it("defaultRunId prefers the most-recent non-terminal run", () => {
        const runs = [
            run({ id: "a", createdts: 1, status: "done" }),
            run({ id: "b", createdts: 2, status: "executing" }),
        ];
        expect(defaultRunId(runs)).toBe("b");
    });
    // a finished run is never the default: a channel with nothing live lands on the fresh-run state,
    // and a finished run only shows once the user picks it explicitly.
    it("defaultRunId is undefined when all runs are terminal", () => {
        const runs = [
            run({ id: "a", createdts: 1, status: "done" }),
            run({ id: "b", createdts: 2, status: "cancelled" }),
        ];
        expect(defaultRunId(runs)).toBeUndefined();
    });
    it("defaultRunId picks the newest of several live runs whatever their order", () => {
        const a = run({ id: "a", createdts: 1, status: "executing" });
        const b = run({ id: "b", createdts: 2, status: "executing" });
        const c = run({ id: "c", createdts: 3, status: "executing" });
        expect(defaultRunId([a, b, c])).toBe("c");
        expect(defaultRunId([c, a, b])).toBe("c");
        expect(defaultRunId([b, c, a])).toBe("c");
    });
    it("defaultRunId is undefined for no runs", () => {
        expect(defaultRunId([])).toBeUndefined();
    });
});

function agent(over: Partial<AgentVM> = {}): AgentVM {
    return { id: "t1", name: "claude", state: "working", ...over } as AgentVM;
    // note: cast — AgentVM has many fields; tests only touch id/name/state/ask
}

describe("phaseWorkers", () => {
    it("resolves tab: orefs to live roster rows, dropping missing ones", () => {
        const p: RunPhase = { kind: "execute", state: "running", workerorefs: ["tab:t1", "tab:gone"] };
        const agents = [agent({ id: "t1" })];
        expect(phaseWorkers(p, agents).map((a) => a.id)).toEqual(["t1"]);
    });
    it("returns empty for no orefs", () => {
        expect(phaseWorkers({ kind: "execute", state: "pending" }, [])).toEqual([]);
    });
});

describe("resolveActiveRunId", () => {
    it("keeps the current id when still visible", () => {
        expect(resolveActiveRunId([run({ id: "a" }), run({ id: "b" })], "b")).toBe("b");
    });
    it("falls back to the default when the current id is gone", () => {
        expect(resolveActiveRunId([run({ id: "a", createdts: 5, status: "executing" })], "b")).toBe("a");
    });
    it("returns undefined when nothing is visible", () => {
        expect(resolveActiveRunId([], "b")).toBeUndefined();
    });
});

describe("leadWorker", () => {
    it("returns the first worker of the current phase", () => {
        const r = run({
            status: "executing",
            phases: [phase({ state: "running", workerorefs: ["tab:t1"] })],
        });
        expect(leadWorker(r, [agent({ id: "t1" })])?.id).toBe("t1");
    });
    it("returns undefined when the current phase has no live worker", () => {
        const r = run({ status: "executing", phases: [phase({ state: "running" })] });
        expect(leadWorker(r, [])).toBeUndefined();
    });
    it("still resolves the lead on a terminal run (not terminal-gated)", () => {
        const r = run({
            status: "done",
            phases: [phase({ state: "done", workerorefs: ["tab:t1"] })],
        });
        expect(leadWorker(r, [agent({ id: "t1" })])?.id).toBe("t1");
    });
});

describe("steerTarget (regression after refactor)", () => {
    it("returns undefined on a terminal run even though a worker exists", () => {
        const r = run({
            status: "done",
            phases: [phase({ state: "done", workerorefs: ["tab:t1"] })],
        });
        expect(steerTarget(r, [agent({ id: "t1" })])).toBeUndefined();
    });
    it("returns the current phase worker on a live run", () => {
        const r = run({
            status: "executing",
            phases: [phase({ state: "running", workerorefs: ["tab:t1"] })],
        });
        expect(steerTarget(r, [agent({ id: "t1" })])?.id).toBe("t1");
    });
});

describe("planDirty", () => {
    it("is false when edited equals saved", () => {
        expect(planDirty("abc", "abc")).toBe(false);
    });
    it("is true when edited differs from saved", () => {
        expect(planDirty("abc x", "abc")).toBe(true);
    });
});

// a run landing on its own branch works in that tree: its lead writes artifacts there, and its changes are there
describe("runTree", () => {
    it("is the landing tree when the run has one, else the project", () => {
        expect(runTree({ projectpath: "/p" } as Run)).toBe("/p");
        expect(runTree({ projectpath: "/p", landpath: "/p/.waveterm/worktrees/r" } as Run)).toBe(
            "/p/.waveterm/worktrees/r"
        );
    });
    it("is the project once the run has landed, since landing removes its tree", () => {
        const landed = { projectpath: "/p", landpath: "/p/.waveterm/worktrees/r", land: { state: "landed" } } as Run;
        expect(runTree(landed)).toBe("/p");
        const held = { projectpath: "/p", landpath: "/p/.waveterm/worktrees/r", land: { state: "held" } } as Run;
        expect(runTree(held)).toBe("/p/.waveterm/worktrees/r");
    });
});

describe("liveWorkers", () => {
    it("returns recorded workers whose roster row is not idle, deduped across phases", () => {
        const r = run({
            phases: [
                { kind: "plan", state: "done", workerorefs: ["tab:a"] },
                { kind: "execute", state: "running", workerorefs: ["tab:b", "tab:c"] },
                { kind: "custom", state: "running", workerorefs: ["tab:b"] }, // b recurs → must dedup, not repeat
            ],
        });
        const agents = [
            agent({ id: "a", state: "idle" }),
            agent({ id: "b", state: "working" }),
            agent({ id: "c", state: "asking" }),
        ];
        expect(liveWorkers(r, agents).map((w) => w.id)).toEqual(["b", "c"]);
    });
    it("is empty when every recorded worker is idle or gone (blocked · worker exited)", () => {
        const r = run({ phases: [{ kind: "execute", state: "running", workerorefs: ["tab:a", "tab:gone"] }] });
        expect(liveWorkers(r, [agent({ id: "a", state: "idle" })])).toEqual([]);
    });
});

describe("cancelSurvivors", () => {
    it("returns live workers of a cancelled run, deduped across phases", () => {
        const r = run({
            status: "cancelled",
            phases: [
                { kind: "execute", state: "skipped", workerorefs: ["tab:a", "tab:b"] },
                { kind: "custom", state: "skipped", workerorefs: ["tab:b"] },
            ],
        });
        const agents = [agent({ id: "a", state: "working" }), agent({ id: "b", state: "asking" })];
        expect(cancelSurvivors(r, agents).map((w) => w.id)).toEqual(["a", "b"]);
    });
    it("excludes idle (already-exited) workers", () => {
        const r = run({ status: "cancelled", phases: [{ kind: "execute", state: "skipped", workerorefs: ["tab:a"] }] });
        expect(cancelSurvivors(r, [agent({ id: "a", state: "idle" })])).toEqual([]);
    });
    it("is empty for a non-cancelled run even with live workers", () => {
        const r = run({ status: "executing", phases: [{ kind: "execute", state: "running", workerorefs: ["tab:a"] }] });
        expect(cancelSurvivors(r, [agent({ id: "a", state: "working" })])).toEqual([]);
    });
});

describe("orchestrator derivations", () => {
    function orchHeldRun(): Run {
        return {
            id: "r1",
            goal: "g",
            mode: "orchestrator",
            status: "awaiting-review",
            phases: [{ kind: "orchestrate", state: "running", gate: true, held: true }],
            createdts: 1,
            workspaceid: "w",
            projectpath: "/p",
        } as unknown as Run;
    }

    it("reviewGate matches a held orchestrator phase", () => {
        expect(reviewGate(orchHeldRun())).toEqual({ phaseIdx: 0 });
    });

    it("isOrchestrator reads the mode", () => {
        expect(isOrchestrator(orchHeldRun())).toBe(true);
        expect(isOrchestrator({ mode: "pipeline" } as unknown as Run)).toBe(false);
        expect(isOrchestrator({} as unknown as Run)).toBe(false);
    });
});

const runtimeHarnesses: HarnessInfo[] = [
    { runtime: "claude", label: "Claude Code", installed: true, consultcapable: true, runworkercapable: true },
    { runtime: "codex", label: "Codex", installed: true, consultcapable: true, runworkercapable: true },
    { runtime: "pi", label: "Pi", installed: true, consultcapable: true, runworkercapable: true },
];

describe("runRuntimeView", () => {
    it("labels an empty runtime as legacy Claude", () => {
        expect(runRuntimeView({ runtime: "" } as Run, runtimeHarnesses)).toEqual({
            runtime: "claude",
            label: "Claude · legacy",
            legacy: true,
            valid: true,
        });
    });
    it("labels an explicit runtime from the catalog", () => {
        expect(runRuntimeView({ runtime: "pi" } as Run, runtimeHarnesses)).toMatchObject({
            label: "Pi",
            legacy: false,
            valid: true,
        });
    });
    it("renders an unknown runtime visibly invalid, never as Claude", () => {
        expect(runRuntimeView({ runtime: "mystery" } as Run, runtimeHarnesses)).toMatchObject({
            label: "Unknown: mystery",
            valid: false,
        });
    });
});

describe("runLiveWorkers", () => {
    const owner = () =>
        run({
            id: "owner",
            oid: "owner",
            status: "executing",
            phases: [{ kind: "orchestrate", state: "running", workerorefs: ["tab:lead"] }],
        });
    const lineage: Lineage = {
        roles: {
            lead: { kind: "lead", runId: "owner" },
            w1: { kind: "worker", leadRunId: "owner", taskId: "t-1" },
            w2: { kind: "worker", leadRunId: "owner", taskId: "t-2" },
            w3: { kind: "worker", leadRunId: "owner", taskId: "t-3" },
            other: { kind: "worker", leadRunId: "another-run", taskId: "t-1" },
        },
        runs: {},
    };
    it("counts an engine run's DAG workers while its lead is idle between wakes", () => {
        const agents = [
            agent({ id: "lead", state: "idle" }),
            agent({ id: "w1", state: "working" }),
            agent({ id: "w2", state: "asking" }),
            agent({ id: "w3", state: "idle" }),
            agent({ id: "other", state: "working" }),
        ];
        expect(runLiveWorkers(owner(), agents, lineage).map((w) => w.id)).toEqual(["w1", "w2"]);
    });
    it("lists a live lead once, ahead of its workers", () => {
        const agents = [agent({ id: "lead", state: "working" }), agent({ id: "w1", state: "working" })];
        expect(runLiveWorkers(owner(), agents, lineage).map((w) => w.id)).toEqual(["lead", "w1"]);
    });
    it("is the phase workers alone for a run with no DAG", () => {
        const r = run({ phases: [{ kind: "execute", state: "running", workerorefs: ["tab:a"] }] });
        const agents = [agent({ id: "a", state: "working" })];
        expect(runLiveWorkers(r, agents, { roles: {}, runs: {} }).map((w) => w.id)).toEqual(["a"]);
    });
});

describe("leadAsker", () => {
    it("is the run's own asking worker; a DAG worker's question goes to its lead first", () => {
        const r = run({ phases: [{ kind: "orchestrate", state: "running", workerorefs: ["tab:lead"] }] });
        expect(leadAsker(r, [agent({ id: "lead", state: "asking" }), agent({ id: "w1", state: "asking" })])?.id).toBe(
            "lead"
        );
        expect(
            leadAsker(r, [agent({ id: "lead", state: "working" }), agent({ id: "w1", state: "asking" })])
        ).toBeUndefined();
    });
});

describe("canResume", () => {
    const failed = (over: Partial<Run>) =>
        ({
            id: "r",
            goal: "g",
            workspaceid: "w",
            projectpath: "/p",
            status: "blocked",
            runtime: "claude",
            sessionid: "s-1",
            phases: [{ kind: "execute", state: "failed", workerorefs: ["tab:t1"] }],
            createdts: 1,
            ...over,
        }) as Run;

    it("offers Resume on a failed phase of a claude, pi or legacy run with a session", () => {
        expect(canResume(failed({}), 0)).toBe(true);
        expect(canResume(failed({ runtime: "pi" }), 0)).toBe(true);
        expect(canResume(failed({ runtime: undefined }), 0)).toBe(true);
    });

    it("hides Resume where the backend would refuse it", () => {
        expect(canResume(failed({ sessionid: undefined }), 0)).toBe(false);
        expect(canResume(failed({ runtime: "codex" }), 0)).toBe(false);
        expect(canResume(failed({ dagoref: "dag:1" }), 0)).toBe(false);
        expect(canResume(failed({ phases: [{ kind: "execute", state: "blocked" }] }), 0)).toBe(false);
        expect(canResume(failed({}), 3)).toBe(false);
    });
});
