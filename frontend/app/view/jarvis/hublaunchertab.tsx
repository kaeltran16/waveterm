// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The launcher tab: a new run's configuration for a channel with no run yet, and the goal row that dispatches it.
// RunLauncher alone is the config half of a launch; the goal and its Run live in the row below it, so the tab
// carries both. The launched run's tab replaces this one in the same pane.

import { CrossFade } from "@/app/element/crossfade";
import { useLastShown } from "@/app/element/motionhooks";
import { composerReveal, errorNudge } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { Skeleton } from "@/app/element/skeleton";
import { globalStore } from "@/app/store/jotaiStore";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { activeChannelRunsAtom, activeChannelRunsForAtom, channelsAtom } from "@/app/view/agents/channelsstore";
import { harnessPreferenceAtom } from "@/app/view/agents/harnessstore";
import { channelProjectLabel } from "@/app/view/agents/projectlabel";
import { projectsAtom } from "@/app/view/agents/projectsstore";
import { channelOverrideAtom, createRun, loadResolvedProfile, resolvedProfileAtom } from "@/app/view/agents/runactions";
import { launchBlocker } from "@/app/view/agents/runconfig";
import {
    autonomousAtom,
    endRunConfigDraft,
    hydrateRunConfigFromProfile,
    lightReviewerRouteAtom,
    parallelismAtom,
    planPathAtom,
    planPreviewAtom,
    resetRunConfigForChannel,
    reviewerPicksAtom,
    reviewerRouteAtom,
    routeTouchedAtom,
    runRouteAtom,
    runShapeAtom,
    startAtom,
    workerRouteAtom,
} from "@/app/view/agents/runconfigstore";
import { RunLauncher } from "@/app/view/agents/runlauncher";
import { tabKey, type WorkspaceTab } from "@/app/view/agents/workspacemodel";
import { closeWorkspaceTab, openWorkspaceTab } from "@/app/view/agents/workspacestore";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { REGION_LABEL } from "./briefstyle";
import { launchGoal, launchOptsFromConfig } from "./newrun";
import { launcherReading } from "./runsheetmodel";

const FIELD =
    "min-w-0 flex-1 rounded-[7px] border border-border bg-background px-2.5 py-1.5 text-[12.5px] text-ink-hi placeholder:text-ink-faint";

export type LauncherTabProps = {
    model: AgentsViewModel;
    paneKey: string;
    tab: Extract<WorkspaceTab, { kind: "launcher" }>;
};

