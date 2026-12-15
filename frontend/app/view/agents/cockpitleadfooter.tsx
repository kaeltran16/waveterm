// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A run lead's Cockpit footer: its run's tasks as a bar along the top, over one line saying where the run stands
// (cockpitleadfootermodel.ts). As tall as an ordinary tile's footer whatever the plan's size. A segment or the count
// opens the run. A lead that stopped, or a quick run's worker that did, has its way back beside the line, which is
// the one thing that makes the footer taller.

import { TickNumber } from "@/app/element/ticknumber";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import { useState } from "react";
import { leadLine, type LeadLine, type LeadLineInput } from "./cockpitleadfootermodel";
import { runWaitAtom } from "./cockpitsessionstore";
import { own, TileBar, type TileFooterProps } from "./cockpittilefooter";
import { runInfoAtom } from "./runlineagestore";
import { runStopped } from "./runstopped";
import { RunWayBack } from "./runwayback";
import { taskDots } from "./workspaceruntabmodel";

// both widths' lines are drawn and a container query shows one, so a tile under 400px takes the narrow texts with no
// measuring pass
const SHOWN = { wide: "hidden @min-[400px]:flex", narrow: "flex @min-[400px]:hidden" };

function LeadLineRow({ line, width, onOpen }: { line: LeadLine; width: keyof typeof SHOWN; onOpen: () => void }) {
    const { count } = line;
    return (
        <div
            data-lead-line={width}
            data-lead-yours={line.yours ? "" : undefined}
            className={cn("h-[18px] min-w-0 items-center gap-2 whitespace-nowrap", SHOWN[width])}
        >
            <span
                data-lead-text
                className={cn("min-w-0 truncate", line.yours ? "font-semibold text-warning" : "text-ink-mid")}
            >
                {line.text}
            </span>
            {line.detail ? (
                <span data-lead-detail className="shrink-0">
                    {line.detail}
                </span>
            ) : null}
            {count != null ? (
                <button
                    type="button"
                    data-lead-count
                    title="Open the run"
                    {...own}
                    onClick={(e) => {
                        e.stopPropagation();
                        onOpen();
                    }}
                    // inline, not flex: a flex box drops the spaces at its text runs' edges ("Task4of 12")
                    className="ml-auto shrink-0 cursor-pointer font-mono text-[11px] text-muted hover:text-primary"
                >
                    {count.before}
                    <TickNumber value={count.n} />
                    {count.after}
                </button>
            ) : null}
        </div>
    );
}

export function LeadFooter({ session, now, openTab }: TileFooterProps) {
    const lead = session.lead!;
    const { run } = useAtomValue(runInfoAtom(lead.id));
    const wait = useAtomValue(runWaitAtom(lead.id));
    const [pointed, setPointed] = useState<number | null>(null);
    const stopped = runStopped(lead);
    const input: LeadLineInput = { run: lead, dag: run?.dag, digest: run?.digest, wait };
    const open = () => openTab({ kind: "run", runId: lead.id, view: "tasks" });
    return (
        <div
            data-thumb-footer
            data-lead-footer
            className="@container relative flex-none border-t border-border pb-2 pl-[11px] pr-[30px] pt-[7px] text-[12px] text-muted"
        >
            <div className="absolute inset-x-0 top-0">
                <TileBar
                    parts={Object.values(taskDots(run?.dag, run?.digest))}
                    hot={pointed ?? undefined}
                    onPoint={setPointed}
                    onPick={open}
                />
            </div>
            <div className="flex items-center">
                <div className="min-w-0 flex-1">
                    {(["wide", "narrow"] as const).map((width) => (
                        <LeadLineRow
                            key={width}
                            width={width}
                            line={leadLine(input, now, { narrow: width === "narrow", pointed })}
                            onOpen={open}
                        />
                    ))}
                </div>
                <div {...own} className="flex min-w-0 max-w-[75%] shrink-0 has-[button]:pl-2">
                    {/* Cancel run only where nothing can bring it back, so the tile is never a dead end. That run has
                        no dag and its one agent has stopped, so a cancel has no live worker to confirm */}
                    <RunWayBack
                        channelId={lead.channeloid ?? ""}
                        runId={lead.id}
                        stopped={stopped}
                        liveCount={0}
                        cancel={stopped?.wayBack == null}
                    />
                </div>
            </div>
        </div>
    );
}
