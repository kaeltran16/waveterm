// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Run lineage over the live roster: each agent's run and its dag read straight from the object store,
// and the engine's digest for every run in view, which alone knows lanes and who holds a question. The
// digest is reloaded when the dag changes and when a question is raised, forwarded, answered or cleared.

import { globalStore } from "@/app/store/jotaiStore";
import * as WOS from "@/app/store/wos";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { fireAndForget, jsonDeepEqual } from "@/util/util";
import { atom, useAtomValue, type Atom, type PrimitiveAtom } from "jotai";
import { selectAtom } from "jotai/utils";
import { useEffect } from "react";
import { type AgentVM } from "./agentsviewmodel";
import { taskFoldKey, type TreeFolds } from "./agenttreemodel";
import { runIndexAtom } from "./cockpitsessionstore";
import { finalStageRunId } from "./finalstage";
import { runProject } from "./projectlabel";
import { projectsAtom } from "./projectsstore";
import {
    endedReviewerOf,
    endedReviewerVM,
    endedVerifierOf,
    endedVerifierVM,
    endedWorkerVM,
    finalStageVM,
    isEndedWorkerId,
    lineageOf,
    runInfoOf,
    runRoleOf,
    type Lineage,
    type RunInfo,
} from "./runlineage";
import { isOrchestrator, isTerminal } from "./runmodel";
import { runUnfinished } from "./statuswords";

export const runDigestsAtom = atom<Record<string, DagStatusDigest>>({}) as PrimitiveAtom<
    Record<string, DagStatusDigest>
>;

export const treeFoldsAtom = atom<TreeFolds>({
    collapsed: new Set<string>(),
    doneOpen: new Map<string, number>(),
    queuedOpen: new Set<string>(),
    extrasOpen: new Set<string>(),
    landedOpen: new Set<string>(),
}) as PrimitiveAtom<TreeFolds>;

function toggled(set: ReadonlySet<string>, id: string): Set<string> {
    const next = new Set(set);
    if (!next.delete(id)) {
        next.add(id);
    }
    return next;
}

export function toggleRunCollapsed(runId: string): void {
    globalStore.set(treeFoldsAtom, (f) => ({ ...f, collapsed: toggled(f.collapsed, runId) }));
}

// a fold the next landing closed is still in the map under an older count, so open must come from the row
export function toggleRunDoneOpen(runId: string, open: boolean, doneCount: number): void {
    globalStore.set(treeFoldsAtom, (f) => {
        const doneOpen = new Map(f.doneOpen);
        if (open) {
            doneOpen.delete(runId);
        } else {
            doneOpen.set(runId, doneCount);
        }
        return { ...f, doneOpen };
    });
}

export function toggleRunQueuedOpen(runId: string): void {
    globalStore.set(treeFoldsAtom, (f) => ({ ...f, queuedOpen: toggled(f.queuedOpen, runId) }));
}

export function toggleConductorCollapsed(tabId: string): void {
    globalStore.set(treeFoldsAtom, (f) => ({ ...f, collapsed: toggled(f.collapsed, tabId) }));
}

export function toggleConductorLandedOpen(tabId: string): void {
    globalStore.set(treeFoldsAtom, (f) => ({ ...f, landedOpen: toggled(f.landedOpen, tabId) }));
}

// opens what hides a row beneath a conductor: the conductor's own fold, and its landed fold when the row is in it
export function revealUnderConductor(conductorId: string, landed: boolean): void {
    globalStore.set(treeFoldsAtom, (f) => {
        const collapsed = new Set(f.collapsed);
        collapsed.delete(conductorId);
        const landedOpen = landed ? new Set(f.landedOpen).add(conductorId) : f.landedOpen;
        return { ...f, collapsed, landedOpen };
    });
}

export function toggleTaskExtrasOpen(runId: string, taskId: string): void {
    globalStore.set(treeFoldsAtom, (f) => ({ ...f, extrasOpen: toggled(f.extrasOpen, taskFoldKey(runId, taskId)) }));
}

