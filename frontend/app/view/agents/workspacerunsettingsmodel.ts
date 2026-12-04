// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What the Run tab's Settings view decides apart from drawing: how far the linked dag's read has got, whether an
// ended run offers its configuration forward, and the keys whose change flashes a saved value.

import type { LinkedGroupRead, RunSettingsDraft, RunSettingsPanelState } from "@/app/view/jarvis/runsettings";

// loading, arrived, failed and gone stay four states: a failed or deleted dag is not one still loading, and the view
// may not fall back to the run's launch snapshot for any of them
export function linkedGroupRead(
    loading: boolean,
    group: TaskGroup | null | undefined,
    errored: boolean
): LinkedGroupRead {
    return loading ? "loading" : group != null ? "ready" : errored ? "error" : "missing";
}

// only a finished orchestrator carries its configuration forward, the button its fixed-settings note points at
export function carriesForward(run: Run, state: RunSettingsPanelState): boolean {
    return state.kind === "readonly" && run.status === "done" && run.mode === "orchestrator";
}

// One primitive per setting row, so a saved row's value flashes alone. The worker route and Reviewer picks share a
// row (picking reviewers clears the route), as they do in the editor.
export function flashKeys(draft: RunSettingsDraft) {
    return {
        parallelism: draft.parallelism,
        workers: `${draft.reviewerPicks ? "picks" : ""}${JSON.stringify(draft.workerRoute)}`,
        reviewers: JSON.stringify(draft.reviewerRoute),
        light: JSON.stringify(draft.lightReviewerRoute),
        approvals: draft.autonomous,
    };
}

export type FlashKey = keyof ReturnType<typeof flashKeys>;
