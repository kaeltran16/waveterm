// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import {
    HISTORY_WINDOW_MS,
    historyEntries,
    pagedRuns,
    runCardId,
    runItem,
    sessionLine,
    type HistoryEntry,
    type HistoryRunItem,
} from "./projecthistorymodel";
import type { Lineage, RunInfo } from "./runlineage";
import type { LiveSession } from "./sessionsarchivestore";

const NOW = Date.UTC(2026, 10, 6, 12, 0, 0);
const MIN = 60_000;
const DAY = 86_400_000;
const PATH = "C:\\Repo\\Arc";

function session(id: string, over: Partial<LiveSession> = {}): LiveSession {
    return {
        id,
        runtime: "claude",
        projectpath: PATH,
        projectname: "arc",
        branch: "main",
        task: `Session ${id}`,
        model: "opus",
        tokenstotal: 61_000,
        lastactivets: NOW - 10 * MIN,
        resumecommand: "",
        transcriptpath: `C:\\Users\\me\\.claude\\projects\\arc\\${id}.jsonl`,
        status: "done",
        startedts: NOW - 40 * MIN,
        durationms: 22 * MIN,
        events: [],
        live: false,
        needsAttention: false,
        ...over,
    };
}

function run(id: string, over: Partial<Run> = {}): Run {
    return {
        otype: "run",
        oid: id,
        version: 1,
        meta: {},
        id,
        goal: `Run ${id}`,
        workspaceid: "",
        projectpath: PATH,
        status: "done",
        phases: [],
        createdts: NOW - 5 * MIN,
        ...over,
    };
}

function dag(tasks: string[], over: Partial<TaskGroup> = {}): TaskGroup {
    return {
        otype: "dag",
        oid: "d",
        version: 1,
        meta: {},
        id: "d",
        runid: "r",
        channelid: "c",
        parallelism: 1,
        tasks: tasks.map((state, i) => ({ id: `t${i}`, state })),
        status: "done",
        failures: 0,
        createdts: 0,
        updatedts: 0,
        ...over,
    };
}

const keys = (list: HistoryEntry[]) => list.map((e) => e.key);

describe("historyEntries: sessions", () => {
    it("keeps ended, non-run sessions of the project inside the window, newest first", () => {
        const list = historyEntries(
            [
                session("old", { lastactivets: NOW - HISTORY_WINDOW_MS - MIN }),
                session("live", { live: true }),
                session("worker", { runid: "r1", channelid: "c1" }),
                session("other", { projectpath: "C:\\Repo\\Other" }),
                session("a", { lastactivets: NOW - 2 * DAY }),
                session("b", { lastactivets: NOW - MIN }),
            ],
            [],
            {},
            PATH,
            NOW,
            ""
        );
        expect(keys(list)).toEqual(["claude:b", "claude:a"]);
    });

    it("matches the project spelled with other case, slashes and a trailing slash", () => {
        const list = historyEntries(
            [session("x", { projectpath: "c:/repo/arc/" })],
            [],
            {},
            "C:\\Repo\\Arc\\",
            NOW,
            ""
        );
        expect(keys(list)).toEqual(["claude:x"]);
    });
});

describe("historyEntries: runs", () => {
    it("nests a run under the session that started it, matching the transcript path loosely", () => {
        const s = session("s");
        const r = run("r1", { origintranscript: s.transcriptpath.replace(/\\/g, "/").toUpperCase() });
        const list = historyEntries([s], [r], {}, PATH, NOW, "");
        expect(keys(list)).toEqual(["claude:s"]);
        const head = list[0];
        expect(head.kind === "session" && head.runs.map((x) => x.runId)).toEqual(["r1"]);
    });

    it("places a run whose origin is outside the window, live, unknown or empty top-level by its creation", () => {
        const old = session("old", { lastactivets: NOW - HISTORY_WINDOW_MS - DAY });
        const live = session("live", { live: true });
        const kept = session("kept", { lastactivets: NOW - 3 * DAY });
        const runs = [
            run("from-old", { origintranscript: old.transcriptpath, createdts: NOW - 1 * DAY }),
            run("from-live", { origintranscript: live.transcriptpath, createdts: NOW - 2 * DAY }),
            run("from-unknown", { origintranscript: "C:\\nowhere.jsonl", createdts: NOW - 4 * DAY }),
            run("cockpit", { createdts: NOW - MIN }),
        ];
        const list = historyEntries([old, live, kept], runs, {}, PATH, NOW, "");
        expect(keys(list)).toEqual(["run:cockpit", "run:from-old", "run:from-live", "claude:kept", "run:from-unknown"]);
    });

    it("drops child runs and runs older than the window", () => {
        const runs = [
            run("task", { taskid: "t1" }),
            run("stage", { stagerole: "verifier" }),
            run("lead-child", { parentleadoref: "run:x" }),
            run("old", { createdts: NOW - HISTORY_WINDOW_MS - MIN }),
            run("top"),
        ];
        expect(keys(historyEntries([], runs, {}, PATH, NOW, ""))).toEqual(["run:top"]);
    });

    it("orders a session's runs newest first", () => {
        const s = session("s");
        const runs = [
            run("early", { origintranscript: s.transcriptpath, createdts: NOW - 30 * MIN }),
            run("late", { origintranscript: s.transcriptpath, createdts: NOW - 15 * MIN }),
        ];
        const [head] = historyEntries([s], runs, {}, PATH, NOW, "");
        expect(head.kind === "session" && head.runs.map((x) => x.runId)).toEqual(["late", "early"]);
    });
});

