// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { describe, expect, it, vi } from "vitest";
import type { QueueRow } from "./briefingmodel";
import { buildAttentionQueue, queueActions, type QueueAct } from "./briefingmodel";
import { ackAll, actOnQueue, openQueueRow, startAutonomy } from "./briefqueueactions";
import { queueLine, type BriefLine } from "./briefrows";
import { unblockFieldsAtom } from "./chunkunblockstore";

// briefqueueactions takes only a constant from petactrun, whose router import is most of this file's import time
vi.mock("./openref", () => ({}));

const row = (over: Partial<QueueRow>): QueueRow => ({
    key: "k",
    title: "Plan gate",
    source: "run 7",
    detail: "",
    ts: null,
    action: null,
    nav: null,
    tone: "asking",
    attrib: "",
    why: "",
    cites: [],
    wireKind: "",
    channelId: "ch1",
    runId: "r1",
    taskId: "",
    retry: false,
    ...over,
});

const line = (target: BriefLine["target"]) => ({ id: "waiting:k", target }) as BriefLine;

function fakeDeps(fail = false, land: RunLand = { state: "landed" }) {
    const rpc = () => vi.fn(() => (fail ? Promise.reject(new Error("refused")) : Promise.resolve()));
    return {
        rpc: {
            dagAction: rpc(),
            ackRun: rpc(),
            setChunkStatus: rpc(),
            setMeta: rpc(),
            landRun: vi.fn(() => (fail ? Promise.reject(new Error("refused")) : Promise.resolve(land))),
            effortAuto: rpc(),
            effortMerge: vi.fn(() => (fail ? Promise.reject(new Error("refused")) : Promise.resolve(land))),
        },
        undo: { notify: vi.fn(), error: vi.fn() },
        openLine: vi.fn(),
        openAsk: vi.fn(),
        openChunk: vi.fn(),
        settle: vi.fn(),
        fixLand: rpc(),
        openReport: vi.fn(),
        launch: () => ({ workspaceid: "ws-1", runtime: "claude" }),
    };
}