// The goal row the launcher needs to be a launch. It reads the same config atoms RunLauncher edits, so a
// control the user moved above is the control this dispatches with — a launch that ignored the launcher
// would be a control that does nothing.
function LaunchGoalRow({ channel, onLaunched }: { channel: Channel; onLaunched: (runId: string) => void }) {
    const shape = useAtomValue(runShapeAtom);
    const workerRoute = useAtomValue(workerRouteAtom);
    const reviewerPicks = useAtomValue(reviewerPicksAtom);
    const reviewerRoute = useAtomValue(reviewerRouteAtom);
    const lightReviewerRoute = useAtomValue(lightReviewerRouteAtom);
    const autonomous = useAtomValue(autonomousAtom);
    const parallelism = useAtomValue(parallelismAtom);
    const startFrom = useAtomValue(startAtom);
    const planPath = useAtomValue(planPathAtom);
    const preview = useAtomValue(planPreviewAtom);
    const runRoute = useAtomValue(runRouteAtom);
    const routeTouched = useAtomValue(routeTouchedAtom);
    const pref = useAtomValue(harnessPreferenceAtom);
    const overrides = useAtomValue(channelOverrideAtom);
    const profiles = useAtomValue(resolvedProfileAtom);
    const projects = useAtomValue(projectsAtom);
    const [goal, setGoal] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [launching, setLaunching] = useState(false);
    const shownError = useLastShown(error);

    const config = {
        shape,
        parallelism,
        workerRoute,
        start: startFrom,
        planPath,
        reviewerPicks,
        reviewerRoute,
        lightReviewerRoute,
        autonomous,
    };
    const planStart = shape === "orchestrator" && startFrom === "plan";
    const blocker = launchBlocker({ shape, start: startFrom, goal, planPath, preview });

    const channelId = channel.oid;
    useEffect(() => {
        resetRunConfigForChannel(channelId);
    }, [channelId]);
    // the channel's saved profile is the launcher's starting point, and it re-applies whenever the resolved
    // profile changes (a save, a first load, a switch back) — never over a configuration the user edited.
    useEffect(() => {
        hydrateRunConfigFromProfile(profiles[channelId]);
    }, [channelId, profiles]);
    useEffect(() => {
        loadResolvedProfile(channelId);
    }, [channelId]);
    const profileRoute = overrides[channelId]?.route ?? pref.route ?? null;
    useEffect(() => {
        if (!routeTouched && profileRoute != null) {
            globalStore.set(runRouteAtom, profileRoute);
        }
    }, [channelId, profileRoute, routeTouched]);

    const launch = () => {
        if (blocker != null || runRoute == null || launching) {
            return;
        }
        setLaunching(true);
        setError(null);
        fireAndForget(async () => {
            try {
                // one translation from launcher state to CreateRun arguments, shared with the + Run
                // modal and unit-tested there; this had its own inline copy and they drifted.
                const created = await createRun(
                    channelId,
                    launchGoal(config, goal),
                    runRoute,
                    launchOptsFromConfig(config)
                );
                // the launch consumed this draft, so the next one starts from the channel's saved defaults
                endRunConfigDraft(profiles[channelId]);
                setGoal("");
                onLaunched(created.id);
            } catch (e) {
                setError(String(e));
            } finally {
                setLaunching(false);
            }
        });
    };

    return (
        <div className="flex flex-none flex-col gap-1.5 border-t border-edge-faint px-4 py-3">
            <span className={cn(REGION_LABEL, "text-accent-soft")}>
                run this in {channelProjectLabel(channel, projects)}
            </span>
            <div className="flex items-center gap-2">
                <input
                    data-jarvis-launch-goal
                    value={planStart ? "" : goal}
                    disabled={launching || planStart}
                    placeholder={planStart ? "Starts from the plan above" : "What should it do?"}
                    onChange={(e) => setGoal(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            launch();
                        }
                    }}
                    className={FIELD}
                />
                <button
                    type="button"
                    onClick={launch}
                    // no route is a real block, not a slow state: nothing dispatches without one, so the
                    // control states that instead of accepting a goal it would have to refuse.
                    disabled={launching || blocker != null || runRoute == null}
                    className="flex-none cursor-pointer rounded-[7px] border border-accent/40 bg-surface-raised px-2.5 py-1.5 text-[11.5px] font-semibold text-accent-soft hover:text-ink-hi focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default disabled:opacity-40"
                >
                    <CrossFade swapKey={launching ? "starting" : "run"}>{launching ? "Starting…" : "Run ⏎"}</CrossFade>
                </button>
            </div>
            <span className="text-[11px] text-muted">
                {runRoute == null
                    ? "Pick a lead route in the launcher above — nothing dispatches without one."
                    : planStart && blocker != null
                      ? blocker
                      : "The shape and start above are what this dispatches with."}
            </span>
            {/* the strip reveals and the line nudges once, so a refused launch reads as this launch failing */}
            <PaneReveal open={error != null} variants={composerReveal}>
                <motion.p
                    variants={errorNudge}
                    data-jarvis-brief-sheet-state="error"
                    className="text-[11.5px] text-error"
                >
                    {shownError}
                </motion.p>
            </PaneReveal>
        </div>
    );
}

// The reading sits where a run's verb would, so the launcher and a run keep one layout. The runs list is the active
// channel's only, so a reading for another channel would claim "Nothing running" falsely: it is left out instead.
function LauncherReading({ channelId }: { channelId: string }) {
    const runs = useAtomValue(activeChannelRunsAtom);
    const runsFor = useAtomValue(activeChannelRunsForAtom);
    if (runsFor !== channelId) {
        return null;
    }
    const reading = launcherReading(runs, Date.now());
    return (
        <div className="flex flex-none items-center gap-[9px] border-b border-edge-faint px-4 py-4">
            <span className="h-[7px] w-[7px] flex-none rounded-full bg-edge-strong" />
            <span className="flex-none text-[15px] font-bold tracking-[-.01em] text-primary">{reading.verb}</span>
            <span className="min-w-0 truncate text-[13px] text-ink-mid">{reading.sub}</span>
        </div>
    );
}

export function LauncherTab({ paneKey, tab }: LauncherTabProps) {
    const channels = useAtomValue(channelsAtom);
    const channel = channels?.find((c) => c.oid === tab.channelId);

    if (channel == null) {
        // the list loads on boot: a list without this id is a project that is gone, not one still being read
        return channels == null ? (
            <div data-jarvis-brief-sheet-state="loading" className="flex min-h-0 flex-1 flex-col gap-2 p-4">
                <Skeleton className="h-8 rounded-[8px]" />
                <span className="text-[12px] text-secondary">Reading this project…</span>
            </div>
        ) : (
            <div data-jarvis-brief-sheet-state="unavailable" className="p-4 text-[12px] leading-[1.5] text-muted">
                This project is no longer available.
            </div>
        );
    }

    // the run's tab takes the launcher's place in the pane (openWorkspaceTab activates it, so the close leaves it shown)
    const launched = (runId: string) => {
        openWorkspaceTab(paneKey, { kind: "run", runId, view: "tasks" });
        closeWorkspaceTab(paneKey, tabKey(tab));
    };

    return (
        <div data-workspace-launcher={channel.oid} className="flex min-h-0 flex-1 flex-col bg-background">
            <LauncherReading channelId={channel.oid} />
            <RunLauncher projectPath={channel.projectpath ?? ""} />
            <LaunchGoalRow channel={channel} onLaunched={launched} />
        </div>
    );
}
