// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { AgentEntry, AgentVM } from "./agentsviewmodel";
import {
    agentStandings,
    askSummary,
    cockpitView,
    conductorRead,
    defaultRun,
    fillEntries,
    isCockpitSession,
    keepUnchangedSessions,
    observeSessions,
    previewRuns,
    promptOver,
    runLineFace,
    runStage,
    runWaitOf,
    sessionState,
    stepWait,
    WAIT_TIMER_MS,
    waitNote,
    waitVerdict,
    type ConductorRead,
    type RunWait,
    type SessionRow,
    type SessionState,
    type WaitTrack,
} from "./cockpitsessionmodel";
import type { SubagentVM } from "./session-models/sessionviewmodel";
import type { ShellTask } from "./shelltasks";
import type { AgentStanding } from "./statuswords";

const MIN = 60_000;
// one second, in the escalation walk's minutes
const SEC = 1 / 60;
// a fixed local noon, so "since local midnight" has room on both sides
const NOW = new Date(2026, 10, 27, 12, 0, 0).getTime();
const MIDNIGHT = new Date(2026, 10, 27, 0, 0, 0).getTime();

const agent = (over: Partial<AgentVM>): AgentVM => ({ id: "a", name: "a", task: "", state: "idle", ...over });
const run = (over: Partial<Run>): Run =>
    ({ oid: over.id, id: "r", version: 1, status: "executing", createdts: NOW - 60 * MIN, ...over }) as Run;
const monitor: ShellTask = { id: "m", kind: "monitor", description: "wait" };
const bgSub = { id: "s", type: "general", state: "working", background: true } as SubagentVM;

const initiative = (state: string): EffortSummary =>
    ({ oref: "effort:e1", title: "Conductor mode", autonomy: { state } }) as EffortSummary;
const working = [{ id: "t-1", state: "running" }] as TaskNode[];
const leadDown = (returning: boolean, over: Partial<Run> = {}) =>
    run({ id: "r1", dagoref: "d", leaddown: { ts: NOW, state: "exited", returning }, ...over });
// a quick run whose worker's process exited
const workerDown = run({ id: "r1", status: "blocked", phases: [{ state: "failed" }] as RunPhase[] });
const waitOn = (runId: string, owner: RunWait["owner"]) => ({ [runId]: { runId, owner } as RunWait });

describe("sessionState", () => {
    it.each<[string, AgentVM, ShellTask[], SubagentVM[], SessionState, Pick<SessionRow, "initiative" | "lead">?]>([
        ["asking", agent({ state: "asking" }), [], [], "asks"],
        ["idle with a monitor", agent({ state: "idle" }), [monitor], [], "watching"],
        ["idle with a background subagent", agent({ state: "idle" }), [], [bgSub], "watching"],
        ["plain idle", agent({ state: "idle" }), [], [], "turn"],
        ["working", agent({ state: "working" }), [], [], "working"],
        ["booting", agent({ state: "working", booting: true }), [], [], "working"],
        ["an idle conductor in its kickoff", agent({}), [], [], "turn", { initiative: initiative("kickoff") }],
        ["an idle conductor past its kickoff", agent({}), [], [], "watching", { initiative: initiative("auto") }],
        ["an idle conductor once done", agent({}), [], [], "turn", { initiative: initiative("done") }],
        ["an idle lead before its run has a dag", agent({}), [], [], "turn", { lead: run({ id: "r" }) }],
        ["an idle lead once it has one", agent({}), [], [], "watching", { lead: run({ id: "r", dagoref: "d" }) }],
        ["a stopped lead, though its run has a dag", agent({}), [], [], "turn", { lead: leadDown(false) }],
        ["a stopped lead last seen working", agent({ state: "working" }), [], [], "turn", { lead: leadDown(false) }],
        [
            "a lead Arc is restarting before its run has a dag",
            agent({}),
            [],
            [],
            "watching",
            { lead: leadDown(true, { dagoref: "" }) },
        ],
    ])("%s", (_, a, tasks, subs, want, bound) => {
        expect(sessionState(a, tasks, subs, bound)).toBe(want);
    });
});

