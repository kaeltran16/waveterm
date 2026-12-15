import { describe, expect, it } from "vitest";
import { parseRunReport, runTitle, shortTitle } from "./runreport";

describe("runTitle", () => {
    it("is the report's H1", () => {
        expect(
            runTitle("Fix the usage surface.", "# Usage surface review fixes (F1-F21): lead report\n\nDAG 1: done.")
        ).toBe("Usage surface review fixes (F1-F21): lead report");
    });

    it("drops a leading Run report: prefix, in any case", () => {
        expect(runTitle("goal", "# Run report: Palette fixes")).toBe("Palette fixes");
        expect(runTitle("goal", "# run REPORT:Palette fixes\n## Landed")).toBe("Palette fixes");
    });

    it("falls back to the goal's first line's lead sentence with no report or no H1", () => {
        const goal = "Fix the palette. Read the report first.\n\nMore detail";
        expect(runTitle(goal, "")).toBe("Fix the palette.");
        expect(runTitle(goal, "## Landed\n- abc1234 x")).toBe("Fix the palette.");
        expect(runTitle(goal, "# Run report:")).toBe("Fix the palette.");
    });

    it("never ends at a ; and stays bounded with a goal that has no sentence end", () => {
        const title = runTitle("Read C:\\a\\b.c\\report.md; then fix " + "x ".repeat(200), "");
        expect(title.length).toBeLessThanOrEqual(181);
        expect(title.includes("report.md; then fix")).toBe(true);
    });
});

describe("shortTitle", () => {
    it("is the first line's lead sentence", () => {
        expect(shortTitle("Fix every chunk of the Brief. Read it first.\n\nMore")).toBe(
            "Fix every chunk of the Brief."
        );
    });
});

const MD = [
    "# Retire the recall arm — run report",
    "",
    "DAG 2848: 6/6 tasks done, 0 failures, 44m elapsed.",
    "",
    "## Landed",
    "- 9e4ec1a4 retire `wsh jarvis ask` (t-3)",
    "- c08e46e4 pet recall acts (t-1 + t-5)",
    "## Verified on merged main",
    "- vitest: 246 files pass",
    "- task verify:ui: failures in brief-surface 7,",
    "  jarvis-motion 5",
    "## Answered",
    "- t-1: keep the pet expression",
    "## Forwarded",
    "- none",
    "## Live checks (dev app, CDP)",
    "- NOT checked: composer on a live lead",
].join("\n");

describe("parseRunReport", () => {
    const r = parseRunReport(MD)!;
    it("reads the title and the lead line", () => {
        expect(r.title).toBe("Retire the recall arm — run report");
        expect(r.lead).toBe("DAG 2848: 6/6 tasks done, 0 failures, 44m elapsed.");
    });
    it("splits a landed commit into hash, text and task tag", () => {
        expect(r.sections[0]).toMatchObject({ heading: "Landed", count: "2" });
        expect(r.sections[0].items[0]).toMatchObject({
            hash: "9e4ec1a4",
            text: "retire wsh jarvis ask",
            tag: "t-3",
            dot: "ok",
        });
        expect(r.sections[0].items[1].tag).toBe("t-1 + t-5");
    });
    it("joins a continuation line and marks failures as warn", () => {
        const v = r.sections[1].items[1];
        expect(v.text).toBe("task verify:ui: failures in brief-surface 7, jarvis-motion 5");
        expect(v.dot).toBe("warn");
        expect(r.sections[1].items[0].dot).toBe("ok");
    });
    it("reads a leading task id as the tag", () => {
        expect(r.sections[2].items[0]).toMatchObject({ tag: "t-1", text: "keep the pet expression", dot: "accent" });
    });
    it("counts none as none and dims it", () => {
        expect(r.sections[3]).toMatchObject({ count: "none" });
        expect(r.sections[3].items[0]).toMatchObject({ dim: true, dot: "faint" });
        expect(r.sections[4].items[0]).toMatchObject({ dim: true, dot: "faint" });
    });
    it("trims the padding around the title", () => {
        expect(parseRunReport("#   Padded title   \n")?.title).toBe("Padded title");
    });
    it("leaves the title and lead empty when the report has neither", () => {
        expect(parseRunReport("## Landed\n- abc12345 one")).toStrictEqual({
            title: "",
            lead: "",
            sections: [
                {
                    heading: "Landed",
                    count: "1",
                    items: [{ text: "one", hash: "abc12345", tag: "", dot: "ok", dim: false }],
                },
            ],
        });
    });
    it("ignores a bullet marker that holds nothing", () => {
        const r = parseRunReport("lead line\n## Landed\n-  \n- real\n");
        expect(r?.lead).toBe("lead line");
        expect(r?.sections[0].items.map((i) => i.text)).toEqual(["real"]);
    });
    it.each([
        [
            "the lead's plain report: a label, its tasks, decisions and an open issue",
            [
                "Tasks:",
                "- t-1: per-host counters",
                "- t-2: stats page",
                "- t-3: dedupe",
                "- t-4: docs",
                "- t-5: cleanup",
                "",
                "Decisions: skipped the retry of t-4, its failure was on the base.",
                "Open issues: the stats page has no empty state.",
            ].join("\n"),
        ],
        ["a second line before the first heading", "lead\nmore\n## Landed\n- a"],
        ["a list before the first heading", "- a\n## Landed\n- b"],
        ["text under a heading", "## Landed\nAll of it.\n- a"],
        ["text after a section's list", "## Landed\n- a\n\nAnd one more thing."],
        ["indented text with no item above it", "## Landed\n  All of it."],
        ["a table", "## Landed\n| a | b |\n|---|---|\n| 1 | 2 |"],
        ["a numbered list", "## Landed\n1. a\n2. b"],
        ["another bullet marker", "## Landed\n* a"],
        ["a nested list", "## Landed\n- a\n  - b"],
        ["a deeper heading", "## Landed\n### Backend\n- a"],
        ["a second title", "# One\n## Landed\n- a\n# Two"],
        ["a code block", "## Landed\n- a\n```\n- b\n```"],
        ["a code block inside an item", "## Landed\n- a\n  ```sh\n  ls\n  ```"],
    ])("has no sections when a line fits none: %s", (_, md) => {
        expect(parseRunReport(md).sections).toBeNull();
    });
    it("a blank report is no report", () => {
        expect(parseRunReport("  \n")).toBeNull();
        expect(parseRunReport("# only a title").sections).toEqual([]);
    });
});
