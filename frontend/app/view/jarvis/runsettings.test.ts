// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { DEFAULT_PARALLELISM, MAX_PARALLELISM } from "@/app/view/agents/runconfig";
import { describe, expect, it } from "vitest";
import {
    approvalsNoteKind,
    draftIsDirty,
    draftSeedKey,
    effectiveRunConfig,
    engineDefaultsPatch,
    parallelismInvalid,
    runAutonomous,
    runSettingsDraft,
    runSettingsPanelState,
    runSettingsStatus,
    savedNotice,
    settingsChangePayload,
    settingsPayload,
    sheetFace,
    stepParallelism,
    withWorkers,
    type RunSettingsDraft,
} from "./runsettings";
import { configLine } from "./runsheetmodel";

function engineRun(over: Partial<Run> = {}): Run {
    return {
        oid: "r1",
        version: 1,
        id: "r1",
        goal: "ship it",
        runtime: "pi",
        mode: "orchestrator",
        orchestration: "engine",
        status: "executing",
        phases: [],
        workspaceid: "ws",
        projectpath: "/repo",
        createdts: 1,
        meta: {},
        ...over,
    } as Run;
}

function submittedGroup(over: Partial<TaskGroup> = {}): TaskGroup {
    return {
        oid: "d1",
        version: 1,
        id: "d1",
        runid: "r1",
        channelid: "c1",
        parallelism: 2,
        tasks: [{ id: "t-1", state: "pending" }],
        status: "running",
        failures: 0,
        createdts: 1,
        updatedts: 1,
        ...over,
    } as TaskGroup;
}

describe("sheetFace", () => {
    it("states unavailability for a run that is gone", () => {
        expect(sheetFace(undefined).kind).toBe("missing");
        expect(sheetFace(null).kind).toBe("missing");
    });

    // a control that changes nothing is worse than its absence
    it("is read-only for terminal runs", () => {
        for (const status of ["done", "cancelled"]) {
            const face = sheetFace(engineRun({ status }));
            expect(face.kind).toBe("readonly");
        }
    });

    it("is read-only for a run with no engine scheduler", () => {
        expect(sheetFace(engineRun({ mode: "pipeline", orchestration: "" })).kind).toBe("readonly");
        expect(sheetFace(engineRun({ orchestration: "adaptive" })).kind).toBe("readonly");
    });

    it("is editable for a live engine run", () => {
        expect(sheetFace(engineRun())).toEqual({ kind: "editable" });
    });
});

describe("sheetFace's machine", () => {
    const adaptive = { kind: "readonly", reason: "an adaptive lead runs its own subagents" };

    it("takes a stored orchestration at its word", () => {
        expect(sheetFace(engineRun({ orchestration: "engine" }))).toEqual({ kind: "editable" });
        expect(sheetFace(engineRun({ orchestration: "adaptive" }))).toEqual(adaptive);
    });

    // a run launched before slice 5c added the control names no machine; the runtime decided then, and
    // only pi led an engine run. Defaulting these to engine would offer engine settings to a stored
    // adaptive run.
    it("reads a pre-control run from the runtime that led it", () => {
        expect(sheetFace(engineRun({ orchestration: "", runtime: "pi" }))).toEqual({ kind: "editable" });
        expect(sheetFace(engineRun({ orchestration: "", runtime: "claude" }))).toEqual(adaptive);
    });
});

describe("runSettingsDraft", () => {
    it("reads the run's own launch form before submission", () => {
        const route = { runtime: "pi" } as RoutePin;
        const run = engineRun({ parallelism: 4, workerroute: route });
        expect(runSettingsDraft(run, null)).toEqual({
            parallelism: 4,
            workerRoute: route,
            reviewerPicks: false,
            reviewerRoute: null,
            lightReviewerRoute: null,
            autonomous: false,
        });
    });

    // the group, not the run, is what the scheduler will read
    it("prefers the group once a dag exists", () => {
        const route = { runtime: "claude" } as RoutePin;
        const run = engineRun({ parallelism: 4 });
        const group = submittedGroup({ parallelism: 2, workerroute: route });
        expect(runSettingsDraft(run, group)).toEqual({
            parallelism: 2,
            workerRoute: route,
            reviewerPicks: false,
            reviewerRoute: null,
            lightReviewerRoute: null,
            autonomous: false,
        });
    });

    it("seeds Approvals from the owning group over the run, and from the run before a dag", () => {
        const group = (autonomous: boolean) => submittedGroup({ autonomous });
        expect(runSettingsDraft(engineRun({ autonomous: false }), group(true)).autonomous).toBe(true);
        expect(runSettingsDraft(engineRun({ autonomous: true }), group(false)).autonomous).toBe(false);
        expect(runSettingsDraft(engineRun({ autonomous: true }), null).autonomous).toBe(true);
        expect(runSettingsDraft(engineRun(), null).autonomous).toBe(false);
    });
});

