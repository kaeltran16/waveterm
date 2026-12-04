// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Hub's History tab, its pane's rest state: what moved since you last looked, with mark seen. Hub owns the briefing
// projection and the filter, so it publishes what History draws; the pane mounts the tab outside Hub's render.

import type { AgentsViewModel } from "@/app/view/agents/agents";
import { atom, useAtomValue, type PrimitiveAtom } from "jotai";
import { BehindHistory, type BehindHistoryProps } from "./briefbehind";

// null until Hub's briefing has loaded, and again once Hub unmounts
export const hubHistoryAtom = atom<BehindHistoryProps | null>(null) as PrimitiveAtom<BehindHistoryProps | null>;

export function HistoryTab(_props: { model: AgentsViewModel }) {
    const history = useAtomValue(hubHistoryAtom);
    return (
        <div data-workspace-history className="flex min-h-0 flex-1 flex-col">
            {history != null ? <BehindHistory {...history} /> : null}
        </div>
    );
}
