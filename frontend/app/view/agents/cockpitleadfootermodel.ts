// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: the one line a run lead's Cockpit footer draws under its bar (cockpitleadfooter.tsx): the running tasks and
// where the run stands, what waits on you, that the lead (or a quick run's worker) stopped, or the task a pointer is on.

import { formatElapsed } from "@/app/view/orchestrate/dagdigest";
import { runLineFace, runStage, runWorkers, stoppedTitle, type RunWait } from "./cockpitsessionmodel";
import { plural } from "./cockpitsurfacemodel";
import { runProgress } from "./runlineage";
import { runStopped } from "./runstopped";
import { taskRows, taskRunMs } from "./workspaceruntabmodel";

export interface LeadLineInput {
    run: Run;
    dag: TaskGroup | undefined;
    digest: DagStatusDigest | undefined;
    wait: RunWait | null;
}

// "Task 4 of 12 · 7 workers": n is the part that rolls as tasks merge
export interface LeadCount {
    before: string;
    n: number;
    after: string;
}

export interface LeadLine {
    text: string;
    // after the text: a pointed task's state and time
    detail: string;
    // the text is a wait on you, drawn in the waiting color
    yours: boolean;
    // none before a plan, or where the way back needs its room
    count: LeadCount | null;
}

// the running tasks a line names, wide and narrow; the rest become a count
const NAMED = { wide: 2, narrow: 1 };

function leadCount(dag: TaskGroup, narrow: boolean): LeadCount {
    const { done, total } = runProgress(dag);
    if (done === total) {
        return { before: "", n: total, after: narrow ? `/${total}` : ` of ${total} tasks` };
    }
    const workers = plural(runWorkers(dag), "worker");
    return narrow
        ? { before: "", n: done + 1, after: `/${total} · ${workers}` }
        : { before: "Task ", n: done + 1, after: ` of ${total} · ${workers}` };
}

// with no task running, the final stage's own words while it works, else whether anything is left
function idleText(lead: LeadLineInput, dag: TaskGroup, now: number): string {
    const final = lead.digest?.final;
    if (final != null && final.state !== "passed" && final.state !== "unverified") {
        return runStage(lead.run, lead.digest, now);
    }
    const { done, total } = runProgress(dag);
    if (done < total) {
        return "No task running";
    }
    return dag.tasks.every((t) => t.merged) ? "All tasks merged" : "All tasks done";
}

function runningText(dag: TaskGroup, narrow: boolean): string | null {
    const names = dag.tasks.filter((t) => t.state === "running").map((t) => t.label || t.id);
    if (names.length === 0) {
        return null;
    }
    const shown = names.slice(0, narrow ? NAMED.narrow : NAMED.wide);
    const rest = names.length - shown.length;
    return [...shown, ...(rest > 0 ? [`${rest} more`] : [])].join(", ");
}

// a pointed task's name, then its state and how long it ran ("running · 4m"); one not started has no time
function pointedLine(lead: LeadLineInput, i: number, now: number): Pick<LeadLine, "text" | "detail"> | null {
    const task = lead.dag?.tasks[i];
    if (task == null) {
        return null;
    }
    const row = taskRows(lead.dag, lead.digest, now)[i];
    const state = row.state || (row.dot === "merged" ? "merged" : task.state);
    const ms = row.dot === "waits" ? undefined : taskRunMs(task, lead.digest, now);
    return { text: row.name, detail: [state, ms != null ? formatElapsed(ms) : ""].filter(Boolean).join(" · ") };
}

export function leadLine(
    lead: LeadLineInput,
    now: number,
    { narrow, pointed }: { narrow: boolean; pointed: number | null }
): LeadLine {
    const dag = lead.dag != null && lead.dag.tasks.length > 0 ? lead.dag : undefined;
    const count = dag ? leadCount(dag, narrow) : null;
    const point = pointed != null ? pointedLine(lead, pointed, now) : null;
    if (point != null) {
        return { ...point, yours: false, count };
    }
    const stopped = runStopped(lead.run);
    if (stopped != null) {
        const held = lead.wait?.owner === "conductor" && !stopped.returning;
        return {
            text: stoppedTitle(stopped) + (held ? " · conductor has it" : ""),
            detail: "",
            yours: lead.wait?.owner === "you" && !stopped.returning,
            // the way back sits beside the line, so the count takes its short form there, and none in a narrow tile
            count: stopped.returning || dag == null ? count : narrow ? null : leadCount(dag, true),
        };
    }
    if (lead.wait?.owner === "you") {
        return { text: runLineFace(lead.run, "", lead.wait).text, detail: "", yours: true, count };
    }
    if (dag == null) {
        return { text: "Writing the plan", detail: "", yours: false, count };
    }
    return { text: runningText(dag, narrow) ?? idleText(lead, dag, now), detail: "", yours: false, count };
}
