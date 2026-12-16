// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { runWord, type RunFacts } from "@/app/view/agents/statuswords";
import { describe, expect, it } from "vitest";
import type { DeltaRow, QueueRow, RunRow, ShippedRow } from "./briefingmodel";
import { buildAttentionQueue, chunkKey } from "./briefingmodel";
import {
    ackKey,
    behindGroups,
    filterAsMenu,
    filterCount,
    filterLines,
    historyText,
    initiativeLine,
    initiativeProjects,
    initiativeStats,
    keepsProject,
    keepsRunKind,
    kindFilterShown,
    kindLabels,
    lineKindCounts,
    lineOpenTarget,
    plainSummary,
    projectCountLabels,
    projectCounts,
    queueLine,
    readsAsInView,
    runKindCounts,
    runKindLegs,
    shortTitle,
    sinceLabel,
    withoutSettledRows,
    workProjectCount,
    type BriefLine,
    type EffortIndex,
} from "./briefrows";
import { buildEffortCard } from "./effortmodel";

const MIN = 60_000;
const NOW = new Date(2026, 8, 15, 12, 0).getTime();

describe("queueLine", () => {
    const q: QueueRow = {
        key: "gate:1",
        title: "Approve the plan",
        source: "waveterm",
        detail: "waveterm · #arc",
        ts: NOW - 5 * MIN,
        action: "Review",
        nav: { kind: "channel", channelId: "c1", runId: "r1" },
        tone: "asking",
        attrib: "Orchestrator · S4c",
        why: "2 of 4 done",
        cites: [],
        wireKind: "dag-blocked",
        channelId: "c1",
        runId: "r1",
        taskId: "",
        retry: false,
    };

    it("reads kind, title, why, attribution and wait as one line that opens its target", () => {
        expect(queueLine(q, NOW)).toMatchObject({
            id: "waiting:gate:1",
            kind: "blocked",
            kindTone: "asking",
            title: "Approve the plan",
            note: "2 of 4 done",
            why: "2 of 4 done",
            meta: "Orchestrator · S4c · waveterm · #arc",
            state: "",
            age: "5m",
            target: { queue: { kind: "channel", channelId: "c1", runId: "r1" } },
        });
    });

    it("stays static when it names nothing to open, and prints no wait it does not know", () => {
        const line = queueLine({ ...q, nav: null, ts: null, tone: "error" }, NOW);
        expect([line.target, line.age, line.kindTone]).toEqual([null, "", "error"]);
    });

    it("draws an initiative card's why on its second line", () => {
        const line = queueLine({ ...q, wireKind: "initiative-checkin", attrib: "", subline: "4 landed · 2 live" }, NOW);
        expect([line.kind, line.detail]).toEqual(["check-in", "4 landed · 2 live"]);
    });

    it("says a parked chunk was parked by the conductor, ahead of its latest note", () => {
        const chunk = { effortOref: "effort:e1", label: "smoke", needs: "", parked: true };
        const latest = { ts: NOW - 3 * MIN, text: "the DEV box is free" };
        expect(queueLine({ ...q, chunk }, NOW).detail).toBe("parked by the conductor");
        expect(queueLine({ ...q, chunk: { ...chunk, latest } }, NOW).detail).toBe(
            "parked by the conductor · latest 3m · the DEV box is free"
        );
    });
});

