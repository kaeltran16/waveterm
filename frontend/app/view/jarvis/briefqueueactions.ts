// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Waiting on you's in-place actions. The RPCs, the toast and the row opener arrive as deps, so the tests
// drive fakes.

import { queueAction, type QueueAct, type QueueRow } from "./briefingmodel";
import type { UndoOps } from "./briefmutations";
import type { BriefLine, LineTarget } from "./briefrows";
import { chunkKey } from "./briefundo";
import { openUnblock } from "./chunkunblockstore";
import { mergeNotice } from "./effortmerge";
import { LAND_STATE_LANDED } from "./petactrun";

export type QueueActionDeps = {
    rpc: {
        dagAction: (data: CommandDagActionData) => Promise<void>;
        ackRun: (data: CommandAckRunData) => Promise<void>;
        setChunkStatus: (oref: string, chunk: string, status: string, note?: string) => Promise<void>;
        setMeta: (data: CommandSetMetaData) => Promise<void>;
        landRun: (data: CommandLandRunData) => Promise<RunLand>;
        effortAuto: (data: CommandEffortAutoData) => Promise<unknown>;
        effortMerge: (data: CommandEffortMergeData) => Promise<RunLand>;
    };
    undo: Pick<UndoOps, "notify" | "error">;
    openLine: (target: LineTarget) => void;
    // opens an agent's question where it is answered (openask.ts)
    openAsk: (agentId: string) => void;
    // lands the initiative's plan on the chunk with its notes open
    openChunk: (effortOref: string, label: string) => void;
    // hides (on) or restores (off) a chunk's waiting row ahead of the snapshot (settledChunksAtom)
    settle: (key: string, on: boolean) => void;
    // starts an agent on a run's held land, or goes to the one already on it
    fixLand: (runId: string) => Promise<void>;
    // opens an initiative's report file
    openReport: (path: string) => void;
    // where a conductor starts: the cockpit's workspace and the launcher's runtime
    launch: () => { workspaceid: string; runtime: string };
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// the orphan mark pkg/agentworker writes on a worker's tab (untyped keys, hence the cast); clearing it is
// what retires the attention item
const ORPHAN_MARK_CLEARED = { "agent:orphaned": null, "agent:orphananswer": null } as MetaType;

// what a row's click opens: a blocked chunk lands on itself in its initiative's plan, an ask on its question, anything
// else on the row's target
export function openQueueRow(
    deps: Pick<QueueActionDeps, "openLine" | "openAsk" | "openChunk">,
    q: QueueRow,
    line: BriefLine
) {
    if (q.chunk != null) {
        deps.openChunk(q.chunk.effortOref, q.chunk.label);
    } else if (q.agentId != null) {
        deps.openAsk(q.agentId);
    } else if (line.target != null) {
        deps.openLine(line.target);
    }
}

// Retry acts on the exact task the server named, Unblock and Done on the row's chunk (a parked one's Unblock opens its
// initiative on the chunk's answer field instead), Retry land, Fix with agent and Dismiss on its run, an orphaned
// worker's Acknowledge on its tab, and anything else opens the row
export async function actOnQueue(
    deps: QueueActionDeps,
    q: QueueRow,
    line: BriefLine,
    act: QueueAct = queueAction(q)
): Promise<void> {
    const run = async (label: string, fn: () => Promise<void>, undo?: () => void) => {
        try {
            await fn();
            if (undo != null) {
                deps.undo.notify(label, undo);
            } else {
                deps.undo.notify(label);
            }
        } catch (e) {
            deps.undo.error(message(e));
        }
    };
    const chunk = q.chunk;
    const key = chunk != null ? chunkKey(chunk.effortOref, chunk.label) : "";
    // re-blocking writes the needs note back, so the row returns saying what it waits on (its age restarts)
    const reblock = () => {
        if (chunk != null) {
            deps.settle(key, false);
            deps.rpc
                .setChunkStatus(chunk.effortOref, chunk.label, "blocked", chunk.needs || undefined)
                .catch((e) => deps.undo.error(message(e)));
        }
    };
    const runIds = { channelid: q.channelId, runid: q.runId! };
    const name = q.source || q.title;
    const effortoid = q.initiative?.effortOid ?? "";
    const answer = (action: string, label: string) =>
        run(`${label} · ${q.title}`, () => deps.rpc.effortAuto({ effortoid, action }).then(() => {}));
    switch (act.kind) {
        case "keep-going":
            return answer("keepgoing", "Keep going");
        case "stop-initiative":
            return answer("stop", "Stopped");
        case "ack-initiative":
            return answer("ack", "Acknowledged");
        case "open-report":
            if (q.initiative?.report) {
                deps.openReport(q.initiative.report);
            } else {
                deps.undo.error(`${q.title} has no report yet`);
            }
            return;
        // a merge that holds is not a failed call: the card turns held and says why
        case "merge-initiative":
            try {
                deps.undo.notify(mergeNotice(await deps.rpc.effortMerge({ effortoid }), q.title));
            } catch (e) {
                deps.undo.error(message(e));
            }
            return;
        case "unblock-chunk":
        case "done-chunk": {
            if (chunk == null) {
                return;
            }
            const done = act.kind === "done-chunk";
            // a conductor unblocked with no answer parks the chunk again, so the initiative's tab asks for one
            if (!done && chunk.parked) {
                openUnblock(chunk.effortOref, chunk.label);
                deps.openLine({ queue: { kind: "oref", oref: chunk.effortOref } });
                return;
            }
            // the row leaves at the click; a refused write brings it back
            deps.settle(key, true);
            return run(
                `${done ? "Done" : "Unblocked"} · ${chunk.label}`,
                () =>
                    deps.rpc.setChunkStatus(chunk.effortOref, chunk.label, done ? "done" : "pending").catch((e) => {
                        deps.settle(key, false);
                        throw e;
                    }),
                reblock
            );
        }
        // a land that holds again is not a failed call: it says why, and the row stays
        case "land-run":
            try {
                const result = await deps.rpc.landRun(runIds);
                deps.undo.notify(
                    result?.state === LAND_STATE_LANDED
                        ? `Landed · ${name}`
                        : ["Still held", result?.reason].filter(Boolean).join(" · ")
                );
            } catch (e) {
                deps.undo.error(message(e));
            }
            return;
        // the launch goes to its agent, which says it started
        case "fix-land":
            try {
                await deps.fixLand(q.runId!);
            } catch (e) {
                deps.undo.error(message(e));
            }
            return;
        case "dismiss-land":
            return run(`Dismissed · ${name}`, () => deps.rpc.ackRun({ ...runIds, land: true }));
        case "retry-dag":
            return run(`Retrying ${q.taskId}`, () =>
                deps.rpc.dagAction({ channelid: q.channelId, runid: q.runId!, taskid: q.taskId, action: "retry" })
            );
        case "ack-run":
            return run(`Acknowledged · ${name}`, () => deps.rpc.ackRun(runIds));
        case "ack-orphan": {
            if (q.nav?.kind !== "oref") {
                return;
            }
            const oref = q.nav.oref;
            return run(`Acknowledged · ${name}`, () => deps.rpc.setMeta({ oref, meta: ORPHAN_MARK_CLEARED }));
        }
        default:
            openQueueRow(deps, q, line);
    }
}

// Run autonomously on an initiative row: Arc starts its conductor, which opens the kickoff
export async function startAutonomy(
    deps: Pick<QueueActionDeps, "undo" | "launch"> & { rpc: Pick<QueueActionDeps["rpc"], "effortAuto"> },
    effort: { oref: string; title: string }
): Promise<void> {
    try {
        await deps.rpc.effortAuto({
            effortoid: effort.oref.replace(/^effort:/, ""),
            action: "start",
            ...deps.launch(),
        });
        deps.undo.notify(`Kickoff started · ${effort.title}`);
    } catch (e) {
        deps.undo.error(message(e));
    }
}

// every run is acked on its own, so one refused ack leaves the rest acked and names how many failed
export async function ackAll(
    deps: Pick<QueueActionDeps, "rpc" | "undo">,
    ackable: { channelId: string; runId: string }[]
): Promise<void> {
    const results = await Promise.allSettled(
        ackable.map((r) => deps.rpc.ackRun({ channelid: r.channelId, runid: r.runId }))
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed > 0) {
        deps.undo.error(`${failed} of ${results.length} acknowledgements failed`);
    } else {
        deps.undo.notify(`Acknowledged ${results.length} unverified runs`);
    }
}
