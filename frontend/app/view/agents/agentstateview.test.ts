// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { agentStateView } from "./agentstateview";
import type { StoppedAgent } from "./runstopped";

const agent = { state: "idle" as const, kind: "agent" as const, agent: "claude", startError: undefined };
const base = {
    agent,
    ended: false,
    landed: false,
    runDone: false,
    standingBy: false,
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
    it("terminal has no state view", () => {
        expect(agentStateView({ ...base, agent: { ...agent, kind: "terminal" } })).toBeNull();
    });
    it("quiet wins over working", () => {
        const working = { ...agent, state: "working" as const };
        expect(agentStateView({ ...base, agent: working, silentMs: 4 * 60_000 + 5_000 })).toEqual({
            text: "quiet 4m",
            tone: "warning",
        });
    });
    it("failed to start wins over standing by", () => {
        const failed = { ...agent, startError: "refused" };
        expect(agentStateView({ ...base, agent: failed, standingBy: true })).toEqual({
            text: "failed to start",
            tone: "error",
        });
    });
    it("done and landed", () => {
        expect(agentStateView({ ...base, runDone: true })).toEqual({ text: "done", tone: "success" });
        expect(agentStateView({ ...base, ended: true })).toEqual({ text: "done", tone: "success" });
        expect(agentStateView({ ...base, ended: true, landed: true })).toEqual({ text: "landed", tone: "success" });
    });
    it("standing by is accent", () => {
        expect(agentStateView({ ...base, standingBy: true })).toEqual({ text: "standing by", tone: "accent" });
    });
    it("a stopped worker reads stopped in the muted tone, over standing by and quiet", () => {
        expect(
            agentStateView({ ...base, agent: { ...agent, stopped: true }, standingBy: true, silentMs: 5 * 60_000 })
        ).toEqual({ text: "stopped", tone: "idle" });
    });
    it("a run's stopped lead or worker says who stopped, in the warning tone", () => {
        expect(agentStateView({ ...base, runStopped: leadExited })).toEqual({ text: "lead exited", tone: "warning" });
    });
    it("says who stopped over what its last state left behind: working, quiet, standing by", () => {
        const working = { ...agent, state: "working" as const };
        const last = { agent: working, standingBy: true, silentMs: 5 * 60_000 };
        expect(agentStateView({ ...base, ...last, runStopped: leadExited })?.text).toBe("lead exited");
    });
    it("adds restarting, muted, while Arc brings the lead back", () => {
        expect(agentStateView({ ...base, runStopped: { ...leadExited, returning: true, wayBack: null } })).toEqual({
            text: "lead exited · restarting",
            tone: "idle",
        });
    });
    it("a question still open with you, and a refused start's own error, outrank who stopped", () => {
        const asking = { ...agent, state: "asking" as const };
        expect(agentStateView({ ...base, agent: asking, runStopped: leadExited })?.text).toBe("asking");
        const refused = { ...agent, startError: "refused" };
        expect(agentStateView({ ...base, agent: refused, runStopped: leadExited })?.text).toBe("failed to start");
    });
    it("plain idle and asking", () => {
        expect(agentStateView(base)).toEqual({ text: "idle", tone: "idle" });
        expect(agentStateView({ ...base, agent: { ...agent, state: "asking" } })).toEqual({
            text: "asking",
            tone: "asking",
        });
    });
});
