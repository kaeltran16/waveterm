// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => ({ JobListCommand: vi.fn() }));
vi.mock("@/app/store/wshclientapi", () => ({ RpcApi: rpc }));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));
vi.mock("@/app/store/wps", () => ({ waveEventSubscribeSingle: () => () => {} }));

import { globalStore } from "@/app/store/jotaiStore";
import { jobsAtom, subscribeJobs } from "./jobsstore";

const job = (oid: string, startedts: number, over: Partial<Job> = {}): Job => ({
    otype: "job",
    oid,
    version: 1,
    meta: {},
    command: "go test ./...",
    cwd: "/w",
    outputpath: `/data/jobs/${oid}.log`,
    tabid: "w",
    startedts,
    ...over,
});

afterEach(() => {
    vi.useRealTimers();
});

describe("jobsAtom", () => {
    it("gains an attached owned job at the end of its first wait, with no job:update, and holds between crossings", async () => {
        vi.useFakeTimers({ now: 1_000_000 });
        const now = Date.now();
        // 4m30s is jobWaitSlice: the attached job started 4m ago crosses 30s from now
        rpc.JobListCommand.mockResolvedValue([
            job("plain", now),
            job("waited", now - 240_000, { owned: true, attached: true }),
        ]);
        subscribeJobs();
        await vi.advanceTimersByTimeAsync(0);
        const before = globalStore.get(jobsAtom);
        expect(before.map((j) => j.oid)).toEqual(["plain"]);
        await vi.advanceTimersByTimeAsync(29_000);
        expect(globalStore.get(jobsAtom)).toBe(before);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(
            globalStore
                .get(jobsAtom)
                .map((j) => j.oid)
                .sort()
        ).toEqual(["plain", "waited"]);
    });
});
