// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { Attachment } from "../agents/composerattachments";
import type { RunConfig } from "./newrun";
import {
    initialPick,
    launchGoal,
    launchOptsFromConfig,
    prefillToLaunch,
    rankProjects,
    resolveChannelTarget,
    stepPick,
} from "./newrun";

const ch = (oid: string, projectpath: string): Channel => ({ oid, projectpath }) as Channel;

describe("resolveChannelTarget", () => {
    it("reuses the channel already bound to the project's path", () => {
        const channels = [ch("c1", "/repo/a"), ch("c2", "/repo/b")];
        expect(resolveChannelTarget(channels, "b", "/repo/b")).toEqual({ kind: "existing", oid: "c2" });
    });

    it("matches across separator styles, so a Windows path does not mint a duplicate", () => {
        const channels = [ch("c1", "C:\\Users\\k\\waveterm")];
        expect(resolveChannelTarget(channels, "waveterm", "C:/Users/k/waveterm")).toEqual({
            kind: "existing",
            oid: "c1",
        });
    });

    it("creates one named after the project when the project has none", () => {
        expect(resolveChannelTarget([ch("c1", "/repo/a")], "b", "/repo/b")).toEqual({
            kind: "create",
            name: "b",
            path: "/repo/b",
        });
    });

    it("creates one when there are no channels at all", () => {
        expect(resolveChannelTarget([], "b", "/repo/b")).toEqual({ kind: "create", name: "b", path: "/repo/b" });
    });

    it("refuses to decide while the channel list is still unread", () => {
        expect(resolveChannelTarget(null, "b", "/repo/b")).toBeNull();
    });
});

