import { describe, expect, it } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import {
    jobEtaMs,
    jobHasRow,
    jobPlacement,
    jobShows,
    jobSucceeded,
    mergeJob,
    nextRowAt,
    parkedOn,
    transcriptJob,
} from "./jobsmodel";
import { parseWshCalls } from "./wshcall";

function job(over: Partial<Job> = {}): Job {
    return {
        otype: "job",
        oid: "j1",
        version: 1,
        meta: {},
        command: "python bench.py",
        cwd: "/w",
        outputpath: "/data/jobs/j1.log",
        tabid: "start",
        startedts: 1_000,
        ...over,
    };
}

describe("jobPlacement", () => {
    const conductors = { e1: "cond" };
    it.each([
        ["starting tab open", job({ parenttabid: "par" }), ["start", "par"], { kind: "agent", tabId: "start" }],
        ["closed, parent open", job({ parenttabid: "par" }), ["par"], { kind: "agent", tabId: "par" }],
        ["closed, with neither open", job({ parenttabid: "par" }), ["other"], { kind: "top" }],
        ["closed, with no parent", job(), [], { kind: "top" }],
        [
            "a chunk job with its starter gone, under its conductor",
            job({ parenttabid: "par", effortoid: "effort:e1", chunk: "c" }),
            ["par", "cond"],
            { kind: "agent", tabId: "cond" },
        ],
        [
            "a chunk job with its starter and conductor gone, only on its chunk",
            job({ parenttabid: "par", effortoid: "e1", chunk: "c" }),
            ["par"],
            { kind: "chunk" },
        ],
        [
            "a chunk job whose line went down the plain chain, where the line waits",
            job({ parenttabid: "par", effortoid: "e1", chunk: "c", end: "exited", linestate: "held" }),
            ["par", "cond"],
            { kind: "agent", tabId: "par" },
        ],
    ] as const)("%s", (_name, j, open, want) => {
        expect(jobPlacement(j, new Set(open), conductors)).toEqual(want);
    });
});

describe("jobEtaMs", () => {
    const now = 61_000; // 60s after startedts
    it.each([
        ["no total", job({ done: 3 }), undefined],
        ["0 done", job({ total: 10, done: 0 }), undefined],
        ["done = total", job({ total: 10, done: 10 }), undefined],
        ["2 of 10 in 60s", job({ total: 10, done: 2 }), 240_000],
        ["an ended job", job({ total: 10, done: 2, end: "killed", endedts: 31_000 }), undefined],
    ] as const)("%s", (_name, j, want) => {
        expect(jobEtaMs(j, now)).toBe(want);
    });
});

describe("jobShows", () => {
    it.each([
        ["running", job(), true],
        ["ended with its line held", job({ end: "killed", linestate: "held" }), true],
        ["ended with its line notified", job({ end: "exited", linestate: "notified" }), true],
        ["ended with its line delivered", job({ end: "exited", linestate: "delivered" }), false],
        ["ended with its line still owed", job({ end: "exited", linestate: "owed" }), false],
    ] as const)("%s", (_name, j, want) => {
        expect(jobShows(j)).toBe(want);
    });
});

describe("jobHasRow", () => {
    const slice = 270_000; // jobWaitSlice in cmd/wsh/cmd/wshcmd-job.go: 4m30s
    const at = (ms: number) => 1_000 + ms; // startedts is 1_000
    const attached = { owned: true, attached: true };
    it.each([
        ["an attached owned job in its first wait", job(attached), at(slice - 1), false],
        ["an attached owned job at the end of its first wait", job(attached), at(slice), true],
        ["an attached owned job past its first wait", job(attached), at(slice + 60_000), true],
        ["an owned job not attached, at once", job({ owned: true }), at(0), true],
        ["a plain job, at once", job(), at(0), true],
        ["a chunk job, at once", job({ effortoid: "e1", chunk: "c" }), at(0), true],
        [
            "an owned job ended with its line awaited",
            job({ ...attached, end: "exited", linestate: "awaited" }),
            at(slice),
            false,
        ],
        [
            "an owned job ended with its line delivered",
            job({ owned: true, end: "exited", linestate: "delivered" }),
            at(slice),
            false,
        ],
        [
            "an owned job stopped with its worker",
            job({ owned: true, end: "stopped", linestate: "delivered" }),
            at(slice),
            false,
        ],
        ["an owned job ended with its line held", job({ owned: true, end: "exited", linestate: "held" }), at(0), true],
    ] as const)("%s", (_name, j, now, want) => {
        expect(jobHasRow(j, now)).toBe(want);
    });
});

