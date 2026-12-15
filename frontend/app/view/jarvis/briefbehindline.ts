// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Hub's Behind you line and its History popover: what finished and moved since you last looked, then the
// rest of the 7-day window. Pure: no React.

import { fmtClock } from "@/app/view/agents/runcompletion";
import { eventTime } from "@/app/view/agents/sessionstime";
import { queueKindLabel, SEVEN_DAYS_MS, type DeltaRow, type QueueRow, type ShippedRow } from "./briefingmodel";
import { behindGroups, sinceLabel, type BehindContext, type BriefLine, type LineTarget } from "./briefrows";

// A History line's age is its time: under a day's heading its clock, in the since list, which spans days, its date too
// when it is not today's. Its state is "unverified" or "".
export type BehindLineModel = {
    since: string;
    finished: number;
    unverified: number;
    moved: number;
    latest: { time: string; title: string; target: LineTarget } | null;
    today: number;
    week: number;
    // a run is in exactly one of the three, so a day counts only the runs from before the cursor
    history: {
        since: BriefLine[];
        earlierToday: BriefLine[];
        days: { label: string; n: number; lines: BriefLine[] }[];
    };
};

type Dated = { ts: number; line: BriefLine };

const EFFORT_PREFIX = "effort:";

const pad = (n: number) => String(n).padStart(2, "0");
const monthDay = (ts: number) => {
    const d = new Date(ts);
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const newestFirst = (a: { ts: number }, b: { ts: number }) => b.ts - a.ts;
const linesOf = (dated: Dated[]) => dated.map((d) => d.line);
const orefOf = (line: BriefLine) => (line.target != null && "oref" in line.target ? line.target.oref : "");

// the initiative an event moved: its own, or the one its run works on
function movedEffort(row: DeltaRow): string | null {
    if (row.oref?.startsWith(EFFORT_PREFIX)) {
        return row.oref;
    }
    return row.effortOid ? EFFORT_PREFIX + row.effortOid : null;
}

export function behindLine(input: {
    delta: DeltaRow[];
    shipped: ShippedRow[];
    queue: QueueRow[];
    cursorTs: number;
    now: number;
    context: BehindContext;
    firstVisit: boolean;
}): BehindLineModel {
    const { cursorTs, now, context } = input;
    const midnight = new Date(now).setHours(0, 0, 0, 0);
    const unverified = input.queue.filter((q) => queueKindLabel(q) === "unverified");
    const unverifiedRuns = new Set(unverified.map((q) => "run:" + q.runId));

    const dated = (line: BriefLine, ts: number): Dated => {
        const flagged = unverifiedRuns.has(orefOf(line));
        return {
            ts,
            line: {
                ...line,
                age: ts >= cursorTs ? eventTime(ts, now) : fmtClock(ts),
                state: flagged ? "unverified" : "",
                stateTone: flagged ? "asking" : "muted",
            },
        };
    };

    const delta = input.delta.filter((r) => r.ts >= cursorTs).sort(newestFirst);
    // one group for the whole delta: behindGroups digests per group, and History lists an initiative once
    const deltaLines = behindGroups([{ label: "Today", rows: delta }], [], now, context)[0].lines.map((line) => {
        const effort = orefOf(line).startsWith(EFFORT_PREFIX) ? orefOf(line) : null;
        const newest = delta.find((r) => (effort != null ? movedEffort(r) === effort : "behind:" + r.key === line.id));
        return { digest: effort != null, ...dated(line, newest!.ts) };
    });

    const week = input.shipped.filter((s) => s.completedTs >= now - SEVEN_DAYS_MS);
    const runs = (behindGroups([], week, now, context)[0]?.lines ?? [])
        .map((line, i) => dated(line, week[i].completedTs))
        .sort(newestFirst);
    const runsSince = runs.filter((r) => r.ts >= cursorTs);
    const runsBefore = runs.filter((r) => r.ts < cursorTs);

    const digests = deltaLines.filter((d) => d.digest);
    const rest = [...runsSince, ...deltaLines.filter((d) => !d.digest)];
    // one newest-first list, so a run sits beside the initiative move it made
    const sinceLines = [...rest, ...digests].sort(newestFirst);
    const latest = sinceLines[0];

    const byDay = new Map<string, BriefLine[]>();
    for (const r of runsBefore.filter((r) => r.ts < midnight)) {
        const label = monthDay(r.ts);
        byDay.set(label, [...(byDay.get(label) ?? []), r.line]);
    }

    return {
        since: sinceLabel(cursorTs, now, input.firstVisit),
        finished: runsSince.length,
        unverified: unverified.length,
        moved: new Set(delta.map(movedEffort).filter((e) => e != null)).size,
        latest:
            latest != null
                ? { time: eventTime(latest.ts, now), title: latest.line.title, target: latest.line.target }
                : null,
        today: runs.filter((r) => r.ts >= midnight).length,
        week: runs.length,
        history: {
            since: linesOf(sinceLines),
            earlierToday: linesOf(runsBefore.filter((r) => r.ts >= midnight)),
            days: [...byDay].map(([label, lines]) => ({ label, n: lines.length, lines })),
        },
    };
}