describe("runAutonomous", () => {
    // a child run carries its parent's dag oref; the parent's group says nothing about the child
    it("ignores a group another run owns", () => {
        const child = engineRun({ id: "r2", autonomous: false });
        expect(runAutonomous(child, submittedGroup({ autonomous: true }))).toBe(false);
    });

    it("reads the group alone when the caller has no run", () => {
        expect(runAutonomous(null, submittedGroup({ autonomous: true }))).toBe(true);
        expect(runAutonomous(null, null)).toBe(false);
    });
});

describe("draftIsDirty", () => {
    it("compares the effective values", () => {
        const base = {
            parallelism: 2,
            workerRoute: null,
            reviewerPicks: false,
            reviewerRoute: null,
            lightReviewerRoute: null,
            autonomous: false,
        };
        expect(draftIsDirty(base, { ...base })).toBe(false);
        expect(draftIsDirty(base, { ...base, parallelism: 3 })).toBe(true);
        expect(draftIsDirty(base, { ...base, workerRoute: { runtime: "pi" } as RoutePin })).toBe(true);
        expect(draftIsDirty(base, { ...base, autonomous: true })).toBe(true);
    });
});

describe("settingsPayload", () => {
    it("sends only the mutable settings, addressed to the run", () => {
        const draft = {
            parallelism: 3,
            workerRoute: { runtime: "pi" } as RoutePin,
            reviewerPicks: false,
            reviewerRoute: null,
            lightReviewerRoute: null,
            autonomous: false,
        };
        expect(settingsPayload("c1", "r1", draft, { ...draft, parallelism: 2 })).toEqual({
            channelid: "c1",
            runid: "r1",
            parallelism: 3,
            workerroute: { runtime: "pi" },
            reviewerpicks: false,
        });
    });

    it("sends the width only when the draft changes it", () => {
        const saved = {
            parallelism: 0,
            workerRoute: null,
            reviewerPicks: false,
            reviewerRoute: null,
            lightReviewerRoute: null,
            autonomous: false,
        };
        // a stored 0 means no width yet: the server refuses 0, so an Approvals-only save must leave it out
        const approvalsOnly = settingsPayload("c1", "r1", { ...saved, autonomous: true }, saved);
        expect(approvalsOnly).not.toHaveProperty("parallelism");
        expect(approvalsOnly.autonomous).toBe(true);
        expect(settingsPayload("c1", "r1", { ...saved, parallelism: 4 }, saved).parallelism).toBe(4);
    });

    it("sends Approvals only when the draft changes it", () => {
        const draft = {
            parallelism: 3,
            workerRoute: null,
            reviewerPicks: false,
            reviewerRoute: null,
            lightReviewerRoute: null,
            autonomous: true,
        };
        const off = { ...draft, autonomous: false };
        expect(settingsPayload("c1", "r1", draft, off).autonomous).toBe(true);
        expect(settingsPayload("c1", "r1", off, draft).autonomous).toBe(false);
        // a save about the other dials never writes back a value the palette may since have flipped
        expect(settingsPayload("c1", "r1", draft, draft)).not.toHaveProperty("autonomous");
    });
});

