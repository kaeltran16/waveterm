// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The record tab: what runs against a record, its status and its decision log.

import type { AgentsViewModel } from "@/app/view/agents/agents";
import type { WorkspaceTab } from "@/app/view/agents/workspacemodel";

export type RecordTabProps = {
    model: AgentsViewModel;
    paneKey: string;
    tab: Extract<WorkspaceTab, { kind: "record" }>;
};

export function RecordTab(_props: RecordTabProps) {
    return null;
}
