// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { RunInfo } from "./runlineage";
import {
    endedLine,
    landingBranch,
    laneRows,
    questionOrder,
    runElapsedMs,
    runHeadline,
    runLog,
    runSegments,
    taskFacts,
    thenTask,
} from "./runrail";

describe("runHeadline", () => {
    const tasks = [{ id: "t-1", label: "do t-1", state: "pending" }] as TaskNode[];
    const run = (dag: Partial<TaskGroup> = {}, over: Partial<RunInfo> = {}): RunInfo => ({
        runId: "R",
        channelId: "c",
        title: "",
        project: "",
        status: "executing",
        dag: { status: "running", tasks, ...dag } as TaskGroup,
        ...over,
    });
    const stage = (final: Partial<FinalStage>) =>
        run({ status: "finalizing", final: { round: 1, ...final } as FinalStage });
    const moves = { owner: null, finalNext: "next Final", next: "dispatching t-1" };

    it.each<[string, RunInfo, Partial<Parameters<typeof runHeadline>[1]>, ReturnType<typeof runHeadline>]>([
        [
            "at work says what the engine does next",
            run(),
            {},
            { text: "Running", tone: "working", tail: "next dispatching t-1" },
        ],
        [
            "with a question you hold says what comes after it",
            run(),
            { owner: "you" },
            { text: "Running · waits on you", tone: "warning", tail: "then t-1 · do t-1" },
        ],
        [
            "with a stalled task keeps its word and says so",
            run(),
            { note: "stalled" },
            { text: "Running", tone: "working", tail: "stalled · next dispatching t-1" },
        ],
        [
            "blocked, its lead's",
            run({ status: "blocked" }),
            { owner: "lead", next: null },
            { text: "Blocked · lead has it", tone: "muted", tail: "" },
        ],
        [
            "in its final stage says the stage's next",
            stage({ state: "verifying" }),
            {},
            { text: "Verifying", tone: "working", tail: "next Final" },
        ],
        [
            "held at the gate names the hold",
            stage({ state: "verifying", held: "cpu" }),
            {},
            { text: "Waiting for CPU", tone: "working", tail: "next Final" },
        ],
        // nothing runs after a failed stage, whatever hold is left on it
        [
            "whose final stage failed waits on the lead's fix round",
            stage({ state: "failed", held: "cpu" }),
            {},
            { text: "Final failed", tone: "error", tail: "waiting on the lead's fix round" },
        ],
        [
            "whose failed final stage is yours names no fix round",
            stage({ state: "failed" }),
            { owner: "you" },
            { text: "Final failed · waits on you", tone: "error", tail: "" },
        ],
        [
            "whose plan is done is its lead's to wrap up",
            run({ status: "done" }),
            {},
            { text: "Lead wrapping up", tone: "working", tail: "" },
        ],
        [
            "that landed",
            run({ status: "done" }, { status: "done", land: { state: "landed" } as RunLand }),
            { note: "cleanup failed" },
            { text: "Landed", tone: "success", tail: "cleanup failed" },
        ],
        // the wait list is polled, so a wait can outlive the run it was of
        [
            "that landed under a wait not dropped yet",
            run({ status: "done" }, { status: "done", land: { state: "landed" } as RunLand }),
            { owner: "you" },
            { text: "Landed", tone: "success", tail: "" },
        ],
    ])("a run %s", (_name, r, over, want) => {
        expect(runHeadline(r, { ...moves, ...over })).toEqual(want);
    });
});

const MIN = 60_000;
const NOW = 100 * MIN;

function task(id: string, state: string, over: Partial<TaskNode> = {}): TaskNode {
    return { id, label: `do ${id}`, state, ...over };
}

// lanes t-1 -> t-3, t-2 -> t-4, and t-5 joining both
const dag = {
    tasks: [
        task("t-1", "done", { merged: true }),
        task("t-2", "done", { merged: true }),
        task("t-3", "running", { deps: ["t-1"], firstactivity: NOW - 4 * MIN }),
        task("t-4", "running", { deps: ["t-2"] }),
        task("t-5", "pending", { deps: ["t-3", "t-4"] }),
    ],
} as TaskGroup;

