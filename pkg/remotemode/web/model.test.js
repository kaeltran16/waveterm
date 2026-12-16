import { describe, expect, it } from "vitest";
import {
    answerText,
    base64UrlToBytes,
    buildAnswers,
    countsLine,
    formatAge,
    optionCountLine,
    refusalNotice,
    rowStateLabel,
    shownWord,
    splitRecommended,
    viewState,
} from "./static/model.js";

const MIN = 60 * 1000;
const question = (over = {}) => ({
    question: "Start the 6 tasks now?",
    header: "Plan review",
    options: [{ label: "Start now (Recommended)" }, { label: "Hold" }, { label: "Cancel" }],
    ...over,
});
const held = (key) => ({ key, kind: "run-land-held", title: "t", project: "p", waitingsince: 0, reason: "r" });
const row = (over = {}) => ({
    name: "a",
    runtime: "claude",
    state: "idle",
    since: 0,
    waiting: false,
    agent: { tab: "t" },
    ...over,
});
const project = (name, ...rows) => ({ name, rows });

describe("viewState", () => {
    it.each([
        ["a fetch error, even with no list", null, new Error("offline"), "unreachable"],
        ["a fetch error over an empty list", { projects: [], shown: [] }, new Error("offline"), "unreachable"],
        ["no agent and nothing waiting", { projects: [], shown: [] }, null, "empty"],
        ["an agent", { projects: [project("p", row())], shown: [] }, null, "main"],
        ["only an item for the desk", { projects: [], shown: [held("h")] }, null, "main"],
    ])("%s", (_name, list, error, want) => {
        expect(viewState(list, error)).toBe(want);
    });
});

describe("countsLine", () => {
    const asks = row({ waiting: true, state: "asking" });
    // a question from an agent the phone cannot drive
    const unlisted = row({ waiting: true, state: "asking", agent: undefined });
    it.each([
        [
            "waiting rows, live agents and their projects",
            [project("a", asks, row()), project("b", row())],
            "1 waiting on you · 3 live agents in 2 projects",
        ],
        ["singulars", [project("a", row())], "1 live agent in 1 project"],
        [
            "a row with no agent waits but is no live agent",
            [project("a", row()), project("b", unlisted)],
            "1 waiting on you · 1 live agent in 1 project",
        ],
        ["only a row with no agent", [project("b", unlisted)], "1 waiting on you"],
        ["nothing", [], "No live agents"],
    ])("%s", (_name, projects, want) => {
        expect(countsLine({ projects, shown: [held("h")] })).toBe(want);
    });
});

describe("rowStateLabel", () => {
    it.each([
        [{ state: "asking", since: 4 * MIN, waiting: true }, "asking you · 4m"],
        [{ state: "asking", since: 4 * MIN }, "asking · 4m"],
        [{ state: "permission", since: 1 * MIN, waiting: true }, "needs approval · 1m"],
        [{ state: "input", since: 3 * MIN, waiting: true }, "needs input · 3m"],
        [{ state: "check-in", since: 9 * MIN, waiting: true }, "check-in · 9m"],
        [{ state: "idle", since: 40 * MIN }, "idle · 40m"],
        [{ state: "working", since: 4 * MIN }, "working"],
        [{ state: "idle", since: null }, "idle"],
    ])("%j reads %s", ({ state, since, waiting = false }, want) => {
        const now = 1_800_000_000_000;
        expect(rowStateLabel(row({ state, waiting, since: since === null ? 0 : now - since }), now)).toBe(want);
    });
});

describe("refusalNotice", () => {
    it.each([
        [
            "what Arc says changed",
            409,
            "that prompt was already answered",
            "Nothing was sent: that prompt was already answered.",
        ],
        ["an agent that exited", 410, "gone", "Nothing was sent: the agent has exited."],
        [
            "a failure in Arc",
            500,
            "no window to start a conductor in",
            "Arc could not do it: no window to start a conductor in.",
        ],
        ["an expired login, which answers with no body", 0, "", "Nothing was sent: the login expired."],
        ["no answer at all", null, "", "Nothing was sent: Arc is not reachable."],
    ])("%s", (_name, status, error, want) => {
        expect(refusalNotice(status, error)).toBe(want);
    });
});