describe("actOnQueue", () => {
    it("retries the exact task the server named", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, row({ wireKind: "dag-blocked", taskId: "t2", retry: true }), line(null));
        expect(deps.rpc.dagAction).toHaveBeenCalledWith({
            channelid: "ch1",
            runid: "r1",
            taskid: "t2",
            action: "retry",
        });
    });

    it("retries a blocked task that can be retried", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, row({ wireKind: "dag-blocked", taskId: "t3", retry: true }), line(null));
        expect(deps.rpc.dagAction).toHaveBeenCalledWith(expect.objectContaining({ taskid: "t3", action: "retry" }));
        expect(deps.undo.notify).toHaveBeenCalledWith("Retrying t3");
    });

    it("acknowledges an unverified run, falling back to the title when there is no source", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, row({ wireKind: "run-unverified", source: "" }), line(null));
        expect(deps.rpc.ackRun).toHaveBeenCalledWith({ channelid: "ch1", runid: "r1" });
        expect(deps.undo.notify).toHaveBeenCalledWith("Acknowledged · Plan gate");
    });

    it("shows a refused action's message instead of a success toast", async () => {
        const deps = fakeDeps(true);
        await actOnQueue(deps, row({ wireKind: "dag-blocked", taskId: "t2", retry: true }), line(null));
        expect(deps.undo.error).toHaveBeenCalledWith("refused");
        expect(deps.undo.notify).not.toHaveBeenCalled();
    });

    it("opens the row's target for anything it cannot act on in place", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, row({ wireKind: "ask" }), line({ oref: "run:r1" }));
        expect(deps.openLine).toHaveBeenCalledWith({ oref: "run:r1" });
        expect(deps.rpc.dagAction).not.toHaveBeenCalled();
    });

    // a run's ask and a direct agent's both go to the question; only with the asker gone does a row open its target
    it.each<[string, Partial<AttentionItem>, string | null, string]>([
        ["a run's ask", { channelid: "ch1", runid: "r1" }, "t1", "Answer"],
        ["a direct agent's ask", { oref: "tab:t1" }, "t1", "Answer"],
        ["a run's ask whose agent left", { channelid: "ch1", runid: "r1", key: "ask:block:gone" }, null, "Open"],
        [
            "a run's agent at a permission prompt",
            { kind: "agent-permission", channelid: "ch1", runid: "r1", key: "permission:block:b1", oref: "tab:t1" },
            "t1",
            "Answer",
        ],
        ["a brainstorm", { kind: "brainstorm", key: "brainstorm:t1:1", oref: "brainstorm:tally" }, null, "Open"],
    ])("answers %s, from its button and from the row", async (_, over, agentId, label) => {
        const q = buildAttentionQueue({
            attention: [
                {
                    kind: "ask",
                    key: "ask:block:b1",
                    source: "N1 box upgrade",
                    text: "Which line wins?",
                    action: "Answer",
                    phaseidx: 0,
                    waitingsince: 0,
                    ...over,
                },
            ],
            efforts: [],
            agents: [{ id: "t1", name: "lead", blockId: "b1" }],
        })[0]!;
        const acts = queueActions(q);
        expect(acts.map((a) => a.label)).toEqual([label]);
        const byButton = fakeDeps();
        await actOnQueue(byButton, q, queueLine(q, 0), acts[0]);
        const byRow = fakeDeps();
        openQueueRow(byRow, q, queueLine(q, 0));
        for (const deps of [byButton, byRow]) {
            expect(deps.openAsk.mock.calls).toEqual(agentId != null ? [[agentId]] : []);
            expect(deps.openLine).toHaveBeenCalledTimes(agentId != null ? 0 : 1);
        }
    });

    it("opens a channel-less agent ask on its tab when the roster holds no block for it", async () => {
        const deps = fakeDeps();
        const q = buildAttentionQueue({
            attention: [
                {
                    kind: "ask",
                    key: "ask:t1",
                    source: "agent",
                    text: "Which tenant goes first?",
                    action: "Answer",
                    phaseidx: 0,
                    waitingsince: 0,
                    oref: "tab:t1",
                },
            ],
            efforts: [],
            agents: [{ id: "t1", name: "calc helper" }],
        })[0]!;
        const acts = queueActions(q);
        expect(acts).toEqual([{ label: "Answer", kind: "open" }]);
        await actOnQueue(deps, q, queueLine(q, 0), acts[0]);
        expect(deps.openLine).toHaveBeenCalledWith({ queue: { kind: "oref", oref: "tab:t1" } });
    });

    it("does nothing for a row with no target and no in-place action", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, row({ wireKind: "ask" }), line(null));
        expect(deps.openLine).not.toHaveBeenCalled();
    });
});

