// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { bucketSpend } from "@/app/view/agents/usagestats";
import { describe, expect, it } from "vitest";
import {
    addedChunks,
    autonomyBand,
    autonomyFace,
    chunkWorkers,
    finishingWork,
    initiativeCard,
    nextWake,
    runStages,
    spentSoFar,
    type AutonomyBand,
} from "./autonomymodel";

const MIN = 60_000;
const NOW = new Date(2026, 11, 2, 15, 0).getTime();
const NOTE: EffortLastNote = { ts: NOW - 2 * MIN, text: "started Pause gate on run and worker starts" };
const PAUSED_AT = new Date(2026, 11, 2, 14, 21).getTime();
const RESETS_AT = new Date(2026, 11, 2, 18, 40).getTime();
const YESTERDAY = new Date(2026, 11, 1, 9, 31).getTime();
const TOMORROW = new Date(2026, 11, 3, 2, 0).getTime();

const GATE: EffortGateWait = { resource: "cpu", project: "c:\\arc", role: "worker", ts: NOW - 3 * MIN };

describe("autonomyFace", () => {
    it("is absent on an initiative outside the mode", () => {
        expect(autonomyFace(undefined, { lastnote: NOTE, finishing: [], wake: null, now: NOW })).toBeNull();
    });

    it.each([
        ["kickoff", {}, ["kickoff", "active", null], ["conductor", "2m", NOTE.text]],
        ["auto", {}, ["auto", "active", "live"], ["conductor", "2m", NOTE.text]],
        ["checkin", {}, ["check-in", "asking", null], ["conductor", "2m", NOTE.text]],
        ["review", {}, ["review", "asking", null], ["conductor", "2m", NOTE.text]],
        ["stopped", {}, ["stopped", "muted", null], ["conductor", "2m", NOTE.text]],
        [
            "paused",
            { pausedts: PAUSED_AT },
            ["paused", "muted", "paused"],
            ["paused by you", "14:21", "run 77a0 finishing; nothing new starts"],
        ],
        [
            "usage",
            { usageresetts: RESETS_AT },
            ["usage", "muted", "paused"],
            ["usage limit", "resets 18:40", "nothing new starts"],
        ],
        ["done", { summary: "landed on main" }, ["done", "ok", null], ["conductor", "2m", "landed on main"]],
    ] as const)("%s reads its state word, tone and line", (state, extra, [word, tone, mark], [who, when, text]) => {
        const face = autonomyFace(
            { state, ...extra },
            { lastnote: NOTE, finishing: ["run 77a0"], wake: null, now: NOW }
        );
        expect(face).toEqual({ state: word, tone, mark, who, when, text });
    });

    it.each([
        ["a pause", { state: "paused", pausedts: YESTERDAY }, "Dec 1 09:31"],
        ["a usage reset", { state: "usage", usageresetts: TOMORROW }, "resets Dec 3 02:00"],
        ["a pause with no time kept", { state: "paused" }, ""],
    ])("dates %s on another day", (_, a, when) => {
        expect(autonomyFace(a, { finishing: [], wake: null, now: NOW })?.when).toBe(when);
    });

    it("says nothing new starts alone when nothing is finishing", () => {
        const face = autonomyFace({ state: "paused", pausedts: PAUSED_AT }, { finishing: [], wake: null, now: NOW });
        expect(face?.text).toBe("nothing new starts");
    });

    it("names every run and worker that is finishing", () => {
        const face = autonomyFace(
            { state: "paused", pausedts: PAUSED_AT },
            { finishing: ["run 77a0", "worker 3f2a"], wake: null, now: NOW }
        );
        expect(face?.text).toBe("run 77a0, worker 3f2a finishing; nothing new starts");
    });

    it.each([
        [new Date(2026, 11, 5, 9, 0).getTime(), "next wake Dec 5 09:00"],
        [null, "no wake date set"],
    ])("is asleep, with its next wake, once the idle conductor's tab is closed", (wake, text) => {
        const closed = { state: "auto", workspace: "ws-1" };
        const face = autonomyFace(closed, { lastnote: NOTE, finishing: [], wake, now: NOW });
        expect([face?.state, face?.mark, face?.text]).toEqual(["asleep", null, text]);
    });

    it.each([
        ["cpu", {}, "waiting for CPU"],
        ["memory", {}, "waiting for memory"],
        // a refused replacement of a closed conductor waits for room, not for its next wake
        ["cpu", { workspace: "ws-1", conductor: undefined }, "waiting for CPU"],
    ])("a start refused on %s is queued for room, over the latest move", (resource, extra, text) => {
        const face = autonomyFace(
            { state: "auto", conductor: "tab:t1", gatewait: { ...GATE, resource }, ...extra },
            { lastnote: NOTE, finishing: [], wake: null, now: NOW }
        );
        expect(face).toEqual({ state: "queued", tone: "muted", mark: null, who: "conductor", when: "3m", text });
    });

    it("says nothing of a refused start outside auto", () => {
        const face = autonomyFace(
            { state: "paused", pausedts: PAUSED_AT, gatewait: GATE },
            { finishing: [], wake: null, now: NOW }
        );
        expect([face?.state, face?.text]).toEqual(["paused", "nothing new starts"]);
    });

    it("says the kickoff is with you before the conductor has written a note", () => {
        const face = autonomyFace({ state: "kickoff" }, { finishing: [], wake: null, now: NOW });
        expect([face?.who, face?.when, face?.text]).toEqual(["conductor", "", "kickoff with you"]);
    });
});