describe("formatAge", () => {
    it("formats minutes, hours with minutes, and days", () => {
        expect(formatAge(12 * MIN)).toBe("12m");
        expect(formatAge(134 * MIN)).toBe("2h 14m");
        expect(formatAge(120 * MIN)).toBe("2h");
        expect(formatAge(3 * 24 * 60 * MIN + 5 * 60 * MIN)).toBe("3d");
    });

    it("never shows a negative or zero wait", () => {
        expect(formatAge(30 * 1000)).toBe("<1m");
        expect(formatAge(-5 * MIN)).toBe("<1m");
    });
});

describe("optionCountLine", () => {
    it("counts a single question's options", () => {
        expect(optionCountLine({ questions: [question()] })).toBe("3 options");
        expect(optionCountLine({ questions: [question({ options: [{ label: "Yes" }] })] })).toBe("1 option");
    });

    it("marks a multi-select question", () => {
        expect(optionCountLine({ questions: [question({ multiselect: true })] })).toBe("3 options · pick any");
    });

    it("counts the questions of a multi-question ask", () => {
        expect(optionCountLine({ questions: [question(), question()] })).toBe("2 questions");
    });

    it("asks for typing when there are no options", () => {
        expect(optionCountLine({ questions: [question({ options: [] })] })).toBe("Type an answer");
    });
});

describe("splitRecommended", () => {
    it("strips the marker and flags it", () => {
        expect(splitRecommended("Start now (Recommended)")).toEqual({ label: "Start now", recommended: true });
        expect(splitRecommended("Hold")).toEqual({ label: "Hold", recommended: false });
    });
});

describe("buildAnswers", () => {
    it("returns one item per question from picks", () => {
        expect(buildAnswers([question()], [[1]], [])).toEqual([{ selectedindexes: [1] }]);
    });

    it("returns null while any question of a multi-question ask is unanswered", () => {
        const qs = [question(), question({ multiselect: true })];
        expect(buildAnswers(qs, [[0]], [])).toBeNull();
        expect(buildAnswers(qs, [[0], []], ["", "  "])).toBeNull();
        expect(buildAnswers(qs, [[0], [2]], [])).toEqual([{ selectedindexes: [0] }, { selectedindexes: [2] }]);
    });

    it("gives every picked index of a multi-select question, ascending", () => {
        const qs = [question({ multiselect: true })];
        expect(buildAnswers(qs, [[2, 0]], [])).toEqual([{ selectedindexes: [0, 2] }]);
    });

    it("lets typed text win over a pick", () => {
        expect(buildAnswers([question()], [[0]], [" not yet "])).toEqual([{ text: "not yet" }]);
    });

    it("counts typed text alone as an answer", () => {
        expect(buildAnswers([question()], [], ["later"])).toEqual([{ text: "later" }]);
    });

    it("sends a prose ask's picked label as text", () => {
        expect(buildAnswers([question()], [[1]], [], true)).toEqual([{ text: "Hold" }]);
    });
});

describe("answerText", () => {
    it("joins typed answers and picked labels without the recommended marker", () => {
        const qs = [question(), question({ multiselect: true })];
        expect(answerText(qs, [{ selectedindexes: [0] }, { selectedindexes: [1, 2] }])).toBe("Start now, Hold, Cancel");
        expect(answerText(qs, [{ text: "wait" }, { selectedindexes: [1] }])).toBe("wait, Hold");
    });
});

describe("shownWord", () => {
    it.each([
        ["run-land-held", "Land held"],
        ["dag-blocked", "Blocked"],
        ["run-unverified", "Unverified"],
        ["workflow-scan", "Workflow scan"],
        ["worker-orphan", "Parent ended"],
        ["initiative-review", "Branch review"],
        ["initiative-held", "Merge held"],
        ["chunk-blocked", "Blocked chunk"],
        ["something-new", "something-new"],
    ])("%s reads %s", (kind, want) => {
        expect(shownWord(kind)).toBe(want);
    });
});

describe("base64UrlToBytes", () => {
    it("decodes unpadded base64url", () => {
        // 0xfb 0xff 0xbf encodes to "-_-_" in base64url, "+/+/" in base64
        expect(Array.from(base64UrlToBytes("-_-_"))).toEqual([0xfb, 0xff, 0xbf]);
        expect(Array.from(base64UrlToBytes("AQ"))).toEqual([1]);
    });
});
