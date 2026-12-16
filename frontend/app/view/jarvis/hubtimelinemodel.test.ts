// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import type { RunWait } from "@/app/view/agents/cockpitsessionmodel";
import { describe, expect, it } from "vitest";
import { hubTimeline, unnamedLiveRuns, type TimelineEntry, type TimelineInput } from "./hubtimelinemodel";

const NOW = new Date(2026, 11, 4, 15, 0, 0).getTime();
const MIN = 60_000;
const at = (minsAgo: number) => NOW - minsAgo * MIN;

const chunk = (label: string, status: string, over: Partial<EffortChunk> = {}): EffortChunk => ({
    label,
    status,
    updatedts: 0,
    ...over,
});
const note = (minsAgo: number, text: string): EffortNote => ({ ts: at(minsAgo), text });
const ev = (minsAgo: number, kind: string, text = "", label?: string): EffortEvent => ({
    ts: at(minsAgo),
    kind,
    text,
    ...(label != null ? { label } : {}),
});

const effort = (chunks: EffortChunk[], events: EffortEvent[] = [], conductor: string | null = "tab:con"): Effort =>
    ({
        oid: "e1",
        otype: "effort",
        version: 1,
        title: "Hub polish",
        status: "active",
        chunks,
        events,
        createdts: 0,
        updatedts: 0,
        autonomy: conductor != null ? { state: "auto", conductor } : undefined,
    }) as Effort;

const run = (id: string, over: Partial<Run> = {}): Run =>
    ({
        oid: id,
        id,
        version: 1,
        goal: `goal of ${id}`,
        status: "running",
        createdts: at(60),
        conductoreffort: "e1",
        ...over,
    }) as Run;

const agent = (id: string, over: Partial<AgentVM> = {}): AgentVM => ({
    id,
    name: id,
    task: `task of ${id}`,
    state: "working",
    activeMs: 5 * MIN,
    parentTabId: "con",
    ...over,
});

const input = (over: Partial<TimelineInput>): TimelineInput => ({
    effort: effort([]),
    runs: [],
    workers: [],
    seenTs: null,
    now: NOW,
    standings: {},
    reads: {},
    ...over,
});

const feed = (i: TimelineInput): TimelineEntry[] => {
    const t = hubTimeline(i);
    return [...t.fresh, ...t.seen].map((e) => {
        const { isNew: _, ...rest } = e as TimelineEntry & { isNew?: true };
        return rest as TimelineEntry;
    });
};

describe("hubTimeline: fresh and seen", () => {
    const e = effort([chunk("a", "active", { notes: [note(30, "first call"), note(10, "second call")] })]);

    it("runs newest first and splits at the seen mark, calls included", () => {
        const t = hubTimeline(input({ effort: e, seenTs: at(20) }));
        expect(t.fresh).toEqual([{ kind: "call", ts: at(10), text: "second call", why: null, chunk: 1, isNew: true }]);
        expect(t.seen).toEqual([{ kind: "call", ts: at(30), text: "first call", why: null, chunk: 1 }]);
        expect(t.newCount).toBe(1);
    });

    it("puts everything in fresh with no seen mark", () => {
        const t = hubTimeline(input({ effort: e, seenTs: null }));
        expect(t.fresh.map((x) => x.ts)).toEqual([at(10), at(30)]);
        expect(t.seen).toEqual([]);
        expect(t.newCount).toBe(2);
    });

    it("counts an entry at the seen mark as seen", () => {
        const t = hubTimeline(input({ effort: e, seenTs: at(10) }));
        expect(t.newCount).toBe(0);
        expect(t.seen.map((x) => x.ts)).toEqual([at(10), at(30)]);
    });
});

