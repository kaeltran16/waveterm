// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { BrainstormFile, Kickoff } from "./brainstormmodel";
import { kickoffView } from "./kickoffmodel";
import {
    chunkAside,
    chunkJobs,
    goneChunks,
    heldTo,
    initiativeChunkRows,
    initiativeGone,
    kickoffFooter,
    kickoffPickable,
    openChunk,
    showsKickoff,
    whatsLeftLine,
} from "./workspaceinitiativemodel";

// local times, so the expected stamps hold in any zone
const at = (month: number, day: number, h: number, m: number) => new Date(2026, month - 1, day, h, m).getTime();
const note = (ts: number, text: string): EffortNote => ({ ts, text });
const chunk = (label: string, status: string, notes?: EffortNote[]): EffortChunk => ({
    label,
    status,
    updatedts: 0,
    ...(notes ? { notes } : {}),
});

const effort = (chunks: EffortChunk[]) =>
    ({
        otype: "effort",
        oid: "e1",
        version: 1,
        title: "T",
        status: "active",
        chunks,
        createdts: 0,
        updatedts: 0,
    }) as Effort;

// written out of order: the rows sort them
const FIVE_NOTES = [
    note(at(11, 17, 18, 4), "third"),
    note(at(11, 18, 15, 7), "newest"),
    note(at(11, 16, 9, 0), "oldest"),
    note(at(11, 18, 13, 36), "second"),
    note(at(11, 17, 9, 30), "fourth"),
];

describe("initiativeChunkRows", () => {
    it("lists every chunk in plan order with its number, tone and status", () => {
        const rows = initiativeChunkRows(
            effort([chunk("a", "done"), chunk("b", "pending"), chunk("c", "active"), chunk("d", "bogus")])
        );
        expect(rows.map((r) => [r.n, r.label, r.tone, r.status])).toEqual([
            [1, "a", "done", "done"],
            [2, "b", "pending", "pending"],
            [3, "c", "active", "active"],
            [4, "d", "pending", "bogus"],
        ]);
    });

    it.each([
        {
            name: "five notes",
            notes: FIVE_NOTES,
            shown: ["newest", "second", "third"],
            stamps: ["11-18 15:07", "11-18 13:36", "11-17 18:04"],
            older: 2,
        },
        {
            name: "three notes",
            notes: FIVE_NOTES.slice(0, 3),
            shown: ["newest", "third", "oldest"],
            stamps: ["11-18 15:07", "11-17 18:04", "11-16 09:00"],
            older: 0,
        },
        { name: "no notes", notes: undefined, shown: [], stamps: [], older: 0 },
    ])("a chunk with $name shows its latest 3 newest first and counts the rest", ({ notes, shown, stamps, older }) => {
        const [row] = initiativeChunkRows(effort([chunk("a", "active", notes)]));
        expect(row.notes.map((n) => n.text)).toEqual(shown);
        expect(row.notes.map((n) => n.at)).toEqual(stamps);
        expect(row.older).toBe(older);
        expect(row.openable).toBe(shown.length > 0);
    });
});

describe("openChunk", () => {
    const rows = initiativeChunkRows(
        effort([
            chunk("a", "done", [note(1, "x")]),
            chunk("b", "pending"),
            chunk("c", "active", [note(2, "y")]),
            chunk("d", "active", [note(3, "z")]),
        ])
    );
    const quiet = initiativeChunkRows(effort([chunk("a", "done", [note(1, "x")]), chunk("b", "active")]));

    it.each([
        { name: "unset opens the first active chunk", rows, open: undefined, want: 3 },
        { name: "unset with an active chunk that has no notes opens none", rows: quiet, open: undefined, want: null },
        { name: "null opens none", rows, open: null, want: null },
        { name: "a chunk with notes opens", rows, open: 1, want: 1 },
        { name: "a chunk with no notes is not openable", rows, open: 2, want: null },
        { name: "a chunk number past the plan opens none", rows, open: 9, want: null },
    ])("$name", ({ rows, open, want }) => {
        expect(openChunk(rows, open)).toBe(want);
    });
});