describe("finishingWork", () => {
    it("names the newest run or worker on each active chunk, and nothing on a chunk that is not active", () => {
        expect(
            finishingWork([
                {
                    label: "a",
                    status: "active",
                    workrefs: [
                        { kind: "run", oref: "run:0000aaaa-1", ts: 1 },
                        { kind: "run", oref: "run:77a0bbbb-2", ts: 2 },
                    ],
                },
                { label: "b", status: "active", workrefs: [{ kind: "agent", oref: "tab:3f2acccc", ts: 1 }] },
                { label: "c", status: "done", workrefs: [{ kind: "run", oref: "run:dddd0000", ts: 3 }] },
                { label: "d", status: "active" },
            ])
        ).toEqual(["run 77a0", "worker 3f2a"]);
    });
});

describe("initiativeCard", () => {
    it.each([
        [
            "initiative-checkin",
            "check-in",
            [
                ["Keep going", "keep-going", false],
                ["Stop", "stop-initiative", false],
            ],
        ],
        [
            "initiative-review",
            "review",
            [
                ["Report", "open-report", false],
                ["Merge", "merge-initiative", true],
            ],
        ],
        [
            "initiative-held",
            "held",
            [
                ["Open", "open", false],
                ["Retry", "merge-initiative", false],
            ],
        ],
        [
            "initiative-done",
            "done",
            [
                ["Report", "open-report", false],
                ["Ack", "ack-initiative", false],
            ],
        ],
    ] as const)("%s reads %s with its buttons", (kind, word, acts) => {
        const card = initiativeCard(kind);
        expect(card?.word).toBe(word);
        expect(card?.acts.map((a) => [a.label, a.kind, a.primary === true])).toEqual(acts);
    });

    it("makes Report the primary button of a review with no commits to merge", () => {
        expect(initiativeCard("initiative-review", true)?.acts).toEqual([
            { label: "Report", kind: "open-report", primary: true },
            { label: "Merge", kind: "merge-initiative" },
        ]);
        expect(initiativeCard("initiative-held", true)).toEqual(initiativeCard("initiative-held"));
    });

    it("is absent for any other kind", () => {
        expect(initiativeCard("run-land-held")).toBeNull();
    });
});

describe("nextWake", () => {
    it("is the earliest wake of a chunk still open", () => {
        const chunks = [
            { status: "done", wakets: 1 },
            { status: "pending", wakets: 30 },
            { status: "blocked", wakets: 20 },
            { status: "pending" },
        ];
        expect(nextWake(chunks)).toBe(20);
        expect(nextWake([{ status: "pending" }])).toBeNull();
    });
});

