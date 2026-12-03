// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The conductor-specific parts of a conductor's agent tree row; ParentRow draws the rest, as it does for any agent.
// What each part says comes from conductorRow (conductorrowmodel.ts).

import { DrawCheck } from "@/app/element/drawcheck";
import { openOrPeek } from "@/app/view/jarvis/openref";
import { cn, fireAndForget } from "@/util/util";
import type { AgentsViewModel } from "./agents";
import type { ConductorRowView } from "./conductorrowmodel";
import { bareEffortId } from "./initiativecards";
import { openBeside } from "./workspacestore";

const TONE_INK: Record<ConductorRowView["line"]["tone"], string> = {
    muted: "text-muted",
    warning: "text-warning",
    success: "text-success",
};

const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

// the fold chip's label: the runs under the conductor, or with none the agents it started; none when nothing nests
export function conductorFoldLabel(runs: number, agents: number): string | null {
    if (runs > 0) {
        return counted(runs, "run");
    }
    return agents > 0 ? counted(agents, "agent") : null;
}

// the autonomy word beside the title
export function ConductorWord({ word }: { word: NonNullable<ConductorRowView["word"]> }) {
    return (
        <span
            data-conductor-word
            className={cn("flex-none font-mono text-[10.5px] font-semibold", TONE_INK[word.tone])}
        >
            {word.text}
        </span>
    );
}

// the second line, which opens the initiative: as the Initiative tab beside the conductor's transcript, the click then
// reaching the row so the conductor takes focus; when that pane cannot show (Terminal view, Ctrl held) on the Brief,
// leaving the focused agent as it was
export function ConductorLine({
    model,
    agentId,
    effort,
    line,
}: {
    model: AgentsViewModel;
    agentId: string;
    effort: EffortSummary;
    line: ConductorRowView["line"];
}) {
    const effortId = bareEffortId(effort.oref);
    return (
        <button
            type="button"
            data-conductor-line
            onClick={(e) => {
                if (openBeside(model, agentId, { kind: "initiative", effortId }, e)) {
                    return;
                }
                e.stopPropagation();
                fireAndForget(() => openOrPeek(model, { kind: "effort", effortId }, e));
            }}
            title={line.detail != null ? `${line.detail}\nOpen the initiative` : "Open the initiative"}
            className={cn(
                "flex min-w-0 cursor-pointer items-center gap-[5px] text-left font-mono text-[10.5px] hover:underline",
                TONE_INK[line.tone]
            )}
        >
            <DrawCheck done={line.done} className="flex-none" />
            <span className="truncate">{line.text}</span>
        </button>
    );
}
