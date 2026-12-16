// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { bucketSpend } from "@/app/view/agents/usagestats";
import { describe, expect, it } from "vitest";
import {
    addedChunks,
    autonomyBand,
    autonomyFace,
    canContinue,
    canReopen,
    conductorClosed,
    initiativeCard,
    spentSoFar,
    type AutonomyBand,
} from "./autonomymodel";
import type { InitiativeWait } from "./initiativewaits";

const MIN = 60_000;
const NOW = new Date(2026, 11, 2, 15, 0).getTime();
const NOTE: EffortLastNote = { ts: NOW - 2 * MIN, text: "started Pause gate on run and worker starts" };
const PAUSED_AT = new Date(2026, 11, 2, 14, 21).getTime();
const RESETS_AT = new Date(2026, 11, 2, 18, 40).getTime();
const YESTERDAY = new Date(2026, 11, 1, 9, 31).getTime();
const TOMORROW = new Date(2026, 11, 3, 2, 0).getTime();

const RUN: InitiativeWait = { kind: "run", id: "r1", name: "Fix pager" };
const WORKER: InitiativeWait = { kind: "worker", id: "w1", name: "Bench: worker" };
const WAKE = new Date(2026, 11, 5, 9, 0).getTime();

const GATE: EffortGateWait = { resource: "cpu", project: "c:\\arc", role: "worker", ts: NOW - 3 * MIN };

// its conductor's tab was closed: its workspace outlives it on the record
const CLOSED: EffortAutonomy = { state: "auto", workspace: "ws-1" };

describe("conductorClosed", () => {
    it.each<[string, EffortAutonomy, boolean]>([
        ["closed in auto", CLOSED, true],
        ["closed while paused", { ...CLOSED, state: "paused" }, true],
        ["still recorded, open or closed before closes were recorded", { ...CLOSED, conductor: "tab:t1" }, false],
        ["never started", { state: "auto" }, false],
    ])("%s", (_, a, want) => {
        expect(conductorClosed(a)).toBe(want);
    });
});

describe("canReopen", () => {
    it.each<[string, EffortAutonomy, boolean]>([
        ["closed with its session kept", { ...CLOSED, session: "s1" }, true],
        ["closed in any other state", { ...CLOSED, state: "done", session: "s1" }, true],
        ["closed with no session recorded", CLOSED, false],
        ["its tab open, with an earlier close's session", { ...CLOSED, conductor: "tab:t1", session: "s1" }, false],
    ])("%s", (_, a, want) => {
        expect(canReopen(a)).toBe(want);
    });
});

describe("canContinue", () => {
    it.each<[string, boolean]>([
        ["stopped", true],
        ["review", true],
        ["done", true],
        ["kickoff", false],
        ["auto", false],
        ["paused", false],
        ["usage", false],
        ["checkin", false],
    ])("%s: %s", (state, want) => {
        expect(canContinue({ state })).toBe(want);
    });
});

