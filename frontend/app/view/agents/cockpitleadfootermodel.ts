// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: the one line a run lead's Cockpit footer draws under its bar (cockpitleadfooter.tsx): what its run waits for and
// whose that is, else the running tasks, else the run's word; that the lead (or a quick run's worker) stopped; or the
// task a pointer is on.

import { formatElapsed } from "@/app/view/orchestrate/dagdigest";
import { runLineFace, runStage, runWorkers, stoppedTitle, type RunRead } from "./cockpitsessionmodel";
import { plural } from "./cockpitsurfacemodel";
import { runProgress } from "./runlineage";
import { runStopped } from "./runstopped";
import { ownedWord, runFacts, runWord, sentence } from "./statuswords";
import { taskRows, taskRunMs } from "./workspaceruntabmodel";

export interface LeadLineInput extends RunRead {
    run: Run;
}

// "3/12 tasks · 7 workers": n is the part that rolls as tasks merge
export interface LeadCount {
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
    const workers = runWorkers(dag);
    const of = narrow ? `/${total}` : `/${plural(total, "task")}`;
    return { n: done, after: workers > 0 ? `${of} · ${plural(workers, "worker")}` : of };
}

// the run's word; of one at work, how far it is stands beside the line
function stageText(lead: LeadLineInput, now: number): string {
    const word = runWord(runFacts(lead.run, lead.dag, lead.digest));
    return word.key === "running" ? sentence(word.text) : runStage(lead.run, lead, now);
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
            text: ownedWord(stoppedTitle(stopped), held ? "conductor" : null),
            detail: "",
            yours: lead.wait?.owner === "you" && !stopped.returning,
            // the way back sits beside the line, so the count takes its short form there, and none in a narrow tile
            count: stopped.returning || dag == null ? count : narrow ? null : leadCount(dag, true),
        };
    }
    if (lead.wait != null) {
        const { text, tone } = runLineFace(lead.run, lead, now);
        return { text, detail: "", yours: tone === "yours", count };
    }
    const running = dag != null ? runningText(dag, narrow) : null;
    return { text: running ?? stageText(lead, now), detail: "", yours: false, count };
}
