// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { NAV_LABELLED_HEIGHT_PX, NAV_NARROW_WINDOW_PX, navRailCollapsed } from "./navrailwidth";

// a 1000x700 window leaves the rail 700 less the 46px app bar and the 28px hints footer
const RAIL_AT_700 = 626;
const RAIL_AT_1080 = 1006;

describe("navRailCollapsed", () => {
    it.each([
        ["a roomy window stays wide", 1920, RAIL_AT_1080, false],
        ["the width threshold stays wide", NAV_NARROW_WINDOW_PX, RAIL_AT_1080, false],
        ["below the width threshold collapses", NAV_NARROW_WINDOW_PX - 1, RAIL_AT_1080, true],
        ["a narrow window collapses", 720, RAIL_AT_1080, true],
        ["the rail a 1000x700 window leaves collapses", 1000, RAIL_AT_700, true],
        ["a rail that just fits the labelled items stays wide", 1000, NAV_LABELLED_HEIGHT_PX, false],
        ["a rail a pixel short of the labelled items collapses", 1000, NAV_LABELLED_HEIGHT_PX - 1, true],
        // 0 is the unmeasured first frame, not the smallest possible window
        ["an unmeasured window stays wide", 0, 0, false],
        ["an unmeasured rail on a wide window stays wide", 1920, 0, false],
    ])("%s", (_name, width, height, collapsed) => {
        expect(navRailCollapsed(width, height)).toBe(collapsed);
    });
});
