// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The launcher tab: a new run's configuration for a channel with no run yet, and the goal row that dispatches it.

import type { AgentsViewModel } from "@/app/view/agents/agents";
import type { WorkspaceTab } from "@/app/view/agents/workspacemodel";

export type LauncherTabProps = {
    model: AgentsViewModel;
    paneKey: string;
    tab: Extract<WorkspaceTab, { kind: "launcher" }>;
};

export function LauncherTab(_props: LauncherTabProps) {
    return null;
}