const digest = {
    lanes: [["t-1", "t-3"], ["t-2", "t-4"], ["t-5"]],
    tasks: [{ taskid: "t-4", waitreason: "lead-ask" }],
    report: { commits: [{ taskid: "t-1", commit: "a1b2c3d4e5f6" }] },
} as DagStatusDigest;

describe("laneRows", () => {
    it("names each lane's task in play and where it stands", () => {
        expect(laneRows(dag, digest, 0)).toEqual([
            { key: "t-1", taskId: "t-3", name: "t-3 · do t-3", hist: "t-1 merged", state: "working", text: "working" },
            { key: "t-2", taskId: "t-4", name: "t-4 · do t-4", hist: "t-2 merged", state: "lead", text: "lead" },
            {
                key: "t-5",
                taskId: "t-5",
                name: "t-5 · do t-5",
                hist: "waits on t-3, t-4",
                state: "pending",
                text: "queued",
            },
        ]);
    });

    it("reads a question the human holds as asking you", () => {
        const held = { ...digest, tasks: [{ taskid: "t-4", waitreason: "ask" }] } as DagStatusDigest;
        expect(laneRows(dag, held, 0)[1]).toMatchObject({ state: "asking", text: "asks you" });
    });

    it("shows a finished lane's tip with its merged commit", () => {
        const finished = {
            tasks: [task("t-1", "done", { merged: true }), task("t-2", "done", { merged: true, deps: ["t-1"] })],
        } as TaskGroup;
        const d = { lanes: [["t-1", "t-2"]], report: { commits: [{ taskid: "t-2", commit: "9e04f1aa77" }] } };
        expect(laneRows(finished, d as DagStatusDigest, 0)).toEqual([
            { key: "t-1", taskId: "t-2", name: "t-2 · do t-2", hist: "9e04f1a", state: "done", text: "merged" },
        ]);
    });

    it("puts the first unfinished task in play, not the lane's last", () => {
        const g = {
            tasks: [task("t-1", "done", { merged: true }), task("t-2", "running"), task("t-3", "pending")],
        } as TaskGroup;
        const d = { lanes: [["t-1", "t-2", "t-3"]] } as DagStatusDigest;
        expect(laneRows(g, d, 0)).toEqual([
            { key: "t-1", taskId: "t-2", name: "t-2 · do t-2", hist: "t-1 merged", state: "working", text: "working" },
        ]);
    });

    it("mutes a finished lane whose last task was skipped rather than done", () => {
        const g = { tasks: [task("t-1", "done", { merged: true }), task("t-2", "skipped")] } as TaskGroup;
        const d = { lanes: [["t-1", "t-2"]] } as DagStatusDigest;
        expect(laneRows(g, d, 0)).toEqual([
            { key: "t-1", taskId: "t-2", name: "t-2 · do t-2", hist: "", state: "muted", text: "skipped" },
        ]);
    });

    it("lists only the deps a queued task still waits on", () => {
        const g = {
            tasks: [
                task("t-1", "done", { merged: true }),
                task("t-2", "running"),
                task("t-3", "pending", { deps: ["t-1", "t-2"] }),
            ],
        } as TaskGroup;
        const d = { lanes: [["t-3"]] } as DagStatusDigest;
        expect(laneRows(g, d, 0)[0]).toEqual({
            key: "t-3",
            taskId: "t-3",
            name: "t-3 · do t-3",
            hist: "waits on t-2",
            state: "pending",
            text: "queued",
        });
    });

    it("says nothing of waiting when every dep of a queued task is done", () => {
        const g = {
            tasks: [task("t-1", "done", { merged: true }), task("t-2", "ready", { deps: ["t-1"] })],
        } as TaskGroup;
        const d = { lanes: [["t-1", "t-2"]] } as DagStatusDigest;
        expect(laneRows(g, d, 0)[0]).toMatchObject({
            taskId: "t-2",
            hist: "t-1 merged",
            state: "pending",
            text: "queued",
        });
    });

    it("shows a failing task as failed, with its state in words as the text", () => {
        const g = { tasks: [task("t-1", "done", { merged: true }), task("t-2", "verify-failed")] } as TaskGroup;
        const d = { lanes: [["t-1", "t-2"]] } as DagStatusDigest;
        expect(laneRows(g, d, 0)).toEqual([
            {
                key: "t-1",
                taskId: "t-2",
                name: "t-2 · do t-2",
                hist: "t-1 merged",
                state: "failed",
                text: "verify failed",
            },
        ]);
    });

    it("has no rows before the digest lists lanes", () => {
        expect(laneRows(dag, undefined, 0)).toEqual([]);
    });

    // D6: a done tip waiting on its merge is not done, and reads the gate's line wherever it shows
    describe("a tip at the merge gate", () => {
        const g = {
            tasks: [
                task("t-1", "done", { merged: true }),
                task("t-2", "done", { deps: ["t-1"] }),
                task("t-3", "verifying"),
            ],
        } as TaskGroup;
        const gate = (tip: Partial<DagTaskDigest>) =>
            ({ lanes: [["t-1", "t-2"], ["t-3"]], tasks: [{ taskid: "t-2", ...tip }] }) as DagStatusDigest;

        it("reads a held tip as pending, waiting on the holder", () => {
            expect(laneRows(g, gate({ mergestate: "held", mergeheldby: "t-3" }), 0)[0]).toEqual({
                key: "t-1",
                taskId: "t-2",
                name: "t-2 · do t-2",
                hist: "t-1 merged",
                state: "pending",
                text: "merge ready · waits on t-3's Verify",
            });
        });

        it("reads a ready tip as pending, merge ready", () => {
            expect(laneRows(g, gate({ mergestate: "ready" }), 0)[0]).toMatchObject({
                state: "pending",
                text: "merge ready",
            });
        });

        it("reads a merged tip as done, as before", () => {
            expect(laneRows(g, gate({ mergestate: "merged" }), 0)[0]).toMatchObject({ state: "done", text: "done" });
        });
    });
});