const KICKOFF: Kickoff = {
    effort: "e1",
    done: "Every consumer group pages its owning team.",
    notdoing: "No new dashboards.",
    failedif: "A planned pause pages anyone.",
    landing: "branch",
};
const bsFile = (k: Partial<Kickoff> | null, over: Partial<BrainstormFile> = {}): BrainstormFile => ({
    v: 1,
    title: "Consumer lag paging",
    spec: "",
    question: null,
    working: null,
    parts: [],
    history: [],
    done: false,
    check: null,
    run: null,
    ...(k != null ? { kickoff: { ...KICKOFF, ...k } } : {}),
    ...over,
});
const autonomous = (state: string, over: Partial<EffortAutonomy> = {}) =>
    ({ ...effort([chunk("a", "pending")]), autonomy: { state, ...over } }) as Effort;

describe("showsKickoff", () => {
    it.each([
        {
            name: "the conductor's brainstorm during the kickoff",
            file: bsFile({}),
            e: autonomous("kickoff"),
            want: true,
        },
        { name: "another initiative's kickoff", file: bsFile({ effort: "e2" }), e: autonomous("kickoff"), want: false },
        { name: "a brainstorm that is no kickoff", file: bsFile(null), e: autonomous("kickoff"), want: false },
        { name: "no brainstorm", file: null, e: autonomous("kickoff"), want: false },
        { name: "an initiative past its kickoff", file: bsFile({}), e: autonomous("auto"), want: false },
        { name: "an initiative with no autonomy record", file: bsFile({}), e: effort([]), want: false },
    ])("$name: $want", ({ file, e, want }) => {
        expect(showsKickoff(file, e)).toBe(want);
    });
});

describe("kickoffPickable", () => {
    const options = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `a${i}`, detail: "" }));
    const asked = (n: number, over: Partial<BrainstormFile> = {}) =>
        bsFile({ failedif: "" }, { question: { n: 3, text: "q", part: "failedif", options: options(n) }, ...over });
    it.each([
        { name: "the asked question's answers", f: asked(3), e: autonomous("kickoff"), want: 3 },
        { name: "no more than the digits reach", f: asked(11), e: autonomous("kickoff"), want: 9 },
        {
            name: "none while the conductor writes",
            f: asked(3, { working: "Sizing." }),
            e: autonomous("kickoff"),
            want: 0,
        },
        { name: "none past the kickoff", f: asked(3), e: autonomous("auto"), want: 0 },
        { name: "none with no brainstorm", f: null, e: autonomous("kickoff"), want: 0 },
        {
            name: "the answers of a question naming no line once every line is settled",
            f: bsFile({}, { question: { n: 5, text: "q", part: "scope", options: options(3) } }),
            e: autonomous("kickoff"),
            want: 3,
        },
    ])("$name", ({ f, e, want }) => {
        expect(kickoffPickable(f, e)).toBe(want);
    });
});

describe("initiativeGone", () => {
    it.each([
        { name: "loading, never drawn", e: undefined, failed: false, shown: false, want: false },
        { name: "a failed load", e: undefined, failed: true, shown: false, want: true },
        { name: "an entry dropped after the tab drew it", e: undefined, failed: false, shown: true, want: true },
        { name: "a failed load the cache then fills", e: autonomous("auto"), failed: true, shown: false, want: false },
        { name: "drawn", e: autonomous("auto"), failed: false, shown: true, want: false },
    ])("$name: $want", ({ e, failed, shown, want }) => {
        expect(initiativeGone(e, failed, shown)).toBe(want);
    });
});

describe("kickoffFooter", () => {
    const view = (f: BrainstormFile) => kickoffView(f)!;
    it.each([
        {
            name: "asking: the open lines in warning, Hand off shut",
            f: bsFile({ failedif: "", landing: null }, { question: { n: 3, text: "q", part: "failedif" } }),
            want: { line: "Failed if and Lands on are still open", warn: true, ready: false },
        },
        {
            name: "writing: the open lines muted",
            f: bsFile({ landing: null }, { working: "Sizing the chunks." }),
            want: { line: "Lands on is still open", warn: false, ready: false },
        },
        {
            name: "ready: the project, the conductor and the landing",
            f: bsFile({}, { done: true }),
            want: { line: "waveterm · conductor · lands on the initiative branch", warn: false, ready: true },
        },
    ])("$name", ({ f, want }) => {
        expect(kickoffFooter(view(f), "waveterm", f.kickoff!.landing)).toEqual(want);
    });
});

