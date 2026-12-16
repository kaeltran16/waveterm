// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { RunInfo } from "./runlineage";
import {
    chunkCount,
    chunkWord,
    ownedWord,
    runFacts,
    runInfoFacts,
    runLive,
    runUnfinished,
    runWord,
    sentence,
    STANDING_WORDS,
    taskEndWord,
    type RunFacts,
} from "./statuswords";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;

const dag = (status: string, over: Partial<TaskGroup> = {}) => ({ status, tasks: [], ...over }) as TaskGroup;
const final = (state: string, over: Partial<FinalStage> = {}): FinalStage => ({ state, round: 1, ...over });
const review = (state: string): PlanReviewStage => ({ state, round: 1 });
const lead = (over: Partial<RunFacts> = {}): RunFacts => ({ mode: "orchestrator", status: "executing", ...over });
const run = (over: Partial<Run> = {}) =>
    ({ otype: "run", oid: "r1", id: "r1", goal: "g", status: "executing", phases: [], createdts: NOW, ...over }) as Run;
const stopped = (word: string, returning = false): RunFacts["stopped"] => ({
    who: "lead",
    word,
    returning,
    since: 1,
    wayBack: null,
    phaseIdx: 0,
});

describe("runWord", () => {
    it.each<[string, RunFacts, string, string, string]>([
        ["a lead with no plan in", lead(), "planning", "planning", "working"],
        ["a planning run", { mode: "quick", status: "planning" }, "planning", "planning", "working"],
        [
            "a plan under review",
            lead({ dag: dag("plan-review", { planreview: review("reviewing") }) }),
            "reviewing-plan",
            "reviewing plan",
            "working",
        ],
        [
            "a plan whose last review round failed",
            lead({ dag: dag("plan-review", { planreview: review("failed") }) }),
            "plan-review-failed",
            "plan review failed",
            "error",
        ],
        [
            "a plan that waits for approval",
            lead({ status: "awaiting-review" }),
            "plan-to-approve",
            "plan to approve",
            "warning",
        ],
        ["a quick run at work", { mode: "quick", status: "executing" }, "running", "running", "working"],
        [
            "a plan at work past its review",
            lead({ dag: dag("running", { planreview: review("passed") }) }),
            "running",
            "running",
            "working",
        ],
        [
            "a plan at work past a failed review its lead accepted",
            lead({ dag: dag("running", { planreview: review("accepted") }) }),
            "running",
            "running",
            "working",
        ],
        ["a dag a task holds", lead({ dag: dag("blocked") }), "blocked", "blocked", "warning"],
        ["a blocked run with no plan in", lead({ status: "blocked" }), "blocked", "blocked", "warning"],
        [
            "a stopped lead, over what its dag does",
            lead({ dag: dag("blocked"), stopped: stopped("lead not responding") }),
            "stopped",
            "lead not responding",
            "warning",
        ],
        [
            "a stopped lead Arc is bringing back",
            lead({ stopped: stopped("lead exited", true) }),
            "stopped",
            "lead exited",
            "muted",
        ],
        ["a final stage about to start", lead({ dag: dag("finalizing") }), "verifying", "verifying", "working"],
        [
            "a final stage at work",
            lead({ dag: dag("finalizing", { final: final("checking") }) }),
            "verifying",
            "verifying",
            "working",
        ],
        [
            "a final stage the gate holds",
            lead({ dag: dag("finalizing", { final: final("verifying", { held: "cpu" }) }) }),
            "verifying",
            "waiting for CPU",
            "working",
        ],
        [
            "a failed final stage, over the block it causes",
            lead({ dag: dag("blocked", { final: final("failed") }) }),
            "final-failed",
            "final failed",
            "error",
        ],
        [
            "a fix round at work after a failed final stage",
            lead({ dag: dag("running", { final: final("", { round: 2 }) }) }),
            "running",
            "running",
            "working",
        ],
        [
            "a passed final stage whose lead has not completed",
            lead({ dag: dag("done", { final: final("passed") }) }),
            "wrapping-up",
            "lead wrapping up",
            "working",
        ],
        [
            "an unverified final stage whose lead has not completed",
            lead({ dag: dag("done", { final: final("unverified") }) }),
            "wrapping-up",
            "lead wrapping up",
            "working",
        ],
        [
            "a dag done before final stages existed",
            lead({ dag: dag("done") }),
            "wrapping-up",
            "lead wrapping up",
            "working",
        ],
        [
            "a done run merging back",
            lead({ status: "done", dag: dag("done"), land: { state: "pending" } }),
            "landing",
            "landing",
            "working",
        ],
        [
            "a done run whose land is held, over the dag its failed final cancelled",
            lead({ status: "done", dag: dag("cancelled", { final: final("failed") }), land: { state: "held" } }),
            "land-held",
            "land held",
            "warning",
        ],
        [
            "a done run whose held land you dismissed",
            lead({ status: "done", land: { state: "held", dismissed: true } }),
            "done",
            "done",
            "success",
        ],
        ["a done run merged back", lead({ status: "done", land: { state: "landed" } }), "landed", "landed", "success"],
        ["a done run with nothing to merge", lead({ status: "done" }), "done", "done", "success"],
        [
            "a run completed past a failed final, which cancels only its dag",
            lead({ status: "done", dag: dag("cancelled", { final: final("failed") }) }),
            "done",
            "done",
            "success",
        ],
        ["a failed run", lead({ status: "failed" }), "failed", "failed", "error"],
        ["a cancelled run", lead({ status: "cancelled" }), "cancelled", "cancelled", "muted"],
        [
            "a run whose dag was cancelled before it ended",
            lead({ dag: dag("cancelled"), stopped: stopped("lead exited") }),
            "cancelled",
            "cancelled",
            "muted",
        ],
        ["an old record with no mode, plan or land", { status: "executing" }, "running", "running", "working"],
        ["a run not loaded yet", {}, "running", "running", "working"],
    ])("%s", (_, facts, key, text, tone) => {
        expect(runWord(facts)).toEqual({ key, text, tone });
    });
});

