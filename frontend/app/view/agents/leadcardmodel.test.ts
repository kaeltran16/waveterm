// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import { leadMark, runAdjustable } from "./leadcardmodel";
import type { RunInfo } from "./runlineage";
import type { StoppedAgent } from "./runstopped";

function task(id: string, state: string, over: Partial<TaskNode> = {}): TaskNode {
    return { id, label: `Task ${id}`, state, ...over } as TaskNode;
}

function runInfo(tasks: TaskNode[], digest?: Partial<DagStatusDigest>): RunInfo {
    return {
        runId: "R",
        channelId: "C",
        title: "Session auth",
        project: "arc",
        dag: {
            oid: "D",
            runid: "R",
            parallelism: 3,
            status: "running",
            tasks,
            workerroute: { runtime: "claude", model: "claude-sonnet-4" },
        } as TaskGroup,
        digest: digest as DagStatusDigest | undefined,
    };
}

describe("leadMark", () => {
    const leadOf = (over: Partial<AgentVM> = {}) => ({ id: "l", name: "lead", state: "working", ...over }) as AgentVM;
    // runmodel.test.ts builds runComplete's cases the same way: run status + land + dag status
    const ended = (status: string, dagStatus: string, land?: RunLand): RunInfo => {
        const r = runInfo([task("t-1", "done")]);
        return { ...r, status, land, dag: { ...r.dag!, status: dagStatus } };
    };
    const MUTED = { tone: "muted", pulse: false };
    it("is green and still only when the run is complete", () => {
        expect(leadMark(ended("done", "done", { state: "landed" } as RunLand), leadOf({ state: "idle" }))).toEqual({
            tone: "success",
            pulse: false,
        });
        expect(leadMark(ended("done", "done"), leadOf({ state: "working" }))).toEqual({
            tone: "success",
            pulse: false,
        });
    });
    it("is green for a run its lead finished without a dag", () => {
        const dagless: RunInfo = { runId: "R", channelId: "C", title: "t", project: "arc", status: "done" };
        expect(leadMark({ ...dagless, land: { state: "landed" } as RunLand }, leadOf({ state: "idle" }))).toEqual({
            tone: "success",
            pulse: false,
        });
    });
    it("is not green for a cancelled run, a lead wrapping up, or a held land", () => {
        expect(leadMark(ended("cancelled", "cancelled"), leadOf({ state: "idle" }))).toEqual(MUTED);
        expect(leadMark(ended("finalizing", "done"), leadOf({ state: "working" }))).toEqual({
            tone: "accent",
            pulse: true,
        });
        expect(leadMark(ended("done", "done", { state: "held" } as RunLand), leadOf({ state: "idle" }))).toEqual(MUTED);
    });
    it("is accent and still while the engine works without its lead", () => {
        const STILL_ACCENT = { tone: "accent", pulse: false };
        expect(leadMark(runInfo([task("t-1", "running")]), undefined)).toEqual(STILL_ACCENT);
        expect(leadMark(runInfo([task("t-1", "reviewing")]), leadOf({ atPrompt: true }))).toEqual(STILL_ACCENT);
    });
    it("is muted when neither the lead nor the engine works", () => {
        expect(leadMark(runInfo([task("t-1", "pending")]), undefined)).toEqual(MUTED);
        expect(leadMark(runInfo([task("t-1", "failed")]), leadOf({ atPrompt: true }))).toEqual(MUTED);
    });
    it("pulses accent while working and warning while asking", () => {
        const run = runInfo([task("t-1", "running")]);
        expect(leadMark(run, leadOf({ state: "working" }))).toEqual({ tone: "accent", pulse: true });
        expect(leadMark(run, leadOf({ state: "asking" }))).toEqual({ tone: "warning", pulse: true });
        expect(leadMark(run, leadOf({ state: "idle" }))).toEqual(MUTED);
    });
    it("is error and still for a lead that failed to start, unless the run is complete", () => {
        const failed = leadOf({ state: "working", startError: "error getting block: not found" });
        expect(leadMark(runInfo([task("t-1", "running")]), failed)).toEqual({ tone: "error", pulse: false });
        expect(leadMark(ended("done", "done", { state: "landed" } as RunLand), failed)).toEqual({
            tone: "success",
            pulse: false,
        });
        expect(leadMark(runInfo([task("t-1", "running")]), leadOf({ state: "working" }))).toEqual({
            tone: "accent",
            pulse: true,
        });
    });
    const down = (returning: boolean, tasks: TaskNode[]): RunInfo => ({
        ...runInfo(tasks),
        stopped: { who: "lead", word: "lead exited", returning, since: 1, wayBack: null, phaseIdx: 0 } as StoppedAgent,
    });
    // the roster can still hold a dead lead's last state
    it.each(["working", "asking", "idle"] as const)("is error and still for a lead down while %s", (state) => {
        expect(leadMark(down(false, [task("t-1", "running")]), leadOf({ state }))).toEqual({
            tone: "error",
            pulse: false,
        });
    });
    it("is error for a down lead whose tab is closed", () => {
        expect(leadMark(down(false, [task("t-1", "running")]), undefined)).toEqual({ tone: "error", pulse: false });
    });
    it("is still and follows the engine while Arc restarts the lead", () => {
        const lead = leadOf({ state: "working" });
        expect(leadMark(down(true, [task("t-1", "running")]), lead)).toEqual({ tone: "accent", pulse: false });
        expect(leadMark(down(true, [task("t-1", "failed")]), lead)).toEqual(MUTED);
    });
});

describe("runAdjustable", () => {
    it("adjusts an engine run until it finishes", () => {
        expect(runAdjustable(runInfo([]))).toBe(true);
        expect(runAdjustable({ ...runInfo([]), dag: { ...runInfo([]).dag, status: "done" } })).toBe(false);
        expect(runAdjustable({ ...runInfo([]), dag: undefined })).toBe(false);
    });
});
