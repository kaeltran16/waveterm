import { describe, expect, it } from "vitest";
import { median, summarize } from "./checkmeter-summary.mjs";

const GB = 2 ** 30;

function phase(name, over = {}) {
    return {
        phase: name,
        ms: 10_000,
        cpuSec: 10,
        peakWorkingSet: GB,
        peakPrivate: GB / 2,
        agentCpuSec: 0,
        agentPeakWorkingSet: 0,
        agentPeakPrivate: 0,
        machineCpuAvg: 50,
        machineCpuSec: 40,
        machineFreeMemMin: 8 * GB,
        overlapMax: 0,
        overlapMean: 0,
        samples: 2,
        ...over,
    };
}

describe("median", () => {
    it.each([
        [[], null],
        [[3, 1, 2], 2],
        [[4, 1, 3, 2], 2.5],
    ])("of %j is %j", (values, want) => {
        expect(median(values)).toBe(want);
    });
});

describe("summarize", () => {
    const entries = [
        {
            start: "2026-12-17T01:00:00.000Z",
            meterCpuSec: 0.2,
            phases: [phase("verify", { ms: 30_000, cpuSec: 20, agentCpuSec: 10, overlapMax: 2, overlapMean: 1 }), phase("prep")],
        },
        {
            start: "2026-12-17T02:00:00.000Z",
            meterCpuSec: 0.1,
            // an unread machine figure (-1) leaves the phase out of the share, not the cpu totals
            phases: [phase("prep", { cpuSec: 30, peakWorkingSet: 3 * GB, machineCpuSec: -1, machineFreeMemMin: 2 * GB })],
        },
    ];
    const s = summarize(entries);

    it("orders phases as a stage runs them, with totals and medians across checks", () => {
        expect(s.phases.map((p) => p.phase)).toEqual(["prep", "verify"]);
        expect(s.phases[0]).toMatchObject({
            n: 2,
            sec: 20,
            medianSec: 10,
            cpuSec: 40,
            medianCpuSec: 20,
            medianPeakWorkingSet: 2 * GB,
            maxPeakWorkingSet: 3 * GB,
            minFreeMem: 2 * GB,
            machineShare: 10 / 40,
        });
    });

    it("counts the checks' cpu, agents included, against the machine's busy cpu", () => {
        // verify (20 + 10) / 40 and the first prep 10 / 40; the second prep's machine figure is unread
        expect(s.machineShare).toBeCloseTo(40 / 80);
        expect(s.cpuSec).toBe(60);
        expect(s.agentCpuSec).toBe(10);
    });

    it("counts overlapping checks and weights the mean overlap by phase time", () => {
        expect(s.overlapped).toBe(1);
        expect(s.maxOverlap).toBe(2);
        // 1 other over 30 of the 50 s
        expect(s.meanOverlap).toBeCloseTo(30 / 50);
        expect(s.meterShare).toBeCloseTo(0.3 / 50);
    });
});
