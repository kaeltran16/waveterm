import { describe, expect, it } from "vitest";
import {
    buildEffortCard,
    chunkTone,
    effortFacts,
    groupChunksByStage,
    nextWake,
    parentChoices,
    stageOptions,
} from "./effortmodel";

const base = {
    oref: "effort:abc",
    title: "Scenario gate clearance",
    status: "active",
    done: 2,
    total: 8,
    activechunk: "Phase 3",
    updatedts: 1000,
    chunks: [
        { label: "Phase 1", status: "done" },
        { label: "Phase 2", status: "done" },
        { label: "Phase 3", status: "active" },
        { label: "Phase 4", status: "deferred" },
        { label: "Phase 5", status: "blocked" },
        { label: "Phase 6", status: "skipped" },
        { label: "Phase 7", status: "pending" },
        { label: "Phase 8", status: "pending" },
    ],
} as EffortSummary;

describe("buildEffortCard", () => {
    it("carries the newest note, where the initiative was left", () => {
        const lastnote = { ts: 5, text: "merged to LOCAL DEV", session: "agent:t1" };
        expect(buildEffortCard({ ...base, lastnote }).lastnote).toEqual(lastnote);
        expect(buildEffortCard(base).lastnote).toBeUndefined();
    });

    it("projects tones and progress with the skip-shrinking denominator", () => {
        const m = buildEffortCard(base);
        expect(m.done).toBe(2);
        expect(m.remaining).toBe(5); // 8 - 2 done - 1 skipped
        expect(m.progressPct).toBe(29); // round(2/7)
        expect(m.countLine).toBe("2 of 7 · 1 skipped · active: Phase 3");
        expect(m.activeChunk).toBe("Phase 3");
        expect(m.chips.map((c) => c.tone)).toEqual([
            "done",
            "done",
            "active",
            "deferred",
            "blocked",
            "skipped",
            "pending",
            "pending",
        ]);
        expect(m.blockedChunks).toEqual([{ label: "Phase 5", since: null, needs: "", latest: undefined }]);
    });

    it("caps chips at 12 with an overflow count", () => {
        const chunks = Array.from({ length: 15 }, (_, i) => ({ label: `c${i}`, status: "pending" }));
        const m = buildEffortCard({ ...base, total: 15, chunks } as EffortSummary);
        expect(m.chips).toHaveLength(12);
        expect(m.chipOverflow).toBe(3);
    });

    it("reads as complete when all non-skipped chunks are done", () => {
        const m = buildEffortCard({
            ...base,
            done: 7,
            total: 8,
            activechunk: undefined,
            chunks: base.chunks.map((c) => (c.status === "skipped" ? c : { ...c, status: "done" })),
        } as EffortSummary);
        expect(m.progressPct).toBe(100);
        expect(m.countLine).toBe("7 of 7 · 1 skipped");
    });

    it("handles all-skipped edge", () => {
        const m = buildEffortCard({
            ...base,
            done: 0,
            total: 2,
            chunks: [
                { label: "a", status: "skipped" },
                { label: "b", status: "skipped" },
            ],
        } as EffortSummary);
        expect(m.progressPct).toBe(100);
        expect(m.countLine).toBe("all skipped");
    });

    it("reads an effort with no chunks as 0 of 0 and 0 percent, not as all skipped", () => {
        const m = buildEffortCard({ ...base, done: 0, total: 0, activechunk: undefined, chunks: [] } as EffortSummary);
        expect(m.countLine).toBe("0 of 0");
        expect(m.progressPct).toBe(0);
    });

    it("carries the next chunk's tone only when there is a next chunk", () => {
        expect(buildEffortCard(base).activeTone).toBe("active");
        expect(buildEffortCard({ ...base, activechunk: undefined }).activeTone).toBeUndefined();
    });

    it("shortens the oid to its first eight characters, stripping only a leading effort: prefix", () => {
        expect(buildEffortCard({ ...base, oref: "effort:0123456789abcdef" }).shortId).toBe("01234567");
        expect(buildEffortCard({ ...base, oref: "x-effort:0123456789" }).shortId).toBe("x-effort");
    });

    it("maps each chunk's label to its stage, empty when it has none", () => {
        const chunks = [
            { label: "A", status: "done", stage: "S1" },
            { label: "B", status: "active" },
        ];
        expect(buildEffortCard({ ...base, total: 2, chunks } as EffortSummary).chunkStages).toStrictEqual({
            A: "S1",
            B: "",
        });
    });

    it("omits the skipped suffix when nothing is skipped", () => {
        const m = buildEffortCard({
            ...base,
            chunks: base.chunks.filter((c) => c.status !== "skipped"),
            total: 7,
        } as EffortSummary);
        expect(m.countLine).toBe("2 of 7 · active: Phase 3");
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

describe("chunkTone", () => {
    it("maps all six statuses and degrades unknown to pending", () => {
        expect(chunkTone("done")).toBe("done");
        expect(chunkTone("active")).toBe("active");
        expect(chunkTone("blocked")).toBe("blocked");
        expect(chunkTone("deferred")).toBe("deferred");
        expect(chunkTone("skipped")).toBe("skipped");
        expect(chunkTone("pending")).toBe("pending");
        expect(chunkTone("weird")).toBe("pending");
    });
});

describe("groupChunksByStage", () => {
    const row = (stage: string, status: string, label: string) => ({ stage, status, label });

    it("groups consecutive chunks that share a stage", () => {
        const groups = groupChunksByStage([
            row("Evidence pipeline", "done", "S1"),
            row("Evidence pipeline", "active", "S2"),
            row("S6 weak-signal rollout", "done", "S6-P0"),
            row("S6 weak-signal rollout", "pending", "S6-P1"),
        ]);
        expect(groups.map((g) => [g.stage, g.rows.length])).toEqual([
            ["Evidence pipeline", 2],
            ["S6 weak-signal rollout", 2],
        ]);
    });

    it("keeps unstaged chunks in their own unlabelled run", () => {
        const groups = groupChunksByStage([
            row("", "done", "a"),
            row("Rollout", "active", "b"),
            row("", "pending", "c"),
        ]);
        expect(groups.map((g) => g.stage)).toEqual(["", "Rollout", ""]);
    });

    // chunk order is the plan's order; a global group-by would silently reorder it.
    it("reprints a stage header rather than gathering scattered chunks", () => {
        const groups = groupChunksByStage([row("A", "done", "1"), row("B", "active", "2"), row("A", "pending", "3")]);
        expect(groups.map((g) => g.stage)).toEqual(["A", "B", "A"]);
        expect(groups.flatMap((g) => g.rows.map((r) => r.label))).toEqual(["1", "2", "3"]);
    });

    it("counts done over the non-skipped denominator", () => {
        const groups = groupChunksByStage([
            row("A", "done", "1"),
            row("A", "skipped", "2"),
            row("A", "pending", "3"),
            row("A", "blocked", "4"),
        ]);
        expect(groups[0].fraction).toBe("1/3");
    });

    it("reads an all-skipped stage as 0/0, never NaN", () => {
        expect(groupChunksByStage([row("A", "skipped", "1"), row("A", "skipped", "2")])[0].fraction).toBe("0/0");
    });

    it("returns no groups for no chunks", () => {
        expect(groupChunksByStage([])).toEqual([]);
    });
});

describe("stageOptions", () => {
    it("lists each stage once, in first-seen order", () => {
        expect(
            stageOptions([{ stage: "Rollout" }, { stage: "Evidence" }, { stage: "Rollout" }, { stage: "Keying" }])
        ).toEqual(["Rollout", "Evidence", "Keying"]);
    });

    it("omits unstaged chunks so the picker never offers a blank", () => {
        expect(stageOptions([{ stage: "" }, { stage: "Rollout" }, { stage: "" }])).toEqual(["Rollout"]);
    });

    it("has nothing to offer on an effort with no stages", () => {
        expect(stageOptions([{ stage: "" }, { stage: "" }])).toEqual([]);
    });
});

describe("effortFacts", () => {
    const chunk = (label: string, status: string, stage = "") => ({ label, status, stage, updatedts: 0 });
    const effort = (over: Partial<Effort>): Effort =>
        ({
            oid: "e1",
            otype: "effort",
            version: 1,
            meta: {},
            title: "SIEM",
            status: "active",
            createdts: 0,
            updatedts: 0,
            chunks: [],
            ...over,
        }) as Effort;

    it("states the project, the ticket and the parent as the meta line", () => {
        const all = [
            { oref: "effort:p1", title: "Part III", status: "active", done: 19, total: 34, updatedts: 0 },
        ] as EffortSummary[];
        const { meta } = effortFacts(effort({ project: "cad", ticket: "SIEM-1707", parentoid: "p1" }), all);
        expect(meta).toEqual([
            ["project", "cad"],
            ["ticket", "SIEM-1707"],
            ["parent", "Part III"],
        ]);
    });

    it("leaves the ticket out of the meta line when it is absent or empty", () => {
        expect(effortFacts(effort({ project: "cad" }), []).meta).toEqual([["project", "cad"]]);
        expect(effortFacts(effort({ project: "cad", ticket: "" }), []).meta).toEqual([["project", "cad"]]);
        expect(effortFacts(effort({}), []).meta).toEqual([["project", "none"]]);
    });

    it("names no parent for an effort that links none, whatever the list holds", () => {
        const all = [
            { oref: "effort:", title: "Stray", status: "active", done: 0, total: 0, updatedts: 0 },
        ] as EffortSummary[];
        expect(effortFacts(effort({ parentoid: "" }), all).meta).toEqual([["project", "none"]]);
    });

    // the row's progress and the stage headers shrink the denominator by skips; the sheet must name the same total
    it("counts done over the chunks not skipped, and draws only the statuses present in bar order", () => {
        const f = effortFacts(
            effort({
                chunks: [
                    chunk("A", "pending"),
                    chunk("B", "done"),
                    chunk("C", "skipped"),
                    chunk("D", "deferred"),
                    chunk("E", "done"),
                    chunk("F", "active"),
                ],
            }),
            []
        );
        expect([f.done, f.counted, f.skipped]).toEqual([2, 5, 1]);
        expect(f.segments).toEqual([
            { tone: "done", n: 2 },
            { tone: "active", n: 1 },
            { tone: "pending", n: 1 },
            { tone: "deferred", n: 1 },
        ]);
    });

    it("names the next chunk with its stage and tone, a deferred one included", () => {
        const staged = effortFacts(
            effort({ chunks: [chunk("A", "done", "S1"), chunk("B", "active", "S2 engine")] }),
            []
        );
        expect(staged.next).toEqual({ label: "B", stage: "S2 engine", tone: "active" });
        expect(staged.idle).toBe("");
        expect(effortFacts(effort({ chunks: [chunk("A", "done"), chunk("M1", "deferred")] }), []).next).toEqual({
            label: "M1",
            stage: "",
            tone: "deferred",
        });
        expect(effortFacts(effort({ chunks: [chunk("M1", "deferred"), chunk("B", "pending")] }), []).next?.label).toBe(
            "B"
        );
    });

    it("lists the children still in play with their progress, a paused one parked", () => {
        const all = [
            {
                oref: "effort:k1",
                title: "Scoring",
                status: "active",
                parentoid: "e1",
                done: 5,
                total: 9,
                updatedts: 0,
                chunks: [{ label: "dropped", status: "skipped" }],
            },
            { oref: "effort:k2", title: "Old", status: "archived", parentoid: "e1", done: 1, total: 1, updatedts: 0 },
            { oref: "effort:k3", title: "Cards", status: "paused", parentoid: "e1", done: 7, total: 8, updatedts: 0 },
            { oref: "effort:x", title: "Other", status: "active", parentoid: "e9", done: 0, total: 1, updatedts: 0 },
        ] as EffortSummary[];
        expect(effortFacts(effort({}), all).children).toEqual([
            { oref: "effort:k1", title: "Scoring", status: "active", tone: "active", done: 5, total: 8 },
            { oref: "effort:k3", title: "Cards", status: "paused", tone: "deferred", done: 7, total: 8 },
        ]);
    });

    it("says when there is nothing left to pick up", () => {
        expect(effortFacts(effort({}), [])).toMatchObject({ next: null, idle: "No chunks yet." });
        expect(effortFacts(effort({ chunks: [chunk("A", "done"), chunk("B", "skipped")] }), [])).toMatchObject({
            next: null,
            idle: "No open chunk.",
        });
    });
});

describe("groupChunksByStage fractions", () => {
    const row = (stage: string, status: string) => ({ stage, status, label: stage + status + Math.random() });
    it("prints done/total with a slash, skips out of the denominator", () => {
        const [g] = groupChunksByStage([row("A", "done"), row("A", "pending"), row("A", "skipped")]);
        expect(g.fraction).toBe("1/2");
        expect([g.done, g.total]).toEqual([1, 2]);
    });
    it("an all-skipped stage is 0/0, never a word that wraps", () => {
        const [g] = groupChunksByStage([row("A", "skipped")]);
        expect(g.fraction).toBe("0/0");
    });
});

describe("parentChoices (F11)", () => {
    const cards = [
        { oref: "effort:a1", title: "Cockpit focus and peek", ticket: "SIEM-1707" },
        { oref: "effort:b2", title: "Brief live pass" },
        { oref: "effort:c3", title: "Peek polish", ticket: "SIEM-1800" },
    ];

    it("excludes the initiative being edited", () => {
        expect(parentChoices(cards, "peek", "a1", 8).map((c) => c.oref)).toEqual(["effort:c3"]);
    });

    it("matches by ticket, case-insensitively", () => {
        expect(parentChoices(cards, "siem-1800", null, 8).map((c) => c.oref)).toEqual(["effort:c3"]);
    });

    it("matches by title, case-insensitively", () => {
        expect(parentChoices(cards, "BRIEF", null, 8).map((c) => c.oref)).toEqual(["effort:b2"]);
    });

    it("returns the first max for an empty query", () => {
        expect(parentChoices(cards, "  ", null, 2).map((c) => c.oref)).toEqual(["effort:a1", "effort:b2"]);
    });
});