describe("runFacts", () => {
    it.each<[string, Run, TaskGroup | undefined, DagStatusDigest | undefined, string]>([
        ["a lead that submitted no plan is planning", run({ mode: "orchestrator" }), undefined, undefined, "planning"],
        [
            "a plan in whose dag has not loaded is not planning",
            run({ mode: "orchestrator", dagoref: "d1" }),
            undefined,
            undefined,
            "running",
        ],
        [
            "the digest's final stage stands in for a dag not loaded",
            run({ mode: "orchestrator", dagoref: "d1" }),
            undefined,
            { final: final("failed") } as DagStatusDigest,
            "final failed",
        ],
        [
            "a settled final stage in the digest alone is the lead's wrap-up",
            run({ mode: "orchestrator", dagoref: "d1" }),
            undefined,
            { final: final("passed") } as DagStatusDigest,
            "lead wrapping up",
        ],
        [
            "the dag's own final stage beats an older digest's",
            run({ mode: "orchestrator", dagoref: "d1" }),
            dag("finalizing", { final: final("checking", { round: 2 }) }),
            { final: final("failed") } as DagStatusDigest,
            "verifying",
        ],
        [
            "a lead on record as down is stopped",
            run({ mode: "orchestrator", dagoref: "d1", leaddown: { state: "exited", ts: 5 } as RunLeadDown }),
            dag("running"),
            undefined,
            "lead exited",
        ],
        [
            "a quick run's worker that exited is stopped",
            run({ mode: "quick", status: "blocked", phases: [{ kind: "execute", state: "failed" }] }),
            undefined,
            undefined,
            "worker exited",
        ],
        ["its land is the run's", run({ status: "done", land: { state: "held" } }), undefined, undefined, "land held"],
        ["an old record reads by its status alone", run(), undefined, undefined, "running"],
    ])("%s", (_, r, group, digest, text) => {
        expect(runWord(runFacts(r, group, digest)).text).toBe(text);
    });
});

describe("runInfoFacts", () => {
    const info = (over: Partial<RunInfo> = {}): RunInfo => ({
        runId: "r1",
        channelId: "c",
        title: "t",
        project: "p",
        status: "executing",
        ...over,
    });
    it.each<[string, RunInfo, string]>([
        ["a lead that submitted no plan is planning", info({ mode: "orchestrator" }), "planning"],
        ["a plan in whose dag has not loaded is not planning", info({ mode: "orchestrator", planIn: true }), "running"],
        ["its dag", info({ mode: "orchestrator", dag: dag("blocked") }), "blocked"],
        [
            "the digest's final stage when the dag carries none",
            info({ dag: dag("blocked"), digest: { final: final("failed") } as DagStatusDigest }),
            "final failed",
        ],
        ["its stopped lead", info({ dag: dag("running"), stopped: stopped("lead exited") }), "lead exited"],
        ["its land", info({ status: "done", land: { state: "pending" } }), "landing"],
        ["an old record reads by its status alone", info(), "running"],
    ])("%s", (_, r, text) => {
        expect(runWord(runInfoFacts(r)).text).toBe(text);
    });
});