const NO_PATH = atom<string | undefined>(undefined);
const channelPathAtoms = new Map<string, Atom<string | undefined>>();

// channelPathAtom is a channel's project path. Every message and run write bumps the channel, so a reader of the
// channel itself would recompute on each; the path alone does not change.
export function channelPathAtom(channelId: string | undefined): Atom<string | undefined> {
    if (!channelId) {
        return NO_PATH;
    }
    let a = channelPathAtoms.get(channelId);
    if (a == null) {
        a = atom((get) => get(WOS.getWaveObjectAtom<Channel>(WOS.makeORef("channel", channelId)))?.projectpath);
        channelPathAtoms.set(channelId, a);
    }
    return a;
}

// landingRunsAtom is the orchestrator runs whose land is pending or held, which keep a row in the tree with no tab in
// the roster. The polled index says which runs to look at, every unfinished one, and the run object whether it is
// landing now: so a run gets its row as it ends and loses it as it lands, not at the next poll.
const landingRunsAtom = selectAtom(
    atom((get) =>
        get(runIndexAtom)
            .runs.filter((r) => isOrchestrator(r) && runUnfinished(r))
            .map((r) => r.id)
            .filter((id) => {
                const run = get(WOS.getWaveObjectAtom<Run>(WOS.makeORef("run", id)));
                return run != null && isTerminal(run.status) && runUnfinished(run);
            })
    ),
    (ids) => ids,
    jsonDeepEqual
);

// lineageAtomFor derives the lineage of the agents in agentsAtom, and of the runs still landing. Reading a run or dag
// atom loads it on first use, so an agent nests as soon as its run and dag arrive.
export function lineageAtomFor(agentsAtom: Atom<AgentVM[]>): Atom<Lineage> {
    return atom((get) =>
        lineageOf(get(agentsAtom), {
            run: (id) => get(WOS.getWaveObjectAtom<Run>(WOS.makeORef("run", id))),
            // dagoref holds the dag's bare id, whatever its name says
            dag: (id) => get(WOS.getWaveObjectAtom<TaskGroup>(WOS.makeORef("dag", id))),
            block: (id) => get(WOS.getWaveObjectAtom<Block>(WOS.makeORef("block", id))),
            digests: get(runDigestsAtom),
            channelPath: (id) => get(channelPathAtom(id)),
            projects: get(projectsAtom),
            landing: get(landingRunsAtom),
        })
    );
}

export interface RunInfoRead {
    run: RunInfo | undefined;
    loaded: boolean;
}

const runInfoAtoms = new Map<string, Atom<RunInfoRead>>();

// runInfoAtom is one run by its id, whether or not an agent of it is in the roster. A run Arc cannot find reads
// undefined once loaded; until its dag has loaded too, the run is not loaded, so it never reads as dag-less.
export function runInfoAtom(runId: string): Atom<RunInfoRead> {
    let a = runInfoAtoms.get(runId);
    if (a == null) {
        a = atom((get) => {
            const oref = WOS.makeORef("run", runId);
            const run = get(WOS.getWaveObjectAtom<Run>(oref));
            const dagOref = run?.dagoref ? WOS.makeORef("dag", run.dagoref) : undefined;
            const dag = dagOref ? get(WOS.getWaveObjectAtom<TaskGroup>(dagOref)) : undefined;
            const loaded =
                !get(WOS.getWaveObjectLoadingAtom(oref)) &&
                (dagOref == null || !get(WOS.getWaveObjectLoadingAtom(dagOref)));
            if (run == null) {
                return { run: undefined, loaded };
            }
            const project = runProject(run, get(channelPathAtom(run.channeloid)), get(projectsAtom));
            return { run: runInfoOf(runId, run, dag, get(runDigestsAtom)[runId], project), loaded };
        });
        runInfoAtoms.set(runId, a);
    }
    return a;
}

