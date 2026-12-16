// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { AgentEntry } from "./agentsviewmodel";
import { arcMessageOf } from "./arcmessage";
import {
    brainstormLineView,
    briefView,
    builderCountsOf,
    failingLogLine,
    finalDefectCount,
    finalRoundOf,
    initiativeLines,
    judgeResultOf,
    LEAD_ASK_DEADLINE_MS,
    planPassedInGap,
    settledTasks,
    WAIT_FOLD_MIN_MS,
    waitedSummary,
    wakeEvents,
    wakeParts,
    type PaneActionKind,
} from "./arcmessagemodel";
import { brainstormLine, settleLine, type BrainstormAction, type BrainstormFile } from "./brainstormmodel";
import type { RunRole } from "./runlineage";

// inputs follow the shapes of the engine's format strings (pkg/orchestrate/queue.go, wake.go)
const status = (t: string) => `wsh jarvis dag status ${t}`;
const one = (text: string) => {
    const parts = wakeParts(text);
    expect(parts).toHaveLength(1);
    return parts[0];
};

describe("wakeParts: each wake phrase", () => {
    it("plan review failed: round, last, findings split on their numbering with the lens kept", () => {
        const p = one(
            "wake: plan review failed in round 1: [Second pass] 1) Task 3 changes writeLaunchPrompt. 2) Task 4 renames the prompt. Passed: Full review. Revise the plan (put spec changes to the human) and run `wsh jarvis dag submit` again."
        );
        expect(p).toMatchObject({ kind: "plan-review-failed", round: 1, last: false });
        expect(p.findings).toHaveLength(2);
        expect(p.findings?.map((f) => f.lens)).toEqual(["Second pass", "Second pass"]);
        expect(p.findings?.[1].text.startsWith("Task 4")).toBe(true);

        const last = one(
            "wake: plan review failed in round 2, the last: [Full review] a single block. Put it to the human; as one ask"
        );
        expect(last).toMatchObject({ round: 2, last: true });
        expect(last.findings).toHaveLength(1);
    });

    it("plan review failed: lenses split only on the engine's titles, a block's preamble kept, a lost picks reviewer no finding", () => {
        const p = one(
            "wake: plan review failed in round 1: [Second pass] Two defects. 1) Task t2 reads values[i] before it is set. 2) The plan omits the [WIP] migration. [Full review] did not finish: timed out Passed: Spec coverage. Revise the plan (put spec changes to the human) and run `wsh jarvis dag submit` again."
        );
        expect(p.findings).toEqual([
            { lens: "Second pass", text: "Two defects. Task t2 reads values[i] before it is set." },
            { lens: "Second pass", text: "The plan omits the [WIP] migration." },
        ]);
    });

    it("the plan reviewer did not finish: round and reason", () => {
        expect(
            one(
                "wake: the plan reviewer did not finish in round 1 (it exited). Run `wsh jarvis dag submit` again to review the plan once more."
            )
        ).toMatchObject({ kind: "plan-reviewer-lost", round: 1, reason: "it exited" });
    });

    it("never started: the task and its minutes", () => {
        expect(
            one("wake: task t-5 never started: no worker process 5m after spawn. wsh jarvis dag retry t-5")
        ).toMatchObject({
            kind: "never-started",
            taskId: "t-5",
            minutes: 5,
        });
    });

    it("merge conflict: the lane's last task and its files, or none", () => {
        expect(
            one(`wake: merge conflict landing lane ending at task t-6 in frontend/a.tsx, pkg/b.go. ${status("t-6")}`)
        ).toMatchObject({ kind: "merge-conflict", taskId: "t-6", files: ["frontend/a.tsx", "pkg/b.go"] });
        expect(
            one(`wake: merge conflict landing lane ending at task t-6. git status, then ${status("t-6")}`)
        ).toMatchObject({
            taskId: "t-6",
            files: [],
        });
    });

    it("may be stuck: the task and the reason", () => {
        expect(
            one(
                `wake: task t-4 may be stuck: the same test has failed for 14 minutes. Tell it (\`wsh jarvis dag tell t-4 "…"\`), retry, escalate, or let it run. ${status("t-4")}`
            )
        ).toMatchObject({ kind: "may-be-stuck", taskId: "t-4", reason: "the same test has failed for 14 minutes" });
    });

    it("failed: the task, its kind, retry spent and the failure line", () => {
        const p = one(`wake: task t-7 failed (tests): FAIL boardsdraw.test.ts, retry spent. ${status("t-7")}`);
        expect(p).toMatchObject({ kind: "task-failed", taskId: "t-7", failKind: "tests", retrySpent: true });
        expect(p.items).toEqual(["FAIL boardsdraw.test.ts"]);
        // the engine's detail lines under it join its body
        const multi = one(
            `wake: task t-7 failed (tests), retry spent. ${status("t-7")}\n› erases a stroke\nexpected 2, received 3`
        );
        expect(multi.items).toEqual(["› erases a stroke", "expected 2, received 3"]);
    });

    it("hung, worker idle, worker exited: the task", () => {
        expect(one(`wake: task t-2 hung: silent 12m, process alive, no ask pending. ${status("t-2")}`)).toMatchObject({
            kind: "task-hung",
            taskId: "t-2",
            minutes: 12,
        });
        expect(
            one(
                `wake: task t-2's worker ended its turn without completing and is idle; its complete may not have landed. ${status("t-2")}`
            )
        ).toMatchObject({ kind: "worker-idle", taskId: "t-2" });
        expect(
            one(`wake: task t-2's worker is idle after its last turn failed: API error 529. ${status("t-2")}`)
        ).toMatchObject({
            kind: "worker-idle",
            taskId: "t-2",
            reason: "API error 529",
        });
        expect(one(`wake: task t-3's worker exited without reporting complete. ${status("t-3")}`)).toMatchObject({
            kind: "worker-exited",
            taskId: "t-3",
        });
    });

    it("final stage failed: round, last and one defect per detail line", () => {
        const p = one(
            "wake: the final stage failed on the merged result in round 1. Write a fix plan and run `wsh jarvis dag submit --round --plan <fix plan>`. Put it to the human if the fix is a product call:\nboards-draw · step 4: the arrow stays\n- boards-surface · step 2: text runs under the toolbar"
        );
        expect(p).toMatchObject({ kind: "final-failed", round: 1, last: false });
        expect(p.of).toBeUndefined();
        expect(p.sha).toBeUndefined();
        expect(p.items).toHaveLength(2);
        expect(p.items?.[1].startsWith("boards-surface")).toBe(true);
        expect(finalRoundOf(p)).toEqual({ round: 1 });

        const last = one(
            "wake: the final stage failed on the merged result in round 2, the last. Put it to the human:\nonly one"
        );
        expect(finalRoundOf(last)).toEqual({ round: 2, of: 2 });
        expect(last.items).toHaveLength(1);
    });

    it("final stage failed: the engine's total and commit", () => {
        const p = one(
            "wake: the final stage failed on the merged result 3a7f1c2 in round 1 of 3. Write a fix plan:\nboards-draw · step 4: the arrow stays"
        );
        expect(p).toMatchObject({ kind: "final-failed", round: 1, of: 3, sha: "3a7f1c2", last: false });
        expect(p.items).toHaveLength(1);
        expect(finalRoundOf(p)).toEqual({ round: 1, of: 3 });

        const last = one(
            "wake: the final stage failed on the merged result 3a7f1c2 in round 3 of 3, the last. Put it to the human:\nonly one"
        );
        expect(last).toMatchObject({ kind: "final-failed", round: 3, of: 3, last: true });
        expect(finalRoundOf(last)).toEqual({ round: 3, of: 3 });

        const noSha = one("wake: the final stage failed on the merged result in round 1 of 3. Write a fix plan:\nx");
        expect(noSha).toMatchObject({ kind: "final-failed", round: 1, of: 3 });
        expect(noSha.sha).toBeUndefined();
    });

    it("final step killed, run finished, questions waiting", () => {
        expect(
            one(
                "wake: a step of the final stage was killed from outside in round 2, before it judged anything. Write no fix plan:\nkilled"
            )
        ).toMatchObject({
            kind: "final-killed",
            round: 2,
        });
        expect(one("wake: run finished. wsh jarvis dag status").kind).toBe("run-finished");
        expect(one("wake: 1 question waiting. wsh jarvis dag asks")).toMatchObject({ kind: "questions", count: 1 });
        expect(one("wake: 3 questions waiting. wsh jarvis dag asks")).toMatchObject({ count: 3 });
    });

    it("Verify failed, review failed, passed with a note, engine stuck", () => {
        expect(
            one(`wake: Verify failed after merging task t-3 (exit 1): FAIL a.test.ts. ${status("t-3")}`)
        ).toMatchObject({
            kind: "verify-failed",
            taskId: "t-3",
            reason: "exit 1",
            items: ["FAIL a.test.ts"],
        });
        expect(one(`wake: review failed for task t-4: returns input on n = 0. ${status("t-4")}`)).toMatchObject({
            kind: "review-failed",
            taskId: "t-4",
            reason: "returns input on n = 0",
        });
        expect(
            one(`wake: task t-2 passed review with a note for later tasks: import add. ${status("t-2")}`)
        ).toMatchObject({
            kind: "review-note",
            taskId: "t-2",
            items: ["import add"],
        });
        expect(
            one(
                "wake: the engine is stuck: the tick holds the lock. It will not recover by itself: put it to the human"
            )
        ).toMatchObject({
            kind: "engine-stuck",
            reason: "the tick holds the lock",
        });
    });

    it("approvals turned autonomous and back", () => {
        expect(one("wake: approvals for this run are now autonomous and the human is away. rules").kind).toBe(
            "autonomous-on"
        );
        expect(one("wake: approvals for this run are back to Ask me: from your next decision").kind).toBe(
            "autonomous-off"
        );
    });

    // one example of each format the engine added after the first matchers (queue.go, basecheck.go format strings)
    it.each([
        [
            'wake: the light plan review failed: [Light review] 1) Task t2 has no test. 2) The plan omits the migration.. Revise the plan file to answer each finding (put spec changes to the human) and run `wsh jarvis dag submit` again: with 3 tasks or fewer it dispatches with no second review, and with more it gets the full review. To run the plan unchanged instead, because no finding holds, run `wsh jarvis dag planreview accept "<why>"`.',
            {
                kind: "light-review-failed",
                findings: [
                    { lens: "Light review", text: "Task t2 has no test." },
                    { lens: "Light review", text: "The plan omits the migration." },
                ],
            },
        ],
        [
            "wake: the light plan reviewer did not finish, 2 times (it exited). Run `wsh jarvis dag submit` again with the same plan: it opens a fresh light review, since the plan never dispatches without a verdict.",
            { kind: "light-reviewer-lost", count: 2, reason: "it exited" },
        ],
        [
            `wake: git refused the merge landing lane ending at task t-4 (error: untracked working tree files would be overwritten by merge). ${status("t-4")}`,
            {
                kind: "merge-refused",
                taskId: "t-4",
                items: ["error: untracked working tree files would be overwritten by merge"],
            },
        ],
        [
            `wake: your \`wsh jarvis dag merge --continue t-5\` failed after the call timed out: merge conflict in a.go. ${status("t-5")}`,
            { kind: "land-failed", command: "dag merge --continue", taskId: "t-5", items: ["merge conflict in a.go"] },
        ],
        [
            "wake: the human reran the final stage of round 2; its failure was outside the code. Drop any fix plan for it; the stage's outcome wakes you.",
            { kind: "final-rerun", round: 2 },
        ],
        [
            "wake: the plan's Check `go build ./...` already fails on the base, before any task (exit 1: undefined: Foo). Workers are told those failures are not theirs, and the final stage reports a Check failure as unverified, not failed. Fix the base if it is yours to fix.",
            { kind: "base-check-failed", command: "go build ./...", items: ["exit 1: undefined: Foo"] },
        ],
    ])("classifies %s", (text, want) => {
        expect(one(text)).toMatchObject(want);
    });

    it("an unknown wake falls back with its whole text", () => {
        expect(one("wake: something the engine says now")).toEqual({
            kind: "unknown",
            text: "wake: something the engine says now",
        });
    });

    it("a composed wake yields one part per line, its sections parts of their own", () => {
        const parts = wakeParts(
            [
                `wake: task t-5 never started: no worker process 5m after spawn. wsh jarvis dag retry t-5`,
                `wake: task t-3's worker exited without reporting complete. ${status("t-3")}`,
                "wake: 1 question waiting. wsh jarvis dag asks",
                "Unverified:",
                "t-1 test order",
                "Since your last wake:",
                "t-2 landed",
                "t-4 landed",
            ].join("\n")
        );
        expect(parts.map((p) => p.kind)).toEqual(["never-started", "worker-exited", "questions", "caveats", "quiet"]);
        expect(parts[3].items).toEqual(["t-1 test order"]);
        expect(parts[4].items).toHaveLength(2);
    });

    it("final stage failed: a log body keeps each line's indentation and markers, its CR and trailing space dropped", () => {
        const p = one(
            [
                "wake: the final stage failed on the merged result in round 1. Write a fix plan:",
                "Final `sh scripts/final.sh` failed (exit 1):",
                "  ok 23 [chromium] › a.spec.ts:1:1 › shows the note (443ms)\r",
                "  x  55 [chromium] › b.spec.ts:278:1 › boxes glide (1.2s)  ",
                "  -  58 [chromium] › b.spec.ts:377:1 › skipped one",
                "    Error: expect(received).not.toEqual(expected)",
            ].join("\n")
        );
        expect(p.items).toEqual([
            "Final `sh scripts/final.sh` failed (exit 1):",
            "  ok 23 [chromium] › a.spec.ts:1:1 › shows the note (443ms)",
            "  x  55 [chromium] › b.spec.ts:278:1 › boxes glide (1.2s)",
            "  -  58 [chromium] › b.spec.ts:377:1 › skipped one",
            "    Error: expect(received).not.toEqual(expected)",
        ]);
    });

    it("drops the engine's cut tail, inline in plan review findings and as its own body line", () => {
        const p = one(
            "wake: plan review failed in round 1: [Full review] 1) First. 2) Second lists. … 1750 more characters: wsh jarvis dag planreview findings. Revise the plan and run `wsh jarvis dag submit` again."
        );
        expect(p.findings?.map((f) => f.text)).toEqual(["First.", "Second lists."]);

        const parts = wakeParts(
            [
                "wake: run finished. wsh jarvis dag status",
                "Unverified:",
                "t-1 Differs from plan: long",
                "… 1001 more characters: wsh jarvis dag report t-1 not-verified",
            ].join("\n")
        );
        expect(parts[1].items).toEqual(["t-1 Differs from plan: long"]);
    });
});