describe("goneChunks", () => {
    const removal = (ts: number, label: string) => note(ts, `chunk removed: ${label}`);
    it("names each chunk removed since the kickoff began that the plan no longer holds, once", () => {
        const e = {
            ...effort([chunk("Kept", "pending"), chunk("Back again", "pending")]),
            autonomy: { state: "kickoff", startedts: 100 },
            notes: [
                removal(50, "Before the kickoff"),
                removal(150, "Comment export"),
                removal(160, "Back again"),
                removal(170, "Comment export"),
            ],
        } as Effort;
        expect(goneChunks(e)).toEqual(["Comment export"]);
    });
});

describe("chunkAside", () => {
    const withChunks = (statuses: string[]) => ({
        ...effort(statuses.map((s, i) => chunk(`c${i}`, s))),
        project: "waveterm",
    });
    it.each([
        {
            name: "ready names the check-in",
            phase: "ready" as const,
            e: withChunks(["pending", "pending"]),
            want: "check-in at 4",
        },
        { name: "asking names the project", phase: "asking" as const, e: withChunks(["pending"]), want: "waveterm" },
        {
            name: "a kickoff for what is left names nothing",
            phase: "asking" as const,
            e: withChunks(["done", "pending"]),
            want: null,
        },
        { name: "no project names nothing", phase: "writing" as const, e: effort([chunk("a", "pending")]), want: null },
    ])("$name", ({ phase, e, want }) => {
        expect(chunkAside(phase, e)).toBe(want);
    });
});

describe("whatsLeftLine", () => {
    it.each([
        {
            statuses: ["done", "done", "pending", "pending"],
            want: "A kickoff for what is left: 2 of 4 chunks are already done.",
        },
        { statuses: ["done", "pending"], want: "A kickoff for what is left: 1 of 2 chunks is already done." },
        { statuses: ["pending"], want: null },
    ])("$statuses", ({ statuses, want }) => {
        expect(whatsLeftLine(effort(statuses.map((s, i) => chunk(`c${i}`, s))))).toBe(want);
    });
});

describe("heldTo", () => {
    const handed = { done: KICKOFF.done, notdoing: KICKOFF.notdoing, failedif: KICKOFF.failedif, landing: "main" };
    it("reads the handed-off lines, the landing as its row says it, and the kickoff file", () => {
        expect(heldTo(autonomous("auto", { ...handed, kickoff: "C:/arc/kickoff.md" }))).toEqual({
            lead: KICKOFF.done,
            kickoff: "C:/arc/kickoff.md",
            lines: [
                { label: "Done when", text: KICKOFF.done },
                { label: "Not doing", text: KICKOFF.notdoing },
                { label: "Failed if", text: KICKOFF.failedif },
                { label: "Lands on", text: "Main, each chunk as it lands." },
            ],
        });
    });

    it.each([
        { name: "during the kickoff", e: autonomous("kickoff", handed) },
        { name: "handed off before the record kept its lines", e: autonomous("auto", { landing: "branch" }) },
        { name: "with no autonomy record", e: effort([]) },
    ])("is null $name", ({ e }) => {
        expect(heldTo(e)).toBeNull();
    });
});

describe("chunkJobs", () => {
    const job = (oid: string, over: Partial<Job>): Job => ({
        otype: "job",
        oid,
        version: 1,
        meta: {},
        command: "make bench",
        cwd: "/w",
        outputpath: `/data/jobs/${oid}.log`,
        tabid: "start",
        startedts: 1_000,
        ...over,
    });
    const jobs = [
        job("bare", { effortoid: "e1", chunk: "Bench" }),
        job("oref", { effortoid: "effort:e1", chunk: "Bench" }),
        job("other-chunk", { effortoid: "e1", chunk: "Wire" }),
        job("other-effort", { effortoid: "e2", chunk: "Bench" }),
        job("plain", {}),
        job("ended", { effortoid: "e1", chunk: "Bench", end: "exited", linestate: "held" }),
    ];

    it.each([
        { name: "a chunk's running jobs, its initiative named either way", chunk: "Bench", want: ["bare", "oref"] },
        { name: "none for a chunk no job works", chunk: "Tidy", want: [] },
        { name: "another chunk's own", chunk: "Wire", want: ["other-chunk"] },
    ])("lists $name", ({ chunk, want }) => {
        expect(chunkJobs(jobs, "e1", chunk).map((j) => j.oid)).toEqual(want);
    });
});