describe("hubTimeline: calls", () => {
    it.each([
        ["a note appendNote wrote", "retry with the lock held", "retry with the lock held"],
        ["a sealed run's note", "Run finished: Fix the race", null],
        ["an attach note", "run 5f2d916b attached", null],
        ["a detach note", "agent 0c1d2e3f detached", null],
        ["an advance's activation", "activated", null],
        ["a bare status mark", "marked blocked", null],
        ["a rename", "renamed from old · label", null],
        ["a move", "moved to position 3", null],
        ["a stage change", "stage set to Polish", null],
        ["an owner change", "owner set to (none)", null],
        ["a wake change", "wake set to 2026-12-05 09:00", null],
        ["a bare reopen", "reopened", null],
        ["a status mark with its reason", "marked blocked · needs the API key", "needs the API key"],
        ["a reopen with its reason", "reopened · the fix regressed", "the fix regressed"],
    ])("%s", (_, text, want) => {
        const entries = feed(input({ effort: effort([chunk("a", "active", { notes: [note(5, text)] })]) }));
        expect(entries).toEqual(want == null ? [] : [{ kind: "call", ts: at(5), text: want, why: null, chunk: 1 }]);
    });

    it.each([
        [
            "a decision with its why",
            "Started 49 as a run. Why: two producers need the plan review.",
            "Started 49 as a run.",
            "two producers need the plan review.",
        ],
        [
            "a status mark's reason with its why",
            "marked blocked · Parked 21 on you. Why: the tests need the live collector",
            "Parked 21 on you.",
            "the tests need the live collector",
        ],
        ["a why with no decision before it", "Why: because", "Why: because", null],
        ["a lowercase why", "Asked why: it fails", "Asked why: it fails", null],
    ])("splits %s", (_, text, want, why) => {
        const entries = feed(input({ effort: effort([chunk("a", "active", { notes: [note(5, text)] })]) }));
        expect(entries).toEqual([{ kind: "call", ts: at(5), text: want, why, chunk: 1 }]);
    });

    it("names the chunk the note sits on", () => {
        const e = effort([chunk("a", "done"), chunk("b", "active", { notes: [note(5, "on b")] })]);
        expect(feed(input({ effort: e }))).toEqual([{ kind: "call", ts: at(5), text: "on b", why: null, chunk: 2 }]);
    });
});