describe("thenTask", () => {
    it("names the first task not started yet", () => {
        expect(thenTask(dag)).toBe("t-5 · do t-5");
        expect(thenTask({ tasks: [task("t-1", "done")] } as TaskGroup)).toBeUndefined();
    });
});

describe("runSegments", () => {
    it("gives each task a slot in plan order", () => {
        const held = { ...digest, tasks: [{ taskid: "t-4", waitreason: "ask" }] } as DagStatusDigest;
        expect(runSegments(dag, held)).toEqual(["done", "done", "working", "asking", "pending"]);
    });
    // W1-50: the strip filled a task the count beside it left out
    it("fills a done task only once it has merged, where the plan merges", () => {
        const done = [task("t-1", "done", { merged: true }), task("t-2", "done")];
        expect(runSegments({ tasks: done } as TaskGroup, undefined)).toEqual(["done", "pending"]);
        expect(runSegments({ tasks: [task("t-1", "done")] } as TaskGroup, undefined)).toEqual(["done"]);
    });
});

describe("taskFacts", () => {
    it("says a running task's lane, what it depends on and how long this attempt has run", () => {
        expect(taskFacts(dag, digest, "t-3", NOW)).toEqual({
            laneText: "t-1 → t-3",
            depends: "t-1 · merged",
            resultLabel: "Attempt",
            result: "1 · 4m",
            merged: false,
        });
    });

    it("names no lane for a task alone in its lane", () => {
        expect(taskFacts(dag, { ...digest, lanes: [["t-3"]] }, "t-3", NOW)?.laneText).toBeUndefined();
    });

    it("counts a retried task's attempt past its failures", () => {
        const retried = { tasks: [task("t-1", "running", { attempts: 2 })] } as TaskGroup;
        expect(taskFacts(retried, undefined, "t-1", NOW)?.result).toBe("3 · running");
    });

    it("reads a finished task's result as merged with its commit", () => {
        expect(taskFacts(dag, digest, "t-1", NOW)).toMatchObject({
            depends: "none",
            resultLabel: "Result",
            result: "merged a1b2c3d",
            merged: true,
        });
    });

    it("has no facts for a task the dag does not hold", () => {
        expect(taskFacts(dag, digest, "t-9", NOW)).toBeUndefined();
    });
});

