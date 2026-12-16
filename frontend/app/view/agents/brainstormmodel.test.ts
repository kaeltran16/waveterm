// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import {
    AGENT_PICK,
    BUILDER_PART,
    CONDUCTOR_PICK,
    JUDGE_PICK,
    allPicked,
    answerLine,
    answeredLine,
    answeredQuestions,
    approveBlocker,
    asksUser,
    bodyBeyondGist,
    brainstormAsks,
    brainstormAttention,
    brainstormCounts,
    brainstormFilePath,
    brainstormGoneText,
    brainstormLine,
    brainstormPhase,
    brainstormWait,
    builderCheckView,
    canCheck,
    carriedPicks,
    checkAsk,
    checkClock,
    checkMain,
    checkRailLine,
    checkReview,
    checkSpan,
    checkSummaryLine,
    checkUnder,
    clockText,
    compactedSummary,
    confirmableGuesses,
    decidedCount,
    designLabel,
    designUnder,
    dismissedMarkerPath,
    drawnDecisionParts,
    droppedQuestion,
    editLock,
    foldedHistory,
    handoffData,
    handoffView,
    hasMockups,
    hasProsCons,
    hiddenMockups,
    historyRows,
    isAsking,
    isDismissed,
    judgeWait,
    judgeWork,
    kickoffLine,
    kickoffRows,
    leftPanel,
    lineBox,
    livePicks,
    mainView,
    nextCheckTakenTs,
    nextSentCheckAt,
    notAttached,
    noteParts,
    optionNumber,
    orderedParts,
    paneBack,
    paneView,
    parseBrainstorm,
    parseBrainstormPath,
    partAnswer,
    partBoards,
    partGist,
    partSpikes,
    partTitle,
    partView,
    phaseSteps,
    pickCount,
    pickLabel,
    pickableOptions,
    pickableParts,
    picksLine,
    progressView,
    questionBoardLayout,
    questionSpikes,
    questionTrack,
    resumePrompt,
    reviewHead,
    runLine,
    runPrefill,
    seenMark,
    sendBlocker,
    sendLine,
    sentKind,
    sentenceDiff,
    settleLine,
    settleSent,
    shownFile,
    spikeUrl,
    stopsJudge,
    terminalAnswer,
    togglePick,
    treeLine,
    unseenSince,
    withBrainstorm,
    type BrainstormFile,
    type BrainstormPart,
    type BrainstormQuestion,
    type BuilderCheckRecord,
    type BuilderCheckView,
    type BuilderQuestion,
    type HistoryEntry,
    type Kickoff,
    type ParseResult,
    type PartState,
    type SentLine,
} from "./brainstormmodel";

const part = (id: string, state: PartState, over: Partial<BrainstormPart> = {}): BrainstormPart => ({
    id,
    title: `Title ${id}`,
    state,
    body: "",
    ...over,
});

const file = (over: Partial<BrainstormFile> = {}): BrainstormFile => ({
    v: 1,
    title: "Lag alerts",
    spec: "",
    question: null,
    working: null,
    parts: [],
    history: [],
    done: false,
    check: null,
    run: null,
    ...over,
});

const KICKOFF: Kickoff = { effort: "e-1", done: "D", notdoing: "N", failedif: "F", landing: "branch" };

// a done kickoff: every part yours, the landing answered unless over says otherwise
const kickoffFile = (k: Partial<Kickoff> = {}, over: Partial<BrainstormFile> = {}): BrainstormFile =>
    file({ done: true, parts: [part("a", "yours")], kickoff: { ...KICKOFF, ...k }, ...over });

const raw = (over: Record<string, unknown> = {}) =>
    JSON.stringify({ v: 1, title: "T", parts: [{ id: "a", title: "A", state: "yours", body: "x" }], ...over });

const errorOf = (r: ParseResult): string | undefined => (r as { error?: string }).error;

const NO_CHECK: BuilderCheckView = { kind: "none" };

const agent = (over: Partial<AgentVM> = {}): AgentVM => ({ id: "t1", name: "loom", task: "x", state: "idle", ...over });

// the file while the judge weighs an approach question: `working` set over a question that lists its approaches
const approachList = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ name: `Approach ${i}`, description: "", facts: [] }));
const waitQuestion = (n = 7): BrainstormQuestion => ({
    n: 4,
    text: "Which way?",
    part: "a",
    approaches: approachList(n),
});
// the judge's wait as Arc shows it: its record of the judge says the judge is weighing
const waitFile = (over: Partial<BrainstormFile> = {}): BrainstormFile =>
    file({ question: waitQuestion(), working: "Weighing the approaches.", judging: true, ...over });

describe("parseBrainstorm", () => {
    it("rejects invalid json", () => {
        const r = parseBrainstorm("{nope");
        expect(r.ok).toBe(false);
        expect(errorOf(r).startsWith("brainstorm.json is not valid JSON:")).toBe(true);
    });

    it("rejects a version other than 1, naming it", () => {
        const r = parseBrainstorm(raw({ v: 2 }));
        expect(errorOf(r)).toContain("2");
        expect(errorOf(r)).toContain("version");
    });

    it("rejects a missing or non-string title", () => {
        for (const title of [undefined, 5]) {
            const r = parseBrainstorm(raw({ title }));
            expect(errorOf(r)).toContain("title");
        }
    });

    it("rejects a missing parts array", () => {
        const r = parseBrainstorm(raw({ parts: undefined }));
        expect(errorOf(r)).toContain("parts");
    });

    it("rejects a part with an unknown state, naming the part and the state", () => {
        const r = parseBrainstorm(raw({ parts: [{ id: "p1", title: "P", state: "maybe", body: "" }] }));
        expect(errorOf(r)).toContain("p1");
        expect(errorOf(r)).toContain("maybe");
    });

    it("rejects duplicate part ids, naming the id", () => {
        const p = { id: "dup", title: "P", state: "yours", body: "" };
        const r = parseBrainstorm(raw({ parts: [p, p] }));
        expect(errorOf(r)).toContain("dup");
    });

    it("defaults the optional fields", () => {
        const r = parseBrainstorm(raw());
        expect(r.ok).toBe(true);
        if (!r.ok) {
            return;
        }
        expect(r.file).toMatchObject({
            v: 1,
            title: "T",
            spec: "",
            question: null,
            working: null,
            history: [],
            done: false,
            check: null,
            run: null,
        });
        expect(r.file.parts[0]).toMatchObject({ id: "a", state: "yours", body: "x" });
        expect(r.file.kickoff).toBeUndefined();
    });

    it.each([
        ["branch", "branch"],
        ["main", "main"],
        [null, null],
        ["elsewhere", null],
        [undefined, null],
    ])("reads a kickoff record whose landing is %s", (landing, want) => {
        const kickoff = { effort: "e-1", done: "D", notdoing: "N", failedif: "F", landing };
        const r = parseBrainstorm(raw({ kickoff }));
        expect(r.ok && r.file.kickoff).toEqual({
            effort: "e-1",
            done: "D",
            notdoing: "N",
            failedif: "F",
            landing: want,
        });
    });

    it.each([
        ["a string", "k"],
        ["a record with no effort", { done: "D", landing: "main" }],
    ])("rejects a kickoff that is %s", (_, kickoff) => {
        expect(errorOf(parseBrainstorm(raw({ kickoff })))).toContain("kickoff");
    });

    it("turns a bare-string call into {text} and keeps the P4 additions", () => {
        const r = parseBrainstorm(
            raw({
                compacted: 1234,
                check: {
                    yours: [{ q: "Q?", why: "w", a: "ans", into: "a" }],
                    calls: ["bare", { text: "with part", part: "a" }],
                    answered: ["done one"],
                    touched: ["a"],
                },
            })
        );
        expect(r.ok).toBe(true);
        if (!r.ok) {
            return;
        }
        expect(r.file.compacted).toBe(1234);
        expect(r.file.check?.calls).toEqual([{ text: "bare" }, { text: "with part", part: "a" }]);
        expect(r.file.check?.yours[0]).toEqual({ q: "Q?", why: "w", a: "ans", into: ["a"] });
        expect(r.file.check?.touched).toEqual(["a"]);
        expect(r.file.check?.answered).toEqual(["done one"]);
    });

    it("reads a blank builder answer as unanswered, as the judge does", () => {
        const r = parseBrainstorm(
            raw({
                check: {
                    yours: [
                        { q: "Q?", a: "" },
                        { q: "R?", a: "  " },
                    ],
                    calls: [],
                    answered: [],
                },
            })
        );
        expect(r.ok).toBe(true);
        if (!r.ok) {
            return;
        }
        expect(r.file.check?.yours).toEqual([{ q: "Q?" }, { q: "R?" }]);
    });

    it("reads a blank working or run as not set", () => {
        const r = parseBrainstorm(raw({ working: "", run: " " }));
        expect(r.ok).toBe(true);
        if (!r.ok) {
            return;
        }
        expect(r.file.working).toBeNull();
        expect(r.file.run).toBeNull();
    });

    it("reads a builder question's into as a string or a list, and its label, part and options", () => {
        const options = [
            { label: "Resolve itself", detail: "once caught up", pick: true, pros: ["no rota"], cons: ["flaps"] },
            { label: "Someone closes it", cons: ["toil"] },
            { detail: "no label, dropped" },
        ];
        const r = parseBrainstorm(
            raw({
                check: {
                    yours: [
                        { q: "Old?", into: "anti" },
                        { q: "New?", label: "Short", part: "a", into: ["a", "", "b"], options },
                        { q: "None?", into: "" },
                    ],
                    calls: [],
                    answered: [],
                },
            })
        );
        expect(r.ok).toBe(true);
        if (!r.ok) {
            return;
        }
        expect(r.file.check?.yours).toEqual([
            { q: "Old?", into: ["anti"] },
            {
                q: "New?",
                label: "Short",
                part: "a",
                into: ["a", "b"],
                options: [
                    {
                        label: "Resolve itself",
                        detail: "once caught up",
                        pick: true,
                        pros: ["no rota"],
                        cons: ["flaps"],
                    },
                    { label: "Someone closes it", detail: "", cons: ["toil"] },
                ],
            },
            { q: "None?" },
        ]);
    });

    it("accepts a question.part that names no part", () => {
        const r = parseBrainstorm(raw({ question: { n: 3, text: "Why?", part: "ghost" } }));
        expect(r.ok && r.file.question).toEqual({ n: 3, text: "Why?", part: "ghost" });
    });

    it("reads history entries", () => {
        const r = parseBrainstorm(
            raw({
                history: [
                    { kind: "question", n: 1, q: "q1", a: "a1", into: ["a"] },
                    { kind: "recon", q: "rq", a: "ra", into: ["b"] },
                ],
            })
        );
        expect(r.ok && r.file.history).toEqual([
            { kind: "question", n: 1, q: "q1", a: "a1", into: ["a"] },
            { kind: "recon", q: "rq", a: "ra", into: ["b"] },
        ]);
    });
});

describe("brainstorm paths", () => {
    it("builds the file path with the separator of the cwd", () => {
        expect(brainstormFilePath("C:\\proj", "lag")).toBe("C:\\proj\\.superpowers\\brainstorm\\lag\\brainstorm.json");
        expect(brainstormFilePath("/home/p/", "lag")).toBe("/home/p/.superpowers/brainstorm/lag/brainstorm.json");
    });

    it("parses a path back, with either separator", () => {
        expect(parseBrainstormPath("C:\\proj\\.superpowers\\brainstorm\\lag\\brainstorm.json")).toEqual({
            cwd: "C:\\proj",
            topic: "lag",
        });
        expect(parseBrainstormPath("/home/p/.superpowers/brainstorm/lag/brainstorm.json")).toEqual({
            cwd: "/home/p",
            topic: "lag",
        });
        expect(parseBrainstormPath("/home/p/.superpowers/design/lag/canvas.json")).toBeNull();
    });
});

describe("counts and gates", () => {
    const f = file({
        parts: [part("a", "yours"), part("b", "guess"), part("c", "guess"), part("d", "asked"), part("e", "open")],
    });

    it("counts yours, guesses, and asked plus open", () => {
        expect(brainstormCounts(f)).toEqual({ yours: 1, guesses: 2, open: 2 });
    });

    it("canCheck needs done, at least one part and every part yours", () => {
        expect(canCheck(file({ done: true, parts: [part("a", "yours")] }))).toBe(true);
        expect(canCheck(file({ done: false, parts: [part("a", "yours")] }))).toBe(false);
        expect(canCheck(file({ done: true, parts: [] }))).toBe(false);
        expect(canCheck(file({ done: true, parts: [part("a", "yours"), part("b", "guess")] }))).toBe(false);
    });

    it("canCheck waits for a question still open, one about no part included", () => {
        const q = { n: 6, text: "Run the reviewer?", part: "" };
        expect(canCheck(file({ done: true, question: q, parts: [part("a", "yours")] }))).toBe(false);
    });

    it("canCheck never offers the builder check on a kickoff", () => {
        expect(canCheck(kickoffFile())).toBe(false);
    });

    it("confirmableGuesses counts plain guesses, not changed parts", () => {
        const g = file({
            parts: [part("a", "guess"), part("b", "guess", { was: "old" }), part("c", "guess"), part("d", "yours")],
        });
        expect(confirmableGuesses(g)).toBe(2);
    });

    it("isAsking is a question with no working line", () => {
        const q = { n: 1, text: "?", part: "a" };
        expect(isAsking(file({ question: q }))).toBe(true);
        expect(isAsking(file({ question: q, working: "Writing" }))).toBe(false);
        expect(isAsking(file())).toBe(false);
    });

    it("asksUser needs the agent at its prompt", () => {
        const wait = brainstormWait(file({ question: { n: 1, text: "?", part: "a" } }), NO_CHECK);
        expect(asksUser(wait, { state: "idle" })).toBe(true);
        expect(asksUser(wait, { state: "working", atPrompt: true })).toBe(true);
        expect(asksUser(wait, { state: "working" })).toBe(false);
        expect(asksUser(null, { state: "idle" })).toBe(false);
    });
});

describe("withBrainstorm", () => {
    const f = brainstormWait(file({ question: { n: 2, text: "?", part: "a" } }), NO_CHECK);

    it("overlays asking with the time since it went idle", () => {
        const a = withBrainstorm(agent({ idleSince: 1000 }), f, 6000);
        expect(a.state).toBe("asking");
        expect(a.blockedMs).toBe(5000);
    });

    it("returns the same object when it is not asking", () => {
        const a = agent({ idleSince: 1000 });
        expect(withBrainstorm(a, null, 6000)).toBe(a);
        const busy = agent({ state: "working" });
        expect(withBrainstorm(busy, f, 6000)).toBe(busy);
    });
});

describe("settleSent", () => {
    const sent: SentLine = { at: 1000, modifiedMs: 500, kind: "answer" };

    it("holds while the file is unchanged and the agent has not ended a turn since", () => {
        expect(settleSent(sent, 500, { state: "working" })).toBe(sent);
        expect(settleSent(sent, 500, { state: "idle", idleSince: 900 })).toBe(sent);
        expect(settleSent(sent, 500, undefined)).toBe(sent);
    });

    it("settles once the file changes and the agent is not at work", () => {
        expect(settleSent(sent, 600, { state: "idle", idleSince: 900 })).toBeNull();
        expect(settleSent(sent, 600, undefined)).toBeNull();
        expect(settleSent({ ...sent, modifiedMs: null }, 600, { state: "asking" })).toBeNull();
    });

    it("holds through a write mid-turn, until that turn ends", () => {
        expect(settleSent(sent, 600, { state: "working" })).toBe(sent);
        expect(settleSent(sent, 600, { state: "asking", midTurn: true })).toBe(sent);
        expect(settleSent(sent, 600, { state: "idle", idleSince: 1500 })).toBeNull();
    });

    it("settles once the agent's turn ends after the send without a write", () => {
        expect(settleSent(sent, 500, { state: "idle", idleSince: 1500 })).toBeNull();
    });

    it("nothing sent stays nothing", () => {
        expect(settleSent(null, 500, { state: "idle", idleSince: 1500 })).toBeNull();
    });
});

describe("a sent check", () => {
    const ready = file({ done: true, parts: [part("a", "yours")] });
    const check: SentLine = { at: 1000, modifiedMs: 500, kind: "check" };
    const ended = { state: "idle" as const, idleSince: 1500 };

    it("is what the check action sends; an answer is an answer and anything else a line", () => {
        expect(sentKind({ kind: "check" })).toBe("check");
        expect(sentKind({ kind: "answer", text: "x" })).toBe("answer");
        expect(sentKind({ kind: "builder-answer", text: "x" })).toBe("line");
        expect(sentKind({ kind: "confirm-all" })).toBe("line");
    });

    // Arc's record, not the file, says whether the builder is reading (builderCheckView), so a check settles like any
    // line and leaves its send time behind (nextSentCheckAt)
    it("settles like any line once the turn that took it ends", () => {
        expect(settleSent(check, 500, ended)).toBeNull();
        expect(settleSent(check, 500, { state: "working" })).toBe(check);
    });

    it("shows the builder reading, with no review head and no second check to press", () => {
        const s = shownFile(ready, check, false);
        expect(s.working).toBe("A builder is reading the design.");
        expect(mainView(s, false)).toBe("working");
        expect(leftPanel(s)).toBe("none");
        expect(sendBlocker({ kind: "check" }, s)).toBe(
            "The agent is still working; check with a builder once it is done"
        );
    });

    it("is sendable only while the agent is not working", () => {
        expect(reviewHead(ready).action).toBe("check");
        expect(sendBlocker({ kind: "check" }, ready)).toBeNull();
        expect(sendBlocker({ kind: "check" }, null)).toBeNull();
        expect(sendBlocker({ kind: "check" }, { ...ready, working: "Writing it" })).not.toBeNull();
        expect(sendBlocker({ kind: "confirm-all" }, { ...ready, working: "Writing it" })).toBeNull();
    });
});