describe("initiativeLine", () => {
    const summary = (chunks: { label: string; status: string }[], over: Partial<EffortSummary> = {}) =>
        ({
            oref: "effort:e1",
            title: "SIEM",
            status: "active",
            done: chunks.filter((c) => c.status === "done").length,
            total: chunks.length,
            activechunk: chunks.find((c) => c.status !== "done" && c.status !== "skipped")?.label,
            updatedts: NOW,
            project: "cad",
            ticket: "SIEM-1707",
            chunks,
            ...over,
        }) as EffortSummary;

    it("shows progress, the next chunk's full label and the age, with no word for plain active", () => {
        const card = buildEffortCard(
            summary([
                { label: "A", status: "done" },
                { label: "S8 item #2 deep-dive - narration spec", status: "active" },
                { label: "C", status: "skipped" },
                { label: "D", status: "pending" },
            ])
        );
        expect(initiativeLine(card, NOW + 14 * MIN)).toMatchObject({
            id: "initiatives:effort:e1",
            title: "SIEM",
            note: "S8 item #2 deep-dive - narration spec",
            meta: "SIEM-1707 · cad",
            ticket: "SIEM-1707",
            state: "",
            age: "14m",
            progress: { done: 1, total: 3, pct: 33 },
            target: { oref: "effort:e1" },
        });
    });

    it.each([
        ["SIEM-1707", "Detector models (SIEM-1707)", ""],
        ["SIEM-1707", "siem-1707: detector models", ""],
        ["SIEM-170", "Detector models (SIEM-1707)", "SIEM-170"],
    ])("drops the %s link when the title %s already names it", (ticket, title, shown) => {
        const card = buildEffortCard(summary([{ label: "A", status: "active" }], { ticket, title }));
        expect(initiativeLine(card, NOW).ticket).toBe(shown);
    });

    it("says deferred when all that is left to pick up is deferred", () => {
        const card = buildEffortCard(
            summary(
                [
                    { label: "A", status: "done" },
                    { label: "M1", status: "deferred" },
                ],
                { project: undefined, ticket: undefined }
            )
        );
        expect(initiativeLine(card)).toMatchObject({
            state: "deferred",
            stateTone: "muted",
            meta: "no project",
            ticket: "",
        });
    });

    it("puts a blocked chunk ahead of everything else it could say", () => {
        const card = buildEffortCard(
            summary([
                { label: "A", status: "active" },
                { label: "B", status: "blocked" },
            ])
        );
        expect(initiativeLine(card)).toMatchObject({ state: "1 blocked", stateTone: "asking" });
    });

    it("reads an archived initiative as archived, faint, ahead of a blocked chunk and its old conductor", () => {
        const card = buildEffortCard(
            summary([{ label: "B", status: "blocked" }], { status: "archived", autonomy: { state: "done" } })
        );
        expect(initiativeLine(card)).toMatchObject({ state: "archived", stateTone: "faint" });
        expect(initiativeLine(card).autonomy).toBeUndefined();
    });

    it("reads an initiative the conductor drives by its mode, ahead of a blocked chunk, with its latest move", () => {
        const card = buildEffortCard(
            summary(
                [
                    { label: "A", status: "active" },
                    { label: "B", status: "blocked" },
                ],
                { autonomy: { state: "auto" }, lastnote: { ts: NOW - 2 * MIN, text: "started run 8e1f" } }
            )
        );
        expect(initiativeLine(card, NOW)).toMatchObject({
            state: "auto",
            stateTone: "active",
            autonomy: { who: "conductor", when: "2m", text: "started run 8e1f", mark: "live" },
        });
        expect(initiativeLine(buildEffortCard(summary([{ label: "A", status: "active" }]))).autonomy).toBeUndefined();
    });

    it("tells a paused initiative's row what is finishing", () => {
        const card = buildEffortCard(
            summary(
                [{ label: "A", status: "active", workrefs: [{ kind: "run", oref: "run:77a0ffff", ts: 1 }] } as never],
                { autonomy: { state: "paused" } }
            )
        );
        expect(initiativeLine(card, NOW).autonomy?.text).toBe("run 77a0 finishing; nothing new starts");
    });
});

