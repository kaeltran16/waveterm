// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { AgentEntry } from "./agentsviewmodel";
import {
    allKept,
    anchorJudges,
    applyJudgeArrival,
    carriesJudge,
    claimCountLabel,
    diffStat,
    editsOpenAtFirst,
    judgeArrival,
    judgeCardMode,
    judgedEntryIndex,
    judgeInPane,
    judgeSendState,
    judgeSteps,
    judgeView,
    pickLead,
    shownJudge,
    sortClaims,
    stagedAfterList,
    stanceTone,
} from "./judgemodel";
import { addTab, EMPTY_WORKSPACE, openTab, tabKey, type WorkspaceState } from "./workspacemodel";

const VERDICT: JudgeVerdict = {
    stance: "agrees",
    headline: "Agrees with one doubt",
    why: "The fixes hold.",
    pick: { text: "Gate novelty.", direction: "same" },
    claims: [],
    alternative: { name: "Newness only supports", argument: "It keeps 5 of 15." },
};

function rec(id: string, state: string, over: Partial<JudgeRecord> = {}): JudgeRecord {
    return {
        id,
        session: "s1",
        blockid: "b1",
        askedts: 1000,
        judgedts: 900,
        judgeduuid: "u1",
        judgedtext: "Proposal: three targeted fixes",
        subject: "three targeted fixes",
        cuttokens: 29_000,
        state,
        startedts: 1000,
        model: "opus",
        ...over,
    };
}

const claim = (status: string, text: string): JudgeClaim => ({ status, claim: text, evidence: "" });

describe("judgeSteps", () => {
    it.each([
        ["picking", { pickts: undefined }, ["active", "pending"], [1000, null]],
        ["checking", { pickts: 5000 }, ["done", "active"], [null, 5000]],
        ["done", { pickts: 5000, endts: 9000 }, ["done", "done"], [null, null]],
    ])("%s: the steps' states, and the active one's start", (state, over, statuses, since) => {
        const steps = judgeSteps(rec("j", state, over));
        expect(steps.map((s) => s.key)).toEqual(["pick", "check"]);
        expect(steps.map((s) => s.status)).toEqual(statuses);
        expect(steps.map((s) => s.since)).toEqual(since);
    });
});

describe("judgeView", () => {
    it.each([
        ["picking", undefined, "working"],
        ["checking", undefined, "working"],
        ["done", VERDICT, "verdict"],
        ["failed", undefined, "failed"],
        // a done record with no verdict has nothing to draw but its failure
        ["done", undefined, "failed"],
    ])("%s with verdict %o draws %s", (state, verdict, view) => {
        expect(judgeView(rec("j", state, { verdict }))).toBe(view);
    });
});

describe("sortClaims and claimCountLabel", () => {
    it("orders wrong, then unverified, then held, keeping the judge's order within each", () => {
        const claims = [claim("held", "h1"), claim("unverified", "u1"), claim("wrong", "w1"), claim("held", "h2")];
        expect(sortClaims(claims).map((c) => c.claim)).toEqual(["w1", "u1", "h1", "h2"]);
    });

    it.each([
        [["unverified", "held", "held"], "1 unverified · 2 held"],
        [["held", "wrong", "unverified", "wrong"], "2 wrong · 1 unverified · 1 held"],
        [["held"], "1 held"],
        [[], "none"],
    ])("counts %o as %s", (statuses, label) => {
        expect(claimCountLabel(statuses.map((s) => claim(s, s)))).toBe(label);
    });
});

describe("stanceTone", () => {
    it.each([
        ["agrees", "success"],
        ["partly", "warning"],
        ["disagrees", "error"],
    ])("%s is %s", (stance, tone) => {
        expect(stanceTone(stance)).toBe(tone);
    });
});

describe("shownJudge", () => {
    it("is the newest record, and none with none", () => {
        expect(shownJudge([rec("a", "done"), rec("b", "picking")])?.id).toBe("b");
        expect(shownJudge([])).toBeNull();
    });
});

describe("judgeArrival", () => {
    it("is nothing on the first list, a reload, whatever the records hold", () => {
        expect(judgeArrival(null, [rec("a", "picking"), rec("b", "done")])).toBeNull();
    });

    it("is a start when a record the last list lacked appears, done or not", () => {
        expect(judgeArrival([rec("a", "done")], [rec("a", "done"), rec("b", "picking")])).toBe("start");
        expect(judgeArrival([], [rec("b", "failed")])).toBe("start");
    });

    it.each(["done", "failed"])("is a land when a working record turns %s", (end) => {
        expect(judgeArrival([rec("a", "checking")], [rec("a", end)])).toBe("land");
        expect(judgeArrival([rec("a", "picking")], [rec("a", end)])).toBe("land");
    });

    it("is nothing for a phase change, a send stamp or an unchanged list", () => {
        expect(judgeArrival([rec("a", "picking")], [rec("a", "checking")])).toBeNull();
        expect(judgeArrival([rec("a", "done")], [rec("a", "done", { sentts: 5 })])).toBeNull();
        expect(judgeArrival([rec("a", "done")], [rec("a", "done")])).toBeNull();
    });
});