describe("terminalAnswer", () => {
    const asking = file({ question: { n: 2, text: "?", part: "a" }, parts: [part("a", "asked")] });
    const working = { state: "working" as const };

    it("reads a turn started after the file asked as an answer typed in the terminal", () => {
        const sent = terminalAnswer(asking, 500, working, 1000);
        expect(sent).toEqual({ at: 1000, modifiedMs: 500, kind: "answer" });
        expect(shownFile(asking, sent, false).question).toBeNull();
    });

    it("settles like a sent answer once that turn ends", () => {
        const sent = terminalAnswer(asking, 500, working, 1000);
        expect(settleSent(sent, 500, { state: "idle", idleSince: 1500 })).toBeNull();
    });

    it("leaves a question the agent wrote during its current turn showing", () => {
        expect(terminalAnswer(asking, 1200, working, 1000)).toBeNull();
    });

    it("reads a turn after the judge delivered as taking in its result, not an answer", () => {
        for (const state of ["answered", "failed"] as const) {
            const agent = { ...working, brainstormJudge: { state, ts: 800 } };
            const sent = terminalAnswer(asking, 500, agent, 1000);
            expect(sent).toEqual({ at: 1000, modifiedMs: 500, kind: "judged" });
            const shown = shownFile(asking, sent, false);
            expect(shown.working).toBe("Taking in the judge’s result.");
            expect(treeLine(shown, null).text).toBe("taking in the judge’s result");
        }
    });

    it("still reads an answer when the judge's record predates the file or the judge was stopped", () => {
        expect(
            terminalAnswer(asking, 500, { ...working, brainstormJudge: { state: "answered", ts: 400 } }, 1000)?.kind
        ).toBe("answer");
        expect(
            terminalAnswer(asking, 500, { ...working, brainstormJudge: { state: "stopped", ts: 800 } }, 1000)?.kind
        ).toBe("answer");
    });

    it("needs an open question, a working agent and both stamps", () => {
        expect(terminalAnswer(file(), 500, working, 1000)).toBeNull();
        expect(terminalAnswer(asking, 500, { state: "idle" }, 1000)).toBeNull();
        expect(terminalAnswer(asking, 500, undefined, 1000)).toBeNull();
        expect(terminalAnswer(asking, 500, working, undefined)).toBeNull();
        expect(terminalAnswer(asking, null, working, 1000)).toBeNull();
    });
});

describe("builderCheckView", () => {
    const ready = file({ done: true, parts: [part("a", "yours")] });
    const checked = file({ ...ready, check: { yours: [], calls: [], answered: [] } });
    const rec = (state: BuilderCheckRecord["state"], over: Partial<BuilderCheckRecord> = {}): BuilderCheckRecord => ({
        state,
        ts: 1000,
        ...over,
    });
    const idleBefore = { state: "idle" as const, idleSince: 900 };
    const working = { state: "working" as const };
    const TAKING_IN = { kind: "pending", stage: "taking-in", text: "Taking in the builder's questions." };
    const NOT_STARTED = { kind: "failed", reason: "The agent ended its turn without starting the builder check." };

    it("is none with no record and no check sent", () => {
        expect(builderCheckView(undefined, null, ready, 500, idleBefore)).toEqual({ kind: "none" });
    });

    it("is pending while a builder reads, whatever the agent or the file does", () => {
        const reading = { kind: "pending", stage: "reading", text: "A builder is reading the design." };
        expect(builderCheckView(rec("reading"), null, ready, 500, idleBefore)).toEqual(reading);
        expect(builderCheckView(rec("reading"), null, ready, 2000, { state: "idle", idleSince: 1500 })).toEqual(
            reading
        );
    });

    it("answered is pending until the agent's turn ends after the delivery", () => {
        expect(builderCheckView(rec("answered"), null, ready, 500, idleBefore)).toEqual(TAKING_IN);
        expect(builderCheckView(rec("answered"), null, ready, 500, working)).toEqual(TAKING_IN);
        expect(builderCheckView(rec("answered"), null, ready, 500, { state: "idle", idleSince: 1500 })).toEqual({
            kind: "none",
        });
    });

    it("answered is pending until the file is written after the delivery while the agent is not working", () => {
        expect(builderCheckView(rec("answered"), null, ready, 1200, working)).toEqual(TAKING_IN);
        expect(builderCheckView(rec("answered"), null, ready, 1000, idleBefore)).toEqual(TAKING_IN);
        expect(builderCheckView(rec("answered"), null, checked, 1200, idleBefore)).toEqual({ kind: "none" });
    });

    it("answered stays taken through a later turn, one that started after the agent wrote the questions in", () => {
        expect(builderCheckView(rec("answered"), null, ready, 1200, working, 1500)).toEqual({ kind: "none" });
        // the turn that takes them in started before its own write
        expect(builderCheckView(rec("answered"), null, ready, 1200, working, 1100)).toEqual(TAKING_IN);
        expect(builderCheckView(rec("answered"), null, ready, 900, working, 1500)).toEqual(TAKING_IN);
    });

    it("answered stays taken through a later turn that writes the file itself", () => {
        // the taking-in turn wrote at 1200 and ended at 1300: the poller marks the record taken
        const taken = nextCheckTakenTs(null, rec("answered"), 1200, { state: "idle", idleSince: 1300 }, 1100);
        expect(taken).toBe(1000);
        // a later turn started at 1500 and wrote at 1600
        expect(nextCheckTakenTs(taken, rec("answered"), 1600, working, 1500)).toBe(1000);
        expect(builderCheckView(rec("answered"), null, ready, 1600, working, 1500, taken)).toEqual({ kind: "none" });
        // not yet taken, and a newer answered record is not covered by the old mark
        expect(nextCheckTakenTs(null, rec("answered"), 1200, working, 1100)).toBeNull();
        expect(nextCheckTakenTs(1000, rec("answered", { ts: 2000 }), 1200, working, 1100)).toBeNull();
        expect(builderCheckView(rec("answered", { ts: 2000 }), null, ready, 2200, working, 2100, 1000)).toEqual(
            TAKING_IN
        );
    });

    it("failed shows its reason while the file has no check, and hides once it has one", () => {
        const failed = rec("failed", { reason: "The builder ended without its questions." });
        expect(builderCheckView(failed, null, ready, 500, idleBefore)).toEqual({
            kind: "failed",
            reason: "The builder ended without its questions.",
        });
        expect(builderCheckView(failed, null, checked, 500, idleBefore)).toEqual({ kind: "none" });
    });

    it("fails when the agent ended its turn with no record newer than the check it was sent", () => {
        expect(builderCheckView(undefined, 2000, ready, 500, idleBefore)).toEqual(NOT_STARTED);
        expect(builderCheckView(rec("answered"), 2000, ready, 500, idleBefore)).toEqual(NOT_STARTED);
        expect(builderCheckView(rec("failed", { reason: "old" }), 2000, ready, 500, idleBefore)).toEqual(NOT_STARTED);
        expect(builderCheckView(rec("reading", { ts: 2500 }), 2000, ready, 500, idleBefore).kind).toBe("pending");
    });
});

describe("nextSentCheckAt", () => {
    const check: SentLine = { at: 1000, modifiedMs: 500, kind: "check" };

    it("keeps a check's send time once the agent has taken it", () => {
        expect(nextSentCheckAt(null, check, check, undefined)).toBeNull();
        expect(nextSentCheckAt(null, check, null, undefined)).toBe(1000);
        expect(nextSentCheckAt(null, { ...check, kind: "line" as const }, null, undefined)).toBeNull();
        expect(nextSentCheckAt(1000, null, null, undefined)).toBe(1000);
    });

    it("clears it once a record newer than it appears, and keeps it past an older one", () => {
        expect(nextSentCheckAt(1000, null, null, { state: "reading", ts: 1200 })).toBeNull();
        expect(nextSentCheckAt(null, check, null, { state: "reading", ts: 1200 })).toBeNull();
        expect(nextSentCheckAt(1000, null, null, { state: "failed", ts: 800 })).toBe(1000);
    });
});

describe("shownFile", () => {
    const q = { n: 3, text: "?", part: "a" };
    const f = file({ question: q, parts: [part("a", "asked")] });

    it("is the file itself with nothing pending", () => {
        expect(shownFile(f, null, false)).toBe(f);
    });

    it("reads a pending answer as the agent writing it up, the question closed", () => {
        const s = shownFile(f, { at: 1, modifiedMs: 1, kind: "answer" }, false);
        expect(s.working).toBe("Writing up your answer.");
        expect(s.question).toBeNull();
        expect(isAsking(s)).toBe(false);
        expect(partView(s, s.parts[0])).toBe("writing");
        expect(treeLine(s, null).text).toBe("writing up your answer");
    });

    it("reads another pending line as working, the question kept", () => {
        const s = shownFile(f, { at: 1, modifiedMs: 1, kind: "line" }, false);
        expect(s.working).toBe("Taking in your change.");
        expect(s.question).toBe(q);
        expect(isAsking(s)).toBe(false);
        expect(approveBlocker(s)).toBe("The agent is writing; this opens when it is done");
    });

    it("leaves a working line the file sets itself alone", () => {
        const w = file({ working: "Writing it" });
        expect(shownFile(w, { at: 1, modifiedMs: 1, kind: "answer" }, false)).toBe(w);
    });
});

describe("judgeWait", () => {
    it("is the file's working over a question that lists approaches, while no line is pending", () => {
        expect(judgeWait(waitFile(), false)).toBe(true);
        expect(judgeWait(waitFile(), true)).toBe(false);
    });

    it("is not any other wait: no approaches, no question, or no working", () => {
        expect(judgeWait(waitFile({ question: { ...waitQuestion(), approaches: [] } }), false)).toBe(false);
        expect(judgeWait(waitFile({ question: { ...waitQuestion(), approaches: undefined } }), false)).toBe(false);
        expect(judgeWait(waitFile({ question: null }), false)).toBe(false);
        expect(judgeWait(waitFile({ working: null }), false)).toBe(false);
    });

    it("is not background work on a judged question that keeps its approaches, with no judge weighing", () => {
        const rerunnable = waitFile({ judging: undefined, working: "Measuring option 2's cost." });
        expect(judgeWait(rerunnable, false)).toBe(false);
        expect(mainView(rerunnable, false)).toBe("working");
        expect(stopsJudge({ kind: "answer", text: "x" }, rerunnable, false)).toBe(false);
    });
});

describe("shownFile during the judge's wait", () => {
    it("reads an answer sent in the wait as the agent writing it up, the question closed", () => {
        const f = waitFile();
        const s = shownFile(f, { at: 1, modifiedMs: 1, kind: "answer" }, true);
        expect(s.working).toBe("Writing up your answer.");
        expect(s.question).toBeNull();
    });

    it("reads Skip sent in the wait as a change taken in, the question kept, so the wait is over", () => {
        const f = waitFile();
        const s = shownFile(f, { at: 1, modifiedMs: 1, kind: "line" }, true);
        expect(s.working).toBe("Taking in your change.");
        expect(s.question).toBe(f.question);
        expect(mainView(s, false, true)).toBe("working");
        expect(checkMain({ ...s, check: { yours: [], calls: [], answered: [] } }, false, true)).toBe("working");
    });

    it("is the file itself with nothing sent", () => {
        const f = waitFile();
        expect(shownFile(f, null, true)).toBe(f);
    });

    it("is the judge's wait only while Arc's record says the judge is weighing", () => {
        expect(mainView(shownFile(waitFile({ judging: undefined }), null, true), false)).toBe("judging");
        expect(mainView(shownFile(waitFile(), null, false), false)).toBe("working");
    });

    it("leaves any other working file alone, a line sent or not", () => {
        const noApproaches = waitFile({ question: { ...waitQuestion(), approaches: [] } });
        const talkAnswer = file({ working: "Writing it", question: null });
        expect(shownFile(noApproaches, { at: 1, modifiedMs: 1, kind: "line" }, true)).toBe(noApproaches);
        expect(shownFile(talkAnswer, { at: 1, modifiedMs: 1, kind: "answer" }, false)).toBe(talkAnswer);
    });
});

describe("stopsJudge", () => {
    it("is an answer or Skip sent during the wait", () => {
        expect(stopsJudge({ kind: "answer", text: "x" }, waitFile(), false)).toBe(true);
        expect(stopsJudge({ kind: "skip" }, waitFile(), false)).toBe(true);
    });

    it("is not any other line", () => {
        expect(stopsJudge({ kind: "settle" }, waitFile(), false)).toBe(false);
        expect(stopsJudge({ kind: "edit", part: "a", text: "x" }, waitFile(), false)).toBe(false);
        expect(stopsJudge({ kind: "guess" }, waitFile(), false)).toBe(false);
    });

    it("is not an answer once a line is pending, or on a judged question with no working", () => {
        expect(stopsJudge({ kind: "answer", text: "x" }, waitFile(), true)).toBe(false);
        expect(stopsJudge({ kind: "answer", text: "x" }, waitFile({ working: null }), false)).toBe(false);
        expect(stopsJudge({ kind: "answer", text: "x" }, null, false)).toBe(false);
    });
});

describe("treeLine", () => {
    const f = file({ run: "abcdef0123456789" });

    it("names the run by its first 8 chars while Arc knows nothing of it", () => {
        expect(treeLine(f, null)).toEqual({ text: "run abcdef01", runId: "abcdef0123456789" });
    });

    it("says what Arc knows of the run, even while asking", () => {
        const wait = { key: "1", text: "?", reason: "Question 1", line: "asking question 1" };
        expect(treeLine(f, wait, "merged · run abcdef01")).toEqual({
            text: "merged · run abcdef01",
            runId: "abcdef0123456789",
        });
    });

    it("names asking, the builder check, working and the default", () => {
        const q = { n: 4, text: "?", part: "a" };
        const asking = file({ question: q });
        expect(treeLine(asking, brainstormWait(asking, NO_CHECK))).toEqual({ text: "asking question 4" });
        expect(treeLine(file({ check: { yours: [], calls: [], answered: [] } }), null).text).toBe("builder check");
        expect(treeLine(file({ working: "Writing" }), null).text).toBe("writing up your answer");
        expect(treeLine(file(), null)).toEqual({ text: "in progress" });
    });

    it("names the guesses still to confirm when nothing else is going on", () => {
        const f = file({ parts: [part("a", "guess"), part("b", "guess"), part("c", "yours")] });
        expect(treeLine(f, null)).toEqual({ text: "2 guesses to confirm" });
        expect(treeLine(file({ parts: [part("a", "guess")] }), null).text).toBe("1 guess to confirm");
    });

    it("names the judge's wait, not an answer being written up", () => {
        expect(treeLine(waitFile(), null).text).toBe("judge weighing question 4");
    });

    it("reads a kept question with work underway as working, nothing answered", () => {
        const s = shownFile(
            file({ question: { n: 3, text: "?", part: "a" } }),
            { at: 1, modifiedMs: 1, kind: "line" },
            false
        );
        expect(treeLine(s, null).text).toBe("working");
    });
});

describe("brainstormLine", () => {
    it("types every action as its line", () => {
        expect(brainstormLine({ kind: "answer", text: "my answer" })).toBe("my answer");
        expect(brainstormLine({ kind: "guess" })).toBe("brainstorm: guess");
        expect(brainstormLine({ kind: "skip" })).toBe("brainstorm: skip questions");
        expect(brainstormLine({ kind: "confirm-all" })).toBe("brainstorm: confirm every guess");
        expect(brainstormLine({ kind: "edit", part: "p", text: "new" })).toBe("brainstorm: edit p: new");
        expect(brainstormLine({ kind: "keep-all" })).toBe("brainstorm: keep every change");
        expect(brainstormLine({ kind: "check" })).toBe("brainstorm: check");
        expect(brainstormLine({ kind: "builder-answer", text: "x" })).toBe("brainstorm: builder answer: x");
        expect(brainstormLine({ kind: "builder-decide" })).toBe("brainstorm: builder decide");
        expect(brainstormLine({ kind: "approved" })).toBe("brainstorm: approved");
        expect(brainstormLine({ kind: "keep-talking" })).toBe("brainstorm: keep talking");
        expect(brainstormLine({ kind: "run", runId: "r-1" })).toBe("brainstorm: run r-1");
        // the picks' line, which needs the file: sendLine writes it
        expect(brainstormLine({ kind: "settle" })).toBeNull();
    });

    it("joins a multi-line, tab-filled text into one line", () => {
        expect(brainstormLine({ kind: "answer", text: "a\n\tb  c\r\n" })).toBe("a b c");
        expect(brainstormLine({ kind: "edit", part: "p", text: "x\ny" })).toBe("brainstorm: edit p: x y");
    });

    it("types nothing for a blank text", () => {
        expect(brainstormLine({ kind: "answer", text: "  \n " })).toBeNull();
        expect(brainstormLine({ kind: "edit", part: "p", text: "\t" })).toBeNull();
        expect(brainstormLine({ kind: "builder-answer", text: "" })).toBeNull();
    });
});

