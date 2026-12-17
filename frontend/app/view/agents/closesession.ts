// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: the words of the dialog that closes a session, and what a conductor's close takes with it.

import { waitsText, type InitiativeWait } from "@/app/view/jarvis/initiativewaits";
import type { AgentVM } from "./agentsviewmodel";
import { runAgentsOf, type Lineage } from "./runlineage";
import { runComplete } from "./runmodel";
import { eventTime } from "./sessionstime";

export interface CloseSessionInput {
    isLead: boolean;
    runFinished: boolean;
    // the run's tabs in the roster, the lead's own included
    runTabCount: number;
    runTitle: string;
    name: string;
    isTerminal?: boolean;
}

// the server's answer to what the close does to the initiative, or why there is none
export type CloseCheck = CommandConductorCloseCheckRtnData | { error: string };

export interface ConductorClose {
    check: CloseCheck;
    // closes with it
    finished: FinishedWork;
    // what brings a conductor back: a start refused for this resource, the live work, the next wake
    gate: string | null;
    waits: InitiativeWait[];
    wake: number | null;
    now: number;
}

export interface CloseSessionCopy {
    title: string;
    message: string;
    confirmLabel: string;
    // a close of live work; finished work stays in Hub History, so its close is a plain confirm
    destructive: boolean;
}

export const KEPT_IN_HISTORY = "The run, its report and its diff stay in Hub History.";
const UNDONE = "This can't be undone.";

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

const STAYS: Record<string, string> = {
    paused: "The initiative stays paused.",
    checkin: "Your answer to the check-in opens a conductor again.",
};
const STAYS_FINISHED = "The initiative is finished and keeps its report.";

function runsOnLine(state: string, { gate, waits, wake, now }: ConductorClose): string {
    if (state === "stopped") {
        // wakes fire only in auto, so after a stop only live work can bring one
        const back =
            waits.length > 0
                ? `Arc opens a conductor for its report after ${waitsText(waits)}.`
                : "Nothing is due to open a conductor for its report. Reopen it from the initiative.";
        return `The initiative stays stopped. ${back}`;
    }
    const again = "The initiative keeps running. Arc opens a conductor again";
    if (state === "usage") {
        return `${again} when the usage limit resets.`;
    }
    if (gate != null) {
        return `${again} once there is ${gate} for what it asked to start.`;
    }
    if (waits.length > 0) {
        return `${again} for ${waitsText(waits)}.`;
    }
    if (wake != null) {
        return `${again} at its next wake, ${eventTime(wake, now)}.`;
    }
    return "The initiative keeps running, with nothing due to bring a conductor back. Reopen it from the initiative.";
}

function outcomeLine(c: ConductorClose): string {
    if ("error" in c.check) {
        return `Arc could not tell what this does to the initiative: ${c.check.error}.`;
    }
    const { outcome, state } = c.check;
    if (outcome === "runs-on") {
        return runsOnLine(state, c);
    }
    if (outcome === "pauses") {
        return state === "kickoff"
            ? "Closing it pauses the kickoff. Resume brings this talk back."
            : "It is at work, so closing it pauses the initiative. Resume continues it.";
    }
    return STAYS[state] ?? STAYS_FINISHED;
}

/** Pure: a tab that is no initiative's conductor, as the server has it. */
export const conductsNothing = (check: CloseCheck) => "outcome" in check && check.outcome === "none";

const agentCopy = (name: string): CloseSessionCopy => ({
    title: "Close agent",
    message: `End the session for "${name}"? This stops the agent and can't be undone.`,
    confirmLabel: "Close agent",
    destructive: true,
});

/** Pure: a conductor's dialog says what the close does to its initiative; one that conducts nothing is an agent. */
export function closeConductorCopy(name: string, c: ConductorClose): CloseSessionCopy {
    if (conductsNothing(c.check)) {
        return agentCopy(name);
    }
    const work = [...counted(c.finished.runs, "run"), ...counted(c.finished.workers.length, "agent")];
    const closes = work.length > 0 ? ` and close its ${work.join(" and ")}` : "";
    // the line of an initiative that runs on says so itself
    const runsOn = "outcome" in c.check && c.check.outcome === "runs-on";
    const others = c.waits.length > 0 && !runsOn ? " Runs and agents still working keep going." : "";
    return {
        title: "Close conductor",
        message: `End the session for "${name}"${closes}? ${outcomeLine(c)}${others}`,
        confirmLabel: "Close conductor",
        destructive: true,
    };
}

/** Pure: a lead whose run holds other tabs is offered the whole run; a finished run's last open lead says that
 *  closing it closes the run; anything else closes one agent or terminal. */
export function closeSessionCopy(input: CloseSessionInput): CloseSessionCopy {
    const { isLead, runFinished, runTabCount, runTitle, name } = input;
    if (isLead && runTabCount > 1) {
        const others = runTabCount - 1;
        const sessions = others === 1 ? "1 other open session" : `${others} other open sessions`;
        return {
            title: "Close lead",
            message: `"${name}" leads a run with ${sessions}. Close the whole run, or only the lead and leave its workers running? ${runFinished ? KEPT_IN_HISTORY : UNDONE}`,
            confirmLabel: "Close run",
            destructive: !runFinished,
        };
    }
    if (isLead && runFinished && runTabCount === 1) {
        return {
            title: "Close run",
            message: `"${runTitle}" has finished and its lead is its last open session. Close it? ${KEPT_IN_HISTORY}`,
            confirmLabel: "Close run",
            destructive: false,
        };
    }
    if (input.isTerminal) {
        return {
            title: "Close terminal",
            message: `Close the terminal "${name}"? This ends its shell and can't be undone.`,
            confirmLabel: "Close terminal",
            destructive: true,
        };
    }
    return agentCopy(name);
}

// the dialog names the command, not the whole script it may be
const JOB_COMMAND_MAX = 40;

function jobCommand(command: string): string {
    const line = command.split("\n", 1)[0];
    return line.length > JOB_COMMAND_MAX ? `${line.slice(0, JOB_COMMAND_MAX).trimEnd()}…` : line;
}

/** Pure: a tab's jobs outlive its close, so its dialog names the live ones it started (`wsh job start` from that
 *  tab: its tabid, never a parent's). Its owned jobs (`wsh job run`) stop with it, so they are left out. */
export function withLiveJobs(
    copy: CloseSessionCopy,
    tabId: string,
    jobs: readonly Pick<Job, "tabid" | "command" | "end" | "owned">[]
): CloseSessionCopy {
    const live = jobs.filter((j) => j.tabid === tabId && !j.end && !j.owned);
    if (live.length === 0) {
        return copy;
    }
    const first = `"${jobCommand(live[0].command)}"`;
    const line =
        live.length === 1
            ? `Its job ${first} keeps running.`
            : `Its jobs ${first} and ${live.length - 1} more keep running.`;
    return { ...copy, message: `${copy.message} ${line}` };
}