describe("failingLogLine", () => {
    it.each([
        "  x  55 [chromium] › b.spec.ts:278:1 › boxes glide (1.2s)",
        "  ✘  3 [chromium] › c.spec.ts:1:1 › fails",
        "  FAIL  boards-draw · step 4: the arrow stays",
        "FAILED tests/agent/test_clarify.py::TestRespond::test_x",
        "E       AssertionError: assert None == '2026'",
        "    Error: expect(received).not.toEqual(expected)",
        "TypeError: x is not a function",
        "  1 failed",
        "=========== 3 failed, 3956 passed, 10 skipped in 164.37s ============",
    ])("fails: %s", (line) => {
        expect(failingLogLine(line)).toBe(true);
    });

    it.each([
        "  ok 23 [chromium] › a.spec.ts:1:1 › a failed mark keeps the answer (223ms)",
        "  PASS  merged with a failed final check: the brainstorm stays",
        "  -  58 [chromium] › b.spec.ts:377:1 › skipped one",
        "[WebServer] answer for quiz 1 failed: Error: fake coach failure",
        "    Error Context: test-results/x/error-context.md",
        "Final `sh scripts/final.sh` failed (exit 1):",
        "196/197 steps passed",
    ])("passes: %s", (line) => {
        expect(failingLogLine(line)).toBe(false);
    });
});