describe("nextRowAt", () => {
    const attached = (oid: string, startedts: number) => job({ oid, startedts, owned: true, attached: true });
    it.each([
        ["no job waits for a row", [job(), job({ oid: "j2", owned: true })], 5_000, undefined],
        ["the earliest crossing still ahead", [attached("a", 3_000), attached("b", 2_000)], 5_000, 272_000],
        ["a crossing already passed is not ahead", [attached("a", 1_000), attached("b", 9_000)], 271_000, 279_000],
        [
            "an ended attached job never crosses",
            [job({ owned: true, attached: true, end: "exited", linestate: "awaited" })],
            5_000,
            undefined,
        ],
    ] as const)("%s", (_name, jobs, now, want) => {
        expect(nextRowAt(jobs, now)).toBe(want);
    });
});

describe("jobSucceeded", () => {
    // the backend omits an exit code of 0, and a kill or a restart's cutoff leaves it unset too
    it.each([
        ["exited with no code recorded", job({ end: "exited" }), true],
        ["exited with code 0", job({ end: "exited", exitcode: 0 }), true],
        ["exited with a non-zero code", job({ end: "exited", exitcode: 3 }), false],
        ["killed from its row", job({ end: "killed" }), false],
        ["cut off by an Arc restart", job({ end: "cutoff" }), false],
        ["running", job(), false],
    ] as const)("%s", (_name, j, want) => {
        expect(jobSucceeded(j)).toBe(want);
    });
});

describe("mergeJob", () => {
    it("keeps a newer record over an older one arriving late", () => {
        const newer = job({ version: 3, done: 5 });
        expect(mergeJob({ j1: newer }, job({ version: 2, done: 1 }))).toEqual({ j1: newer });
    });
    it("drops a job once it no longer shows", () => {
        const map = { j1: job({ version: 1 }) };
        expect(mergeJob(map, job({ version: 2, end: "exited", linestate: "delivered" }))).toEqual({});
    });
});

describe("transcriptJob", () => {
    const started = { oid: "j1", outputPath: "/data/jobs/j1.log" };
    const call = (command: string) => parseWshCalls(command)[0];
    it("is the store's record while the store holds the job", () => {
        const held = job({ done: 4, lastline: "step 4" });
        expect(transcriptJob(call("wsh job start -- python bench.py"), started, 5_000, [held])).toEqual({
            job: held,
            left: false,
        });
    });
    it.each([
        ["a plain job", "wsh job start --total 9 --count ok -- python bench.py --fast", "python bench.py --fast"],
        [
            "a chunk job, without its chunk label",
            "wsh job start --chunk e1 Bench -- python bench.py",
            "python bench.py",
        ],
    ])("%s that left the store reads as its call's command and output path, left", (_name, command, want) => {
        expect(transcriptJob(call(command), started, 5_000, [job({ oid: "other" })])).toEqual({
            job: expect.objectContaining({
                oid: "j1",
                command: want,
                outputpath: "/data/jobs/j1.log",
                startedts: 5_000,
            }),
            left: true,
        });
    });
});

describe("parkedOn", () => {
    const worker = (stopped: boolean): AgentVM => ({ id: "start", name: "w", task: "", state: "idle", stopped });
    it.each([
        ["a stopped worker with its plain job running", worker(true), [job()], "j1"],
        ["a worker still running", worker(false), [job()], undefined],
        ["a stopped worker whose job ended", worker(true), [job({ end: "exited", linestate: "held" })], undefined],
        ["a stopped worker with only a chunk job", worker(true), [job({ effortoid: "e1", chunk: "c" })], undefined],
        ["a stopped worker whose job another tab started", worker(true), [job({ tabid: "other" })], undefined],
    ] as const)("%s", (_name, agent, jobs, want) => {
        expect(parkedOn(agent, jobs)?.oid).toBe(want);
    });
});