describe("historyEntries: conductors", () => {
    const conductor = (id: string, ago: number) =>
        session(id, { conductoreffort: "e1", lastactivets: NOW - ago * MIN });
    const worker = session("w", { conductoreffort: "e1", conductorworker: true, lastactivets: NOW - 20 * MIN });
    const efforts = { e1: { title: "Detector target architecture", done: 18, total: 33 } };
    const children = (e: HistoryEntry) =>
        e.kind === "conductor"
            ? e.children.map((c) => (c.kind === "run" ? c.key : `${c.key}${c.worker ? " w" : ""}`))
            : [];

    it("lists an initiative's conductor sessions, workers and runs as one entry, newest first, at its newest", () => {
        const c1 = conductor("c1", 5);
        const runs = [
            run("stamped", { conductoreffort: "e1", createdts: NOW - 30 * MIN }),
            // started from a conductor session before runs carried the stamp
            run("unstamped", { origintranscript: c1.transcriptpath, createdts: NOW - 40 * MIN }),
            run("mine", { createdts: NOW - 8 * MIN }),
        ];
        const list = historyEntries(
            [c1, conductor("c2", 50), worker, session("s", { lastactivets: NOW - MIN })],
            runs,
            {},
            PATH,
            NOW,
            "",
            efforts
        );
        expect(keys(list)).toEqual(["claude:s", "conductor:e1", "run:mine"]);
        expect(list[1]).toMatchObject({
            title: "Detector target architecture",
            chunks: "18/33 chunks",
            ts: NOW - 5 * MIN,
        });
        expect(children(list[1])).toEqual(["claude:c1", "claude:w w", "run:stamped", "run:unstamped", "claude:c2"]);
    });

    it("names an initiative the list no longer holds by its id, and finds it by a child's title", () => {
        const list = historyEntries([conductor("c1", 5), worker], [], {}, PATH, NOW, "session w");
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({ kind: "conductor", title: "Initiative e1", chunks: "" });
    });
});

describe("pagedRuns", () => {
    it("reads only the runs the first page of entries draws, nested or top-level", () => {
        const s = session("s");
        const runs = [
            run("nested", { origintranscript: s.transcriptpath, createdts: NOW - 2 * MIN }),
            run("top", { createdts: NOW - 20 * MIN }),
            run("later", { createdts: NOW - 3 * DAY }),
        ];
        const entries = historyEntries([s], runs, {}, PATH, NOW, "");
        expect(keys(entries)).toEqual(["claude:s", "run:top", "run:later"]);
        expect(pagedRuns(entries, 2, runs).map((r) => r.id)).toEqual(["nested", "top"]);
        expect(pagedRuns(entries, 3, runs).map((r) => r.id)).toEqual(["nested", "top", "later"]);
    });
});

describe("historyEntries: search", () => {
    const s1 = session("s1", { task: "Fix a.b parser" });
    const s2 = session("s2", { task: "Fix aXb parser" });
    const parent = session("parent", { task: "Plain work" });
    const runs = [
        run("nested-hit", { goal: "Ship the Widget", origintranscript: parent.transcriptpath }),
        run("nested-other", { goal: "Unrelated", origintranscript: parent.transcriptpath }),
        run("top", { goal: "Top-level widget run" }),
        run("top-miss", { goal: "Nothing here" }),
    ];

    it("matches literally, not as a regex", () => {
        expect(keys(historyEntries([s1, s2], [], {}, PATH, NOW, "a.b"))).toEqual(["claude:s1"]);
    });

    it("keeps a session whose run matches, with all its runs; a top-level run only on its own title", () => {
        const list = historyEntries([s1, s2, parent], runs, {}, PATH, NOW, "WIDGET");
        expect(keys(list)).toEqual(["run:top", "claude:parent"]);
        const p = list[1];
        expect(p.kind === "session" && p.runs.map((x) => x.runId).sort()).toEqual(["nested-hit", "nested-other"]);
    });

    it("an empty or blank query keeps everything", () => {
        expect(historyEntries([s1, s2, parent], runs, {}, PATH, NOW, "  ")).toHaveLength(5);
    });
});

