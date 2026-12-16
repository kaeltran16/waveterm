// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A run lead's mark on its agent tree row, a task row's cursor key, and the run palette's condition on a run's
// dials. Pure: no React, no Wave runtime.

import type { AgentVM } from "./agentsviewmodel";
import { runEngineBusy, runFinished, type RunInfo } from "./runlineage";
import { runComplete } from "./runmodel";
import type { AgentStanding } from "./statuswords";

const ROW_KEY_PREFIX = "row:";

export function rowKey(cardId: string, taskId: string): string {
    return `${ROW_KEY_PREFIX}${cardId}:${taskId}`;
}

type LeadMarkTone = "success" | "accent" | "warning" | "muted" | "error";

export const LEAD_MARK_CLASS: Record<LeadMarkTone, string> = {
    success: "text-success",
    accent: "text-accent",
    warning: "text-warning",
    muted: "text-muted",
    error: "text-error",
};

// as the dot of any other agent reads a standing (statusdot.tsx), in the mark's own tones; idle is the engine's to say
const STANDING_MARK: Record<Exclude<AgentStanding, "idle">, { tone: LeadMarkTone; pulse: boolean }> = {
    asking: { tone: "warning", pulse: true },
    "your-turn": { tone: "warning", pulse: false },
    watching: { tone: "accent", pulse: false },
    working: { tone: "accent", pulse: true },
};

/** Pure: a run's Workflow mark on its agent tree row: green only when the run is complete. The
 *  pulse is the lead's own work; a lead that is down, dismissed or gone while the engine works leaves the mark accent
 *  and still, so the run does not read as stopped. A lead that failed to start, or stopped with nothing bringing it
 *  back, keeps the mark in the error tone, whatever state the roster last had for it. */
export function leadMark(
    run: RunInfo,
    lead: AgentVM | undefined,
    standing: AgentStanding = "idle"
): { tone: LeadMarkTone; pulse: boolean } {
    if (runComplete(run)) {
        return { tone: "success", pulse: false };
    }
    if (lead?.startError != null || run.stopped?.returning === false) {
        return { tone: "error", pulse: false };
    }
    if (lead == null || run.stopped != null || standing === "idle") {
        return { tone: runEngineBusy(run) ? "accent" : "muted", pulse: false };
    }
    return STANDING_MARK[standing];
}

/** Pure: an engine run's dials (worker parallelism) can change until it finishes. */
export function runAdjustable(run: Pick<RunInfo, "dag" | "status">): boolean {
    return run.dag != null && !runFinished(run);
}
