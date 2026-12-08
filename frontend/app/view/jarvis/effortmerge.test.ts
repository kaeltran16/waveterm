// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { mergeNotice } from "./effortmerge";

describe("mergeNotice", () => {
    it.each<[string, RunLand | null, string]>([
        ["landed", { state: "landed", commit: "abc1234" } as RunLand, "Merged · Arc backlog"],
        [
            "held",
            { state: "held", reason: "main has uncommitted changes" } as RunLand,
            "Merge held · main has uncommitted changes",
        ],
        ["held without a reason", { state: "held" } as RunLand, "Merge held"],
        ["no result", null, "Merge held"],
    ])("%s", (_name, result, notice) => {
        expect(mergeNotice(result, "Arc backlog")).toBe(notice);
    });
});
