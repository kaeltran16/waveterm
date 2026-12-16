// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { describe, expect, it } from "vitest";
import type { RunSettingsDraft } from "./runsettings";
import {
    autonomousResolvedNote,
    builtHeading,
    configLine,
    configNote,
    doneBody,
    doneBodyHasDiff,
    evidenceLines,
    finalStageEndable,
    finalStageRerunnable,
    launcherReading,
    runGraphRef,
    sheetLead,
    waitingQuestion,
} from "./runsheetmodel";

const NOW = 10_000_000;
const MIN = 60_000;

function run(over: Partial<Run> = {}): Run {
    return {
        oid: "r1",
        version: 1,
        id: "3457abcd",
        goal: "fix every finding",
        runtime: "pi",
        model: "deepseek-v4-flash",
        mode: "orchestrator",
        orchestration: "engine",
        status: "executing",
        phases: [],
        workspaceid: "ws",
        projectpath: "/repo",
        createdts: NOW - 18 * MIN,
        dagoref: "d1",
        meta: {},
        ...over,
    } as Run;
}

function ask(over: Partial<DagAskItem> = {}): DagAskItem {
    return {
        taskid: "t-1",
        askid: "a1",
        owner: "user",
        questions: [],
        blockoref: "block:x",
        ts: NOW - 40_000,
        ...over,
    };
}

describe("runGraphRef", () => {
    it("reads the graph only from the orchestrator that owns it", () => {
        expect(runGraphRef(run())).toBe("d1");
        expect(runGraphRef(run({ dagoref: "" }))).toBeNull();
        // a task's worker run carries its parent's dagoref
        expect(runGraphRef(run({ mode: "quick" }))).toBeNull();
    });
});

describe("launcherReading", () => {
    it("says nothing is running only when no run in the project is live", () => {
        expect(launcherReading([], NOW)).toEqual({ verb: "Nothing running", sub: "no run in this project yet" });
        expect(launcherReading([run({ status: "done", completedts: NOW - 120 * MIN })], NOW).sub).toBe(
            "last run ended 2h0m ago"
        );
        expect(launcherReading([run({ status: "done", completedts: NOW - MIN }), run()], NOW)).toEqual({
            verb: "New run",
            sub: "1 run still live in this project",
        });
    });
});

describe("configLine", () => {
    const draft = (over: Partial<RunSettingsDraft> = {}): RunSettingsDraft => ({
        parallelism: 2,
        workerRoute: null,
        reviewerPicks: false,
        reviewerRoute: null,
        lightReviewerRoute: null,
        autonomous: false,
        ...over,
    });

    it("prints the running configuration as one line", () => {
        expect(configLine(run(), draft(), false)).toBe(
            "engine · orchestrator · lead pi/deepseek-v4-flash · parallelism 2 · workers inherit the lead · asks you"
        );
    });

    it("names a set Light reviewers route beside the reviewers, and nothing for the default", () => {
        const haiku = { runtime: "claude", model: "haiku" } as RoutePin;
        expect(configLine(run(), draft({ lightReviewerRoute: haiku }), false)).toContain(
            "light reviewers claude · haiku"
        );
        expect(configLine(run(), draft(), false)).not.toContain("light reviewers");
    });

    it("says when a run's width is left to its submit", () => {
        expect(configLine(run(), draft({ parallelism: 0 }), false)).toContain("parallelism set at submit");
    });

    it("carries a refused value with not saved", () => {
        expect(configLine(run(), draft({ parallelism: 9 }), true)).toBe(
            "engine · orchestrator · parallelism 9 — not saved"
        );
    });

    it("names the Approvals setting for an orchestrator run only", () => {
        expect(configLine(run(), draft({ autonomous: true }), false)).toMatch(/ · autonomous$/);
        expect(configLine(run(), draft(), false)).toMatch(/ · asks you$/);
        const quick = run({ mode: "quick" });
        expect(configLine(quick, draft({ autonomous: true }), false)).not.toMatch(/autonomous|asks you/);
        expect(configLine(quick, draft(), false)).not.toMatch(/autonomous|asks you/);
    });
});

describe("autonomousResolvedNote", () => {
    const FROM_HERE = "It answers everything from here on; each call it makes goes in its report.";

    it("says what the lead does with the question it was handed back", () => {
        expect(autonomousResolvedNote("Plan review")).toEqual({
            title: "Plan review: the lead decided",
            body: `The lead is carrying the plan review's findings into the tasks and going on. ${FROM_HERE}`,
        });
        expect(autonomousResolvedNote("Land")).toEqual({
            title: "Land: the lead decided",
            body: `The lead is deciding it as it would recommend. ${FROM_HERE}`,
        });
    });
});

