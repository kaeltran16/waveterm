// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The project Overview's Now region (projectnow.tsx), pure: what runs in the project right now, and what
// finished there since the Overview last showed it. An agent or a run that asks is listed too, saying so: it is
// live, and the region must not read "Nothing runs" over it.

import { projectOf, type AgentVM } from "./agentsviewmodel";
import { mergeRailEvents, runRailEvents, scopeRailRows, splitUnread, type RailEvent } from "./cockpitevents";
import { leadAgentOf, runProgress, type Lineage, type RunInfo } from "./runlineage";
import type { Standings } from "./sessionsarchivestore";
import { runUnfinished, STANDING_WORDS } from "./statuswords";

export type RunningRow = {
    kind: "agent" | "run" | "terminal";
    id: string;
    name: string;
    line: string;
    since: number;
    asks?: boolean;
};

export type FinishedRow = { id: string; kind: "agent" | "run"; name: string; line: string; ts: number };

// a terminal and the command its shell reports running (null at its prompt), with when that was first seen
export type TerminalRead = { vm: AgentVM; command: string | null; since?: number };

const oldestFirst = (x: RunningRow, y: RunningRow) => x.since - y.since;

function runMemberOf(lineage: Lineage, agentId: string, runId: string): boolean {
    const role = lineage.roles[agentId];
    if (role == null) {
        return false;
    }
    return role.kind === "lead" ? role.runId === runId : role.leadRunId === runId;
}

type RunNow = { run: RunInfo; atWork: number; asker?: "lead" | "worker" };

function runRow({ run, atWork, asker }: RunNow, now: number): RunningRow {
    const { done, total } = runProgress(run.dag);
    const line = [
        asker != null && `${asker} asks`,
        atWork > 0 && `${atWork} at work`,
        total > 0 && `${done}/${total} tasks`,
    ];
    return {
        kind: "run",
        id: run.runId,
        name: run.title,
        line: line.filter(Boolean).join(" · "),
        since: run.dag?.createdts ?? now,
        ...(asker != null ? { asks: true } : {}),
    };
}

function agentRow(a: AgentVM, asks: boolean, now: number): RunningRow {
    const row = { kind: "agent" as const, id: a.id, name: a.name };
    const doing = a.activity || a.task;
    if (!asks) {
        return { ...row, line: doing, since: now - (a.activeMs ?? 0) };
    }
    const about = a.ask?.questions?.[0]?.question || doing;
    return {
        ...row,
        line: [STANDING_WORDS.asking.text, about].filter(Boolean).join(" · "),
        since: now - (a.blockedMs ?? 0),
        asks: true,
    };
}

/** Pure: the project's live work. Plain agents at work or asking, then runs with a member at work or asking, then
 *  terminals running a command, each oldest first. A run's members show only under its row. */
export function runningRows(
    agents: AgentVM[],
    terminals: TerminalRead[],
    lineage: Lineage,
    project: string,
    now: number,
    standings: Standings = {}
): RunningRow[] {
    // a conductor at a check-in asks while its own state is idle
    const asks = (a: AgentVM) => a.state === "asking" || standings[a.id] === "asking";
    const plain = agents
        .filter((a) => lineage.roles[a.id] == null && projectOf(a) === project && (a.state === "working" || asks(a)))
        .map((a) => agentRow(a, asks(a), now));
    // a run is in the project its lead works in, as in the rail; its checkout's folder name only without one
    const runProject = (r: RunInfo) => {
        const lead = leadAgentOf(lineage, agents, r.runId);
        return lead ? projectOf(lead) : r.project;
    };
    const runs = Object.values(lineage.runs)
        .filter((r) => runProject(r) === project && runUnfinished(r))
        .map((run): RunNow => {
            const members = agents.filter((a) => runMemberOf(lineage, a.id, run.runId));
            const asking = members.filter(asks);
            const leadAsks = asking.some((a) => lineage.roles[a.id].kind === "lead");
            return {
                run,
                atWork: members.filter((a) => a.state === "working" && !asks(a)).length,
                asker: leadAsks ? "lead" : asking.length > 0 ? "worker" : undefined,
            };
        })
        .filter(({ atWork, asker }) => atWork > 0 || asker != null)
        .map((r) => runRow(r, now));
    const terms = terminals
        .filter((t) => t.command != null && projectOf(t.vm) === project)
        .map<RunningRow>((t) => ({
            kind: "terminal",
            id: t.vm.id,
            name: t.vm.name,
            line: t.command,
            since: t.since ?? now,
        }));
    return [...plain.sort(oldestFirst), ...runs.sort(oldestFirst), ...terms.sort(oldestFirst)];
}

const FINISH_KINDS = new Set(["finished", "landed"]);

/** Pure: the project's finishes and lands after its read stamp, newest per agent or run, newest first.
 *  A run's event belongs to the project its lead works in, as in the rail. */
export function finishedRows(input: {
    agentEvents: RailEvent[];
    runEvents: Record<string, RunEvent[]>;
    seenTs: number;
    project: string;
    agents: AgentVM[];
    lineage: Lineage;
}): FinishedRow[] {
    const { agentEvents, runEvents, seenTs, project, agents, lineage } = input;
    const runLists = Object.entries(runEvents).flatMap(([runId, events]) => {
        const run = lineage.runs[runId];
        return run ? [runRailEvents(run, events, leadAgentOf(lineage, agents, runId)?.id)] : [];
    });
    // unbounded: the rail's cap must not drop a project's finish behind other projects' events
    const merged = mergeRailEvents([agentEvents, ...runLists], Infinity);
    const { fresh } = splitUnread(scopeRailRows(merged, agents, lineage, project), seenTs);
    const seen = new Set<string>();
    const rows: FinishedRow[] = [];
    for (const e of fresh) {
        const id = e.group ?? e.focusId;
        if (!FINISH_KINDS.has(e.kind) || id == null || seen.has(id)) {
            continue;
        }
        seen.add(id);
        rows.push({ id, kind: e.group != null ? "run" : "agent", name: e.who, line: e.text, ts: e.ts });
    }
    return rows;
}

/** Pure: the Overview's read stamps once it showed `project`'s finishes up to `ts`. A stamp never moves back, and
 *  only registered projects keep one, so a removed project's stamp does not outlive it. */
export function stampSeen(
    seen: Record<string, number>,
    project: string,
    ts: number,
    registered: ReadonlySet<string>
): Record<string, number> {
    const next = Object.fromEntries(Object.entries(seen).filter(([p]) => registered.has(p)));
    if (registered.has(project)) {
        next[project] = Math.max(next[project] ?? 0, ts);
    }
    return next;
}

/** Pure: nothing runs and nothing finished unread, so the region collapses to one "Now". */
export function isQuiet(running: RunningRow[], finished: FinishedRow[]): boolean {
    return running.length === 0 && finished.length === 0;
}
