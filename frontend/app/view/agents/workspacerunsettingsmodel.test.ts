// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { RunSettingsDraft } from "@/app/view/jarvis/runsettings";
import { describe, expect, it } from "vitest";
import { carriesForward, flashKeys, linkedGroupRead } from "./workspacerunsettingsmodel";

const run = (over: Partial<Run>) => ({ oid: "r1", id: "r1", mode: "orchestrator", ...over }) as Run;
const group = { oid: "d1" } as TaskGroup;

describe("linkedGroupRead", () => {
    it.each([
        { name: "still loading", loading: true, group: null, errored: false, want: "loading" },
        { name: "arrived", loading: false, group, errored: false, want: "ready" },
        { name: "failed read", loading: false, group: null, errored: true, want: "error" },
        { name: "loaded and absent", loading: false, group: null, errored: false, want: "missing" },
    ])("$name reads $want", ({ loading, group, errored, want }) => {
        expect(linkedGroupRead(loading, group, errored)).toBe(want);
    });
});

describe("carriesForward", () => {
    it.each([
        { name: "a done orchestrator", run: run({ status: "done" }), state: "readonly", want: true },
        { name: "a cancelled orchestrator", run: run({ status: "cancelled" }), state: "readonly", want: false },
        { name: "a done quick run", run: run({ status: "done", mode: "quick" }), state: "readonly", want: false },
        { name: "a done run whose plan is gone", run: run({ status: "done" }), state: "unavailable", want: false },
        { name: "a live run with dials", run: run({ status: "executing" }), state: "editable", want: false },
    ])("$name: $want", ({ run, state, want }) => {
        expect(carriesForward(run, { kind: state } as never)).toBe(want);
    });
});

describe("flashKeys", () => {
    const draft: RunSettingsDraft = {
        parallelism: 2,
        workerRoute: null,
        reviewerPicks: false,
        reviewerRoute: null,
        lightReviewerRoute: null,
        autonomous: false,
    };

    it.each([
        { name: "parallelism", next: { parallelism: 3 }, changed: ["parallelism"] },
        { name: "worker route", next: { workerRoute: { runtime: "pi" } }, changed: ["workers"] },
        { name: "reviewer picks", next: { reviewerPicks: true }, changed: ["workers"] },
        { name: "reviewer route", next: { reviewerRoute: { runtime: "pi", model: "m" } }, changed: ["reviewers"] },
        { name: "light reviewer route", next: { lightReviewerRoute: { runtime: "claude" } }, changed: ["light"] },
        { name: "approvals", next: { autonomous: true }, changed: ["approvals"] },
    ])("a changed $name moves only its own key", ({ next, changed }) => {
        const before = flashKeys(draft);
        const after = flashKeys({ ...draft, ...next });
        const moved = Object.keys(before).filter(
            (k) => !Object.is(before[k as keyof typeof before], after[k as keyof typeof after])
        );
        expect(moved).toEqual(changed);
    });
});