describe("configNote", () => {
    it("leaves the slot to the printed line when the run is editable", () => {
        expect(configNote(run(), { kind: "editable" })).toBeNull();
    });

    it("states each fixed reason where the dials would be", () => {
        expect(configNote(run({ status: "done" }), { kind: "readonly", reason: "this run is done" })?.title).toBe(
            "Settings are fixed: this run is done."
        );
        const quick = configNote(run({ mode: "quick", runtime: "claude", model: "sonnet-4-6" }), {
            kind: "readonly",
            reason: "a quick run has no scheduler to reconfigure",
        });
        expect(quick?.body).toMatch(/fixed at launch: claude · sonnet-4-6/);
        // a finished quick run has no dock button to carry its configuration forward, so the note offers none
        const quickDone = configNote(run({ mode: "quick", status: "done" }), {
            kind: "readonly",
            reason: "this run is done",
        });
        expect(quickDone?.body).not.toMatch(/Save/);
    });

    describe("what a fixed run's note says beneath its title", () => {
        const readonly = { kind: "readonly", reason: "fixed" } as const;
        const body = (over: Partial<Run>) => configNote(run(over), readonly)?.body;
        const SAVE = "Save its configuration as this project's defaults to launch the next run the same way.";
        const LOWERING = "Lowering parallelism would not reach workers that are already running.";

        it("offers to save a finished orchestrator's configuration as the defaults", () => {
            expect(body({ status: "done" })).toBe(SAVE);
        });

        it("says lowering parallelism cannot reach a cancelled run's workers", () => {
            expect(body({ status: "cancelled" })).toBe(LOWERING);
            expect(body({ status: "cancelled", mode: "quick" })).toBe(LOWERING);
        });

        it("has nothing to add for an orchestrator that is neither done nor cancelled", () => {
            expect(body({ status: "executing" })).toBe("");
            expect(body({ status: "blocked" })).toBe("");
        });

        it("names a quick run's route, defaulting each half that was never set", () => {
            const lead =
                "Parallelism and a worker route only exist for an orchestrator. Its route was fixed at launch:";
            expect(body({ mode: "quick", runtime: "pi", model: "m1" })).toBe(`${lead} pi · m1.`);
            expect(body({ mode: "quick", runtime: "", model: "" })).toBe(`${lead} claude · default.`);
        });
    });

    it("says a plan that cannot be read offers no controls", () => {
        expect(configNote(run(), { kind: "unavailable", reason: "error" })?.title).toBe(
            "This run's plan could not be read."
        );
        expect(configNote(run(), { kind: "loading" })?.pulse).toBe(true);
    });
});

describe("finalStageEndable", () => {
    const group = (status: string, state?: string) =>
        ({ status, final: state == null ? undefined : { state, round: 1 } }) as unknown as TaskGroup;
    it("is true while the stage's commands or its verifier run", () => {
        for (const state of ["checking", "final", "verifying"]) {
            expect(finalStageEndable(group("finalizing", state))).toBe(true);
        }
    });
    it("is false with no stage, a stage not started, or one that ended", () => {
        expect(finalStageEndable(null)).toBe(false);
        expect(finalStageEndable(group("running"))).toBe(false);
        expect(finalStageEndable(group("finalizing", ""))).toBe(false);
        for (const state of ["passed", "unverified", "failed"]) {
            expect(finalStageEndable(group("done", state))).toBe(false);
        }
    });
    it("is false on a cancelled dag, whatever the stage last recorded", () => {
        expect(finalStageEndable(group("cancelled", "final"))).toBe(false);
    });
});

describe("finalStageRerunnable", () => {
    const group = (status: string, state?: string) =>
        ({ status, final: state == null ? undefined : { state, round: 1 } }) as unknown as TaskGroup;
    it("is true only for a failed stage", () => {
        expect(finalStageRerunnable(group("blocked", "failed"))).toBe(true);
        for (const state of ["", "checking", "final", "verifying", "passed", "unverified"]) {
            expect(finalStageRerunnable(group("finalizing", state))).toBe(false);
        }
        expect(finalStageRerunnable(group("running"))).toBe(false);
        expect(finalStageRerunnable(null)).toBe(false);
    });
    it("is false on a cancelled dag, whatever the stage last recorded", () => {
        expect(finalStageRerunnable(group("cancelled", "failed"))).toBe(false);
    });
});

describe("sheetLead", () => {
    const lead = { id: "lead", name: "lead", state: "working" } as AgentVM;
    const withLead = { phases: [{ kind: "orchestrate", state: "running", workerorefs: ["tab:lead"] }] };
    it("is a live orchestrator's lead", () => {
        expect(sheetLead(run(withLead), [lead])?.id).toBe("lead");
    });
    it("is none on a finished run or a quick run", () => {
        expect(sheetLead(run({ ...withLead, status: "done" }), [lead])).toBeUndefined();
        expect(sheetLead(run({ ...withLead, mode: "" }), [lead])).toBeUndefined();
    });
});