describe("settingsChangePayload and Approvals", () => {
    it("sends Approvals only when the change sets it", () => {
        const group = submittedGroup({ autonomous: true });
        expect(settingsChangePayload("c1", "r1", null, group, { parallelism: 4 })).not.toHaveProperty("autonomous");
        expect(settingsChangePayload("c1", "r1", null, group, { autonomous: false }).autonomous).toBe(false);
        expect(settingsChangePayload("c1", "r1", engineRun(), null, { autonomous: true }).autonomous).toBe(true);
    });

    it("sends the width only when the change sets it", () => {
        // the palette toggle over a run stored with no width yet: a 0 here would make the server refuse the save
        const palette = settingsChangePayload("c1", "r1", engineRun({ parallelism: 0 }), null, { autonomous: true });
        expect(palette).not.toHaveProperty("parallelism");
        expect(palette.autonomous).toBe(true);
        // the lead card's width control
        expect(settingsChangePayload("c1", "r1", null, submittedGroup(), { parallelism: 3 }).parallelism).toBe(3);
    });
});

describe("parallelismInvalid", () => {
    it("accepts 1 through the engine ceiling", () => {
        expect(parallelismInvalid(1)).toBe(false);
        expect(parallelismInvalid(8)).toBe(false);
    });

    it("rejects everything else, including a blank field", () => {
        expect(parallelismInvalid(0)).toBe(true);
        expect(parallelismInvalid(9)).toBe(true);
        expect(parallelismInvalid(2.5)).toBe(true);
        expect(parallelismInvalid(Number.NaN)).toBe(true);
    });
});

describe("runSettingsPanelState", () => {
    // a run that links a dag has mutable settings, but not from the launch snapshot: until the group
    // arrives the sheet cannot know what the scheduler is running at.
    it("waits while a linked group is being read", () => {
        expect(runSettingsPanelState(engineRun({ dagoref: "d1" }), null, "loading")).toEqual({ kind: "loading" });
    });

    // a failed read used to be classified as loading forever, which left the panel counting on a group
    // that would never arrive instead of saying so.
    it("states unavailability when the linked group could not be read", () => {
        expect(runSettingsPanelState(engineRun({ dagoref: "d1" }), null, "error")).toEqual({
            kind: "unavailable",
            reason: "error",
        });
    });

    it("states unavailability when the linked group is gone", () => {
        expect(runSettingsPanelState(engineRun({ dagoref: "d1" }), null, "missing")).toEqual({
            kind: "unavailable",
            reason: "missing",
        });
    });

    it("is editable once the linked group is here", () => {
        expect(runSettingsPanelState(engineRun({ dagoref: "d1" }), submittedGroup(), "ready")).toEqual({
            kind: "editable",
        });
    });

    it("treats a run with no dag as pre-submission, not as loading", () => {
        expect(runSettingsPanelState(engineRun(), null, "ready")).toEqual({ kind: "editable" });
    });

    it("still states unavailability for a missing run", () => {
        expect(runSettingsPanelState(null, null, "loading")).toEqual({ kind: "missing" });
    });
});

// The key the sheet re-seeds its draft on. It has to move for every mutable setting and stay put for
// everything else, or a live status tick wipes what the user typed.
describe("draftSeedKey", () => {
    it("changes on a route-only group update", () => {
        const linked = engineRun({ dagoref: "d1" });
        const before = draftSeedKey(linked, submittedGroup());
        const after = draftSeedKey(linked, submittedGroup({ workerroute: { runtime: "pi" } as RoutePin }));
        expect(after).not.toBe(before);
    });

    it("changes when Approvals flips, before a dag and after", () => {
        const linked = engineRun({ dagoref: "d1" });
        expect(draftSeedKey(linked, submittedGroup({ autonomous: true }))).not.toBe(
            draftSeedKey(linked, submittedGroup())
        );
        expect(draftSeedKey(engineRun({ autonomous: true }), null)).not.toBe(draftSeedKey(engineRun(), null));
    });

    it("changes on a pre-dag width or worker route", () => {
        const base = draftSeedKey(engineRun(), null);
        expect(draftSeedKey(engineRun({ parallelism: 6 }), null)).not.toBe(base);
        expect(draftSeedKey(engineRun({ workerroute: { runtime: "pi" } as RoutePin }), null)).not.toBe(base);
    });

    it("spells out every route's runtime and model", () => {
        const run = engineRun({ dagoref: "d1" });
        const group = submittedGroup({
            workerroute: { runtime: "pi", model: "m-work" } as RoutePin,
            reviewerroute: { runtime: "claude", model: "m-rev" } as RoutePin,
            lightreviewerroute: { runtime: "codex", model: "m-light" } as RoutePin,
        });
        expect(draftSeedKey(run, group)).toBe("2|pi|m-work|false|claude|m-rev|codex|m-light|false");
    });

    it("leaves a route's model blank when it names none, and every route blank when unset", () => {
        const run = engineRun({ dagoref: "d1" });
        const group = submittedGroup({ workerroute: { runtime: "pi" } as RoutePin });
        expect(draftSeedKey(run, group)).toBe("2|pi||false|||||false");
        expect(draftSeedKey(engineRun(), null)).toBe("0|||false|||||false");
    });

    it("ignores an update that leaves the effective settings alone", () => {
        const run = engineRun({ dagoref: "d1" });
        expect(draftSeedKey(run, submittedGroup({ status: "executing" }))).toBe(
            draftSeedKey(run, submittedGroup({ status: "done" }))
        );
    });
});