describe("finalDefectCount", () => {
    const head = "wake: the final stage failed on the merged result in round 1 of 3. Write a fix plan:";

    it("counts the verifier's defects, one per line", () => {
        const p = one(`${head}
boards-draw · step 4: the arrow stays
boards-surface · step 2: text runs under`);
        expect(finalDefectCount(p)).toBe(2);
    });

    it.each([
        "Final `sh scripts/final.sh` failed (exit 1):",
        "Verify `go test ./...` failed on the merged result (exit 1):",
        "Check `go build ./...` failed (exit 2):",
    ])("names no count for a failed command's log: %s", (cmdHead) => {
        const p = one(`${head}
${cmdHead}
  ok 1 a
  x  2 b
    Error: boom
  1 failed`);
        expect(p.items).toHaveLength(5);
        expect(finalDefectCount(p)).toBeUndefined();
    });
});

const ev = (kind: string, ts: number, detail: object): RunEvent => ({
    id: `${kind}-${ts}`,
    runid: "r-1",
    channelid: "ch",
    ts,
    kind,
    detail: JSON.stringify(detail),
});
const LEAD: RunRole = { kind: "lead", runId: "r-1" };
const T = 1_000_000;

describe("wakeEvents", () => {
    it("a question wake names the asking task and its deadline from the child-ask event", () => {
        const part = one("wake: 1 question waiting. wsh jarvis dag asks");
        const got = wakeEvents(part, [ev("child-ask", T, { taskid: "t-4", question: "dots?" })], T + 6_000);
        expect(got.ask).toEqual({ taskId: "t-4", question: "dots?", deadlineMs: LEAD_ASK_DEADLINE_MS - 6_000 });
    });

    it("a run-finished wake carries a passed Final from its final-ended event, never a failed one", () => {
        const part = one("wake: run finished. wsh jarvis dag status");
        expect(wakeEvents(part, [ev("final-ended", T, { round: 1, outcome: "passed" })], T + 1).finalPassed).toEqual({
            round: 1,
        });
        expect(
            wakeEvents(part, [ev("final-ended", T, { round: 1, outcome: "failed" })], T + 1).finalPassed
        ).toBeUndefined();
        // an event after the wake is not what the wake was about
        expect(
            wakeEvents(part, [ev("final-ended", T + 5, { round: 1, outcome: "passed" })], T).finalPassed
        ).toBeUndefined();
    });
});

