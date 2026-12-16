// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The brainstorm's Run step: where the run its design was handed to stands, read from the run itself (its dag's
// final stage, its land) rather than from the brainstorm file, and what closing the brainstorm deletes. Pure.

import { canvasDir, join } from "./canvasmodel";
import { runProgress, type RunInfo } from "./runlineage";
import { landingBranch } from "./runrail";
import { runInfoFacts, runWord, type RunWordKey, type WordTone } from "./statuswords";

export type RunStepState = "missing" | "loading" | RunWordKey;

export interface RunStepView {
    state: RunStepState;
    tone: WordTone;
    headline: string;
    detail: string;
    // the run's word in the Agent tree's brainstorm line, "" while loading
    tree: string;
    landed: boolean;
    canClose: boolean;
    // why a landed run cannot close the brainstorm, null otherwise
    closeOff: string | null;
    sha?: string;
    done: number;
    total: number;
    round?: number;
}

const ID_CHARS = 8;
const SHA_CHARS = 7;

export function shortRunId(runId: string): string {
    return runId.slice(0, ID_CHARS);
}

type Text = Pick<RunStepView, "headline" | "detail">;

interface StepFacts {
    run: RunInfo;
    final?: FinalStage;
    done: number;
    total: number;
    // the branch the run lands on
    into: string;
    // "3 of 10 tasks merged into <branch>"
    tasks: string;
}

function tasksMerged(done: number, total: number, where: string): string {
    const all = total === 1 ? "Its one task" : `All ${total} tasks`;
    return `${done === total ? all : `${done} of ${total} tasks`} merged into ${where}`;
}

// where an ended run's tasks stood. One that ended while its lead was still planning had none to merge
function endedDetail({ total, tasks }: StepFacts): string {
    return total === 0
        ? "It stopped before its plan had any tasks. Nothing builds or merges."
        : `${tasks} before it stopped. Nothing more builds or merges.`;
}

function finalText(f: StepFacts): Text {
    const notLanded = f.run.landPath ? `, so nothing has landed on ${f.into} yet` : "";
    return {
        headline:
            f.done === f.total
                ? "The run built every task, but its final check failed"
                : "The run’s final check failed",
        detail: `${f.tasks}. The final check failed in round ${f.final?.round}${notLanded}. The run shows what failed and reruns the check.`,
    };
}

function wrappingText({ final, into, tasks }: StepFacts): Text {
    const next = `The run lands on ${into} once its lead wraps up.`;
    if (final?.state === "unverified") {
        return {
            headline: "The run’s final check could not verify everything",
            detail: `${tasks}. Nothing failed, but the final check in round ${final.round} could not verify everything. The run shows what went unverified. ${next}`,
        };
    }
    const passed = final?.state === "passed";
    return {
        headline: `The run ${passed ? "passed its final check" : "built every task"}; its lead is wrapping up`,
        detail: `${tasks}. ${next}`,
    };
}

function landedText({ run, final, into }: StepFacts): Text {
    const sha = shortSha(run.land);
    const checked: Record<string, string> = {
        passed: "The final check passed.",
        unverified: "The final check could not verify everything.",
    };
    return {
        headline: sha ? `Built and landed on ${into} at ${sha}` : `Built and landed on ${into}`,
        detail: checked[final?.state] ?? "The final check did not pass.",
    };
}

// the sentence under each of the run's words
const STEP_TEXT: Record<RunWordKey, (f: StepFacts) => Text> = {
    planning: () => ({
        headline: "The run is planning",
        detail: "The run is turning the design into tasks. Building starts once its plan is ready.",
    }),
    "reviewing-plan": () => ({
        headline: "The run’s plan is under review",
        detail: "Building starts once its plan passes.",
    }),
    "plan-review-failed": () => ({
        headline: "The run’s plan review failed",
        detail: "The run shows what the review found. Building starts once its plan passes.",
    }),
    "plan-to-approve": () => ({
        headline: "The run’s plan waits for approval",
        detail: "Building starts once the plan is approved.",
    }),
    running: ({ done, total, into }) => ({
        headline: total > 0 ? `The run is building: ${done} of ${total} tasks merged` : "The run is building",
        detail: `Tasks merge as they pass. Then the final check verifies the whole, and the run lands on ${into}.`,
    }),
    blocked: ({ done, total }) => ({
        headline: total > 0 ? `The run is blocked: ${done} of ${total} tasks merged` : "The run is blocked",
        detail: "The run shows what holds it.",
    }),
    stopped: ({ run }) => ({
        headline: `The run stopped: ${run.stopped?.word}`,
        detail: run.stopped?.returning ? "Arc is bringing it back." : "The run shows the way back.",
    }),
    verifying: ({ final, into, tasks }) => ({
        headline: "Every task merged; the final check is running",
        detail: `${tasks}. The final check verifies the whole${final ? ` in round ${final.round}` : ""}; the run lands on ${into} once it passes.`,
    }),
    "final-failed": finalText,
    "wrapping-up": wrappingText,
    landing: ({ into, tasks }) => ({
        headline: `The run is landing on ${into}`,
        detail: `${tasks}. The branch merges next.`,
    }),
    "land-held": ({ run, into }) => ({
        headline: `The run is built, but its land on ${into} is held`,
        detail: `The land is held${run.land?.reason ? `: ${run.land.reason}` : ""}. The run shows what holds it and lands once it clears.`,
    }),
    landed: landedText,
    done: ({ run, into }) => ({
        headline: "The run is done",
        detail: run.land?.dismissed ? `Its branch was left out of ${into}.` : "It had no branch to land.",
    }),
    failed: (f) => ({ headline: "The run failed", detail: endedDetail(f) }),
    cancelled: (f) => ({ headline: "The run was cancelled", detail: endedDetail(f) }),
};

