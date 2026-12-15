// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { describe, expect, it } from "vitest";
import type { ActiveWorkRow, RunRow } from "./briefingmodel";
import type { BriefLine } from "./briefrows";
import { groupUnderConductors, liveRunKindCounts, runRowFace, sessionLine, sessionWindow } from "./briefrunrows";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = new Date(2026, 8, 15, 12, 0).getTime();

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
        stateTs: NOW - 10 * DAY,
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
        const line = sessionLine({ ...run, ts: NOW - DAY, stateTs: NOW - DAY }, NOW);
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

    // [how long ago it was created, how long ago it entered its state]: the time shown is the second, the fold's
    // is the first
    it.each([
        ["blocked", DAY, 120 * MIN, "blocked", "2h", false],
        ["blocked", 8 * DAY, 120 * MIN, "blocked", "2h", true],
        ["running", DAY, 120 * MIN, "2h", "2h", false],
        ["running", DAY, 10 * DAY, "10d", "10d", false],
    ])(
        "times a %s run by its state and folds it by its creation (%i, %i)",
        (label, created, entered, state, shown, stale) => {
            const tone = label === "blocked" ? ("blocked" as const) : ("running" as const);
            const row = { ...run, chip: { label, tone }, ts: NOW - created, stateTs: NOW - entered };
            expect(sessionLine(row, NOW)).toMatchObject({ state, age: shown, stale });
        }
    );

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
            status: "executing",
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
        expect(sessionLine(w.rows[0], NOW).meta).toBe("tally · executing");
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
    it("reads an orchestrator run as the design does", () => {
        const f = runRowFace({ line, run, asking: false, project: "arc-infra", effort });
        expect(f).toMatchObject({
            type: "orchestrator",
            meta: "lead · arc-infra",
            elapsed: "2h",
            state: "running",
            stateTone: "active",
            dot: "live",
            canStop: true,
            chunkLabel: "N1 box upgrade",
            chunkTip: "Scenario gate clearance",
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
    it("types a run line whose Run has not loaded by the snapshot's mode", () => {
        const unloaded = (runType: BriefLine["runType"]) =>
            runRowFace({ line: { ...line, runType, state: "2h" }, asking: false, project: "" });
        expect(unloaded("orchestrator").type).toBe("orchestrator");
        expect(unloaded("quick run").type).toBe("quick run");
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
            stateTone: "active",
            dot: "live",
            asking: false,
            canStop: false,
            stopped: false,
            chunkLabel: "",
            chunkTip: "",
            effortOref: "",
            chunk: "",
            down: null,
            downWords: "",
        });
    });
    it("types a conductor's and a worker's row by role, and an idle conductor reads idle, not live", () => {
        expect(agentFace("idle", false, { role: "conductor" })).toMatchObject({
            type: "conductor",
            state: "idle",
            stateTone: "faint",
            dot: "idle",
        });
        expect(agentFace("working", false, { role: "worker" })).toMatchObject({ type: "worker", dot: "live" });
    });
    it("a direct agent asks when the roster says so or when its own line does", () => {
        for (const f of [agentFace("working", true), agentFace("asking", false)]) {
            expect(f).toMatchObject({ state: "asking", stateTone: "asking", dot: "asking", asking: true });
        }
    });

    it("reads an unloaded run the snapshot calls blocked as waiting, with nothing to answer", () => {
        const f = runRowFace({
            line: { ...line, state: "blocked", stateTone: "asking" },
            asking: false,
            project: "",
        });
        expect(f).toMatchObject({ state: "blocked", stateTone: "asking", dot: "asking", asking: false });
    });

    it.each([
        ["blocked", "blocked", "asking", "asking", true, false],
        ["awaiting-review", "review", "asking", "asking", true, false],
        ["cancelled", "stopped", "faint", "idle", false, true],
        ["done", "done", "ok", "done", false, false],
        ["planning", "planning", "active", "live", true, false],
        ["executing", "running", "active", "live", true, false],
        [undefined, "running", "active", "live", true, false],
    ])("reads a run whose status is %s", (status, state, stateTone, dot, canStop, stopped) => {
        const f = runRowFace({ line, run: { ...run, status } as unknown as Run, asking: false, project: "p" });
        expect([f.state, f.stateTone, f.dot, f.canStop, f.stopped]).toEqual([state, stateTone, dot, canStop, stopped]);
        expect(f.asking).toBe(false);
    });

    const leadDown = (down: Partial<RunLeadDown>) => ({
        dagoref: "d1",
        leaddown: { ts: NOW - 5 * MIN, state: "exited", ...down },
    });
    const workerGone = { mode: "quick", status: "blocked", phases: [{ state: "failed", donets: NOW - 5 * MIN }] };
    it.each<[string, object, boolean, string, string, string, string]>([
        ["a lead that exited", leadDown({}), false, "exited", "lead exited", "asking", "asking"],
        // its question died with it, so the way back stands where Answer did
        ["a lead that exited while it asked", leadDown({}), true, "exited", "lead exited", "asking", "asking"],
        ["a silent lead", leadDown({ state: "silent" }), false, "silent", "lead not responding", "asking", "asking"],
        [
            "a lead that never started",
            leadDown({ state: "notstarted" }),
            false,
            "failed",
            "lead failed to start",
            "asking",
            "asking",
        ],
        [
            "a lead Arc restarts",
            leadDown({ returning: true }),
            false,
            "exited",
            "lead exited · restarting",
            "muted",
            "idle",
        ],
        ["a quick run's worker that exited", workerGone, false, "exited", "worker exited", "asking", "asking"],
    ])("says who stopped for %s", (_, over, asking, state, downWords, stateTone, dot) => {
        const f = runRowFace({ line, run: { ...run, ...over } as Run, asking, project: "p", now: NOW });
        expect(f).toMatchObject({ state, downWords, stateTone, dot, asking: false, canStop: true, elapsed: "5m" });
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
    const conductors = { c1: { oref: "effort:e1", title: "Detector target architecture", done: 18, total: 33 } };
    const agents = [agent("c1"), agent("w1", "c1"), agent("w2", "w1"), agent("me")];
    const group = (
        lines: (BriefLine & { stale: boolean })[],
        over: { collapsed?: Set<string>; roster?: AgentVM[] } = {}
    ) =>
        groupUnderConductors({
            lines,
            agents: over.roster ?? agents,
            conductors,
            runConductor: { r1: "e1", r2: "e1", r9: "e9" },
            collapsed: over.collapsed ?? new Set(),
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

    it("leaves a stale run, and a run whose conductor is not in the roster, where they are", () => {
        const out = group([runLine("r1", true)], { roster: [agent("me")] });
        expect(shape(out)).toEqual([["sessions:run:r1", "", false]]);
        expect(shape(group([runLine("r1", true), agentLine("c1")]))).toEqual([
            ["sessions:run:r1", "", false],
            ["sessions:agent:c1", "conductor", false],
        ]);
    });
});