describe("judgeSendState", () => {
    const landed = rec("a", "done", { verdict: VERDICT });
    it.each([
        ["unsent with nothing staged", landed, null, true, "unsent"],
        ["unsent with another record staged", landed, "b", true, "unsent"],
        ["staged on the agent's composer", landed, "a", true, "staged"],
        ["unsent when staged but there is no composer", landed, "a", false, "unsent"],
        ["sent once stamped, staged or not", rec("a", "done", { verdict: VERDICT, sentts: 5 }), "a", true, "sent"],
    ] as const)("is %s", (_, r, staged, hasComposer, want) => {
        expect(judgeSendState(r, staged, hasComposer)).toBe(want);
    });
});

describe("stagedAfterList", () => {
    const landed = rec("b", "done", { verdict: VERDICT });
    const older = rec("a", "done", { verdict: VERDICT });
    it.each([
        ["stages the newest verdict landing in Rendered", null, "land", [older, landed], true, "b"],
        ["stages nothing landing outside Rendered", null, "land", [older, landed], false, null],
        ["stages nothing for a failure landing", null, "land", [older, rec("b", "failed")], true, null],
        [
            "stages nothing for a landing already sent",
            null,
            "land",
            [rec("b", "done", { verdict: VERDICT, sentts: 5 })],
            true,
            null,
        ],
        ["clears on a newer judge starting", "a", "start", [older, rec("b", "picking")], true, null],
        ["keeps the stage on a list that changes nothing", "a", null, [older], true, "a"],
        [
            "clears once the staged record is stamped sent",
            "a",
            null,
            [rec("a", "done", { verdict: VERDICT, sentts: 5 })],
            true,
            null,
        ],
        ["clears when the staged record is gone", "a", null, [landed], true, null],
    ] as const)("%s", (_, staged, arrival, records, renders, want) => {
        expect(stagedAfterList(staged, arrival, [...records], renders)).toBe(want);
    });
});

describe("judgeInPane", () => {
    it.each([
        ["a Rendered agent with its pane on screen", true, true, true],
        ["a Rendered agent with its pane off screen", true, false, true],
        ["a Terminal agent zoomed in the Cockpit", false, true, true],
        ["a Terminal agent with no pane on screen", false, false, false],
    ])("%s", (_, rendered, paneShown, want) => {
        expect(judgeInPane(rendered, paneShown)).toBe(want);
    });
});

describe("applyJudgeArrival", () => {
    const changes = { kind: "changes", selected: null } as const;
    const withChanges = (): WorkspaceState => openTab(EMPTY_WORKSPACE, changes);

    it("a start opens the Judge tab active, over another tab", () => {
        const s = applyJudgeArrival(withChanges(), "start");
        expect(s.tabs.map(tabKey)).toEqual(["changes", "judge"]);
        expect(s.active).toBe("judge");
        expect(s.unseen).toEqual([]);
    });

    it("a land while another tab is active joins behind it, unseen, and switches nothing", () => {
        const s = applyJudgeArrival(addTab(withChanges(), { kind: "judge" }), "land");
        expect(s.active).toBe("changes");
        expect(s.unseen).toEqual(["judge"]);
        const closed = applyJudgeArrival(withChanges(), "land");
        expect(closed.tabs.map(tabKey)).toEqual(["changes", "judge"]);
        expect(closed.active).toBe("changes");
        expect(closed.unseen).toEqual(["judge"]);
    });

    it("a land on the shown Judge tab marks nothing", () => {
        const shown = applyJudgeArrival(withChanges(), "start");
        expect(applyJudgeArrival(shown, "land")).toBe(shown);
    });

    it("nothing (a reload) leaves the pane as it is", () => {
        const s = withChanges();
        expect(applyJudgeArrival(s, null)).toBe(s);
    });
});

describe("judgeCardMode", () => {
    it.each([
        // the newest defers to the Judge tab while it is on screen, and is the whole verdict while it is not
        [true, true, false, "row"],
        [true, false, false, "full"],
        // an older card is one row whatever the pane shows, until it is opened in place
        [false, true, false, "folded"],
        [false, false, false, "folded"],
        [false, true, true, "full"],
        [false, false, true, "full"],
    ])("newest %s, Judge tab shown %s, opened %s: %s", (newest, tabShown, opened, mode) => {
        expect(judgeCardMode(newest, tabShown, opened)).toBe(mode);
    });
});

