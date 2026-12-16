// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What the run sheet derived about a run that its successors still read (the run tab, its Settings view, the
// launcher, the run peek and the palette's run actions): the waiting question, the config notes, the final stage's
// controls and the lead. Pure.

import type { AgentVM } from "../agents/agentsviewmodel";
import { userOwnedAsks } from "../agents/childaskmodel";
import { verifCounts } from "../agents/runcompletion";
import { isTerminal, leadAsker, leadWorker } from "../agents/runmodel";
import { runFacts, runWord } from "../agents/statuswords";
import { formatElapsed } from "../orchestrate/dagdigest";
import {
    routeLabel,
    workersLabel,
    type RunSettingsDraft,
    type RunSettingsPanelState,
    type WaitingQuestion,
} from "./runsettings";

// What the run is waiting on the human for: the lead's own question (by its first header), else a child's
// question the human owns.
export function waitingQuestion(run: Run, agents: AgentVM[], asks: DagAskItem[]): WaitingQuestion | null {
    const asker = leadAsker(run, agents);
    if (asker != null) {
        return { header: asker.ask?.questions?.[0]?.header || "question", lead: true };
    }
    return userOwnedAsks(asks).length > 0 ? { header: "question", lead: false } : null;
}

// status tones, mapped onto @theme utilities by the view
export type SheetTone =
    | "success"
    | "success-soft"
    | "warning"
    | "warning-soft"
    | "error"
    | "error-soft"
    | "muted"
    | "faint"
    | "accent";

export function runGraphRef(run: Run): string | null {
    return run.mode === "orchestrator" && (run.dagoref ?? "") !== "" ? run.dagoref : null;
}

