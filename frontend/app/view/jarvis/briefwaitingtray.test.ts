// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { buildAttentionQueue, type BlockerRow, type RunRow } from "./briefingmodel";
import { waitingTray } from "./briefwaitingtray";
import { buildEffortCard } from "./effortmodel";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 11, 3, 15, 0).getTime();
const PROJECTS = {
    waveterm: { path: "C:\\Users\\dev\\waveterm" },
    nested: { path: "C:/Users/dev/waveterm/vendor/tool/" },
    remote: {},
};

const item = (kind: string, id: string, over: Partial<AttentionItem> = {}): AttentionItem => ({
    kind,
    key: `${kind}:${id}`,
    channelid: "c1",
    channelname: "waveterm",
    runid: id,
    source: `goal of ${id}`,
    text: `text of ${id}`,
    action: "Review",
    phaseidx: 0,
    waitingsince: NOW - HOUR,
    ...over,
});
const unverified = (id: string, over: Partial<AttentionItem> = {}) =>
    item("run-unverified", id, { text: "Finished, but 1 thing was not verified.", ...over });

const blockedChunk = (label: string, blocked: Partial<EffortChunkBlocked>) =>
    ({ label, status: "blocked", blocked }) as EffortChunkSummary;
const effort = (oid: string, chunks: EffortChunkSummary[], autonomy?: EffortAutonomy) =>
    buildEffortCard({
        oref: "effort:" + oid,
        title: `initiative ${oid}`,
        status: "active",
        done: 0,
        total: chunks.length,
        updatedts: NOW,
        chunks,
        autonomy,
    } as EffortSummary);

const run = (oid: string, over: Partial<RunRow> = {}): RunRow => ({
    oref: "run:" + oid,
    oid,
    goal: `goal of ${oid}`,
    project: "C:/Users/dev/waveterm",
    status: "blocked",
    workerOrefs: [],
    mode: "orchestrator",
    ts: NOW - 2 * DAY,
    statusTs: NOW - 2 * HOUR,
    channelId: "c1",
    ...over,
});

const tray = (i: {
    attention?: AttentionItem[];
    efforts?: ReturnType<typeof effort>[];
    blockers?: BlockerRow[];
    runs?: RunRow[];
    agents?: Parameters<typeof buildAttentionQueue>[0]["agents"];
}) => {
    const efforts = i.efforts ?? [];
    return waitingTray({
        queue: buildAttentionQueue({ attention: i.attention ?? [], efforts, blockers: i.blockers, agents: i.agents }),
        runs: i.runs ?? [],
        efforts,
        projects: PROJECTS,
        now: NOW,
    });
};

