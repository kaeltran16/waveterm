// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { BrainstormFile, BrainstormPart, BrainstormQuestion, Kickoff } from "./brainstormmodel";
import {
    checkInAt,
    handedOffLine,
    kickoffCardStatus,
    kickoffChunkHead,
    kickoffView,
    removedChunks,
    tabBadge,
    whatsLeft,
    workingLine,
    type KickoffView,
} from "./kickoffmodel";

const SETTLED: Kickoff = {
    effort: "e1",
    done: "Every consumer group pages its owning team.",
    notdoing: "No new dashboards.",
    failedif: "A planned pause pages anyone.",
    landing: "branch",
};
const OPEN: Kickoff = { effort: "e1", done: "", notdoing: "", failedif: "", landing: null };

const question = (part: string): BrainstormQuestion => ({ n: 3, text: "What makes it a failure?", part });

const file = (k: Partial<Kickoff>, over: Partial<BrainstormFile> = {}): BrainstormFile => ({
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
    kickoff: { ...SETTLED, ...k },
    ...over,
});

const part = (id: string, state: BrainstormPart["state"], was?: string): BrainstormPart => ({
    id,
    title: id,
    state,
    body: "",
    ...(was != null ? { was } : {}),
});
// the conductor wrote not doing and failed if itself (rewriting failed if, which was yours) and called it done
const guessed = () =>
    file(
        {},
        { done: true, parts: [part("done", "yours"), part("notdoing", "guess"), part("failedif", "guess", "old")] }
    );

// R1: done and not doing settled, failed if asked, the landing still open
const asking = () => file({ failedif: "", landing: null }, { question: question("failedif") });

const chunk = (label: string, status: string): EffortChunk => ({ label, status, updatedts: 0 });
const effort = (chunks: EffortChunk[], over: Partial<Effort> = {}) =>
    ({
        otype: "effort",
        oid: "e1",
        version: 1,
        title: "Consumer lag paging",
        status: "active",
        chunks,
        createdts: 0,
        updatedts: 0,
        ...over,
    }) as Effort;

const notesOf = (v: KickoffView | null) => v?.lines.map((l) => [l.key, l.state, l.note]);

describe("kickoffView", () => {
    it("is null for a brainstorm with no kickoff record", () => {
        expect(kickoffView({ ...file({}), kickoff: undefined })).toBeNull();
    });

    it("asks the question's line while a question is open and the conductor is not writing", () => {
        const v = kickoffView(asking());
        expect(v).toMatchObject({ phase: "asking", settled: 2, asked: "failedif" });
        expect(v?.lines.map((l) => [l.label, l.text])).toEqual([
            ["Done when", "Every consumer group pages its owning team."],
            ["Not doing", "No new dashboards."],
            ["Failed if", ""],
            ["Lands on", ""],
        ]);
        expect(notesOf(v)).toEqual([
            ["done", "settled", null],
            ["notdoing", "settled", null],
            ["failedif", "asked", null],
            ["landing", "open", "Asked last"],
        ]);
    });

    it.each([
        ["no question", null],
        ["a question still open", question("landing")],
    ])("reads writing while the conductor works, with %s", (_, q) => {
        const v = kickoffView(file({ landing: null }, { working: "Sizing the chunks", question: q }));
        expect(v).toMatchObject({ phase: "writing", settled: 3, asked: null });
        expect(notesOf(v)?.[3]).toEqual(["landing", "open", "Asked next"]);
    });

    it("holds a line the conductor guessed or rewrote out of the settled count until you confirm it", () => {
        const v = kickoffView(guessed());
        expect(v).toMatchObject({ phase: "ready", settled: 2, openLine: "Confirm Not doing and Failed if" });
        expect(notesOf(v)?.map(([key, state]) => [key, state])).toEqual([
            ["done", "settled"],
            ["notdoing", "guess"],
            ["failedif", "changed"],
            ["landing", "settled"],
        ]);
    });

    it("reads ready once the done kickoff waits on Hand off", () => {
        const v = kickoffView(file({}, { done: true }));
        expect(v).toMatchObject({ phase: "ready", settled: 4, asked: null, openLine: "" });
        expect(v?.lines[3].text).toBe("The initiative branch, merged once at the end.");
    });

    it.each([
        ["a stray part id asks the first open line", "scope", "notdoing"],
        ["an empty part asks the first open line", "", "notdoing"],
        ["a known part id asks its own line", "landing", "landing"],
    ])("%s", (_, part, want) => {
        const v = kickoffView(file({ notdoing: "", landing: null }, { question: question(part) }));
        expect(v?.asked).toBe(want);
    });

    it.each([
        [
            "nothing asked: the first open line is asked next, the landing last",
            file(OPEN),
            [
                ["done", "open", "Asked next"],
                ["notdoing", "open", "Not asked yet"],
                ["failedif", "open", "Not asked yet"],
                ["landing", "open", "Asked last"],
            ],
        ],
        [
            "S6, done when asked: the rest not asked yet, the landing last",
            file(OPEN, { question: question("done") }),
            [
                ["done", "asked", null],
                ["notdoing", "open", "Not asked yet"],
                ["failedif", "open", "Not asked yet"],
                ["landing", "open", "Asked last"],
            ],
        ],
    ])("notes each open line, %s", (_, f, want) => {
        expect(notesOf(kickoffView(f))).toEqual(want);
    });

    it.each([
        [{ landing: null }, "Lands on is still open"],
        [{ failedif: "", landing: null }, "Failed if and Lands on are still open"],
        [{ notdoing: "", failedif: "", landing: null }, "Not doing, Failed if and Lands on are still open"],
        [OPEN, "All four lines are still open"],
    ])("names the open lines in the footer: %o", (k, want) => {
        expect(kickoffView(file(k))?.openLine).toBe(want);
    });
});

