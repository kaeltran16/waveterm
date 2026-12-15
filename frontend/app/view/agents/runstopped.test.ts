// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { runStopped } from "./runstopped";

// an orchestrator run with a dag whose lead is down
const leadDown = (down: Partial<RunLeadDown> = {}, over: Partial<Run> = {}) =>
    ({
        id: "r",
        mode: "orchestrator",
        status: "executing",
        dagoref: "d-1",
        sessionid: "s-1",
        phases: [{ kind: "orchestrate", state: "running" }],
        leaddown: { ts: 500, state: "exited", ...down },
        ...over,
    }) as Run;

// a quick run whose worker exited and failed its phase
const workerGone = (over: Partial<Run> = {}) =>
    ({
        id: "r",
        mode: "quick",
        status: "blocked",
        runtime: "claude",
        sessionid: "s-1",
        phases: [{ kind: "execute", state: "failed", donets: 700 }],
        ...over,
    }) as Run;

describe("runStopped", () => {
    it.each<[string, Run | undefined]>([
        ["a run not loaded", undefined],
        ["a live run", leadDown({}, { leaddown: undefined })],
        ["a done run", leadDown({}, { status: "done" })],
        ["a cancelled run", leadDown({}, { status: "cancelled" })],
        ["a cancelled quick run", workerGone({ status: "cancelled" })],
        ["a task's child run", leadDown({}, { taskid: "t-1" })],
        ["a task's failed child run", workerGone({ taskid: "t-1" })],
        ["a stage session's run", workerGone({ stagerole: "verifier" })],
        ["a blocked run whose dag the lead is up for", leadDown({}, { leaddown: undefined, status: "blocked" })],
        ["a blocked run with no failed phase", workerGone({ phases: [{ kind: "execute", state: "blocked" }] })],
        ["a failed phase the run has moved on from", workerGone({ status: "executing" })],
    ])("is null for %s", (_, run) => {
        expect(runStopped(run)).toBeNull();
    });

    it.each([
        ["exited", "lead exited"],
        ["silent", "lead not responding"],
        ["notstarted", "lead failed to start"],
    ])("says a lead down as %s in words, with Relaunch as the way back", (state, word) => {
        expect(runStopped(leadDown({ state }))).toEqual({
            who: "lead",
            word,
            returning: false,
            since: 500,
            wayBack: "relaunch-lead",
            phaseIdx: 0,
        });
    });

    it("offers no way back while Arc is bringing the lead back", () => {
        expect(runStopped(leadDown({ returning: true }))).toMatchObject({ returning: true, wayBack: null });
    });

    it("reads a blocked run with a failed phase and no dag as its agent exiting", () => {
        expect(runStopped(workerGone())).toEqual({
            who: "worker",
            word: "worker exited",
            returning: false,
            since: 700,
            wayBack: "resume",
            phaseIdx: 0,
        });
        expect(runStopped(workerGone({ mode: "orchestrator" }))).toMatchObject({ who: "lead", word: "lead exited" });
    });

    it("addresses the phase that failed", () => {
        const phases = [
            { kind: "plan", state: "done" },
            { kind: "execute", state: "failed" },
        ];
        expect(runStopped(workerGone({ phases }))).toMatchObject({ phaseIdx: 1, wayBack: "resume" });
    });

    it("has no way back where a resume would be refused", () => {
        expect(runStopped(workerGone({ sessionid: "" }))?.wayBack).toBeNull();
        expect(runStopped(workerGone({ runtime: "codex" }))?.wayBack).toBeNull();
    });

    // relaunch-lead is refused for a run with no dag
    it("resumes a lead that is down before its run has a dag", () => {
        const failed = [{ kind: "orchestrate", state: "failed" }];
        expect(runStopped(leadDown({}, { dagoref: "", phases: failed }))?.wayBack).toBe("resume");
        expect(runStopped(leadDown({}, { dagoref: "" }))?.wayBack).toBeNull();
    });
});
