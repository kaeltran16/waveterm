// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The New initiative window's decisions: what each Approvals choice sends, and what it refuses. Ask me is
// today's paste-and-tick create; Autonomous creates the initiative and starts its conductor in one call.

import type { ParsedChunkLine } from "./effortcreateform";
import { chunkRef } from "./trackeredit";

export type Approval = "ask" | "autonomous";

export const APPROVAL_NOTE: Record<Approval, string> = {
    ask: "You start each chunk’s run yourself.",
    autonomous:
        "A short kickoff with you, then the conductor works it alone. It asks at a check-in, for a parked chunk, and at the end.",
};

export interface NewInitiativeForm {
    approval: Approval;
    title: string;
    project: string;
    ticket: string;
    parent: string;
    goal: string;
    lines: ParsedChunkLine[];
}

// where the conductor's tab opens and which harness it runs
export interface ConductorLaunch {
    workspaceId: string;
    runtime: string;
}

export type FormField = "title" | "goal" | "project";

export type CreatePlan =
    | { ok: true; data: CommandEffortCreateData; followOps: EffortOp[] }
    | { ok: false; problems: Partial<Record<FormField, string>> };

export const bareOid = (s: string) => s.trim().replace(/^effort:/, "");

export function planCreate(form: NewInitiativeForm, launch: ConductorLaunch): CreatePlan {
    const autonomous = form.approval === "autonomous";
    const title = form.title.trim();
    const project = form.project.trim();
    const goal = form.goal.trim();
    const problems: Partial<Record<FormField, string>> = {};
    if (title === "") {
        problems.title = "Title is required";
    }
    if (autonomous && goal === "") {
        problems.goal = "Write what the initiative should achieve";
    }
    // the conductor starts in the project's folder
    if (autonomous && project === "") {
        problems.project = "Pick a project for the conductor to work in";
    }
    if (Object.keys(problems).length > 0) {
        return { ok: false, problems };
    }
    const base: CommandEffortCreateData = {
        title,
        ...(project !== "" ? { project } : {}),
        ...(form.ticket.trim() !== "" ? { ticket: form.ticket.trim() } : {}),
        ...(bareOid(form.parent) !== "" ? { parentoid: bareOid(form.parent) } : {}),
    };
    if (autonomous) {
        // the conductor splits the chunks during the kickoff, so none are seeded
        return {
            ok: true,
            data: { ...base, autonomous: true, goal, workspaceid: launch.workspaceId, runtime: launch.runtime },
            followOps: [],
        };
    }
    return {
        ok: true,
        data: { ...base, chunks: form.lines.map((l) => ({ label: l.label })) },
        followOps: chunkFollowOps(form.lines),
    };
}

export interface CreateCalls {
    create(data: CommandEffortCreateData): Promise<{ effortoid: string }>;
    mutate(effortoid: string, ops: EffortOp[]): Promise<unknown>;
}

// Creates the initiative once: given the oid an earlier submit created (its follow-up then failed), only the
// follow-up is retried against it, so Create again never makes a second initiative. onCreated hears the new oid
// before the follow-up runs.
export async function createInitiative(
    plan: { data: CommandEffortCreateData; followOps: EffortOp[] },
    createdOid: string | null,
    calls: CreateCalls,
    onCreated: (oid: string) => void
): Promise<void> {
    let oid = createdOid;
    if (oid == null) {
        oid = (await calls.create(plan.data)).effortoid;
        onCreated(oid);
    }
    if (plan.followOps.length > 0) {
        await calls.mutate(oid, plan.followOps);
    }
}

// The chunk seed carries neither status nor stage, so both land in one atomic follow-up batch. The seed's order
// is the plan's, so a ref is taken against the lines (an all-digit label sent raw is read as a position).
function chunkFollowOps(lines: ParsedChunkLine[]): EffortOp[] {
    const ref = (label: string) => chunkRef(lines, label);
    return [
        ...lines
            .filter((l) => l.stage !== "")
            .map((l) => ({ op: "setChunkStage", chunk: ref(l.label), stage: l.stage })),
        ...lines.filter((l) => l.checked).map((l) => ({ op: "setChunkStatus", chunk: ref(l.label), status: "done" })),
    ];
}