describe("waitedSummary", () => {
    const events = [
        ev("task-merged", T - 30 * 60_000, { taskid: "t-14" }),
        ev("task-merged", T - 20 * 60_000, { taskid: "t-15" }),
        ev("final-ended", T - 5 * 60_000, { round: 2, outcome: "failed" }),
        // before the gap
        ev("task-merged", T - 50 * 60_000, { taskid: "t-1" }),
    ];

    it("folds only at or above WAIT_FOLD_MIN_MS, in a lead's transcript", () => {
        expect(waitedSummary(LEAD, T, WAIT_FOLD_MIN_MS - 1, events)).toBeNull();
        expect(waitedSummary(LEAD, T, WAIT_FOLD_MIN_MS, events)).not.toBeNull();
        expect(waitedSummary({ kind: "worker", leadRunId: "r-1", taskId: "t-2" }, T, 38 * 60_000, events)).toBeNull();
        expect(waitedSummary(undefined, T, 38 * 60_000, events)).toBeNull();
    });

    it("summarises the run's events in the gap only", () => {
        const s = waitedSummary(LEAD, T, 38 * 60_000, events)!;
        expect(s).toMatchObject({ gapMs: 38 * 60_000, merged: 2, finalRuns: 1, failed: 0 });
        expect(s.events.map((e) => e.kind)).toEqual(["task-merged", "task-merged", "final-ended"]);
        expect(waitedSummary(LEAD, T, 2 * 60_000, events)!.events).toHaveLength(0);
    });

    it("a plan review that passed in the gap, with the tasks spawned after it", () => {
        const gap = [
            ev("plan-reviewed", T - 60_000, { state: "passed", round: 2 }),
            ev("task-spawned", T - 50_000, { taskid: "t-1" }),
            ev("task-spawned", T - 40_000, { taskid: "t-2" }),
        ];
        expect(planPassedInGap(LEAD, T, 120_000, gap)).toEqual({ round: 2, tasks: 2 });
        expect(
            planPassedInGap(LEAD, T, 120_000, [ev("plan-reviewed", T - 60_000, { state: "failed", round: 1 })])
        ).toBeNull();
    });
});