describe("runItem", () => {
    it("titles a run by its goal's first line without initiative refs", () => {
        const r = run("r", { goal: "Ship it (effort:0c1f2e3d-4a5b-6c7d-8e9f-0a1b2c3d4e5f)\nmore detail" });
        expect(runItem(r).title).toBe("Ship it");
    });

    const held = { land: { state: "held" } } as Partial<Run>;
    const passed = { state: "passed", round: 1 } as FinalStage;
    const failed = { state: "failed", round: 2 } as FinalStage;

    it.each<[string, Partial<Run>, TaskGroup | undefined, Partial<HistoryRunItem>]>([
        [
            "a landed run",
            { land: { state: "landed" } },
            dag(["done", "done", "skipped"]),
            { word: "landed", tone: "success", count: "3/3 tasks" },
        ],
        ["a held land", held, dag(["done", "done"]), { word: "land held", tone: "warning", count: "2/2 tasks" }],
        [
            "a run whose lead wraps up",
            { status: "executing", dagoref: "d" },
            dag(["done"], { status: "done", final: passed }),
            { word: "lead wrapping up", tone: "working", count: "1/1 tasks" },
        ],
        [
            "a lead with no plan in",
            { mode: "orchestrator", status: "executing" },
            undefined,
            { word: "planning", tone: "working", count: "" },
        ],
        [
            "a cancelled run",
            { status: "cancelled" },
            dag(["done", "pending", "pending"]),
            { word: "cancelled", tone: "muted", count: "1/3 tasks" },
        ],
        ["a done run with no dag", { status: "done" }, undefined, { word: "done", tone: "success", count: "" }],
    ])("reads %s by the run's word, then its count", (_, over, d, want) => {
        expect(runItem(run("r", over), d)).toMatchObject({ ...want, warn: "" });
    });

    it("says after the word that an ended run's final stage failed, and not twice on a live one", () => {
        const ended = runItem(run("r", held), dag(["done", "done"], { status: "cancelled", final: failed }));
        expect(ended).toMatchObject({ word: "land held", warn: "final failed", tone: "error" });
        const byEvidence = run("r", { evidence: { verification: { state: "failed" } } as RunEvidence });
        expect(runItem(byEvidence, dag(["done"]))).toMatchObject({ word: "done", warn: "final failed" });
        const live = run("r", { status: "executing", dagoref: "d" });
        expect(runItem(live, dag(["done"], { status: "blocked", final: failed }))).toMatchObject({
            word: "final failed",
            warn: "",
            tone: "error",
        });
    });
});

describe("runCardId", () => {
    const info = (runId: string): RunInfo => ({ runId, channelId: "c", title: runId, project: PATH });
    const lead = { id: "lead1", name: "lead", task: "", state: "working" } as AgentVM;

    const led: Lineage = { roles: { lead1: { kind: "lead", runId: "r1" } }, runs: { r1: info("r1") } };
    const tile = { agent: lead };
    const none = { sessions: [], idle: [] };

    it.each([
        ["its lead's tile on the board", led, { sessions: [tile], idle: [] }, { id: "lead1", idle: false }],
        ["its lead's tile, back from the Idle line", led, { sessions: [], idle: [tile] }, { id: "lead1", idle: true }],
        // an autonomous run's lead, or one whose dag has not loaded
        ["no tile while its lead is not a Cockpit session", led, none, undefined],
        ["no tile with no lead in the roster", { roles: {}, runs: { r1: info("r1") } }, none, undefined],
    ])("a run opens %s", (_, lineage, view, want) => {
        expect(runCardId(view, lineage, [lead], "r1")).toEqual(want);
    });
});

describe("sessionLine", () => {
    it("reads runtime, run time and tokens", () => {
        expect(sessionLine(session("s", { runtime: "claude", durationms: 22 * MIN, tokenstotal: 61_000 }))).toBe(
            "claude · 22m · 61k tokens"
        );
    });

    it("leaves out a run time it does not know", () => {
        expect(sessionLine(session("s", { runtime: "pi", durationms: 0, tokenstotal: 900 }))).toBe("pi · 900 tokens");
    });
});
