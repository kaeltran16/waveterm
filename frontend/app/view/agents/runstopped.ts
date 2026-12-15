// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Which of a run's own agents stopped with the run unfinished, and the way back: the one reading every surface
// draws. Pure: no React, no Wave runtime.

import { canResume, currentPhaseIndex, isOrchestrator, isTerminal } from "./runmodel";

export interface StoppedAgent {
    who: "lead" | "worker";
    word: string;
    // the engine is bringing it back by itself, so nothing is asked of the user
    returning: boolean;
    since: number;
    // null while returning, or with no session to resume
    wayBack: "relaunch-lead" | "resume" | null;
    phaseIdx: number;
}

// the lifecycle events' own titles; a state this build does not know reads as an exit
const LEAD_DOWN_WORD: Record<string, string> = {
    exited: "lead exited",
    silent: "lead not responding",
    notstarted: "lead failed to start",
};

// a run the engine started for a dag task or stage (worker, reviewer, plan reviewer, verifier). It is part of its
// lead's run, which the palette lists, and its goal is the engine's prompt rather than anything the user wrote.
export function isEngineChild(run: Run): boolean {
    return !!run.taskid || !!run.stagerole;
}

export function runStopped(run: Run | undefined): StoppedAgent | null {
    if (run == null || isTerminal(run.status) || isEngineChild(run)) {
        return null;
    }
    const phaseIdx = currentPhaseIndex(run);
    const resume = canResume(run, phaseIdx) ? "resume" : null;
    const down = run.leaddown;
    if (down != null) {
        const returning = down.returning ?? false;
        // the server refuses relaunch-lead for a run with no dag
        const wayBack = run.dagoref ? "relaunch-lead" : resume;
        return {
            who: "lead",
            word: LEAD_DOWN_WORD[down.state] ?? LEAD_DOWN_WORD.exited,
            returning,
            since: down.ts,
            wayBack: returning ? null : wayBack,
            phaseIdx,
        };
    }
    const phase = run.phases?.[phaseIdx];
    if (run.dagoref || run.status !== "blocked" || phase?.state !== "failed") {
        return null;
    }
    const who = isOrchestrator(run) ? "lead" : "worker";
    return { who, word: `${who} exited`, returning: false, since: phase.donets ?? 0, wayBack: resume, phaseIdx };
}
