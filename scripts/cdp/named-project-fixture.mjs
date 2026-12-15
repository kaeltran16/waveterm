// A project registered under a name its folder does not have, with runs on its channel, for the scenarios that check
// where a session or a run is filed (sessions-list, hub-runs).
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fstWriteRun, waitForProjectInConfig } from "./scenarios-shared.mjs";

const INIT_ID = "5b9a027d";

// a run tree as an initiative's runs have it, outside the repo and gone
export const INIT_TREE = join(tmpdir(), "verify-arc-wt", `init-${INIT_ID}`);
export const INIT_FOLDER = `init-${INIT_ID}`;

export async function makeNamedProject(h, project) {
    await h.rpc("createproject", { name: project.name, path: project.cwd });
    await waitForProjectInConfig(h, project.name);
    const key = (p) => (p ?? "").replace(/\\/g, "/").toLowerCase();
    const channel = ((await h.rpc("getchannels", null))?.channels ?? []).find((c) => key(c.projectpath) === key(project.cwd));
    if (channel == null) throw new Error(`project ${project.name} has no channel`);
    project.channelId = channel.oid;
}

// a deferred orchestrator run, so no session starts, working in the initiative tree; change edits the stored run
export async function addInitTreeRun(h, project, goal, change = (r) => r) {
    const wslist = await h.rpc("workspacelist", null);
    const created = await h.rpc("createrun", {
        channelid: project.channelId,
        workspaceid: wslist[0].workspacedata.oid,
        goal,
        runtime: "claude",
        mode: "orchestrator",
        deferstart: true,
    });
    const id = created.run.id;
    await fstWriteRun(h, id, (r) => change({ ...r, projectpath: INIT_TREE }));
    return id;
}

// the project first: wavesrv gives a registered project without a channel a new one
export async function dropNamedProject(h, project) {
    const step = async (what, fn) => {
        try {
            await fn();
        } catch (e) {
            console.error(`teardown of project ${project.name}: ${what} failed: ${e?.message ?? e}`);
        }
    };
    await step("delete the project", () => h.rpc("deleteproject", { name: project.name }));
    if (project.channelId) await step("delete the channel", () => h.rpc("deletechannel", { channelid: project.channelId }));
    await step("remove the folder", () => rmSync(project.cwd, { recursive: true, force: true, maxRetries: 3 }));
}