describe("effectiveRunConfig", () => {
    it("reads the launched facts from the run and the mutable dials from the draft", () => {
        const lead = { runtime: "claude", model: "opus" } as RoutePin;
        const worker = { runtime: "pi" } as RoutePin;
        const run = engineRun({ runtime: "claude", model: "opus", workerroute: lead });
        const got = effectiveRunConfig(run, {
            parallelism: 4,
            workerRoute: worker,
            reviewerPicks: false,
            reviewerRoute: null,
            lightReviewerRoute: null,
            autonomous: true,
        });
        expect(got).toEqual({
            shape: "orchestrator",
            parallelism: 4,
            leadRoute: { runtime: "claude", model: "opus" },
            workerRoute: worker,
            reviewerPicks: false,
            reviewerRoute: null,
            lightReviewerRoute: null,
            autonomous: true,
        });
    });
});

describe("engineDefaultsPatch", () => {
    // save-as-project-defaults copies the whole effective configuration, or the "default" is a run the
    // user never had. It must not disturb the sections it does not own.
    it("copies every effective setting onto the existing override", () => {
        const existing = { principles: { disabled: ["p1"] } } as ProfileOverride;
        const config = {
            shape: "orchestrator",
            parallelism: 5,
            leadRoute: { runtime: "claude", model: "opus" } as RoutePin,
            workerRoute: { runtime: "pi" } as RoutePin,
            reviewerPicks: false,
            reviewerRoute: null,
            lightReviewerRoute: null,
            autonomous: true,
        };
        expect(engineDefaultsPatch(existing, config)).toEqual({
            principles: { disabled: ["p1"] },
            defaultmode: "orchestrator",
            parallelism: 5,
            route: { runtime: "claude", model: "opus" },
            workerroute: { runtime: "pi" },
            autonomous: true,
        });
    });

    // an Ask me run saved over an autonomous default must launch the next run asking
    it("writes Approvals as a stated value either way", () => {
        const config = {
            shape: "orchestrator",
            parallelism: 2,
            leadRoute: null,
            workerRoute: null,
            reviewerPicks: false,
            reviewerRoute: null,
            lightReviewerRoute: null,
            autonomous: false,
        };
        expect(engineDefaultsPatch({ autonomous: true } as ProfileOverride, config).autonomous).toBe(false);
    });

    it("clears the routes when the run inherits them", () => {
        const existing = { workerroute: { runtime: "pi" } } as ProfileOverride;
        const patched = engineDefaultsPatch(existing, {
            shape: "pipeline",
            parallelism: 2,
            leadRoute: null,
            workerRoute: null,
            reviewerPicks: false,
            reviewerRoute: null,
            lightReviewerRoute: null,
            autonomous: false,
        });
        expect(patched.route).toBeUndefined();
        expect(patched.workerroute).toBeUndefined();
        expect(patched.defaultmode).toBe("pipeline");
    });
});

