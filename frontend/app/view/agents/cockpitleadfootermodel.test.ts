// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { leadLine, type LeadCount, type LeadLineInput } from "./cockpitleadfootermodel";
import type { RunWait } from "./cockpitsessionmodel";

const MIN = 60_000;
const NOW = new Date(2026, 11, 3, 12, 0, 0).getTime();

const run = { id: "r", oid: "r", mode: "orchestrator", status: "running", createdts: NOW - 60 * MIN } as Run;
const task = (id: string, state: string, over: Partial<TaskNode> = {}): TaskNode => ({
    id,
    label: `Task ${id}`,
    state,
    ...over,
});
const dagOf = (tasks: TaskNode[]) => ({ tasks }) as TaskGroup;
// merged, then running, then pending
const plan = (merged: number, running: number, pending: number) =>
    dagOf([
        ...Array.from({ length: merged }, (_, i) => task(`m${i + 1}`, "done", { merged: true })),
        ...Array.from({ length: running }, (_, i) => task(`r${i + 1}`, "running", { spawnedts: NOW - (i + 2) * MIN })),
        ...Array.from({ length: pending }, (_, i) => task(`p${i + 1}`, "pending")),
    ]);
const input = (over: Partial<LeadLineInput>): LeadLineInput => ({
    run,
    dag: undefined,
    digest: undefined,
    wait: null,
    ...over,
});
const down = (state: string, returning = false) =>
    ({ ...run, dagoref: "d", leaddown: { ts: NOW, state, returning } }) as Run;
const workerDown = { ...run, mode: "quick", status: "blocked", phases: [{ state: "failed" }] } as Run;
const yours = { runId: "r", owner: "you", short: "Final failed" } as RunWait;
const count = (c: LeadCount | null) => (c == null ? null : `${c.n}${c.after}`);

describe("leadLine", () => {
    it.each<[string, LeadLineInput, boolean, string, string | null]>([
        ["before a plan", input({}), false, "Planning", null],
        ["before a plan, narrow", input({}), true, "Planning", null],
        [
            "the first two running tasks and the rest",
            input({ dag: plan(3, 7, 2) }),
            false,
            "Task r1, Task r2, 5 more",
            "3/12 tasks · 7 workers",
        ],
        ["narrow: one task and the rest", input({ dag: plan(3, 7, 2) }), true, "Task r1, 6 more", "3/12 · 7 workers"],
        ["two running: no more", input({ dag: plan(1, 2, 1) }), false, "Task r1, Task r2", "1/4 tasks · 2 workers"],
        ["one worker", input({ dag: plan(1, 1, 1) }), false, "Task r1", "1/3 tasks · 1 worker"],
        ["every task merged, narrow", input({ dag: plan(12, 0, 0) }), true, "Running", "12/12"],
        [
            "a skipped task counts as settled",
            input({ dag: dagOf([task("m1", "done", { merged: true }), task("s1", "skipped"), task("r1", "running")]) }),
            false,
            "Task r1",
            "2/3 tasks · 1 worker",
        ],
        ["nothing running before the end", input({ dag: plan(2, 0, 2) }), false, "Running", "2/4 tasks"],
        [
            "its plan under review",
            input({ dag: { ...plan(0, 0, 3), status: "plan-review" } }),
            false,
            "Reviewing plan",
            "0/3 tasks",
        ],
        [
            "merged, the final stage at work",
            input({
                dag: { ...plan(2, 0, 0), status: "finalizing", final: { state: "checking", round: 1, step: "final" } },
            }),
            false,
            "Verifying · running Final",
            "2/2 tasks",
        ],
        [
            "its lead wrapping up",
            input({ dag: { ...plan(2, 0, 0), status: "done", final: { state: "passed", round: 1 } } }),
            false,
            "Lead wrapping up",
            "2/2 tasks",
        ],
        [
            "a wait on you",
            input({ dag: plan(12, 0, 0), wait: yours }),
            false,
            "Final failed · waits on you",
            "12/12 tasks",
        ],
        [
            "a wait the lead has, over the tasks still running",
            input({ dag: plan(3, 7, 2), wait: { ...yours, owner: "lead" } }),
            false,
            "Final failed · lead has it",
            "3/12 tasks · 7 workers",
        ],
        ["a lead stopped before a plan", input({ run: down("exited"), wait: yours }), false, "Lead exited", null],
        [
            "a lead stopped mid-plan: the short count, leaving room for the way back",
            input({ run: down("silent"), dag: plan(3, 1, 2), wait: yours }),
            false,
            "Lead not responding",
            "3/6 · 1 worker",
        ],
        [
            "a stopped lead, narrow: no count",
            input({ run: down("exited"), dag: plan(3, 1, 2) }),
            true,
            "Lead exited",
            null,
        ],
        [
            "a stopped lead its conductor has",
            input({ run: down("exited"), wait: { ...yours, owner: "conductor" } }),
            false,
            "Lead exited · conductor has it",
            null,
        ],
        [
            "a lead Arc is restarting",
            input({ run: down("exited", true), dag: plan(3, 1, 2) }),
            false,
            "Lead exited · restarting",
            "3/6 tasks · 1 worker",
        ],
        ["a stopped quick worker", input({ run: workerDown, wait: yours }), false, "Worker exited", null],
    ])("%s", (_, lead, narrow, text, want) => {
        const line = leadLine(lead, NOW, { narrow, pointed: null });
        expect(line.text).toBe(text);
        expect(line.detail).toBe("");
        expect(count(line.count)).toBe(want);
    });

    it("waits on you in the waiting tone, and only then", () => {
        expect(leadLine(input({ dag: plan(12, 0, 0), wait: yours }), NOW, { narrow: false, pointed: null }).yours).toBe(
            true
        );
        expect(leadLine(input({ dag: plan(3, 7, 2) }), NOW, { narrow: false, pointed: null }).yours).toBe(false);
        const leads = input({ dag: plan(12, 0, 0), wait: { ...yours, owner: "lead" } });
        expect(leadLine(leads, NOW, { narrow: false, pointed: null }).yours).toBe(false);
        const stopped = input({ run: down("exited"), wait: yours });
        expect(leadLine(stopped, NOW, { narrow: false, pointed: null }).yours).toBe(true);
        const returning = input({ run: down("exited", true), wait: yours });
        expect(leadLine(returning, NOW, { narrow: false, pointed: null }).yours).toBe(false);
    });

    it.each<[string, number, string, string]>([
        ["a merged task", 0, "Task m1", "merged"],
        ["a running task: its state and time", 3, "Task r1", "running · 2m"],
        ["a pending task: no time", 10, "Task p1", "queued"],
    ])("pointing at %s", (_, i, text, detail) => {
        const line = leadLine(input({ dag: plan(3, 7, 2), wait: yours }), NOW, { narrow: false, pointed: i });
        expect(line.text).toBe(text);
        expect(line.detail).toBe(detail);
        expect(line.yours).toBe(false);
        expect(count(line.count)).toBe("3/12 tasks · 7 workers");
    });

    it("rolls the count's number when a task merges", () => {
        const before = leadLine(input({ dag: plan(3, 7, 2) }), NOW, { narrow: false, pointed: null }).count;
        const after = leadLine(input({ dag: plan(4, 6, 2) }), NOW, { narrow: false, pointed: null }).count;
        expect([before?.n, after?.n]).toEqual([3, 4]);
    });
});
