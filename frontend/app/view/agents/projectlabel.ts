// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Readable project label for display: the Projects-registry name if the cwd matches a registered
// path, else the leaf folder of the cwd. Never surfaces Claude's encoded hash dir name. Pure.

import { normProjectPath } from "./channelderive";

function leaf(cwd: string): string {
    const parts = cwd.replace(/[\\/]+$/, "").split(/[\\/]/);
    return parts[parts.length - 1] ?? "";
}

function normPath(p: string): string {
    return p
        .replace(/[\\/]+$/, "")
        .replace(/\\/g, "/")
        .toLowerCase();
}

// The registered project whose path is, or contains, cwd; "" if none. The most specific path wins, so a
// worktree registered in its own right beats the repo it lives in, while an unregistered worktree nested
// in a repo (orchestrator task dirs, .claude/worktrees) resolves to that repo.
export function registeredProjectFor(cwd: string, projects: Record<string, { path?: string }>): string {
    if (!cwd) return "";
    const want = normPath(cwd);
    let best = "";
    let bestLen = -1;
    for (const [name, pk] of Object.entries(projects ?? {})) {
        if (!pk?.path) continue;
        const p = normPath(pk.path);
        if ((want === p || want.startsWith(p + "/")) && p.length > bestLen) {
            best = name;
            bestLen = p.length;
        }
    }
    return best;
}

export function projectLabel(cwd: string, projects: Record<string, { path?: string }>): string {
    if (!cwd) return "";
    return registeredProjectFor(cwd, projects) || leaf(cwd);
}

// The project a run belongs to: its channel's. The run's own path can be an engine tree outside every project, one
// already removed, so it only stands in while the channel is not loaded. wavesrv names a session's project by the
// same rule (projectNames in pkg/wshrpc/wshserver/sessionruns.go).
export function runProject(
    run: Pick<Run, "projectpath"> | undefined,
    channelPath: string | undefined,
    projects: Record<string, { path?: string }>
): string {
    return projectLabel(channelPath || run?.projectpath || "", projects);
}

// The one name a channel is allowed to show. A channel is storage for "work in this project", so what a
// user reads is the project registered at its path — never the channel's own `name`, which is free text a
// pre-collapse channel could have set to anything. The fallbacks are for channels the registry cannot
// explain: an unregistered or since-removed project keeps rendering as *something* rather than blank.
// Separate from projectLabel above because a channel's miss falls back to its own name, not to a leaf
// folder — a legacy thread's name is a better answer than the last segment of a path nobody registered.
export function channelProjectLabel(
    channel: Channel | null | undefined,
    projects: Record<string, ProjectKeywords>
): string {
    if (channel == null) {
        return "";
    }
    const path = channel.projectpath ?? "";
    if (path !== "") {
        const want = normProjectPath(path);
        for (const [name, p] of Object.entries(projects ?? {})) {
            if (p?.path != null && normProjectPath(p.path) === want) {
                return name;
            }
        }
    }
    return channel.name || channel.oid;
}