describe("a blocked chunk's row", () => {
    const chunk = { effortOref: "effort:e1", label: "S6 soak", needs: "needs: a DEV soak" };
    const blocked = row({ wireKind: "chunk-blocked", channelId: "", runId: null, chunk });
    const act = (kind: QueueAct["kind"]) => queueActions(blocked).find((a) => a.kind === kind)!;
    const key = "chunk:effort:e1:S6 soak";

    it("offers Unblock and Done in place of Open", () => {
        expect(queueActions(blocked).map((a) => a.label)).toEqual(["Unblock", "Done"]);
        const ask = row({ wireKind: "ask", nav: { kind: "channel", channelId: "ch1", runId: "r1" } });
        expect(queueActions(ask).map((a) => a.label)).toEqual(["Open"]);
    });

    it("unblocks to pending, and its undo blocks it again with what it needs", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, blocked, line(null), act("unblock-chunk"));
        expect(deps.rpc.setChunkStatus).toHaveBeenCalledWith("effort:e1", "S6 soak", "pending");
        const [text, undo] = deps.undo.notify.mock.calls[0] as unknown as [string, () => void];
        expect(text).toBe("Unblocked · S6 soak");
        undo();
        expect(deps.rpc.setChunkStatus).toHaveBeenLastCalledWith(
            "effort:e1",
            "S6 soak",
            "blocked",
            "needs: a DEV soak"
        );
    });

    // decision 16: the tab's field is the one place that takes the answer
    it("a parked chunk's Unblock opens its initiative on the open answer field and writes nothing; Done still writes", async () => {
        const parked = row({ ...blocked, chunk: { ...chunk, parked: true } });
        const deps = fakeDeps();
        await actOnQueue(deps, parked, line(null), act("unblock-chunk"));
        expect(deps.openLine).toHaveBeenCalledWith({ queue: { kind: "oref", oref: "effort:e1" } });
        expect([...globalStore.get(unblockFieldsAtom).keys()]).toEqual([key]);
        expect(deps.rpc.setChunkStatus).not.toHaveBeenCalled();
        expect(deps.settle).not.toHaveBeenCalled();
        await actOnQueue(deps, parked, line(null), act("done-chunk"));
        expect(deps.rpc.setChunkStatus).toHaveBeenCalledWith("effort:e1", "S6 soak", "done");
    });

    it("marks done", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, blocked, line(null), act("done-chunk"));
        expect(deps.rpc.setChunkStatus).toHaveBeenCalledWith("effort:e1", "S6 soak", "done");
        expect(deps.undo.notify).toHaveBeenCalledWith("Done · S6 soak", expect.any(Function));
    });

    it("shows a refused write instead of a success toast", async () => {
        const deps = fakeDeps(true);
        await actOnQueue(deps, blocked, line(null), act("done-chunk"));
        expect(deps.undo.error).toHaveBeenCalledWith("refused");
        expect(deps.undo.notify).not.toHaveBeenCalled();
    });

    // F14: the row and the initiative's count leave at the click, not on the next reload
    it("settles the chunk before the write goes out", async () => {
        for (const kind of ["unblock-chunk", "done-chunk"] as const) {
            const deps = fakeDeps();
            let settledAtWrite: unknown[][] = [];
            deps.rpc.setChunkStatus.mockImplementation(() => {
                settledAtWrite = [...deps.settle.mock.calls];
                return Promise.resolve();
            });
            await actOnQueue(deps, blocked, line(null), act(kind));
            expect(settledAtWrite).toEqual([[key, true]]);
            expect(deps.settle.mock.calls).toEqual([[key, true]]);
            expect(deps.undo.error).not.toHaveBeenCalled();
        }
    });

    it("brings the row back when the write is refused", async () => {
        const deps = fakeDeps(true);
        await actOnQueue(deps, blocked, line(null), act("unblock-chunk"));
        expect(deps.settle.mock.calls).toEqual([
            [key, true],
            [key, false],
        ]);
    });

    it("brings the row back on the re-block undo", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, blocked, line(null), act("unblock-chunk"));
        const [, undo] = deps.undo.notify.mock.calls[0] as unknown as [string, () => void];
        undo();
        expect(deps.settle).toHaveBeenLastCalledWith(key, false);
    });

    it("opens on the chunk itself, not the initiative's top", () => {
        const deps = fakeDeps();
        openQueueRow(deps, blocked, line({ queue: { kind: "oref", oref: "effort:e1" } }));
        expect(deps.openChunk).toHaveBeenCalledWith("effort:e1", "S6 soak");
        expect(deps.openLine).not.toHaveBeenCalled();
    });
});

