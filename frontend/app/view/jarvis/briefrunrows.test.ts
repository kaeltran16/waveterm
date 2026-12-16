// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { runFacts, runWord, type AgentStanding, type RunFacts, type WaitOwner } from "@/app/view/agents/statuswords";
import { describe, expect, it } from "vitest";
import type { ActiveWorkRow, RunRow } from "./briefingmodel";
import type { BriefLine } from "./briefrows";
import {
    groupUnderConductors,
    liveRunKindCounts,
    runRowFace,
    runsThatNeedYou,
    sessionLine,
    sessionWindow,
} from "./briefrunrows";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = new Date(2026, 8, 15, 12, 0).getTime();

describe("sessionLine", () => {
    const run: ActiveWorkRow = {
        key: "run:run:r1",
        kind: "run",
        oref: "run:r1",
        name: "execute the plan",
        meta: "waveterm",
        chip: null,
        needsYou: false,
        mode: "quick",
        ts: NOW - 10 * DAY,
        stateTs: NOW - 2 * DAY,
    };
    const reads = (facts: RunFacts, title = "The plan's title") => ({ title, word: runWord(facts) });

    it("reads a run by its own title and word, and times it by its state", () => {
        const line = sessionLine(run, NOW, reads({ mode: "orchestrator", status: "executing" }));
        expect(line).toMatchObject({
            id: "sessions:run:run:r1",
            kind: "· run",
            title: "The plan's title",
            meta: "waveterm",
            state: "planning",
            stateTone: "active",
            age: "2d",
            target: { oref: "run:r1" },
            runOid: "r1",
        });
        expect(line.agentId).toBeUndefined();
    });

    // the snapshot's item says only "status: done", of a run whose land may be pending or held
    it("says nothing of a run that has not loaded", () => {
        expect(sessionLine(run, NOW)).toMatchObject({ title: "execute the plan", state: "", stateTone: "faint" });
    });

    const held: RunFacts = { status: "done", land: { state: "held" } };
    it.each<[string, RunFacts, boolean, WaitOwner | null, string, string]>([
        ["a held land you have", held, true, null, "land held · waits on you", "asking"],
        ["a held land its conductor has", held, false, "conductor", "land held · conductor has it", "muted"],
        // the run's wait is yours, but it is a check that holds no run, so the needs-you rows leave the run out
        ["a held land whose run's wait is yours alone", held, false, "you", "land held · waits on you", "asking"],
        [
            "a failed final stage its lead has",
            { status: "executing", final: { state: "failed", round: 1 } },
            false,
            "lead",
            "final failed · lead has it",
            "muted",
        ],
        ["a block nobody has yet", { status: "blocked" }, false, null, "blocked", "asking"],
        ["a failed run", { status: "failed" }, false, null, "failed", "error"],
        ["a landed run", { status: "done", land: { state: "landed" } }, false, null, "landed", "ok"],
        ["a cancelled run", { status: "cancelled" }, false, null, "cancelled", "faint"],
    ])("reads %s with its owner, in the owner's tone", (_, facts, needsYou, owner, state, stateTone) => {
        expect(sessionLine({ ...run, needsYou }, NOW, reads(facts), owner)).toMatchObject({ state, stateTone });
    });

    it("folds a run quiet past seven days, unless it needs you", () => {
        expect(sessionLine(run, NOW).stale).toBe(true);
        expect(sessionLine({ ...run, ts: NOW - DAY }, NOW).stale).toBe(false);
        expect(sessionLine({ ...run, needsYou: true }, NOW)).toMatchObject({ kind: "! run", stale: false });
    });

    it("never folds what needs eyes, and names its state instead of its age", () => {
        const agent: ActiveWorkRow = {
            key: "agent:t1",
            kind: "agent",
            oref: "agent:t1",
            name: "lead · SIEM status",
            meta: "claude · cad",
            chip: { label: "asking", tone: "asking" },
            needsYou: false,
            mode: "",
            ts: NOW - 20 * DAY,
            stateTs: NOW - 20 * DAY,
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
        needsYou: false,
        mode: "",
        ts: NOW - DAY,
        stateTs: NOW - DAY,
    });

    it("draws a running agent live, named by its state, and carries its id but no run oid", () => {
        const line = sessionLine(agent({ label: "working", tone: "running" }), NOW);
        expect(line).toMatchObject({
            kind: "▶ agent",
            kindTone: "active",
            state: "working",
            stateTone: "active",
            agentId: "t1",
        });
        expect(line.runOid).toBeUndefined();
    });

    it("draws an agent that is neither running nor waiting muted", () => {
        expect(sessionLine(agent({ label: "idle", tone: "muted" }), NOW)).toMatchObject({
            kind: "· agent",
            kindTone: "muted",
            state: "idle",
            stateTone: "faint",
        });
    });

    // [how long ago it was created, how long ago it entered its state]: the time shown is the second, the fold's
    // is the first
    it.each([
        [DAY, 120 * MIN, "2h", false],
        [8 * DAY, 120 * MIN, "2h", true],
        [DAY, 10 * DAY, "10d", false],
    ])("times a run by its state and folds it by its creation (%i, %i)", (created, entered, shown, stale) => {
        const row = { ...run, ts: NOW - created, stateTs: NOW - entered };
        expect(sessionLine(row, NOW)).toMatchObject({ age: shown, stale });
    });

    it("keeps the tab name beside an agent's task for the row's tooltip and the filter", () => {
        const working = agent({ label: "working", tone: "running" });
        expect(sessionLine({ ...working, name: "polish the composer", tab: "loom" }, NOW).detail).toBe(
            "loom · polish the composer"
        );
        expect(sessionLine(working, NOW).detail).toBe("");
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
            workerOrefs: [],
            mode: "quick",
            ts: NOW - ageMs - i * MIN,
        }));
    const legs = (activeRuns: RunRow[]) => ({ activeRuns, directAgents: [] });

    // capped first, a window of week-quiet runs showed nothing but the fold, and its "+N more" only fed the fold
    it("takes stale runs out before the cap, so the live ones still show", () => {
        const w = sessionWindow(legs([...runs(9, 10 * DAY, "old"), ...runs(2, 30 * MIN, "live")]), false, NOW, {});
        expect(w.rows.filter((r) => !sessionLine(r, NOW).stale).map((r) => r.name)).toEqual(["live 0", "live 1"]);
        expect(w.rows.filter((r) => sessionLine(r, NOW).stale)).toHaveLength(9);
        expect(w.more).toBe(0);
    });

    // W1-34: the filter reads this line, so a project typed by its name has to be in it
    it("names a run's project as it is registered, not by its path", () => {
        const at = { ...runs(1, 30 * MIN, "live")[0], project: "C:/dev/ux-scratch-1" };
        const w = sessionWindow(legs([at]), false, NOW, { tally: { path: "C:\\dev\\ux-scratch-1" } });
        expect(sessionLine(w.rows[0], NOW).meta).toBe("tally");
    });

    it("keeps an old run that needs you among the live ones, and counts it with them", () => {
        const old = legs(runs(2, 10 * DAY, "old"));
        const needsYou = new Set(["old1"]);
        const w = sessionWindow(old, false, NOW, {}, needsYou);
        expect(w.rows.map((r) => [r.name, sessionLine(r, NOW).stale])).toEqual([
            ["old 1", false],
            ["old 0", true],
        ]);
        expect(liveRunKindCounts(old, NOW, needsYou).all).toBe(1);
    });

    it("F15: counts each kind's live runs only, as the head's N live does", () => {
        const stale = runs(12, 10 * DAY, "old").map((r) => ({ ...r, mode: "orchestrator" }));
        const legs_ = legs([...stale, ...runs(2, 30 * MIN, "live")]);
        expect(liveRunKindCounts(legs_, NOW)).toEqual({ all: 2, orchestrator: 0, quick: 2 });
        const liveN = sessionWindow(legs_, false, NOW, {}).rows.filter((r) => !sessionLine(r, NOW).stale).length;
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
        const closed = sessionWindow(legs(runs(10, 30 * MIN, "live")), false, NOW, {});
        expect(closed.rows).toHaveLength(8);
        expect(closed.more).toBe(2);
        const open = sessionWindow(legs(runs(10, 30 * MIN, "live")), true, NOW, {});
        expect(open.rows).toHaveLength(10);
        expect(open.more).toBe(0);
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
    // the line the region's model builds for a loaded run
    const lineOf = (r: Run, owner: WaitOwner | null = null): BriefLine => ({
        ...line,
        run: { word: runWord(runFacts(r)), owner },
    });
    it("reads an orchestrator run as the design does", () => {
        const f = runRowFace({ line: lineOf(run), run, asking: false, project: "arc-infra", effort });
        expect(f).toMatchObject({
            type: "orchestrator",
            meta: "lead · arc-infra",
            elapsed: "2h",
            state: "planning",
            stateTone: "active",
            dot: "live",
            canCancel: true,
            chunkLabel: "N1 box upgrade",
            chunkTip: "Scenario gate clearance",
        });
    });
    // the list names the ask up to a poll after the roster does, and one a conductor has stays its own
    it.each<[WaitOwner | null, string, string]>([
        [null, "running · waits on you", "asking"],
        ["conductor", "running · conductor has it", "muted"],
    ])(
        "an asking run keeps its word, says who has the question, and can be answered (owner %s)",
        (owner, state, tone) => {
            const quick = { ...run, mode: "", runtime: "claude" } as Run;
            const f = runRowFace({ line: lineOf(quick, owner), run: quick, asking: true, project: "arc-infra" });
            expect(f).toMatchObject({
                type: "quick run",
                meta: "claude · arc-infra",
                state,
                stateTone: tone,
                asking: true,
                chunkLabel: "",
            });
        }
    );
    it("says nothing of a run that has not loaded, and types it by the snapshot's mode", () => {
        const unloaded = (runType: BriefLine["runType"]) =>
            runRowFace({
                line: { ...line, runType, state: "", stateTone: "faint", run: { word: null, owner: null } },
                asking: false,
                project: "",
            });
        expect(unloaded("orchestrator")).toMatchObject({
            type: "orchestrator",
            state: "",
            dot: "idle",
            canCancel: false,
        });
        expect(unloaded("quick run").type).toBe("quick run");
    });

    const agentLine = { ...line, runOid: undefined, agentId: "a1", meta: "claude · waveterm" } as BriefLine;
    const agentFace = (state: string, stateTone: BriefLine["stateTone"], over: Partial<BriefLine> = {}) =>
        runRowFace({ line: { ...agentLine, state, stateTone, ...over }, asking: state === "asking", project: "" });

    it("a direct agent reads its standing, and nothing of it is cancelled", () => {
        expect(agentFace("working", "active")).toStrictEqual({
            type: "agent",
            meta: "claude · waveterm",
            elapsed: "2h",
            state: "working",
            stateTone: "active",
            dot: "live",
            asking: false,
            canCancel: false,
            cancelled: false,
            chunkLabel: "",
            chunkTip: "",
            effortOref: "",
            chunk: "",
            down: null,
        });
        expect(agentFace("asking", "asking")).toMatchObject({ state: "asking", dot: "asking", asking: true });
    });
    it("types a conductor's and a worker's row by role, and an idle conductor reads idle, not live", () => {
        expect(agentFace("idle", "faint", { role: "conductor" })).toMatchObject({
            type: "conductor",
            state: "idle",
            dot: "idle",
        });
        expect(agentFace("working", "active", { role: "worker" })).toMatchObject({ type: "worker", dot: "live" });
    });

    it.each<[string, Partial<Run>, string, string, string, boolean, boolean]>([
        ["blocked", { status: "blocked" }, "blocked", "asking", "asking", true, false],
        ["awaiting-review", { status: "awaiting-review" }, "plan to approve", "asking", "asking", true, false],
        ["cancelled", { status: "cancelled" }, "cancelled", "faint", "idle", false, true],
        ["failed", { status: "failed" }, "failed", "error", "error", false, false],
        ["done", { status: "done" }, "done", "ok", "done", false, false],
        [
            "done, its land held",
            { status: "done", land: { state: "held" } },
            "land held",
            "asking",
            "asking",
            false,
            false,
        ],
        ["planning", { status: "planning" }, "planning", "active", "live", true, false],
        ["executing, its plan in", { dagoref: "d1" }, "running", "active", "live", true, false],
    ])("reads a run whose status is %s", (_, over, state, stateTone, dot, canCancel, cancelled) => {
        const r = { ...run, ...over } as Run;
        const f = runRowFace({ line: lineOf(r), run: r, asking: false, project: "p" });
        expect([f.state, f.stateTone, f.dot, f.canCancel, f.cancelled]).toEqual([
            state,
            stateTone,
            dot,
            canCancel,
            cancelled,
        ]);
    });

    const leadDown = (down: Partial<RunLeadDown>) => ({
        dagoref: "d1",
        leaddown: { ts: NOW - 5 * MIN, state: "exited", ...down },
    });
    const workerGone = { mode: "quick", status: "blocked", phases: [{ state: "failed", donets: NOW - 5 * MIN }] };
    it.each<[string, object, boolean, WaitOwner | null, string, string, string]>([
        ["a lead that exited", leadDown({}), false, "you", "lead exited · waits on you", "asking", "asking"],
        // its question died with it, so the way back stands where Answer did
        ["a lead that exited while it asked", leadDown({}), true, null, "lead exited", "asking", "asking"],
        ["a silent lead", leadDown({ state: "silent" }), false, null, "lead not responding", "asking", "asking"],
        [
            "a lead that never started",
            leadDown({ state: "notstarted" }),
            false,
            null,
            "lead failed to start",
            "asking",
            "asking",
        ],
        [
            "a lead Arc restarts",
            leadDown({ returning: true }),
            false,
            null,
            "lead exited · restarting",
            "faint",
            "idle",
        ],
        ["a quick run's worker that exited", workerGone, false, null, "worker exited", "asking", "asking"],
    ])("says who stopped for %s", (_, over, asking, owner, state, stateTone, dot) => {
        const r = { ...run, ...over } as Run;
        const f = runRowFace({ line: lineOf(r, owner), run: r, asking, project: "p", now: NOW });
        expect(f).toMatchObject({ state, stateTone, dot, asking: false, canCancel: true, elapsed: "5m" });
    });

    it("names the run's own runtime, falling back to claude when it has none", () => {
        const quick = (runtime: string) =>
            runRowFace({ line, run: { ...run, mode: "", runtime } as Run, asking: false, project: "p" }).meta;
        expect([quick("pi"), quick("")]).toEqual(["pi · p", "claude · p"]);
    });

    it("links the chunk by its label under the initiative's title, or not at all when the run names no effort", () => {
        const linked = runRowFace({ line, run, asking: false, project: "p", effort });
        expect([linked.chunk, linked.effortOref, linked.chunkLabel, linked.chunkTip]).toEqual([
            "N1 box upgrade",
            "effort:e1",
            "N1 box upgrade",
            "Scenario gate clearance",
        ]);
        const bare = runRowFace({
            line,
            run: { ...run, effortref: undefined } as Run,
            asking: false,
            project: "p",
            effort,
        });
        expect([bare.chunk, bare.effortOref, bare.chunkLabel, bare.chunkTip]).toEqual(["", "", "", ""]);
    });
});

describe("runsThatNeedYou", () => {
    const item = (kind: string, runid: string | undefined) => ({ kind, runid, key: kind + runid }) as AttentionItem;

    // a task worker's ask names its own run, and the row is its lead's
    it("names each listed item's run, a task worker's by its lead's", () => {
        const items = [item("dag-blocked", "r1"), item("ask", "task-run"), item("run-land-held", "r3")];
        const leads = new Map([["task-run", "r2"]]);
        expect([...runsThatNeedYou(items, (id) => leads.get(id) ?? id)]).toEqual(["r1", "r2", "r3"]);
    });

    it("leaves out what does not hold the run: a check not made, a scan's picks, an item with no run", () => {
        const items = [item("run-unverified", "r1"), item("workflow-scan", "r2"), item("ask", undefined)];
        expect([...runsThatNeedYou(items, (id) => id)]).toEqual([]);
    });
});

describe("groupUnderConductors", () => {
    const agent = (id: string, parentTabId?: string, state = "working") =>
        ({ id, name: `tab ${id}`, parentTabId, state, project: "siem", agent: "claude" }) as AgentVM;
    const agentLine = (id: string, kindTone: BriefLine["kindTone"] = "active") =>
        ({
            id: `sessions:agent:${id}`,
            title: `task ${id}`,
            meta: "claude · siem",
            agentId: id,
            kindTone,
            stale: false,
        }) as BriefLine & { stale: boolean };
    const runLine = (oid: string, stale = false) =>
        ({ id: `sessions:run:${oid}`, title: `run ${oid}`, runOid: oid, kindTone: "active", stale }) as BriefLine & {
            stale: boolean;
        };
    // a skipped chunk leaves the total, as on the initiative's own row
    const chunks = [{ label: "dropped", status: "skipped" }];
    const conductors = {
        c1: { oref: "effort:e1", title: "Detector target architecture", done: 18, total: 34, chunks },
    };
    const agents = [agent("c1"), agent("w1", "c1"), agent("w2", "w1"), agent("me")];
    const group = (
        lines: (BriefLine & { stale: boolean })[],
        over: { collapsed?: Set<string>; roster?: AgentVM[]; standings?: Record<string, AgentStanding> } = {}
    ) =>
        groupUnderConductors({
            lines,
            agents: over.roster ?? agents,
            conductors,
            runConductor: { r1: "e1", r2: "e1", r9: "e9" },
            collapsed: over.collapsed ?? new Set(),
            standings: over.standings ?? {},
        });
    const shape = (ls: BriefLine[]) => ls.map((l) => [l.id, l.role ?? "", !!l.nested]);

    it("nests a conductor's runs and the agents its workers started under its row, where its first line stood", () => {
        const out = group([agentLine("me"), runLine("r1"), agentLine("c1"), agentLine("w2"), runLine("r9")]);
        expect(shape(out)).toEqual([
            ["sessions:agent:me", "", false],
            ["sessions:agent:c1", "conductor", false],
            ["sessions:run:r1", "", true],
            ["sessions:agent:w2", "worker", true],
            ["sessions:run:r9", "", false],
        ]);
        expect(out[1]).toMatchObject({
            title: "Detector target architecture",
            meta: "claude · siem · 18/33 chunks",
            fold: { conductorId: "c1", label: "1 run · 1 worker", open: true, asking: 0 },
        });
    });

    it("stands the conductor's row up when it has no line, folds what nests under it, and counts the asks it hides", () => {
        const roster = [agent("c1", undefined, "idle"), agent("w1", "c1")];
        const out = group([runLine("r1"), runLine("r2"), agentLine("w1", "asking")], {
            collapsed: new Set(["c1"]),
            roster,
        });
        expect(shape(out)).toEqual([["sessions:agent:c1", "conductor", false]]);
        expect(out[0]).toMatchObject({
            state: "idle",
            agentId: "c1",
            fold: { label: "2 runs · 1 worker", open: false, asking: 1 },
        });
    });

    it.each<[AgentStanding, string, string]>([
        ["watching", "watching", "faint"],
        ["your-turn", "your turn", "asking"],
        ["asking", "asking", "asking"],
    ])("reads a conductor with no line of its own by its standing: %s", (standing, state, stateTone) => {
        const roster = [agent("c1", undefined, "idle")];
        const out = group([runLine("r1")], { roster, standings: { c1: standing } });
        expect(out[0]).toMatchObject({ role: "conductor", state, stateTone });
    });

    it("leaves a stale run, and a run whose conductor is not in the roster, where they are", () => {
        const out = group([runLine("r1", true)], { roster: [agent("me")] });
        expect(shape(out)).toEqual([["sessions:run:r1", "", false]]);
        expect(shape(group([runLine("r1", true), agentLine("c1")]))).toEqual([
            ["sessions:run:r1", "", false],
            ["sessions:agent:c1", "conductor", false],
        ]);
    });
});