// a lead's changes are its run's, which its workers made; merged counts the tasks merged into the run's tree so far,
// so a reader knows when the run's changes grew
export interface LeadRun {
    run: Run;
    merged: number;
}

const leadRunAtoms = new Map<string, Atom<LeadRun | undefined>>();

// leadRunAtom is the run an agent leads, by the agent's runId; undefined when the agent is not its lead, or the run has
// no base commit yet to read its changes from
export function leadRunAtom(runId: string): Atom<LeadRun | undefined> {
    let a = leadRunAtoms.get(runId);
    if (a == null) {
        a = atom((get) => {
            const run = get(WOS.getWaveObjectAtom<Run>(WOS.makeORef("run", runId)));
            const dag = run?.dagoref
                ? get(WOS.getWaveObjectAtom<TaskGroup>(WOS.makeORef("dag", run.dagoref)))
                : undefined;
            if (!run?.basecommit || runRoleOf(run, dag)?.kind !== "lead") {
                return undefined;
            }
            return { run, merged: (dag?.tasks ?? []).filter((t) => t.merged).length };
        });
        leadRunAtoms.set(runId, a);
    }
    return a;
}

const NO_RUN = atom<RunInfoRead>({ run: undefined, loaded: true });

// useRunInfo reads one run by its id and keeps its digest current while the caller is mounted.
export function useRunInfo(runId: string | null): RunInfoRead {
    const read = useAtomValue(runId ? runInfoAtom(runId) : NO_RUN);
    useRunDigests(read.run ? [read.run] : []);
    return read;
}

// runTranscriptPathsAtom holds each child run's transcript path once looked up, "" when none was found.
export const runTranscriptPathsAtom = atom<Record<string, string>>({}) as PrimitiveAtom<Record<string, string>>;

// loadRunTranscriptPath looks a child run's transcript up by the session id it was launched under.
export function loadRunTranscriptPath(channelId: string, runId: string): void {
    if (runId in globalStore.get(runTranscriptPathsAtom)) {
        return;
    }
    fireAndForget(async () => {
        let path = "";
        try {
            path = (await RpcApi.RunTranscriptPathCommand(TabRpcClient, { channelid: channelId, runid: runId })) ?? "";
        } catch (err) {
            console.warn(`finding the transcript of run ${runId} failed`, err);
        }
        globalStore.set(runTranscriptPathsAtom, (prev) => ({ ...prev, [runId]: path }));
    });
}

export interface EndedWorker {
    agent: AgentVM;
    // the files its run sealed; the worktree it changed them in is gone
    files: EvidenceFile[];
    // the lane branch it committed on, deleted with the worktree; runs launched before it was recorded have none
    branch?: string;
}

// endedWorkerAtomFor is the done task's worker, or the ended plan reviewer, the surface is focused on, if the
// focus is one.
export function endedWorkerAtomFor(
    focusIdAtom: Atom<string | undefined>,
    lineageAtom: Atom<Lineage>
): Atom<EndedWorker | undefined> {
    return atom((get) => {
        const id = get(focusIdAtom);
        const lineage = get(lineageAtom);
        const role = id ? lineage.roles[id] : undefined;
        if (!isEndedWorkerId(id ?? "")) {
            return undefined;
        }
        if (role?.kind === "stage") {
            const run = lineage.runs[role.leadRunId];
            const verifierRunId = run ? endedVerifierOf(run, id) : undefined;
            if (verifierRunId != null) {
                const child = get(WOS.getWaveObjectAtom<Run>(WOS.makeORef("run", verifierRunId)));
                const path = get(runTranscriptPathsAtom)[verifierRunId];
                return { agent: endedVerifierVM(run.runId, verifierRunId, child, path), files: [] };
            }
            const reviewer = run ? endedReviewerOf(run, id) : undefined;
            if (reviewer == null) {
                return undefined;
            }
            const child = get(WOS.getWaveObjectAtom<Run>(WOS.makeORef("run", reviewer.runid)));
            const path = get(runTranscriptPathsAtom)[reviewer.runid];
            return { agent: endedReviewerVM(run.runId, reviewer, child, path), files: [] };
        }
        if (role?.kind !== "worker") {
            return undefined;
        }
        const run = lineage.runs[role.leadRunId];
        const task = run.dag?.tasks?.find((t) => t.id === role.taskId);
        if (task == null) {
            return undefined;
        }
        const child = task.runid ? get(WOS.getWaveObjectAtom<Run>(WOS.makeORef("run", task.runid))) : undefined;
        const path = task.runid ? get(runTranscriptPathsAtom)[task.runid] : undefined;
        return {
            agent: endedWorkerVM(run.runId, task, child, path),
            files: child?.evidence?.files ?? [],
            branch: child?.branch || undefined,
        };
    });
}