describe("ownedWord", () => {
    it.each([
        ["final failed", "you", "final failed · waits on you"],
        ["blocked", "lead", "blocked · lead has it"],
        ["land held", "conductor", "land held · conductor has it"],
        ["running", null, "running"],
    ] as const)("%s, %s", (text, owner, want) => {
        expect(ownedWord(text, owner)).toBe(want);
    });
});

describe("runUnfinished and runLive", () => {
    // runLive's two columns: a run eight days old that needs nothing, and the same one when it needs you
    it.each<[string, Partial<Run>, boolean]>([
        ["at work", { status: "executing" }, true],
        ["blocked", { status: "blocked" }, true],
        ["done, merging back", { status: "done", land: { state: "pending" } }, true],
        ["done, land held", { status: "done", land: { state: "held" } }, true],
        ["done, held land dismissed", { status: "done", land: { state: "held", dismissed: true } }, false],
        ["done, landed", { status: "done", land: { state: "landed" } }, false],
        ["done, nothing to merge", { status: "done" }, false],
        ["failed", { status: "failed" }, false],
        ["cancelled", { status: "cancelled" }, false],
        ["no status loaded", { status: undefined }, true],
    ])("%s", (_, over, unfinished) => {
        const old = run({ ...over, createdts: NOW - 8 * DAY });
        expect(runUnfinished(old)).toBe(unfinished);
        expect(runLive(run(over), NOW, false)).toBe(unfinished);
        expect(runLive(old, NOW, false)).toBe(false);
        expect(runLive(old, NOW, true)).toBe(unfinished);
    });

    it("is live through its seventh day", () => {
        expect(runLive(run({ createdts: NOW - 7 * DAY }), NOW, false)).toBe(true);
        expect(runLive(run({ createdts: NOW - 7 * DAY - 1 }), NOW, false)).toBe(false);
    });
});

it("words each standing of an agent", () => {
    expect(STANDING_WORDS).toEqual({
        asking: { text: "asking", tone: "warning" },
        "your-turn": { text: "your turn", tone: "warning" },
        watching: { text: "watching", tone: "muted" },
        working: { text: "working", tone: "working" },
        idle: { text: "idle", tone: "muted" },
    });
});

describe("taskEndWord", () => {
    it.each<[string, Partial<TaskNode>, string, string]>([
        ["merged", { state: "done", merged: true }, "merged", "success"],
        ["merged, its Verify still running", { state: "verifying", merged: true }, "merged", "success"],
        ["done with no merge on record", { state: "done" }, "done", "success"],
        ["failed", { state: "failed" }, "failed", "error"],
        ["review failed", { state: "review-failed" }, "failed", "error"],
        ["a merge conflict", { state: "blocked-merge" }, "failed", "error"],
        ["merged, then Verify failed", { state: "verify-failed", merged: true }, "failed", "error"],
        ["skipped", { state: "skipped" }, "skipped", "muted"],
    ])("%s", (_, task, text, tone) => {
        expect(taskEndWord({ id: "t-1", ...task } as TaskNode)).toEqual({ text, tone });
    });
});

describe("chunkWord", () => {
    it.each([
        ["pending", "muted"],
        ["active", "working"],
        ["blocked", "warning"],
        ["deferred", "muted"],
        ["done", "success"],
        ["skipped", "muted"],
    ])("%s", (status, tone) => {
        expect(chunkWord(status)).toEqual({ text: status, tone });
    });
});

describe("chunkCount", () => {
    const chunks = (...statuses: string[]) => statuses.map((status) => ({ status }));
    it.each([
        [
            "leaves skipped chunks out of the total",
            { done: 2, total: 4, chunks: chunks("done", "done", "skipped", "pending") },
            { done: 2, total: 3 },
        ],
        [
            "reads a finished plan whole",
            { done: 1, total: 2, chunks: chunks("done", "skipped") },
            { done: 1, total: 1 },
        ],
        ["takes the totals of a summary with no chunks", { done: 3, total: 7 }, { done: 3, total: 7 }],
    ])("%s", (_, e, want) => {
        expect(chunkCount(e)).toEqual(want);
    });
});

it("capitalizes a word that starts a line", () => {
    expect(sentence("lead wrapping up")).toBe("Lead wrapping up");
    expect(sentence("")).toBe("");
});