describe("hubTimeline: runs", () => {
    const e = effort([chunk("a", "done"), chunk("b", "active")]);

    it("gives a live run a started entry and pins it with the Cockpit's words", () => {
        const r = run("r1", { title: "Fix the race", effortref: { effortoid: "e1", chunklabel: "b" } });
        const wait: RunWait = {
            runId: "r1",
            key: "k",
            item: { kind: "ask", key: "k" } as AttentionItem,
            short: "Plan review",
            label: "Plan review waits",
            owner: "you",
            why: null,
            minutesLeft: null,
            conductorName: null,
            since: at(3),
        };
        const t = hubTimeline(input({ effort: e, runs: [r], reads: { r1: { wait } } }));
        expect(t.pinned).toEqual([
            {
                kind: "run",
                id: "r1",
                work: "Fix the race",
                chunk: 2,
                state: "Plan review · waits on you",
                since: at(3),
            },
        ]);
        expect(feed(input({ effort: e, runs: [r] }))).toEqual([
            {
                kind: "run",
                ts: at(60),
                runId: "r1",
                title: "Fix the race",
                state: "started",
                tone: "working",
                reason: null,
                chunk: 2,
            },
        ]);
    });

    it("words a pinned run from its plan, one no chunk names included, and from its own record without one", () => {
        const named = effort([chunk("a", "active", { workrefs: [{ kind: "run", oref: "run:r1", ts: at(60) }] })]);
        const runs = [run("r1"), run("loose"), run("unloaded")];
        const held = { status: "finalizing", tasks: [], final: { state: "verifying", round: 1, held: "cpu" } };
        const building = { status: "running", tasks: [{ state: "done" }, { state: "running" }, { state: "pending" }] };
        const reads = {
            r1: { wait: null, dag: building as TaskGroup },
            loose: { wait: null, dag: held as unknown as TaskGroup },
        };
        const t = hubTimeline(input({ effort: named, runs, reads }));
        expect(t.pinned.map((p) => [p.id, p.chunk, p.state])).toEqual([
            ["r1", 1, "Running · 1/3 tasks"],
            ["loose", null, "Waiting for CPU"],
            ["unloaded", null, "Running"],
        ]);
    });

    it("lists the initiative's live runs no chunk's work refs name, which nothing else loads a digest for", () => {
        const named = effort([chunk("a", "active", { workrefs: [{ kind: "run", oref: "run:r1", ts: at(60) }] })]);
        const runs = [
            run("r1"),
            run("loose"),
            run("by-label", { conductoreffort: undefined, effortref: { effortoid: "e1", chunklabel: "a" } }),
            run("over", { status: "failed" }),
            run("other", { conductoreffort: "e2" }),
        ];
        expect(unnamedLiveRuns(named, runs).map((r) => r.id)).toEqual(["loose", "by-label"]);
    });

    it.each([
        ["landed", { status: "done", land: { state: "landed" } }, "landed", "success", null],
        [
            "held",
            { status: "done", land: { state: "held", reason: "main moved" } },
            "land held",
            "warning",
            "main moved",
        ],
        ["failed", { status: "failed", report: "# Verify failed on pkg/x\n\nmore" }, "failed", "error", "more"],
        [
            "labelled",
            { status: "done", report: "Tasks:\n- t-1: per-host counters\n- t-2: stats page" },
            "done",
            "success",
            "t-1: per-host counters",
        ],
        ["label-only", { status: "done", report: "Tasks:" }, "done", "success", null],
        ["cancelled", { status: "cancelled" }, "cancelled", "muted", null],
        ["done without landing", { status: "done", land: { state: "skipped" } }, "done", "success", null],
    ])("ends a %s run with its word and reason, unpinned", (_, over, state, tone, reason) => {
        const r = run("r1", { ...(over as Partial<Run>), completedts: at(10) });
        const t = hubTimeline(input({ effort: e, runs: [r] }));
        expect(t.pinned).toEqual([]);
        expect(feed(input({ effort: e, runs: [r] }))).toEqual([
            { kind: "run", ts: at(10), runId: "r1", title: "goal of r1", state, tone, reason, chunk: null },
            {
                kind: "run",
                ts: at(60),
                runId: "r1",
                title: "goal of r1",
                state: "started",
                tone: "working",
                reason: null,
                chunk: null,
            },
        ]);
    });

    it("keeps a run still landing pinned with no end entry", () => {
        const r = run("r1", { status: "done", land: { state: "pending" }, completedts: at(10) });
        const t = hubTimeline(input({ effort: e, runs: [r] }));
        expect(t.pinned.map((p) => p.id)).toEqual(["r1"]);
        expect(feed(input({ effort: e, runs: [r] })).map((x) => x.kind === "run" && x.state)).toEqual(["started"]);
    });

    it("takes a run's chunk from the work refs when its effort ref names none", () => {
        const withRef = effort([chunk("a", "active", { workrefs: [{ kind: "run", oref: "run:r1", ts: at(60) }] })]);
        const entries = feed(input({ effort: withRef, runs: [run("r1")] }));
        expect(entries.map((x) => "chunk" in x && x.chunk)).toEqual([1]);
    });

    it("leaves out runs of other initiatives", () => {
        const other = run("r2", { conductoreffort: "e9" });
        const byRef = run("r3", { conductoreffort: undefined, effortref: { effortoid: "e1", chunklabel: "a" } });
        const entries = feed(input({ effort: e, runs: [other, byRef] }));
        expect(entries.map((x) => x.kind === "run" && x.runId)).toEqual(["r3"]);
    });
});

