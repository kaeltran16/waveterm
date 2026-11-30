// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { loadedTabIds } from "./loadedtabsmodel";

const seed = (boot: string[], seeded: string[]) => ({ bootTabIds: new Set(boot), seededTabIds: new Set(seeded) });

describe("loadedTabIds", () => {
    it.each([
        {
            name: "keeps seeded tabs in workspace order and skips the boot tabs the seed left out",
            ws: ["c", "a", "b"],
            seed: seed(["a", "b", "c"], ["b", "c"]),
            joined: [],
            want: ["c", "b"],
        },
        {
            name: "includes a tab created after boot",
            ws: ["a", "new", "b"],
            seed: seed(["a", "b"], ["a"]),
            joined: [],
            want: ["a", "new"],
        },
        {
            name: "includes a joined tab",
            ws: ["a", "b", "c"],
            seed: seed(["a", "b", "c"], ["a"]),
            joined: ["c"],
            want: ["a", "c"],
        },
        {
            name: "drops seeded and joined ids that left the workspace",
            ws: ["b"],
            seed: seed(["a", "b", "c"], ["a", "b"]),
            joined: ["c"],
            want: ["b"],
        },
        {
            name: "before the seed lands only joined tabs load",
            ws: ["a", "b"],
            seed: null,
            joined: ["b"],
            want: ["b"],
        },
    ])("$name", ({ ws, seed, joined, want }) => {
        expect(loadedTabIds(ws, seed, new Set(joined))).toEqual(want);
    });
});