describe("picks", () => {
    // two changes, a plain guess, one asked, one yours and a note: only the changes and the guess take a pick
    const f = file({
        parts: [
            { id: "grain", title: "Grain", state: "guess", body: "daily", was: "hourly" },
            { id: "torch", title: "Torch", state: "guess", body: "on" },
            { id: "asked", title: "Asked", state: "asked", body: "" },
            { id: "seed", title: "Seed", state: "guess", body: "b", was: "a" },
            { id: "mine", title: "Mine", state: "yours", body: "x" },
            { id: "found", title: "Found", state: "yours", kind: "note", body: "n" },
        ],
    });

    it("takes a pick on every change and every plain guess, in the design's order", () => {
        expect(pickableParts(f).map((p) => p.id)).toEqual(["grain", "torch", "seed"]);
    });

    it("keeps only the picks that fit the part as it is now", () => {
        const picks = { grain: "restore", torch: "keep", seed: "confirm", mine: "keep", gone: "keep" } as const;
        expect(livePicks(f, picks)).toEqual({ grain: "restore" });
        expect(livePicks(f, { torch: "confirm", seed: "keep" })).toEqual({ torch: "confirm", seed: "keep" });
    });

    it("a second press of the same pick takes it back; the other pick replaces it", () => {
        expect(togglePick({}, "grain", "keep")).toEqual({ grain: "keep" });
        expect(togglePick({ grain: "keep" }, "grain", "restore")).toEqual({ grain: "restore" });
        expect(togglePick({ grain: "keep", torch: "confirm" }, "grain", "keep")).toEqual({ torch: "confirm" });
    });

    it("counts what is picked and what is left, and is all picked only with nothing left", () => {
        expect(pickCount(f, { grain: "keep" })).toEqual({ picked: 1, open: 2 });
        expect(allPicked(f, { grain: "keep", torch: "confirm" })).toBe(false);
        expect(allPicked(f, { grain: "keep", torch: "confirm", seed: "restore" })).toBe(true);
        expect(allPicked(file(), {})).toBe(false);
    });

    it("says what is ready and what is left", () => {
        expect(picksLine({ picked: 1, open: 2 })).toBe("1 choice ready to send · 2 decisions still to settle");
        expect(picksLine({ picked: 3, open: 0 })).toBe("3 choices ready to send");
    });

    it("settles in one line, keeps then restores then confirms, each in the design's order", () => {
        expect(settleLine(f, { seed: "keep", torch: "confirm", grain: "keep" })).toBe(
            "brainstorm: settle keep grain, seed; confirm torch"
        );
        expect(settleLine(f, { seed: "restore" })).toBe("brainstorm: settle restore seed");
        expect(settleLine(f, { mine: "keep" })).toBeNull();
    });

    it("a line sent with picks waiting carries them first", () => {
        const picks = { grain: "keep", torch: "confirm" } as const;
        expect(sendLine({ kind: "settle" }, f, picks)).toBe("brainstorm: settle keep grain; confirm torch");
        expect(sendLine({ kind: "answer", text: "why\ndaily?" }, f, picks)).toBe(
            "brainstorm: settle keep grain; confirm torch; then: why daily?"
        );
        expect(sendLine({ kind: "keep-all" }, f, { torch: "confirm" })).toBe(
            "brainstorm: settle confirm torch; then: brainstorm: keep every change"
        );
    });

    it("with no picks a line goes as it is, and a settle or a blank answer has nothing to send", () => {
        expect(sendLine({ kind: "guess" }, f, {})).toBe("brainstorm: guess");
        expect(sendLine({ kind: "settle" }, f, {})).toBeNull();
        expect(sendLine({ kind: "answer", text: " " }, f, { grain: "keep" })).toBeNull();
        expect(sendLine({ kind: "settle" }, null, { grain: "keep" })).toBeNull();
    });

    it("an edit drops its own part's pick and carries the rest", () => {
        const edit = { kind: "edit", part: "torch", text: "off" } as const;
        const picks = { grain: "keep", torch: "confirm" } as const;
        expect(carriedPicks(edit, f, picks)).toEqual({ grain: "keep" });
        expect(sendLine(edit, f, picks)).toBe("brainstorm: settle keep grain; then: brainstorm: edit torch: off");
    });
});

describe("unknown part ids render raw", () => {
    const f = file({
        parts: [part("a", "yours")],
        history: [{ kind: "question", n: 1, q: "q", a: "a", into: ["a", "ghost"] }],
        check: {
            yours: [],
            calls: [{ text: "c1", part: "ghost" }, { text: "c2", part: "a" }, { text: "c3" }],
            answered: [],
        },
    });

    it("partTitle falls back to the id", () => {
        expect(partTitle(f, "a")).toBe("Title a");
        expect(partTitle(f, "ghost")).toBe("ghost");
    });

    it("historyRows shows the raw id and does not throw", () => {
        expect(historyRows(f)[0].into).toEqual([
            { id: "a", title: "Title a" },
            { id: "ghost", title: "ghost" },
        ]);
    });

    it("callsByPart keys an unknown part by its raw id and leaves a partless call out", () => {
        expect(handoffView(f).callsByPart).toEqual({ ghost: ["c1"], a: ["c2"] });
    });
});

describe("historyRows", () => {
    const opts = [
        { label: "Owner first", detail: "d1", pick: true },
        { label: "Platform first", detail: "d2" },
        { label: "Both", detail: "d3" },
    ];

    it("is oldest first, labelled Q<n>, with recon at the top", () => {
        const f = file({
            history: [
                { kind: "question", n: 1, q: "q1", a: "a1", into: [] },
                { kind: "recon", q: "rq", a: "ra", into: [] },
                { kind: "question", n: 2, q: "q2", a: "a2", into: [] },
            ],
        });
        expect(historyRows(f).map((r) => r.label)).toEqual(["Recon", "Q1", "Q2"]);
    });

    it("keys each row by its history entry, so an appended entry leaves the others' keys alone", () => {
        const before = file({
            history: [
                { kind: "question", n: 1, q: "q1", a: "a1", into: [] },
                { kind: "recon", q: "rq", a: "ra", into: [] },
            ],
        });
        const after = file({
            history: [...before.history, { kind: "question", n: 2, q: "q2", a: "a2", into: [] }],
        });
        expect(historyRows(before).map((r) => r.key)).toEqual(["recon:1", "question:0"]);
        expect(historyRows(after).map((r) => r.key)).toEqual(["recon:1", "question:0", "question:2"]);
    });

    it("lists every option offered, the picked one marked, and no separate answer", () => {
        const f = file({
            history: [{ kind: "question", n: 1, q: "q", a: "Platform first", into: [], options: opts, picked: 1 }],
        });
        const [r] = historyRows(f);
        expect(r.options).toEqual([
            { label: "Owner first", detail: "d1", picked: false, agentPick: true },
            { label: "Platform first", detail: "d2", picked: true, agentPick: false },
            { label: "Both", detail: "d3", picked: false, agentPick: false },
        ]);
        expect(r.answer).toBeNull();
        expect(r.ownWords).toBe(false);
    });

    it("keeps why it asked, and has reasons to show while an option not picked says what it is", () => {
        const entry = (over: Partial<HistoryEntry>): HistoryEntry => ({
            kind: "question",
            n: 1,
            q: "q",
            a: "Both",
            into: [],
            options: opts,
            picked: 2,
            ...over,
        });
        const [r] = historyRows(file({ history: [entry({ why: "w" })] }));
        expect([r.why, r.reasons]).toEqual(["w", true]);
        const bare = opts.map((o) => ({ ...o, detail: "" }));
        const [quiet] = historyRows(file({ history: [entry({ options: bare })] }));
        expect([quiet.why, quiet.reasons]).toEqual([null, false]);
        const onlyPicked = [
            { label: "A", detail: "" },
            { label: "Both", detail: "what it is" },
        ];
        const [p] = historyRows(file({ history: [entry({ options: onlyPicked, picked: 1 })] }));
        expect(p.reasons).toBe(false);
    });

    it("recon has no reasons toggle, why or not", () => {
        const [r] = historyRows(file({ history: [{ kind: "recon", q: "rq", why: "w", a: "ra", into: [] }] }));
        expect([r.why, r.reasons]).toEqual([null, false]);
    });

    it("an answer typed instead of an option is drawn after them, in your words", () => {
        const f = file({ history: [{ kind: "question", n: 1, q: "q", a: "Only at night.", into: [], options: opts }] });
        const [r] = historyRows(f);
        expect(r.options.every((o) => !o.picked)).toBe(true);
        expect(r.answer).toBe("Only at night.");
        expect(r.ownWords).toBe(true);
    });

    it("a question with no options shows its answer alone, not as your words", () => {
        const [r] = historyRows(file({ history: [{ kind: "question", n: 1, q: "q", a: "a1", into: [] }] }));
        expect(r.options).toEqual([]);
        expect(r.answer).toBe("a1");
        expect(r.ownWords).toBe(false);
    });

    it("recon shows what it found, falling back to what was asked", () => {
        const f = file({
            history: [
                { kind: "recon", q: "rq1", a: "found", into: [] },
                { kind: "recon", q: "rq2", a: "", into: [] },
            ],
        });
        expect(historyRows(f).map((r) => r.answer)).toEqual(["found", "rq2"]);
    });
});

describe("foldedHistory", () => {
    const offered = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `O${i}`, detail: `d${i}` }));
    const row = (n: number, over: Partial<HistoryEntry> = {}) =>
        historyRows(
            file({ history: [{ kind: "question", n: 1, q: "q", a: "O1", into: [], options: offered(n), ...over }] })
        )[0];

    it("three options show all, nothing folded", () => {
        const r = row(3, { picked: 1 });
        expect(foldedHistory(r, false)).toEqual({ options: r.options, folded: 0 });
    });

    it("more than three show only the picked one and fold the rest", () => {
        const { options, folded } = foldedHistory(row(5, { picked: 1 }), false);
        expect(options.map((o) => o.label)).toEqual(["O1"]);
        expect(folded).toBe(4);
    });

    it("unfolded shows every option", () => {
        const r = row(5, { picked: 1 });
        expect(foldedHistory(r, true)).toEqual({ options: r.options, folded: 0 });
    });

    it("an own-words answer over more than three folds every option and keeps the answer", () => {
        const r = row(6, { a: "Only at night." });
        expect(foldedHistory(r, false)).toEqual({ options: [], folded: 6 });
        expect(r.answer).toBe("Only at night.");
    });
});

describe("question options", () => {
    const opts = [
        { label: "Owner first", detail: "Pages the owner", pick: true },
        { label: "Platform first", detail: "One rota" },
    ];

    it("parse with why and options, the pick kept only when true", () => {
        const r = parseBrainstorm(
            raw({
                question: {
                    n: 4,
                    text: "Who?",
                    part: "a",
                    why: "Every group names a team.",
                    options: [
                        { label: "Owner first", detail: "Pages the owner", pick: true },
                        { label: "Platform first", detail: "One rota", pick: "yes" },
                    ],
                },
            })
        );
        expect(r.ok && r.file.question).toEqual({
            n: 4,
            text: "Who?",
            part: "a",
            why: "Every group names a team.",
            options: opts,
        });
    });

    it("parse pros, cons and the agent's read, dropping blank and non-string lines", () => {
        const r = parseBrainstorm(
            raw({
                question: {
                    n: 2,
                    text: "Which?",
                    read: "Graph adds the most.",
                    options: [
                        { label: "Graph", detail: "d", pros: ["new signal", "", 3], cons: ["pairs"] },
                        { label: "Forecast", detail: "e", pros: "cheap", cons: [] },
                    ],
                },
            })
        );
        const q = r.ok ? r.file.question : null;
        expect(q?.read).toBe("Graph adds the most.");
        expect(q?.options).toEqual([
            { label: "Graph", detail: "d", pros: ["new signal"], cons: ["pairs"] },
            { label: "Forecast", detail: "e" },
        ]);
        expect(q != null && hasProsCons(q)).toBe(true);
        expect(hasProsCons({ n: 1, text: "Q", part: "", options: [{ label: "A", detail: "" }] })).toBe(false);
        expect(hasProsCons({ n: 1, text: "Q", part: "" })).toBe(false);
    });

    it("keep a history entry's why", () => {
        const r = parseBrainstorm(raw({ history: [{ kind: "question", n: 1, q: "q", why: "w", a: "a", into: [] }] }));
        expect(r.ok && r.file.history[0].why).toBe("w");
    });

    it("a file without them reads as before", () => {
        const r = parseBrainstorm(
            raw({ question: { n: 1, text: "Q" }, history: [{ kind: "question", n: 1, q: "q", a: "a", into: [] }] })
        );
        expect(r.ok && r.file.question).toEqual({ n: 1, text: "Q", part: "" });
        expect(r.ok && r.file.history[0]).toEqual({ kind: "question", n: 1, q: "q", a: "a", into: [] });
    });

    it("drop an option with no label and a malformed options field, without failing the file", () => {
        const r = parseBrainstorm(
            raw({ question: { n: 1, text: "Q", options: [{ detail: "x" }, { label: " " }, "B", { label: "C" }] } })
        );
        expect(r.ok && r.file.question?.options).toEqual([{ label: "C", detail: "" }]);
        const bad = parseBrainstorm(raw({ question: { n: 1, text: "Q", options: "A or B" } }));
        expect(bad.ok && bad.file.question).toEqual({ n: 1, text: "Q", part: "" });
    });

    it("keep a history entry's picked index only when it names one of its options", () => {
        const entry = (picked: unknown) =>
            parseBrainstorm(
                raw({ history: [{ kind: "question", n: 1, q: "q", a: "a", into: [], options: opts, picked }] })
            );
        const picked = (r: ParseResult) => (r.ok ? r.file.history[0].picked : "error");
        expect(picked(entry(1))).toBe(1);
        expect(picked(entry(0))).toBe(0);
        expect(picked(entry(2))).toBeUndefined();
        expect(picked(entry(-1))).toBeUndefined();
        expect(picked(entry(0.5))).toBeUndefined();
        expect(picked(entry("1"))).toBeUndefined();
        const r = entry(1);
        expect(r.ok && r.file.history[0].options).toEqual(opts);
    });

    it("read a history entry's picked index against the options as the agent wrote them, label-less ones included", () => {
        const written = [{ label: "", detail: "half-written" }, { label: "Keep" }, { label: "Rewrite" }];
        const entry = (picked: number) =>
            parseBrainstorm(
                raw({ history: [{ kind: "question", n: 1, q: "q", a: "", into: [], options: written, picked }] })
            );
        const pick = (r: ParseResult) => (r.ok ? r.file.history[0] : null);
        const keep = pick(entry(1));
        expect(keep?.options?.[keep.picked!]?.label).toBe("Keep");
        const rewrite = pick(entry(2));
        expect(rewrite?.options?.[rewrite.picked!]?.label).toBe("Rewrite");
        expect(pick(entry(0))?.picked).toBeUndefined();
    });

    it("drop from the parts the mockups only a passed-over option showed, once an answer picks", () => {
        const directions = [
            { label: "Cards", detail: "", boards: ["Cards.dc.html", "Shared.dc.html"], spikes: ["spike/cards.html"] },
            { label: "List", detail: "", boards: ["List.dc.html", "Shared.dc.html"], spikes: ["spike/list.html"] },
        ];
        const part = {
            id: "a",
            title: "A",
            state: "yours",
            body: "x",
            boards: ["Cards.dc.html", "List.dc.html", "Shared.dc.html", "Every.dc.html"],
            spikes: ["spike/cards.html", "spike/list.html"],
        };
        const parsed = (h: Record<string, unknown>) => {
            const r = parseBrainstorm(
                raw({
                    parts: [part],
                    history: [{ kind: "question", n: 1, q: "q", a: "a", into: [], options: directions, ...h }],
                })
            );
            return r.ok ? r.file.parts[0] : null;
        };
        expect(parsed({ picked: 0 })).toMatchObject({
            boards: ["Cards.dc.html", "Shared.dc.html", "Every.dc.html"],
            spikes: ["spike/cards.html"],
        });
        expect(parsed({})).toMatchObject({ boards: part.boards, spikes: part.spikes });
    });

    it("number the options from 1", () => {
        expect([0, 1, 2, 3].map(optionNumber)).toEqual(["1", "2", "3", "4"]);
    });
});

describe("mainView", () => {
    const q = { n: 1, text: "Q", part: "a" };

    it("is the question while it asks, the working note while the agent writes, else the design", () => {
        expect(mainView(file({ question: q }), false)).toBe("question");
        expect(mainView(file({ working: "w" }), false)).toBe("working");
        expect(mainView(file({ question: q, working: "w" }), false)).toBe("working");
        expect(mainView(file(), false)).toBe("design");
    });

    it("the design opened over either shows the design", () => {
        expect(mainView(file({ question: q }), true)).toBe("design");
        expect(mainView(file({ working: "w" }), true)).toBe("design");
    });

    it("is judging while the judge weighs the approaches, a rerun's earlier options included", () => {
        expect(mainView(waitFile(), false)).toBe("judging");
        const rerun = waitFile({
            question: {
                ...waitQuestion(),
                options: [{ label: "A", detail: "" }],
                read: "old",
                judge: { kind: "weighed", added: [], dropped: [] },
            },
        });
        expect(mainView(rerun, false)).toBe("judging");
    });

    it("is working, not judging, with a line pending, no approaches or no question", () => {
        expect(mainView(waitFile(), false, true)).toBe("working");
        expect(mainView(waitFile({ question: { ...waitQuestion(), approaches: [] } }), false)).toBe("working");
        expect(mainView(waitFile({ question: { ...waitQuestion(), approaches: undefined } }), false)).toBe("working");
        expect(mainView(waitFile({ question: null }), false)).toBe("working");
    });

    it("is the question once the wait ends with options and no working", () => {
        expect(mainView(waitFile({ working: null }), false)).toBe("question");
    });

    it("the design opened over the wait shows the design, and the way back is judging", () => {
        expect(mainView(waitFile(), true)).toBe("design");
        expect(designUnder(waitFile(), true)).toBe("judging");
        expect(designUnder(waitFile(), true, true)).toBe("working");
    });
});

