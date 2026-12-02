// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { ActiveWorkRow, DeltaRow, QueueRow, RunRow, ShippedRow } from "./briefingmodel";
import { buildAttentionQueue, DELTA_CAP, groupDelta } from "./briefingmodel";
import {
    behindGroups,
    capBehind,
    filterAsMenu,
    filterCount,
    filterLines,
    initiativeLine,
    initiativeProjects,
    initiativesMeta,
    keepsProject,
    keepsRunKind,
    kindFilterShown,
    kindLabels,
    lineKindCounts,
    lineOpenTarget,
    liveRunKindCounts,
    plainSummary,
    projectCountLabels,
    projectCounts,
    projectName,
    queueLine,
    readsAsInView,
    runKindCounts,
    runKindLegs,
    runRowFace,
    sessionLine,
    sessionWindow,
    SHIPPED_LABEL,
    shortTitle,
    sinceLabel,
    waitingSummary,
    workProjectCount,
    type BriefLine,
    type EffortIndex,
} from "./briefrows";
import { buildEffortCard } from "./effortmodel";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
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

    it("shows progress, the next chunk's short name, and ticket and project", () => {
        const card = buildEffortCard(
            summary([
                { label: "A", status: "done" },
                { label: "S8 item #2 deep-dive - narration spec", status: "active" },
                { label: "C", status: "skipped" },
                { label: "D", status: "pending" },
            ])
        );
        expect(initiativeLine(card)).toMatchObject({
            id: "initiatives:effort:e1",
            title: "SIEM",
            note: "S8 item #2 deep-dive",
            meta: "SIEM-1707 · cad",
            ticket: "SIEM-1707",
            state: "active",
            stateTone: "ok",
            progress: { done: 1, total: 3, pct: 33 },
            target: { oref: "effort:e1" },
        });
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

    it("reads an archived initiative as archived, faint, ahead of a blocked chunk", () => {
        const card = buildEffortCard(summary([{ label: "B", status: "blocked" }], { status: "archived" }));
        expect(initiativeLine(card)).toMatchObject({ state: "archived", stateTone: "faint" });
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

describe("sessionLine", () => {
    const run: ActiveWorkRow = {
        key: "run:run:r1",
        kind: "run",
        oref: "run:r1",
        name: "execute the plan",
        meta: "waveterm · executing",
        chip: { label: "executing", tone: "running" },
        mode: "quick",
        ts: NOW - 10 * DAY,
    };

    it("folds a run silent past seven days, and dates it by its age", () => {
        expect(sessionLine(run, NOW)).toMatchObject({
            id: "sessions:run:run:r1",
            kind: "▶ run",
            title: "execute the plan",
            meta: "waveterm · executing",
            state: "10d",
            stale: true,
            target: { oref: "run:r1" },
            runOid: "r1",
        });
        expect(sessionLine({ ...run, ts: NOW - DAY }, NOW).stale).toBe(false);
    });

    it("folds a run blocked past seven days, keeping its state; a recent block or an asking run stays", () => {
        const blocked = { ...run, chip: { label: "blocked", tone: "blocked" as const }, ts: NOW - 27 * DAY };
        expect(sessionLine(blocked, NOW)).toMatchObject({ kind: "! run", state: "blocked", stale: true });
        expect(sessionLine({ ...blocked, ts: NOW - 2 * DAY }, NOW).stale).toBe(false);
        const asking = { ...blocked, chip: { label: "asking", tone: "asking" as const } };
        expect(sessionLine(asking, NOW).stale).toBe(false);
    });

    it("never folds what needs eyes, and names its state instead of its age", () => {
        const agent: ActiveWorkRow = {
            key: "agent:t1",
            kind: "agent",
            oref: "agent:t1",
            name: "lead · SIEM status",
            meta: "claude · cad",
            chip: { label: "asking", tone: "asking" },
            mode: "",
            ts: NOW - 20 * DAY,
        };
        expect(sessionLine(agent, NOW)).toMatchObject({
            kind: "! agent",
            kindTone: "asking",
            state: "asking",
            stateTone: "asking",
            stale: false,
            target: null,
            agentId: "t1",
        });
    });

    const agent = (chip: ActiveWorkRow["chip"]): ActiveWorkRow => ({
        key: "agent:t1",
        kind: "agent",
        oref: "agent:t1",
        name: "lead",
        meta: "claude · cad",
        chip,
        mode: "",
        ts: NOW - DAY,
    });

    it("draws a running agent live, named by its state, and carries its id but no run oid", () => {
        const line = sessionLine(agent({ label: "working", tone: "running" }), NOW);
        expect(line).toMatchObject({
            kind: "▶ agent",
            kindTone: "active",
            state: "working",
            stateTone: "ok",
            agentId: "t1",
        });
        expect(line.runOid).toBeUndefined();
    });

    it("draws an agent that is neither running nor waiting muted", () => {
        expect(sessionLine(agent({ label: "idle", tone: "muted" }), NOW)).toMatchObject({
            kind: "· agent",
            kindTone: "muted",
            state: "idle",
            stateTone: "muted",
        });
    });

    it("keeps a run's state muted by its age even while it runs, and carries no agent id", () => {
        const line = sessionLine({ ...run, ts: NOW - DAY }, NOW);
        expect(line).toMatchObject({ kind: "▶ run", kindTone: "active", state: "1d", stateTone: "muted" });
        expect(line.agentId).toBeUndefined();
    });

    it("draws a run with no chip as idle, not running", () => {
        expect(sessionLine({ ...run, chip: null }, NOW)).toMatchObject({
            kind: "· run",
            kindTone: "muted",
            stateTone: "muted",
        });
    });

    it("strips only a leading run: prefix from the oref", () => {
        expect(sessionLine({ ...run, oref: "sub:run:r1" }, NOW).runOid).toBe("sub:run:r1");
    });

    it("carries a run's type from the snapshot's mode, and none for an agent", () => {
        expect(sessionLine({ ...run, mode: "orchestrator" }, NOW).runType).toBe("orchestrator");
        expect(sessionLine(run, NOW).runType).toBe("quick run");
        expect(sessionLine(agent({ label: "working", tone: "running" }), NOW).runType).toBeUndefined();
    });
});

describe("sessionWindow", () => {
    const runs = (n: number, ageMs: number, tag: string): RunRow[] =>
        Array.from({ length: n }, (_, i) => ({
            oref: `run:${tag}${i}`,
            oid: `${tag}${i}`,
            goal: `${tag} ${i}`,
            project: "waveterm",
            status: "executing",
            workerOrefs: [],
            mode: "quick",
            ts: NOW - ageMs - i * MIN,
        }));
    const legs = (activeRuns: RunRow[]) => ({ activeRuns, directAgents: [] });

    // capped first, a window of week-quiet runs showed nothing but the fold, and its "+N more" only fed the fold
    it("takes stale runs out before the cap, so the live ones still show", () => {
        const w = sessionWindow(legs([...runs(9, 10 * DAY, "old"), ...runs(2, 30 * MIN, "live")]), false, NOW);
        expect(w.rows.filter((r) => !sessionLine(r, NOW).stale).map((r) => r.name)).toEqual(["live 0", "live 1"]);
        expect(w.rows.filter((r) => sessionLine(r, NOW).stale)).toHaveLength(9);
        expect(w.more).toBe(0);
    });

    it("F15: counts each kind's live runs only, as the head's N live does", () => {
        const stale = runs(12, 10 * DAY, "old").map((r) => ({ ...r, mode: "orchestrator" }));
        const legs_ = legs([...stale, ...runs(2, 30 * MIN, "live")]);
        expect(liveRunKindCounts(legs_, NOW)).toEqual({ all: 2, orchestrator: 0, quick: 2 });
        const liveN = sessionWindow(legs_, false, NOW).rows.filter((r) => !sessionLine(r, NOW).stale).length;
        expect(liveN).toBe(2);
    });

    it("counts a direct agent under all only", () => {
        const agent = {
            oref: "agent:a1",
            id: "a1",
            name: "loom",
            task: "t",
            runtime: "claude",
            project: null,
            state: "working" as const,
            startedTs: NOW - 20 * DAY,
        };
        expect(liveRunKindCounts({ activeRuns: runs(1, 30 * MIN, "live"), directAgents: [agent] }, NOW)).toEqual({
            all: 2,
            orchestrator: 0,
            quick: 1,
        });
    });

    it("caps the live rows per kind and counts what the cap hid", () => {
        const closed = sessionWindow(legs(runs(10, 30 * MIN, "live")), false, NOW);
        expect(closed.rows).toHaveLength(8);
        expect(closed.more).toBe(2);
        const open = sessionWindow(legs(runs(10, 30 * MIN, "live")), true, NOW);
        expect(open.rows).toHaveLength(10);
        expect(open.more).toBe(0);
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
            meta: "",
            detail: "waveterm · Shipped the fold.",
            state: "2h",
            target: { oref: "run:r2" },
            hasReport: true,
            fresh: true,
            runType: "orchestrator",
            group: "shipped",
        });
    });

    it("titles a shipped run by its report's H1, else by its goal's lead sentence", () => {
        const row = (goal: string, summary: string): ShippedRow => ({
            oref: "run:" + goal.length,
            goal,
            project: "waveterm",
            summary,
            completedTs: NOW - MIN,
            fresh: false,
            hasReport: summary !== "",
            effortOid: "",
            chunkLabel: "",
            mode: "orchestrator",
        });
        const [group] = behindGroups(
            [],
            [
                row("Fix all findings in C:\\a\\report.md (read it by that path; shots beside it). Land.", ""),
                row("Fix the palette. Read first.", "# Run report: Palette fixes\n\n## Landed\n- none"),
            ],
            NOW
        );
        expect(group.lines.map((l) => l.title)).toEqual([
            "Fix all findings in C:\\a\\report.md (read it by that path; shots beside it).",
            "Palette fixes",
        ]);
    });
});

// F2: the cap counts the folded lines the region draws, not the events behind them
describe("capBehind", () => {
    const delta = (over: Partial<DeltaRow>): DeltaRow => ({
        key: "k",
        ts: NOW,
        kind: "decision",
        title: "a decision",
        wording: "Decision recorded",
        detail: null,
        oref: null,
        ...over,
    });
    const shipped: ShippedRow = {
        oref: "run:r9",
        goal: "shipped work",
        project: "",
        summary: "",
        completedTs: NOW - DAY,
        fresh: false,
        hasReport: false,
        effortOid: "",
        chunkLabel: "",
        mode: "",
    };

    it("folds 40 notes on one initiative into one digest and hides nothing", () => {
        const notes = Array.from({ length: 40 }, (_, i) =>
            delta({
                key: `n${i}`,
                ts: NOW - i * MIN,
                kind: "effort-note",
                title: "SIEM",
                detail: `A · note ${i}`,
                oref: "effort:e1",
            })
        );
        const capped = capBehind(behindGroups(groupDelta(notes, NOW), [], NOW), DELTA_CAP, false);
        expect(capped.more).toBe(0);
        expect(capped.groups.flatMap((g) => g.lines.map((l) => l.detail))).toEqual(["40 notes"]);
    });

    it("hides the folded lines past the cap across day groups", () => {
        const rows = Array.from({ length: 7 }, (_, i) => delta({ key: `d${i}`, ts: NOW - i * 4 * 60 * MIN }));
        const groups = behindGroups(groupDelta(rows, NOW), [], NOW);
        const capped = capBehind(groups, 5, false);
        expect(capped.more).toBe(2);
        expect(capped.groups.flatMap((g) => g.lines.map((l) => l.id))).toEqual(
            ["d0", "d1", "d2", "d3", "d4"].map((k) => "behind:" + k)
        );
        expect(capped.groups.every((g) => g.lines.length > 0)).toBe(true);
        expect(capBehind(groups, 5, true)).toEqual({ groups, more: 0 });
    });

    it("leaves Shipped to its own cap", () => {
        const rows = Array.from({ length: 7 }, (_, i) => delta({ key: `d${i}`, ts: NOW - i * MIN }));
        const groups = behindGroups(groupDelta(rows, NOW), [shipped], NOW);
        const capped = capBehind(groups, 5, false);
        expect(capped.more).toBe(2);
        expect(capped.groups.find((g) => g.label === SHIPPED_LABEL)).toBe(
            groups.find((g) => g.label === SHIPPED_LABEL)
        );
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
    it("names a project by its registry key, else the path's last segment", () => {
        expect(projectName("C:/x/waveterm", { waveterm: { path: "C:/x/waveterm" } } as never)).toBe("waveterm");
        expect(projectName("C:\\x\\orch-demo", {} as never)).toBe("orch-demo");
        expect(projectName("", {} as never)).toBe("");
    });
    it("names no project for an empty path, even one the registry also holds empty", () => {
        expect(projectName("", { blank: { path: "" } })).toBe("");
    });
    it("matches a registered path whatever its slashes, trailing slashes and case, and returns the registry key", () => {
        const projects = { Arc: { path: "C:/x/app" } };
        expect(projectName("c:\\X\\App\\", projects)).toBe("Arc");
        expect(projectName("C:/x/app//", projects)).toBe("Arc");
    });
    it("takes the first project whose path matches, skipping those with no path or another path", () => {
        const projects = { none: {}, other: { path: "C:/x/other" }, Arc: { path: "C:/x/app" } };
        expect(projectName("C:/x/app", projects)).toBe("Arc");
    });
    it("falls back to the path's last segment when no registered path matches", () => {
        expect(projectName("C:/x/zzz", { none: {}, Arc: { path: "C:/x/app" } })).toBe("zzz");
        expect(projectName("C:/x/zzz", null)).toBe("zzz");
        expect(projectName("C:/x/app//", {})).toBe("app");
        expect(projectName("C:/x/a/b", {})).toBe("b");
    });
    it("does not treat a slash inside a path as a trailing one when matching", () => {
        expect(projectName("C:/x/a/b", { ab: { path: "C:/x/ab" } })).toBe("b");
    });
    it("says since when the delta runs", () => {
        const now = new Date(2026, 8, 23, 10, 0).getTime();
        expect(sinceLabel(new Date(2026, 8, 22, 18, 40).getTime(), now, false)).toBe("since yesterday 18:40");
        expect(sinceLabel(new Date(2026, 8, 23, 9, 5).getTime(), now, false)).toBe("since today 09:05");
        expect(sinceLabel(new Date(2026, 8, 12, 9, 5).getTime(), now, false)).toBe("since Sep 12");
        expect(sinceLabel(0, now, true)).toBe("the last 7 days");
    });
});

describe("runRowFace", () => {
    const line = { id: "sessions:run:r1", title: "N1 box upgrade", age: "2h", runOid: "r1" } as BriefLine;
    const run = {
        id: "r1",
        mode: "orchestrator",
        status: "executing",
        runtime: "claude",
        createdts: 0,
        effortref: { effortoid: "e1", chunklabel: "N1 box upgrade" },
    } as unknown as Run;
    const effort = {
        oref: "effort:e1",
        title: "Scenario gate clearance",
        chunkStages: { "N1 box upgrade": "Phase 2 · upgrade" },
        ticket: "",
    };
    it("reads an orchestrator run as the design does", () => {
        const f = runRowFace({ line, run, asking: false, project: "arc-infra", effort });
        expect(f).toMatchObject({
            type: "orchestrator",
            meta: "lead · arc-infra",
            elapsed: "2h",
            state: "running",
            stateTone: "ok",
            dot: "live",
            canStop: true,
            chunkLabel: "Scenario gate clearance · Phase 2 · upgrade",
        });
    });
    it("an asking quick run shows asking and can be answered", () => {
        const f = runRowFace({
            line,
            run: { ...run, mode: "", runtime: "claude" } as Run,
            asking: true,
            project: "arc-infra",
        });
        expect(f).toMatchObject({
            type: "quick run",
            meta: "claude · arc-infra",
            state: "asking",
            stateTone: "asking",
            dot: "asking",
            chunkLabel: "",
        });
    });
    it("a direct agent has no Stop", () => {
        const f = runRowFace({
            line: { ...line, runOid: undefined, agentId: "a1", meta: "claude · waveterm", state: "working" },
            asking: false,
            project: "",
        });
        expect(f).toMatchObject({ type: "agent", meta: "claude · waveterm", canStop: false, state: "running" });
    });
    it("F6: a run line whose Run has not loaded answers in its sheet, typed by the snapshot's mode", () => {
        const unloaded = (runType: BriefLine["runType"]) =>
            runRowFace({ line: { ...line, runType, state: "2h" }, asking: false, project: "" });
        expect(unloaded("orchestrator")).toMatchObject({ type: "orchestrator", answer: "sheet" });
        expect(unloaded("quick run")).toMatchObject({ type: "quick run", answer: "sheet" });
    });
    it("F6: a loaded run answers in its sheet", () => {
        expect(runRowFace({ line, run, asking: true, project: "p" }).answer).toBe("sheet");
    });
    it("a cancelled run reads stopped, faint, and cannot be stopped again", () => {
        const f = runRowFace({ line, run: { ...run, status: "cancelled" } as Run, asking: false, project: "p" });
        expect(f).toMatchObject({ state: "stopped", stateTone: "faint", dot: "idle", canStop: false, stopped: true });
    });

    const agentLine = { ...line, runOid: undefined, agentId: "a1", meta: "claude · waveterm" } as BriefLine;
    const agentFace = (state: string, asking: boolean, over: Partial<BriefLine> = {}) =>
        runRowFace({ line: { ...agentLine, state, ...over }, asking, project: "" });

    it("a direct agent reads its own state, live and stoppable by nothing", () => {
        expect(agentFace("waiting", false)).toStrictEqual({
            type: "agent",
            meta: "claude · waveterm",
            elapsed: "2h",
            state: "waiting",
            stateTone: "ok",
            dot: "live",
            asking: false,
            canStop: false,
            stopped: false,
            chunkLabel: "",
            effortOref: "",
            chunk: "",
            answer: "agent",
        });
    });
    it("a direct agent asks when the roster says so or when its own line does", () => {
        for (const f of [agentFace("working", true), agentFace("asking", false)]) {
            expect(f).toMatchObject({ state: "asking", stateTone: "asking", dot: "asking", asking: true });
        }
    });

    it.each([
        ["blocked", "blocked", "asking", "live", true, false],
        ["awaiting-review", "review", "asking", "live", true, false],
        ["cancelled", "stopped", "faint", "idle", false, true],
        ["done", "done", "ok", "done", false, false],
        ["planning", "planning", "ok", "live", true, false],
        ["executing", "running", "ok", "live", true, false],
        [undefined, "running", "ok", "live", true, false],
    ])("reads a run whose status is %s", (status, state, stateTone, dot, canStop, stopped) => {
        const f = runRowFace({ line, run: { ...run, status } as unknown as Run, asking: false, project: "p" });
        expect([f.state, f.stateTone, f.dot, f.canStop, f.stopped]).toEqual([state, stateTone, dot, canStop, stopped]);
        expect(f.asking).toBe(false);
    });

    it("names the run's own runtime, falling back to claude when it has none", () => {
        const quick = (runtime: string) =>
            runRowFace({ line, run: { ...run, mode: "", runtime } as Run, asking: false, project: "p" }).meta;
        expect([quick("pi"), quick("")]).toEqual(["pi · p", "claude · p"]);
    });

    it("carries the linked chunk's label, effort and stage, or none when the run names no effort", () => {
        const linked = runRowFace({ line, run, asking: false, project: "p", effort });
        expect([linked.chunk, linked.effortOref, linked.chunkLabel]).toEqual([
            "N1 box upgrade",
            "effort:e1",
            "Scenario gate clearance · Phase 2 · upgrade",
        ]);
        const unstaged = runRowFace({
            line,
            run: { ...run, effortref: { effortoid: "e1", chunklabel: "Other" } } as unknown as Run,
            asking: false,
            project: "p",
            effort,
        });
        expect(unstaged.chunkLabel).toBe("Scenario gate clearance · unstaged");
        const bare = runRowFace({
            line,
            run: { ...run, effortref: undefined } as Run,
            asking: false,
            project: "p",
            effort,
        });
        expect([bare.chunk, bare.effortOref, bare.chunkLabel]).toEqual(["", "", ""]);
    });
});

describe("sessionLine age", () => {
    it("carries the row's age for the Runs meta line", () => {
        const now = 10 * DAY;
        const row = {
            kind: "run",
            key: "run:r1",
            oref: "run:r1",
            name: "x",
            meta: "",
            ts: now - 2 * 60 * MIN,
        } as ActiveWorkRow;
        expect(sessionLine(row, now).age).toBe("2h");
    });
});

describe("the Runs kind filter", () => {
    const row = (oid: string, mode: string): RunRow => ({
        oref: "run:" + oid,
        oid,
        goal: oid,
        project: "waveterm",
        status: "executing",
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

describe("initiativesMeta", () => {
    const card = (status: string, idleDays: number, blocked = 0) => ({
        status,
        updatedts: NOW - idleDays * DAY,
        blockedChunks: Array.from({ length: blocked }, () => ({})),
    });

    // F8: the blocked ones lead, before what was stopped on purpose
    it("leads with the initiatives that hold blocked work", () => {
        expect(initiativesMeta([card("active", 1, 2), card("active", 1, 1), card("paused", 1)], NOW)).toBe(
            "2 blocked · 1 paused"
        );
        expect(initiativesMeta([card("active", 9, 1), card("paused", 1)], NOW)).toBe(
            "1 blocked · 1 paused · 1 quiet 7d+"
        );
    });

    it("counts initiatives with no update in seven days as quiet, beside the paused ones", () => {
        expect(
            initiativesMeta([card("active", 19), card("active", 12), card("paused", 30), card("active", 1)], NOW)
        ).toBe("1 paused · 2 quiet 7d+");
    });

    it("reads all moving only when nothing is paused or quiet", () => {
        expect(initiativesMeta([card("active", 1), card("active", 6.9)], NOW)).toBe("all moving");
        expect(initiativesMeta([card("active", 8)], NOW)).toBe("1 quiet 7d+");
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
        expect(group.lines.map((l) => [l.kind, l.title, l.detail])).toEqual([
            ["Run started", "Fix the gate.", "waveterm · cancelled"],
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
        expect(group.lines[0].detail).toBe("portfolio-redesign · t-1: rebuilt the hero");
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

describe("waitingSummary", () => {
    const rows = buildAttentionQueue({
        attention: Array.from({ length: 11 }, (_, i) => ({
            kind: "ask",
            key: "ask:" + i,
            channelid: "c1",
            source: "s",
            text: "t" + i,
            action: "Answer",
            phaseidx: 0,
            waitingsince: NOW - (i + 1) * MIN,
        })),
        efforts: [],
    });
    it("summarizes the matching rows of the whole queue while filtering", () => {
        const s = waitingSummary(rows, rows.slice(0, 2), true, NOW);
        expect(s?.title).toBe("2 of 11 waiting match the filter");
        expect(s?.detail).toBe("2 asks · oldest 2m");
    });
    it("still says 0 of N when the filter matches none", () => {
        expect(waitingSummary(rows, [], true, NOW)).toEqual({
            title: "0 of 11 waiting match the filter",
            detail: "",
            oldestTs: null,
        });
    });
    it("reads as before with no filter, and as nothing with an empty queue", () => {
        expect(waitingSummary(rows, rows, false, NOW)?.title).toBe("11 things are waiting on you");
        expect(waitingSummary([], [], true, NOW)).toBeNull();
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