describe("the Light reviewers route in the sheet's draft", () => {
    const LIGHT = { runtime: "claude", model: "haiku" } as RoutePin;
    const DRAFT = runSettingsDraft(engineRun({ parallelism: 3 }), null);

    it("seeds from the group once a dag exists, else from the run, and null without one", () => {
        expect(runSettingsDraft(engineRun(), submittedGroup({ lightreviewerroute: LIGHT })).lightReviewerRoute).toEqual(
            LIGHT
        );
        expect(runSettingsDraft(engineRun({ lightreviewerroute: LIGHT }), null).lightReviewerRoute).toEqual(LIGHT);
        expect(runSettingsDraft(engineRun(), null).lightReviewerRoute).toBeNull();
    });

    it("is dirty and re-seeds on a change", () => {
        expect(draftIsDirty(DRAFT, { ...DRAFT, lightReviewerRoute: LIGHT })).toBe(true);
        const run = engineRun({ dagoref: "d1" });
        expect(draftSeedKey(run, submittedGroup({ lightreviewerroute: LIGHT }))).not.toBe(
            draftSeedKey(run, submittedGroup())
        );
    });

    // the server applies the route as sent, so the default goes out as an absent field
    it("carries a set route in the payload, and leaves it out for the default", () => {
        expect(settingsPayload("c1", "r1", { ...DRAFT, lightReviewerRoute: LIGHT }, DRAFT).lightreviewerroute).toEqual(
            LIGHT
        );
        expect(settingsPayload("c1", "r1", DRAFT, DRAFT)).not.toHaveProperty("lightreviewerroute");
        const run = engineRun({ lightreviewerroute: LIGHT });
        expect(settingsChangePayload("c1", "r1", run, null, { parallelism: 4 }).lightreviewerroute).toEqual(LIGHT);
    });

    it("saves it as a project default", () => {
        const draft = { ...DRAFT, lightReviewerRoute: LIGHT };
        expect(engineDefaultsPatch({}, effectiveRunConfig(engineRun(), draft)).lightreviewerroute).toEqual(LIGHT);
        const cleared = engineDefaultsPatch({ lightreviewerroute: LIGHT }, effectiveRunConfig(engineRun(), DRAFT));
        expect(cleared.lightreviewerroute).toBeUndefined();
    });
});

describe("approvalsNoteKind", () => {
    const asking = { ...runSettingsDraft(engineRun(), null), autonomous: false };
    const autonomous = { ...asking, autonomous: true };
    const waiting = { header: "Plan review", lead: true };

    it("is on when approvals turn on and a question waits", () => {
        expect(approvalsNoteKind(autonomous, asking, waiting)).toBe("on");
    });
    it("is none when approvals turn on and nothing waits", () => {
        expect(approvalsNoteKind(autonomous, asking, null)).toBe("none");
        expect(approvalsNoteKind(autonomous, asking, undefined)).toBe("none");
    });
    it("is off when approvals turn off, waiting or not", () => {
        expect(approvalsNoteKind(asking, autonomous, null)).toBe("off");
        expect(approvalsNoteKind(asking, autonomous, waiting)).toBe("off");
    });
    it("is none when approvals are unchanged", () => {
        expect(approvalsNoteKind(asking, asking, waiting)).toBe("none");
        expect(approvalsNoteKind(autonomous, autonomous, waiting)).toBe("none");
    });
});

describe("savedNotice", () => {
    const asking = { ...runSettingsDraft(engineRun(), null), autonomous: false };
    const autonomous = { ...asking, autonomous: true };

    it("says the run is autonomous when approvals turn on", () => {
        expect(savedNotice(autonomous, asking)).toBe("Saved. The run is autonomous from now on.");
    });
    it("says the lead asks when approvals turn off", () => {
        expect(savedNotice(asking, autonomous)).toBe("Saved. The lead asks you from its next decision.");
    });
    it("says future dispatches when approvals are untouched", () => {
        expect(savedNotice({ ...asking, parallelism: 5 }, asking)).toBe("Saved. Applies to future dispatches.");
    });
});