describe("isCockpitSession", () => {
    it.each<[string, AgentVM, boolean, boolean]>([
        ["a plain agent", agent({}), false, true],
        ["a terminal", agent({ kind: "terminal" }), false, false],
        ["a background agent", agent({ kind: "background" }), false, false],
        ["an agent with a run", agent({ runId: "r1" }), false, false],
        ["an agent with a lineage role", agent({}), true, false],
        ["an agent another agent started", agent({ parentTabId: "t0" }), false, false],
    ])("%s", (_, a, hasRole, want) => {
        expect(isCockpitSession(a, hasRole)).toBe(want);
    });
});

describe("cockpitView", () => {
    const conductor = agent({ id: "c", state: "working", transcriptPath: "C:\\t\\c.jsonl" });
    const view = (runs: Run[], sessions = [{ agent: conductor, state: "working" as SessionState }], sights = {}) =>
        cockpitView({ sessions, runs, sights, loaded: true, now: NOW });

    it("makes a session whose transcript is a run's origin a conductor that lists the run", () => {
        const r = run({ id: "r1", origintranscript: "c:/t/c.jsonl" });
        const v = view([r]);
        expect(v.sessions).toHaveLength(1);
        expect(v.sessions[0].conductor).toBe(true);
        expect(v.sessions[0].runs.map((x) => x.id)).toEqual(["r1"]);
    });

    it("lists live runs and runs ended since local midnight, newest first, and drops older ended ones", () => {
        const origin = { origintranscript: conductor.transcriptPath };
        const runs = [
            run({ id: "live-old", createdts: NOW - 48 * 60 * MIN, ...origin }),
            run({
                id: "landed-today",
                status: "done",
                createdts: NOW - 30 * MIN,
                completedts: NOW - 5 * MIN,
                ...origin,
            }),
            run({
                id: "failed-today",
                status: "failed",
                createdts: NOW - 20 * MIN,
                completedts: MIDNIGHT + MIN,
                ...origin,
            }),
            run({
                id: "ended-yesterday",
                status: "done",
                createdts: NOW - 26 * 60 * MIN,
                completedts: MIDNIGHT - MIN,
                ...origin,
            }),
        ];
        const v = view(runs);
        expect(v.sessions[0].runs.map((r) => r.id)).toEqual(["failed-today", "landed-today", "live-old"]);
    });

    it("lists a run whose conductor is absent under no session", () => {
        const runs = [
            run({ id: "gone", origintranscript: "C:\\t\\exited.jsonl" }),
            run({ id: "launcher", createdts: NOW - 10 * MIN }),
        ];
        const v = view(runs);
        expect(v.sessions[0].conductor).toBe(false);
        expect(v.sessions[0].runs).toEqual([]);
    });

    it("lists the runs of a conductor's initiative beside those its transcript started", () => {
        const runs = [
            run({ id: "mine", conductoreffort: "e1", createdts: NOW - MIN }),
            run({ id: "other", conductoreffort: "e2" }),
            run({ id: "typed", origintranscript: conductor.transcriptPath }),
        ];
        const bound = { agent: conductor, state: "working" as SessionState, initiative: initiative("auto") };
        expect(view(runs, [bound]).sessions[0].runs.map((r) => r.id)).toEqual(["mine", "typed"]);
        expect(view([], [bound]).sessions[0].conductor).toBe(true);
    });

    const live = run({ id: "r1", conductoreffort: "e1" });
    const dags = { r1: { tasks: working } as TaskGroup };
    const bound = (state: string, session: SessionState, helpers = 0) => ({
        agent: agent({ id: "c" }),
        state: session,
        initiative: initiative(state),
        helpers,
    });
    const led = (session: SessionState, lead = live) => ({ agent: agent({ id: "l" }), state: session, lead });
    it.each<[string, SessionRow, Run[], Record<string, RunWait>, SessionState, Record<string, TaskGroup>?]>([
        ["auto, nothing at work", bound("auto", "watching"), [], {}, "watching"],
        ["auto with a live run", bound("auto", "watching"), [live], {}, "working"],
        ["auto, its run held on it", bound("auto", "watching"), [live], waitOn("r1", "conductor"), "watching"],
        [
            "auto, its run held on it with a task still running",
            bound("auto", "watching"),
            [live],
            waitOn("r1", "conductor"),
            "working",
            dags,
        ],
        ["auto with an agent it started at work", bound("auto", "watching", 1), [], {}, "working"],
        [
            "auto, a run waiting on you, over its own turn",
            bound("auto", "working"),
            [live],
            waitOn("r1", "you"),
            "turn",
        ],
        ["auto with an open question", bound("auto", "asks"), [live], waitOn("r1", "you"), "asks"],
        ["kickoff: the session's own state", bound("kickoff", "turn"), [], {}, "turn"],
        ["the check-in asks you", bound("checkin", "watching"), [], {}, "asks"],
        ["paused, a run waiting on you", bound("paused", "watching"), [live], waitOn("r1", "you"), "watching"],
        ["a lead whose run goes on", led("watching"), [live], {}, "watching"],
        ["a lead whose run needs you", led("watching"), [live], waitOn("r1", "you"), "turn"],
        ["a lead that has its run's block", led("watching"), [live], waitOn("r1", "lead"), "watching"],
        ["a lead in its own turn while its run needs you", led("working"), [live], waitOn("r1", "you"), "working"],
        ["a lead with an open question", led("asks"), [live], waitOn("r1", "you"), "asks"],
        ["a stopped lead whose run needs you", led("turn", leadDown(false)), [], waitOn("r1", "you"), "turn"],
        ["a stopped lead its conductor has", led("turn", leadDown(false)), [], waitOn("r1", "conductor"), "watching"],
        [
            "a lead Arc is restarting, its run needing you",
            led("watching", leadDown(true)),
            [],
            waitOn("r1", "you"),
            "watching",
        ],
        ["a stopped quick worker", led("turn", workerDown), [], waitOn("r1", "you"), "turn"],
    ])("tile state: %s", (_, row, runs, waits, want, taskGroups) => {
        const v = cockpitView({ sessions: [row], runs, waits, dags: taskGroups, sights: {}, loaded: true, now: NOW });
        expect(v.sessions.map((s) => s.state)).toEqual([want]);
        expect(v.turnCount).toBe(want === "turn" || want === "asks" ? 1 : 0);
    });

    it("lists the run a lead leads once, loaded or not", () => {
        const runs = view([live], [led("watching")]).sessions[0].runs;
        expect(runs).toEqual([live]);
        expect(view([], [led("watching")]).sessions[0].runs).toEqual([live]);
    });

    it("folds a session idle at first sight into idle, and counts only the grid's sessions on you", () => {
        const quiet = agent({ id: "q", state: "idle", idleSince: NOW - 60 * MIN });
        const turn = agent({ id: "t", state: "idle", idleSince: NOW - MIN });
        const asks = agent({ id: "k", state: "asking" });
        const v = view(
            [],
            [
                { agent: quiet, state: "turn" },
                { agent: turn, state: "turn" },
                { agent: asks, state: "asks" },
                { agent: conductor, state: "working" },
            ],
            { t: { dismissedAt: null, prompted: true, state: "working" } }
        );
        expect(v.idle.map((s) => s.agent.id)).toEqual(["q"]);
        expect(v.sessions.map((s) => s.agent.id)).toEqual(["t", "k", "c"]);
        expect(v.turnCount).toBe(2);
    });
});

