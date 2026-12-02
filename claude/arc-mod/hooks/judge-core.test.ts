import { describe, expect, it } from "vitest";
import { judgeArgs, judgeText } from "./judge-core";

describe("judgeArgs", () => {
    it.each([
        ["", ["judge", "--"]],
        ["   ", ["judge", "--"]],
        ["look at the bench", ["judge", "--", "look at the bench"]],
        ["again", ["judge", "--", "again"]],
        ["again it was 5 of 15", ["judge", "--", "again", "it was 5 of 15"]],
        ["  again   it was 5 of 15  ", ["judge", "--", "again", "it was 5 of 15"]],
        ["again\nit was 5 of 15", ["judge", "--", "again", "it was 5 of 15"]],
        ["againstthegrain", ["judge", "--", "againstthegrain"]],
        ["look again", ["judge", "--", "look again"]],
        ["-5 of 15 is not a flag", ["judge", "--", "-5 of 15 is not a flag"]],
    ])("maps %j to the wsh arguments", (line, args) => {
        expect(judgeArgs(line)).toEqual(args);
    });
});

describe("judgeText", () => {
    it("shows wsh's line when it started the judge", () => {
        expect(judgeText({ exitCode: 0, stdout: "judge started\n", stderr: "" })).toBe("judge started");
    });

    it("shows the server's refusal without cobra's prefix when wsh failed", () => {
        const stderr = "Error: a judge is still reading this session's proposal\n";
        expect(judgeText({ exitCode: 1, stdout: "", stderr })).toBe("a judge is still reading this session's proposal");
    });

    it("names the exit code when wsh failed with nothing to say", () => {
        expect(judgeText({ exitCode: 2, stdout: "", stderr: "  \n" })).toBe("wsh judge exited 2");
    });
});