describe("anchorJudges", () => {
    const user = (text: string, ts: number): AgentEntry => ({ kind: "user", text, ts });
    const prose = (text: string, ts: number): AgentEntry => ({ kind: "message", text, ts });
    const entries = [user("go", 1000), prose("Proposal: three targeted fixes", 2000), user("next", 4000)];

    it("puts each card before the first entry stamped after its /judge, or at the end", () => {
        const records = [rec("a", "done", { askedts: 3000 }), rec("b", "picking", { askedts: 5000 })];
        expect(anchorJudges(entries, records)).toEqual([
            { afterEntry: 2, id: "a" },
            { afterEntry: 3, id: "b" },
        ]);
    });

    it("drops a card older than every loaded entry, as a trimmed head or a /clear leaves it", () => {
        expect(anchorJudges(entries, [rec("a", "done", { askedts: 500 })])).toEqual([]);
        expect(anchorJudges([], [rec("a", "done", { askedts: 3000 })])).toEqual([]);
    });
});

describe("judgedEntryIndex", () => {
    const at = (kind: "user" | "message", ts?: number): AgentEntry => ({ kind, text: kind, ts });

    it.each([
        // the entry stamped with the judged time, the first of a record split into several
        [[at("user", 1000), at("message", 2000), at("message", 2000), at("user", 3000)], 2000, 1],
        // none stamped then: the last one stamped before it
        [[at("user", 1000), at("message", 1500), at("message"), at("user", 3000)], 2000, 1],
        // older than every loaded entry: nothing to scroll to
        [[at("user", 3000)], 2000, null],
    ])("%#: entries %j, judged at %d, is %s", (entries, judgedts, index) => {
        expect(judgedEntryIndex(entries, judgedts)).toBe(index);
    });
});

const edit = (kind: string, statuses: string[] = []): JudgeEdit => ({
    kind,
    text: kind,
    claims: statuses.map((s) => claim(s, s)),
});

describe("diffStat", () => {
    it.each([
        [["add", "add", "add", "drop", "change", "change", "keep"], "+3 −1 ~2"],
        [["drop", "drop", "drop", "keep", "add"], "+1 −3"],
        [["change"], "~1"],
        [["keep", "keep"], "no edits"],
        // a verdict stored before edits has none
        [[], "no edits"],
    ])("%o reads %s", (kinds, label) => {
        expect(diffStat(kinds.map((k) => edit(k))).label).toBe(label);
    });

    it("parts the counts by kind for coloring, zeros left out", () => {
        expect(diffStat([edit("drop"), edit("add"), edit("drop")]).parts).toEqual([
            { kind: "add", text: "+1" },
            { kind: "drop", text: "−2" },
        ]);
    });
});

describe("editsOpenAtFirst", () => {
    it("opens a row with any claim not held, and leaves held-only and claimless rows closed", () => {
        const edits = [
            edit("change", ["unverified", "held"]),
            edit("drop", ["held"]),
            edit("drop", ["wrong"]),
            edit("add"),
            edit("keep", ["held", "held"]),
        ];
        expect(editsOpenAtFirst(edits)).toEqual([true, false, true, false, false]);
    });
});

describe("allKept", () => {
    it.each([
        [["keep", "keep"], true],
        [["keep", "change"], false],
        // an old record with no edits is not a judge that kept everything
        [[], false],
    ])("%o: %s", (kinds, kept) => {
        expect(allKept(kinds.map((k) => edit(k)))).toBe(kept);
    });
});

describe("pickLead", () => {
    it.each([
        [
            "a leading bold span",
            "**In the only case found, it did not forget. Its tab was deleted.** The conductor did the kickoff.\n\nMore.",
            "In the only case found, it did not forget. Its tab was deleted.",
        ],
        [
            "the first sentence",
            "Gate novelty by `entity` class. Then replay the bench.",
            "Gate novelty by entity class.",
        ],
        ["a heading line skipped", "## Pick\n\nRebuild the **app** first! Then resume.", "Rebuild the app first!"],
        ["one sentence with no stop", "Keep the sleep as it is", "Keep the sleep as it is"],
        ["a link's text", "See [the log](https://x.test/a) first. Then act.", "See the log first."],
    ])("%s", (_, text, lead) => {
        expect(pickLead(text)).toBe(lead);
    });
});

describe("carriesJudge", () => {
    it.each([
        ["/compact", false],
        ["  /clear", false],
        ["/judge again", false],
        ["fix the tests", true],
        ["a/b path", true],
    ])("%j: %s", (text, carries) => {
        expect(carriesJudge(text)).toBe(carries);
    });
});
