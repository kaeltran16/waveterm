// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The report's change map, read from git by the backend on each open and held here per effort oref, and the openers
// its refs and links use: a range or a commit on the Diff surface, a run's row.

import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { fireAndForget } from "@/util/util";
import { atom, useAtomValue, type PrimitiveAtom } from "jotai";
import { useEffect } from "react";
import { openDiff, projectDiffScope } from "./agentdiffnav";
import type { AgentsViewModel } from "./agents";
import { selectCompareFile, setCompareRefs } from "./comparestore";
import { hasRange, type ChangeMapState, type ReportRef } from "./conductorreportmodel";
import type { CompareForm } from "./diffcontent";
import { projectsAtom } from "./projectsstore";
import { openWorkRef } from "./workrefnav";

const EFFORT_PREFIX = "effort:";
const RUN_PREFIX = "run:";
// the backend's git reads run detached from the rpc budget on its 60 s changeMapTimeout; waiting past it lets the
// server's own error arrive instead of this side's timeout
const CHANGE_MAP_TIMEOUT_MS = 75_000;
// a commit against its first parent, as the Diff surface reads a commit row
const FIRST_PARENT = "^";
const LOADING: ChangeMapState = { kind: "loading" };

// key: the autonomy state and merge commit it was read under, since the range moves with them
export type ChangeMapEntry = { key: string; state: ChangeMapState };
export const changeMapAtom = atom(new Map<string, ChangeMapEntry>()) as PrimitiveAtom<Map<string, ChangeMapEntry>>;

// a footer Merge turns a branch in review into its merge commit, so the map re-reads the merged range
export const changeMapKey = (a: EffortAutonomy | undefined): string => `${a?.state ?? ""}|${a?.merge?.commit ?? ""}`;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
// the newest load per oref wins; an older one landing late is dropped
const generation = new Map<string, number>();

function put(oref: string, entry: ChangeMapEntry) {
    const next = new Map(globalStore.get(changeMapAtom));
    next.set(oref, entry);
    globalStore.set(changeMapAtom, next);
}

export async function loadChangeMap(effortOid: string, key: string): Promise<void> {
    const oref = EFFORT_PREFIX + effortOid;
    const gen = (generation.get(oref) ?? 0) + 1;
    generation.set(oref, gen);
    const cached = globalStore.get(changeMapAtom).get(oref);
    // a refetch of the same range keeps its map on screen, and keeps it when it fails, as effortDetailAtom does
    const keep = cached?.key === key && cached.state.kind === "ok";
    if (!keep) {
        put(oref, { key, state: LOADING });
    }
    try {
        const map = await RpcApi.EffortChangeMapCommand(
            TabRpcClient,
            { effortoid: effortOid },
            { timeout: CHANGE_MAP_TIMEOUT_MS }
        );
        if (generation.get(oref) === gen) {
            put(oref, { key, state: { kind: "ok", map } });
        }
    } catch (e) {
        if (generation.get(oref) !== gen) {
            return;
        }
        if (keep) {
            console.warn(`change map: refetch of ${oref} failed, keeping the cached map`, e);
            return;
        }
        put(oref, { key, state: { kind: "error", message: message(e) } });
    }
}

// read on each open, and again when the range moves; only a report has a map
export function useChangeMap(effort: Effort): ChangeMapState {
    const oref = EFFORT_PREFIX + effort.oid;
    const key = changeMapKey(effort.autonomy);
    const wanted = effort.autonomy?.reportdata != null;
    const entry = useAtomValue(changeMapAtom).get(oref);
    useEffect(() => {
        if (wanted) {
            fireAndForget(() => loadChangeMap(effort.oid, key));
        }
    }, [effort.oid, key, wanted]);
    return entry?.key === key ? entry.state : LOADING;
}

function openCompare(
    model: AgentsViewModel,
    name: string,
    cwd: string,
    r: { base: string; head: string; form: CompareForm },
    file?: string
) {
    const scope = projectDiffScope(name, cwd);
    openDiff(model, { ...scope, range: { kind: "compare", ...r, from: scope.range } });
    fireAndForget(async () => {
        await setCompareRefs(cwd, r.base, r.head);
        if (file) {
            selectCompareFile(file);
        }
    });
}

// Open the diff, and Diff of these on one of its files: the map's own range as a project compare
export function openChangeRange(model: AgentsViewModel, effort: Effort, map: EffortChangeMap, file?: string): void {
    if (!hasRange(map)) return;
    openCompare(
        model,
        effort.project || map.cwd,
        map.cwd,
        { base: map.base, head: map.head, form: map.form as CompareForm },
        file
    );
}

// the repo a commit ref is read in: the map's root once read, else the initiative's registered project
export function reportRepo(effort: Effort, map: EffortChangeMap | null): string | null {
    return map?.cwd || (effort.project && globalStore.get(projectsAtom)[effort.project]?.path) || null;
}

// a run ref goes to its run's row, a commit to the Diff surface on it against its first parent; a chunk is the
// host's, since the tab decides where its plan opens
export function openReportRef(
    model: AgentsViewModel,
    effort: Effort,
    ref: ReportRef,
    repo: string | null,
    onChunk: (n: number) => void
): void {
    switch (ref.kind) {
        case "chunk":
            onChunk(ref.n);
            return;
        case "run":
            openWorkRef(model, { kind: "run", oref: RUN_PREFIX + ref.id, ts: 0 });
            return;
        case "commit":
            if (repo != null) {
                openCompare(model, effort.project || repo, repo, {
                    base: ref.sha + FIRST_PARENT,
                    head: ref.sha,
                    form: "tips",
                });
            }
    }
}