describe("runSettingsStatus", () => {
    const base = { error: null, invalid: false, dirty: false, notice: null, baselineWidth: 3 };

    it("is none with nothing to say", () => {
        expect(runSettingsStatus(base)).toEqual({ kind: "none", text: "No changes" });
    });
    it("is the saved notice once the draft is clean", () => {
        expect(runSettingsStatus({ ...base, notice: "Saved. Applies to future dispatches." })).toEqual({
            kind: "saved",
            text: "Saved. Applies to future dispatches.",
        });
    });
    it("is unsaved while dirty, even with a notice", () => {
        expect(runSettingsStatus({ ...base, dirty: true, notice: "Saved." })).toEqual({
            kind: "unsaved",
            text: "Unsaved changes",
        });
    });
    it("is the invalid width copy, naming the baseline width and the maximum", () => {
        expect(runSettingsStatus({ ...base, dirty: true, invalid: true, baselineWidth: 2 })).toEqual({
            kind: "error",
            text: `Enter a whole number from 1 through ${MAX_PARALLELISM}. The scheduler is still running at 2.`,
        });
    });
    it("is the save's error above everything", () => {
        expect(runSettingsStatus({ ...base, error: "refused", dirty: true, invalid: true, notice: "Saved." })).toEqual({
            kind: "error",
            text: "refused",
        });
    });
});

describe("stepParallelism", () => {
    it("lands an unset width on the default, whichever way it steps", () => {
        expect(stepParallelism(0, 1)).toBe(DEFAULT_PARALLELISM);
        expect(stepParallelism(0, -1)).toBe(DEFAULT_PARALLELISM);
    });
    it("clamps at both ends", () => {
        expect(stepParallelism(1, -1)).toBe(1);
        expect(stepParallelism(MAX_PARALLELISM, 1)).toBe(MAX_PARALLELISM);
    });
    it("steps by the delta inside the range", () => {
        expect(stepParallelism(4, 1)).toBe(5);
        expect(stepParallelism(4, -1)).toBe(3);
    });
});