describe("waitingTray", () => {
    it("groups the board's queue and counts every item, blocked runs included", () => {
        const chunks = Array.from({ length: 12 }, (_, i) =>
            blockedChunk(`chunk ${i}`, { since: NOW - (i + 58) * DAY })
        );
        const t = tray({
            attention: ["u1", "u2", "u3", "u4"].map((id) => unverified(id)),
            efforts: [effort("e1", chunks)],
            runs: [run("r1"), run("r2")],
        });
        expect(t.groups.map((g) => [g.label, g.items.length, g.ack])).toEqual([
            ["Unverified", 4, 4],
            ["Blocked runs", 2, 0],
            ["Blocked chunks", 12, 0],
        ]);
        expect(t.total).toBe(18);
        expect(t.stats).toBe("4 unverified · 2 blocked runs · 12 blocked chunks · oldest 69d");
        expect(t.oldestTs).toBe(NOW - 69 * DAY);
    });

    it("gives every other kind its own group, in the order its first row has", () => {
        const t = tray({
            attention: [
                item("run-stopped", "s1", { action: "Relaunch lead" }),
                item("dag-blocked", "f1", { retry: true, taskid: "t-1" }),
                item("dag-blocked", "b1"),
                item("ask", "a1", { key: "ask:block:b-a1" }),
                item("run-land-held", "l1"),
                item("ask", "a2"),
                unverified("u1"),
                item("workflow-scan", "w1", { oref: "workflowscan:w1" }),
                item("worker-orphan", "o1", { channelid: "", oref: "tab:o1" }),
                item("initiative-checkin", "i1", { effortoid: "e1" }),
            ],
            blockers: [{ oref: "dossier:d1", objective: "record", blockers: "x", project: null, ts: NOW - 9 * DAY }],
            efforts: [effort("e1", [blockedChunk("chunk", { since: NOW - DAY })])],
            runs: [run("r1")],
            agents: [{ id: "t-a1", name: "lead", blockId: "b-a1" }],
        });
        // a run the server lists as blocked shares the group, which moves down to the blocked chunks
        expect(t.groups.map((g) => [g.label, g.items.length])).toEqual([
            ["Stopped runs", 1],
            ["Failed", 1],
            ["Asks", 2],
            ["Held lands", 1],
            ["Unverified", 1],
            ["Workflow scans", 1],
            ["Orphaned", 1],
            ["Check-ins", 1],
            ["Blocked records", 1],
            ["Blocked runs", 2],
            ["Blocked chunks", 1],
        ]);
        expect(t.groups.map((g) => g.items[0].acts.map((a) => a.label).join(" "))).toEqual([
            // its way back and Cancel run are the shared control's (RunWayBack)
            "",
            "Retry",
            "Answer",
            "Retry land Fix with agent Dismiss",
            "Acknowledge",
            "Open",
            "Acknowledge",
            "Keep going Stop",
            "Open",
            "Open",
            "Unblock Done",
        ]);
        // one unverified run needs no acknowledge-all
        expect(t.groups.find((g) => g.id === "unverified").ack).toBe(0);
        // the second ask's agent left the roster, so its button opens the run
        expect(t.groups.find((g) => g.id === "ask").items[1].acts).toEqual([{ label: "Open", kind: "open" }]);
    });

    it("adds only the blocked orchestrator runs the server does not list", () => {
        const t = tray({
            attention: [item("dag-blocked", "listed")],
            runs: [
                run("listed"),
                run("quick", { mode: "quick" }),
                run("executing", { status: "executing" }),
                run("mine", {
                    goal: "Build C:\\Users\\dev\\waveterm\\docs\\plan.md. Then land it.\nMore.",
                    channelId: "c9",
                }),
                run("old", { statusTs: undefined, channelId: undefined, project: "C:/Users/dev/waveterm/pkg/api" }),
            ],
        });
        expect(t.groups.map((g) => g.label)).toEqual(["Blocked runs"]);
        const [listed, mine, old] = t.groups[0].items;
        expect(t.total).toBe(3);
        expect(listed).toMatchObject({ run: null, queue: { runId: "listed" } });
        expect(mine).toMatchObject({
            line: { id: "waiting:run:mine", target: { oref: "run:mine" } },
            queue: null,
            run: { oid: "mine", channelId: "c9" },
            kind: "blocked",
            title: "Build docs\\plan.md.",
            reason: "",
            where: "orchestrator · waveterm",
            age: "2h",
            acts: [{ label: "Open", kind: "open" }],
        });
        // a run stored before the state time reads by its creation
        expect(old).toMatchObject({
            run: { oid: "old", channelId: "" },
            where: "orchestrator · waveterm",
            age: "2d",
        });
    });

    it("lists a stopped run once, beside its own blocked task", () => {
        const t = tray({
            attention: [
                item("run-stopped", "r1", { text: "lead exited", why: "2 of 5 tasks done.", action: "Relaunch lead" }),
                item("dag-blocked", "r1", { retry: true, taskid: "t-1" }),
                item("run-stopped", "gone", { text: "worker exited", action: "Open" }),
            ],
            runs: [run("r1"), run("gone")],
        });
        expect(t.stats).toBe("2 stopped · 1 failed · oldest 1h");
        expect(t.groups.map((g) => [g.label, g.items.map((i) => i.acts.map((a) => a.label).join(" "))])).toEqual([
            // with no session to resume, the run's page is all the server offers
            ["Stopped runs", ["", "Open"]],
            ["Failed", ["Retry"]],
        ]);
        expect(t.groups[0].items[0]).toMatchObject({
            kind: "stopped",
            title: "lead exited",
            reason: "2 of 5 tasks done.",
        });
    });

    it("titles an unverified run by its goal and drops the server's wrapping from the reason", () => {
        const t = tray({
            attention: [
                unverified("u1", {
                    why: "Not verified: no test covers it; the GPU build. Once read, acknowledge it with `wsh runs ack u1`.",
                }),
            ],
        });
        expect(t.groups[0].items[0]).toMatchObject({
            line: { id: "waiting:run-unverified:u1" },
            kind: "unverified",
            title: "goal of u1",
            reason: "no test covers it; the GPU build",
            where: "waveterm",
            age: "1h",
        });
    });

    it.each([
        ["Build C:\\Users\\dev\\waveterm\\.superpowers\\design\\hub", "Build .superpowers\\design\\hub"],
        ["Diff c:/users/dev/waveterm/a.ts and C:/Users/dev/waveterm/b.ts", "Diff a.ts and b.ts"],
        ["Read C:\\Users\\dev\\waveterm\\vendor\\tool\\x.md", "Read x.md"],
        ["Build C:\\Users\\dev\\other\\x.md", "Build C:\\Users\\dev\\other\\x.md"],
        ["Build C:\\Users\\dev\\waveterm-old\\x.md", "Build C:\\Users\\dev\\waveterm-old\\x.md"],
        ["Build D:\\copy\\C:\\Users\\dev\\waveterm\\x.md", "Build D:\\copy\\C:\\Users\\dev\\waveterm\\x.md"],
    ])("shows a path relative to the project it lies under: %s", (source, title) => {
        expect(tray({ attention: [unverified("u1", { source })] }).groups[0].items[0].title).toBe(title);
    });

    it("reads a blocked chunk by its initiative and latest note, marked when a conductor drives it", () => {
        const latest = { ts: NOW - 5 * MIN, text: "the key arrived" };
        const t = tray({
            efforts: [
                effort("e1", [blockedChunk("mine", { since: NOW - DAY, needs: "a key", latest })], { state: "auto" }),
                effort("e2", [blockedChunk("yours", { since: NOW - HOUR, needs: "a yes" })]),
            ],
        });
        expect(t.groups[0].items).toMatchObject([
            {
                kind: "blocked chunk",
                title: "mine",
                reason: "a key",
                where: "initiative e1 · latest 5m · the key arrived",
                conductor: true,
            },
            { title: "yours", reason: "a yes", where: "initiative e2", conductor: false },
        ]);
    });

    it("is empty when nothing waits", () => {
        expect(tray({ runs: [run("r1", { status: "executing" })] })).toEqual({
            total: 0,
            stats: "",
            oldestTs: null,
            groups: [],
        });
    });
});