describe("keepUnchangedSessions", () => {
    it("keeps an unchanged session's object, on the grid or idle, and takes a changed one", () => {
        const a = agent({ id: "a", state: "working" });
        const q = agent({ id: "q", state: "idle", idleSince: NOW - 60 * MIN });
        const input = (b: AgentVM) => [
            { agent: a, state: "working" as SessionState },
            { agent: b, state: "working" as SessionState },
            { agent: q, state: "turn" as SessionState },
        ];
        const build = (b: AgentVM) => cockpitView({ sessions: input(b), runs: [], sights: {}, loaded: true, now: NOW });
        const prev = build(agent({ id: "b", state: "working", task: "old" }));
        const next = keepUnchangedSessions(prev, build(agent({ id: "b", state: "working", task: "new" })));
        expect(next.sessions[0]).toBe(prev.sessions[0]);
        expect(next.idle[0]).toBe(prev.idle[0]);
        expect(next.sessions[1]).not.toBe(prev.sessions[1]);
        expect(next.sessions[1].agent.task).toBe("new");
    });
});

describe("defaultRun", () => {
    // newest first, as a session lists them
    const landed = run({ id: "landed", status: "done", createdts: NOW - MIN });
    const live = run({ id: "live", status: "executing", createdts: NOW - 2 * MIN });
    const older = run({ id: "older", status: "executing", createdts: NOW - 3 * MIN });
    const failed = run({ id: "failed", status: "failed", createdts: NOW - 4 * MIN });
    const waiting = { runId: "older" } as RunWait;

    it.each<[string, Run[], Record<string, RunWait | null>, string | undefined]>([
        ["the run that waits, over a newer live one", [landed, live, older], { older: waiting }, "older"],
        ["a pending wait is not a wait", [landed, live, older], { older: null }, "live"],
        ["else the newest live run, over a newer ended one", [landed, live, older], {}, "live"],
        ["else the newest run", [landed, failed], {}, "landed"],
        ["nothing with no runs", [], {}, undefined],
    ])("%s", (_, runs, waits, want) => {
        expect(defaultRun(runs, waits)?.id).toBe(want);
    });
});