describe("launchOptsFromConfig", () => {
    const base: RunConfig = {
        shape: "quick",
        parallelism: 3,
        workerRoute: null,
        start: "goal",
        planPath: "",
        reviewerPicks: false,
        reviewerRoute: null,
        lightReviewerRoute: null,
        autonomous: false,
    };
    const workerRoute: RoutePin = { runtime: "claude" };

    it("names the mode rather than leaving the server to default it to quick", () => {
        expect(launchOptsFromConfig(base)).toEqual({ mode: "quick" });
    });

    it("drops every orchestrator dial from quick", () => {
        expect(
            launchOptsFromConfig({ ...base, parallelism: 6, workerRoute, start: "plan", planPath: "/p.md" })
        ).toEqual({
            mode: "quick",
        });
    });

    // spec §1: + Run has two shapes, and its orchestrator is the engine
    it("always launches an orchestrator on the engine, with its width and worker route", () => {
        expect(launchOptsFromConfig({ ...base, shape: "orchestrator", parallelism: 4, workerRoute })).toEqual({
            mode: "orchestrator",
            reviewerPicks: false,
            autonomous: false,
            parallelism: 4,
            workerRoute,
        });
    });

    it("omits a worker route the launcher left inheriting the lead", () => {
        expect(launchOptsFromConfig({ ...base, shape: "orchestrator", parallelism: 2 })).toEqual({
            mode: "orchestrator",
            reviewerPicks: false,
            autonomous: false,
            parallelism: 2,
        });
    });

    it("sends the trimmed plan path for a plan start", () => {
        expect(
            launchOptsFromConfig({ ...base, shape: "orchestrator", start: "plan", planPath: "  /repo/plan.md " })
        ).toEqual({
            mode: "orchestrator",
            reviewerPicks: false,
            autonomous: false,
            parallelism: 3,
            planPath: "/repo/plan.md",
        });
    });

    it("sends no plan path for a goal start, even with one typed", () => {
        expect(launchOptsFromConfig({ ...base, shape: "orchestrator", planPath: "/repo/plan.md" })).not.toHaveProperty(
            "planPath"
        );
    });

    const spec = "C:/p/docs/superpowers/specs/x-design.md";
    const prototype = "C:/p/x/project/Main.dc.html";

    it("sends the spec and the prototype as fields on a design start", () => {
        expect(
            launchOptsFromConfig({
                ...base,
                shape: "orchestrator",
                start: "design",
                spec,
                prototype,
                designFirst: "canvas",
            })
        ).toEqual({
            mode: "orchestrator",
            reviewerPicks: false,
            autonomous: false,
            parallelism: 3,
            spec,
            prototype,
        });
    });

    it("sends only what the design has", () => {
        expect(launchOptsFromConfig({ ...base, shape: "orchestrator", start: "design", spec })).not.toHaveProperty(
            "prototype"
        );
        expect(launchOptsFromConfig({ ...base, shape: "orchestrator", start: "design", prototype })).not.toHaveProperty(
            "spec"
        );
    });

    // the design rides only its own start: a run started from Goal or Plan file never sees it
    it("sends no design from a goal or a plan start", () => {
        for (const start of ["goal", "plan"] as const) {
            const opts = launchOptsFromConfig({
                ...base,
                shape: "orchestrator",
                start,
                planPath: "/p.md",
                spec,
                prototype,
            });
            expect(opts).not.toHaveProperty("spec");
            expect(opts).not.toHaveProperty("prototype");
        }
    });

    it.each(["brainstorm", "canvas"] as const)("sends Design first %s from a goal start", (designFirst) => {
        expect(launchOptsFromConfig({ ...base, shape: "orchestrator", designFirst })).toEqual({
            mode: "orchestrator",
            reviewerPicks: false,
            autonomous: false,
            parallelism: 3,
            designFirst,
        });
    });

    it("sends no Design first when it is off, or from a plan start", () => {
        expect(launchOptsFromConfig({ ...base, shape: "orchestrator", designFirst: "" })).not.toHaveProperty(
            "designFirst"
        );
        expect(
            launchOptsFromConfig({
                ...base,
                shape: "orchestrator",
                start: "plan",
                planPath: "/p.md",
                designFirst: "brainstorm",
            })
        ).toEqual({ mode: "orchestrator", reviewerPicks: false, autonomous: false, parallelism: 3, planPath: "/p.md" });
    });

    // the server rejects a prototype, a spec and Design first on a quick run
    it("drops the design and Design first from quick", () => {
        expect(launchOptsFromConfig({ ...base, start: "design", spec, prototype })).toEqual({ mode: "quick" });
        expect(launchOptsFromConfig({ ...base, designFirst: "brainstorm" })).toEqual({ mode: "quick" });
    });

    it.each([true, false])("carries autonomous %s on an orchestrator run", (autonomous) => {
        expect(launchOptsFromConfig({ ...base, shape: "orchestrator", autonomous })).toEqual({
            mode: "orchestrator",
            reviewerPicks: false,
            autonomous,
            parallelism: 3,
        });
    });

    // the server refuses an explicit autonomous on a quick run
    it("drops autonomous from quick", () => {
        expect(launchOptsFromConfig({ ...base, autonomous: true })).toEqual({ mode: "quick" });
    });

    it("sends no prototype when none is set", () => {
        expect(
            launchOptsFromConfig({ ...base, shape: "orchestrator", start: "design", spec, prototype: "" })
        ).not.toHaveProperty("prototype");
    });
});

describe("launchGoal", () => {
    it("sends the trimmed goal", () => {
        expect(launchGoal({ shape: "quick", start: "plan" }, "  fix the flake ")).toBe("fix the flake");
        expect(launchGoal({ shape: "orchestrator", start: "goal" }, " ship it ")).toBe("ship it");
    });

    // the goal field is hidden for a plan start, so a goal typed before switching must not name the run
    it("sends none for a plan start, which the run's plan names", () => {
        expect(launchGoal({ shape: "orchestrator", start: "plan" }, "an old goal")).toBe("");
    });

    const shot: Attachment = { id: "1", name: "shot.png", kind: "image", status: "ready", path: "/tmp/a/shot.png" };

    it("appends the goal's ready attachments as paths to read", () => {
        expect(launchGoal({ shape: "quick", start: "goal" }, " fix the flake ", [shot])).toBe(
            "fix the flake\n\nAttachments (read these files):\n- /tmp/a/shot.png"
        );
    });

    it("sends no attachments on a plan start, where the goal box and its chips are hidden", () => {
        expect(launchGoal({ shape: "orchestrator", start: "plan" }, "an old goal", [shot])).toBe("");
    });
});

