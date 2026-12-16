// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure view derivations for a run's evidence: duration, size and clock formatting, verification counts and
// whether the evidence still needs sealing. No React, no jotai — unit-tested in runcompletion.test.ts.

const pad2 = (n: number) => String(n).padStart(2, "0");

// under a second reads "<1s" before rounding, or 500-999 ms would read "1s"; past an hour the seconds drop, past a day
// the minutes
export function fmtDuration(ms: number): string {
    if (ms > 0 && ms < 1000) {
        return "<1s";
    }
    const s = Math.max(0, Math.round(ms / 1000));
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    const d = Math.floor(h / 24);
    if (d > 0) {
        return `${d}d ${h % 24}h`;
    }
    if (h > 0) {
        return `${h}h ${pad2(m % 60)}m`;
    }
    if (m > 0) {
        return `${m}m ${pad2(s % 60)}s`;
    }
    return `${s}s`;
}

const MINUTE_MS = 60_000;
const HOUR_MINUTES = 60;

// a countdown: minutes rounded up, so it reaches "<1m" only in its last minute; from an hour on, in fmtDuration's grain
export function formatLeft(ms: number): string {
    if (ms < MINUTE_MS) {
        return "<1m left";
    }
    const min = Math.ceil(ms / MINUTE_MS);
    return min < HOUR_MINUTES ? `${min}m left` : `${fmtDuration(min * MINUTE_MS)} left`;
}

export function fmtBytes(n: number): string {
    if (n < 1024) {
        return `${n} B`;
    }
    if (n < 1024 * 1024) {
        return `${Math.round(n / 1024)} KB`;
    }
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// memory figures: fmtBytes stops at MB, and a free/needed pair reads best in one unit
export function fmtGB(bytes: number): string {
    return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

// the figures a memory hold or pause shows, the run sheet's row and the final stage's step alike
export function memoryFigures(free: number, need: number): string {
    return `${fmtGB(free)} free, ${fmtGB(need)} needed`;
}

// millicores as cores to one decimal, a whole number without its ".0", and "core" at exactly 1
export function fmtCores(millicores: number): string {
    const n = Math.round(millicores / 100) / 10;
    return `${n} ${n === 1 ? "core" : "cores"}`;
}

// the figures a CPU hold shows, in the memory figures' form
export function cpuFigures(free: number, need: number): string {
    return `${fmtCores(free)} free, ${fmtCores(need)} needed`;
}

// a gate hold's figures as its memory-held detail carries them; resource "cpu" is a hold on cores, else on memory
export type GateHold = {
    free?: number;
    need?: number;
    resource?: string;
    freemillicores?: number;
    needmillicores?: number;
};

// what a hold waits for and its figures in that resource: ["CPU", "0.4 cores free, 1 core needed"]
export function holdParts(h: GateHold): [resource: string, figures: string] {
    return h.resource === "cpu"
        ? ["CPU", cpuFigures(h.freemillicores ?? 0, h.needmillicores ?? 0)]
        : ["memory", memoryFigures(h.free ?? 0, h.need ?? 0)];
}

export function fmtClock(tsMs: number): string {
    if (!tsMs) {
        return "—";
    }
    const d = new Date(tsMs);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function verifCounts(v: EvidenceVerif[]): { pass: number; fail: number; unknown: number } {
    const counts = { pass: 0, fail: 0, unknown: 0 };
    for (const item of v ?? []) {
        if (item.result === "pass") counts.pass++;
        else if (item.result === "fail") counts.fail++;
        else counts.unknown++;
    }
    return counts;
}

export function needsEvidenceSeal(run: Run): boolean {
    return run?.status === "done" && !run?.evidence;
}