describe("pickableOptions", () => {
    const options = ["A", "B", "C", "D", "E"].map((label) => ({ label, detail: "" }));
    const many = Array.from({ length: 11 }, (_, i) => ({ label: `O${i + 1}`, detail: "" }));
    const q = { n: 1, text: "Q", part: "a", options: options.slice(0, 3) };
    const s = { designOpen: false, removed: false };
    const check = { yours: [], calls: [], answered: [] };

    it("is the options the question view draws", () => {
        expect(pickableOptions(file({ question: q }), s)).toBe(3);
        expect(pickableOptions(file({ question: { ...q, options: undefined } }), s)).toBe(0);
    });

    it("takes every option up to the nine digit keys", () => {
        expect(pickableOptions(file({ question: { ...q, options } }), s)).toBe(5);
        expect(pickableOptions(file({ question: { ...q, options: many } }), s)).toBe(9);
    });

    it("is none when nothing draws them: no file, the agent writing, the design open, the file gone", () => {
        expect(pickableOptions(null, s)).toBe(0);
        expect(pickableOptions(file({ question: q, working: "w" }), s)).toBe(0);
        expect(pickableOptions(file({ question: q }), { ...s, designOpen: true })).toBe(0);
        expect(pickableOptions(file({ question: q }), { ...s, removed: true })).toBe(0);
    });

    it("in the check, is the talk question's options while it is the main area", () => {
        const builder = { q: "B?", options: options.slice(0, 2) };
        const f = file({ question: q, check: { ...check, yours: [builder] } });
        expect(pickableOptions(f, s)).toBe(3);
        expect(pickableOptions({ ...f, working: "w" }, s)).toBe(0);
    });

    it("in the check, is the open builder question's options once no talk question is asked", () => {
        const yours = [
            { q: "done", a: "yes", options },
            { q: "B?", options: options.slice(0, 2) },
        ];
        expect(pickableOptions(file({ check: { ...check, yours } }), s)).toBe(2);
        expect(pickableOptions(file({ check: { ...check, yours: [{ q: "B?" }] } }), s)).toBe(0);
    });

    it("in the check, is none on the review, whether opened over a question or with nothing left to ask", () => {
        const yours = [{ q: "B?", options }];
        expect(pickableOptions(file({ question: q, check: { ...check, yours } }), { ...s, designOpen: true })).toBe(0);
        expect(pickableOptions(file({ check: { ...check, yours: [{ q: "B?", a: "yes", options }] } }), s)).toBe(0);
    });

    it("during the judge's wait, is the approaches the pane draws as the rows, up to the digit keys", () => {
        expect(pickableOptions(waitFile(), s)).toBe(7);
        expect(pickableOptions(waitFile({ question: waitQuestion(12) }), s)).toBe(9);
        expect(pickableOptions(waitFile({ question: waitQuestion(2) }), s)).toBe(2);
        expect(pickableOptions(waitFile({ question: waitQuestion(2) }), { ...s, sent: null })).toBe(2);
    });

    it("during the judge's wait in the check, is the approaches too", () => {
        expect(pickableOptions(waitFile({ check }), s)).toBe(7);
        expect(pickableOptions(waitFile({ check, question: waitQuestion(3) }), s)).toBe(3);
    });

    it("is none during the wait with a line sent or the design open", () => {
        const sent = { at: 1, modifiedMs: 1, kind: "line" } as const;
        expect(pickableOptions(waitFile(), { ...s, sent })).toBe(0);
        expect(pickableOptions(waitFile({ check }), { ...s, sent })).toBe(0);
        expect(pickableOptions(waitFile(), { ...s, designOpen: true })).toBe(0);
    });
});

describe("checkMain", () => {
    const check = { yours: [], calls: [], answered: [] };
    const q = { n: 6, text: "Q", part: "" };
    const open = { q: "B?" };

    it("asks the talk question first, then the first unanswered builder question, else the review", () => {
        expect(checkMain(file({ question: q, check: { ...check, yours: [open] } }), false)).toBe("question");
        expect(checkMain(file({ check: { ...check, yours: [{ q: "A?", a: "yes" }, open] } }), false)).toBe("builder");
        expect(checkMain(file({ check: { ...check, yours: [{ q: "A?", a: "yes" }] } }), false)).toBe("review");
        expect(checkMain(file({ check }), false)).toBe("review");
    });

    it("shows the agent writing over any question", () => {
        expect(checkMain(file({ question: q, working: "w", check: { ...check, yours: [open] } }), false)).toBe(
            "working"
        );
    });

    it("is the review when the design is opened over a question or the agent writing", () => {
        expect(checkMain(file({ question: q, check: { ...check, yours: [open] } }), true)).toBe("review");
        expect(checkMain(file({ working: "w", check }), true)).toBe("review");
    });

    it("is judging while the judge weighs the approaches, working with a line pending or none listed", () => {
        const f = waitFile({ check: { ...check, yours: [open] } });
        expect(checkMain(f, false)).toBe("judging");
        expect(checkMain(f, false, true)).toBe("working");
        expect(checkMain({ ...f, question: { ...waitQuestion(), approaches: [] } }, false)).toBe("working");
        expect(checkMain({ ...f, question: null }, false)).toBe("working");
        expect(checkMain(f, true)).toBe("review");
        expect(checkUnder(f, true)).toBe("judging");
        expect(checkUnder(f, true, true)).toBe("working");
    });
});

describe("lineBox", () => {
    const check = { yours: [], calls: [], answered: [] };
    const q = { n: 6, text: "Q", part: "" };

    it("is offered with no question open: the design after done, parts awaiting keep or restore, the check's review", () => {
        expect(lineBox(file({ done: true, parts: [part("a", "yours")] }))).toBe("open");
        expect(lineBox(file({ parts: [part("a", "guess", { was: "old" })] }))).toBe("open");
        expect(lineBox(file({ done: true, check: { ...check, yours: [{ q: "A?", a: "yes" }] } }))).toBe("open");
    });

    it("is not offered while a talk or builder question is open, nor once a run started", () => {
        expect(lineBox(file({ question: q }))).toBe("none");
        expect(lineBox(file({ check: { ...check, yours: [{ q: "B?" }] } }))).toBe("none");
        expect(lineBox(file({ done: true, run: "r1" }))).toBe("none");
    });

    it("is locked while the agent writes, a sent line pending included, or a builder check is pending", () => {
        expect(lineBox(file({ working: "Writing" }))).toBe("locked");
        const sent: SentLine = { at: 1, modifiedMs: 0, kind: "answer" };
        expect(lineBox(shownFile(file({ done: true }), sent, false))).toBe("locked");
        expect(lineBox(file({ done: true }), true)).toBe("locked");
    });
});

describe("questionTrack", () => {
    it("answered questions, the one asked, then one per open part but the builder's", () => {
        const f = file({
            question: { n: 3, text: "Q", part: "c" },
            history: [
                { kind: "question", n: 1, q: "q1", a: "a1", into: [] },
                { kind: "recon", q: "r", a: "r", into: [] },
                { kind: "question", n: 2, q: "q2", a: "a2", into: [] },
            ],
            parts: [
                part("a", "yours"),
                part("b", "guess"),
                part("c", "asked"),
                part("d", "open"),
                part(BUILDER_PART, "open"),
            ],
        });
        expect(questionTrack(f)).toEqual(["done", "done", "now", "ahead"]);
    });

    it("has no now segment while no question is asked", () => {
        expect(questionTrack(file({ parts: [part("a", "open")] }))).toEqual(["ahead"]);
    });
});

describe("designLabel", () => {
    it("names how many parts are yours", () => {
        const f = file({ parts: [part("a", "yours"), part("b", "guess"), part("c", "asked")] });
        expect(designLabel(f)).toBe("The design · 1 of 3 yours");
    });

    it("is plain with no parts yet", () => {
        expect(designLabel(file())).toBe("The design");
    });
});

describe("orderedParts", () => {
    it("keeps file order and moves the builder part last", () => {
        const f = file({ parts: [part("x", "yours"), part(BUILDER_PART, "open"), part("y", "guess")] });
        expect(orderedParts(f).map((p) => p.id)).toEqual(["x", "y", BUILDER_PART]);
    });
});

describe("drawnDecisionParts", () => {
    it("draws the decisions newest first and keeps the builder part last, as the progress bar does", () => {
        const f = file({ parts: [part("a", "yours"), part("b", "guess"), part(BUILDER_PART, "open")] });
        expect(drawnDecisionParts(f).map((p) => p.id)).toEqual(["b", "a", BUILDER_PART]);
        expect(progressView(f).segments.map((s) => s.id)).toEqual(["b", "a", BUILDER_PART]);
    });

    it("leaves the notes out", () => {
        const f = file({ parts: [part("a", "yours"), part("n", "yours", { kind: "note" }), part("b", "guess")] });
        expect(drawnDecisionParts(f).map((p) => p.id)).toEqual(["b", "a"]);
    });
});

describe("brainstormGoneText", () => {
    it.each([
        ["C:\\Users\\x\\AppData\\Local\\arc-work\\wt\\be10d02a", "arc-work\\wt\\be10d02a"],
        ["/home/x/.cache/arc-work/wt/be10d02a", "arc-work\\wt\\be10d02a"],
        ["C:\\Users\\x\\AppData\\Local\\arc-wt\\be10d02a", "arc-wt\\be10d02a"],
        ["/home/x/arc-wt/be10d02a", "arc-wt\\be10d02a"],
    ])("names the run's worktree for a path under %s", (tree, named) => {
        expect(brainstormGoneText(`${tree}/.superpowers/brainstorm/t/brainstorm.json`)).toBe(
            `It lived in a run's worktree (${named}), which has been removed.`
        );
    });

    it("names the path otherwise, and never guesses why it went", () => {
        const path = "C:\\p\\.superpowers\\brainstorm\\t\\brainstorm.json";
        expect(brainstormGoneText(path)).toBe(`It is no longer at ${path}.`);
        expect(brainstormGoneText("/p/.superpowers/brainstorm/t/brainstorm.json")).not.toContain("shipped");
    });
});

describe("sentenceDiff", () => {
    it("marks same, removed and added sentences", () => {
        expect(sentenceDiff("One. Two. Three.", "One. Deux! Three.")).toEqual([
            { kind: "same", text: "One." },
            { kind: "removed", text: "Two." },
            { kind: "added", text: "Deux!" },
            { kind: "same", text: "Three." },
        ]);
    });

    it("handles an empty side", () => {
        expect(sentenceDiff("", "A.")).toEqual([{ kind: "added", text: "A." }]);
        expect(sentenceDiff("A?", "")).toEqual([{ kind: "removed", text: "A?" }]);
    });
});