// the words that say nothing of how far the tasks are
const COUNTED = new Set<RunWordKey>(["running", "blocked"]);

function shortSha(land: RunLand | undefined): string | undefined {
    return land?.commit ? land.commit.slice(0, SHA_CHARS) : undefined;
}

// why a landed run whose final stage did not pass keeps its brainstorm
function closeOffOf(finalState: string | undefined): string | null {
    if (finalState === "passed") {
        return null;
    }
    return finalState === "unverified"
        ? "The final check could not verify everything, so the brainstorm stays until you have seen what went unverified."
        : "The final check did not pass, so the brainstorm stays.";
}

// runStepView says where the run stands and what happens next, in the Run step's card and the tree line. The state
// and its word are runWord's; only the sentences are the brainstorm's own.
export function runStepView(runId: string, run: RunInfo | undefined, loaded: boolean): RunStepView {
    const id8 = shortRunId(runId);
    if (run == null) {
        const base = { landed: false, canClose: false, closeOff: null as string | null, done: 0, total: 0 };
        return loaded
            ? {
                  ...base,
                  state: "missing",
                  tone: "error",
                  headline: `Arc can’t find run ${id8}`,
                  detail: "The run may have been deleted. The design stays in the brainstorm file.",
                  tree: "not found",
              }
            : { ...base, state: "loading", tone: "muted", headline: `Reading run ${id8}`, detail: "", tree: "" };
    }
    const facts = runInfoFacts(run);
    const { final } = facts;
    const { key, text, tone } = runWord(facts);
    const { done, total } = runProgress(run.dag);
    const into = run.base ?? "its base";
    // a run on its own branch merges its tasks there; one without merges them straight into its base
    const tasks = tasksMerged(done, total, landingBranch(run) ?? into);
    const landed = key === "landed";
    return {
        ...STEP_TEXT[key]({ run, final, done, total, into, tasks }),
        state: key,
        tone,
        tree: COUNTED.has(key) && total > 0 ? `${text} · ${done}/${total} tasks` : text,
        landed,
        canClose: landed && final?.state === "passed",
        closeOff: landed ? closeOffOf(final?.state) : null,
        sha: landed ? shortSha(run.land) : undefined,
        done,
        total,
        round: final?.round,
    };
}

// runTreeText is the run's half of the brainstorm's tree line: the state leads, since the id only names the link target.
export function runTreeText(runId: string, view: Pick<RunStepView, "tree">): string {
    const id = `run ${shortRunId(runId)}`;
    return view.tree ? `${view.tree} · ${id}` : id;
}

// one plain folder name: the topic and canvas come from an agent-written file, and Close deletes what they name
function badSegment(name: string): boolean {
    return name.trim() === "" || name === "." || name === ".." || /[\\/]/.test(name);
}

// closeTargets is what closing the brainstorm deletes, in order: its canvas first, so a failed first delete leaves
// the brainstorm, and its Close, in place.
export function closeTargets(
    cwd: string,
    topic: string,
    canvas?: string
): { ok: true; paths: string[] } | { ok: false; reason: string } {
    if (badSegment(topic)) {
        return { ok: false, reason: `Arc won’t delete the topic “${topic}”: it is not one folder name` };
    }
    if (canvas != null && badSegment(canvas)) {
        return { ok: false, reason: `Arc won’t delete the canvas “${canvas}”: it is not one folder name` };
    }
    const brainstorm = join(cwd, ".superpowers", "brainstorm", topic);
    return { ok: true, paths: canvas != null ? [canvasDir(cwd, canvas), brainstorm] : [brainstorm] };
}