describe("behindGroups", () => {
    const delta = (over: Partial<DeltaRow>): DeltaRow => ({
        key: "k",
        ts: NOW,
        kind: "effort-note",
        title: "SIEM",
        wording: "effort-note",
        detail: "A · note",
        oref: "effort:e1",
        ...over,
    });

    it("folds an initiative's events into one digest that leads with its newest note", () => {
        const groups = behindGroups(
            [
                {
                    label: "Today",
                    rows: [
                        delta({ key: "1", ts: NOW - MIN, kind: "chunk-added", detail: "B · " }),
                        delta({ key: "2", ts: NOW - 2 * MIN, detail: "A · Shipped the fold. Then more." }),
                        delta({
                            key: "3",
                            ts: NOW - 3 * MIN,
                            kind: "run-done",
                            title: "execute plan",
                            wording: "Run completed",
                            detail: "summary",
                            oref: "run:r1",
                        }),
                        delta({ key: "4", ts: NOW - 4 * MIN, kind: "chunk-done", detail: "A · plan written" }),
                    ],
                },
            ],
            [],
            NOW
        );
        expect(groups.map((g) => g.label)).toEqual(["Today"]);
        expect(groups[0].lines.map((l) => [l.id, l.kind, l.title, l.note, l.detail, l.state])).toEqual([
            [
                "behind:effort:Today:effort:e1",
                "Initiative",
                "SIEM",
                "Shipped the fold.",
                "2 notes · 1 chunk done · 1 chunk added",
                "1m",
            ],
            ["behind:3", "Run completed", "execute plan", "", "summary", "3m"],
        ]);
        expect(groups[0].lines[0].target).toEqual({ oref: "effort:e1" });
        expect(groups[0].lines.map((l) => [l.group, l.kindTone])).toEqual([
            ["delta", "muted"],
            ["delta", "ok"],
        ]);
    });

    it("keeps a record's event in the kind column and its status in the detail", () => {
        const [group] = behindGroups(
            [
                {
                    label: "Today",
                    rows: [
                        delta({
                            key: "d",
                            kind: "dossier",
                            title: "Clear the gate",
                            wording: "Record updated · current status: blocked",
                            detail: "status: blocked",
                            oref: "task:d1",
                        }),
                    ],
                },
            ],
            [],
            NOW
        );
        expect(group.lines[0]).toMatchObject({
            kind: "Record updated",
            kindTone: "asking",
            detail: "current status: blocked",
        });
    });

    it("says what an initiative did when it wrote no note", () => {
        const [group] = behindGroups(
            [
                {
                    label: "Yesterday",
                    rows: [
                        delta({ key: "1", kind: "effort-status", detail: "paused" }),
                        delta({ key: "2", kind: "effort-created", detail: "3 chunks" }),
                    ],
                },
            ],
            [],
            NOW
        );
        expect([group.lines[0].note, group.lines[0].detail]).toEqual(["", "created · marked paused"]);
    });

    it("reads the digest off the newest event whatever order the rows arrive in", () => {
        const [group] = behindGroups(
            [
                {
                    label: "Today",
                    rows: [
                        delta({ key: "1", ts: NOW - 3 * MIN, title: "oldest", detail: "A · Oldest note. x" }),
                        delta({ key: "2", ts: NOW - 2 * MIN, title: "middle", detail: "A · Middle note." }),
                        delta({ key: "3", ts: NOW - MIN, title: "newest", detail: "A · Newest note. y" }),
                    ],
                },
            ],
            [],
            NOW
        );
        expect(group.lines).toHaveLength(1);
        expect(group.lines[0]).toMatchObject({
            title: "newest",
            note: "Newest note.",
            detail: "3 notes",
            state: "1m",
        });
    });

    it("counts as notes only a chunk event that wrote text, not a bookkeeping line or another kind", () => {
        const [group] = behindGroups(
            [
                {
                    label: "Today",
                    rows: [
                        delta({ key: "1", ts: NOW - MIN, detail: "A · " }),
                        delta({ key: "2", ts: NOW - 2 * MIN, kind: "chunk-added", detail: "B · renamed from X" }),
                        delta({ key: "3", ts: NOW - 3 * MIN, kind: "effort-status", detail: "paused" }),
                        delta({ key: "4", ts: NOW - 4 * MIN, detail: "A · Real note. More." }),
                    ],
                },
            ],
            [],
            NOW
        );
        expect([group.lines[0].note, group.lines[0].detail]).toEqual([
            "Real note.",
            "1 note · 1 chunk added · marked paused",
        ]);
    });

    it("points a row at its own address, or at nothing when it has none", () => {
        const [group] = behindGroups(
            [
                {
                    label: "Today",
                    rows: [
                        delta({
                            key: "a",
                            kind: "run-done",
                            wording: "Run completed",
                            detail: "summary",
                            oref: "run:r1",
                        }),
                        delta({ key: "b", kind: "decision", wording: "Decision", detail: "kept", oref: undefined }),
                    ],
                },
            ],
            [],
            NOW
        );
        expect(group.lines.map((l) => l.target)).toEqual([{ oref: "run:r1" }, null]);
    });

    it("rewords a status only for a record, and only when the detail is a status", () => {
        const [group] = behindGroups(
            [
                {
                    label: "Today",
                    rows: [
                        delta({ key: "a", kind: "decision", wording: "Decision", detail: "status: kept", oref: "d:1" }),
                        delta({ key: "b", kind: "dossier", wording: "Record updated", detail: "blocked", oref: "d:2" }),
                    ],
                },
            ],
            [],
            NOW
        );
        expect(group.lines.map((l) => l.detail)).toEqual(["status: kept", "blocked"]);
    });

    it("keeps shipped runs as their own group", () => {
        const groups = behindGroups(
            [],
            [
                {
                    oref: "run:r2",
                    goal: "ship it",
                    project: "waveterm",
                    summary: "Shipped the fold. Then more.",
                    completedTs: NOW - 2 * 60 * MIN,
                    fresh: true,
                    hasReport: true,
                    effortOid: "",
                    chunkLabel: "",
                    mode: "orchestrator",
                },
            ],
            NOW
        );
        expect(groups).toHaveLength(1);
        expect(groups[0].label).toBe("Shipped · 7 days");
        expect(groups[0].lines[0]).toMatchObject({
            id: "behind:shipped:run:r2",
            kind: "Shipped",
            kindTone: "ok",
            title: "ship it",
            meta: "waveterm",
            detail: "Shipped the fold.",
            state: "2h",
            target: { oref: "run:r2" },
            hasReport: true,
            fresh: true,
            runType: "orchestrator",
            group: "shipped",
        });
    });

    // the name the run's page and the tree give it: its report's H1 is no second one
    it("names a run by its plan's title, else by its goal's first line", () => {
        const ship = (oref: string, goal: string): ShippedRow => ({
            oref,
            goal,
            project: "waveterm",
            summary: "# Run report: Palette fixes\n\n## Landed\n- none",
            completedTs: NOW - MIN,
            fresh: false,
            hasReport: true,
            effortOid: "",
            chunkLabel: "",
            mode: "orchestrator",
        });
        const start = delta({ kind: "run-created", title: "Port it. Then land.", detail: "", oref: "run:r3" });
        const runs = new Map([
            ["r1", { title: "The plan's title", word: runWord({ status: "done" }) }],
            ["r3", { title: "Port the importer", word: runWord({ status: "planning" }) }],
        ]);
        const [today, shipped] = behindGroups(
            [{ label: "Today", rows: [start, { ...start, oref: "run:r4" }] }],
            [
                ship("run:r1", "Fix the palette. Read first."),
                ship("run:r2", "Fix all findings in C:\\a\\report.md (read it; shots beside it). Land."),
            ],
            NOW,
            { runs }
        );
        expect(shipped.lines.map((l) => l.title)).toEqual([
            "The plan's title",
            "Fix all findings in C:\\a\\report.md (read it; shots beside it).",
        ]);
        expect(today.lines.map((l) => l.title)).toEqual(["Port the importer", "Port it."]);
    });

    it("reads a run's start and its end by the run's own word, and says nothing of one that has not loaded", () => {
        const start = (oref: string) =>
            delta({ kind: "run-created", title: "g", wording: "Run started", detail: "status: executing", oref });
        const word = (facts: RunFacts) => ({ title: "t", word: runWord(facts) });
        const runs = new Map([
            ["planning", word({ mode: "orchestrator", status: "executing" })],
            ["held", word({ status: "done", land: { state: "held" } })],
        ]);
        const ship = { oref: "run:held", goal: "g", project: "", summary: "", completedTs: NOW } as ShippedRow;
        const [today, shipped] = behindGroups(
            [{ label: "Today", rows: [start("run:planning"), start("run:unloaded")] }],
            [ship, { ...ship, oref: "run:unloaded" }],
            NOW,
            { runs }
        );
        expect(today.lines.map((l) => [l.kind, l.detail])).toEqual([
            ["Run started", "planning"],
            ["Run started", ""],
        ]);
        expect(shipped.lines.map((l) => historyText(l).outcome)).toEqual([{ text: "land held", tone: "asking" }, null]);
    });
});

