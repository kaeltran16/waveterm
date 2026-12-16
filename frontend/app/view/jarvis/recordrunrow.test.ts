// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { reportHeadline, runRow } from "./recordrunrow";

const NOW = 1_700_000_000_000;
const HOUR = 3_600_000;

const run = (over: Partial<Run>): Run =>
    ({
        id: "a7c7c6cd-1111-2222-3333-444444444444",
        goal: "the goal",
        status: "done",
        createdts: NOW - 2 * HOUR,
        ...over,
    }) as unknown as Run;

const harnesses: HarnessInfo[] = [
    { runtime: "claude", label: "Claude Code", installed: true, consultcapable: true, runworkercapable: true },
    { runtime: "pi", label: "Pi", installed: true, consultcapable: true, runworkercapable: true },
];

const evidence = (over: Partial<RunEvidence>): RunEvidence =>
    ({
        summary: "",
        files: [],
        addtotal: 0,
        deltotal: 0,
        durationms: 0,
        capturedts: NOW,
        hash: "",
        ...over,
    }) as unknown as RunEvidence;

describe("reportHeadline", () => {
    // a worker's report opens with a heading and code ticks; this is its first line of prose, plain
    it("is the first prose line, markdown stripped, and null with none", () => {
        expect(reportHeadline("# SIEM-1739 run F…\n\n## Done\nCommit `cf6e2462dc` landed the fix.")).toBe(
            "Commit cf6e2462dc landed the fix."
        );
        expect(reportHeadline("# Report\n\n## Done\n```\nnpm test\n```\n")).toBeNull();
    });

    it("strips list, quote and emphasis markers and bounds the line to its first sentence", () => {
        expect(reportHeadline("- **Moved** the _scope_ into an atom. Then more.")).toBe(
            "Moved the scope into an atom."
        );
        expect(reportHeadline("> Quoted line")).toBe("Quoted line");
        expect(reportHeadline("1. Numbered item")).toBe("Numbered item");
        expect(reportHeadline("kept snake_case_name")).toBe("kept snake_case_name");
    });
});

describe("runRow", () => {
    it("shortens the id to eight characters", () => {
        expect(runRow(run({}), NOW, harnesses).shortId).toBe("a7c7c6cd");
    });

    it("reports age, duration and the change stat for a sealed run", () => {
        const r = run({
            evidence: evidence({
                summary: "s",
                durationms: 252_000,
                addtotal: 212,
                deltotal: 48,
                files: [{ path: "a", stat: "M", add: 1, del: 1 }] as unknown as RunEvidence["files"],
            }),
        });
        expect(runRow(r, NOW, harnesses).meta).toEqual([
            "Claude · legacy",
            "2h ago",
            "4m 12s",
            "+212/−48 across 1 file",
        ]);
    });

    it("pluralizes the file count", () => {
        const r = run({
            evidence: evidence({
                summary: "s",
                addtotal: 1,
                deltotal: 0,
                files: [{ path: "a" }, { path: "b" }] as unknown as RunEvidence["files"],
            }),
        });
        expect(runRow(r, NOW, harnesses).meta).toContain("+1/−0 across 2 files");
    });

    it("omits every part it has no source for rather than defaulting it", () => {
        expect(runRow(run({ status: "running", evidence: undefined }), NOW, harnesses).meta).toEqual([
            "Claude · legacy",
            "2h ago",
        ]);
    });

    it("omits the change stat when a sealed run touched no files", () => {
        const r = run({ evidence: evidence({ summary: "s", durationms: 1000 }) });
        expect(runRow(r, NOW, harnesses).meta).toEqual(["Claude · legacy", "2h ago", "1s"]);
    });

    it("labels an explicit runtime and an unknown runtime from the catalog", () => {
        const explicit = run({ runtime: "pi" });
        expect(runRow(explicit, NOW, harnesses).meta[0]).toBe("Pi");
        const unknown = run({ runtime: "mystery" });
        expect(runRow(unknown, NOW, harnesses).meta[0]).toBe("Unknown: mystery");
    });
});