describe("autonomyBand", () => {
    const LATEST = { text: "started Pause gate on run and worker starts", when: "2m" };
    const base = { latest: LATEST, finishing: ["run 77a0"], wake: null, total: 24, spent: null, now: NOW };
    const CHECKED = new Date(2026, 11, 2, 14, 56).getTime();

    it.each([
        [
            "kickoff",
            {},
            ["live", "live", "Started Pause gate on run and worker starts", "2m"],
            [["Pause", "pause", false]],
        ],
        [
            "auto",
            {},
            ["live", "live", "Started Pause gate on run and worker starts", "2m"],
            [["Pause", "pause", false]],
        ],
        [
            "paused",
            { pausedts: PAUSED_AT },
            ["muted", "paused", "Paused by you. Run 77a0 finishes; nothing new starts.", "14:21"],
            [["Resume", "resume", true]],
        ],
        ["auto", { gatewait: GATE }, ["muted", "dot", "Waiting for CPU", "3m"], [["Pause", "pause", false]]],
        [
            "auto",
            { gatewait: { ...GATE, resource: "memory" }, workspace: "ws-1" },
            ["muted", "dot", "Waiting for memory", "3m"],
            [["Pause", "pause", false]],
        ],
        [
            "usage",
            { usageresetts: RESETS_AT },
            ["muted", "paused", "Usage limit reached. Nothing new starts until it resets.", "resets 18:40"],
            [["Pause", "pause", false]],
        ],
        [
            "checkin",
            { baseline: 12, checkints: CHECKED },
            ["asking", "dot", "The plan grew from 12 to 24 chunks. Keep going?", "4m"],
            [
                ["What it added", "what-it-added", false],
                ["Stop", "stop", false],
                ["Keep going", "keep-going", true],
            ],
        ],
        ["stopped", {}, ["muted", null, "Stopped. The conductor is writing its final report.", ""], []],
        [
            "review",
            { summary: "All 12 chunks landed on the branch. Final passed.", report: "C:/v/r.md" },
            ["ok", "dot", "All 12 chunks landed on the branch. Final passed.", "2m"],
            [
                ["Report", "report", false],
                ["Merge", "merge", true],
            ],
        ],
        [
            "done",
            { summary: "done line moved once", report: "C:/v/r.md" },
            ["ok", "dot", "Done line moved once", "2m"],
            [["Report", "report", false]],
        ],
    ] as const)("%s reads its text and control", (state, extra, [tone, mark, text, when], controls) => {
        const band = autonomyBand({ state, ...extra }, base);
        expect([band.tone, band.mark, band.text, band.when]).toEqual([tone, mark, text, when]);
        expect(band.controls.map((c) => [c.label, c.kind, c.primary === true])).toEqual(controls);
    });

    it.each([
        ["a pause", { state: "paused", pausedts: YESTERDAY }, "Dec 1 09:31"],
        ["a usage reset", { state: "usage", usageresetts: TOMORROW }, "resets Dec 3 02:00"],
    ])("dates %s on another day", (_, a, when) => {
        expect(autonomyBand(a, base).when).toBe(when);
    });

    it("says nothing new starts alone when a paused initiative has nothing finishing", () => {
        const band = autonomyBand({ state: "paused", pausedts: PAUSED_AT }, { ...base, finishing: [] });
        expect(band.text).toBe("Paused by you. Nothing new starts.");
    });

    it("names every run and worker a pause lets finish", () => {
        const band = autonomyBand(
            { state: "paused", pausedts: PAUSED_AT },
            { ...base, finishing: ["run 77a0", "worker 3f2a"] }
        );
        expect(band.text).toBe("Paused by you. Run 77a0, worker 3f2a finish; nothing new starts.");
    });

    it("reads the hold on a review whose merge held, and offers Merge again", () => {
        const band = autonomyBand(
            { state: "review", report: "C:/v/r.md", merge: { state: "held", reason: "Verify failed" } },
            base
        );
        expect(band.text).toBe("Merge held: Verify failed");
        expect(band.controls.map((c) => c.kind)).toEqual(["report", "merge"]);
    });

    const ended = (readings: string[], over: Partial<EffortAutonomy> = {}): Partial<EffortAutonomy> => ({
        summary: "nothing built",
        reportdata: { ts: NOW, done: readings.map((reading) => ({ text: "clause", reading })) },
        ...over,
    });
    it.each<[string, Partial<EffortAutonomy>, string]>([
        ["all met", ended(["", "read another way"]), "Nothing built"],
        ["some met", ended(["", "not met"]), "Finished, 1 of 2 done clauses met. Nothing built"],
        ["stopped", ended(["Not met", "not met"], { stoppedts: 1 }), "Stopped, 0 of 2 done clauses met. Nothing built"],
        ["stopped, no report data", { summary: "nothing built", stoppedts: 1 }, "Stopped. Nothing built"],
        ["stopped, no summary", { stoppedts: 1 }, "Stopped"],
    ])("says how it ended in review and done: %s", (_name, extra, text) => {
        for (const state of ["review", "done"]) {
            expect(autonomyBand({ state, ...extra }, base).text).toBe(text);
        }
    });

    const HELD = { merge: { state: "held", reason: "Verify failed" } };
    it.each<[string, string, Partial<EffortAutonomy>, AutonomyBand["tone"]]>([
        ["in review", "review", {}, "ok"],
        ["in review, stopped", "review", { stoppedts: 1 }, "muted"],
        ["held", "review", HELD, "ok"],
        ["held, stopped", "review", { ...HELD, stoppedts: 1 }, "muted"],
        ["done", "done", {}, "ok"],
        ["done, stopped", "done", { stoppedts: 1 }, "muted"],
    ])("is green only when nothing stopped it: %s", (_name, state, extra, tone) => {
        expect(autonomyBand({ state, ...extra }, base).tone).toBe(tone);
    });

    it.each([
        ["in review", {}],
        ["held", HELD],
    ])("makes Report the primary control with no commits to merge, %s", (_name, extra) => {
        const band = autonomyBand({ state: "review", report: "C:/v/r.md", nocommits: true, ...extra }, base);
        expect(band.controls).toEqual([
            { label: "Report", kind: "report", primary: true },
            { label: "Merge", kind: "merge" },
        ]);
    });

    it("offers no Report before the report exists", () => {
        expect(autonomyBand({ state: "review" }, base).controls.map((c) => c.kind)).toEqual(["merge"]);
    });

    it("falls back to the state's own words before the conductor has written a note", () => {
        const at = (state: string) => autonomyBand({ state }, { ...base, latest: undefined });
        expect([at("kickoff").text, at("auto").text, at("review").text]).toEqual([
            "Kickoff with you",
            "Working",
            "All 24 chunks landed",
        ]);
    });

    it.each([
        [
            { landing: "branch", baseline: 12 },
            4.2,
            "lands on the initiative branch",
            ["checks in past 24 chunks", "$4.20 spent so far"],
        ],
        [{ landing: "main", baseline: 3 }, null, "lands on main", ["checks in past 6 chunks"]],
        [{}, 0, null, ["$0.00 spent so far"]],
    ] as const)("reads where it lands, its check-in and its spend: %j", (extra, spent, lands, meta) => {
        const band = autonomyBand({ state: "auto", ...extra }, { ...base, spent });
        expect([band.lands, band.meta]).toEqual([lands, meta]);
    });
});