describe("doneBody", () => {
    it("is the filed report, else the sealed evidence, on a done run only", () => {
        expect(doneBody(run({ status: "done", report: "# Report" }))).toBe("report");
        expect(doneBody(run({ status: "done", report: "  " }))).toBe("evidence");
        expect(doneBody(run())).toBeNull();
    });
});

describe("builtHeading", () => {
    it.each<[string, RunLand | undefined, string]>([
        ["landed", { state: "landed" }, "what landed"],
        ["merging back", { state: "pending" }, "what it built"],
        ["held", { state: "held" }, "what it built"],
        ["held and dismissed", { state: "held", dismissed: true }, "what it built"],
        ["with nothing to merge", undefined, "what it built"],
    ])("a done run %s", (_name, land, want) => {
        expect(builtHeading(run({ status: "done", land }))).toBe(want);
    });
});

describe("doneBodyHasDiff", () => {
    it("offers the diff from a sealed evidence body", () => {
        expect(doneBodyHasDiff(run({ status: "done", evidence: {} as RunEvidence }))).toBe(true);
        expect(doneBodyHasDiff(run({ status: "done" }))).toBe(false);
    });
    it("offers it from a filed report", () => {
        expect(doneBodyHasDiff(run({ status: "done", report: "the lead's summary" }))).toBe(true);
    });
    it("offers none before the run is done", () => {
        expect(doneBodyHasDiff(run({ evidence: {} as RunEvidence }))).toBe(false);
    });
});

describe("waitingQuestion", () => {
    const withLead = { phases: [{ kind: "orchestrate", state: "running", workerorefs: ["tab:lead"] }] };
    const lead = (over: Partial<AgentVM> = {}) => ({ id: "lead", name: "lead", state: "asking", ...over }) as AgentVM;

    it("is the asking lead's first question header", () => {
        const asking = lead({ ask: { questions: [{ header: "Plan review" }] } } as Partial<AgentVM>);
        expect(waitingQuestion(run(withLead), [asking], [])).toEqual({ header: "Plan review", lead: true });
    });
    it("falls back to question when the lead's ask has no header", () => {
        expect(waitingQuestion(run(withLead), [lead()], [])).toEqual({ header: "question", lead: true });
    });
    it("is a child's question when no lead is asking but a user-owned ask waits", () => {
        const working = lead({ state: "working" });
        expect(waitingQuestion(run(withLead), [working], [ask()])).toEqual({ header: "question", lead: false });
    });
    it("is null when nothing is waiting, a lead-held ask included", () => {
        const working = lead({ state: "working" });
        expect(waitingQuestion(run(withLead), [working], [])).toBeNull();
        expect(waitingQuestion(run(withLead), [working], [ask({ owner: "lead" })])).toBeNull();
    });
});

describe("evidenceLines", () => {
    const ev = (over: Partial<RunEvidence> = {}): RunEvidence =>
        ({ capturedts: 1, hash: "h", addtotal: 0, deltotal: 0, runtimems: 0, durationms: 0, ...over }) as RunEvidence;
    const digest = (over: Partial<DagStatusDigest> = {}): DagStatusDigest =>
        ({ report: { workerms: 0, answered: 0, forwarded: 0 }, ...over }) as DagStatusDigest;
    it.each([
        {
            name: "a run with no digest reads its changes and no verification",
            ev: ev({ addtotal: 3, deltotal: 1, files: [{ path: "a.go" } as EvidenceFile] }),
            digest: undefined,
            want: ["+3 −1 across 1 file", "verification: none recorded"],
        },
        {
            name: "a linked run leads with its shape, wall and worker time",
            ev: ev({
                durationms: 125_000,
                files: [{ path: "a" }, { path: "b" }] as EvidenceFile[],
                verifs: [{ result: "pass" }, { result: "fail" }, { result: "pass" }] as EvidenceVerif[],
            }),
            digest: digest({
                shape: { tasks: 4, lanes: 2, longestchain: 3 },
                report: { workerms: 3_600_000, answered: 0, forwarded: 0 },
            }),
            want: [
                "4 tasks · 2 lanes · 2m wall · 1h0m worker time",
                "+0 −0 across 2 files",
                "verification: 2 passed, 1 failed",
            ],
        },
        {
            name: "unknown verifications and an unverified landing each add their words",
            ev: ev({ verifs: [{ result: "" }] as EvidenceVerif[] }),
            digest: digest({ report: { workerms: 0, answered: 0, forwarded: 0, unverified: true } }),
            want: [
                "+0 −0 across 0 files",
                "verification: 0 passed, 0 failed, 1 unknown",
                "unverified: a merged commit has no test attributed",
            ],
        },
    ])("$name", ({ ev, digest, want }) => {
        expect(evidenceLines(ev, digest)).toEqual(want);
    });
});