describe("previewRuns", () => {
    const rs = ["r1", "r2", "r3", "r4", "r5", "r6"].map((id) => run({ id }));
    const [r1, r2, r3, r4, r5] = rs;

    it.each<[string, Run[], Run | undefined, string[], number]>([
        ["nothing with no runs", [], undefined, [], 0],
        ["the one run", [r1], r1, ["r1"], 0],
        ["the default run first, then the rest in order", [r1, r2, r3], r2, ["r2", "r1", "r3"], 0],
        ["four lines at most", [r1, r2, r3, r4], r4, ["r4", "r1", "r2", "r3"], 0],
        ["past four, the rest as a count", [r1, r2, r3, r4, r5], r1, ["r1", "r2", "r3", "r4"], 1],
        ["a later default still leads", rs, rs[5], ["r6", "r1", "r2", "r3"], 2],
    ])("%s", (_, runs, first, want, more) => {
        const got = previewRuns(runs, first);
        expect(got.lines.map((r) => r.id)).toEqual(want);
        expect(got.more).toBe(more);
    });
});

describe("askSummary", () => {
    const q = (question: string, options: number) => ({
        question,
        options: Array.from({ length: options }, (_, i) => ({ label: `o${i}` })),
    });
    const asking = (questions: ReturnType<typeof q>[]) => agent({ state: "asking", ask: { questions } });

    it.each<[string, AgentVM, SessionState, ReturnType<typeof askSummary>]>([
        [
            "the first question and its option count",
            asking([q("Restart now?", 2), q("Second?", 5)]),
            "asks",
            { question: "Restart now?", meta: "2 options · Space to answer" },
        ],
        ["one option", asking([q("Go?", 1)]), "asks", { question: "Go?", meta: "1 option · Space to answer" }],
        [
            "a plan review by its dialog's title",
            agent({
                state: "asking",
                ask: {
                    questions: [
                        {
                            header: "Plan review",
                            question: "docs/plan.md\n- one open finding",
                            options: [{ label: "Accept" }, { label: "Request changes" }],
                        },
                    ],
                },
            }),
            "asks",
            {
                question: "The plan review failed twice. Proceed as the lead proposes?",
                meta: "2 options · Space to answer",
            },
        ],
        ["a prose ask with no question", agent({ state: "asking" }), "asks", null],
        ["an empty question list", asking([]), "asks", null],
        ["a question left from a turn it has ended", { ...asking([q("Go?", 2)]), state: "idle" }, "asks", null],
    ])("%s", (_, a, state, want) => {
        expect(askSummary({ agent: a, state, conductor: false, runs: [] })).toEqual(want);
    });
});

