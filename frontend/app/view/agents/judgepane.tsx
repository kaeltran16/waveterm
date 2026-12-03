// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Judge tab beside the Rendered transcript, and the Judge view over the Terminal center: the newest /judge of the
// agent's session, at work or landed. Trading the one for the other fades, as the brainstorm card trades.

import { ViewSwap } from "@/app/element/viewswap";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import type { AgentVM } from "./agentsviewmodel";
import { scrollToJudged } from "./judgecard";
import { isJudgeWorking, judgeView, shownJudge } from "./judgemodel";
import { judgeRecordsAtom } from "./judgestore";
import { JudgeHeader, JudgeVerdictBody, JudgeWorking } from "./judgeverdict";

// inTab: beside the Rendered transcript and its composer, so the link back scrolls it to the judged message and a
// staged verdict reads as staged; the Terminal center has neither
export function JudgePane({ agent, inTab }: { agent: AgentVM; inTab?: boolean }) {
    const record = shownJudge(useAtomValue(judgeRecordsAtom(agent.id)));
    const onOpenJudged = inTab && record != null ? () => scrollToJudged(agent.id, record.judgedts) : undefined;
    return (
        <div
            data-judge-pane={inTab ? "tab" : "center"}
            className="flex min-h-0 flex-1 flex-col overflow-y-auto px-[20px] py-[18px]"
        >
            <div className={cn("flex w-full flex-col gap-[16px]", !inTab && "mx-auto max-w-[760px]")}>
                <JudgeHeader record={record} />
                {record == null ? (
                    <div className="text-[13px] text-muted">No judge yet: type /judge in the session.</div>
                ) : (
                    <ViewSwap swapKey={`${record.id}:${judgeView(record)}`} className="flex flex-col">
                        {isJudgeWorking(record) ? (
                            <JudgeWorking record={record} onOpenJudged={onOpenJudged} />
                        ) : (
                            <JudgeVerdictBody
                                record={record}
                                blockId={agent.blockId}
                                onOpenJudged={onOpenJudged}
                                composerAgent={inTab ? agent.id : undefined}
                            />
                        )}
                    </ViewSwap>
                )}
            </div>
        </div>
    );
}