describe("chunkWorkers", () => {
    const HANDOFF = new Date(2026, 11, 2, 13, 0).getTime();
    const ADDED = new Date(2026, 11, 2, 14, 2).getTime();
    const chunk = (label: string, status: string, more: Partial<EffortChunk> = {}): EffortChunk => ({
        label,
        status,
        updatedts: 0,
        ...more,
    });
    const effort = (chunks: EffortChunk[], events: EffortEvent[], autonomy?: EffortAutonomy): Effort =>
        ({ oid: "e1", title: "t", status: "active", chunks, events, autonomy }) as Effort;
    const stages = new Map([["run:8e1f0000-live", "building"]]);

    it.each([
        [
            "a live run reads its id and stage",
            chunk("c", "active", { workrefs: [{ kind: "run", oref: "run:8e1f0000-live", ts: 1 }] }),
            [],
            { text: "run 8e1f0000 · building", tone: "live" },
        ],
        [
            "a finished run reads its id alone",
            chunk("c", "done", { workrefs: [{ kind: "run", oref: "run:2a900000-old", ts: 1 }] }),
            [],
            { text: "run 2a900000", tone: "muted" },
        ],
        [
            "the newest work ref wins",
            chunk("c", "active", {
                workrefs: [
                    { kind: "run", oref: "run:2a900000-old", ts: 1 },
                    { kind: "agent", oref: "agent:3f2acccc", ts: 2 },
                ],
            }),
            [],
            { text: "worker 3f2acccc", tone: "live" },
        ],
        ["an owner names who works it", chunk("c", "done", { owner: "fork" }), [], { text: "fork", tone: "muted" }],
        [
            "a chunk the conductor added after hand-off",
            chunk("c", "pending"),
            [{ ts: ADDED, kind: "chunk-added", label: "c" }],
            { text: "added 14:02", tone: "muted" },
        ],
        [
            "a chunk done before hand-off was the kickoff's",
            chunk("c", "done"),
            [
                { ts: HANDOFF - 2, kind: "chunk-added", label: "c" },
                { ts: HANDOFF - 1, kind: "chunk-done", label: "c" },
            ],
            { text: "kickoff", tone: "muted" },
        ],
        [
            "a parked chunk",
            chunk("c", "blocked", { workrefs: [{ kind: "run", oref: "run:8e1f0000-live", ts: 1 }] }),
            [],
            { text: "parked", tone: "warn" },
        ],
        [
            "a planned chunk nobody works yet",
            chunk("c", "pending"),
            [{ ts: HANDOFF - 2, kind: "chunk-added", label: "c" }],
            null,
        ],
    ] as const)("%s", (_name, c, events, want) => {
        const got = chunkWorkers(effort([c], [...events], { state: "auto", handoffts: HANDOFF }), stages, NOW);
        expect(got.get("c") ?? null).toEqual(want);
    });

    it("dates a chunk added on another day", () => {
        const added = [{ ts: ADDED, kind: "chunk-added", label: "c" }];
        const e = effort([chunk("c", "pending")], added, { state: "auto", handoffts: HANDOFF });
        expect(chunkWorkers(e, stages, TOMORROW).get("c")?.text).toBe("added Dec 2 14:02");
    });

    it("names no worker on an initiative outside the mode", () => {
        const c = chunk("c", "active", { workrefs: [{ kind: "run", oref: "run:8e1f0000-live", ts: 1 }] });
        expect(chunkWorkers(effort([c], []), stages, NOW).size).toBe(0);
    });

    it("marks nothing as added before the hand-off", () => {
        const got = chunkWorkers(
            effort([chunk("c", "pending")], [{ ts: ADDED, kind: "chunk-added", label: "c" }], { state: "kickoff" }),
            stages,
            NOW
        );
        expect(got.get("c")).toBeUndefined();
    });
});

