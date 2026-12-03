// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Brief's toolbar: the filter field, the autonomy ladder, the profile and new-initiative controls, and
// the facts beside the title, with the Waiting tray under its chip.

import { PaneReveal } from "@/app/element/panereveal";
import { TickNumber } from "@/app/element/ticknumber";
import { globalStore } from "@/app/store/jotaiStore";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { SurfaceToolbar, ToolbarFact } from "@/app/view/agents/surfacescaffold";
import { cn } from "@/util/util";
import { ChevronDown, ChevronUp, Search, SlidersHorizontal, X } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { AutonomyLadder } from "./autonomyladderview";
import { usePopoverClose } from "./briefprimitives";
import { checkJiraOpenAtom } from "./jiracheck";
import { NewInitiativeControl } from "./newinitiativecontrol";

export function BriefToolbar({
    model,
    query,
    onQuery,
    hits,
    profileOpen,
    onOpenProfile,
    projectCount,
    waiting,
    trayOpen,
    onTray,
    tray,
    fleetLine,
}: {
    model: AgentsViewModel;
    query: string;
    onQuery: (q: string) => void;
    // the rows the filter left drawn
    hits: number;
    profileOpen: boolean;
    onOpenProfile: () => void;
    // the registered projects the work spans (workProjectCount)
    projectCount: number;
    // null until a snapshot lands: "all clear" over a load that has not landed is a lie
    waiting: number | null;
    trayOpen: boolean;
    // must keep its identity between renders
    onTray: (open: boolean) => void;
    // the Waiting tray's content
    tray: ReactNode;
    fleetLine: string;
}) {
    const filtering = query.trim() !== "";
    return (
        <SurfaceToolbar
            title="Hub"
            actions={
                <>
                    <label
                        className={cn(
                            "flex h-[28px] w-[220px] flex-none items-center gap-2 rounded-[8px] border bg-surface-raised pl-2.5 focus-within:border-accent/60",
                            filtering ? "border-accent/60 pr-1" : "border-edge-mid pr-1.5"
                        )}
                    >
                        <Search
                            aria-hidden
                            size={13}
                            strokeWidth={2}
                            className={cn("flex-none", filtering ? "text-accent-soft" : "text-muted")}
                        />
                        <input
                            data-jarvis-brief-filter
                            aria-label="Filter the Brief"
                            placeholder="Filter"
                            value={query}
                            onChange={(e) => onQuery(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                    onQuery("");
                                    e.currentTarget.blur();
                                }
                            }}
                            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-ink-hi outline-none placeholder:text-muted"
                        />
                        {filtering ? (
                            <>
                                <span className="flex-none whitespace-nowrap font-mono text-[10.5px] text-muted">
                                    {hits} {hits === 1 ? "hit" : "hits"}
                                </span>
                                <button
                                    type="button"
                                    aria-label="Clear filter"
                                    onClick={() => onQuery("")}
                                    className="flex h-5 w-5 flex-none cursor-pointer items-center justify-center rounded-[5px] text-ink-mid hover:bg-surface-hover hover:text-ink-hi focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                >
                                    <X aria-hidden size={11} strokeWidth={2.2} />
                                </button>
                            </>
                        ) : (
                            <kbd className="flex-none rounded-[4px] border border-edge-strong px-[5px] font-mono text-[10.5px] leading-4 text-ink-mid">
                                /
                            </kbd>
                        )}
                    </label>
                    <AutonomyLadder />
                    {/* A real control with the control recipe's border: invariant 4 forbids camouflaging it among
                the status chips beside the title, which are borderless labels. */}
                    <button
                        type="button"
                        data-jarvis-brief-profile
                        aria-haspopup="dialog"
                        aria-expanded={profileOpen}
                        aria-label="Profile — run defaults"
                        title="Profile — run defaults"
                        onClick={onOpenProfile}
                        className="flex h-[28px] w-[28px] flex-none cursor-pointer items-center justify-center rounded-[8px] border border-edge-mid bg-surface-raised text-ink-mid hover:border-edge-strong hover:text-ink-hi focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                        <SlidersHorizontal aria-hidden size={14} strokeWidth={1.8} />
                    </button>
                    <button
                        type="button"
                        data-jarvis-check-jira
                        aria-haspopup="dialog"
                        onClick={() => globalStore.set(checkJiraOpenAtom, true)}
                        className="flex h-[28px] flex-none cursor-pointer items-center whitespace-nowrap rounded-[8px] border border-accent/60 bg-accentbg px-2.5 text-[12px] font-semibold text-accent-soft hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                        Check Jira
                    </button>
                    <NewInitiativeControl model={model} />
                </>
            }
        >
            {projectCount > 0 ? (
                <ToolbarFact>
                    <span data-jarvis-brief-band="projects">
                        all work · {projectCount} {projectCount === 1 ? "project" : "projects"}
                    </span>
                </ToolbarFact>
            ) : null}
            {/* the chip needs a snapshot: "all clear" over a load that has not landed is a lie */}
            {waiting != null ? (
                <WaitingChip waiting={waiting} open={trayOpen} onOpen={onTray}>
                    {tray}
                </WaitingChip>
            ) : null}
            <ToolbarFact>
                <span data-jarvis-brief-band="fleet">{fleetLine}</span>
            </ToolbarFact>
        </SurfaceToolbar>
    );
}

function WaitingChip({
    waiting,
    open,
    onOpen,
    children,
}: {
    waiting: number;
    open: boolean;
    onOpen: (open: boolean) => void;
    children: ReactNode;
}) {
    const close = useCallback(() => onOpen(false), [onOpen]);
    const { rootRef, triggerRef } = usePopoverClose(open, close);
    const Chevron = open ? ChevronUp : ChevronDown;
    return (
        <div ref={rootRef} className="relative flex-none">
            <button
                ref={triggerRef}
                type="button"
                data-jarvis-brief-band="waiting"
                aria-haspopup="dialog"
                aria-expanded={open}
                title="Waiting on you"
                onClick={() => onOpen(!open)}
                className={cn(
                    "flex cursor-pointer items-center gap-[7px] rounded-[6px] border border-current px-2 py-[3px] font-mono text-[11px] font-bold transition-colors duration-[140ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                    waiting === 0 ? "bg-success/15 text-success" : "bg-asking/15 text-asking"
                )}
            >
                <span
                    className={cn(
                        "h-[5px] w-[5px] flex-none rounded-full transition-colors duration-[140ms]",
                        waiting === 0 ? "bg-success" : "pulse-dot-slow bg-asking"
                    )}
                />
                {waiting === 0 ? (
                    "all clear"
                ) : (
                    <span className="flex items-center gap-1">
                        <TickNumber value={waiting} /> waiting
                    </span>
                )}
                <Chevron aria-hidden size={10} strokeWidth={2.4} className="flex-none" />
            </button>
            <PaneReveal
                open={open}
                // the chip sits past the title and the project count, so a narrow window caps the width
                className="absolute left-0 top-[calc(100%+10px)] z-30 w-[760px] max-w-[calc(100vw-320px)] rounded-[10px] border border-edge-mid bg-surface-raised shadow-popover-xl"
            >
                {children}
            </PaneReveal>
        </div>
    );
}