describe("hubTimeline: workers", () => {
    const e = (events: EffortEvent[]) => effort([chunk("a", "done"), chunk("b", "active")], events);

    it("pins a live worker until its end, and names the end's chunk from its label", () => {
        const events = [
            ev(40, "worker-started", "w1 scout", "b"),
            ev(30, "worker-started", "w2 fixer two", "b"),
            ev(5, "worker-ended", "w1 done · found the race in the store", "b"),
        ];
        const workers = [
            agent("w1"),
            agent("w2", { state: "asking", blockedMs: 2 * MIN }),
            agent("x", { parentTabId: "other" }),
        ];
        const t = hubTimeline(input({ effort: e(events), workers }));
        const jobbed = { effort: e(events), workers, standings: { w2: "watching" as const } };
        expect(hubTimeline(input(jobbed)).pinned.map((p) => p.state)).toEqual(["Watching"]);
        expect(t.pinned).toEqual([
            { kind: "agent", id: "w2", work: "task of w2", chunk: 2, state: "Asking", since: NOW - 2 * MIN },
        ]);
        expect(feed(input({ effort: e(events), workers }))).toEqual([
            {
                kind: "worker",
                ts: at(5),
                tabId: "w1",
                name: "scout",
                state: "done",
                reason: "found the race in the store",
                chunk: 2,
            },
            { kind: "worker", ts: at(30), tabId: "w2", name: "fixer two", state: "started", reason: null, chunk: 2 },
            { kind: "worker", ts: at(40), tabId: "w1", name: "scout", state: "started", reason: null, chunk: 2 },
        ]);
    });

    it("keeps its conductor's entries and its pinned workers once the conductor's tab is closed", () => {
        const events = [ev(40, "worker-started", "w1 scout", "b"), ev(8, "auto-paused")];
        const closed = {
            ...e(events),
            autonomy: { state: "auto", workspace: "ws-1" },
        };
        const workers = [agent("w1", { initiativeId: "e1" }), agent("x", { initiativeId: "e2" })];
        const i = input({ effort: closed, workers });
        expect(hubTimeline(i).pinned.map((p) => p.id)).toEqual(["w1"]);
        expect(feed(i).map((x) => x.kind)).toEqual(["paused", "worker"]);
    });

    it.each([
        ["orphaned", "w1 orphaned", "orphaned", null],
        ["closed", "w1 closed", "closed", null],
        ["exited", "w1 exited", "exited", null],
    ])("reads an %s end with no reason", (_, text, state, reason) => {
        const entries = feed(input({ effort: e([ev(5, "worker-ended", text)]) }));
        expect(entries).toEqual([{ kind: "worker", ts: at(5), tabId: "w1", name: "w1", state, reason, chunk: null }]);
    });

    it("turns an answered end into one ask, and unpins the worker at its next end", () => {
        const events = [
            ev(40, "worker-started", "w1 scout", "b"),
            ev(30, "worker-ended", "w1 done · keep top_values for the fallback?", "b"),
            ev(20, "worker-answered", "w1 yes, the fallback reads them", "b"),
            ev(10, "worker-ended", "w1 done · kept them", "b"),
        ];
        const t = hubTimeline(input({ effort: e(events), workers: [agent("w1")] }));
        expect(t.pinned).toEqual([]);
        expect(feed(input({ effort: e(events) }))).toEqual([
            { kind: "worker", ts: at(10), tabId: "w1", name: "scout", state: "done", reason: "kept them", chunk: 2 },
            {
                kind: "ask",
                ts: at(20),
                tabId: "w1",
                name: "scout",
                question: "keep top_values for the fallback?",
                answer: "yes, the fallback reads them",
                chunk: 2,
            },
            { kind: "worker", ts: at(40), tabId: "w1", name: "scout", state: "started", reason: null, chunk: 2 },
        ]);
    });

    it("pins an answered worker again", () => {
        const events = [ev(30, "worker-ended", "w1 done · which table?"), ev(20, "worker-answered", "w1 the new one")];
        const t = hubTimeline(input({ effort: e(events), workers: [agent("w1")] }));
        expect(t.pinned.map((p) => p.id)).toEqual(["w1"]);
    });

    it.each([
        ["no end before it", [ev(20, "worker-answered", "w1 go on")]],
        ["an end after it", [ev(20, "worker-answered", "w1 go on"), ev(10, "worker-ended", "w1 done · later")]],
        ["another tab's end", [ev(30, "worker-ended", "w2 done · mine?"), ev(20, "worker-answered", "w1 go on")]],
        ["an orphaned end", [ev(30, "worker-ended", "w1 orphaned"), ev(20, "worker-answered", "w1 go on")]],
        [
            "an end already answered",
            [
                ev(30, "worker-ended", "w1 done · which?"),
                ev(25, "worker-answered", "w1 this one"),
                ev(20, "worker-answered", "w1 go on"),
            ],
        ],
    ])("gives an answer with %s no question", (_, events) => {
        const asks = feed(input({ effort: e(events) })).filter((x) => x.kind === "ask");
        expect(asks).toContainEqual({
            kind: "ask",
            ts: at(20),
            tabId: "w1",
            name: "w1",
            question: null,
            answer: "go on",
            chunk: null,
        });
    });
});