describe("run clock and questions", () => {
    it("runs the clock from the dag's start until the run ends, then keeps the settled figure", () => {
        const started = { createdts: NOW - 5 * MIN } as TaskGroup;
        expect(runElapsedMs(started, { next: { kind: "dispatch" } } as DagStatusDigest, NOW)).toBe(5 * MIN);
        const ended = { next: { kind: "terminal" }, durations: { elapsedms: 3 * MIN } } as DagStatusDigest;
        expect(runElapsedMs(started, ended, NOW)).toBe(3 * MIN);
        expect(runElapsedMs(undefined, undefined, NOW)).toBe(0);
    });

    it("puts the questions waiting on you before the lead's, oldest first", () => {
        const ask = (taskid: string, owner: string, ts: number) => ({ taskid, owner, ts }) as DagAskItem;
        const order = questionOrder([ask("t-1", "lead", 1), ask("t-2", "user", 3), ask("t-3", "user", 2)]);
        expect(order.map((a) => a.taskid)).toEqual(["t-3", "t-2", "t-1"]);
    });
});

describe("runLog", () => {
    const ev = (id: string, ts: number, kind: string, detail?: object): RunEvent =>
        ({ id, ts, kind, detail: detail ? JSON.stringify(detail) : undefined }) as RunEvent;

    it("keeps the newest rows first", () => {
        const rows = runLog([ev("a", 1, "dag-done"), ev("b", 3, "dag-done"), ev("c", 2, "dag-done"), ev("d", 0, "x")]);
        expect(rows.map((r) => r.id)).toEqual(["b", "c", "a"]);
    });
});

describe("laneRows past the worker", () => {
    // a reviewing or verifying task's worker is done; the lane says which, as the tree does, not "working"
    it("names a task under review or under its merge's Verify", () => {
        const g = {
            tasks: [task("t-1", "verifying", { verifystartedts: 1_000 }), task("t-2", "reviewing")],
        } as TaskGroup;
        const d = { lanes: [["t-1"], ["t-2"]] } as DagStatusDigest;
        const rows = laneRows(g, d, 61_000);
        expect(rows.map((r) => [r.state, r.text])).toEqual([
            ["working", "verifying 1m"],
            ["working", "reviewing"],
        ]);
    });
});

describe("endedLine", () => {
    it("says what a done task came to and that its session ended", () => {
        const digest = { report: { commits: [{ taskid: "t-1", commit: "a1b2c3d4e5f6" }] } } as DagStatusDigest;
        const run = { runId: "b85abade-fc46-491e-89bf-533150cb7a47", landPath: "/wt/b85abade", digest };
        expect(endedLine(task("t-1", "done", { merged: true }), run)).toBe(
            "t-1 · do t-1 merged into wave/b85abade-fc46-491e-89bf-533150cb7a47 as a1b2c3d · session ended"
        );
        expect(endedLine(task("t-2", "done", { merged: true }), undefined)).toBe("t-2 · do t-2 merged · session ended");
        expect(endedLine(task("t-3", "done"), run)).toBe("t-3 · do t-3 done · session ended");
    });
    // a run with no tree of its own lands straight into its base, which need not be main
    it("names the base a run lands straight into, and a failed task's state in words", () => {
        const run = { runId: "R", base: "release/2.6", digest: undefined };
        expect(endedLine(task("t-1", "done", { merged: true }), run)).toBe(
            "t-1 · do t-1 merged into release/2.6 · session ended"
        );
        expect(endedLine(task("t-2", "verify-failed"), run)).toBe("t-2 · do t-2 verify failed · session ended");
    });
    it("lands a run with its own tree on wave/<full id>, the branch the engine creates, else on its base", () => {
        expect(landingBranch({ runId: "b85abade-fc46-491e-89bf-533150cb7a47", landPath: "/x" })).toBe(
            "wave/b85abade-fc46-491e-89bf-533150cb7a47"
        );
        expect(landingBranch({ runId: "R", base: "main" })).toBe("main");
        expect(landingBranch({ runId: "R" })).toBeUndefined();
    });
});