describe("observeSessions", () => {
    const inIdle = (a: AgentVM, sights: ReturnType<typeof observeSessions>, bound: Partial<SessionRow> = {}) =>
        cockpitView({ sessions: [{ agent: a, state: "turn", ...bound }], runs: [], sights, loaded: true, now: NOW })
            .idle.length === 1;

    it.each<[string, Partial<SessionRow>, boolean]>([
        ["a conductor", { initiative: initiative("auto") }, false],
        ["a conductor in its kickoff", { initiative: initiative("kickoff") }, false],
        ["a conductor whose initiative is done", { initiative: initiative("done") }, true],
        ["a run's lead", { lead: run({ id: "r" }) }, false],
    ])("idle at first sight, %s", (_, bound, want) => {
        const a = agent({ id: "a", state: "idle", idleSince: NOW - 10 * MIN });
        expect(inIdle(a, {}, bound)).toBe(want);
        expect(inIdle(a, observeSessions({}, [a], NOW), bound)).toBe(want);
    });

    it("dismisses a session idle at first sight until its next finished turn", () => {
        const a = agent({ id: "a", state: "idle", idleSince: NOW - 10 * MIN });
        const seen = observeSessions({}, [a], NOW);
        expect(inIdle(a, seen)).toBe(true);
        const next = agent({ id: "a", state: "idle", idleSince: NOW + MIN });
        expect(inIdle(next, observeSessions(seen, [next], NOW + MIN))).toBe(false);
    });

    it("dismisses a never-prompted session when it first goes idle", () => {
        const booting = agent({ id: "b", state: "working", booting: true });
        const seen = observeSessions({}, [booting], NOW);
        expect(inIdle(booting, seen)).toBe(false);
        const idle = agent({ id: "b", state: "idle", idleSince: NOW + MIN });
        expect(inIdle(idle, observeSessions(seen, [idle], NOW + 2 * MIN))).toBe(true);
    });

    it("brings a dismissed session back when it starts asking", () => {
        const idle = agent({ id: "a", state: "idle", idleSince: NOW - 10 * MIN });
        const seen = observeSessions({}, [idle], NOW);
        const asking = agent({ id: "a", state: "asking" });
        expect(inIdle(asking, observeSessions(seen, [asking], NOW + MIN))).toBe(false);
    });
});

describe("conductorRead", () => {
    const rows: SessionRow[] = [
        { agent: agent({ id: "old", name: "old", transcriptPath: "C:\\t\\c.jsonl" }), state: "turn" },
        { agent: agent({ id: "c", name: "con" }), state: "watching", initiative: initiative("auto") },
    ];
    it.each<[string, Partial<Run>, ConductorRead]>([
        [
            "by its initiative, over the session whose transcript started it",
            { conductoreffort: "e1", origintranscript: "c:/t/c.jsonl" },
            { kind: "live", name: "con", state: "watching" },
        ],
        ["by its transcript", { origintranscript: "c:/t/c.jsonl" }, { kind: "live", name: "old", state: "turn" }],
        ["an initiative whose conductor is not here", { conductoreffort: "e2" }, { kind: "gone" }],
        ["no conductor", {}, { kind: "none" }],
    ])("%s", (_, over, want) => {
        expect(conductorRead(run({ id: "r", ...over }), rows, null)).toEqual(want);
    });
});

