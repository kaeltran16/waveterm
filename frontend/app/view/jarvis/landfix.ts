// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Fix with agent on a held land: start an agent that reads why the run's branch was not merged back, fixes it
// on that branch and lands the run. The pet's card and the Brief's queue both run this.

import { launchAgent } from "@/app/cockpit/cockpit-actions";
import { globalStore } from "@/app/store/jotaiStore";
import * as WOS from "@/app/store/wos";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { briefLaunchCommand } from "./initiativeworkaction";
import { FINAL_FAILED_HOLD } from "./landhold";
import { openTarget } from "./openref";

export function landFixPrompt(run: Run): string {
    const reason = run.land?.reason ?? "";
    const land = `wsh runs land ${run.id}`;
    const lines = [
        `The Arc run ${run.id} finished, but its branch wave/${run.id} was not merged back into ${run.basebranch || "the branch it started from"}: ${reason}.`,
        `Read \`wsh runs show ${run.id}\` first, then tell me in a few sentences what holds it, whether the work is still worth landing (the base may already have it), and what you recommend. If it is not worth landing, stop there and ask me.`,
        `Otherwise fix it on the run's branch, checked out at ${run.landpath}, and commit there. Run commands in that tree without staying in it: landing removes it. Don't change my checkout at ${run.projectpath} or merge by hand.`,
    ];
    if (reason === FINAL_FAILED_HOLD) {
        // completing the run cancelled its dag, so the stage cannot be rerun and only a forced land merges the fix
        lines.push(
            `The final stage can't run again on a finished run, so run the plan's Final command yourself in that tree. Then show me what you fixed and what passed, and ask me before landing it with \`${land} --force\`, which skips the failed final stage but still runs Check and Verify.`
        );
    } else {
        lines.push(
            `Then land it with \`${land}\`, which runs Check and Verify again when the branch or its base moved.`
        );
    }
    return lines.join("\n\n");
}

// the launch per run, so a second press goes to the agent already on it
const launches = new Map<string, Promise<string>>();

async function launchFix(model: AgentsViewModel, runId: string): Promise<string> {
    const run = await WOS.reloadWaveObject<Run>(WOS.makeORef("run", runId));
    if (run == null) {
        throw new Error(`run ${runId} not found`);
    }
    const channel = await WOS.reloadWaveObject<Channel>(WOS.makeORef("channel", run.channeloid));
    return launchAgent(model, {
        ...briefLaunchCommand(),
        task: landFixPrompt(run),
        projectPath: run.projectpath,
        projectName: channel?.name ?? "",
        label: `Land: ${run.title || run.goal}`,
    });
}

export async function fixLand(model: AgentsViewModel, runId: string): Promise<void> {
    const started = launches.get(runId);
    if (started != null) {
        const tabId = await started;
        if (globalStore.get(model.agentsAtom).some((a) => a.id === tabId)) {
            await openTarget(model, { kind: "agent", tabId });
            return;
        }
    }
    const launch = launchFix(model, runId);
    launches.set(runId, launch);
    try {
        await launch;
    } catch (e) {
        launches.delete(runId);
        throw e;
    }
}
