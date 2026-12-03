// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: the words of the dialog that closes a session, and what a conductor's close takes with it.

import type { AgentVM } from "./agentsviewmodel";
import { runAgentsOf, type Lineage } from "./runlineage";
import { runComplete } from "./runmodel";

export interface CloseSessionInput {
    isLead: boolean;
    runFinished: boolean;
    // the run's tabs in the roster, the lead's own included
    runTabCount: number;
    runTitle: string;
    name: string;
    isTerminal?: boolean;
    // set for a conductor: the finished work that closes with it
    finished?: FinishedWork;
}

export interface CloseSessionCopy {
    title: string;
    message: string;
    confirmLabel: string;
}

export interface FinishedWork {
    runs: number;
    runTabIds: string[];
    // each before the worker that started it, since a worker with worker tabs of its own does not close
    workers: { id: string; parentBlockId: string }[];
}

/** Pure: what a conductor dispatched that is over: its initiative's landed and cancelled runs, and its stopped workers.
 *  A run or worker still going is left out, and so is a run whose land is held. */
export function finishedWorkOf(
    lineage: Lineage,
    agents: Pick<AgentVM, "id" | "blockId" | "parentTabId" | "stopped">[],
    conductorId: string,
    effortOid: string
): FinishedWork {
    const runs = Object.values(lineage.runs).filter(
        (r) => r.conductorEffort === effortOid && (runComplete(r) || r.status === "cancelled")
    );
    const workersUnder = (parentId: string): FinishedWork["workers"] => {
        const parentBlockId = agents.find((a) => a.id === parentId)?.blockId;
        return agents
            .filter((a) => a.parentTabId === parentId)
            .flatMap((a) => [
                ...workersUnder(a.id),
                ...(a.stopped && parentBlockId ? [{ id: a.id, parentBlockId }] : []),
            ]);
    };
    return {
        runs: runs.length,
        runTabIds: runs.flatMap((r) => runAgentsOf(lineage, agents, r.runId).map((a) => a.id)),
        workers: workersUnder(conductorId),
    };
}

const counted = (n: number, noun: string) => (n === 0 ? [] : [`${n} finished ${noun}${n === 1 ? "" : "s"}`]);

/** Pure: a lead whose run holds other tabs is offered the whole run; a finished run's last open lead says that
 *  closing it closes the run; anything else closes one agent or terminal. */
export function closeSessionCopy(input: CloseSessionInput): CloseSessionCopy {
    const { isLead, runFinished, runTabCount, runTitle, name } = input;
    if (isLead && runTabCount > 1) {
        const others = runTabCount - 1;
        const sessions = others === 1 ? "1 other open session" : `${others} other open sessions`;
        return {
            title: "Close lead",
            message: `"${name}" leads a run with ${sessions}. Close the whole run, or only the lead and leave its workers running? This can't be undone.`,
            confirmLabel: "Close run",
        };
    }
    if (isLead && runFinished && runTabCount === 1) {
        return {
            title: "Close run",
            message: `"${runTitle}" has finished and its lead is its last open session. Close it? This can't be undone.`,
            confirmLabel: "Close run",
        };
    }
    if (input.isTerminal) {
        return {
            title: "Close terminal",
            message: `Close the terminal "${name}"? This ends its shell and can't be undone.`,
            confirmLabel: "Close terminal",
        };
    }
    if (input.finished) {
        const work = [...counted(input.finished.runs, "run"), ...counted(input.finished.workers.length, "agent")];
        const closes = work.length > 0 ? ` and close its ${work.join(" and ")}` : "";
        return {
            title: "Close conductor",
            message: `End the session for "${name}"${closes}? Runs and agents still working keep going. This can't be undone.`,
            confirmLabel: "Close conductor",
        };
    }
    return {
        title: "Close agent",
        message: `End the session for "${name}"? This stops the agent and can't be undone.`,
        confirmLabel: "Close agent",
    };
}
