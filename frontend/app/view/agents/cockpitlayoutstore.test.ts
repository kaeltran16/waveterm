// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { beforeEach, describe, expect, it } from "vitest";
import type { Layout } from "./cockpitlayoutmodel";
import { cockpitLayoutsAtom, currentLayout, resetLayout, setLayout } from "./cockpitlayoutstore";

// WIDE 6's seed with slots 0 and 1 traded
const CUSTOM: Layout = {
    0: { x: 1, y: 0, w: 1, h: 2 },
    1: { x: 0, y: 0, w: 1, h: 2 },
    2: { x: 2, y: 0, w: 1, h: 2 },
    3: { x: 0, y: 2, w: 1, h: 2 },
    4: { x: 1, y: 2, w: 1, h: 2 },
    5: { x: 2, y: 2, w: 1, h: 2 },
};

beforeEach(() => globalStore.set(cockpitLayoutsAtom, {}));

describe("the Cockpit layout store", () => {
    it("falls back to the count's seed", () => {
        expect(currentLayout(5, false)[0]).toEqual({ x: 0, y: 0, w: 1, h: 2 });
    });

    it("remembers a layout for its count and orientation only", () => {
        setLayout(6, false, CUSTOM);
        expect(currentLayout(6, false)).toEqual(CUSTOM);
        // NARROW 6 seeds slot 0 across two columns of the top row
        expect(currentLayout(6, true)[0]).toEqual({ x: 0, y: 0, w: 2, h: 1 });
        expect(currentLayout(5, false)[0]).toEqual({ x: 0, y: 0, w: 1, h: 2 });
    });

    it("reset drops the remembered layout, back to the seed", () => {
        setLayout(6, false, CUSTOM);
        setLayout(6, true, CUSTOM);
        resetLayout(6, false);
        expect(currentLayout(6, false)[0]).toEqual({ x: 0, y: 0, w: 1, h: 2 });
        expect(currentLayout(6, true)).toEqual(CUSTOM);
    });
});