describe("handoffView", () => {
    const check = {
        yours: [{ q: "q1", a: "ans" }, { q: "q2" }],
        calls: [{ text: "c1", part: "p1" }],
        answered: ["x"],
    };
    const parts = [part("p1", "yours"), part("p2", "yours"), part("p3", "yours")];

    it("counts questions and finds the open one", () => {
        const v = handoffView(file({ parts, check }));
        expect(v.questions).toBe(2 + 1 + 1);
        expect(v.open).toEqual({ q: "q2" });
        expect(v.answered).toEqual([{ q: "q1", a: "ans" }]);
    });

    it("counts the three tiles: for you, the agent decided, already in the design", () => {
        const v = handoffView(file({ parts, check }));
        expect([v.forYou, v.calls.length, v.already]).toEqual([2, 1, 1]);
    });

    it("treats every part as touched when touched is absent", () => {
        const v = handoffView(file({ parts, check }));
        expect(v.touched.map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
        expect(v.untouched).toEqual([]);
    });

    it("splits touched and untouched when the builder named them", () => {
        const v = handoffView(file({ parts, check: { ...check, touched: ["p2", "ghost"] } }));
        expect(v.touched.map((p) => p.id)).toEqual(["p2"]);
        expect(v.untouched.map((p) => p.id)).toEqual(["p1", "p3"]);
    });
});

describe("partView", () => {
    const asking = { n: 2, text: "?", part: "a" };

    it("reads a guess that was yours as changed", () => {
        expect(partView(file(), part("a", "guess"))).toBe("guess");
        expect(partView(file(), part("a", "guess", { was: "before" }))).toBe("changed");
    });

    it("reads an asked part as writing only while the agent writes and asks nothing", () => {
        expect(partView(file({ working: "w" }), part("a", "asked"))).toBe("writing");
        expect(partView(file({ question: asking }), part("a", "asked"))).toBe("asked");
        expect(partView(file({ working: "w", question: asking }), part("a", "asked"))).toBe("asked");
    });

    it("passes yours and open through", () => {
        expect(partView(file(), part("a", "yours"))).toBe("yours");
        expect(partView(file(), part("a", "open"))).toBe("open");
    });
});

describe("phase", () => {
    const steps = (f: BrainstormFile) => phaseSteps(f).map((s) => `${s.label}:${s.status}`);
    const check = { yours: [], calls: [], answered: [] };

    it("talks until a builder check exists", () => {
        expect(brainstormPhase(file({ done: true }))).toBe("talk");
        expect(steps(file())).toEqual(["Talking it through:current", "Builder check:todo", "Run:todo"]);
    });

    it("is on the builder check once the check is written", () => {
        expect(steps(file({ check }))).toEqual(["Talking it through:done", "Builder check:current", "Run:todo"]);
    });

    it("is on the run once one started, check or not", () => {
        expect(brainstormPhase(file({ check, run: "r1" }))).toBe("run");
        expect(steps(file({ run: "r1" }))).toEqual(["Talking it through:done", "Builder check:done", "Run:current"]);
    });

    it("reads every phase done once the run merged", () => {
        const merged = phaseSteps(file({ check, run: "r1" }), true).map((s) => `${s.label}:${s.status}`);
        expect(merged).toEqual(["Talking it through:done", "Builder check:done", "Run:done"]);
    });
});

describe("progressView", () => {
    const parts = [part(BUILDER_PART, "open"), part("a", "yours"), part("b", "guess"), part("c", "asked")];

    it("has one segment per part, newest first and the builder last, each with its state", () => {
        expect(progressView(file({ parts })).segments).toEqual([
            { id: "c", title: "Title c", state: "asked" },
            { id: "b", title: "Title b", state: "guess" },
            { id: "a", title: "Title a", state: "yours" },
            { id: BUILDER_PART, title: `Title ${BUILDER_PART}`, state: "open" },
        ]);
    });

    it("reads N of M parts yours while talking", () => {
        const v = progressView(file({ parts }));
        expect([v.lead, v.rest]).toEqual(["1 of 4", "parts yours"]);
        expect(progressView(file()).lead).toBe("0 of 0");
    });

    it("reads yours and what is open at the builder check", () => {
        const check = { yours: [], calls: [], answered: [] };
        const all = file({ check, parts: [part("a", "yours"), part("b", "yours")] });
        expect([progressView(all).lead, progressView(all).rest]).toEqual(["2 yours", "· nothing open"]);
        expect(progressView(file({ check, parts })).rest).toBe("· 2 open");
    });
});

describe("partGist", () => {
    it("is the agent's gist, else the body's first sentence", () => {
        const f = file();
        expect(partGist(f, part("a", "guess", { gist: "One line.", body: "Long. Body." }))).toBe("One line.");
        expect(partGist(f, part("a", "guess", { body: "First one. Second one." }))).toBe("First one.");
    });

    it("with no body, says what the part waits on", () => {
        const f = file({ question: { n: 4, text: "?", part: "c" } });
        expect(partGist(f, part("c", "asked"))).toBe("Written from your answer to question 4.");
        expect(partGist(f, part("x", "asked"))).toBe("Waiting on the agent’s question.");
        expect(partGist(file({ working: "w" }), part("c", "asked"))).toBe(
            "The agent is writing this from your answer."
        );
        expect(partGist(f, part(BUILDER_PART, "open"))).toBe("The agent writes this last.");
        expect(partGist(f, part("o", "open"))).toBe("Not talked through yet.");
    });
});

describe("bodyBeyondGist", () => {
    const f = file();
    it("is false for a one-sentence body the gist already reads, or no body", () => {
        expect(bodyBeyondGist(f, part("a", "yours", { body: "Only this. " }))).toBe(false);
        expect(bodyBeyondGist(f, part("a", "yours", { gist: "Same.", body: "Same." }))).toBe(false);
        expect(bodyBeyondGist(f, part("a", "asked"))).toBe(false);
    });

    it("is true when the body says more than the gist", () => {
        expect(bodyBeyondGist(f, part("a", "yours", { body: "First. Second." }))).toBe(true);
        expect(bodyBeyondGist(f, part("a", "yours", { gist: "Short.", body: "The whole story." }))).toBe(true);
    });
});

describe("reviewHead", () => {
    it("offers the builder check once every decision is yours and the agent is done", () => {
        const f = file({ done: true, parts: [part("a", "yours"), part("n", "guess", { kind: "note" })] });
        expect(reviewHead(f)).toEqual({
            line: "Every decision is yours. Next, a fresh agent reads the design as a builder would.",
            action: "check",
            guesses: 0,
        });
    });

    it("counts the guesses and offers confirm all for two or more", () => {
        const two = reviewHead(file({ parts: [part("a", "guess"), part("b", "guess"), part("c", "yours")] }));
        expect(two).toEqual({
            line: "2 decisions are still the agent’s guess. Each reads in one line; open one to read it whole.",
            action: "confirm-all",
            guesses: 2,
        });
        const one = reviewHead(file({ parts: [part("a", "guess"), part("k", "guess", { was: "old" })] }));
        expect(one.line).toBe(
            "1 decision is still the agent’s guess. 1 decision changed since you confirmed it. Each reads in one line; open one to read it whole."
        );
        expect(one.action).toBeNull();
    });

    it("with nothing to confirm, says the agent still asks", () => {
        const f = file({ question: { n: 2, text: "?", part: "c" }, parts: [part("a", "yours"), part("c", "asked")] });
        expect(reviewHead(f)).toEqual({
            line: "Nothing to confirm; the agent still has questions.",
            action: null,
            guesses: 0,
        });
    });

    it("offers no check while one is pending, and leaves a failed one to its Try again", () => {
        const f = file({ done: true, parts: [part("a", "yours")] });
        const pending = { kind: "pending", stage: "reading", text: "A builder is reading the design." } as const;
        expect(reviewHead(f, pending).action).toBeNull();
        expect(reviewHead(f, { kind: "failed", reason: "x" }).action).toBeNull();
        expect(reviewHead(f, { kind: "none" }).action).toBe("check");
    });
});

describe("notes", () => {
    const parts = [
        part("a", "yours"),
        part("n1", "guess", { kind: "note" }),
        part("b", "guess"),
        part("n2", "open", { kind: "note" }),
        part(BUILDER_PART, "open"),
    ];

    it("parse with kind note and a gist; a note needs no state", () => {
        const r = parseBrainstorm(
            raw({
                parts: [
                    { id: "a", title: "A", state: "guess", body: "x", gist: "g" },
                    { id: "n", title: "N", kind: "note", body: "found" },
                    { id: "m", title: "M", kind: "other", state: "yours", body: "" },
                ],
            })
        );
        expect(r.ok && r.file.parts).toEqual([
            { id: "a", title: "A", state: "guess", body: "x", gist: "g" },
            { id: "n", title: "N", state: "yours", kind: "note", body: "found" },
            { id: "m", title: "M", state: "yours", body: "" },
        ]);
        expect(errorOf(parseBrainstorm(raw({ parts: [{ id: "x", kind: "other", body: "" }] })))).toBe(
            'part "x" has an unknown state "undefined"'
        );
    });

    it("are left out of every count, gate and label", () => {
        const f = file({ parts });
        expect(brainstormCounts(f)).toEqual({ yours: 1, guesses: 1, open: 1 });
        expect(confirmableGuesses(f)).toBe(1);
        expect(designLabel(f)).toBe("The design · 1 of 3 yours");
        expect(progressView(f).segments.map((x) => x.id)).toEqual(["b", "a", BUILDER_PART]);
        expect(questionTrack(file({ parts: [part("n", "open", { kind: "note" }), part("o", "open")] }))).toEqual([
            "ahead",
        ]);
        const ready = file({ done: true, parts: [part("a", "yours"), part("n", "guess", { kind: "note" })] });
        expect(canCheck(ready)).toBe(true);
        expect(noteParts(f).map((p) => p.id)).toEqual(["n1", "n2"]);
    });
});

describe("leftPanel", () => {
    const q1 = { n: 1, text: "?", part: "a" };
    const said = [{ kind: "question" as const, n: 1, q: "?", a: "x", into: [] }];
    const yours = [part("a", "yours")];

    it("holds the builder check once every part is yours and the agent is done", () => {
        expect(leftPanel(file({ done: true, parts: yours, history: said }))).toBe("ready");
        expect(leftPanel(file({ done: true, parts: yours }))).toBe("ready");
    });

    it("holds nothing while the agent writes, even when ready", () => {
        expect(leftPanel(file({ done: true, parts: yours, working: "w" }))).toBe("none");
    });

    it("holds nothing on a done kickoff, whose approve bar takes the review head's place", () => {
        expect(leftPanel(kickoffFile())).toBe("none");
    });

    it("holds nothing beside the first question, and the list otherwise", () => {
        expect(leftPanel(file({ question: q1, parts: [part("a", "asked")] }))).toBe("none");
        expect(leftPanel(file({ question: q1, parts: [part("a", "asked")], history: said }))).toBe("left");
        expect(leftPanel(file({ parts: [part("a", "guess")] }))).toBe("left");
        expect(leftPanel(file({ parts: yours }))).toBe("left");
    });
});

// the Check-Review board: 8 decisions the check changed, 2 new since it (a guess, and one question 16 asks), 3 left
// as confirmed, 6 notes, and the builder's 3 questions answered
const reviewBoard = (): BrainstormFile => {
    const changed = (id: string, cause: Partial<BrainstormPart>) =>
        part(id, "guess", { title: `Title ${id}`, gist: `now ${id}`, body: `Now ${id}.`, was: `Was ${id}.`, ...cause });
    const notes = ["engine", "research", "proscons", "steps", "options", "hardware"].map((id) =>
        part(id, "yours", { kind: "note" })
    );
    return file({
        done: true,
        question: { n: 16, text: "What is the graph model for?", part: "graph" },
        parts: [
            part("intent", "yours"),
            changed("constraints", { why: "answer 12: your boss wants PyTorch" }),
            changed("direction", { why: "answer 15: decide both models at a high level now" }),
            part("torch", "guess", { gist: "A shared torch base." }),
            changed("grain", { why: "builder question 1 and 3" }),
            changed("role", { from: "builder question 1" }),
            changed("damping", { why: "builder question 1" }),
            changed("purpose", { why: "builder questions 1 and 2" }),
            changed("evaluation", { why: "builder question 1" }),
            changed("model", { why: "you asked for an ML model, not a statistical profile" }),
            part("graph", "asked"),
            part("order", "yours"),
            ...notes,
            part(BUILDER_PART, "yours"),
        ],
        check: {
            yours: [
                {
                    q: "What should the forecast act on?",
                    a: "Add a per-entity event_count field",
                    into: ["grain", "role", "damping", "purpose", "evaluation"],
                },
                { q: "Re-grade severity?", a: "Neither", into: ["purpose"] },
                { q: "A day with no row?", a: "Zero", into: ["grain"] },
            ],
            calls: [
                { text: "p1", part: "purpose" },
                { text: "m1", part: "model" },
                { text: "e1", part: "evaluation" },
                { text: "m2", part: "model" },
                { text: "p2", part: "purpose" },
                { text: "m3", part: "model" },
                { text: "e2", part: "evaluation" },
                { text: "m4", part: "model" },
            ],
            answered: [],
            touched: ["constraints", "direction", "grain", "role", "damping", "purpose", "evaluation", "model"],
        },
    });
};

describe("approveBlocker", () => {
    const yoursAll = [part("a", "yours"), part("b", "yours"), part("n", "guess", { kind: "note" })];
    const check = { yours: [{ q: "q1" }], calls: [], answered: [] };
    const answered = { ...check, yours: [{ q: "q1", a: "yes" }] };

    it("asks for the builder's unanswered questions first, then the talk question", () => {
        const three = { ...check, yours: [{ q: "q1" }, { q: "q2" }, { q: "q3" }, { q: "q4", a: "yes" }] };
        expect(approveBlocker(file({ parts: yoursAll, check: three }))).toBe(
            "Answer the builder’s 3 questions, then review what they change"
        );
        expect(approveBlocker(file({ parts: yoursAll, check }))).toBe(
            "Answer the builder’s 1 question, then review what it changes"
        );
        const q = { n: 16, text: "Q", part: "a" };
        expect(approveBlocker(file({ parts: yoursAll, check, question: q }))).toBe(
            "Answer the builder’s 1 question, then review what it changes, and answer question 16"
        );
    });

    it("names what is left in the design once the builder is answered", () => {
        expect(approveBlocker(reviewBoard())).toBe("Review 8 changes, confirm 1 guess, answer question 16");
        const parts = [part("a", "guess", { was: "w" }), part("b", "open"), part("c", "asked"), part("d", "yours")];
        expect(approveBlocker(file({ parts, check: answered }))).toBe("Review 1 change, 2 decisions still open");
        expect(approveBlocker(file({ parts: [part("a", "open")], check: answered }))).toBe("1 decision still open");
    });

    it("blocks a design that is still the agent's guesses", () => {
        const parts = Array.from({ length: 10 }, (_, i) => part(`g${i}`, "guess"));
        expect(approveBlocker(file({ parts: [...parts, part("y", "yours")], check: answered }))).toBe(
            "Confirm 10 guesses"
        );
    });

    it("never counts notes", () => {
        const notes = [part("n1", "guess", { kind: "note" }), part("n2", "open", { kind: "note" })];
        expect(approveBlocker(file({ parts: [part("a", "yours"), ...notes], check: answered }))).toBeNull();
    });

    it("names the agent writing before anything else", () => {
        expect(approveBlocker(file({ check, working: "w" }))).toBe("The agent is writing; this opens when it is done");
    });

    it("is null once everything is yours and answered, or once a run started", () => {
        expect(approveBlocker(file({ parts: yoursAll, check: answered }))).toBeNull();
        expect(approveBlocker(file({ check, run: "r1", working: "w" }))).toBeNull();
    });

    it("on a done kickoff, with no check, blocks only while the landing is unanswered", () => {
        expect(approveBlocker(kickoffFile())).toBeNull();
        expect(approveBlocker(kickoffFile({ landing: "main" }))).toBeNull();
        expect(approveBlocker(kickoffFile({ landing: null }))).not.toBeNull();
    });
});

describe("checkAsk", () => {
    // the Main board: the builder's 3 questions, none answered, and the agent's 8 calls over 3 parts
    const parts = [
        part("intent", "yours"),
        part("role", "yours", { title: "Where the forecast sits" }),
        part("purpose", "yours"),
        part("evaluation", "yours"),
        part("model", "yours"),
    ];
    const yours = [
        { q: "What should the forecast act on?", label: "What the forecast acts on", part: "role" },
        { q: "Re-grade severity?" },
        { q: "A day with no row?", label: "A day with no aggregate row" },
    ];
    const calls = [
        { text: "m1", part: "model" },
        { text: "p1", part: "purpose" },
        { text: "m2", part: "model" },
        { text: "e1", part: "evaluation" },
        { text: "p2", part: "purpose" },
        { text: "m3", part: "model" },
        { text: "e2", part: "evaluation" },
        { text: "m4", part: "model" },
    ];
    const f = file({ parts, check: { yours, calls, answered: [] } });

    it("asks the first unanswered question and counts the check's questions", () => {
        const m = checkAsk(f);
        expect(m.index).toBe(1);
        expect(m.total).toBe(3);
        expect(m.open).toBe(yours[0]);
        expect(m.calls).toBe(8);
        expect(m.already).toEqual([]);
        expect(m.questions).toBe(11);
    });

    it("queues each question by its label, else its text", () => {
        expect(checkAsk(f).queue).toEqual([
            { label: "What the forecast acts on", state: "now" },
            { label: "Re-grade severity?", state: "waiting" },
            { label: "A day with no aggregate row", state: "waiting" },
        ]);
        const later = checkAsk(
            file({ parts, check: { yours: [{ ...yours[0], a: "x" }, ...yours.slice(1)], calls, answered: ["a1"] } })
        );
        expect(later.index).toBe(2);
        expect(later.open).toBe(yours[1]);
        expect(later.queue.map((q) => q.state)).toEqual(["answered", "now", "waiting"]);
        expect(later.already).toEqual(["a1"]);
        expect(later.questions).toBe(12);
    });

    it("groups the calls in the design's order, those with no known part last", () => {
        expect(checkAsk(f).callGroups).toEqual([
            { part: "purpose", title: "Title purpose", calls: ["p1", "p2"] },
            { part: "evaluation", title: "Title evaluation", calls: ["e1", "e2"] },
            { part: "model", title: "Title model", calls: ["m1", "m2", "m3", "m4"] },
        ]);
        const loose = checkAsk(
            file({
                parts,
                check: { yours, calls: [{ text: "x" }, { text: "y", part: "ghost" }, calls[1]], answered: [] },
            })
        );
        expect(loose.callGroups).toEqual([
            { part: "purpose", title: "Title purpose", calls: ["p1"] },
            { part: null, title: "Other decisions", calls: ["x", "y"] },
        ]);
    });

    it("has no open question once all are answered", () => {
        const m = checkAsk(file({ parts, check: { yours: [{ q: "a", a: "x" }], calls: [], answered: [] } }));
        expect(m.open).toBeNull();
        expect(m.index).toBe(0);
        expect(m.queue).toEqual([{ label: "a", state: "answered" }]);
    });
});

describe("checkReview", () => {
    it("reads the Check-Review board", () => {
        const m = checkReview(reviewBoard());
        expect(m.changed.map((r) => r.id)).toEqual([
            "constraints",
            "direction",
            "grain",
            "role",
            "damping",
            "purpose",
            "evaluation",
            "model",
        ]);
        expect(m.changed.every((r) => r.action === "keep-restore" && r.view === "changed")).toBe(true);
        expect(m.changed[0]).toEqual({
            id: "constraints",
            title: "Title constraints",
            gist: "now constraints",
            cause: "answer 12: your boss wants PyTorch",
            was: "Was constraints.",
            hasWas: true,
            body: "Now constraints.",
            view: "changed",
            action: "keep-restore",
            calls: [],
        });
        expect(m.changed.find((r) => r.id === "role")?.cause).toBe("builder question 1");
        expect(m.changed.find((r) => r.id === "model")?.calls).toEqual(["m1", "m2", "m3", "m4"]);
        expect(m.fresh.map((r) => [r.id, r.view, r.action, r.question])).toEqual([
            ["torch", "guess", "confirm", undefined],
            ["graph", "asked", "answer", 16],
        ]);
        expect(m.unchanged.map((p) => p.id)).toEqual(["intent", "order", BUILDER_PART]);
        expect(m.notes).toHaveLength(6);
        expect(m.cursorIds).toEqual([...m.changed.map((r) => r.id), "torch", "graph"]);
        expect(m.pending).toBe(8);
        expect(m.summary).toBe(
            "Your answers to the builder changed 8 decisions you had confirmed, and 2 are new. Keep each change or put yours back; the agent’s 8 calls sit under the decision they belong to."
        );
        expect(m.answered).toEqual([
            {
                q: "What should the forecast act on?",
                a: "Add a per-entity event_count field",
                changed: ["grain", "role", "damping", "purpose", "evaluation"].map((id) => ({
                    id,
                    title: `Title ${id}`,
                })),
            },
            { q: "Re-grade severity?", a: "Neither", changed: [{ id: "purpose", title: "Title purpose" }] },
            { q: "A day with no row?", a: "Zero", changed: [{ id: "grain", title: "Title grain" }] },
        ]);
    });

    it("draws a kept part as changed and settled, with no action", () => {
        const f = reviewBoard();
        const kept = {
            ...f,
            parts: f.parts.map((p) => (p.id === "role" ? { ...p, state: "yours" as const, was: undefined } : p)),
        };
        const row = checkReview(kept).changed.find((r) => r.id === "role");
        expect(row).toMatchObject({ view: "yours", action: null });
        expect(row?.was).toBeUndefined();
        expect(checkReview(kept).summary).toContain("changed 8 decisions");
        expect(checkReview(kept).pending).toBe(7);
    });

    it("counts a yours part an agent's call is under as changed, even untouched, and with no builder question answered names the check", () => {
        const f = file({
            parts: [part("a", "yours"), part("b", "yours")],
            check: { yours: [], calls: [{ text: "c", part: "b" }, { text: "loose" }], answered: [], touched: [] },
        });
        const m = checkReview(f);
        expect(m.changed.map((r) => [r.id, r.view, r.action, r.calls])).toEqual([["b", "yours", null, ["c"]]]);
        expect(m.unchanged.map((p) => p.id)).toEqual(["a"]);
        expect(m.summary).toBe(
            "The check changed 1 decision you had confirmed. The agent’s 1 call sits under the decision it belongs to."
        );
    });

    it("checkReview marks hasWas", () => {
        const f = file({
            parts: [part("a", "yours", { was: "Was a." }), part("b", "yours"), part("c", "yours")],
            check: { yours: [], calls: [], answered: [], touched: ["b"] },
        });
        const m = checkReview(f);
        expect(m.changed.map((r) => [r.id, r.hasWas])).toEqual([
            ["a", true],
            ["b", false],
        ]);
        expect(m.anyWas).toBe(true);
        const noneWas = checkReview(
            file({
                parts: [part("b", "yours")],
                check: { yours: [], calls: [], answered: [], touched: ["b"] },
            })
        );
        expect(noneWas.changed[0].hasWas).toBe(false);
        expect(noneWas.anyWas).toBe(false);
    });

    it("drops the clauses whose count is 0", () => {
        const fresh = file({
            parts: [part("a", "yours"), part("b", "guess")],
            check: { yours: [], calls: [], answered: [] },
        });
        expect(checkReview(fresh).summary).toBe("1 decision is new since the check.");
        const none = file({ parts: [part("a", "yours")], check: { yours: [], calls: [], answered: [] } });
        expect(checkReview(none).summary).toBe("The check changed nothing you had confirmed.");
    });
});

describe("check rail lines", () => {
    it("checkRailLine pluralizes", () => {
        expect(checkRailLine(1)).toContain("1 question.");
        expect(checkRailLine(1)).not.toContain("1 questions");
        expect(checkRailLine(2)).toContain("2 questions");
    });

    const lineText = (l: ReturnType<typeof answeredLine>) => `${l.lead}${l.answered ?? ""}${l.rest}`;

    it("review rail summary pluralizes", () => {
        expect(lineText(answeredLine(1, 1, 1, 0))).toBe("It had 1 question: 1 for you, all answered.");
        expect(lineText(answeredLine(11, 3, 3, 8))).toBe(
            "It had 11 questions: 3 for you, all answered; the agent decided 8, shown under their decisions."
        );
    });

    it("review rail summary with none for you holds no answered number", () => {
        const plain = answeredLine(2, 0, 0, 0);
        expect(lineText(plain)).toBe("It had 2 questions: none for you.");
        expect(plain.answered).toBeNull();
        const decided = answeredLine(2, 0, 0, 2);
        expect(lineText(decided)).toBe(
            "It had 2 questions: none for you; the agent decided 2, shown under their decisions."
        );
        expect(decided.answered).toBeNull();
    });

    it("review rail summary with every question answered holds no answered number", () => {
        expect(answeredLine(3, 3, 3, 0).answered).toBeNull();
        expect(answeredLine(11, 3, 3, 8).answered).toBeNull();
    });

    it("review rail summary with some answered exposes the answered number", () => {
        const plain = answeredLine(3, 3, 1, 0);
        expect(lineText(plain)).toBe("It had 3 questions: 3 for you, 1 answered.");
        expect(plain.answered).toBe(1);
        const decided = answeredLine(5, 3, 0, 2);
        expect(lineText(decided)).toBe(
            "It had 5 questions: 3 for you, 0 answered; the agent decided 2, shown under their decisions."
        );
        expect(decided.answered).toBe(0);
    });

    const qs = (n: number, answered: number) =>
        Array.from({ length: n }, (_, i) => ({ q: `q${i}`, ...(i < answered ? { a: "x" } : {}) }));
    const calls = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `c${i}` }));
    const already = (n: number) => Array.from({ length: n }, (_, i) => `a${i}`);
    it.each([
        [1, 0, 0, 3, "A builder read the design: 4 questions, ", "1 for you", ", 3 already in the design"],
        [
            3,
            1,
            2,
            3,
            "A builder read the design: 8 questions, ",
            "3 for you",
            ", 2 the agent decided, 3 already in the design",
        ],
        [
            1,
            1,
            0,
            3,
            "A builder read the design: 4 questions, ",
            "1 for you, all answered",
            ", 3 already in the design",
        ],
        [0, 0, 2, 0, "A builder read the design: 2 questions, ", "none for you", ", 2 the agent decided"],
        [1, 0, 0, 0, "A builder read the design: 1 question, ", "1 for you", ""],
    ])("checkSummaryLine: %i yours (%i answered), %i calls, %i already", (y, a, c, al, lead, yours, rest) => {
        const f = file({ check: { yours: qs(y, a), calls: calls(c), answered: already(al) } });
        expect(checkSummaryLine(f)).toEqual({ lead, yours, rest });
    });
});