describe("addedChunks", () => {
    it("lists the chunks added after hand-off", () => {
        const e = {
            chunks: [
                { label: "a", status: "done", updatedts: 0 },
                { label: "b", status: "pending", updatedts: 0 },
            ],
            events: [
                { ts: 5, kind: "chunk-added", label: "a" },
                { ts: 15, kind: "chunk-added", label: "b" },
            ],
            autonomy: { state: "checkin", handoffts: 10 },
        } as Effort;
        expect([...addedChunks(e)]).toEqual(["b"]);
    });
});

describe("runStages", () => {
    it("reads each live run's stage from the briefing's active work", () => {
        const run = (oid: string, status: string): ActiveWorkItem => ({
            project: "p",
            kind: "run",
            title: "g",
            detail: "status: " + status,
            ts: 0,
            navtarget: "run:" + oid,
        });
        const state: WorkState = {
            sources: { runs: true, sessions: true, dossiers: true, efforts: true, attention: "volatile" },
            projects: [
                {
                    project: "p",
                    active: [
                        run("a", "planning"),
                        run("b", "awaiting-review"),
                        run("c", "executing"),
                        run("d", "blocked"),
                        { project: "p", kind: "session", title: "s", ts: 0, navtarget: "run:e" },
                    ],
                },
            ],
        };
        expect(Object.fromEntries(runStages(state))).toEqual({
            "run:a": "planning",
            "run:b": "reviewing",
            "run:c": "building",
            "run:d": "blocked",
        });
    });
});

describe("spentSoFar", () => {
    const bucket = (harness: string, session: string, output: number): UsageBucket => ({
        harness,
        provider: "anthropic",
        model: "claude-opus-4",
        day: "2026-12-02",
        session,
        input: 0,
        output,
        reasoning: 0,
        cacheread: 0,
        cachecreate: 0,
        cachecreate1h: 0,
        msgs: 1,
    });

    it("sums the spend of the sessions attributed to the initiative, and only those", () => {
        const mine = bucket("claude", "s1", 1_000_000);
        const reply = {
            buckets: [mine, mine, bucket("claude", "s2", 1_000_000), bucket("pi", "s1", 1_000_000)],
            sessions: [
                { harness: "claude", session: "s1", effort: "e1" },
                { harness: "claude", session: "s2", effort: "e2" },
                { harness: "pi", session: "s1" },
            ],
        };
        expect(spentSoFar(reply, "e1")).toBeCloseTo(2 * bucketSpend(mine));
        expect(bucketSpend(mine)).toBeGreaterThan(0);
    });
});