// skipped counts as finished: a run that skipped a task and landed the rest has nothing left to dispatch,
// and a meter stuck one short would contradict the Landing verb beside it.
function plural(n: number, word: string): string {
    return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function since(nowMs: number, ts: number): string {
    return formatElapsed(Math.max(0, nowMs - ts));
}

export function launcherReading(runs: Run[], nowMs: number): { verb: string; sub: string } {
    const live = runs.filter((r) => r.status !== "done" && r.status !== "cancelled" && r.status !== "failed").length;
    if (live > 0) {
        return { verb: "New run", sub: `${plural(live, "run")} still live in this project` };
    }
    const lastEnded = Math.max(0, ...runs.map((r) => r.completedts ?? 0));
    return {
        verb: "Nothing running",
        sub: lastEnded > 0 ? `last run ended ${since(nowMs, lastEnded)} ago` : "no run in this project yet",
    };
}

// What the tasks heading says beside its label.
export function configLine(run: Run, draft: RunSettingsDraft, notSaved: boolean): string {
    if (notSaved) {
        return `engine · orchestrator · parallelism ${draft.parallelism} — not saved`;
    }
    return [
        "engine",
        "orchestrator",
        `lead ${[run.runtime || "claude", run.model || "default"].join("/")}`,
        // a run launched before widths were resolved at launch stores 0: the engine picks at submit
        draft.parallelism > 0 ? `parallelism ${draft.parallelism}` : "parallelism set at submit",
        `workers ${workersLabel(draft)}`,
        // only when set, so a run that never chose one prints the line it always did
        ...(draft.reviewerRoute != null ? [`reviewers ${routeLabel(draft.reviewerRoute)}`] : []),
        ...(draft.lightReviewerRoute != null ? [`light reviewers ${routeLabel(draft.lightReviewerRoute)}`] : []),
        ...(run.mode === "orchestrator" ? [approvalsWord(draft.autonomous)] : []),
    ].join(" · ");
}

// how the run's configuration names its Approvals setting; only an orchestrator run has one
export function approvalsWord(autonomous: boolean): string {
    return autonomous ? "autonomous" : "asks you";
}

const AUTONOMOUS_FROM_HERE = "It answers everything from here on; each call it makes goes in its report.";

// The note that replaces a waiting lead question the human handed back by turning Approvals on. Its first
// sentence says what the lead does with that question, as far as its header tells.
export function autonomousResolvedNote(header: string): { title: string; body: string } {
    const doing =
        header === "Plan review"
            ? "The lead is carrying the plan review's findings into the tasks and going on."
            : "The lead is deciding it as it would recommend.";
    return { title: `${header}: the lead decided`, body: `${doing} ${AUTONOMOUS_FROM_HERE}` };
}

export type ConfigNote = { title: string; body: string; tone: SheetTone; pulse: boolean };

// What the dock says where the dials would be when there are none to offer. Null means the panel is
// editable, and the printed line with its Adjust control takes the slot.
export function configNote(run: Run, state: RunSettingsPanelState): ConfigNote | null {
    switch (state.kind) {
        case "editable":
            return null;
        case "missing":
            return { title: "This run is no longer available.", body: "", tone: "faint", pulse: false };
        case "loading":
            return {
                title: "Reading this run's plan…",
                body: "The engine owns these settings once a plan exists, so they are read live rather than guessed from what the run launched with.",
                tone: "muted",
                pulse: true,
            };
        case "unavailable":
            return {
                title:
                    state.reason === "error"
                        ? "This run's plan could not be read."
                        : "This run's plan is no longer available.",
                body: "The engine owns these settings once a plan exists, so no controls are offered over a value the scheduler may not be honouring.",
                tone: "error",
                pulse: false,
            };
    }
    return { title: `Settings are fixed: ${state.reason}.`, body: readonlyBody(run), tone: "faint", pulse: false };
}

function readonlyBody(run: Run): string {
    // only a finished orchestrator carries its configuration forward; its dock has the button this names
    if (run.status === "done" && run.mode === "orchestrator") {
        return "Save its configuration as this project's defaults to launch the next run the same way.";
    }
    if (run.status === "cancelled") {
        return "Lowering parallelism would not reach workers that are already running.";
    }
    if (run.mode === "orchestrator") {
        return "";
    }
    return `Parallelism and a worker route only exist for an orchestrator. Its route was fixed at launch: ${[
        run.runtime || "claude",
        run.model || "default",
    ].join(" · ")}.`;
}

// the final stage's running states: its commands, then its verifier. A human can end any of them.
const RUNNING_FINAL_STATES = new Set(["checking", "final", "verifying"]);

export function finalStageEndable(group: TaskGroup | null): boolean {
    return group != null && group.status !== "cancelled" && RUNNING_FINAL_STATES.has(group.final?.state ?? "");
}

// a failed final stage can run again, in the same round, once the human fixed what failed outside the code
export function finalStageRerunnable(group: TaskGroup | null): boolean {
    return group != null && group.status !== "cancelled" && group.final?.state === "failed";
}

// the dock's Open lead: a live orchestrator's lead, whose terminal the Agent surface shows
export function sheetLead(run: Run, agents: AgentVM[]): AgentVM | undefined {
    return run.mode === "orchestrator" && !isTerminal(run.status) ? leadWorker(run, agents) : undefined;
}

// a designing run's Open session: the linked design session's tab, found by its terminal block
export function doneBody(run: Pick<Run, "status" | "report">): "report" | "evidence" | null {
    if (run.status !== "done") {
        return null;
    }
    return (run.report ?? "").trim() !== "" ? "report" : "evidence";
}

// the heading over a done run's commits: they are in the base only once its branch landed
export function builtHeading(run: Run): string {
    return runWord(runFacts(run)).key === "landed" ? "what landed" : "what it built";
}

// both bodies link the repository diff; evidence still sealing shows a placeholder without one
export function doneBodyHasDiff(run: Pick<Run, "status" | "report" | "evidence">): boolean {
    const body = doneBody(run);
    return body === "report" || (body === "evidence" && run.evidence != null);
}

// a done run's sealed evidence as the evidence body prints it: shape and times, lines changed, verification, and
// the unverified warning. digest is the linked run's dag digest, absent for a run without a graph.
export function evidenceLines(ev: RunEvidence, digest: DagStatusDigest | undefined): string[] {
    const files = ev.files ?? [];
    const verifs = ev.verifs ?? [];
    const counts = verifCounts(verifs);
    const shape = digest?.shape;
    return [
        [
            shape != null ? `${shape.tasks} tasks · ${shape.lanes} lanes` : null,
            ev.durationms ? `${formatElapsed(ev.durationms)} wall` : null,
            digest?.report?.workerms ? `${formatElapsed(digest.report.workerms)} worker time` : null,
        ]
            .filter(Boolean)
            .join(" · "),
        `+${ev.addtotal} −${ev.deltotal} across ${files.length} ${files.length === 1 ? "file" : "files"}`,
        verifs.length > 0
            ? `verification: ${counts.pass} passed, ${counts.fail} failed${counts.unknown ? `, ${counts.unknown} unknown` : ""}`
            : "verification: none recorded",
        digest?.report?.unverified ? "unverified: a merged commit has no test attributed" : null,
    ].filter((l): l is string => !!l);
}