describe("settledTasks", () => {
    const tasks = (...merged: (boolean | undefined)[]) =>
        merged.map((m, i) => ({ id: `t-${i + 1}`, state: "done", merged: m }));

    it("counts merged tasks of a run that merges, with a skipped one settled", () => {
        const run = { mergerequired: true, tasks: [...tasks(true, false), { id: "t-3", state: "skipped" }] };
        expect(settledTasks(run)).toEqual({ settled: 2, total: 3, word: "merged" });
    });

    it("counts done tasks, and says done, where the record marks no merge", () => {
        expect(settledTasks({ tasks: tasks(undefined, undefined) })).toEqual({ settled: 2, total: 2, word: "done" });
    });

    it("says nothing of a run with no tasks, or none loaded", () => {
        expect(settledTasks({ tasks: [] })).toBeNull();
        expect(settledTasks(undefined)).toBeNull();
    });
});

describe("briefView by role", () => {
    const run = {
        goal: "Goal: add modules\nmore",
        planSkill: "arc:plan",
        autonomous: true,
        tasks: [{ id: "t-2", label: "subtract module" }],
    };

    it("a lead's brief: the run's goal line, plan skill and autonomy; its own first line until the run loads", () => {
        expect(briefView(LEAD, "Lead the run", run)).toEqual({
            role: "lead",
            goal: "Goal: add modules",
            planSkill: "arc:plan",
            autonomous: true,
        });
        expect(briefView(LEAD, "\nLead the run\nmore")).toMatchObject({ goal: "Lead the run", autonomous: false });
    });

    it("a worker's brief: its task and the task's label", () => {
        expect(briefView({ kind: "worker", leadRunId: "r-1", taskId: "t-2" }, "x", run)).toEqual({
            role: "worker",
            taskId: "t-2",
            label: "subtract module",
        });
        expect(briefView({ kind: "worker", leadRunId: "r-1", taskId: "t-9" }, "x", run)).toEqual({
            role: "worker",
            taskId: "t-9",
        });
    });

    it("a stage agent's brief: its stage", () => {
        expect(briefView({ kind: "stage", leadRunId: "r-1", stageRole: "plan-reviewer" }, "x")).toEqual({
            role: "stage",
            stageRole: "plan-reviewer",
        });
    });
});

