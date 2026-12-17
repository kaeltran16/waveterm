import { describe, expect, it } from "vitest";
import {
    captureTailArgs,
    dagRulesArgs,
    notifyArgs,
    openFileArgs,
    querySessionsArgs,
    runCommandArgs,
    shouldAutoCompact,
    withJobForm,
    withOrchestrationRules,
} from "./waveterm-tools-core";

const jobSession = { WAVETERM_BLOCKID: "b1", WAVETERM_JWT: "jwt", CLAUDE_CODE_PROMPT_CACHE_TTL: "5m" };

describe("waveterm-tools-core", () => {
    it.each([
        ["a 1M window at 20%", { contextWindow: 1_000_000, percent: 20 }, true],
        ["a 1M window below 20%", { contextWindow: 1_000_000, percent: 19.9 }, false],
        ["a smaller window past 20%", { contextWindow: 400_000, percent: 80 }, false],
        ["unknown usage after a compaction", { contextWindow: 1_000_000, percent: null }, false],
        ["no model", undefined, false],
    ])("auto-compacts %s: %s", (_name, usage, want) => {
        expect(shouldAutoCompact(usage)).toBe(want);
    });

    it("builds the dag rules argv", () => {
        expect(dagRulesArgs()).toEqual(["jarvis", "dag", "rules"]);
    });

    it("appends a lead's rules as the last user message", () => {
        const messages = [{ role: "user", content: "hi", timestamp: 1 }];
        expect(withOrchestrationRules(messages, "  You are the lead for run r-1.\n", 5)).toEqual([
            ...messages,
            { role: "user", content: "You are the lead for run r-1.", timestamp: 5 },
        ]);
    });

    it("leaves a request alone when there are no rules", () => {
        expect(withOrchestrationRules([{ role: "user", content: "hi", timestamp: 1 }], " \n", 5)).toBeUndefined();
    });

    it("appends the job form to the system prompt of a 5-minute-cache Arc session", () => {
        const first = withJobForm("base prompt", jobSession);
        expect(first?.startsWith("base prompt\n\n")).toBe(true);
        expect(withJobForm("base prompt", jobSession)).toBe(first);
        // the command lines a bash shell has to accept, each on a line of its own
        const lines = first!.split("\n");
        expect(lines).toContain("wsh job run --timeout <duration> <<'ARC_JOB_EOF'");
        expect(lines).toContain("ARC_JOB_EOF");
        expect(first).toContain("wsh job wait <id>");
    });

    it.each([
        ["outside an Arc block", { WAVETERM_BLOCKID: undefined }],
        ["without a token", { WAVETERM_JWT: undefined }],
        ["with no cache TTL", { CLAUDE_CODE_PROMPT_CACHE_TTL: undefined }],
        ["on the 1h cache", { CLAUDE_CODE_PROMPT_CACHE_TTL: "1h" }],
    ])("leaves the system prompt alone %s", (_name, env) => {
        expect(withJobForm("base prompt", { ...jobSession, ...env })).toBeUndefined();
    });

    it("builds wsh run argv with an optional cwd", () => {
        expect(runCommandArgs("echo hi", "C:\\proj")).toEqual(["run", "--cwd", "C:\\proj", "-c", "echo hi"]);
        expect(runCommandArgs("echo hi")).toEqual(["run", "-c", "echo hi"]);
    });

    it("builds the capture-tail argv", () => {
        expect(captureTailArgs("b1")).toEqual(["termscrollback", "-b", "b1", "--lastcommand"]);
    });

    it("builds open-file and query-sessions argv", () => {
        expect(openFileArgs("C:\\a.txt")).toEqual(["view", "C:\\a.txt"]);
        expect(querySessionsArgs()).toEqual(["blocks", "list", "--json"]);
    });

    it("builds notify argv with optional message and level", () => {
        expect(notifyArgs("t")).toEqual(["notify", "t"]);
        expect(notifyArgs("t", { message: "m", level: "error" })).toEqual([
            "notify",
            "t",
            "--message",
            "m",
            "--level",
            "error",
        ]);
        expect(notifyArgs("t", { level: "info" })).toEqual(["notify", "t"]);
    });
});
