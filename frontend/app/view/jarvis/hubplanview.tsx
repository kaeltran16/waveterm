// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Hub's Initiative tab's Plan view: the chunks as In progress, Next and Done, with the conductor overview's chunk rows
// and Hub's plan edits.

import type { AgentsViewModel } from "@/app/view/agents/agents";
import type { WorkspaceTab } from "@/app/view/agents/workspacemodel";

export type HubPlanViewProps = {
    model: AgentsViewModel;
    effort: Effort;
    tab: Extract<WorkspaceTab, { kind: "initiative" }>;
};

export function HubPlanView(_props: HubPlanViewProps) {
    return null;
}