describe("autonomyFace", () => {
    it("is absent on an initiative outside the mode", () => {
        expect(autonomyFace(undefined, { lastnote: NOTE, waits: [], wake: null, now: NOW })).toBeNull();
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
            ["paused by you", "14:21", "run “Fix pager” finishing; nothing new starts"],
        ],
        [
            "usage",
            { usageresetts: RESETS_AT },
            ["usage", "muted", "paused"],
            ["usage limit", "resets 18:40", "nothing new starts"],
        ],
        ["done", { summary: "landed on main" }, ["done", "ok", null], ["conductor", "2m", "landed on main"]],
    ] as const)("%s reads its state word, tone and line", (state, extra, [word, tone, mark], [who, when, text]) => {
        const face = autonomyFace({ state, ...extra }, { lastnote: NOTE, waits: [RUN], wake: null, now: NOW });
        expect(face).toEqual({ state: word, tone, mark, who, when, text });
    });

    it.each([
        ["a pause", { state: "paused", pausedts: YESTERDAY }, "Dec 1 09:31"],
        ["a usage reset", { state: "usage", usageresetts: TOMORROW }, "resets Dec 3 02:00"],
        ["a pause with no time kept", { state: "paused" }, ""],
    ])("dates %s on another day", (_, a, when) => {
        expect(autonomyFace(a, { waits: [], wake: null, now: NOW })?.when).toBe(when);
    });

    it("says nothing new starts alone when nothing is finishing", () => {
        const face = autonomyFace({ state: "paused", pausedts: PAUSED_AT }, { waits: [], wake: null, now: NOW });
        expect(face?.text).toBe("nothing new starts");
    });

    it("counts what finishes past the first", () => {
        const face = autonomyFace(
            { state: "paused", pausedts: PAUSED_AT },
            { waits: [RUN, WORKER], wake: null, now: NOW }
        );
        expect(face?.text).toBe("run “Fix pager” and 1 more finishing; nothing new starts");
    });

    it.each([
        ["its next wake", [], WAKE, "next wake Dec 5 09:00"],
        ["nothing dated", [], null, "no wake date set"],
        ["live work, with no wake", [WORKER], null, "waits for worker “Bench: worker”"],
        ["live work, before its wake", [RUN, WORKER], WAKE, "waits for run “Fix pager” and 1 more"],
    ])("is asleep, and waits for %s, once the idle conductor's tab is closed", (_, waits, wake, text) => {
        const face = autonomyFace(CLOSED, { lastnote: NOTE, waits, wake, now: NOW });
        expect([face?.state, face?.mark, face?.who, face?.text]).toEqual(["asleep", null, "tab closed", text]);
    });

    it.each([
        ["cpu", {}, "waiting for CPU"],
        ["memory", {}, "waiting for memory"],
        // a refused replacement of a closed conductor waits for room, not for its next wake
        ["cpu", { workspace: "ws-1", conductor: undefined }, "waiting for CPU"],
    ])("a start refused on %s is queued for room, over the latest move", (resource, extra, text) => {
        const face = autonomyFace(
            { state: "auto", conductor: "tab:t1", gatewait: { ...GATE, resource }, ...extra },
            { lastnote: NOTE, waits: [], wake: null, now: NOW }
        );
        expect(face).toEqual({ state: "queued", tone: "muted", mark: null, who: "conductor", when: "3m", text });
    });

    it("says nothing of a refused start outside auto", () => {
        const face = autonomyFace(
            { state: "paused", pausedts: PAUSED_AT, gatewait: GATE },
            { waits: [], wake: null, now: NOW }
        );
        expect([face?.state, face?.text]).toEqual(["paused", "nothing new starts"]);
    });

    // the conductor's tab:con writes as agent:con
    it.each<[string, EffortAutonomy, EffortLastNote, string]>([
        ["you, for your note", { state: "auto", conductor: "tab:con" }, { ...NOTE, author: "you" }, "you"],
        [
            "agent, for another agent's session",
            { state: "auto", conductor: "tab:con" },
            { ...NOTE, author: "agent", session: "agent:other" },
            "agent",
        ],
        [
            "conductor, for its own session",
            { state: "auto", conductor: "tab:con" },
            { ...NOTE, author: "agent", session: "agent:con" },
            "conductor",
        ],
        [
            "conductor, for an agent note Arc wrote with no session",
            { state: "auto", conductor: "tab:con" },
            { ...NOTE, author: "agent" },
            "conductor",
        ],
        ["conductor, for a note with no author", { state: "auto", conductor: "tab:con" }, NOTE, "conductor"],
        [
            "agent, for a closed conductor's own note",
            { state: "stopped", workspace: "ws-1" },
            { ...NOTE, author: "agent", session: "agent:con" },
            "agent",
        ],
        [
            "conductor, when done: the line is its summary",
            { state: "done", conductor: "tab:con", summary: "landed on main" },
            { ...NOTE, author: "you" },
            "conductor",
        ],
    ])("names who wrote the last note: %s", (_, a, lastnote, who) => {
        expect(autonomyFace(a, { lastnote, waits: [], wake: null, now: NOW })?.who).toBe(who);
    });

    it("says the kickoff is with you before the conductor has written a note", () => {
        const face = autonomyFace({ state: "kickoff" }, { waits: [], wake: null, now: NOW });
        expect([face?.who, face?.when, face?.text]).toEqual(["conductor", "", "kickoff with you"]);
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

describe("autonomyBand", () => {
    const LATEST = { text: "started Pause gate on run and worker starts", when: "2m" };
    const base = { latest: LATEST, waits: [RUN], wake: null, total: 24, spent: null, now: NOW };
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
            [
                ["Stop", "stop", false],
                ["Pause", "pause", false],
            ],
        ],
        [
            "paused",
            { pausedts: PAUSED_AT, pausedfrom: "auto" },
            ["muted", "paused", "Paused by you. Run “Fix pager” finishes; nothing new starts.", "14:21"],
            [
                ["Stop", "stop", false],
                ["Resume", "resume", true],
            ],
        ],
        [
            "paused",
            { pausedts: PAUSED_AT, pausedfrom: "kickoff" },
            ["muted", "paused", "Paused by you. Run “Fix pager” finishes; nothing new starts.", "14:21"],
            [["Resume", "resume", true]],
        ],
        [
            "auto",
            { gatewait: GATE },
            ["muted", "dot", "Waiting for CPU", "3m"],
            [
                ["Stop", "stop", false],
                ["Pause", "pause", false],
            ],
        ],
        [
            "auto",
            { gatewait: { ...GATE, resource: "memory" }, workspace: "ws-1" },
            ["muted", "dot", "Waiting for memory", "3m"],
            [
                ["Stop", "stop", false],
                ["Pause", "pause", false],
            ],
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
        [
            "stopped",
            {},
            ["muted", null, "Stopped. Run “Fix pager” finishes, then the conductor writes its report.", ""],
            [["Continue", "continue", false]],
        ],
        [
            "review",
            { summary: "All 12 chunks landed on the branch. Final passed.", report: "C:/v/r.md" },
            ["ok", "dot", "All 12 chunks landed on the branch. Final passed.", "2m"],
            [
                ["Report", "report", false],
                ["Continue", "continue", false],
                ["Merge", "merge", true],
            ],
        ],
        [
            "done",
            { summary: "done line moved once", report: "C:/v/r.md" },
            ["ok", "dot", "Done line moved once", "2m"],
            [
                ["Report", "report", false],
                ["Continue", "continue", false],
            ],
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
        const band = autonomyBand({ state: "paused", pausedts: PAUSED_AT }, { ...base, waits: [] });
        expect(band.text).toBe("Paused by you. Nothing new starts.");
    });

    it("counts what a pause lets finish past the first", () => {
        const band = autonomyBand({ state: "paused", pausedts: PAUSED_AT }, { ...base, waits: [RUN, WORKER] });
        expect(band.text).toBe("Paused by you. Run “Fix pager” and 1 more finish; nothing new starts.");
    });

    it.each([
        [[RUN], null, "run “Fix pager”", []],
        // the wake keeps its place under the band while the text names the work before it
        [[WORKER, RUN], WAKE, "worker “Bench: worker” and 1 more", ["next wake Dec 5 09:00"]],
        [[], WAKE, "next wake Dec 5 09:00", []],
        [[], null, "no wake date set", []],
    ])("says what an initiative with a closed conductor waits for", (waits, wake, waitsFor, meta) => {
        const band = autonomyBand(CLOSED, { ...base, waits, wake });
        expect([band.text, band.meta]).toEqual([`Waiting, conductor tab closed: ${waitsFor}`, meta]);
        expect(band.controls.map((c) => c.kind)).toEqual(["stop", "pause"]);
    });

    const STOPPED: EffortAutonomy = { state: "stopped", workspace: "ws-1" };
    const WRITING = "Stopped. The conductor is writing its final report.";
    const FINISHING = "Stopped. Run “Fix pager” and 1 more finish, then the conductor writes its report.";
    const HELD_UP: EffortAutonomy = { ...STOPPED, pending: ["initiative: stop"], gatewait: { ...GATE, own: true } };

    it.each<[string, EffortAutonomy, InitiativeWait[], AutonomyBand["mark"], string, string]>([
        ["its conductor open", { ...STOPPED, conductor: "tab:t1" }, [], null, WRITING, ""],
        ["its conductor open, with live work", { ...STOPPED, conductor: "tab:t1" }, [RUN, WORKER], null, FINISHING, ""],
        ["its conductor closed, with live work", STOPPED, [RUN, WORKER], null, FINISHING, ""],
        ["its conductor closed and owed a line", { ...STOPPED, pending: ["initiative: stop"] }, [], null, WRITING, ""],
        // the user's own held line opens the next conductor too
        ["its conductor closed and owed the user's line", { ...STOPPED, personheld: ["go on"] }, [], null, WRITING, ""],
        ["its next conductor waiting for room", HELD_UP, [], "dot", "Waiting for CPU", "3m"],
        [
            "its conductor closed and nothing due",
            STOPPED,
            [],
            null,
            "Stopped. No conductor is open to write its final report.",
            "",
        ],
    ])("says who writes a stopped initiative's report: %s", (_, a, waits, mark, text, when) => {
        const band = autonomyBand(a, { ...base, waits });
        expect([band.tone, band.mark, band.text, band.when]).toEqual(["muted", mark, text, when]);
        expect(band.controls.map((c) => c.kind)).toEqual(["continue"]);
    });

    it("reads the hold on a review whose merge held, and offers Merge again", () => {
        const band = autonomyBand(
            { state: "review", report: "C:/v/r.md", merge: { state: "held", reason: "Verify failed" } },
            base
        );
        expect(band.text).toBe("Merge held: Verify failed");
        expect(band.controls.map((c) => c.kind)).toEqual(["report", "continue", "merge"]);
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
            { label: "Continue", kind: "continue" },
            { label: "Merge", kind: "merge" },
        ]);
    });

    it("offers no Report before the report exists", () => {
        expect(autonomyBand({ state: "review" }, base).controls.map((c) => c.kind)).toEqual(["continue", "merge"]);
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