describe("historyText", () => {
    const [digests, shipped] = behindGroups(
        [
            {
                label: "Today",
                rows: [
                    {
                        key: "n1",
                        ts: NOW,
                        kind: "effort-note",
                        title: "SIEM",
                        wording: "Note",
                        detail: "A · switchover bench started",
                        oref: "effort:e1",
                        project: "/dev/portfolio",
                    },
                ],
            },
        ],
        [
            {
                oref: "run:r9",
                goal: "Ship the hero",
                project: "/dev/portfolio",
                summary: "Rebuilt the hero.",
                completedTs: NOW,
                fresh: false,
                hasReport: true,
                effortOid: "e1",
                chunkLabel: "Hero",
                mode: "orchestrator",
            },
        ],
        NOW,
        {
            efforts: new Map([["e1", { oref: "effort:e1", title: "SIEM", chunkStages: {}, ticket: "" }]]),
            runs: new Map([
                ["r9", { title: "Ship the hero", word: runWord({ status: "done", land: { state: "landed" } }) }],
            ]),
        }
    );

    it("reads an initiative's digest as its newest note over its project and counts", () => {
        expect(historyText(digests.lines[0])).toMatchObject({
            text: "switchover bench started",
            meta: "portfolio · 1 note",
            outcome: null,
            mark: "initiative",
        });
    });

    it("reads a run as its summary over where it ran, and says whether it waits on you", () => {
        expect(historyText(shipped.lines[0])).toEqual({
            text: "Rebuilt the hero.",
            meta: "portfolio · SIEM › Hero · orchestrator · report",
            tip: "Ship the hero\nRebuilt the hero.\nportfolio · SIEM › Hero · orchestrator · report",
            outcome: { text: "landed", tone: "ok" },
            mark: "run",
        });
        expect(historyText({ ...shipped.lines[0], state: "unverified" }).outcome).toEqual({
            text: "unverified",
            tone: "asking",
        });
    });

    it("keeps the tooltip under 200 characters for a long goal, with all three of its lines", () => {
        const title = "Redesign the hero ".repeat(10).trim();
        const { tip } = historyText({ ...shipped.lines[0], title });
        expect(tip.length).toBeLessThan(200);
        const [name, text, meta] = tip.split("\n");
        expect(name).toMatch(/^Redesign the hero .*…$/);
        expect([text, meta]).toEqual(["Rebuilt the hero.", "portfolio · SIEM › Hero · orchestrator · report"]);
    });
});