describe("rankProjects", () => {
    const names = ["git-compare-parity", "waveterm", "wave-docs", "waveterm-b6"];

    it("keeps the registry's own order when nothing is typed", () => {
        expect(rankProjects(names, "")).toEqual(names);
        expect(rankProjects(names, "   ")).toEqual(names);
    });

    it("drops projects the query cannot match", () => {
        expect(rankProjects(names, "wave")).not.toContain("git-compare-parity");
    });

    it("ranks the tightest match first", () => {
        expect(rankProjects(names, "waveterm")[0]).toBe("waveterm");
    });

    it("matches on subsequences, not just prefixes", () => {
        expect(rankProjects(names, "wdocs")).toContain("wave-docs");
    });

    it("returns nothing when the query matches no project", () => {
        expect(rankProjects(names, "zzzz")).toEqual([]);
    });

    it("has nothing to rank in an empty registry", () => {
        expect(rankProjects([], "wave")).toEqual([]);
    });

    it("keeps the registry order across a long run of equal scores", () => {
        const many = Array.from({ length: 80 }, (_, i) => `ab${String(i).padStart(2, "0")}`);
        expect(rankProjects(many, "ab")).toEqual(many);
    });

    it("orders by score, and keeps the registry order among equal scores", () => {
        // "ab" scores 10 for ab/abx/aby, 7 for a-b, 1 for xaxb
        const ranked = ["xaxb", "ab", "a-b", "abx", "aby"];
        expect(rankProjects(ranked, "ab")).toEqual(["ab", "abx", "aby", "a-b", "xaxb"]);
    });
});

describe("stepPick", () => {
    const rows = ["a", "b", "c"];

    it("starts at the first row when nothing is picked and the move is forward", () => {
        expect(stepPick(rows, null, 1)).toBe("a");
    });

    it("starts at the last row when nothing is picked and the move is backward", () => {
        expect(stepPick(rows, null, -1)).toBe("c");
    });

    it("moves forward and backward through the rows", () => {
        expect(stepPick(rows, "a", 1)).toBe("b");
        expect(stepPick(rows, "b", -1)).toBe("a");
    });

    it("wraps at both ends", () => {
        expect(stepPick(rows, "c", 1)).toBe("a");
        expect(stepPick(rows, "a", -1)).toBe("c");
    });

    it("restarts when the filter has removed the current pick", () => {
        expect(stepPick(rows, "gone", 1)).toBe("a");
        expect(stepPick(rows, "gone", -1)).toBe("c");
    });

    it("has nothing to pick when the filter left no rows", () => {
        expect(stepPick([], "a", 1)).toBeNull();
    });
});

describe("initialPick", () => {
    const names = ["arc", "waveterm", "scratch"];

    it("reopens on the project you last started work in", () => {
        expect(initialPick(names, "waveterm")).toBe("waveterm");
    });

    it("falls back when the remembered project is no longer registered", () => {
        expect(initialPick(names, "unregistered")).toBeNull();
        expect(initialPick(["only"], "unregistered")).toBe("only");
    });

    it("preselects the only project there is, remembered or not", () => {
        expect(initialPick(["only"], null)).toBe("only");
    });

    it("picks nothing when there is a choice and nothing is remembered", () => {
        expect(initialPick(names, null)).toBeNull();
        expect(initialPick([], null)).toBeNull();
    });
});

