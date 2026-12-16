// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Work on an initiative: go to the agent already open on it, else start one in the initiative's project with
// the "where are we" prompt, named after the initiative and linked to it. The Brief row, its `w` key and the
// palette's ctrl+enter all run this, so they cannot disagree about which of the two happens.

import { launchAgent } from "@/app/cockpit/cockpit-actions";
import { pushToast } from "@/app/cockpit/notificationstore";
import { globalStore } from "@/app/store/jotaiStore";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { harnessesAtom, harnessPreferenceAtom, resolveDefaultRuntime } from "@/app/view/agents/harnessstore";
import { composeStartupCommand, runtimeStartupCommand, type Runtime } from "@/app/view/agents/launch";
import { naFlagsAtom } from "@/app/view/agents/naflagsstore";
import { projectsAtom } from "@/app/view/agents/projectsstore";
import { openAgentFor, projectPathFor, workOnPrompt } from "./initiativework";
import { openTarget } from "./openref";

// the harness a Brief launch falls back to when none is preferred and the catalog has not loaded yet
const FALLBACK_RUNTIME: Runtime = "claude";

export interface WorkOnTarget {
    oref: string; // "effort:<oid>"
    title: string;
    project?: string;
    lastnote?: EffortLastNote;
}

// the harness a Brief launch starts (the preferred one, else the catalog's default) and its command, with the
// flags New Agent remembers (e.g. skip permissions); Work on and Make initiative share it
export function briefLaunchCommand(): { runtime: Runtime; startupCommand: string } {
    const pref = globalStore.get(harnessPreferenceAtom).route?.runtime ?? "";
    const runtime = (resolveDefaultRuntime(pref, globalStore.get(harnessesAtom)) || FALLBACK_RUNTIME) as Runtime;
    return {
        runtime,
        startupCommand: composeStartupCommand(
            runtimeStartupCommand(runtime),
            runtime,
            globalStore.get(naFlagsAtom)[runtime] ?? {}
        ),
    };
}

// An initiative's own launch, until the roster lists its agent: null while launching, then the launched tab. Its
// booting row carries no initiative, so without this a second Work on in that gap would start a second session.
const launches = new Map<string, string | null>();

export async function workOnInitiative(model: AgentsViewModel, e: WorkOnTarget): Promise<void> {
    const oid = e.oref.replace(/^effort:/, "");
    const agents = globalStore.get(model.agentsAtom);
    const launched = launches.get(oid);
    const open = openAgentFor(oid, agents)?.id ?? (agents.some((a) => a.id === launched) ? launched : undefined);
    if (open != null) {
        await openTarget(model, { kind: "agent", tabId: open });
        return;
    }
    if (launched === null) {
        return;
    }
    // a launched tab the roster no longer lists has closed
    launches.delete(oid);
    const projectPath = projectPathFor(e.project, globalStore.get(projectsAtom));
    if (projectPath === "") {
        pushToast({
            title: e.project ? `No folder for the project “${e.project}”` : `“${e.title}” has no project`,
            // Run autonomously's refusal (pkg/conductor noProjectText) says the same
            message: e.project
                ? "Register the project so an agent knows where to start."
                : "Pick one with ... > Move to project.",
            level: "error",
        });
        return;
    }
    launches.set(oid, null);
    try {
        const tabId = await launchAgent(model, {
            ...briefLaunchCommand(),
            task: workOnPrompt(e.title, oid, e.lastnote),
            projectPath,
            projectName: e.project!,
            label: e.title,
            effortORef: e.oref,
        });
        launches.set(oid, tabId);
    } catch (err) {
        launches.delete(oid);
        pushToast({
            title: `Couldn't start an agent on “${e.title}”`,
            message: err instanceof Error ? err.message : String(err),
            level: "error",
        });
    }
}