describe("filterLines", () => {
    const line = (id: string, over: Partial<BriefLine>): BriefLine => ({
        id,
        kind: "",
        kindTone: "muted",
        title: "",
        note: "",
        meta: "",
        state: "",
        stateTone: "muted",
        progress: null,
        target: null,
        why: "",
        age: "",
        detail: "",
        ...over,
    });

    it("matches any column the line shows, ignoring case", () => {
        const lines = [line("a", { title: "SIEM", meta: "cad" }), line("b", { title: "Ambient", note: "trust fixes" })];
        expect(filterLines(lines, "TRUST").map((l) => l.id)).toEqual(["b"]);
        expect(filterLines(lines, "cad").map((l) => l.id)).toEqual(["a"]);
        expect(filterLines(lines, "  ").map((l) => l.id)).toEqual(["a", "b"]);
        expect(filterLines([line("c", { detail: "waveterm · shipped" })], "waveterm").map((l) => l.id)).toEqual(["c"]);
    });
});

describe("design row helpers", () => {
    it("says since when the delta runs", () => {
        const now = new Date(2026, 8, 23, 10, 0).getTime();
        expect(sinceLabel(new Date(2026, 8, 22, 18, 40).getTime(), now, false)).toBe("since yesterday 18:40");
        expect(sinceLabel(new Date(2026, 8, 23, 9, 5).getTime(), now, false)).toBe("since today 09:05");
        expect(sinceLabel(new Date(2026, 8, 12, 9, 5).getTime(), now, false)).toBe("since Sep 12");
        expect(sinceLabel(0, now, true)).toBe("the last 7 days");
    });
});

describe("the Runs kind filter", () => {
    const row = (oid: string, mode: string): RunRow => ({
        oref: "run:" + oid,
        oid,
        goal: oid,
        project: "waveterm",
        workerOrefs: [],
        mode,
        ts: NOW,
    });
    const agent = {
        oref: "agent:a1",
        id: "a1",
        name: "a1",
        task: "t",
        runtime: "claude",
        project: null,
        state: "working" as const,
        startedTs: NOW,
    };
    const legs = {
        activeRuns: [row("lead", "orchestrator"), row("q", "quick"), row("legacy", "pipeline"), row("old", "")],
        directAgents: [agent],
    };

    it("keeps everything on all", () => {
        expect(runKindLegs(legs, "all")).toBe(legs);
    });

    it("keeps only orchestrator runs, and no direct agent", () => {
        const got = runKindLegs(legs, "orchestrator");
        expect(got.activeRuns.map((r) => r.oid)).toEqual(["lead"]);
        expect(got.directAgents).toEqual([]);
    });

    it("reads every other mode as a quick run", () => {
        const got = runKindLegs(legs, "quick");
        expect(got.activeRuns.map((r) => r.oid)).toEqual(["q", "legacy", "old"]);
        expect(got.directAgents).toEqual([]);
    });

    it("filters a shipped run by its mode the same way", () => {
        expect(keepsRunKind("orchestrator", "orchestrator")).toBe(true);
        expect(keepsRunKind("orchestrator", "quick")).toBe(false);
        expect(keepsRunKind("quick", "orchestrator")).toBe(false);
        expect(keepsRunKind("all", "quick")).toBe(true);
    });
});

