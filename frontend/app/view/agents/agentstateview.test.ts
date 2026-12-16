// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { agentEndWord, agentStateView, standingLabel, type StateViewInput } from "./agentstateview";
import type { Lineage, RunRole } from "./runlineage";
import type { StoppedAgent } from "./runstopped";
import type { AgentStanding } from "./statuswords";

const agent = { kind: "agent" as const, startError: undefined as string | undefined, stopped: false };
const base: StateViewInput = {
    agent,
    standing: "idle",
    end: null,
    runDone: false,
    silentMs: null,
    runStopped: null,
};
const leadExited: StoppedAgent = {
    who: "lead",
    word: "lead exited",
    returning: false,
    since: 1,
    wayBack: "relaunch-lead",
    phaseIdx: 0,
};

describe("agentStateView", () => {
    it.each<[AgentStanding, string, string]>([
        ["asking", "asking", "warning"],
        ["your-turn", "your turn", "warning"],
        ["watching", "watching", "muted"],
        ["working", "working", "working"],
        ["idle", "idle", "muted"],
    ])("a standing of %s reads %s, %s", (standing, text, tone) => {
        expect(agentStateView({ ...base, standing })).toEqual({ text, tone });
    });

    // what its last state left behind never shows over what became of the session
    it.each<[string, Partial<StateViewInput>, { text: string; tone: string } | null]>([
        ["a terminal has no state", { agent: { ...agent, kind: "terminal" } }, null],
        ["quiet wins over working", { standing: "working", silentMs: 245_000 }, { text: "quiet 4m", tone: "warning" }],
        [
            "failed to start wins over its standing and who stopped",
            { agent: { ...agent, startError: "refused" }, standing: "watching", runStopped: leadExited },
            { text: "failed to start", tone: "error" },
        ],
        [
            "a finished quick run reads done over your turn",
            { runDone: true, standing: "your-turn" },
            { text: "done", tone: "success" },
        ],
        [
            "an ended session reads what it came to",
            { end: { text: "failed", tone: "error" }, runDone: true },
            { text: "failed", tone: "error" },
        ],
        [
            "a stopped worker reads stopped over watching and quiet",
            { agent: { ...agent, stopped: true }, standing: "watching", silentMs: 300_000 },
            { text: "stopped", tone: "muted" },
        ],
        [
            "a run's stopped lead says who stopped over working and quiet",
            { standing: "working", silentMs: 300_000, runStopped: leadExited },
            { text: "lead exited", tone: "warning" },
        ],
        [
            "a lead Arc brings back says so, muted",
            { runStopped: { ...leadExited, returning: true, wayBack: null } },
            { text: "lead exited · restarting", tone: "muted" },
        ],
        [
            "an open question outranks who stopped",
            { standing: "asking", runStopped: leadExited },
            { text: "asking", tone: "warning" },
        ],
    ])("%s", (_name, over, want) => {
        expect(agentStateView({ ...base, ...over })).toEqual(want);
    });
});

describe("agentEndWord", () => {
    const task = (over: Partial<TaskNode>) => ({ id: "t-1", state: "done", ...over }) as TaskNode;
    const worker: RunRole = { kind: "worker", leadRunId: "r", taskId: "t-1" };
    const reviewer: RunRole = { kind: "stage", leadRunId: "r", stageRole: "plan-reviewer" };
    const verifier: RunRole = { kind: "stage", leadRunId: "r", stageRole: "verifier" };
    const review = (state: string) =>
        ({ round: 1, state: "reviewing", reviewers: [{ lens: "full", state, runid: "s" }] }) as PlanReviewStage;
    const final = (state: string) => ({ round: 1, state, verifierrunid: "s" }) as FinalStage;
    const lineageOf = (role: RunRole | undefined, dag: Partial<TaskGroup>): Lineage => ({
        roles: role ? { "ended:r:x": role } : {},
        runs: { r: { runId: "r", channelId: "", title: "", project: "", dag: dag as TaskGroup } },
    });
    it.each<[string, string, RunRole | undefined, Partial<TaskGroup>, { text: string; tone: string } | null]>([
        ["a live worker has none", "w1", worker, { tasks: [task({})] }, null],
        [
            "a merged task's",
            "ended:r:x",
            worker,
            { tasks: [task({ merged: true })] },
            { text: "merged", tone: "success" },
        ],
        ["a task done with no merge", "ended:r:x", worker, { tasks: [task({})] }, { text: "done", tone: "success" }],
        [
            "a failed task's",
            "ended:r:x",
            worker,
            { tasks: [task({ state: "failed" })] },
            { text: "failed", tone: "error" },
        ],
        ["a stage session the lineage does not place", "ended:r:x", undefined, {}, { text: "done", tone: "success" }],
        [
            "a plan reviewer that failed",
            "ended:r:x",
            reviewer,
            { planreview: review("failed") },
            { text: "failed", tone: "error" },
        ],
        [
            "a plan reviewer that passed",
            "ended:r:x",
            reviewer,
            { planreview: review("passed") },
            { text: "done", tone: "success" },
        ],
        [
            "a final verifier that failed",
            "ended:r:x",
            verifier,
            { final: final("failed") },
            { text: "failed", tone: "error" },
        ],
        [
            "a final verifier that passed",
            "ended:r:x",
            verifier,
            { final: final("passed") },
            { text: "done", tone: "success" },
        ],
        ["a reviewer an old dag keeps no verdict for", "ended:r:x", reviewer, {}, { text: "done", tone: "success" }],
    ])("%s", (_name, id, role, dag, want) => {
        expect(agentEndWord({ id, runId: "s" }, lineageOf(role, dag))).toEqual(want);
    });
});

describe("standingLabel", () => {
    it.each<[string, boolean, AgentStanding, string]>([
        ["a finished quick run", true, "idle", "done"],
        ["a session on your turn", false, "your-turn", "your turn"],
        ["a watching session whose quick run is done", true, "watching", "watching"],
    ])("%s", (_name, runDone, standing, want) => {
        expect(standingLabel({ state: "idle", runDone }, standing)).toBe(want);
    });
});