describe("summaries", () => {
    const parts = [
        ...["a", "b", "c", "d", "e"].map((id) => part(id, "yours")),
        part("f", "guess"),
        part("g", "guess"),
        part("h", "open"),
    ];

    it("compactedSummary", () => {
        expect(compactedSummary(file({ parts }))).toBe(
            "The agent compacted its context and re-read its brainstorm file: 5 parts yours, 2 guesses, 1 open. Nothing was lost."
        );
        expect(compactedSummary(file({ parts: [part("a", "yours"), part("b", "guess"), part("c", "open")] }))).toBe(
            "The agent compacted its context and re-read its brainstorm file: 1 part yours, 1 guess, 1 open. Nothing was lost."
        );
    });

    it("resumePrompt and runLine", () => {
        expect(resumePrompt("C:\\p\\brainstorm.json")).toBe(
            "Resume the brainstorm in C:\\p\\brainstorm.json with arc:brainstorm."
        );
        expect(runLine("siem-pipeline")).toBe("siem-pipeline · orchestrator · this design attached");
    });

    it("notAttached leaves out a brainstorm an agent carries on, however its path is spelled", () => {
        const rows = [{ path: "C:\\p\\.superpowers\\brainstorm\\a\\brainstorm.json" }, { path: "C:/p/b" }];
        expect(notAttached(rows, ["C:/p/.superpowers/brainstorm/a/brainstorm.json"])).toEqual([rows[1]]);
    });

    it("a dismissed marker sits beside the file and holds only while it is newer", () => {
        expect(dismissedMarkerPath("/p/.superpowers/brainstorm/t/brainstorm.json")).toBe(
            "/p/.superpowers/brainstorm/t/dismissed"
        );
        expect(isDismissed(100, null)).toBe(false);
        expect(isDismissed(100, 100)).toBe(true);
        expect(isDismissed(100, 150)).toBe(true);
        expect(isDismissed(200, 150)).toBe(false);
    });
});

describe("runPrefill", () => {
    const base = { projectName: "proj", cwd: "C:\\proj" };

    // the spec is a field the launcher shows read-only, never goal prose a human can edit away
    it("sends a relative spec joined to the cwd as a field, and a goal that names only the title", () => {
        const p = runPrefill(file({ title: "Lag alerts", spec: "docs/specs/lag.md" }), base);
        expect(p.projectName).toBe("proj");
        expect(p.shape).toBe("orchestrator");
        expect(p.spec).toBe("C:\\proj\\docs\\specs\\lag.md");
        expect(p.goal).toBe("Build Lag alerts.");
        expect(p.prototype).toBeUndefined();
    });

    it("keeps an absolute spec as it is", () => {
        const p = runPrefill(file({ title: "T", spec: "D:\\elsewhere\\s.md" }), base);
        expect(p.spec).toBe("D:\\elsewhere\\s.md");
        expect(p.goal).toBe("Build T.");
    });

    it("sends no spec when the brainstorm wrote none", () => {
        const p = runPrefill(file({ title: "T" }), base);
        expect(p).not.toHaveProperty("spec");
        expect(p.goal).toBe("Build T.");
    });

    it("uses the first listed board, in part order, as the prototype", () => {
        const f = file({
            canvas: "lag",
            spec: "s.md",
            parts: [
                part("a", "yours"),
                part("b", "guess", { boards: ["Page.dc.html"] }),
                part("c", "guess", { boards: ["Other.dc.html"] }),
            ],
        });
        expect(runPrefill(f, base).prototype).toBe("C:\\proj\\.superpowers\\design\\lag\\project\\Page.dc.html");
    });

    it("has no prototype without a listed board or without a canvas", () => {
        expect(runPrefill(file({ canvas: "lag", parts: [part("a", "yours")] }), base).prototype).toBeUndefined();
        expect(
            runPrefill(file({ parts: [part("a", "yours", { boards: ["Page.dc.html"] })] }), base).prototype
        ).toBeUndefined();
    });
});

describe("brainstormAsks", () => {
    const item = (kind: string, key: string) => ({ kind, key }) as AttentionItem;
    const list = [
        item("agent-permission", "permission:block:b1"),
        item("brainstorm", "brainstorm:t2:3"),
        item("brainstorm", "brainstorm:t22:1"),
    ];
    // an agent has one item, so one stopped at a permission prompt is not asking in its brainstorm, whatever its file holds
    it.each([
        ["t1", false],
        ["t2", true],
        ["t222", false],
    ])("%s: %s", (id, want) => {
        expect(brainstormAsks(list, id)).toBe(want);
    });
});

describe("brainstormAttention", () => {
    it("builds the popup item", () => {
        const f = file({
            question: { n: 3, text: "What pages you?", part: "page" },
            parts: [part("page", "asked", { title: "What on-call sees" })],
        });
        const wait = brainstormWait(f, NO_CHECK)!;
        expect(brainstormAttention({ agentId: "t1", agentName: "loom", topic: "lag" }, wait)).toEqual({
            kind: "brainstorm",
            key: "brainstorm:t1:3",
            source: "loom",
            text: "What pages you?",
            reason: "For “What on-call sees” · question 3",
            action: "brainstorm",
            oref: "brainstorm:lag",
            phaseidx: 0,
            waitingsince: 0,
        });
    });

    it("shows the raw id for a part that does not exist", () => {
        const f = file({ question: { n: 1, text: "?", part: "ghost" } });
        expect(brainstormWait(f, NO_CHECK)?.reason).toBe("For “ghost” · question 1");
    });

    it("a question about no part names only its number", () => {
        const f = file({ question: { n: 6, text: "Run the reviewer?", part: "" } });
        expect(brainstormWait(f, NO_CHECK)?.reason).toBe("Question 6");
    });
});

describe("brainstormWait", () => {
    const yours = [part("a", "yours"), part("b", "yours")];
    const check = (y: BuilderQuestion[]) => ({ yours: y, calls: [], answered: [] });
    const failed: BuilderCheckView = { kind: "failed", reason: "The builder crashed." };

    it("waits on nothing while the agent writes, a check is pending, or a run started", () => {
        const q = { n: 1, text: "?", part: "a" };
        expect(brainstormWait(file({ question: q, working: "Writing" }), NO_CHECK)).toBeNull();
        expect(brainstormWait(file({ question: q, run: "r1" }), NO_CHECK)).toBeNull();
        const pending: BuilderCheckView = { kind: "pending", stage: "reading", text: "" };
        expect(brainstormWait(file({ parts: yours, done: true }), pending)).toBeNull();
        expect(brainstormWait(file({ parts: [part("a", "open")] }), NO_CHECK)).toBeNull();
    });

    it("asks the builder's open question, numbered among its questions, with its own key", () => {
        const f = file({ parts: yours, check: check([{ q: "Done?", a: "yes" }, { q: "Which db?" }]) });
        expect(brainstormWait(f, NO_CHECK)).toEqual({
            key: "check:1",
            text: "Which db?",
            reason: "Builder question 2 of 2",
            line: "builder asking",
        });
    });

    it("puts the talk question before the builder's", () => {
        const f = file({ question: { n: 5, text: "Talk?", part: "" }, check: check([{ q: "Which db?" }]) });
        expect(brainstormWait(f, NO_CHECK)?.key).toBe("5");
    });

    it("waits on a retry once the check failed", () => {
        expect(brainstormWait(file({ parts: yours, done: true }), failed)).toEqual({
            key: "check-failed",
            text: "The builder crashed.",
            reason: "Builder check failed",
            line: "builder check failed",
        });
    });

    it("waits on Approve once the builder is answered, or on what still blocks it", () => {
        const answered = file({ parts: yours, done: true, check: check([{ q: "Which db?", a: "pg" }]) });
        expect(brainstormWait(answered, NO_CHECK)).toMatchObject({ key: "approve", reason: "Ready to approve" });
        const changed = file({
            parts: [part("a", "guess", { was: "old" }), part("b", "yours")],
            done: true,
            check: check([]),
        });
        expect(brainstormWait(changed, NO_CHECK)).toMatchObject({
            key: "check-review",
            text: "Review 1 change",
            line: "review before approving",
        });
    });

    it("waits on Hand off once a kickoff is done, or on its landing", () => {
        expect(brainstormWait(kickoffFile(), NO_CHECK)).toMatchObject({ key: "handoff" });
        const unlanded = brainstormWait(kickoffFile({ landing: null }), NO_CHECK);
        expect(unlanded).toMatchObject({
            key: "handoff-blocked",
            text: approveBlocker(kickoffFile({ landing: null })),
        });
    });

    it("waits on the builder check once every decision is yours", () => {
        expect(brainstormWait(file({ parts: yours, done: true }), NO_CHECK)).toMatchObject({
            key: "ready",
            reason: "Ready for the builder check",
            line: "ready for the builder check",
        });
    });

    it("waits on guesses to confirm and changes to review, keyed by both", () => {
        const f = file({ parts: [part("a", "guess"), part("b", "guess"), part("c", "guess", { was: "old" })] });
        expect(brainstormWait(f, NO_CHECK)).toMatchObject({
            key: "confirm:2 guesses to confirm, 1 change to review",
            reason: "2 guesses to confirm, 1 change to review",
            line: "2 guesses to confirm, 1 change to review",
        });
    });

    it("keys the attention item by agent and wait", () => {
        const f = file({ check: check([{ q: "Which db?" }]) });
        const item = brainstormAttention(
            { agentId: "t1", agentName: "loom", topic: "lag" },
            brainstormWait(f, NO_CHECK)!
        );
        expect(item.key).toBe("brainstorm:t1:check:0");
    });
});

describe("pickLabel", () => {
    it.each([
        [false, false, AGENT_PICK],
        [true, false, JUDGE_PICK],
        [false, true, CONDUCTOR_PICK],
        [true, true, JUDGE_PICK],
    ])("judged %s, kickoff %s: %s", (judged, kickoff, want) => {
        expect(pickLabel(judged, kickoff)).toBe(want);
    });
});

describe("the kickoff's approve bar", () => {
    it("lists the record's done line, non-goals and failure criteria, then the landing", () => {
        const rows = kickoffRows(KICKOFF);
        expect(rows.map((r) => r.text).slice(0, 3)).toEqual(["D", "N", "F"]);
        expect(rows).toHaveLength(4);
    });

    it("says each landing its own way, in the rows and the bar's line", () => {
        const said = (landing: Kickoff["landing"]) => [
            kickoffRows({ ...KICKOFF, landing })[3].text,
            kickoffLine("waveterm", landing),
        ];
        const [branch, main, none] = [said("branch"), said("main"), said(null)];
        expect(new Set([branch[0], main[0], none[0]]).size).toBe(3);
        expect(new Set([branch[1], main[1], none[1]]).size).toBe(3);
        expect(branch[1].startsWith("waveterm · conductor · ")).toBe(true);
    });

    it("sends the record as a hand off", () => {
        expect(handoffData(KICKOFF)).toEqual({
            effortoid: "e-1",
            action: "handoff",
            landing: "branch",
            done: "D",
            notdoing: "N",
            failedif: "F",
        });
    });
});

describe("paneView", () => {
    const f = file();
    const s = { file: f, error: null, removed: false };

    it("defaults to the design", () => {
        expect(paneView(s)).toBe("design");
    });

    it("removed beats everything", () => {
        expect(paneView({ ...s, removed: true, error: "e" })).toBe("removed");
    });

    it("error shows only with no last good file", () => {
        expect(paneView({ ...s, file: null, error: "bad" })).toBe("error");
        expect(paneView({ ...s, error: "bad" })).toBe("design");
    });

    it("run beats check beats design", () => {
        const withCheck = file({ check: { yours: [], calls: [], answered: [] } });
        const withRun = { ...withCheck, run: "r1" };
        expect(paneView({ ...s, file: withRun })).toBe("run");
        expect(paneView({ ...s, file: file({ run: "r1" }) })).toBe("run");
        expect(paneView({ ...s, file: withCheck })).toBe("check");
    });
});

describe("designUnder and checkUnder", () => {
    const q = { n: 1, text: "Q", part: "a" };
    const check = { yours: [], calls: [], answered: [] };

    it("name the main view the design was opened over, or the design itself when it was not", () => {
        expect(designUnder(file({ question: q }), true)).toBe("question");
        expect(designUnder(file({ working: "w" }), true)).toBe("working");
        expect(designUnder(file(), true)).toBe("design");
        expect(designUnder(file({ question: q }), false)).toBe("design");
    });

    it("name the check's main area the review was opened over, or the review itself when it was not", () => {
        expect(checkUnder(file({ question: q, check }), true)).toBe("question");
        expect(checkUnder(file({ check: { ...check, yours: [{ q: "B?" }] } }), true)).toBe("builder");
        expect(checkUnder(file({ check }), true)).toBe("review");
        expect(checkUnder(file({ question: q, check }), false)).toBe("review");
    });
});

describe("paneBack", () => {
    const q = { n: 1, text: "Q", part: "a" };
    const check = { yours: [], calls: [], answered: [] };
    const s = {
        file: file({ question: q }),
        error: null,
        removed: false,
        designOpen: false,
        historyOpen: false,
    };
    const back = (over: Partial<typeof s> & { file?: BrainstormFile | null; error?: string | null } = {}) => {
        const x = { ...s, ...over };
        return paneBack(x, x.file);
    };

    it("the design opened over the question or the working note steps back to it", () => {
        expect(back({ designOpen: true })).toBe("design");
        expect(back({ designOpen: true, file: file({ working: "w" }) })).toBe("design");
    });

    it("the history opened over the question or the judge's wait steps back to it", () => {
        const approaches = [{ name: "N", description: "d", facts: [] }];
        expect(back({ historyOpen: true })).toBe("history");
        const wait = file({ working: "w", question: { ...q, approaches }, judging: true });
        expect(back({ historyOpen: true, file: wait })).toBe("history");
    });

    it("the history open over the working note, the design or the check has no history step", () => {
        expect(back({ historyOpen: true, file: file({ working: "w" }) })).toBeNull();
        expect(back({ historyOpen: true, file: file() })).toBeNull();
        expect(back({ historyOpen: true, file: file({ question: q, check }) })).toBeNull();
    });

    it("the design opened with nothing under it has no step, a pending builder check's design included", () => {
        expect(back({ designOpen: true, file: file() })).toBeNull();
    });

    it("the check's review opened over its question, a builder question or the working note steps back to it", () => {
        expect(back({ designOpen: true, file: file({ question: q, check }) })).toBe("design");
        expect(back({ designOpen: true, file: file({ check: { ...check, yours: [{ q: "B?" }] } }) })).toBe("design");
        expect(back({ designOpen: true, file: file({ working: "w", check }) })).toBe("design");
        expect(back({ designOpen: true, file: file({ check }) })).toBeNull();
    });

    it("has no step from the question itself, a run, or an unreadable or removed file", () => {
        expect(back()).toBeNull();
        expect(back({ file: file({ question: q, check }) })).toBeNull();
        expect(back({ designOpen: true, file: file({ question: q, run: "r1" }) })).toBeNull();
        expect(back({ designOpen: true, file: null, error: "bad" })).toBeNull();
        expect(back({ designOpen: true, removed: true })).toBeNull();
    });
});