describe("lineOpenTarget", () => {
    it("is the target a row's click opens: a queue channel, a queue address, or the row's own address", () => {
        expect(lineOpenTarget({ queue: { kind: "channel", channelId: "c1", runId: "r1" } })).toEqual({
            kind: "channel",
            channelId: "c1",
            runId: "r1",
        });
        expect(lineOpenTarget({ queue: { kind: "channel", channelId: "c1", runId: null } })).toEqual({
            kind: "channel",
            channelId: "c1",
            runId: undefined,
        });
        expect(lineOpenTarget({ queue: { kind: "oref", oref: "run:r2" } })).toEqual({ kind: "run", runId: "r2" });
        expect(lineOpenTarget({ oref: "effort:e1" })).toEqual({ kind: "effort", effortId: "e1" });
    });

    it("is null for a row with no target or an address the router cannot open", () => {
        expect(lineOpenTarget(null)).toBeNull();
        expect(lineOpenTarget({ oref: "" })).toBeNull();
        expect(lineOpenTarget({ oref: "nonsense:x" })).toBeNull();
    });
});

describe("readsAsInView", () => {
    it("needs half of a short region on screen, not just its head peeking in", () => {
        expect(readsAsInView(40, 300, 900)).toBe(false);
        expect(readsAsInView(150, 300, 900)).toBe(true);
    });

    it("needs half the viewport filled when the region is taller than the screen", () => {
        expect(readsAsInView(400, 2000, 900)).toBe(false);
        expect(readsAsInView(450, 2000, 900)).toBe(true);
    });

    it("never counts a region that is not laid out", () => {
        expect(readsAsInView(0, 0, 900)).toBe(false);
    });
});

describe("initiativeProjects", () => {
    it("names each project once, alphabetically, with the no-project bucket last", () => {
        expect(
            initiativeProjects([
                { project: "waveterm" },
                {},
                { project: "opal" },
                { project: "waveterm" },
                { project: "" },
            ])
        ).toEqual(["opal", "waveterm", ""]);
    });

    it("is empty when there are no initiatives", () => {
        expect(initiativeProjects([])).toEqual([]);
    });
});

describe("filter counts", () => {
    it("counts initiatives per project, the unnamed ones under the empty name", () => {
        const got = projectCounts([{ project: "opal" }, { project: "waveterm" }, { project: "opal" }, {}]);
        expect([...got]).toEqual([
            ["opal", 2],
            ["waveterm", 1],
            ["", 1],
        ]);
    });

    it("counts runs per kind, reading every other mode as quick, and direct agents only under all", () => {
        expect(runKindCounts(["orchestrator", "quick", "pipeline", ""], 2)).toEqual({
            all: 6,
            orchestrator: 1,
            quick: 3,
        });
    });
});

describe("filterAsMenu", () => {
    it("keeps a line of chips up to six choices besides all, and a menu past that", () => {
        expect(filterAsMenu(3)).toBe(false);
        expect(filterAsMenu(7)).toBe(false);
        expect(filterAsMenu(8)).toBe(true);
    });
});

describe("keepsProject", () => {
    it("keeps every initiative under all, and only the picked project's otherwise", () => {
        expect(keepsProject(null, "opal")).toBe(true);
        expect(keepsProject(null, undefined)).toBe(true);
        expect(keepsProject("opal", "opal")).toBe(true);
        expect(keepsProject("opal", "waveterm")).toBe(false);
        expect(keepsProject("opal", undefined)).toBe(false);
    });

    it("picks the initiatives without a project with the empty name", () => {
        expect(keepsProject("", undefined)).toBe(true);
        expect(keepsProject("", "")).toBe(true);
        expect(keepsProject("", "opal")).toBe(false);
    });
});

describe("initiativeStats", () => {
    it.each([
        [
            { conductors: 3, blocked: 11, paused: 1, quiet: 25, archived: 181 },
            "3 conductors · 11 blocked · 1 paused · 25 quiet 7d+ · 181 archived",
        ],
        [{ conductors: 1, blocked: 0, paused: 0, quiet: 2, archived: 0 }, "1 conductor · 2 quiet 7d+"],
        // a group heading counts neither conductors nor paused
        [{ blocked: 8, quiet: 14, archived: 0 }, "8 blocked · 14 quiet 7d+"],
        [{ blocked: 0, quiet: 0, archived: 0 }, ""],
    ])("%o reads %s", (counts, text) => {
        expect(initiativeStats(counts).join(" · ")).toBe(text);
    });
});