describe("escalation", () => {
    const live = (state: SessionState): ConductorRead => ({ kind: "live", name: "det", state });
    // steps one wait through (minute, read) pairs from minute 0 and returns the last track
    const walk = (steps: [number, ConductorRead][]): WaitTrack => {
        let t: WaitTrack | undefined;
        for (const [min, read] of steps) {
            t = stepWait(t, read, NOW + min * MIN);
        }
        return t!;
    };
    const verdictAfter = (steps: [number, ConductorRead][]) => waitVerdict(walk(steps), steps[steps.length - 1][1]);

    it.each<
        [string, [number, ConductorRead][], { owner: string; why: string | null; minutesLeft?: number | null } | null]
    >([
        [
            "conductor Working stays the conductor's however long",
            [
                [0, live("working")],
                [600, live("working")],
            ],
            { owner: "conductor", why: null, minutesLeft: null },
        ],
        [
            "Watching 4 min stays the conductor's with 1 min left",
            [
                [0, live("watching")],
                [4, live("watching")],
            ],
            { owner: "conductor", why: null, minutesLeft: 1 },
        ],
        [
            "Watching 5 min in total across a Working gap is yours",
            [
                [0, live("watching")],
                [3, live("working")],
                [10, live("watching")],
                [12, live("watching")],
            ],
            { owner: "you", why: "timer" },
        ],
        ["conductor on Your turn when the wait opens", [[0, live("turn")]], { owner: "you", why: "turn" }],
        ["conductor on Asks you when the wait opens", [[0, live("asks")]], { owner: "you", why: "turn" }],
        [
            "conductor ending a turn into Your turn with it open",
            [
                [0, live("working")],
                [2, live("turn")],
            ],
            { owner: "you", why: "turn" },
        ],
        [
            "conductor gone for less than the grace stays pending",
            [
                [0, live("working")],
                [1, { kind: "gone" }],
                [1 + SEC * 5, { kind: "gone" }],
            ],
            null,
        ],
        [
            "conductor gone past the grace is yours",
            [
                [0, live("working")],
                [1, { kind: "gone" }],
                [1 + SEC * 11, { kind: "gone" }],
            ],
            { owner: "you", why: "exit" },
        ],
        [
            "conductor gone, then live, then gone restarts the grace",
            [
                [0, live("working")],
                [1, { kind: "gone" }],
                [1 + SEC * 8, live("working")],
                [1 + SEC * 12, { kind: "gone" }],
                [1 + SEC * 20, { kind: "gone" }],
            ],
            null,
        ],
        ["never had one", [[0, { kind: "none" }]], { owner: "you", why: "none" }],
        ["before the runs store loads", [[0, { kind: "unknown", checkedAt: null }]], null],
        ["a run unknown after a fetch begun as the wait opened", [[0, { kind: "unknown", checkedAt: NOW }]], null],
        [
            "a run unknown after a fetch begun since the wait opened",
            [
                [0, { kind: "unknown", checkedAt: NOW }],
                [1, { kind: "unknown", checkedAt: NOW + MIN / 2 }],
            ],
            { owner: "you", why: "none" },
        ],
        [
            "once yours, a conductor back at Working leaves it yours",
            [
                [0, live("turn")],
                [1, live("working")],
            ],
            { owner: "you", why: "turn" },
        ],
    ])("%s", (_, steps, want) => {
        const got = verdictAfter(steps);
        if (want == null) {
            expect(got).toBeNull();
            return;
        }
        expect(got).toMatchObject(want);
    });

    it("keeps the exited conductor's name", () => {
        const t = walk([
            [0, live("working")],
            [1, { kind: "gone" }],
        ]);
        expect(t.conductorName).toBe("det");
    });

    it("lets a watchedMs set from outside decide at once", () => {
        const t = { ...walk([[0, live("watching")]]), watchedMs: WAIT_TIMER_MS };
        expect(waitVerdict(t, live("watching"))).toMatchObject({ owner: "you", why: "timer" });
    });
});