describe("partBoards", () => {
    const BASE = "http://127.0.0.1:1234";
    const boards = ["A.dc.html", "B.dc.html"];
    const parts = [part("layout", "asked", { boards }), part("copy", "open")];

    it("a part's boards show once the canvas is named and served", () => {
        const f = file({ canvas: "topic", parts });
        expect(partBoards(f, parts[0], BASE)).toEqual(boards);
        expect(partBoards(f, parts[0], null)).toBeNull();
        expect(partBoards(file({ parts }), parts[0], BASE)).toBeNull();
        expect(partBoards(f, parts[1], BASE)).toBeNull();
        expect(partBoards(f, undefined, BASE)).toBeNull();
    });
});

describe("questionBoardLayout", () => {
    const BASE = "http://127.0.0.1:1234";
    const opt = (label: string, boards?: string[]) => ({ label, detail: "", ...(boards ? { boards } : {}) });
    const asked = (options: BrainstormQuestion["options"], partBoards: string[], onCanvas = partBoards, extra = {}) => {
        const f = file({
            canvas: "topic",
            parts: [part("layout", "asked", { boards: partBoards })],
            question: { n: 1, text: "Which layout?", part: "layout", options },
            ...extra,
        });
        return { f, layout: questionBoardLayout(f, BASE, onCanvas) };
    };

    it("one board for three answers, named by none, is shared", () => {
        const { layout } = asked([opt("A"), opt("B"), opt("C")], ["Page.dc.html"]);
        expect(layout).toEqual({ rows: [[], [], []], shared: ["Page.dc.html"] });
    });

    it("two boards on one answer both draw in its row, in its order", () => {
        const { layout } = asked([opt("A", ["Two.dc.html", "One.dc.html"]), opt("B")], ["One.dc.html", "Two.dc.html"]);
        expect(layout).toEqual({ rows: [["Two.dc.html", "One.dc.html"], []], shared: [] });
    });

    it("an answer with no boards has an empty row", () => {
        const { layout } = asked([opt("A", ["One.dc.html"]), opt("B")], ["One.dc.html"]);
        expect(layout?.rows).toEqual([["One.dc.html"], []]);
    });

    it("a named board missing on disk is left out of its row and the rest of the row kept", () => {
        const { layout } = asked(
            [opt("A", ["Gone.dc.html", "One.dc.html"]), opt("B")],
            ["One.dc.html"],
            ["One.dc.html"]
        );
        expect(layout).toEqual({ rows: [["One.dc.html"], []], shared: [] });
    });

    it("an old file with no boards on its options shares every part board", () => {
        const { layout } = asked([opt("A"), opt("B")], ["One.dc.html", "Two.dc.html"]);
        expect(layout).toEqual({ rows: [[], []], shared: ["One.dc.html", "Two.dc.html"] });
    });

    it("a board two answers name draws in both rows", () => {
        const { layout } = asked(
            [opt("A", ["Left-rail.dc.html"]), opt("B"), opt("C", ["Left-rail.dc.html"])],
            ["Left-rail.dc.html"]
        );
        expect(layout).toEqual({ rows: [["Left-rail.dc.html"], [], ["Left-rail.dc.html"]], shared: [] });
    });

    it("a board an answer names that is not on the part draws in its row, not shared", () => {
        const { layout } = asked(
            [opt("A", ["Extra.dc.html"]), opt("B")],
            ["Other.dc.html"],
            ["Extra.dc.html", "Other.dc.html"]
        );
        expect(layout).toEqual({ rows: [["Extra.dc.html"], []], shared: ["Other.dc.html"] });
    });

    it("a canvas.json not loaded yet draws no row thumbnail, the shared boards still draw, and nothing throws", () => {
        const { layout } = asked([opt("A", ["One.dc.html"]), opt("B")], ["One.dc.html", "Two.dc.html"], []);
        expect(layout).toEqual({ rows: [[], []], shared: ["Two.dc.html"] });
    });

    it("a board named twice in one option draws once", () => {
        const { layout } = asked([opt("A", ["One.dc.html", "One.dc.html"])], ["One.dc.html"]);
        expect(layout?.rows).toEqual([["One.dc.html"]]);
    });

    it("a question with no options shares the part's boards", () => {
        const { layout } = asked(undefined, ["One.dc.html"]);
        expect(layout).toEqual({ rows: [], shared: ["One.dc.html"] });
    });

    it("no layout without a question, a canvas, a served canvas, or anything to draw", () => {
        const { f } = asked([opt("A")], ["One.dc.html"]);
        expect(questionBoardLayout({ ...f, question: null }, BASE, ["One.dc.html"])).toBeNull();
        expect(questionBoardLayout({ ...f, canvas: undefined }, BASE, ["One.dc.html"])).toBeNull();
        expect(questionBoardLayout(f, null, ["One.dc.html"])).toBeNull();
        expect(asked([opt("A")], []).layout).toBeNull();
        expect(asked([opt("A", ["Gone.dc.html"])], [], []).layout).toBeNull();
        expect(asked([opt("A")], ["One.dc.html"]).layout).not.toBeNull();
    });

    describe("while the judge weighs", () => {
        const approach = (name: string, boards?: string[]) => ({
            name,
            description: "",
            facts: [],
            ...(boards ? { boards } : {}),
        });
        const weighing = (partBoards: string[]) =>
            asked(undefined, partBoards, partBoards, {
                working: "The judge is weighing 3 approaches.",
                question: {
                    n: 1,
                    text: "Which layout?",
                    part: "layout",
                    approaches: [
                        approach("Main", ["Main.dc.html"]),
                        approach("Strip"),
                        approach("Box", ["Box.dc.html"]),
                    ],
                },
            }).f;

        it("each approach's boards draw in its row", () => {
            const f = weighing(["Main.dc.html", "Box.dc.html", "Page.dc.html"]);
            expect(questionBoardLayout(f, BASE, ["Main.dc.html", "Box.dc.html", "Page.dc.html"], true)).toEqual({
                rows: [["Main.dc.html"], [], ["Box.dc.html"]],
                shared: ["Page.dc.html"],
            });
        });

        it("an earlier run's options do not lay out the approach rows", () => {
            const f = weighing(["Main.dc.html"]);
            const withOld = {
                ...f,
                question: { ...f.question!, options: [opt("Old", ["Main.dc.html"])] },
            };
            expect(questionBoardLayout(withOld, BASE, ["Main.dc.html"], true)?.rows).toEqual([
                ["Main.dc.html"],
                [],
                [],
            ]);
            expect(questionBoardLayout(withOld, BASE, ["Main.dc.html"])?.rows).toEqual([["Main.dc.html"]]);
        });
    });

    describe("parse", () => {
        const optionBoards = (boards: unknown) => {
            const r = parseBrainstorm(
                raw({
                    question: {
                        n: 1,
                        text: "Which?",
                        part: "layout",
                        options: [{ label: "A", detail: "", boards, from: ["X"] }],
                    },
                })
            );
            if ("error" in r) {
                throw new Error(r.error);
            }
            return r.file.question?.options?.[0];
        };

        it("keeps an option's boards, non-blank and once", () => {
            expect(optionBoards(["A.dc.html", " ", "A.dc.html", 1, "B.dc.html"])?.boards).toEqual([
                "A.dc.html",
                "B.dc.html",
            ]);
        });

        it("reads a boards that is no list as none, and the question still arrives", () => {
            for (const bad of ["A.dc.html", 5, { a: 1 }, [1, " "], []]) {
                const o = optionBoards(bad);
                expect(o?.label).toBe("A");
                expect(o?.boards).toBeUndefined();
            }
        });

        it("does not keep from", () => {
            expect(optionBoards(["A.dc.html"])).not.toHaveProperty("from");
        });
    });
});

describe("spikes", () => {
    const BASE = "http://127.0.0.1:1234";
    const spikesOf = (spikes: unknown) => {
        const r = parseBrainstorm(raw({ parts: [{ id: "a", title: "A", state: "yours", body: "x", spikes }] }));
        return r.ok ? r.file.parts[0].spikes : "error";
    };

    it("a part lists its spikes as paths under the canvas folder", () => {
        expect(spikesOf(["spike/motion.html", "spike/drag.html"])).toEqual(["spike/motion.html", "spike/drag.html"]);
    });

    it("reads backslashes and a leading ./ as the same path", () => {
        expect(spikesOf(["spike\\motion.html", "./spike/drag.html"])).toEqual(["spike/motion.html", "spike/drag.html"]);
    });

    it("drops what is not a path under the canvas folder, keeping the rest", () => {
        expect(
            spikesOf([
                "",
                "  ",
                5,
                "/abs/x.html",
                "C:/x.html",
                "../other/x.html",
                "spike/../../x.html",
                "spike/ok.html",
            ])
        ).toEqual(["spike/ok.html"]);
    });

    it("leaves spikes out when there are none or they are not a list", () => {
        expect(spikesOf(undefined)).toBeUndefined();
        expect(spikesOf("spike/motion.html")).toBeUndefined();
        expect(spikesOf(["../x.html"])).toBeUndefined();
    });

    it("a part's spikes show once the canvas is named and served", () => {
        const p = part("motion", "yours", { spikes: ["spike/motion.html"] });
        const f = file({ canvas: "topic", parts: [p] });
        expect(partSpikes(f, p, BASE)).toEqual(["spike/motion.html"]);
        expect(partSpikes(f, p, null)).toBeNull();
        expect(partSpikes(file({ parts: [p] }), p, BASE)).toBeNull();
        expect(partSpikes(f, part("copy", "open"), BASE)).toBeNull();
        expect(partSpikes(f, undefined, BASE)).toBeNull();
    });

    it("a part has mockups when it has boards or spikes to open", () => {
        const spiked = part("motion", "guess", { spikes: ["spike/motion.html"] });
        const boarded = part("page", "guess", { boards: ["Page.dc.html"] });
        const f = file({ canvas: "topic", parts: [spiked, boarded] });
        expect(hasMockups(f, spiked, BASE)).toBe(true);
        expect(hasMockups(f, boarded, BASE)).toBe(true);
        expect(hasMockups(f, part("copy", "guess"), BASE)).toBe(false);
        expect(hasMockups(f, spiked, null)).toBe(false);
    });

    it("a spike is served from the canvas folder, each segment encoded", () => {
        expect(spikeUrl(BASE, "my topic", "spike/motion one.html")).toBe(`${BASE}/my%20topic/spike/motion%20one.html`);
    });

    describe("on the question's answers", () => {
        const parsed = (question: Record<string, unknown>) => {
            const r = parseBrainstorm(raw({ question: { n: 1, text: "Which motion?", part: "a", ...question } }));
            if ("error" in r) {
                throw new Error(r.error);
            }
            return r.file.question!;
        };
        const opt = (label: string, spikes?: string[]) => ({ label, detail: "", ...(spikes ? { spikes } : {}) });
        const approach = (name: string, spikes?: string[]) => ({
            name,
            description: "",
            facts: [],
            ...(spikes ? { spikes } : {}),
        });
        // the portfolio-motion case: one spike per option, and the notes that hold them besides
        const motion = (over: Partial<BrainstormFile> = {}) =>
            file({
                canvas: "topic",
                parts: [
                    part("motion", "asked"),
                    part("recon", "yours", { kind: "note", spikes: ["spike/spring.html", "spike/fade.html"] }),
                ],
                question: {
                    n: 1,
                    text: "Which motion?",
                    part: "motion",
                    options: [opt("Spring", ["spike/spring.html"]), opt("Fade", ["spike/fade.html"]), opt("None")],
                },
                ...over,
            });

        it("an option and an approach keep their spikes, validated as a part's and once", () => {
            const q = parsed({
                options: [{ label: "A", detail: "", spikes: ["spike\\a.html", "./spike/a.html", "../x.html", 5] }],
                approaches: [{ name: "B", description: "", facts: [], spikes: ["spike/b.html", "/abs.html"] }],
            });
            expect(q.options?.[0].spikes).toEqual(["spike/a.html"]);
            expect(q.approaches?.[0].spikes).toEqual(["spike/b.html"]);
        });

        it("an option or approach with no usable spikes has none", () => {
            const q = parsed({
                options: [{ label: "A", detail: "", spikes: "spike/a.html" }],
                approaches: [{ name: "B", description: "", facts: [], spikes: ["../b.html"] }],
            });
            expect(q.options?.[0]).not.toHaveProperty("spikes");
            expect(q.approaches?.[0]).not.toHaveProperty("spikes");
        });

        it("each option's spikes draw in its row", () => {
            expect(questionSpikes(motion(), BASE)).toEqual({
                rows: [["spike/spring.html"], ["spike/fade.html"], []],
                shared: [],
            });
        });

        it("each approach's spikes draw in its row while the judge weighs", () => {
            const f = motion({
                working: "The judge is weighing 2 approaches.",
                question: {
                    n: 1,
                    text: "Which motion?",
                    part: "motion",
                    options: [opt("Old", ["spike/old.html"])],
                    approaches: [approach("Plain"), approach("Spring", ["spike/spring.html"])],
                },
            });
            expect(questionSpikes(f, BASE, true)?.rows).toEqual([[], ["spike/spring.html"]]);
        });

        it("the asked part's spikes no answer names are shared", () => {
            const f = motion({
                parts: [part("motion", "asked", { spikes: ["spike/spring.html", "spike/all.html"] })],
            });
            expect(questionSpikes(f, BASE)?.shared).toEqual(["spike/all.html"]);
        });

        it("no spikes draw without a served canvas or with nothing to draw", () => {
            expect(questionSpikes(motion(), null)).toBeNull();
            expect(questionSpikes(motion({ canvas: undefined }), BASE)).toBeNull();
            expect(
                questionSpikes(
                    motion({ question: { n: 1, text: "Which?", part: "motion", options: [opt("A")] } }),
                    BASE
                )
            ).toBeNull();
        });

        it("a spike only on a note is linked over the question; one an answer shows is not", () => {
            expect(hiddenMockups(motion(), BASE)).toBeNull();
            const textOnly = motion({
                question: { n: 1, text: "Which motion?", part: "motion", options: [opt("Spring"), opt("Fade")] },
            });
            expect(hiddenMockups(textOnly, BASE)).toEqual({ parts: ["recon"], label: "Live spikes in 1 part" });
        });

        it("names boards and spikes left on other parts, and counts the parts", () => {
            const f = file({
                canvas: "topic",
                parts: [
                    part("motion", "asked", { boards: ["Shown.dc.html"] }),
                    part("look", "guess", { boards: ["Look.dc.html"] }),
                    part("recon", "yours", { kind: "note", spikes: ["spike/drag.html"] }),
                ],
                question: { n: 1, text: "Which motion?", part: "motion", options: [opt("A"), opt("B")] },
            });
            expect(hiddenMockups(f, BASE)).toEqual({
                parts: ["look", "recon"],
                label: "Live spike and board in 2 parts",
            });
            expect(hiddenMockups({ ...f, parts: f.parts.slice(0, 2) }, BASE)?.label).toBe("Board in 1 part");
            expect(hiddenMockups(f, null)).toBeNull();
            expect(hiddenMockups({ ...f, question: null }, BASE)).toBeNull();
        });
    });
});

// question 8 asked A, B or C for the layout and was dropped after pushback; question 11 asked only dark or light
const overreach = (look: Partial<BrainstormPart> = {}): BrainstormFile =>
    file({
        parts: [
            part("layout", "open"),
            part("look", "yours", { from: "answer 11", body: "Mockup B, dark, like the spike.", ...look }),
        ],
        history: [
            {
                kind: "question",
                n: 8,
                q: "A, B or C?",
                a: "",
                into: [],
                part: "layout",
                superseded: true,
                options: [
                    { label: "A", detail: "" },
                    { label: "B", detail: "" },
                    { label: "C", detail: "" },
                ],
            },
            { kind: "recon", q: "You pushed back: none of these fit.", a: "Asked a narrower question.", into: [] },
            { kind: "question", n: 11, q: "Dark or light?", a: "Dark, like the spike", into: ["look"] },
        ],
    });

describe("a superseded question", () => {
    it("parses superseded and part, leniently", () => {
        const r = parseBrainstorm(
            raw({
                history: [
                    { kind: "question", n: 8, q: "A, B or C?", part: "layout", superseded: true, into: [] },
                    { kind: "question", n: 9, q: "q", a: "x", into: [], superseded: "yes" },
                    { kind: "recon", q: "r", a: "x", into: [], superseded: true },
                    { kind: "question", n: 10, q: "q", a: "y", into: [] },
                ],
            })
        );
        expect(r.ok && r.file.history.map((h) => [h.n ?? null, h.superseded ?? null, h.part ?? null])).toEqual([
            [8, true, "layout"],
            [9, null, null],
            [null, null, null],
            [10, null, null],
        ]);
    });

    it("is no answered question: the track and the answered list leave it out", () => {
        const f = overreach();
        expect(answeredQuestions(f).map((h) => h.n)).toEqual([11]);
        expect(questionTrack(f)).toEqual(["done", "ahead"]);
    });

    it("decides nothing, and nor does an answer that went into no part: the rail counts only the rest", () => {
        const f = file({
            history: [
                { kind: "question", n: 1, q: "Which?", a: "A", into: ["a"] },
                { kind: "question", n: 2, q: "Want me to look at the code?", a: "Yes, go look", into: [] },
                { kind: "recon", q: "I looked at the code.", a: "Found it.", into: ["a"] },
                { kind: "question", n: 3, q: "Old", a: "", into: [], superseded: true, part: "b" },
            ],
        });
        expect(decidedCount(f)).toBe(1);
    });

    it("draws in the rail as dropped, with nothing picked and no answer", () => {
        const rows = historyRows(overreach());
        expect(rows.map((r) => [r.label, r.dropped])).toEqual([
            ["Recon", false],
            ["Q8", true],
            ["Q11", false],
        ]);
        const q8 = rows[1];
        expect([q8.answer, q8.ownWords, q8.options.some((o) => o.picked)]).toEqual([null, false, false]);
    });

    it("says in an open part's row that its question was dropped", () => {
        const f = overreach();
        const layout = f.parts[0];
        expect(droppedQuestion(f, layout)).toBe(8);
        expect(partGist(f, layout)).toBe("Question 8 was dropped after your pushback; nothing is decided yet.");
    });

    it("stops standing once the part is asked again or filled in", () => {
        const f = overreach();
        for (const state of ["asked", "guess", "yours"] as const) {
            expect(droppedQuestion(f, { ...f.parts[0], state })).toBeNull();
        }
        expect(droppedQuestion(f, part("other", "open"))).toBeNull();
    });

    it("reads a drop that names its part in into", () => {
        const f = file({
            parts: [part("layout", "open")],
            history: [{ kind: "question", n: 8, q: "q", a: "", into: ["layout"], superseded: true }],
        });
        expect(droppedQuestion(f, f.parts[0])).toBe(8);
    });
});