describe("Behind you's short, grouped rows", () => {
    const runEvent = (over: Partial<DeltaRow>): DeltaRow => ({
        key: "run-created:" + (over.oref ?? ""),
        ts: NOW - MIN,
        kind: "run-created",
        title: "Fix the gate.\n\nA second paragraph of goal.",
        wording: "Run started",
        detail: "status: cancelled",
        oref: "run:r1",
        project: "C:\\Users\\me\\IdeaProjects\\waveterm",
        effortOid: "",
        ...over,
    });
    const index: EffortIndex = new Map([["e1", { oref: "effort:e1", title: "Brief", chunkStages: {}, ticket: "" }]]);

    it("folds an initiative's runs into its digest, counted once per run", () => {
        const [group] = behindGroups(
            [
                {
                    label: "Today",
                    rows: [
                        runEvent({ key: "a", oref: "run:r1", effortOid: "e1" }),
                        runEvent({ key: "b", oref: "run:r1", kind: "run-done", effortOid: "e1", ts: NOW - 2 * MIN }),
                        runEvent({ key: "c", oref: "run:r2", effortOid: "e1", ts: NOW - 3 * MIN }),
                    ],
                },
            ],
            [],
            NOW,
            { efforts: index }
        );
        expect(group.lines.map((l) => [l.kind, l.title, l.detail, l.target])).toEqual([
            ["Initiative", "Brief", "2 runs", { oref: "effort:e1" }],
        ]);
    });

    it("keeps a run whose initiative it cannot name as its own row: first-line title, project name", () => {
        const [group] = behindGroups([{ label: "Today", rows: [runEvent({ effortOid: "archived" })] }], [], NOW, {
            efforts: index,
            projects: { waveterm: { path: "C:/Users/me/IdeaProjects/waveterm" } },
        });
        expect(group.lines.map((l) => [l.kind, l.title, l.meta, l.detail])).toEqual([
            ["Run started", "Fix the gate.", "waveterm", ""],
        ]);
    });

    it("names a shipped run's initiative and chunk, and nothing for one the index cannot name", () => {
        const ship = (oref: string, effortOid: string, chunkLabel: string): ShippedRow => ({
            oref,
            goal: "ship it",
            project: "",
            summary: "",
            completedTs: NOW - MIN,
            fresh: false,
            hasReport: false,
            effortOid,
            chunkLabel,
            mode: "orchestrator",
        });
        const [group] = behindGroups(
            [],
            [ship("run:a", "e1", "Review: Setup"), ship("run:b", "archived", "Old"), ship("run:c", "", "")],
            NOW,
            { efforts: index }
        );
        expect(group.lines.map((l) => l.initiative)).toEqual([
            { title: "Brief", chunk: "Review: Setup" },
            undefined,
            undefined,
        ]);
    });

    it("cuts a goal to its first line's lead sentence", () => {
        expect(shortTitle("Fix every chunk of the Brief. Read it first.\n\nMore")).toBe(
            "Fix every chunk of the Brief."
        );
    });
});

describe("plainSummary", () => {
    it("takes the first prose line of a report, not its markdown", () => {
        expect(
            plainSummary("# Run report: Portfolio\n\n## Tasks\n- t-1: **built** the [grid](x.md) in `app.tsx`")
        ).toBe("t-1: built the grid in app.tsx");
        expect(plainSummary("# only a heading\n---")).toBe("");
        expect(plainSummary("Shipped the fold. Then more.")).toBe("Shipped the fold.");
    });

    it.each([
        ["Tasks:\n- t-1: built the grid", "t-1: built the grid"],
        ["**Tasks:**\n\n- t-1: built the grid", "t-1: built the grid"],
        ["Tasks:", ""],
    ])("skips a bare label: %j", (md, want) => {
        expect(plainSummary(md)).toBe(want);
    });

    it("names a shipped run's project, not its cwd", () => {
        const [group] = behindGroups(
            [],
            [
                {
                    oref: "run:r2",
                    goal: "ship it",
                    project: "C:\\Users\\me\\IdeaProjects\\portfolio-redesign",
                    summary: "# Run report: Portfolio\n## Tasks\n- t-1: rebuilt the hero",
                    completedTs: NOW - MIN,
                    fresh: false,
                    hasReport: true,
                    effortOid: "",
                    chunkLabel: "",
                    mode: "quick",
                },
            ],
            NOW
        );
        expect([group.lines[0].meta, group.lines[0].detail]).toEqual(["portfolio-redesign", "t-1: rebuilt the hero"]);
    });
});

