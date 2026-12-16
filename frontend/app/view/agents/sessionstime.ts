// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Pure time labels for the Sessions surface: when a session started, when an event happened, how long it ran.
// No React.

import { formatAgeShort } from "./agentsviewmodel";
import { fmtClock } from "./runcompletion";

// "Oct 23", with the year when it is not this year: "Oct 23 2025"
function dayLabel(ts: number, now: number): string {
    const d = new Date(ts);
    const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    return d.getFullYear() === new Date(now).getFullYear() ? day : `${day} ${d.getFullYear()}`;
}

// "Oct 23 09:13"
export function startedLabel(ts: number, now: number): string {
    return `${dayLabel(ts, now)} ${fmtClock(ts)}`;
}

// the clock alone for today, else the date before it
function clockOrDated(ts: number, now: number, clock: string): string {
    return new Date(ts).toDateString() === new Date(now).toDateString() ? clock : `${dayLabel(ts, now)} ${clock}`;
}

export function eventTime(ts: number, now: number): string {
    return clockOrDated(ts, now, fmtClock(ts));
}

// eventTime to the second, 24-hour whatever the locale
export function eventTimeSecs(ts: number, now: number): string {
    const clock = new Date(ts).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
    });
    return clockOrDated(ts, now, clock);
}

const CLOCK_CHARS = "03:00".length;
export const CLOCK_SECS_CHARS = "03:00:00".length;

// a column of eventTimes: the characters its longest needs once one carries a date, null while each is a clock alone.
// A column of eventTimeSecs passes CLOCK_SECS_CHARS, its clock's own length
export function datedChars(times: string[], clockChars = CLOCK_CHARS): number | null {
    const longest = Math.max(0, ...times.map((t) => t.length));
    return longest > clockChars ? longest : null;
}

export function ranLabel(ms: number): string {
    return ms > 0 ? `ran ${formatAgeShort(ms)}` : "";
}
