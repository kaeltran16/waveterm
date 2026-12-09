// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { parseChunkLines } from "./effortcreateform";
import { createInitiative, planCreate, type NewInitiativeForm } from "./newinitiative";

// the tests never launch an agent, and the launch path's imports are most of this file's import time
vi.mock("./initiativeworkaction", () => ({}));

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

describe("parseChunkLines", () => {
    it("splits lines and defaults unchecked", () => {
        expect(parseChunkLines("Phase 1\nPhase 2 — N1 WAF\n")).toEqual([
            { label: "Phase 1", stage: "", checked: false },
            { label: "Phase 2 — N1 WAF", stage: "", checked: false },
        ]);
    });
    it("drops blank lines and trims", () => {
        expect(parseChunkLines("  \nP1  \n\n  P2")).toEqual([
            { label: "P1", stage: "", checked: false },
            { label: "P2", stage: "", checked: false },
        ]);
    });
});

describe("parseChunkLines stages", () => {
    it("splits on the first colon-space", () => {
        expect(parseChunkLines("Phase 1: WAF scan\nPhase 1: Rule diff: prod\nloose")).toEqual([
            { label: "WAF scan", stage: "Phase 1", checked: false },
            { label: "Rule diff: prod", stage: "Phase 1", checked: false },
            { label: "loose", stage: "", checked: false },
        ]);
    });
    it("keeps a trailing colon or a colon with no space as part of the label", () => {
        expect(parseChunkLines("Note:\nhttp://x")).toEqual([
            { label: "Note:", stage: "", checked: false },
            { label: "http://x", stage: "", checked: false },
        ]);
    });
});

describe("createInitiative", () => {
    const DATA = { title: "Conductor mode", chunks: [{ label: "Kickoff" }] };
    const OPS = [{ op: "setChunkStatus", chunk: "Kickoff", status: "done" }];

    it("retries only the follow-up against the created initiative after the follow-up fails", async () => {
        const calls = {
            create: vi.fn().mockResolvedValue({ effortoid: "e-1" }),
            mutate: vi.fn().mockRejectedValueOnce(new Error("vault locked")).mockResolvedValueOnce(undefined),
        };
        let created: string | null = null;
        const remember = (oid: string) => (created = oid);

        await expect(createInitiative({ data: DATA, followOps: OPS }, created, calls, remember)).rejects.toThrow(
            "vault locked"
        );
        await createInitiative({ data: DATA, followOps: OPS }, created, calls, remember);

        expect(calls.create).toHaveBeenCalledTimes(1);
        expect(calls.mutate.mock.calls).toEqual([
            ["e-1", OPS],
            ["e-1", OPS],
        ]);
    });

    it("sends only the create when there are no follow-up ops", async () => {
        const calls = { create: vi.fn().mockResolvedValue({ effortoid: "e-2" }), mutate: vi.fn() };
        await createInitiative({ data: DATA, followOps: [] }, null, calls, () => {});
        expect(calls.create).toHaveBeenCalledWith(DATA);
        expect(calls.mutate).not.toHaveBeenCalled();
    });
});