describe("a run's wait", () => {
    const item = (over: Partial<AttentionItem>) =>
        ({ kind: "dag-blocked", key: "k", text: "t", ...over }) as AttentionItem;
    const none: ConductorRead = { kind: "none" };
    const watching: ConductorRead = { kind: "live", name: "det", state: "watching" };
    const wait = (it_: AttentionItem, r: Run | undefined, read: ConductorRead) =>
        runWaitOf(it_, "r1", r, stepWait(undefined, read, NOW), read)!;

    it.each<[string, Run | undefined, string]>([
        ["a stopped lead", leadDown(false), "Lead exited"],
        ["a stopped lead whose plan waits for approval", leadDown(false, { status: "awaiting-review" }), "Lead exited"],
        ["a stopped worker", workerDown, "Worker exited"],
        ["a run not loaded", undefined, "Stopped"],
    ])("names %s", (_, r, want) => {
        expect(wait(item({ kind: "run-stopped" }), r, none).short).toBe(want);
    });

    it.each<[string, Partial<AttentionItem>, ConductorRead, string]>([
        ["with no conductor", {}, none, "Waits on you: this run has no conductor."],
        ["the lead has it", { leadhas: true }, none, "The lead has it. It comes to you if the lead asks or stops."],
        [
            "the lead has it, under a watching conductor",
            { leadhas: true },
            watching,
            "The lead has it. It comes to you if the lead asks or stops.",
        ],
        [
            "an agent's own prompt, under a watching conductor",
            { kind: "agent-permission" },
            watching,
            "Waits on you: only you can answer this prompt.",
        ],
    ])("notes whose it is: %s", (_, over, read, want) => {
        expect(waitNote(wait(item(over), run({ id: "r1" }), read))).toBe(want);
    });

    it.each<[string, Partial<AttentionItem>, RunWait["owner"], string]>([
        ["an ask", { kind: "ask" }, "conductor", "Asks · conductor has it"],
        ["a permission prompt", { kind: "agent-permission" }, "you", "Asks · waits on you"],
        ["a trust prompt", { kind: "agent-trust" }, "you", "Asks · waits on you"],
        ["a dialog", { kind: "agent-dialog" }, "you", "Asks · waits on you"],
        ["a block its lead has", { leadhas: true }, "lead", "Blocked · lead has it"],
        [
            "a failed final stage its lead has",
            { leadhas: true, text: "The final stage failed" },
            "lead",
            "Final failed · lead has it",
        ],
        ["a block its lead cannot act on", {}, "conductor", "Blocked · conductor has it"],
    ])("in a conducted run, whose it is and what the run's line says: %s", (_, over, owner, text) => {
        const r = run({ id: "r1" });
        const it_ = item(over);
        const w = wait(it_, r, watching);
        expect(w).toMatchObject({ owner, item: it_ });
        expect(runLineFace(r, "", w)).toEqual({ text, tone: owner === "you" ? "yours" : "conductor" });
    });

    it.each<[string, Partial<AttentionItem>]>([
        ["a permission prompt", { kind: "agent-permission" }],
        ["a block its lead has", { leadhas: true }],
    ])("does not wait for its run to load: %s", (_, over) => {
        expect(runWaitOf(item(over), "r1", undefined, undefined, { kind: "unknown", checkedAt: null })).not.toBeNull();
    });
});

describe("promptOver", () => {
    const prompt = { kind: "agent-dialog", key: "dialog:block:b", waitingsince: 100 } as AttentionItem;
    it.each<[string, { state: string; ts: number } | null, boolean, boolean]>([
        ["no report since the prompt opened", { state: "waiting", ts: 100 }, false, false],
        ["no report at all", null, false, false],
        ["back at work since", { state: "working", ts: 101 }, false, true],
        ["its turn over since", { state: "idle", ts: 101 }, false, true],
        ["still at a prompt since", { state: "waiting", ts: 101 }, false, false],
        ["a tool beside it ended, its request still open", { state: "working", ts: 101 }, true, false],
    ])("%s", (_, report, open, want) => {
        expect(promptOver(prompt, report as AgentStatusData | null, open)).toBe(want);
    });
});