describe("reviewer settings", () => {
    const WORKER = { runtime: "pi", model: "gpt" } as RoutePin;
    const REVIEWER = { runtime: "claude", model: "opus" } as RoutePin;

    function engineRun(over: Partial<Run> = {}): Run {
        return {
            oid: "r1",
            version: 1,
            id: "r1",
            goal: "ship it",
            runtime: "claude",
            mode: "orchestrator",
            orchestration: "engine",
            status: "executing",
            phases: [],
            workspaceid: "ws",
            projectpath: "/repo",
            createdts: 1,
            meta: {},
            ...over,
        } as Run;
    }

    function group(over: Partial<TaskGroup> = {}): TaskGroup {
        return {
            oid: "d1",
            version: 1,
            id: "d1",
            runid: "r1",
            channelid: "c1",
            parallelism: 2,
            tasks: [],
            status: "running",
            failures: 0,
            createdts: 1,
            updatedts: 1,
            ...over,
        } as TaskGroup;
    }

    const DRAFT: RunSettingsDraft = {
        parallelism: 3,
        workerRoute: null,
        reviewerPicks: false,
        reviewerRoute: null,
        lightReviewerRoute: null,
        autonomous: false,
    };

    describe("settingsPayload for each workers choice", () => {
        it("sends Same as lead as no route and reviewerpicks false", () => {
            expect(settingsPayload("c1", "r1", withWorkers(DRAFT, null), DRAFT)).toEqual({
                channelid: "c1",
                runid: "r1",
                reviewerpicks: false,
            });
        });

        it("sends a route and clears Reviewer picks", () => {
            const draft = withWorkers({ ...DRAFT, reviewerPicks: true }, WORKER);
            expect(settingsPayload("c1", "r1", draft, DRAFT)).toEqual({
                channelid: "c1",
                runid: "r1",
                workerroute: WORKER,
                reviewerpicks: false,
            });
        });

        it("sends Reviewer picks with no route", () => {
            const draft = withWorkers({ ...DRAFT, workerRoute: WORKER }, "picks");
            expect(settingsPayload("c1", "r1", draft, DRAFT)).toEqual({
                channelid: "c1",
                runid: "r1",
                reviewerpicks: true,
            });
        });

        it("carries the reviewer route beside the workers setting", () => {
            expect(
                settingsPayload("c1", "r1", { ...DRAFT, reviewerPicks: true, reviewerRoute: REVIEWER }, DRAFT)
            ).toEqual({
                channelid: "c1",
                runid: "r1",
                reviewerpicks: true,
                reviewerroute: REVIEWER,
            });
        });
    });

    // SetRunSettings applies every field, so the lead card's width control must resend the rest as they stand
    describe("settingsChangePayload", () => {
        it("keeps the group's worker route and reviewer route once a dag exists", () => {
            const g = group({ workerroute: WORKER, reviewerroute: REVIEWER });
            expect(settingsChangePayload("c1", "r1", null, g, { parallelism: 5 })).toEqual({
                channelid: "c1",
                runid: "r1",
                parallelism: 5,
                workerroute: WORKER,
                reviewerpicks: false,
                reviewerroute: REVIEWER,
            });
        });

        it("keeps the group's Reviewer picks, not the run's launch snapshot", () => {
            const run = engineRun({ workerroute: WORKER, parallelism: 4 });
            expect(settingsChangePayload("c1", "r1", run, group({ reviewerpicks: true }), { parallelism: 1 })).toEqual({
                channelid: "c1",
                runid: "r1",
                parallelism: 1,
                reviewerpicks: true,
            });
        });

        it("reads the run before a dag exists", () => {
            const run = engineRun({ parallelism: 4, reviewerpicks: true, reviewerroute: REVIEWER });
            expect(settingsChangePayload("c1", "r1", run, null, { parallelism: 6 })).toEqual({
                channelid: "c1",
                runid: "r1",
                parallelism: 6,
                reviewerpicks: true,
                reviewerroute: REVIEWER,
            });
            const routed = engineRun({ parallelism: 4, workerroute: WORKER });
            expect(settingsChangePayload("c1", "r1", routed, null, { parallelism: 2 }).workerroute).toEqual(WORKER);
        });
    });

    describe("the reviewer settings in the sheet's draft", () => {
        it("seeds from the group once a dag exists, else from the run", () => {
            expect(runSettingsDraft(engineRun(), group({ reviewerpicks: true, reviewerroute: REVIEWER }))).toEqual({
                parallelism: 2,
                workerRoute: null,
                reviewerPicks: true,
                reviewerRoute: REVIEWER,
                lightReviewerRoute: null,
                autonomous: false,
            });
            expect(runSettingsDraft(engineRun({ reviewerroute: REVIEWER }), null)).toEqual({
                parallelism: 0,
                workerRoute: null,
                reviewerPicks: false,
                reviewerRoute: REVIEWER,
                lightReviewerRoute: null,
                autonomous: false,
            });
        });

        it("is dirty and re-seeds on a picks or reviewer route change", () => {
            expect(draftIsDirty(DRAFT, { ...DRAFT, reviewerPicks: true })).toBe(true);
            expect(draftIsDirty(DRAFT, { ...DRAFT, reviewerRoute: REVIEWER })).toBe(true);
            expect(draftIsDirty(DRAFT, { ...DRAFT })).toBe(false);
            const run = engineRun({ dagoref: "d1" });
            const base = draftSeedKey(run, group());
            expect(draftSeedKey(run, group({ reviewerpicks: true }))).not.toBe(base);
            expect(draftSeedKey(run, group({ reviewerroute: REVIEWER }))).not.toBe(base);
        });

        it("prints Reviewer picks and a set reviewer route on the config line", () => {
            const line = configLine(engineRun(), { ...DRAFT, reviewerPicks: true, reviewerRoute: REVIEWER }, false);
            expect(line).toContain("workers reviewer picks");
            expect(line).toContain("reviewers claude · opus");
            expect(configLine(engineRun(), DRAFT, false)).not.toContain("reviewers");
        });

        it("saves Reviewer picks and the reviewer route as project defaults", () => {
            const draft = { ...DRAFT, reviewerPicks: true, reviewerRoute: REVIEWER };
            const patched = engineDefaultsPatch({ workerroute: WORKER }, effectiveRunConfig(engineRun(), draft));
            expect(patched.reviewerpicks).toBe(true);
            expect(patched.workerroute).toBeUndefined();
            expect(patched.reviewerroute).toEqual(REVIEWER);
            const cleared = engineDefaultsPatch(
                { reviewerpicks: true, reviewerroute: REVIEWER },
                effectiveRunConfig(engineRun(), DRAFT)
            );
            expect(cleared.reviewerpicks).toBeUndefined();
            expect(cleared.reviewerroute).toBeUndefined();
        });
    });
});
