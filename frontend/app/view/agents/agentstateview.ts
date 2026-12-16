// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The one place an agent's state reads as words: the header pill and the rail's Session line both render it.

import { agentRunDone, type AgentVM } from "./agentsviewmodel";
import { stageOutcome } from "./agenttreemodel";
import { isEndedWorkerId, type Lineage } from "./runlineage";
import type { StoppedAgent } from "./runstopped";
import { STANDING_WORDS, taskEndWord, type AgentStanding, type WordTone } from "./statuswords";

type StateWord = { text: string; tone: WordTone };

export const STATE_TONE_COLOR: Record<WordTone, string> = {
    success: "var(--color-success)",
    error: "var(--color-error)",
    warning: "var(--color-warning)",
    working: "var(--color-working)",
    muted: "var(--color-muted)",
};

const MS_PER_MINUTE = 60_000;
const DONE: StateWord = { text: "done", tone: "success" };
const FAILED: StateWord = { text: "failed", tone: "error" };

export interface StateViewInput {
    agent: Pick<AgentVM, "kind" | "startError" | "stopped">;
    // standingsAtomFor's: what the agent does now
    standing: AgentStanding;
    // what an ended session came to (agentEndWord)
    end: StateWord | null;
    runDone: boolean;
    silentMs: number | null;
    // the agent's own run, when the agent stopped with it unfinished
    runStopped: StoppedAgent | null;
}

/** Pure: who stopped and whether it is yours to bring back, as a tree row, the header pill and the Session line say it. */
export function stoppedView(stopped: StoppedAgent): StateWord {
    return stopped.returning
        ? { text: `${stopped.word} · restarting`, tone: "muted" }
        : { text: stopped.word, tone: "warning" };
}

/** Pure: what an ended session came to: a task's worker reads as its task, a run's reviewer or verifier as failed
 *  when its verdict failed and done otherwise, as the stage's fold reads it. Null for a live one. */
export function agentEndWord(agent: Pick<AgentVM, "id" | "runId">, lineage: Lineage): StateWord | null {
    if (!isEndedWorkerId(agent.id)) {
        return null;
    }
    const role = lineage.roles[agent.id];
    const run = role != null && role.kind !== "lead" ? lineage.runs[role.leadRunId] : undefined;
    if (role?.kind === "worker") {
        const task = run?.dag?.tasks?.find((t) => t.id === role.taskId);
        return task != null ? taskEndWord(task) : DONE;
    }
    if (role?.kind === "stage" && run != null && stageOutcome(run, role.stageRole, agent.runId) === "failed") {
        return FAILED;
    }
    return DONE;
}

/** Pure: the state text and tone an agent reads as, or null for a plain terminal, which has no state. */
export function agentStateView(input: StateViewInput): StateWord | null {
    const { agent, standing, end, runDone, silentMs, runStopped } = input;
    if (agent.kind === "terminal") {
        return null;
    }
    if (end != null) {
        return end;
    }
    if (runDone) {
        return DONE;
    }
    if (agent.startError != null) {
        return { text: "failed to start", tone: "error" };
    }
    // an open question is still yours to answer, and a dead agent's is cleared with its process
    if (runStopped != null && standing !== "asking") {
        return stoppedView(runStopped);
    }
    // a stopped worker has no process, so it is neither quiet nor watching
    if (agent.stopped) {
        return { text: "stopped", tone: "muted" };
    }
    if (silentMs != null) {
        return { text: `quiet ${Math.floor(silentMs / MS_PER_MINUTE)}m`, tone: "warning" };
    }
    return STANDING_WORDS[standing];
}

/** Pure: the word an agent is listed under in a picker: its standing, or done once its quick run is. */
export function standingLabel(agent: Pick<AgentVM, "state" | "runDone">, standing: AgentStanding): string {
    return agentRunDone(agent, standing === "watching") ? DONE.text : STANDING_WORDS[standing].text;
}