// F8: the queue lands and dismisses a held land the way the pet does
describe("a held land's row", () => {
    const held = row({
        wireKind: "run-land-held",
        source: "the ask bridge",
        nav: { kind: "channel", channelId: "ch1", runId: "r1" },
    });
    const act = (kind: QueueAct["kind"]) => queueActions(held).find((a) => a.kind === kind)!;

    it("Retry land toasts Landed when the land lands", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, held, line(null), act("land-run"));
        expect(deps.rpc.landRun).toHaveBeenCalledWith({ channelid: "ch1", runid: "r1" });
        expect(deps.undo.notify).toHaveBeenCalledWith("Landed · the ask bridge");
        expect(deps.undo.error).not.toHaveBeenCalled();
    });

    it("a land that holds again notifies, not errors", async () => {
        const deps = fakeDeps(false, { state: "held", reason: "the merge conflicts with main" });
        await actOnQueue(deps, held, line(null), act("land-run"));
        expect(deps.undo.notify).toHaveBeenCalledWith("Still held · the merge conflicts with main");
        expect(deps.undo.error).not.toHaveBeenCalled();
    });

    it("a refused Retry land reports through undo.error", async () => {
        const deps = fakeDeps(true);
        await actOnQueue(deps, held, line(null), act("land-run"));
        expect(deps.undo.error).toHaveBeenCalledWith("refused");
        expect(deps.undo.notify).not.toHaveBeenCalled();
    });

    it("Fix with agent starts on the row's run, and a refused start reports through undo.error", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, held, line(null), act("fix-land"));
        expect(deps.fixLand).toHaveBeenCalledWith("r1");
        const refused = fakeDeps(true);
        await actOnQueue(refused, held, line(null), act("fix-land"));
        expect(refused.undo.error).toHaveBeenCalledWith("refused");
    });

    it("Dismiss acks with land: true", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, held, line(null), act("dismiss-land"));
        expect(deps.rpc.ackRun).toHaveBeenCalledWith({ channelid: "ch1", runid: "r1", land: true });
        expect(deps.undo.notify).toHaveBeenCalledWith("Dismissed · the ask bridge");
    });

    it("a refused Dismiss reports through undo.error", async () => {
        const deps = fakeDeps(true);
        await actOnQueue(deps, held, line(null), act("dismiss-land"));
        expect(deps.undo.error).toHaveBeenCalledWith("refused");
        expect(deps.undo.notify).not.toHaveBeenCalled();
    });
});

describe("an orphaned worker's row", () => {
    const orphan = row({
        wireKind: "worker-orphan",
        source: "fix login",
        channelId: "",
        runId: null,
        nav: { kind: "oref", oref: "tab:t9" },
    });
    const [ack] = queueActions(orphan);

    it("Acknowledge clears the orphan mark on the worker's tab", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, orphan, line(null), ack);
        expect(deps.rpc.setMeta).toHaveBeenCalledWith({
            oref: "tab:t9",
            meta: { "agent:orphaned": null, "agent:orphananswer": null },
        });
        expect(deps.undo.notify).toHaveBeenCalledWith("Acknowledged · fix login");
        expect(deps.rpc.ackRun).not.toHaveBeenCalled();
    });

    it("a refused Acknowledge reports through undo.error", async () => {
        const deps = fakeDeps(true);
        await actOnQueue(deps, orphan, line(null), ack);
        expect(deps.undo.error).toHaveBeenCalledWith("refused");
        expect(deps.undo.notify).not.toHaveBeenCalled();
    });
});

