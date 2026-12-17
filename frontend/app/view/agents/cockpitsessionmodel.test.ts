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
    escalationReason,
    fillEntries,
    isCockpitSession,
    keepUnchangedSessions,
    leadRead,
    observeSessions,
    previewRuns,
    promptOver,
    runLineFace,
    runStage,
    runWaitOf,
    sessionAsks,
    sessionState,
    stepWait,
    WAIT_TIMER_MS,
    waitClock,
    waitNote,
    waitVerdict,
    type ConductorRead,
    type RunLineTone,
    type RunWait,
    type SessionAsks,
    type SessionRow,
    type SessionState,
    type WaitRead,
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
        [
            "idle while its brainstorm judge reads",
            agent({ brainstormJudge: { state: "reading", ts: 1 } }),
            [],
            [],
            "watching",
        ],
        [
            "idle while its builder check reads",
            agent({ builderCheck: { state: "reading", ts: 1 } }),
            [],
            [],
            "watching",
        ],
        ["idle once its judge has answered", agent({ brainstormJudge: { state: "answered", ts: 1 } }), [], [], "turn"],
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
        [
            "auto, its run blocked and its lead on it",
            bound("auto", "watching"),
            [live],
            waitOn("r1", "lead"),
            "working",
        ],
        [
            "auto, its run blocked and its lead idle",
            bound("auto", "watching"),
            [live],
            { r1: { ...waitOn("r1", "lead").r1, minutesLeft: 4 } },
            "watching",
        ],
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
        ["paused, with its own question open", bound("paused", "asks"), [], {}, "asks"],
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

    const asks: SessionAsks = { worker: { agentId: "w", name: "Scout", text: "Round up?", more: 0 } };
    it.each<[string, SessionRow]>([
        ["a working conductor", bound("auto", "working")],
        ["a conductor stopped by the usage limit", bound("usage", "watching")],
        ["a paused conductor", bound("paused", "watching")],
        ["a plain session at its prompt", { agent: agent({}), state: "turn" }],
        ["a stopped lead", led("turn", leadDown(false))],
    ])("reads asking, and says who asks, while a worker of %s waits on you", (_, row) => {
        const v = cockpitView({
            sessions: [row],
            runs: [],
            asks: { [row.agent.id]: asks },
            sights: {},
            loaded: true,
            now: NOW,
        });
        expect(v.sessions).toMatchObject([{ state: "asks", asks }]);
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

describe("sessionAsks", () => {
    const at = (kind: string, askerId: string, text = kind) => ({ askerId, item: { kind, text } as AttentionItem });
    const roster = [agent({ id: "w1", name: "Scout" }), agent({ id: "w2", name: "Fixer" })];

    it.each<[string, ReturnType<typeof at>[], SessionAsks | null]>([
        ["nothing with no waits", [], null],
        ["its own question, which its box says already", [at("ask", "a")], null],
        [
            "its own prompt",
            [at("agent-permission", "a", "Allow?")],
            { prompt: { kind: "agent-permission", text: "Allow?" } },
        ],
        [
            "a worker's question",
            [at("ask", "w1", "Round up?")],
            { worker: { agentId: "w1", name: "Scout", text: "Round up?", more: 0 } },
        ],
        [
            "the first worker and how many more",
            [at("agent-trust", "w2", "Trust?"), at("ask", "w1"), at("initiative-checkin", undefined)],
            { worker: { agentId: "w2", name: "Fixer", text: "Trust?", more: 1 } },
        ],
        ["not a worker whose parent ended", [at("worker-orphan", "w1")], null],
    ])("%s", (_, waits, want) => {
        expect(sessionAsks("a", waits, roster)).toEqual(want);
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
            asking([q("Restart now?", 2)]),
            "asks",
            { question: "Restart now?", meta: "2 options · Space to answer" },
        ],
        [
            "several questions by their count, not the first one's options",
            asking([q("Restart now?", 2), q("Second?", 5), q("Third?", 2)]),
            "asks",
            { question: "Restart now?", meta: "3 questions · Space to answer" },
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

    it.each([
        ["agent-permission", "Allow this command? git commit -m x", "Space to answer"],
        ["agent-trust", "Claude asks whether you trust this folder", "Answer in its terminal · Shift+Enter to open it"],
        ["agent-dialog", "Waiting at a prompt in its terminal", "Answer in its terminal · Shift+Enter to open it"],
    ])("what an agent at a prompt of its own waits for: %s", (kind, text, meta) => {
        const session = { agent: agent({ state: "asking" }), state: "asks" as const, conductor: false, runs: [] };
        expect(askSummary({ ...session, asks: { prompt: { kind, text } } })).toEqual({ question: text, meta });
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
        ["an agent its own shell task or subagent will wake", { state: "watching" }, false],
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

    it("brings a session back when a worker of it asks, at first sight and once dismissed, and lets it be dismissed", () => {
        const a = agent({ id: "a", state: "idle", idleSince: NOW - 10 * MIN });
        const asks = { a: { worker: { agentId: "w", name: "w", text: "?", more: 0 } } };
        const listed = (sights: ReturnType<typeof observeSessions>) =>
            cockpitView({ sessions: [{ agent: a, state: "turn" }], runs: [], asks, sights, loaded: true, now: NOW })
                .sessions.length === 1;
        const asking = new Set(["a"]);
        expect(listed({})).toBe(true);
        expect(listed(observeSessions({}, [a], NOW, asking))).toBe(true);
        const quiet = observeSessions({}, [a], NOW);
        const back = observeSessions({ a: { ...quiet.a, quiet: false } }, [a], NOW, asking);
        expect(listed(back)).toBe(true);
        const dismissed = { a: { ...back.a, dismissedAt: NOW, quiet: false } };
        expect(listed(observeSessions(dismissed, [a], NOW + MIN, asking))).toBe(false);
    });

    const idle = agent({ id: "a", state: "idle", idleSince: NOW - 10 * MIN });
    const busy = agent({ id: "a", state: "working" });
    const askingInTurn = agent({ id: "a", state: "asking", midTurn: true });
    it.each<[string, AgentVM, AgentVM, boolean]>([
        ["a turn that starts brings it back", idle, busy, false],
        ["a turn that stops at once at a permission prompt brings it back", idle, askingInTurn, false],
        ["a turn that was running when it was dismissed leaves it there", busy, busy, true],
        ["an answer inside the turn leaves it there", askingInTurn, busy, true],
    ])("dismissed, %s", (_, before, after, want) => {
        const seen = observeSessions({}, [before], NOW);
        const dismissed = { a: { ...seen.a, dismissedAt: NOW, quiet: false } };
        expect(inIdle(after, observeSessions(dismissed, [after], NOW + MIN))).toBe(want);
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
    const leads = (state: "working" | "watching"): WaitRead => ({ kind: "lead", state });
    const handed = (checkedAt: number | null): WaitRead => ({ kind: "handed", checkedAt });
    // steps one wait through (minute, read) pairs from minute 0 and returns the last track
    const walk = (steps: [number, WaitRead][]): WaitTrack => {
        let t: WaitTrack | undefined;
        for (const [min, read] of steps) {
            t = stepWait(t, read, NOW + min * MIN);
        }
        return t!;
    };
    const verdictAfter = (steps: [number, WaitRead][]) => waitVerdict(walk(steps), steps[steps.length - 1][1]);

    it.each<[string, [number, WaitRead][], { owner: string; why: string | null; minutesLeft?: number | null } | null]>([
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
        [
            "lead at work stays the lead's however long",
            [
                [0, leads("working")],
                [600, leads("working")],
            ],
            { owner: "lead", why: null, minutesLeft: null },
        ],
        [
            "lead idle 4 min stays the lead's with 1 min left",
            [
                [0, leads("watching")],
                [4, leads("watching")],
            ],
            { owner: "lead", why: null, minutesLeft: 1 },
        ],
        [
            "lead idle 5 min in total across a turn is yours",
            [
                [0, leads("watching")],
                [3, leads("working")],
                [10, leads("watching")],
                [12, leads("watching")],
            ],
            { owner: "you", why: "lead" },
        ],
        ["handed over, its run not read since", [[0, handed(NOW)]], null],
        [
            "handed over, its run read since",
            [
                [0, handed(NOW)],
                [SEC, handed(NOW + 500)],
            ],
            { owner: "you", why: "handed" },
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

describe("leadRead", () => {
    it.each<[string, AgentVM | undefined, ShellTask[], SubagentVM[], "working" | "watching"]>([
        ["in a turn", agent({ state: "working" }), [], [], "working"],
        ["with a shell task running", agent({}), [monitor], [], "working"],
        ["with a subagent running", agent({}), [], [bgSub], "working"],
        // its own item says so
        ["asking", agent({ state: "asking" }), [], [], "working"],
        ["at its prompt", agent({}), [], [], "watching"],
        ["not in the roster", undefined, [], [], "watching"],
    ])("%s", (_, lead, tasks, subs, state) => {
        expect(leadRead(lead, tasks, subs)).toEqual({ kind: "lead", state });
    });
});

describe("a run's wait", () => {
    const item = (over: Partial<AttentionItem>) =>
        ({ kind: "run-land-held", key: "k", text: "t", ...over }) as AttentionItem;
    const none: ConductorRead = { kind: "none" };
    const watching: ConductorRead = { kind: "live", name: "det", state: "watching" };
    const idleLead = { kind: "lead", state: "watching" } as const;
    const busyLead = { kind: "lead", state: "working" } as const;
    // its run was read again since the wait opened
    const READ_SINCE = NOW + 1;
    const wait = (it_: AttentionItem, r: Run | undefined, conductor: ConductorRead, lead: WaitRead = busyLead) => {
        const { read } = waitClock(it_, r, conductor, () => lead as ReturnType<typeof leadRead>, READ_SINCE);
        return runWaitOf(it_, "r1", r, stepWait(undefined, read, NOW), read)!;
    };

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
        ["its lead handed it over", { kind: "dag-blocked" }, watching, "Waits on you: its lead handed this to you."],
        [
            "only the checkout holds the land",
            { checkout: true },
            watching,
            "Waits on you: only the checkout holds it, and only you can clear that.",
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
        ["a held land", {}, "conductor", "Land held · conductor has it"],
        ["a land only the checkout holds", { checkout: true }, "you", "Land held · waits on you"],
        ["a permission prompt", { kind: "agent-permission" }, "you", "Asks · waits on you"],
        ["a trust prompt", { kind: "agent-trust" }, "you", "Asks · waits on you"],
        ["a dialog", { kind: "agent-dialog" }, "you", "Asks · waits on you"],
        ["a block its lead has", { kind: "dag-blocked", leadhas: true }, "lead", "Blocked · lead has it"],
        [
            "a failed final stage its lead has",
            { kind: "dag-blocked", leadhas: true, text: "The final stage failed" },
            "lead",
            "Final failed · lead has it",
        ],
        ["a block its lead handed over", { kind: "dag-blocked" }, "you", "Blocked · waits on you"],
    ])("in a conducted run, whose it is and what the run's line says: %s", (_, over, owner, text) => {
        const r = run({ id: "r1" });
        const it_ = item(over);
        const w = wait(it_, r, watching);
        expect(w).toMatchObject({ owner, item: it_ });
        expect(runLineFace(r, { wait: w }, NOW)).toEqual({ text, tone: owner === "you" ? "yours" : "conductor" });
    });

    it("says how long an idle lead has left, then that it sat idle, before the server's own reason", () => {
        const block = item({ kind: "dag-blocked", leadhas: true, why: "3 of 5 tasks done. The lead was woken." });
        const r = run({ id: "r1" });
        expect(waitNote(wait(block, r, none, idleLead))).toBe(
            "The lead has it. It is idle: this comes to you in 5 min if it doesn't act."
        );
        const track = { ...stepWait(undefined, idleLead, NOW), watchedMs: WAIT_TIMER_MS };
        const yours = runWaitOf(block, "r1", r, track, idleLead)!;
        expect(yours.owner).toBe("you");
        expect(waitNote(yours)).toBe("Waits on you: its lead didn't pick it up within 5 min.");
        expect(yours.item.why).toBe("The lead sat idle for 5 min. 3 of 5 tasks done. The lead was woken.");
        expect(escalationReason(yours)).toBe("Its lead didn't pick it up within 5 min.");
    });

    const blocked = item({ kind: "dag-blocked", key: "dag-blocked:d" });
    const unread: ConductorRead = { kind: "unknown", checkedAt: null };
    it.each<[string, AttentionItem, Run | undefined, ConductorRead, { clock: string; read: WaitRead }]>([
        ["a held land is the conductor's", item({}), run({ id: "r1" }), watching, { clock: "k", read: watching }],
        [
            "what the lead has",
            { ...blocked, leadhas: true },
            undefined,
            unread,
            { clock: "dag-blocked:d", read: idleLead },
        ],
        [
            "a block whose lead is down runs on the stopped lead's clock",
            blocked,
            leadDown(false),
            watching,
            { clock: "run-stopped:r1", read: watching },
        ],
        [
            "a block its lead handed over, until its run is read again",
            blocked,
            run({ id: "r1" }),
            watching,
            { clock: "dag-blocked:d:handed", read: { kind: "handed", checkedAt: READ_SINCE } },
        ],
        [
            "a block in a run with no conductor",
            blocked,
            run({ id: "r1" }),
            none,
            { clock: "dag-blocked:d:handed", read: none },
        ],
        ["a block in a run not loaded", blocked, undefined, unread, { clock: "dag-blocked:d:handed", read: unread }],
    ])("is timed by: %s", (_, it_, r, conductor, want) => {
        expect(waitClock(it_, r, conductor, () => idleLead, READ_SINCE)).toEqual(want);
    });

    it("does not wait for its run to load when the item alone says whose it is", () => {
        const prompt = item({ kind: "agent-permission" });
        expect(runWaitOf(prompt, "r1", undefined, undefined, unread)).toMatchObject({ owner: "you" });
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

describe("runLineFace with nothing waiting", () => {
    const ended = { completedts: new Date(2026, 10, 27, 9, 5).getTime() };
    const dag = (status: string, tasks: Partial<TaskNode>[] = [], over: Partial<TaskGroup> = {}) =>
        ({ status, tasks, ...over }) as TaskGroup;
    const lead = { mode: "orchestrator", dagoref: "d" };
    const merged = { state: "done", merged: true };

    it.each<[string, Partial<Run>, TaskGroup | undefined, string, RunLineTone]>([
        ["no plan in", { mode: "orchestrator" }, undefined, "Planning", "live"],
        ["its plan not loaded", lead, undefined, "Running", "live"],
        ["its plan under review", lead, dag("plan-review", [{ state: "pending" }]), "Reviewing plan", "live"],
        [
            "its plan's last review failed",
            lead,
            dag("plan-review", [], { planreview: { state: "failed" } as PlanReviewStage }),
            "Plan review failed",
            "failed",
        ],
        [
            "tasks merged of all, one skipped and one built but not merged",
            lead,
            dag("running", [merged, { state: "skipped" }, { state: "done" }, { state: "running" }]),
            "Running · 2/4 tasks",
            "live",
        ],
        ["its lead wrapping up", lead, dag("done", [merged]), "Lead wrapping up", "live"],
        ["landing", { status: "done", land: { state: "pending" } as RunLand }, undefined, "Landing", "live"],
        [
            "landed today",
            { status: "done", land: { state: "landed" } as RunLand, ...ended },
            undefined,
            "Landed 09:05",
            "done",
        ],
        ["nothing to merge", { status: "done", ...ended }, undefined, "Done 09:05", "done"],
        ["failed", { status: "failed", ...ended }, undefined, "Failed 09:05", "failed"],
        ["cancelled", { status: "cancelled", ...ended }, undefined, "Cancelled 09:05", "done"],
        [
            "its lead coming back",
            { leaddown: { ts: NOW, state: "exited", returning: true } },
            undefined,
            "Lead exited · restarting",
            "live",
        ],
    ])("%s", (_, over, taskGroup, text, tone) => {
        expect(runLineFace(run({ id: "r1", ...over }), { wait: null, dag: taskGroup }, NOW)).toEqual({ text, tone });
    });
});

describe("runStage, a dag run's final stage", () => {
    const at = (final: Partial<FinalStage>) =>
        runStage(
            { id: "r1", status: "executing" } as Run,
            { wait: null, digest: { final: { round: 1, ...final } } as DagStatusDigest },
            0
        );

    it.each<[string, Partial<FinalStage>]>([
        ["Waiting for CPU", { state: "verifying", held: "cpu" }],
        ["Waiting for memory", { state: "verifying", held: "memory" }],
        ["Verifying · verifier reviewing", { state: "verifying", held: "cpu", verifierrunid: "v-run" }],
        ["Verifying · running Verify", { state: "checking", step: "verify" }],
        ["Final failed", { state: "failed", held: "cpu" }],
    ])("reads %s", (want, final) => {
        expect(at(final)).toBe(want);
    });
});