const brainstormFile = (over: Partial<BrainstormFile> = {}): BrainstormFile => ({
    v: 1,
    title: "Memory",
    spec: "docs/spec.md",
    question: null,
    working: null,
    parts: [
        { id: "approach", title: "Approach", state: "guess", body: "x" },
        { id: "scope", title: "Scope", state: "guess", body: "y" },
    ],
    history: [],
    done: false,
    check: null,
    run: null,
    ...over,
});

const user = (text: string): AgentEntry => ({ kind: "user", text });

describe("brainstorm lines", () => {
    // every pane action's line as the pane builds it, and the kind it reads back as
    const actions: [BrainstormAction, PaneActionKind][] = [
        [{ kind: "guess" }, "guess"],
        [{ kind: "skip" }, "skip"],
        [{ kind: "confirm-all" }, "confirm-all"],
        [{ kind: "keep-all" }, "keep-all"],
        [{ kind: "edit", part: "scope", text: "drop the cap" }, "edit"],
        [{ kind: "check" }, "check"],
        [{ kind: "builder-answer", text: "yes, say so" }, "builder-answer"],
        [{ kind: "builder-decide" }, "builder-decide"],
        [{ kind: "approved" }, "approved"],
        [{ kind: "keep-talking" }, "keep-talking"],
        [{ kind: "run", runId: "d508bb65" }, "run"],
    ];

    it.each(actions)("%o classifies as a pane action", (action, kind) => {
        const line = brainstormLine(action)!;
        expect(arcMessageOf(user(line), false)?.kind).toBe("brainstorm");
        const view = brainstormLineView(line);
        expect(view.kind).toBe("pane");
        expect(view.kind === "pane" && view.actions.map((a) => a.kind)).toEqual([kind]);
    });

    it("an edit carries its part, a run its id", () => {
        const edit = brainstormLineView(brainstormLine({ kind: "edit", part: "scope", text: "drop the cap" })!);
        expect(edit.kind === "pane" && edit.actions[0]).toMatchObject({ part: "scope", text: "drop the cap" });
        const run = brainstormLineView(brainstormLine({ kind: "run", runId: "d508bb65" })!);
        expect(run.kind === "pane" && run.actions[0].text).toBe("d508bb65");
    });

    it("a typed answer is plain text, so it stays the human's bubble", () => {
        const line = brainstormLine({ kind: "answer", text: "One Final at a time" })!;
        expect(arcMessageOf(user(line), false)).toBeNull();
    });

    it("settle has no line of its own; the picks' settle line classifies with its count", () => {
        expect(brainstormLine({ kind: "settle" })).toBeNull();
        const line = settleLine(brainstormFile(), { approach: "confirm", scope: "confirm" })!;
        const view = brainstormLineView(line);
        expect(view.kind === "pane" && view.actions[0]).toMatchObject({ kind: "settle", count: 2 });
    });

    it("a line sent with picks waiting reads as both", () => {
        const line = `${settleLine(brainstormFile(), { approach: "confirm" })}; then: ${brainstormLine({ kind: "check" })}`;
        const view = brainstormLineView(line);
        expect(view.kind === "pane" && view.actions.map((a) => [a.kind, a.count])).toEqual([
            ["settle", 1],
            ["check", undefined],
        ]);
    });

    it("the judge's and the builder check's lines", () => {
        expect(brainstormLineView("brainstorm: judged C:/p/.superpowers/brainstorm/mem/judge.json")).toEqual({
            kind: "judged",
            path: "C:/p/.superpowers/brainstorm/mem/judge.json",
        });
        // a judged file names its question
        expect(brainstormLineView("brainstorm: judged C:\\p\\.superpowers\\brainstorm\\mem\\judge-q3.json")).toEqual({
            kind: "judged",
            path: "C:\\p\\.superpowers\\brainstorm\\mem\\judge-q3.json",
            n: 3,
        });
        expect(brainstormLineView("brainstorm: judge failed: the judge ended without its result.")).toEqual({
            kind: "judge-failed",
            reason: "the judge ended without its result.",
        });
        expect(brainstormLineView("brainstorm: builder questions C:/p/builder-check.md")).toEqual({
            kind: "builder",
            path: "C:/p/builder-check.md",
        });
        expect(brainstormLineView("brainstorm: something new").kind).toBe("unknown");
    });

    it("the judge's record: the pick, the kept options and the dropped ones with reasons", () => {
        const f = brainstormFile({
            question: {
                n: 3,
                text: "How?",
                part: "approach",
                options: [
                    { label: "One Final at a time", detail: "one queue", pick: true },
                    { label: "Memory gate", detail: "second" },
                ],
                judge: { kind: "weighed", added: [], dropped: [{ name: "Sonnet workers", reason: "quality" }] },
            },
        });
        expect(judgeResultOf(f)).toEqual({
            n: 3,
            pick: "One Final at a time",
            kept: [
                { name: "One Final at a time", detail: "one queue", pick: true },
                { name: "Memory gate", detail: "second", pick: false },
            ],
            dropped: [{ name: "Sonnet workers", reason: "quality" }],
        });
        // answered: the history entry keeps the record and the pick
        const answered = brainstormFile({
            history: [
                {
                    kind: "question",
                    n: 2,
                    q: "Which?",
                    a: "B",
                    into: [],
                    options: [
                        { label: "A", detail: "" },
                        { label: "B", detail: "" },
                    ],
                    picked: 1,
                    judge: { kind: "weighed", added: [], dropped: [] },
                },
            ],
        });
        expect(judgeResultOf(answered)).toMatchObject({ n: 2, pick: "B" });
        expect(judgeResultOf(brainstormFile())).toBeNull();
    });

    it("a judged line naming its question reads that question's record, not the latest", () => {
        const weighedEntry = (n: number, picked: number, dropped: string) => ({
            kind: "question" as const,
            n,
            q: `Q${n}?`,
            a: "x",
            into: [],
            options: [
                { label: `A${n}`, detail: "" },
                { label: `B${n}`, detail: "" },
            ],
            picked,
            judge: { kind: "weighed" as const, added: [], dropped: [{ name: dropped, reason: "r" }] },
        });
        const f = brainstormFile({
            history: [weighedEntry(1, 0, "D1"), weighedEntry(3, 1, "D3")],
            question: {
                n: 4,
                text: "Open?",
                part: "scope",
                options: [{ label: "C4", detail: "", pick: true }],
                judge: { kind: "weighed", added: [], dropped: [] },
            },
        });
        expect(judgeResultOf(f, 1)).toMatchObject({ n: 1, pick: "A1", dropped: [{ name: "D1", reason: "r" }] });
        expect(judgeResultOf(f, 3)).toMatchObject({ n: 3, pick: "B3" });
        expect(judgeResultOf(f, 4)).toMatchObject({ n: 4, pick: "C4" });
        expect(judgeResultOf(f, 2)).toBeNull();
        // an older line names no question: the latest result, as before
        expect(judgeResultOf(f)).toMatchObject({ n: 4 });
    });

    it("the builder check's counts", () => {
        const f = brainstormFile({
            check: { yours: [{ q: "banner?" }], calls: [{ text: "minor" }], answered: ["a", "b"] },
        });
        expect(builderCountsOf(f)).toEqual({ answered: 2, calls: 1, yours: 1, total: 4 });
        expect(builderCountsOf(brainstormFile())).toBeNull();
    });
});

