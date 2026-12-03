// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A run lead's Cockpit footer: its run's tasks as a bar along the top, over the run line. A segment opens the run.

import { useAtomValue } from "jotai";
import { ThumbFooter, TileBar, type TileFooterProps } from "./cockpittilefooter";
import { runInfoAtom } from "./runlineagestore";
import { taskDots } from "./workspaceruntabmodel";

export function LeadFooter({ session, now, openTab }: TileFooterProps) {
    const runId = session.lead!.id;
    const { run } = useAtomValue(runInfoAtom(runId));
    return (
        <div className="relative flex-none">
            <div className="absolute inset-x-0 top-px">
                <TileBar
                    parts={Object.values(taskDots(run?.dag, run?.digest))}
                    onPick={() => openTab({ kind: "run", runId, view: "tasks" })}
                />
            </div>
            <ThumbFooter runs={session.runs} now={now} preview={false} />
        </div>
    );
}