describe("kickoffCardStatus", () => {
    it.each([
        ["asking", asking(), null, 5, "Failed if · 2 of 4 settled"],
        ["writing", file({ landing: null }), "Sizing the chunks", 5, "Sizing the chunks · 3 of 4 settled"],
        ["ready", file({}, { done: true }), null, 5, "All 4 settled · 5 chunks"],
        ["ready with guesses", guessed(), null, 5, "Confirm Not doing and Failed if · 5 chunks"],
    ])("reads the %s phase", (_, f, working, chunks, want) => {
        expect(kickoffCardStatus(kickoffView(f)!, working, chunks)).toBe(want);
    });
});

describe("workingLine", () => {
    it.each([
        ["Sizing the chunks", "The conductor is sizing the chunks"],
        ["Reading ops/alerts.", "The conductor is reading ops/alerts"],
    ])("puts %j in the conductor's mouth", (working, want) => {
        expect(workingLine(working)).toBe(want);
    });
});

describe("the chunk list", () => {
    const FOUR = [chunk("a", "done"), chunk("b", "done"), chunk("c", "pending"), chunk("d", "pending")];

    it("heads a fresh plan as drafted, and one under way with what is done", () => {
        expect(kickoffChunkHead(effort(FOUR.map((c) => ({ ...c, status: "pending" }))))).toBe(
            "4 chunks drafted · none started"
        );
        expect(kickoffChunkHead(effort(FOUR))).toBe("2 of 4 chunks done · the conductor takes the rest");
    });

    it("counts what is left only once a chunk is done", () => {
        expect(whatsLeft(effort([chunk("a", "pending"), chunk("b", "active")]))).toBeNull();
        expect(whatsLeft(effort(FOUR))).toEqual({ done: 2, total: 4 });
    });

    it("lists the chunks removed since the kickoff started, by label alone", () => {
        const e = effort(FOUR, {
            autonomy: { state: "kickoff", startedts: 100 },
            notes: [
                { ts: 99, text: "chunk removed: Before the kickoff" },
                { ts: 100, text: "chunk removed: Comment export to markdown" },
                { ts: 120, text: "chunk added: Replies" },
                { ts: 130, text: "chunk removed: Old probe · what is left · trimmed" },
            ],
        });
        expect(removedChunks(e)).toEqual(["Comment export to markdown", "Old probe"]);
    });

    it("sets the check-in at twice the chunks", () => {
        expect(checkInAt(5)).toBe(10);
    });

    it.each([
        ["branch", "5 chunks · lands on the initiative branch"],
        ["main", "5 chunks · lands on main"],
    ] as const)("reads the handed-off line landing on %s", (landing, want) => {
        expect(handedOffLine(5, landing)).toBe(want);
    });
});

describe("tabBadge", () => {
    it.each([
        ["kickoff", "kickoff"],
        ["auto", "autonomous"],
        ["paused", "autonomous"],
        ["checkin", "autonomous"],
        ["done", "autonomous"],
    ])("reads autonomy state %s as %s", (state, want) => {
        expect(tabBadge(effort([], { autonomy: { state } }))).toBe(want);
    });

    it("reads the effort status without an autonomy record", () => {
        expect(tabBadge(effort([], { status: "paused" }))).toBe("paused");
    });
});
