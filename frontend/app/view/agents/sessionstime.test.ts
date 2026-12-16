// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { CLOCK_SECS_CHARS, datedChars, eventTime, eventTimeSecs, ranLabel, startedLabel } from "./sessionstime";

const NOW = new Date(2026, 10, 4, 15, 30).getTime();

describe("sessionstime", () => {
    it("startedLabel same year and other year", () => {
        expect(startedLabel(new Date(2026, 9, 23, 9, 13).getTime(), NOW)).toBe("Oct 23 09:13");
        expect(startedLabel(new Date(2025, 9, 23, 21, 5).getTime(), NOW)).toBe("Oct 23 2025 21:05");
    });

    it("eventTime today vs another day", () => {
        expect(eventTime(new Date(2026, 10, 4, 9, 13).getTime(), NOW)).toBe("09:13");
        expect(eventTime(new Date(2026, 10, 3, 23, 59).getTime(), NOW)).toBe("Nov 3 23:59");
        expect(eventTime(new Date(2025, 10, 4, 9, 13).getTime(), NOW)).toBe("Nov 4 2025 09:13");
    });

    it.each([
        ["midnight today", new Date(2026, 10, 4, 0, 0, 5), "00:00:05"],
        ["a single-digit hour today", new Date(2026, 10, 4, 9, 4, 42), "09:04:42"],
        ["late today", new Date(2026, 10, 4, 23, 59, 59), "23:59:59"],
        ["yesterday", new Date(2026, 10, 3, 23, 59, 59), "Nov 3 23:59:59"],
        ["tomorrow", new Date(2026, 10, 5, 0, 0, 5), "Nov 5 00:00:05"],
        ["another year", new Date(2025, 10, 4, 9, 4, 42), "Nov 4 2025 09:04:42"],
    ])("eventTimeSecs: %s", (_, at, want) => {
        expect(eventTimeSecs(at.getTime(), NOW)).toBe(want);
    });

    it("datedChars is the longest time's length once one carries a date, else null", () => {
        expect(datedChars(["09:13", "23:59"])).toBeNull();
        expect(datedChars([])).toBeNull();
        expect(datedChars(["09:13", "Nov 13 23:59", "Nov 3 08:00"])).toBe(12);
        expect(datedChars(["09:04:42", "23:59:59"], CLOCK_SECS_CHARS)).toBeNull();
        expect(datedChars(["09:04:42", "Nov 3 23:59:59"], CLOCK_SECS_CHARS)).toBe(14);
    });

    it("ranLabel", () => {
        expect(ranLabel(3 * 3_600_000)).toBe("ran 3h");
        expect(ranLabel(23 * 60_000)).toBe("ran 23m");
        expect(ranLabel(30_000)).toBe("ran <1m");
        expect(ranLabel(0)).toBe("");
    });
});
