// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The record tab: what runs against a record, its status and its decision log. The body is the peek's
// (RecordPeekBody), so the record reads and writes the same whether a tab or the avatar popup shows it.

import { globalStore } from "@/app/store/jotaiStore";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import type { WorkspaceTab } from "@/app/view/agents/workspacemodel";
import { RecordPeekBody } from "./briefpeekview";
import { briefGraphRecordAtom, graphPeekOpenAtom } from "./jarvisstore";

export type RecordTabProps = {
    model: AgentsViewModel;
    paneKey: string;
    tab: Extract<WorkspaceTab, { kind: "record" }>;
};

export function RecordTab({ model, tab }: RecordTabProps) {
    // the map is an overlay on Hub, which this tab is already on: it opens over the pane and leaves the tab be
    const openMap = () => {
        globalStore.set(briefGraphRecordAtom, tab.dossierId);
        globalStore.set(graphPeekOpenAtom, true);
    };
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <RecordPeekBody model={model} recordId={tab.dossierId} place="tab" onMap={openMap} />
        </div>
    );
}