describe("an initiative card's row", () => {
    const REPORT = "C:/vault/efforts/e-9-report.md";
    const card = (wireKind: string, report = REPORT) =>
        row({
            wireKind,
            title: "Consumer lag alerts",
            channelId: "",
            runId: null,
            nav: { kind: "effort", oref: "effort:e-9" },
            initiative: { effortOid: "e-9", report },
        });
    const act = (kind: QueueAct["kind"]) => ({ label: "Open", kind }) as QueueAct;

    it.each([
        ["keep-going", "keepgoing", "Keep going · Consumer lag alerts"],
        ["stop-initiative", "stop", "Stopped · Consumer lag alerts"],
        ["ack-initiative", "ack", "Acknowledged · Consumer lag alerts"],
    ] as const)("%s sends the %s action and says so", async (kind, action, toast) => {
        const deps = fakeDeps();
        await actOnQueue(deps, card("initiative-checkin"), line(null), act(kind));
        expect(deps.rpc.effortAuto).toHaveBeenCalledWith({ effortoid: "e-9", action });
        expect(deps.undo.notify).toHaveBeenCalledWith(toast);
    });

    it("a refused answer reports through undo.error", async () => {
        const deps = fakeDeps(true);
        await actOnQueue(deps, card("initiative-checkin"), line(null), act("keep-going"));
        expect(deps.undo.error).toHaveBeenCalledWith("refused");
        expect(deps.undo.notify).not.toHaveBeenCalled();
    });

    it("Merge lands the branch and says Merged", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, card("initiative-review"), line(null), act("merge-initiative"));
        expect(deps.rpc.effortMerge).toHaveBeenCalledWith({ effortoid: "e-9" });
        expect(deps.undo.notify).toHaveBeenCalledWith("Merged · Consumer lag alerts");
    });

    it("a merge that holds notifies its reason, not an error", async () => {
        const deps = fakeDeps(false, { state: "held", reason: "Verify failed on the merged result" });
        await actOnQueue(deps, card("initiative-held"), line(null), act("merge-initiative"));
        expect(deps.undo.notify).toHaveBeenCalledWith("Merge held · Verify failed on the merged result");
        expect(deps.undo.error).not.toHaveBeenCalled();
    });

    it("a refused merge reports through undo.error", async () => {
        const deps = fakeDeps(true);
        await actOnQueue(deps, card("initiative-review"), line(null), act("merge-initiative"));
        expect(deps.undo.error).toHaveBeenCalledWith("refused");
    });

    it("Report opens the report file, and says so when there is none", async () => {
        const deps = fakeDeps();
        await actOnQueue(deps, card("initiative-done"), line(null), act("open-report"));
        expect(deps.openReport).toHaveBeenCalledWith(REPORT);
        const none = fakeDeps();
        await actOnQueue(none, card("initiative-done", ""), line(null), act("open-report"));
        expect(none.openReport).not.toHaveBeenCalled();
        expect(none.undo.error).toHaveBeenCalledWith("Consumer lag alerts has no report yet");
    });
});

describe("startAutonomy", () => {
    const effort = { oref: "effort:e-3", title: "Cockpit polish" };

    it("starts the mode in the cockpit's workspace with the launcher's runtime", async () => {
        const deps = fakeDeps();
        await startAutonomy(deps, effort);
        expect(deps.rpc.effortAuto).toHaveBeenCalledWith({
            effortoid: "e-3",
            action: "start",
            workspaceid: "ws-1",
            runtime: "claude",
        });
        expect(deps.undo.notify).toHaveBeenCalledWith("Kickoff started · Cockpit polish");
    });

    it("reports a refused start through undo.error", async () => {
        const deps = fakeDeps(true);
        await startAutonomy(deps, effort);
        expect(deps.undo.error).toHaveBeenCalledWith("refused");
        expect(deps.undo.notify).not.toHaveBeenCalled();
    });
});

describe("ackAll", () => {
    const runs = [
        { channelId: "a", runId: "1" },
        { channelId: "b", runId: "2" },
    ];

    it("acks every run and says how many", async () => {
        const deps = fakeDeps();
        await ackAll(deps, runs);
        expect(deps.rpc.ackRun).toHaveBeenCalledTimes(2);
        expect(deps.rpc.ackRun).toHaveBeenCalledWith({ channelid: "b", runid: "2" });
        expect(deps.undo.notify).toHaveBeenCalledWith("Acknowledged 2 unverified runs");
    });

    it("keeps acking past a refusal and names how many failed", async () => {
        const deps = fakeDeps();
        deps.rpc.ackRun.mockImplementationOnce(() => Promise.reject(new Error("no")));
        await ackAll(deps, runs);
        expect(deps.rpc.ackRun).toHaveBeenCalledTimes(2);
        expect(deps.undo.error).toHaveBeenCalledWith("1 of 2 acknowledgements failed");
        expect(deps.undo.notify).not.toHaveBeenCalled();
    });
});