describe("hubTimeline: initiative events", () => {
    it("tells chunks added, done-line moves, parked chunks, the check-in and pause", () => {
        const chunks = [
            chunk("a", "done"),
            chunk("b", "blocked", { notes: [note(20, "marked blocked")] }),
            chunk("c", "pending"),
            chunk("d", "pending"),
        ];
        const events = [
            ev(50, "chunk-done", "", "a"),
            ev(40, "chunk-added", "", "c"),
            ev(40, "chunk-added", "", "d"),
            ev(20, "chunk-status", "", "b"),
            ev(15, "checkin-raised", "2 4"),
            ev(12, "checkin-answered", "keep going"),
            ev(11, "checkin-answered", "cleared"),
            ev(8, "auto-paused"),
            ev(6, "auto-resumed"),
            ev(5, "auto-stopped"),
            ev(4, "effort-note", "ignored", "a"),
            ev(3, "auto-continued", "fix the pager first"),
            ev(2, "auto-continued"),
        ];
        expect(feed(input({ effort: effort(chunks, events) }))).toEqual([
            { kind: "continued", ts: at(2), next: null },
            { kind: "continued", ts: at(3), next: "fix the pager first" },
            { kind: "stopped", ts: at(5) },
            { kind: "resumed", ts: at(6) },
            { kind: "paused", ts: at(8) },
            { kind: "checkin", ts: at(11), answer: "cleared" },
            { kind: "checkin", ts: at(12), answer: "keep going" },
            { kind: "checkin", ts: at(15), answer: "raised", from: 2, to: 4 },
            { kind: "parked", ts: at(20), chunk: 2, label: "b" },
            { kind: "chunks-added", ts: at(40), count: 2, chunk: 3 },
            { kind: "done-line", ts: at(50), done: 1, total: 2, chunk: 1 },
        ]);
    });

    it("moves the done line back when a done chunk is reopened", () => {
        const chunks = [chunk("a", "active", { notes: [note(20, "marked active")] }), chunk("b", "done")];
        const events = [ev(30, "chunk-done", "", "a"), ev(20, "chunk-status", "", "a"), ev(10, "chunk-done", "", "b")];
        const lines = feed(input({ effort: effort(chunks, events) })).filter((x) => x.kind === "done-line");
        expect(lines).toEqual([
            { kind: "done-line", ts: at(10), done: 1, total: 2, chunk: 2 },
            { kind: "done-line", ts: at(30), done: 1, total: 2, chunk: 1 },
        ]);
    });

    it("holds only chunk notes and runs on a manual initiative", () => {
        const chunks = [chunk("a", "active", { notes: [note(5, "my note")] })];
        const events = [
            ev(50, "chunk-done", "", "a"),
            ev(40, "chunk-added", "", "a"),
            ev(8, "auto-paused"),
            ev(30, "worker-started", "w1 scout", "a"),
        ];
        const r = run("r1", { conductoreffort: undefined, effortref: { effortoid: "e1", chunklabel: "a" } });
        const entries = feed(input({ effort: effort(chunks, events, null), runs: [r] }));
        expect(entries.map((x) => x.kind)).toEqual(["call", "run"]);
    });

    it.each([
        ["a check-in with one number", ev(5, "checkin-raised", "2")],
        ["a check-in with words", ev(5, "checkin-raised", "two four")],
        ["an unknown answer", ev(5, "checkin-answered", "maybe")],
        ["a worker start with no name", ev(5, "worker-started", "w1")],
        ["a worker start with nothing", ev(5, "worker-started", "")],
        ["a worker end with an unknown outcome", ev(5, "worker-ended", "w1 exploded")],
        ["a worker end with no outcome", ev(5, "worker-ended", "w1")],
        ["a worker answer with no answer", ev(5, "worker-answered", "w1")],
        ["a worker answer with nothing", ev(5, "worker-answered", "")],
        ["a parked chunk that is gone", ev(5, "chunk-status", "", "gone")],
        ["a status change with no status note", ev(5, "chunk-status", "", "a")],
    ])("yields no entry for %s", (_, bad) => {
        expect(feed(input({ effort: effort([chunk("a", "blocked")], [bad]) }))).toEqual([]);
    });
});