export interface FocusedFinalStage {
    run: RunInfo;
    agent: AgentVM;
}

// finalStageAtomFor is the final stage the surface is focused on by the stage's own id, if the focus is one.
export function finalStageAtomFor(
    focusIdAtom: Atom<string | undefined>,
    lineageAtom: Atom<Lineage>
): Atom<FocusedFinalStage | undefined> {
    return atom((get) => {
        const id = get(focusIdAtom) ?? "";
        const runId = finalStageRunId(id);
        if (runId == null) {
            return undefined;
        }
        const lineage = get(lineageAtom);
        const run = lineage.runs[runId];
        // no role: the run has left the roster, or its stage has no row
        return run != null && lineage.roles[id] != null ? { run, agent: finalStageVM(runId) } : undefined;
    });
}

const loadTokens = new Map<string, number>();

// loadRunDigest fetches a run's digest; only the newest request per run may land, so a slow response
// cannot put back a question that was answered since.
function loadRunDigest(channelId: string, runId: string): void {
    const token = (loadTokens.get(runId) ?? 0) + 1;
    loadTokens.set(runId, token);
    fireAndForget(async () => {
        try {
            const rtn = await RpcApi.DagStatusCommand(TabRpcClient, { channelid: channelId, runid: runId });
            if (loadTokens.get(runId) !== token) {
                return;
            }
            globalStore.set(runDigestsAtom, (prev) => ({ ...prev, [runId]: rtn.digest }));
        } catch (err) {
            // the held digest stays: lanes and question owners are only ever as stale as the last load
            console.warn(`loading digest for run ${runId} failed`, err);
        }
    });
}

const QUESTION_EVENT_KINDS = new Set(["child-ask", "child-answered", "child-ask-cleared", "task-forwarded"]);

// useRunDigests keeps the digest of every run in view current while the caller is mounted.
export function useRunDigests(runs: RunInfo[]): void {
    const withDag = runs.filter((r) => r.dag != null && r.channelId);
    const versionKey = withDag.map((r) => `${r.runId}:${r.dag!.version}`).join(",");
    useEffect(() => {
        for (const r of withDag) {
            loadRunDigest(r.channelId, r.runId);
        }
    }, [versionKey]);

    const runKey = withDag.map((r) => `${r.runId}:${r.channelId}`).join(",");
    useEffect(() => {
        const unsubs = withDag.flatMap((r) => {
            const scope = WOS.makeORef("run", r.runId);
            const reload = () => loadRunDigest(r.channelId, r.runId);
            return [
                waveEventSubscribeSingle({ eventType: "dag:child-ask", scope, handler: reload }),
                waveEventSubscribeSingle({
                    eventType: "run:event",
                    scope,
                    handler: (event) => {
                        const kind = (event.data as RunEventData | undefined)?.event?.kind;
                        if (kind && QUESTION_EVENT_KINDS.has(kind)) {
                            reload();
                        }
                    },
                }),
            ];
        });
        return () => unsubs.forEach((unsub) => unsub());
    }, [runKey]);
}
