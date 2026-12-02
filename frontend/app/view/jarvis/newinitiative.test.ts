// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { parseChunkLines } from "./effortcreateform";
import { planCreate, type NewInitiativeForm } from "./newinitiative";

const LAUNCH = { workspaceId: "ws-1", runtime: "pi" };

const form = (over: Partial<NewInitiativeForm>): NewInitiativeForm => ({
    approval: "ask",
    title: "Conductor mode",
    project: "waveterm",
    ticket: "",
    parent: "",
    goal: "",
    lines: [],
    ...over,
});

describe("planCreate, Ask me", () => {
    it("creates today's way: chunks seeded, stages and ticked lines as follow-up ops, no autonomy fields", () => {
        const lines = parseChunkLines("Start: Kickoff\nStart: Approvals\n7\nloose").map((l) =>
            l.label === "Approvals" || l.label === "7" ? { ...l, checked: true } : l
        );
        const plan = planCreate(
            form({ title: "  Conductor mode ", ticket: " PAY-1 ", parent: "effort:abc", lines }),
            LAUNCH
        );
        expect(plan).toEqual({
            ok: true,
            data: {
                title: "Conductor mode",
                project: "waveterm",
                ticket: "PAY-1",
                parentoid: "abc",
                chunks: [{ label: "Kickoff" }, { label: "Approvals" }, { label: "7" }, { label: "loose" }],
            },
            followOps: [
                { op: "setChunkStage", chunk: "Kickoff", stage: "Start" },
                { op: "setChunkStage", chunk: "Approvals", stage: "Start" },
                { op: "setChunkStatus", chunk: "Approvals", status: "done" },
                // an all-digit label goes by its position
                { op: "setChunkStatus", chunk: "3", status: "done" },
            ],
        });
    });

    it("leaves empty optional fields out and needs neither a project nor a goal", () => {
        const plan = planCreate(form({ project: " ", goal: "" }), LAUNCH);
        expect(plan).toEqual({ ok: true, data: { title: "Conductor mode", chunks: [] }, followOps: [] });
    });

    it("refuses an empty title", () => {
        expect(planCreate(form({ title: "  " }), LAUNCH)).toEqual({
            ok: false,
            problems: { title: "Title is required" },
        });
    });
});

describe("planCreate, Autonomous", () => {
    it("sends the goal, the workspace and the launcher's runtime, and no chunks", () => {
        const lines = parseChunkLines("left over from Ask me");
        const plan = planCreate(
            form({ approval: "autonomous", goal: "  Run end to end on its own  ", ticket: "PAY-2", lines }),
            LAUNCH
        );
        expect(plan).toEqual({
            ok: true,
            data: {
                title: "Conductor mode",
                project: "waveterm",
                ticket: "PAY-2",
                autonomous: true,
                goal: "Run end to end on its own",
                workspaceid: "ws-1",
                runtime: "pi",
            },
            followOps: [],
        });
    });

    it.each([
        ["an empty goal", { goal: "   " }, ["goal"]],
        ["no project", { goal: "g", project: "" }, ["project"]],
        ["an empty title and goal", { title: "", goal: "" }, ["title", "goal"]],
    ])("refuses %s", (_name, over, fields) => {
        const plan = planCreate(form({ approval: "autonomous", ...over }), LAUNCH);
        expect(plan.ok).toBe(false);
        expect("problems" in plan ? Object.keys(plan.problems).sort() : []).toEqual([...fields].sort());
    });
});
