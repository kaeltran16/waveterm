// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { morphTransition } from "@/app/element/motiontokens";
import { describe, expect, it } from "vitest";
import { morphHoldMs } from "./cockpitthumbnailmodel";

const TILE = { left: "calc(0%)", top: "calc(0%)", width: "calc(50% - 4px)", height: "calc(100% - 8px)" };
const BOARD = { left: 0, top: 0, width: "100%", height: "100%" };

describe("morphHoldMs", () => {
    it("lets go at once when the tile already draws the box it returns to", () => {
        expect(morphHoldMs({ ...TILE }, TILE)).toBe(0);
    });

    it("holds past the morph's end when the box moves, in case its transitionend never comes", () => {
        expect(morphHoldMs(BOARD, TILE)).toBeGreaterThan(morphTransition.duration * 1000);
    });
});