describe("initiativeLines", () => {
    // the lines pkg/conductor and pkg/effortauto owe a conductor
    it.each([
        [
            'run fcca1408 landed (chunk "Keep-rule cost")',
            { headline: "Run fcca1408 landed", chunk: "Keep-rule cost", tone: "pass" },
        ],
        [
            'run 3a3a193b held: tests failed (2) (chunk "Range day")',
            { headline: "Run 3a3a193b held", meta: "tests failed (2)", chunk: "Range day", tone: "warn" },
        ],
        ["run 93b3b5f1 cancelled", { headline: "Run 93b3b5f1 cancelled", tone: "plain" }],
        ['run ab12cd34 done (chunk "Fix it")', { headline: "Run ab12cd34 done", chunk: "Fix it", tone: "pass" }],
        [
            'run ab12cd34 failed: worker exited 1 (chunk "Fix the parser")',
            { headline: "Run ab12cd34 failed", meta: "worker exited 1", chunk: "Fix the parser", tone: "warn" },
        ],
        ["chunk due: Warm-up gate", { headline: "Chunk due", chunk: "Warm-up gate", tone: "plain" }],
        ["chunk unblocked: Warm-up gate", { headline: "Chunk unblocked", chunk: "Warm-up gate", tone: "plain" }],
        [
            'chunk unblocked: Warm-up gate (the user answered: "drop it (for now)")',
            { headline: "Chunk unblocked", meta: "drop it (for now)", chunk: "Warm-up gate", tone: "plain" },
        ],
        [
            'chunk unblocked: Gate: the "warm-up" (part 2) (the user answered: "drop it")',
            { headline: "Chunk unblocked", meta: "drop it", chunk: 'Gate: the "warm-up" (part 2)', tone: "plain" },
        ],
        [
            'chunk unblocked: Say "sorry" (twice)',
            { headline: "Chunk unblocked", chunk: 'Say "sorry" (twice)', tone: "plain" },
        ],
        ["idle: nothing of yours is live", { headline: "Idle", meta: "nothing of yours is live", tone: "plain" }],
        ["usage limit reset", { headline: "Usage limit reset", tone: "plain" }],
    ])("initiative: %s", (body, view) => {
        expect(initiativeLines(`initiative: ${body}`)).toEqual([view]);
    });

    it("reads each of several joined lines", () => {
        expect(initiativeLines("initiative: restarted\ninitiative: resumed").map((l) => l.headline)).toEqual([
            "Restarted",
            "Resumed",
        ]);
    });
});