describe("partAnswer", () => {
    it("is the user's answer the part's from names, from the entry that went into it", () => {
        const f = overreach();
        const said = partAnswer(f, f.parts[1]);
        expect(said).toEqual({ n: 11, text: "Dark, like the spike" });
        expect(answerLine(said!)).toBe("answer 11: “Dark, like the spike”");
    });

    it("reads a picked option as its label when a is empty", () => {
        const f = file({
            parts: [part("p", "yours", { from: "answer 2" })],
            history: [
                {
                    kind: "question",
                    n: 2,
                    q: "q",
                    a: "",
                    into: ["p"],
                    options: [
                        { label: "One", detail: "" },
                        { label: "Two", detail: "" },
                    ],
                    picked: 1,
                },
            ],
        });
        expect(partAnswer(f, f.parts[0])).toEqual({ n: 2, text: "Two" });
    });

    it("is none for a from that names no answer, or an answer that did not go into the part", () => {
        const f = overreach();
        for (const from of ["mockup", "recon", "your call", undefined]) {
            expect(partAnswer(f, { ...f.parts[1], from })).toBeNull();
        }
        expect(partAnswer(f, { ...f.parts[1], from: "answer 12" })).toBeNull();
        expect(partAnswer(f, { ...f.parts[1], id: "other" })).toBeNull();
        // a dropped question has no answer to quote
        expect(partAnswer(f, { ...f.parts[0], from: "answer 8" })).toBeNull();
    });

    it("reads a from with more after the number", () => {
        const f = overreach();
        expect(partAnswer(f, { ...f.parts[1], from: "your answer 11, with the board" })?.n).toBe(11);
    });

    it("puts the answer on a review row in place of the from it names, and keeps a why", () => {
        const f = overreach();
        const look = (over: Partial<BrainstormPart>) => {
            const g = { ...f, parts: [{ ...f.parts[1], state: "guess" as const, ...over }] };
            return checkReview(g).fresh[0];
        };
        expect([look({}).cause, look({}).said]).toEqual(["", { n: 11, text: "Dark, like the spike" }]);
        expect(look({ why: "builder question 1" }).cause).toBe("builder question 1");
        expect(look({ from: "mockup" })).toMatchObject({ cause: "mockup" });
        expect(look({ from: "mockup" }).said).toBeUndefined();
    });
});

describe("unseenSince", () => {
    const recon = (q: string, a: string): HistoryEntry => ({ kind: "recon", q, a, into: [] });
    const asked: HistoryEntry = { kind: "question", n: 1, q: "q1", a: "a1", into: ["a"] };
    const before = file({
        question: { n: 2, text: "q2", part: "a" },
        parts: [part("a", "guess", { body: "A." }), part("n1", "yours", { kind: "note", gist: "Old.", body: "Old." })],
        history: [asked, recon("You asked: why?", "Because.")],
    });

    it("finds nothing before the pane's first read, and nothing in the file it saw", () => {
        expect(unseenSince(before, null)).toEqual({ parts: [], notes: [], recon: [] });
        expect(unseenSince(before, seenMark(before))).toEqual({ parts: [], notes: [], recon: [] });
    });

    it("marks the notes and recon the agent added while the question stayed open", () => {
        const after: BrainstormFile = {
            ...before,
            parts: [
                ...before.parts,
                part("n2", "yours", { kind: "note", gist: "Trend: X.", body: "X." }),
                part("n3", "yours", { kind: "note", gist: "Trend: Y.", body: "Y." }),
            ],
            history: [...before.history, recon("You asked: research current trends", "Two trends.")],
        };
        expect(unseenSince(after, seenMark(before))).toEqual({ parts: ["n2", "n3"], notes: ["n2", "n3"], recon: [2] });
    });

    it("marks a part whose text changed, not one whose state alone did", () => {
        const after: BrainstormFile = {
            ...before,
            parts: [
                part("a", "yours", { body: "A." }),
                part("n1", "yours", { kind: "note", gist: "New.", body: "Old." }),
            ],
        };
        expect(unseenSince(after, seenMark(before))).toEqual({ parts: ["n1"], notes: ["n1"], recon: [] });
    });

    it("lists a changed decision among the parts but not the notes", () => {
        const after: BrainstormFile = { ...before, parts: [part("a", "guess", { body: "B." }), before.parts[1]] };
        expect(unseenSince(after, seenMark(before))).toEqual({ parts: ["a"], notes: [], recon: [] });
    });

    it("does not mark a decision written from the user's own answer, but does the agent's guess", () => {
        const answered: BrainstormFile = {
            ...before,
            parts: [part("a", "yours", { body: "From your answer.", from: "answer 1" }), before.parts[1]],
        };
        expect(unseenSince(answered, seenMark(before))).toEqual({ parts: [], notes: [], recon: [] });
        const guessed: BrainstormFile = {
            ...before,
            parts: [part("a", "guess", { body: "The agent's guess.", from: "answer 1" }), before.parts[1]],
        };
        expect(unseenSince(guessed, seenMark(before))).toEqual({ parts: ["a"], notes: [], recon: [] });
    });

    it("historyRows marks only the unseen recon rows", () => {
        const after: BrainstormFile = { ...before, history: [...before.history, recon("You asked: more", "More.")] };
        const rows = historyRows(after, unseenSince(after, seenMark(before)));
        expect(rows.map((r) => [r.label, r.unseen])).toEqual([
            ["Recon", false],
            ["Recon", true],
            ["Q1", false],
        ]);
        expect(historyRows(after).every((r) => !r.unseen)).toBe(true);
    });
});

describe("a judged question", () => {
    const listed = (n: number) =>
        Array.from({ length: n }, (_, i) => ({
            name: `Approach ${i + 1}`,
            description: `d${i + 1}`,
            facts: [`f${i + 1}`],
        }));
    const DROPPED = [
        { name: "Refuse a send back to a sender whose request is still open", reason: "misses longer cycles." },
        { name: "Human approval for chained sends", reason: "stalls automation on a human." },
        { name: "Prompt wording plus docs only", reason: "enforces nothing." },
    ];
    const question = (over: Partial<BrainstormQuestion> = {}): BrainstormQuestion => ({
        n: 4,
        text: "How should loops be stopped?",
        part: "guard",
        approaches: listed(7),
        judge: { kind: "weighed", added: [], dropped: DROPPED },
        ...over,
    });
    const opts = [
        { label: "One hop", detail: "d1", pick: true },
        { label: "Inbox", detail: "d2" },
    ];

    it("parses the approaches and a weighed judge on the question and on a history entry", () => {
        const r = parseBrainstorm(
            raw({
                question: {
                    n: 4,
                    text: "Q",
                    approaches: [
                        { name: "One", description: "d", facts: ["f1", "", 3] },
                        { name: " ", description: "nameless, not counted" },
                        { description: "no name" },
                        { name: "Two" },
                    ],
                    judge: { added: ["Two", ""], dropped: [{ name: "Three", reason: "slow" }, { reason: "no name" }] },
                },
                history: [
                    {
                        kind: "question",
                        n: 3,
                        q: "q",
                        a: "One hop",
                        into: [],
                        options: opts,
                        picked: 0,
                        judge: { added: [] },
                    },
                ],
            })
        );
        expect(r.ok && r.file.question).toEqual({
            n: 4,
            text: "Q",
            part: "",
            approaches: [
                { name: "One", description: "d", facts: ["f1"] },
                { name: "Two", description: "", facts: [] },
            ],
            judge: { kind: "weighed", added: ["Two"], dropped: [{ name: "Three", reason: "slow" }] },
        });
        expect(r.ok && r.file.history[0].judge).toEqual({ kind: "weighed", added: [], dropped: [] });
    });

    it("keeps an approach's boards, non-blank and once, and reads a boards that is no list as none", () => {
        const r = parseBrainstorm(
            raw({
                question: {
                    n: 4,
                    text: "Q",
                    approaches: [
                        { name: "One", boards: ["A.dc.html", " ", "A.dc.html", 1, "B.dc.html"] },
                        { name: "Two", boards: "A.dc.html" },
                        { name: "Three", boards: [] },
                    ],
                },
            })
        );
        expect(r.ok && r.file.question?.approaches).toEqual([
            { name: "One", description: "", facts: [], boards: ["A.dc.html", "B.dc.html"] },
            { name: "Two", description: "", facts: [] },
            { name: "Three", description: "", facts: [] },
        ]);
    });

    it("parses a failed judge", () => {
        const r = parseBrainstorm(
            raw({ question: { n: 1, text: "Q", read: "r", options: opts, judge: { failed: "x" } } })
        );
        expect(r.ok && r.file.question?.judge).toEqual({ kind: "failed", reason: "x" });
    });

    it("reads a judge of the wrong shape as no record, and the rest of the question as it reads without one", () => {
        const q = { n: 1, text: "Q", part: "a", read: "r", options: opts };
        const h = { kind: "question", n: 1, q: "q", a: "One hop", into: [], options: opts, picked: 0 };
        const plain = parseBrainstorm(raw({ question: q, history: [h] }));
        expect(plain.ok && plain.file.question).toEqual(q);
        expect(plain.ok && "judge" in plain.file.history[0]).toBe(false);
        for (const judge of ["x", {}, { added: 3 }, { added: [], dropped: "none" }, { failed: "" }, null]) {
            const r = parseBrainstorm(raw({ question: { ...q, judge }, history: [{ ...h, judge }] }));
            expect(r.ok && r.file.question).toEqual(q);
            expect(r.ok && r.file.history).toEqual(plain.ok && plain.file.history);
        }
    });

    it("judgeWork says how many the agent listed, what the judge added, and how many it dropped", () => {
        expect(judgeWork(question())).toEqual({
            line: "weighed the 7 approaches the agent listed, added none, dropped 3.",
            judged: true,
            dropped: DROPPED,
        });
        const added = (names: string[]) =>
            judgeWork(question({ judge: { kind: "weighed", added: names, dropped: DROPPED } }))?.line;
        expect(added(["A"])).toBe("weighed the 7 approaches the agent listed, added A, dropped 3.");
        expect(added(["A", "B"])).toBe("weighed the 7 approaches the agent listed, added A and B, dropped 3.");
        expect(added(["A", "B", "C"])).toBe("weighed the 7 approaches the agent listed, added A, B and C, dropped 3.");
    });

    it("judgeWork with nothing dropped says dropped none, and with no list still reads as a sentence", () => {
        const none = judgeWork(question({ judge: { kind: "weighed", added: ["A"], dropped: [] } }));
        expect(none).toEqual({
            line: "weighed the 7 approaches the agent listed, added A, dropped none.",
            judged: true,
            dropped: [],
        });
        expect(judgeWork(question({ approaches: undefined }))?.line).toBe(
            "weighed the approaches the agent listed, added none, dropped 3."
        );
    });

    it("judgeWork on a failed judge says the read and pick are the agent's, and why", () => {
        expect(
            judgeWork(question({ judge: { kind: "failed", reason: "Arc restarted before the judge started." } }))
        ).toEqual({
            line: "the judge failed, so the read and pick are the agent’s: Arc restarted before the judge started.",
            judged: false,
            dropped: [],
        });
    });

    it("judgeWork is null without a judge record", () => {
        expect(judgeWork(question({ judge: undefined }))).toBeNull();
    });

    it("marks a history row judged only when its entry's judge weighed it", () => {
        const entry = (judge?: HistoryEntry["judge"]): HistoryEntry => ({
            kind: "question",
            n: 1,
            q: "q",
            a: "One hop",
            into: [],
            options: opts,
            picked: 0,
            ...(judge ? { judge } : {}),
        });
        const rows = historyRows(
            file({
                history: [
                    entry({ kind: "weighed", added: [], dropped: DROPPED }),
                    entry(),
                    entry({ kind: "failed", reason: "x" }),
                ],
            })
        );
        expect(rows.map((r) => r.judged)).toEqual([true, false, false]);
    });
});

describe("the builder check's wait", () => {
    const READING = { kind: "pending", stage: "reading", text: "A builder is reading the design." } as const;
    const TAKING_IN = { kind: "pending", stage: "taking-in", text: "Taking in the builder's questions." } as const;
    const rec = (state: BuilderCheckRecord["state"], ts = 1000): BuilderCheckRecord => ({ state, ts, runId: "r1" });
    // the five checks the spec measured: usual 2:09, longest 8:28
    const TIMES = { usualms: 129_000, longestms: 508_000 };

    it("keeps the design in the main area while the check is pending and the agent writes nothing", () => {
        expect(mainView(file({ done: true, parts: [part("a", "yours")] }), false)).toBe("design");
        expect(mainView(file({ working: "Sorting the builder's questions." }), false)).toBe("working");
    });

    it("locks the design's edits while the agent writes or a check is pending, taking in included", () => {
        expect(editLock(file(), { kind: "none" })).toBeNull();
        expect(editLock(file(), { kind: "failed", reason: "x" })).toBeNull();
        expect(editLock(file(), READING)).toBe("check");
        expect(editLock(file(), TAKING_IN)).toBe("check");
        expect(editLock(file({ working: "w" }), READING)).toBe("working");
    });

    it("times a reading check from its run, else from its record, and a finished one only from its run", () => {
        expect(checkSpan(rec("reading"), null)).toEqual({ start: 1000, end: null });
        expect(checkSpan(rec("reading"), { createdts: 1200 })).toEqual({ start: 1200, end: null });
        expect(checkSpan(rec("answered", 152_000), { createdts: 1200, completedts: 152_200 })).toEqual({
            start: 1200,
            end: 152_200,
        });
        // the answered record's time is when the builder finished, not when it started
        expect(checkSpan(rec("answered", 152_000), null)).toBeNull();
        expect(checkSpan(rec("answered"), { createdts: 1200 })).toBeNull();
        expect(checkSpan(rec("failed"), { createdts: 1200, completedts: 9000 })).toBeNull();
        expect(checkSpan(undefined, null)).toBeNull();
    });

    it("reads m:ss", () => {
        expect(clockText(0)).toBe("0:00");
        expect(clockText(102_999)).toBe("1:42");
        expect(clockText(508_000)).toBe("8:28");
        expect(clockText(-5)).toBe("0:00");
    });

    it("counts a reading check against the usual time, with the bar running to the longest", () => {
        const c = checkClock(READING, { start: 0, end: null }, TIMES, 102_000);
        expect(c).toEqual({
            line: "A builder is reading the design.",
            elapsed: "1:42",
            running: true,
            bar: { fill: 102_000 / 508_000, usual: 129_000 / 508_000 },
            note: "Checks here usually take about 2 minutes. You can read the design meanwhile.",
            over: false,
            times: "usual 2:09 · longest 8:28",
        });
    });

    it("says plainly when the check runs past the usual time, and the bar stays full past the longest", () => {
        const over = checkClock(READING, { start: 0, end: null }, TIMES, 370_000);
        expect(over.elapsed).toBe("6:10");
        expect(over.note).toBe("Taking longer than usual: most checks here finish in about 2 minutes.");
        expect(over.over).toBe(true);
        expect(checkClock(READING, { start: 0, end: null }, TIMES, 900_000).bar.fill).toBe(1);
    });

    it("rounds a short usual time to under a minute", () => {
        const c = checkClock(READING, { start: 0, end: null }, { usualms: 20_000, longestms: 40_000 }, 5000);
        expect(c.note).toBe("Checks here usually take under a minute. You can read the design meanwhile.");
    });

    it("shows the clock alone before the first past check", () => {
        const c = checkClock(READING, { start: 0, end: null }, { usualms: 0, longestms: 0 }, 65_000);
        expect(c).toMatchObject({
            elapsed: "1:05",
            bar: null,
            times: null,
            note: "You can read the design meanwhile.",
        });
        expect(checkClock(READING, { start: 0, end: null }, null, 65_000).bar).toBeNull();
    });

    it("stops the clock at the builder's time while the agent takes in its questions", () => {
        const c = checkClock(TAKING_IN, { start: 0, end: 151_000 }, TIMES, 999_000);
        expect(c).toMatchObject({
            line: "Taking in the builder's questions.",
            elapsed: "2:31",
            running: false,
            bar: { fill: 151_000 / 508_000, usual: 129_000 / 508_000 },
            note: "The builder finished in 2:31. The agent is sorting its questions into yours, its calls and what the design already answers.",
            over: false,
            times: "usual 2:09 · longest 8:28",
        });
    });

    it("leaves the time out while a finished check's run is unknown", () => {
        const c = checkClock(TAKING_IN, null, TIMES, 999_000);
        expect(c.elapsed).toBeNull();
        expect(c.bar).toBeNull();
        expect(c.note).toBe(
            "The builder finished. The agent is sorting its questions into yours, its calls and what the design already answers."
        );
    });
});