describe("agentStandings", () => {
    const quiet = { dismissedAt: NOW, prompted: true, state: "idle" as const };
    const standing = (row: SessionRow, dismissed: boolean) =>
        agentStandings(
            cockpitView({
                sessions: [row],
                runs: [],
                sights: { a: dismissed ? quiet : { ...quiet, dismissedAt: null } },
                loaded: true,
                now: NOW,
            }),
            []
        ).a;

    it.each<[string, SessionRow, boolean, AgentStanding]>([
        ["asking", { agent: agent({ state: "asking" }), state: "asks" }, false, "asking"],
        ["at its prompt", { agent: agent({}), state: "turn" }, false, "your-turn"],
        ["at its prompt, dismissed", { agent: agent({}), state: "turn" }, true, "idle"],
        ["with a job running", { agent: agent({}), state: "watching" }, false, "watching"],
        ["with a job running, dismissed", { agent: agent({}), state: "watching" }, true, "idle"],
        ["in a turn", { agent: agent({ state: "working" }), state: "working" }, false, "working"],
        ["in a turn, dismissed", { agent: agent({ state: "working" }), state: "working" }, true, "working"],
        ["asking, dismissed", { agent: agent({ state: "asking" }), state: "asks" }, true, "asking"],
        [
            "a conductor whose agents work",
            { agent: agent({}), state: "watching", initiative: initiative("auto"), helpers: 1 },
            false,
            "working",
        ],
        [
            "a conductor at its check-in",
            { agent: agent({}), state: "watching", initiative: initiative("checkin") },
            false,
            "asking",
        ],
    ])("a session %s", (_, row, dismissed, want) => {
        expect(standing(row, dismissed)).toBe(want);
    });

    it.each<[SessionState, AgentStanding]>([
        ["asks", "asking"],
        ["turn", "idle"],
        ["watching", "watching"],
        ["working", "working"],
    ])("an agent with no tile, %s", (state, want) => {
        const view = cockpitView({ sessions: [], runs: [], sights: {}, loaded: true, now: NOW });
        expect(agentStandings(view, [{ agent: agent({ id: "w" }), state }])).toEqual({ w: want });
    });
});

describe("fillEntries", () => {
    const say = (text: string): AgentEntry => ({ kind: "message", text });
    const you = (text: string): AgentEntry => ({ kind: "user", text });
    const ran = (target: string): AgentEntry => ({ kind: "action", verb: "Bash", target, outcome: "ok" });

    it.each<[string, AgentEntry[], number, boolean, AgentEntry[]]>([
        [
            "keeps every entry when they draw fewer rows than the budget",
            [you("a"), say("A")],
            8,
            false,
            [you("a"), say("A")],
        ],
        [
            "crosses back into an earlier turn",
            [you("a"), say("A"), you("b"), say("B")],
            3,
            false,
            [say("A"), you("b"), say("B")],
        ],
        [
            "counts a finished turn's folded work as one row",
            [you("a"), ran("x"), ran("y"), ran("z"), say("A"), you("b"), say("B")],
            4,
            false,
            [ran("x"), ran("y"), ran("z"), say("A"), you("b"), say("B")],
        ],
        [
            "counts each step of the live turn as a row",
            [you("a"), say("A"), you("b"), ran("x"), ran("y"), ran("z")],
            2,
            true,
            [ran("y"), ran("z")],
        ],
        ["keeps no entries on a zero budget", [you("a"), say("A")], 0, false, []],
        ["keeps no entries on a zero budget for an empty transcript", [], 0, false, []],
        ["keeps no entries on a negative budget", [you("a"), say("A")], -1, true, []],
    ])("%s", (_, entries, rows, active, kept) => {
        expect(fillEntries(entries, rows, active)).toEqual(kept);
    });
});

describe("runStage, a dag run's final stage", () => {
    const at = (final: Partial<FinalStage>) =>
        runStage(
            { id: "r1", status: "executing" } as Run,
            { final: { round: 1, ...final }, counts: { done: 2, total: 2 } } as DagStatusDigest,
            0
        );

    it.each<[string, Partial<FinalStage>]>([
        ["Final · waiting for CPU", { state: "verifying", held: "cpu" }],
        ["Final · waiting for memory", { state: "verifying", held: "memory" }],
        ["Final", { state: "verifying", held: "cpu", verifierrunid: "v-run" }],
        ["Final", { state: "verifying" }],
        ["Final · verify", { state: "checking", step: "verify", held: "cpu" }],
        ["Final failed", { state: "failed", held: "cpu" }],
    ])("reads %s", (want, final) => {
        expect(at(final)).toBe(want);
    });
});