describe("prefillToLaunch", () => {
    const prefill = {
        projectName: "waveterm",
        goal: "Build the design in C:/p/.superpowers/design/t/project (boards: Main)",
        shape: "orchestrator" as const,
        prototype: "C:/p/.superpowers/design/t/project/Main.dc.html",
    };

    it("opens an orchestrator run on the Approved design start with the canvas's project, goal and prototype", () => {
        expect(prefillToLaunch(prefill, ["waveterm", "other"])).toEqual({
            picked: "waveterm",
            shape: "orchestrator",
            start: "design",
            goal: prefill.goal,
            spec: "",
            prototype: prefill.prototype,
        });
    });

    it("opens a brainstorm's spec on the Approved design start, corrected to orchestrator", () => {
        const spec = "C:/p/docs/superpowers/specs/x-design.md";
        expect(prefillToLaunch({ projectName: "p", goal: "Build X.", shape: "quick", spec }, ["p"])).toEqual({
            picked: "p",
            shape: "orchestrator",
            start: "design",
            goal: "Build X.",
            spec,
            prototype: "",
        });
    });

    it("opens a prefill with no design on the goal start", () => {
        expect(prefillToLaunch({ projectName: "p", goal: "g", shape: "orchestrator" }, ["p"]).start).toBe("goal");
    });

    it("picks no project when the canvas's project is not registered", () => {
        expect(prefillToLaunch(prefill, ["other"])).toMatchObject({
            picked: null,
            shape: "orchestrator",
            start: "design",
            goal: prefill.goal,
            prototype: prefill.prototype,
        });
    });

    it("picks no project when the agent has none", () => {
        expect(prefillToLaunch({ ...prefill, projectName: "" }, ["waveterm", ""]).picked).toBeNull();
    });

    it("takes the shape from the prefill", () => {
        expect(prefillToLaunch({ projectName: "p", goal: "g", shape: "quick" }, ["p"])).toMatchObject({
            shape: "quick",
            start: "goal",
            spec: "",
            prototype: "",
            picked: "p",
        });
    });

    it("a prototype keeps the run an orchestrator run", () => {
        expect(
            prefillToLaunch({ projectName: "p", goal: "g", shape: "quick", prototype: "/x.html" }, ["p"]).shape
        ).toBe("orchestrator");
    });

    it("an unregistered project is not picked", () => {
        expect(prefillToLaunch({ projectName: "gone", goal: "g", shape: "orchestrator" }, ["p"]).picked).toBeNull();
    });
});

const base: RunConfig = {
    shape: "orchestrator",
    parallelism: 3,
    workerRoute: null,
    start: "goal",
    planPath: "",
    reviewerPicks: false,
    reviewerRoute: null,
    lightReviewerRoute: null,
    autonomous: false,
};
const opus: RoutePin = { runtime: "claude", model: "opus" };

describe("launchOptsFromConfig reviewer fields", () => {
    it("sends Reviewer picks for an orchestrator on picks", () => {
        expect(launchOptsFromConfig({ ...base, reviewerPicks: true })).toEqual({
            mode: "orchestrator",
            parallelism: 3,
            reviewerPicks: true,
            autonomous: false,
        });
    });

    it("sends the reviewer route when one is set", () => {
        expect(launchOptsFromConfig({ ...base, reviewerRoute: opus })).toEqual({
            mode: "orchestrator",
            parallelism: 3,
            reviewerPicks: false,
            reviewerRoute: opus,
            autonomous: false,
        });
    });

    // an unset workers setting reads the profile server-side, so false has to be said out loud to mean
    // Same as lead over a profile that picks
    it("still sends reviewerPicks false with neither set", () => {
        const opts = launchOptsFromConfig(base);
        expect(opts).toEqual({ mode: "orchestrator", parallelism: 3, reviewerPicks: false, autonomous: false });
        expect(opts).not.toHaveProperty("reviewerRoute");
    });

    it("sends neither for a quick launch", () => {
        expect(launchOptsFromConfig({ ...base, shape: "quick", reviewerPicks: true, reviewerRoute: opus })).toEqual({
            mode: "quick",
        });
    });
});

describe("launchOptsFromConfig Light reviewers route", () => {
    const haiku: RoutePin = { runtime: "claude", model: "haiku" };

    it("carries the route when one is set", () => {
        expect(launchOptsFromConfig({ ...base, lightReviewerRoute: haiku }).lightReviewerRoute).toEqual(haiku);
    });

    // unset is the server's claude/sonnet default, so nothing goes out for it
    it("omits it when unset and on a quick launch", () => {
        expect(launchOptsFromConfig(base)).not.toHaveProperty("lightReviewerRoute");
        expect(launchOptsFromConfig({ ...base, shape: "quick", lightReviewerRoute: haiku })).toEqual({ mode: "quick" });
    });
});