// F1: the header counts registered projects, not the work-state keys the server groups by
describe("workProjectCount", () => {
    const keys = [
        "C:/x/waveterm",
        "waveterm",
        "C:/Users/me/AppData/Local/arc-wt/5638249e-t-1",
        "(none)",
        "C:/Temp/verify-diff-states-1",
    ];
    it("counts the distinct registered projects the keys resolve to, by path or by name", () => {
        expect(workProjectCount(keys, { waveterm: { path: "C:\\x\\waveterm\\" } })).toBe(1);
    });
    it("counts nothing with an empty registry", () => {
        expect(workProjectCount(keys, {})).toBe(0);
    });
    it("counts a project named by its key once with its path", () => {
        expect(workProjectCount(["waveterm", "c:\\X\\WaveTerm"], { waveterm: { path: "C:/x/waveterm" } })).toBe(1);
    });
    it("counts two registered projects, and not a registry member's prototype names", () => {
        const projects = { a: { path: "C:/a" }, b: { path: "C:/b" }, c: {} };
        expect(workProjectCount(["C:/a", "b", "constructor", "toString"], projects)).toBe(2);
    });
});

// F16: while a filter is active every count is the matching rows "of" the unfiltered count
describe("filterCount", () => {
    it("reads the total alone with no filter, and N of M while filtering", () => {
        expect(filterCount(41, 41, false)).toBe("41");
        expect(filterCount(0, 41, true)).toBe("0 of 41");
        expect(filterCount(3, 12, true)).toBe("3 of 12");
        expect(filterCount(12, 12, true)).toBe("12 of 12");
    });
});

describe("withoutSettledRows", () => {
    const item = (kind: string, runid: string, waitingsince: number): AttentionItem => ({
        kind,
        key: kind === "chunk-blocked" ? chunkKey("effort:e1", runid) : `${kind}:${runid}`,
        channelid: "c1",
        runid,
        source: "s",
        text: "t",
        action: "Review",
        phaseidx: 0,
        waitingsince,
    });
    const settled = new Map([
        [ackKey("r1"), NOW],
        [chunkKey("effort:e1", "soak"), NOW],
    ]);
    it.each([
        ["a chunk just unblocked goes", item("chunk-blocked", "soak", NOW - MIN), 0],
        ["another chunk stays", item("chunk-blocked", "label", NOW - MIN), 1],
        ["a chunk blocked again since stays", item("chunk-blocked", "soak", NOW + MIN), 1],
        ["the acknowledged run's unverified row goes", item("run-unverified", "r1", NOW - MIN), 0],
        ["another run's stays", item("run-unverified", "r2", NOW - MIN), 1],
        ["the run's other rows stay", item("run-land-held", "r1", NOW - MIN), 1],
        ["one raised after the acknowledgement stays", item("run-unverified", "r1", NOW + MIN), 1],
    ])("%s", (_name, a, kept) => {
        expect(withoutSettledRows(buildAttentionQueue({ attention: [a], efforts: [] }), settled)).toHaveLength(kept);
    });
});

describe("filter chip labels", () => {
    const run = (runType: "orchestrator" | "quick run") => ({ runType }) as BriefLine;
    it("counts lines by run kind, an agent line only under all", () => {
        expect(lineKindCounts([run("orchestrator"), run("quick run"), run("quick run"), {} as BriefLine])).toEqual({
            all: 4,
            orchestrator: 1,
            quick: 2,
        });
    });
    it("labels each kind with its total, or its matches of the total while filtering", () => {
        const total = { all: 5, orchestrator: 2, quick: 3 };
        expect(kindLabels(total, null)).toEqual({ all: "5", orchestrator: "2", quick: "3" });
        expect(kindLabels(total, { all: 1, orchestrator: 0, quick: 1 })).toEqual({
            all: "1 of 5",
            orchestrator: "0 of 2",
            quick: "1 of 3",
        });
    });
    it("hides the kind chips over no runs, unless a kind is still picked", () => {
        expect(kindFilterShown(0, "all")).toBe(false);
        expect(kindFilterShown(0, "orchestrator")).toBe(true);
        expect(kindFilterShown(3, "all")).toBe(true);
    });
    it("labels each project with its initiatives, or its matching ones while filtering", () => {
        const cards = [{ project: "a" }, { project: "a" }, { project: "" }];
        expect(projectCountLabels(cards, null)).toEqual({
            all: "3",
            byProject: new Map([
                ["a", "2"],
                ["", "1"],
            ]),
        });
        expect(projectCountLabels(cards, [{ project: "a" }])).toEqual({
            all: "1 of 3",
            byProject: new Map([
                ["a", "1 of 2"],
                ["", "0 of 1"],
            ]),
        });
    });
});
