// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Hub's Initiative tab: the initiative's head, then its Timeline or its Plan. The Agent surface and the Cockpit zoom
// draw the conductor overview instead (workspaceinitiativetab.tsx).

import type { AgentsViewModel } from "@/app/view/agents/agents";
import type { WorkspaceTab } from "@/app/view/agents/workspacemodel";

export type HubInitiativeTabProps = {
    model: AgentsViewModel;
    tab: Extract<WorkspaceTab, { kind: "initiative" }>;
};

export function HubInitiativeTab(_props: HubInitiativeTabProps) {
    return null;
}
