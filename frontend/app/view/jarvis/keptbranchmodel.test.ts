// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { keptBranchView } from "./keptbranchmodel";

const effort = (over: Partial<Effort>): Effort => ({ oid: "e1", title: "Arc backlog", chunks: [], ...over }) as Effort;
const kept = (merge?: RunLand): EffortKeptBranch => ({
    branch: "wave/init-7c2e91ab",
    worktree: "C:/wt/init-7c2e91ab",
    keptts: 1,
    merge,
});

describe("keptBranchView", () => {
    // an initiative saved before the field, and one whose branch merged
    it("is null with no kept branch", () => {
        expect(keptBranchView(effort({}))).toBeNull();
    });

    it.each<[string, RunLand | undefined, string | null]>([
        ["never merged", undefined, null],
        [
            "held",
            { state: "held", reason: "main has uncommitted changes" } as RunLand,
            "Merge held: main has uncommitted changes",
        ],
        ["held without a reason", { state: "held" } as RunLand, "Merge held"],
    ])("names the branch and where it is, %s", (_name, merge, hold) => {
        expect(keptBranchView(effort({ keptbranch: kept(merge) }))).toEqual({
            text: "Branch kept, not merged",
            branch: "wave/init-7c2e91ab",
            where: "C:/wt/init-7c2e91ab",
            hold,
        });
    });

    // a conductor handed off on main again leaves the kept branch unmerged
    it("shows beside a conductor", () => {
        const e = effort({ autonomy: { state: "auto", landing: "main" } as EffortAutonomy, keptbranch: kept() });
        expect(keptBranchView(e)?.branch).toBe("wave/init-7c2e91ab");
    });
});
