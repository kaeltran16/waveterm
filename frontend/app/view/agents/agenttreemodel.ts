// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure view-model logic for the Agent surface's left tree. No React, no Wave runtime imports.
// Produces group headers, agent rows, each orchestrator run's workers nested under its lead, and a brainstorm's
// builder-check reviewer and judge nested under the brainstorming agent, a /judge's session under the agent it judges,
// and each agent-started worker nested under the agent that started it; subagent children are read from per-block
// atoms in the component (they're ephemeral and keyed by block ORef), so they stay out of this pure helper.

import { displayAgeMs, formatAgeShort, projectOf, type AgentVM } from "./agentsviewmodel";
import type { BuilderCheckRecord } from "./brainstormmodel";
import { finalRowFocusId, finalStageView } from "./finalstage";
import { bareEffortId } from "./initiativecards";
import { jobPlacement, jobUnread } from "./jobsmodel";
import {
    allEndedPlanReviewers,
    BRAINSTORM_JUDGE_ROLE,
    BUILDER_CHECK_ROLE,
    endedReviewerVM,
    endedWorkerId,
    failedWithTranscript,
    holdsTask,
    isEndedWorkerId,
    mergeGateLine,
    MINI_JUDGE_ROLE,
    NO_LINEAGE,
    PLAN_REVIEWER_ROLE,
    planReviewerOf,
    replacedLead,
    roleRunId,
    runProgress,
    workerAsk,
    workerEnded,
    type Lineage,
    type RunInfo,
} from "./runlineage";
import { isTerminal, runComplete } from "./runmodel";
import { ownedWord, runInfoFacts, runWord, type RunWordKey, type WaitOwner, type WordTone } from "./statuswords";

export const UNGROUPED_PROJECT = "ungrouped";

export type AgentTreeRow =
    | { kind: "group"; project: string; count: number; attn: number }
    // `depth` is how many agent-started workers deep it nests under a top-level agent; 0 or absent at the top
    | { kind: "parent"; agent: AgentVM; project: string; depth?: number }
    // a builder check's reviewer or a judge under the brainstorming agent that started it; `stageRole` is which,
    // `state` is that agent's record of it, and `depth` is that agent's
    | {
          kind: "check";
          agent: AgentVM;
          project: string;
          stageRole: string;
          state: BuilderCheckRecord["state"];
          depth?: number;
      }
    // a session driving an autonomous initiative, with the runs it works and the agents it started beneath it.
    // `runs` counts its live and landed runs, `agents` the agents it started, `attn` what asks under it (its own ask
    // aside), and `runsLive` whether a run under it has not landed
    | {
          kind: "conductor";
          agent: AgentVM;
          project: string;
          effort: EffortSummary;
          open: boolean;
          runs: number;
          agents: number;
          attn: number;
          runsLive: boolean;
      }
    // the fold of a conductor's landed runs, last under it
    | { kind: "landed"; project: string; conductorId: string; count: number; open: boolean }
    // an orchestrator lead; `live` counts the run's other sessions at work. A run's rows carry `depth` 1 while the run
    // nests under a conductor, else none
    | { kind: "lead"; agent: AgentVM; project: string; run: RunInfo; open: boolean; live: number; depth?: number }
    // a run whose lead is not in the roster: a plan-path run before its first lead, or one whose land is pending or
    // held once its tabs are closed
    | { kind: "run"; project: string; run: RunInfo; open: boolean; live: number; depth?: number }
    // a task's worker; a done task whose session is gone has no agent. `extras` counts the task's other tabs (its
    // reviewer, an earlier attempt), listed as `nested` rows beneath it while `extrasOpen`. `gate` is a done lane
    // tip's merge gate line (mergeGateLine) while it waits to merge
    | {
          kind: "worker";
          agent?: AgentVM;
          project: string;
          run: RunInfo;
          task: TaskNode;
          gate?: string;
          nested?: boolean;
          extras?: number;
          extrasOpen?: boolean;
          depth?: number;
      }
    // a session the engine started to judge the whole run: its plan reviewer, its final verifier. `outcome` is its
    // verdict once it has one; `lens` is a plan reviewer's, and `round` its round when the review had more than one
    | {
          kind: "stage";
          agent: AgentVM;
          project: string;
          run: RunInfo;
          stageRole: string;
          outcome?: StageOutcome;
          lens?: string;
          round?: number;
          depth?: number;
      }
    // the run's final stage, one per run: `agent` is the current round's verifier session while it is in the roster
    | { kind: "final"; project: string; run: RunInfo; agent?: AgentVM; depth?: number }
    // the fold of what finished: `count` done tasks (`merged` of them merged), the tasks settled without a merge
    // (`skipped`, `cancelled`), and `stages` stages with a verdict, the passed final stage included, `planReviews` of
    // them plan review sessions. `failedReviews` counts the plan review's failed sessions until a later round passes
    | {
          kind: "done";
          project: string;
          run: RunInfo;
          count: number;
          merged: number;
          skipped: number;
          cancelled: number;
          stages: number;
          planReviews: number;
          failedReviews: number;
          open: boolean;
          depth?: number;
      }
    | { kind: "queued"; project: string; run: RunInfo; count: number; open: boolean; depth?: number }
    // a job an agent started (`wsh job start`), under the agent jobPlacement picks; `depth` is its own level, and
    // `under` that agent's id, "" at the top level
    | { kind: "job"; job: Job; project: string; depth: number; under: string };

// TreeFolds is what the human folded: runs whose workers are hidden, runs whose done or queued tasks are listed,
// and tasks (by taskFoldKey) whose other tabs are listed. A done fold is keyed to how many tasks were done when it
// opened, so the next landing closes it: left open, every landing would push the run's live workers further down.
// `collapsed` also holds conductors (by tab id) whose runs are hidden, and `landedOpen` those whose landed runs are listed.
export interface TreeFolds {
    collapsed: ReadonlySet<string>;
    doneOpen: ReadonlyMap<string, number>;
    queuedOpen: ReadonlySet<string>;
    extrasOpen: ReadonlySet<string>;
    landedOpen: ReadonlySet<string>;
}

const NO_FOLDS: TreeFolds = {
    collapsed: new Set(),
    doneOpen: new Map(),
    queuedOpen: new Set(),
    extrasOpen: new Set(),
    landedOpen: new Set(),
};

export function taskFoldKey(runId: string, taskId: string): string {
    return `${runId}:${taskId}`;
}

// splitTaskTabs picks the tab a task's row stands for, its worker, and leaves the rest to nest beneath it. With no
// worker tab left, a done task's row is its ended worker's transcript, so every tab nests; otherwise the first stands in.
function splitTaskTabs(task: TaskNode, agents: AgentVM[]): { primary?: AgentVM; extras: AgentVM[] } {
    const i = agents.findIndex((a) => a.runId != null && a.runId === task.runid);
    if (i >= 0) {
        return { primary: agents[i], extras: agents.filter((_, j) => j !== i) };
    }
    if (task.state === "done") {
        return { primary: undefined, extras: agents };
    }
    const [primary, ...extras] = agents;
    return { primary, extras };
}

type RunItem =
    | { kind: "lead"; agent: AgentVM; project: string; run: RunInfo }
    | { kind: "run"; project: string; run: RunInfo };
type TopItem = { kind: "parent"; agent: AgentVM; project: string } | RunItem;

// A worker waits on the human only when the human holds its question; one asking its lead does not. With
// no digest yet, asking is the only signal there is.
export function workerNeedsYou(run: RunInfo, taskId: string, agent: AgentVM | undefined): boolean {
    if (run.digest == null) {
        return agent?.state === "asking";
    }
    return workerAsk(run.digest, taskId)?.owner === "you";
}

const QUEUED = new Set(["pending", "ready"]);
// settled without landing: nothing more happens to it, so with no tab left it has no row
const DROPPED = new Set(["skipped", "cancelled"]);

type StageAgent = { agent: AgentVM; stageRole: string };

// accepted: the human accepted a failed plan review, so its every session reads as that, not as its own verdict.
// amended: the same for a light review the lead answered by amending the plan, which the human never decided
export type StageOutcome = "passed" | "failed" | "unverified" | "accepted" | "amended";

const STAGE_VERDICT_TEXT: Partial<Record<StageOutcome, string>> = {
    accepted: "accepted by you",
    amended: "amended by the lead",
};

/** Pure: the words a stage row's second line gives its outcome. */
export function stageVerdictText(outcome: StageOutcome | undefined): string | undefined {
    return outcome && (STAGE_VERDICT_TEXT[outcome] ?? outcome);
}

const FINAL_OUTCOMES: Record<string, StageOutcome> = { passed: "passed", unverified: "unverified", failed: "failed" };
const END_REVIEWER_ROLE = "end-reviewer";
// FinalEndReview.state: lost twice reads as failed, and one a human stopped as unverified
const END_REVIEW_OUTCOMES: Record<string, StageOutcome> = {
    passed: "passed",
    failed: "failed",
    lost: "failed",
    stopped: "unverified",
};

/** Pure: a stage session's verdict, or undefined while it is still judging. A plan reviewer reads its own verdict
 *  from its round's reviewers, a final verifier its stage's, an end reviewer its stage's end review. A session from
 *  an earlier round the dag does not keep (every final round, and a plan review stored before past rounds were
 *  kept) reads as failed: a stage gets another round only after one fails. A session the engine replaced within a round is stopped with its tab, so it has no
 *  row to misread. */
export function stageOutcome(
    run: RunInfo,
    stageRole: string,
    agentRunId: string | undefined
): StageOutcome | undefined {
    const cur = stageRole === "plan-reviewer" ? run.dag?.planreview : run.dag?.final;
    if (cur == null || agentRunId == null) {
        return undefined;
    }
    if (stageRole === "plan-reviewer") {
        const review = run.dag.planreview;
        const reviewer = planReviewerOf(review, agentRunId);
        // the human accepted the last round, so an earlier round's reviewer keeps its own verdict
        if (reviewer != null && reviewer.round !== review.round) {
            return reviewer.verdict ?? "failed";
        }
        if (review.state === "accepted") {
            return review.amended ? "amended" : "accepted";
        }
        if (reviewer != null) {
            return reviewer.verdict;
        }
    } else if (stageRole === END_REVIEWER_ROLE) {
        const er = run.dag.final.endreview;
        if (er?.runid === agentRunId) {
            // a pass that could not verify everything, as its step reads
            return er.state === "passed" && er.unverified ? "unverified" : END_REVIEW_OUTCOMES[er.state];
        }
    } else if (run.dag.final.verifierrunid === agentRunId) {
        return FINAL_OUTCOMES[run.dag.final.state];
    }
    return cur.round > 1 ? "failed" : undefined;
}

// stageSubline is a stage row's second line: its verdict, a plan reviewer's round when the review had more than one,
// and age. the row's title already names the role, and is too long to keep a round in view.
export function stageSubline(verdict: string | undefined, age: string | undefined, round?: number): string {
    return [verdict, round != null && `round ${round}`, age].filter(Boolean).join(" · ");
}

// stageRowAge is a stage row's age. An ended reviewer's row has none: the tree has only the dag's record of it,
// which says when it started, not when it ended, so any age would be wrong.
export function stageRowAge(agent: AgentVM, now: number): string | undefined {
    return isEndedWorkerId(agent.id) ? undefined : formatAgeShort(displayAgeMs(agent, now));
}

type JudgedStage = StageAgent & { outcome?: StageOutcome; lens?: string; round?: number };

// history order: a plan review came before any task, a final verification after every one. Plan reviewers sort by
// round, oldest first, a session the dag no longer places (an earlier round of a dag stored before past rounds were
// kept) before every round it does; within a round, and among final verifiers, a failed session comes first
const stageOrder = (a: JudgedStage, b: JudgedStage) =>
    stageGroup(a) - stageGroup(b) || (a.round ?? 0) - (b.round ?? 0) || failedRank(a) - failedRank(b);
const stageGroup = (s: JudgedStage) => (s.stageRole === PLAN_REVIEWER_ROLE ? 0 : 1);
const failedRank = (s: JudgedStage) => (s.outcome === "failed" ? 0 : 1);

function runRows(
    item: RunItem,
    workers: Map<string, AgentVM[]>,
    stages: StageAgent[],
    formerLeads: AgentVM[],
    folds: TreeFolds,
    focusId: string | undefined,
    depth?: number
): { rows: AgentTreeRow[]; members: number; attn: number } {
    const { run, project } = item;
    const tasks = run.dag?.tasks ?? [];
    // a done lane tip at the merge gate has not landed: it stays a live row until it merges
    const atGate = (t: TaskNode) => t.state === "done" && mergeGateLine(run, t.id) != null;
    // a task past its worker is still under way: verifying its merge, or failed and waiting on a judgment. Cleanup
    // reaps its worker's tab with the tree, so it keeps its row with no agent
    const live = tasks.filter(
        (t) =>
            atGate(t) || (t.state !== "done" && (workers.has(t.id) || !(QUEUED.has(t.state) || DROPPED.has(t.state))))
    );
    const done = tasks.filter((t) => t.state === "done" && !atGate(t));
    // settled without landing and with no tab left: listed in the done fold, which the run's progress counts them in
    const dropped = tasks.filter((t) => DROPPED.has(t.state) && !workers.has(t.id));
    // tasks not dispatched yet have no session to open, so they fold away until asked for
    const queued = tasks.filter((t) => QUEUED.has(t.state) && !workers.has(t.id));
    const open = !folds.collapsed.has(run.runId);
    // the stage's row is its current verifier's session while that is in the roster, so the session gets no
    // stage row of its own; a tab an earlier round's verifier left stays a failed stage row
    const final = finalStageView(run.dag, [], 0);
    const verifierRunId = run.dag?.final?.verifierrunid;
    const verifier = final.visible
        ? stages.find((s) => verifierRunId != null && s.agent.runId === verifierRunId)?.agent
        : undefined;
    const finalRow: AgentTreeRow | undefined = final.visible
        ? { kind: "final", project, run, agent: verifier }
        : undefined;
    const finalPassed = finalRow != null && final.tone === "pass";
    // a plan reviewer with a verdict has no tab once the engine stops it, so the dag gives its row
    const tabbed = new Set(stages.map((s) => s.agent.runId));
    const endedReviewers: StageAgent[] = allEndedPlanReviewers(run)
        .filter(({ reviewer }) => !tabbed.has(reviewer.runid))
        .map(({ reviewer }) => ({ agent: endedReviewerVM(run.runId, reviewer), stageRole: PLAN_REVIEWER_ROLE }));
    const judged: JudgedStage[] = [...stages.filter((s) => s.agent !== verifier), ...endedReviewers]
        .map((s) => {
            const reviewer =
                s.stageRole === PLAN_REVIEWER_ROLE ? planReviewerOf(run.dag?.planreview, s.agent.runId) : undefined;
            return {
                ...s,
                outcome: stageOutcome(run, s.stageRole, s.agent.runId),
                lens: reviewer?.lens,
                round: reviewer?.round,
            };
        })
        .sort(stageOrder);
    // a one-round review's rows read as they always have, with no round
    const multiRound = (run.dag?.planreview?.pastrounds?.length ?? 0) > 0;
    const judging = judged.filter((s) => s.outcome == null);
    const finished = judged.filter((s) => s.outcome != null);
    // the row's chip counts sessions, so a task with none (its merge under Verify, a failure waiting on a judgment) is
    // not one of them, nor is a session whose task or stage is over
    const atWork = [
        ...live.flatMap((t) => workers.get(t.id) ?? []),
        ...judging.map((s) => s.agent),
        ...(final.tone === "run" && verifier != null ? [verifier] : []),
    ].filter((a) => a.state !== "idle");
    const head: AgentTreeRow =
        item.kind === "lead"
            ? { kind: "lead", agent: item.agent, project, run, open, live: atWork.length }
            : { kind: "run", project, run, open, live: atWork.length };
    const rows: AgentTreeRow[] = [head];
    // a task's row is its worker's; its reviewer and any tab an earlier attempt left fold beneath it, opening on
    // their own when one of them asks
    const pushTask = (task: TaskNode) => {
        const { primary, extras } = splitTaskTabs(task, workers.get(task.id) ?? []);
        const extrasOpen =
            extras.length > 0 &&
            (folds.extrasOpen.has(taskFoldKey(run.runId, task.id)) || extras.some((a) => a.state === "asking"));
        const gate = mergeGateLine(run, task.id);
        rows.push({ kind: "worker", agent: primary, project, run, task, gate, extras: extras.length, extrasOpen });
        if (extrasOpen) {
            for (const agent of extras) {
                rows.push({ kind: "worker", agent, project, run, task, nested: true });
            }
        }
    };
    const pushStage = ({ agent, stageRole, outcome, lens, round }: JudgedStage) =>
        rows.push({
            kind: "stage",
            agent,
            project,
            run,
            stageRole,
            outcome,
            lens,
            round: multiRound ? round : undefined,
        });
    if (open) {
        // oldest first: what finished, what is running, what is still to come
        if (done.length > 0 || dropped.length > 0 || finished.length > 0 || finalPassed) {
            // the row being read keeps its fold open, or a landing or the stage passing would pull it out from
            // under the reader
            const doneOpen =
                folds.doneOpen.get(run.runId) === done.length ||
                done.some((t) => endedWorkerId(run.runId, t.id) === focusId) ||
                (finalPassed && finalRowFocusId(run, verifier ? [verifier] : []) === focusId);
            const stageCount = finished.length + (finalPassed ? 1 : 0);
            const planReviews = finished.filter((s) => s.stageRole === PLAN_REVIEWER_ROLE);
            // a review that passed is no failure, whatever its earlier rounds said
            const reviewPassed = run.dag?.planreview?.state === "passed";
            rows.push({
                kind: "done",
                project,
                run,
                count: done.length,
                merged: done.filter((t) => t.merged).length,
                skipped: dropped.filter((t) => t.state === "skipped").length,
                cancelled: dropped.filter((t) => t.state === "cancelled").length,
                stages: stageCount,
                planReviews: planReviews.length,
                failedReviews: reviewPassed ? 0 : planReviews.filter((s) => s.outcome === "failed").length,
                open: doneOpen,
            });
            if (doneOpen) {
                finished.filter((s) => s.stageRole === "plan-reviewer").forEach(pushStage);
                done.forEach(pushTask);
                dropped.forEach(pushTask);
                finished.filter((s) => s.stageRole !== "plan-reviewer").forEach(pushStage);
                if (finalPassed) {
                    rows.push(finalRow);
                }
            }
        }
        live.forEach(pushTask);
        // a stage still judging is what the run is doing now, so it sits between what finished and what is to come
        judging.forEach(pushStage);
        // a failed or unverified final stage stays out of the fold: it is what the run is waiting on
        if (finalRow != null && !finalPassed) {
            rows.push(finalRow);
        }
        if (queued.length > 0) {
            const queuedOpen = folds.queuedOpen.has(run.runId);
            rows.push({ kind: "queued", project, run, count: queued.length, open: queuedOpen });
            if (queuedOpen) {
                queued.forEach(pushTask);
            }
        }
    }
    const attn = live.filter((t) => workerNeedsYou(run, t.id, workers.get(t.id)?.[0])).length;
    const agents =
        live.filter((t) => workers.has(t.id)).length +
        judging.length +
        (final.tone === "run" && verifier != null ? 1 : 0);
    const laid = depth ? rows.map((r) => ({ ...r, depth })) : rows;
    // a replaced lead is the run's history, so it sits first beneath the head, a level in as a worker is
    const former: AgentTreeRow[] = open
        ? formerLeads.map((agent) => ({ kind: "parent", agent, project, depth: (depth ?? 0) + 1 }))
        : [];
    return {
        rows: [laid[0], ...former, ...laid.slice(1)],
        members: agents + formerLeads.length,
        attn: attn + formerLeads.filter((a) => a.state === "asking").length,
    };
}

/** Pure: roster -> [group, ...rows] per project. Projects appear in the roster's first-seen order; top-level
 *  rows within a group follow the roster (the session sidebar's order, which does not move when an agent parks),
 *  pinned agents first. A run's workers follow its lead in plan order, and a run with no lead in the roster takes
 *  the place of its first worker. A conductor (an agent whose tab id keys `conductors`) lays out its autonomous runs
 *  on its initiative and the agents it started beneath it, in its own group. `count` is the group's visible agents,
 *  done workers aside; `attn` is how many wait on the human. */
export function buildAgentTree(
    agents: AgentVM[],
    lineage: Lineage = NO_LINEAGE,
    folds: TreeFolds = NO_FOLDS,
    focusId?: string,
    conductors: Record<string, EffortSummary> = {}
): AgentTreeRow[] {
    const leads = new Map<string, AgentVM>();
    // by run id: the run's other lead tabs, ones a relaunch replaced, nested under the run rather than loose rows
    const formerLeads = new Map<string, AgentVM[]>();
    const workers = new Map<string, Map<string, AgentVM[]>>();
    const stages = new Map<string, StageAgent[]>();
    for (const a of agents) {
        const role = lineage.roles[a.id];
        if (role?.kind === "lead" && lineage.runs[role.runId]) {
            if (!leads.has(role.runId) && !replacedLead(lineage.runs[role.runId], a.id)) {
                leads.set(role.runId, a);
            } else {
                formerLeads.set(role.runId, [...(formerLeads.get(role.runId) ?? []), a]);
            }
        } else if (role?.kind === "stage" && lineage.runs[role.leadRunId]) {
            stages.set(role.leadRunId, [
                ...(stages.get(role.leadRunId) ?? []),
                { agent: a, stageRole: role.stageRole },
            ]);
        } else if (role?.kind === "worker" && lineage.runs[role.leadRunId]) {
            let byTask = workers.get(role.leadRunId);
            if (!byTask) {
                byTask = new Map();
                workers.set(role.leadRunId, byTask);
            }
            byTask.set(role.taskId, [...(byTask.get(role.taskId) ?? []), a]);
        }
    }
    // the task's current run leads its agents, so a tab left from an earlier attempt never takes its row
    for (const [runId, byTask] of workers) {
        const run = lineage.runs[runId];
        for (const [taskId, list] of byTask) {
            list.sort((a, b) => Number(holdsTask(run, taskId, b)) - Number(holdsTask(run, taskId, a)));
        }
    }

    // a builder check's reviewer and a judge are runs of their own with no lead, so only the brainstorming agent's
    // record of one links it to that agent. It nests there while the agent has a plain row, and is a plain row once
    // that tab is gone
    type Owned = { owner: AgentVM; stageRole: string; state: BuilderCheckRecord["state"] };
    const checkOwners = new Map<string, Owned>(); // by the record's run id
    for (const a of agents) {
        if (lineage.roles[a.id] != null) {
            continue;
        }
        for (const [stageRole, record] of [
            [BUILDER_CHECK_ROLE, a.builderCheck],
            [BRAINSTORM_JUDGE_ROLE, a.brainstormJudge],
        ] as const) {
            if (record?.runId && !checkOwners.has(record.runId)) {
                checkOwners.set(record.runId, { owner: a, stageRole, state: record.state });
            }
        }
    }
    // a /judge's run names its agent by that agent's Claude session rather than by a record on the agent's tab
    const byId = new Map(agents.map((a) => [a.id, a]));
    for (const [runId, { ownerId, state }] of Object.entries(lineage.judges ?? {})) {
        const owner = byId.get(ownerId);
        if (owner != null && lineage.roles[ownerId] == null && !checkOwners.has(runId)) {
            checkOwners.set(runId, { owner, stageRole: MINI_JUDGE_ROLE, state });
        }
    }
    type Nested = { agent: AgentVM; stageRole: string; state: BuilderCheckRecord["state"] };
    const checks = new Map<string, Nested[]>(); // by the brainstorming agent's id

    const groups: { project: string; items: TopItem[] }[] = [];
    const byProject = new Map<string, TopItem[]>();
    const push = (item: TopItem) => {
        let items = byProject.get(item.project);
        if (!items) {
            items = [];
            byProject.set(item.project, items);
            groups.push({ project: item.project, items });
        }
        items.push(item);
    };
    // a worker nests under the agent that started it while that agent has a plain row: a run's rows and a check's
    // are laid out by their run or brainstorm. Workers whose parents name each other in a loop stay top-level rows
    const isPlain = (a: AgentVM) => {
        const role = lineage.roles[a.id];
        if (role?.kind === "lead") {
            return !lineage.runs[role.runId];
        }
        if (role?.kind === "worker" || role?.kind === "stage") {
            return !lineage.runs[role.leadRunId];
        }
        return !(a.runId != null && checkOwners.has(a.runId));
    };
    const parentOf = (a: AgentVM): AgentVM | undefined => {
        const p = a.parentTabId != null ? byId.get(a.parentTabId) : undefined;
        return p != null && isPlain(p) ? p : undefined;
    };
    const nestsUnder = new Map<string, AgentVM>();
    for (const a of agents) {
        const p = isPlain(a) ? parentOf(a) : undefined;
        if (p == null) {
            continue;
        }
        const seen = new Set([a.id]);
        let up: AgentVM | undefined = p;
        while (up != null && !seen.has(up.id)) {
            seen.add(up.id);
            up = parentOf(up);
        }
        if (up == null) {
            nestsUnder.set(a.id, p);
        }
    }

    // the runs a conductor (or its worker) started nest under it, by the initiative they were stamped with at
    // creation, so a run a human starts on the same initiative stays at the top
    const conductorOf = new Map<string, AgentVM>(); // by the initiative's bare oid
    for (const a of agents) {
        const effort = conductors[a.id];
        const oid = effort ? bareEffortId(effort.oref) : undefined;
        if (oid && !conductorOf.has(oid) && isPlain(a) && !nestsUnder.has(a.id)) {
            conductorOf.set(oid, a);
        }
    }
    const conductorIds = new Set([...conductorOf.values()].map((a) => a.id));
    // a quick run is a plain agent with no run tree, so one its conductor started nests as an agent it started
    for (const a of agents) {
        const c = conductorOf.get(lineage.conducted?.[a.id] ?? "");
        if (c != null && !conductorIds.has(a.id) && !nestsUnder.has(a.id) && isPlain(a)) {
            nestsUnder.set(a.id, c);
        }
    }
    const workersOf = new Map<string, AgentVM[]>(); // by the parent's id, in roster order
    for (const a of agents) {
        const p = nestsUnder.get(a.id);
        if (p != null) {
            workersOf.set(p.id, [...(workersOf.get(p.id) ?? []), a]);
        }
    }
    const nestedRuns = new Map<string, RunItem[]>(); // by the conductor's id, in roster order
    const placeRun = (item: RunItem) => {
        const c = item.run.conductorEffort ? conductorOf.get(item.run.conductorEffort) : null;
        if (c == null) {
            push(item);
            return;
        }
        nestedRuns.set(c.id, [...(nestedRuns.get(c.id) ?? []), item]);
    };

    const placedRuns = new Set<string>();
    for (const a of agents) {
        const role = lineage.roles[a.id];
        if (nestsUnder.has(a.id)) {
            continue;
        }
        if (role?.kind === "lead" && leads.get(role.runId) === a) {
            placedRuns.add(role.runId);
            placeRun({
                kind: "lead",
                agent: a,
                project: projectOf(a) || UNGROUPED_PROJECT,
                run: lineage.runs[role.runId],
            });
        } else if (role != null && lineage.runs[roleRunId(role)]) {
            // a replaced lead, a worker or a stage session: laid out by its run, which it places when no lead does
            const runId = roleRunId(role);
            if (leads.has(runId) || placedRuns.has(runId)) {
                continue;
            }
            placedRuns.add(runId);
            const run = lineage.runs[runId];
            placeRun({ kind: "run", project: run.project || UNGROUPED_PROJECT, run });
        } else if (a.runId != null && checkOwners.has(a.runId)) {
            const { owner, stageRole, state } = checkOwners.get(a.runId);
            checks.set(owner.id, [...(checks.get(owner.id) ?? []), { agent: a, stageRole, state }]);
        } else {
            push({ kind: "parent", agent: a, project: projectOf(a) || UNGROUPED_PROJECT });
        }
    }
    // a run still merging back, or held from it, outlives its tabs; with no tab to order it, it follows its project's rows
    for (const id of lineage.landing ?? []) {
        if (!placedRuns.has(id)) {
            const run = lineage.runs[id];
            placeRun({ kind: "run", project: run.project || UNGROUPED_PROJECT, run });
        }
    }

    // what a top-level item lays out: its rows, and the agents it counts and the asks among them for its group
    type Laid = { rows: AgentTreeRow[]; count: number; attn: number };
    const asking = (a: AgentVM) => a.state === "asking";
    const sum = (laid: Laid[], key: "count" | "attn") => laid.reduce((n, l) => n + l[key], 0);
    const checkRows = (agent: AgentVM, project: string, depth = 0) =>
        (checks.get(agent.id) ?? []).map((n) => ({
            kind: "check" as const,
            project,
            ...n,
            ...(depth ? { depth } : {}),
        }));
    // an agent, its checks, then the workers it started, each a level deeper
    const agentRows = (agent: AgentVM, project: string, depth: number): Laid => {
        const own = checkRows(agent, project, depth);
        const started = (workersOf.get(agent.id) ?? []).map((w) => agentRows(w, project, depth + 1));
        const members = [agent, ...own.map((c) => c.agent)];
        return {
            rows: [
                depth > 0 ? { kind: "parent", agent, project, depth } : { kind: "parent", agent, project },
                ...own,
                ...started.flatMap((s) => s.rows),
            ],
            count: members.length + sum(started, "count"),
            attn: members.filter(asking).length + sum(started, "attn"),
        };
    };
    const runLaid = (item: RunItem, depth?: number): Laid => {
        const r = runRows(
            item,
            workers.get(item.run.runId) ?? new Map(),
            stages.get(item.run.runId) ?? [],
            formerLeads.get(item.run.runId) ?? [],
            folds,
            focusId,
            depth
        );
        const lead = item.kind === "lead" ? item.agent : undefined;
        return { rows: r.rows, count: r.members + (lead ? 1 : 0), attn: r.attn + (lead && asking(lead) ? 1 : 0) };
    };
    // a conductor, its checks, its live runs, the agents it started, then the fold of its landed runs: a landed fold
    // last never pushes the live rows down as it opens
    const conductorRows = (agent: AgentVM, project: string): Laid => {
        const own = checkRows(agent, project);
        const runs = (nestedRuns.get(agent.id) ?? []).map((item) => ({
            landed: runComplete(item.run),
            laid: runLaid({ ...item, project }, 1),
        }));
        const live = runs.filter((r) => !r.landed).map((r) => r.laid);
        const landed = runs.filter((r) => r.landed).map((r) => r.laid);
        const started = (workersOf.get(agent.id) ?? []).map((w) => agentRows(w, project, 1));
        const under = [...live, ...landed, ...started];
        const attn = own.filter((c) => asking(c.agent)).length + sum(under, "attn");
        const open = !folds.collapsed.has(agent.id);
        const rows: AgentTreeRow[] = [
            {
                kind: "conductor",
                agent,
                project,
                effort: conductors[agent.id],
                open,
                runs: runs.length,
                agents: started.length,
                attn,
                runsLive: live.length > 0,
            },
        ];
        if (open) {
            rows.push(...own, ...live.flatMap((l) => l.rows), ...started.flatMap((s) => s.rows));
            if (landed.length > 0) {
                const landedOpen = folds.landedOpen.has(agent.id);
                rows.push({ kind: "landed", project, conductorId: agent.id, count: landed.length, open: landedOpen });
                if (landedOpen) {
                    rows.push(...landed.flatMap((l) => l.rows));
                }
            }
        }
        return { rows, count: 1 + own.length + sum(under, "count"), attn: attn + (asking(agent) ? 1 : 0) };
    };

    const isPinned = (item: TopItem) => item.kind !== "run" && item.agent.pinned === true;
    const rows: AgentTreeRow[] = [];
    for (const g of groups) {
        const laid = [...g.items.filter(isPinned), ...g.items.filter((i) => !isPinned(i))].map((item) =>
            item.kind !== "parent"
                ? runLaid(item)
                : conductorIds.has(item.agent.id)
                  ? conductorRows(item.agent, g.project)
                  : agentRows(item.agent, g.project, 0)
        );
        rows.push(
            { kind: "group", project: g.project, count: sum(laid, "count"), attn: sum(laid, "attn") },
            ...laid.flatMap((l) => l.rows)
        );
    }
    return rows;
}

// the level an agent's row draws its leading column at, as its component pads it
function agentRowLevel(r: AgentTreeRow): number | undefined {
    switch (r.kind) {
        case "parent":
        case "lead":
            return r.depth ?? 0;
        case "conductor":
            return 0;
        case "check":
        case "stage":
            return 1 + (r.depth ?? 0);
        case "worker":
            return (r.nested ? 2 : 1) + (r.depth ?? 0);
        default:
            return undefined;
    }
}

export interface PlacedJobs {
    byAgent: ReadonlyMap<string, Job[]>;
    top: Job[];
}

/** Pure: the jobs jobPlacement nests under each agent's tab, and those it puts at the top level, in start order; a
 *  chunk job with no open tab of its own is in neither. */
export function placeJobs(
    jobs: readonly Job[],
    open: ReadonlySet<string>,
    conductorTabs: Readonly<Record<string, string>>
): PlacedJobs {
    const byAgent = new Map<string, Job[]>();
    const top: Job[] = [];
    for (const job of [...jobs].sort((a, b) => a.startedts - b.startedts)) {
        const place = jobPlacement(job, open, conductorTabs);
        if (place.kind === "agent") {
            byAgent.set(place.tabId, [...(byAgent.get(place.tabId) ?? []), job]);
        } else if (place.kind === "top") {
            top.push(job);
        }
    }
    return { byAgent, top };
}

/** Pure: the jobs an agent's jobs fold hides: all but the unread, whose line waits on the user. */
export function foldableJobs(jobs: readonly Job[]): Job[] {
    return jobs.filter((j) => !jobUnread(j));
}

/** Pure: the tree's rows with each placed job's row right under its agent's row, a level deeper (beside that agent's
 *  background tasks, above its workers), unless that agent's jobs are folded. A job at the top level, or whose agent
 *  has no row here (a fold hides it), leads the tree, so a running job is never out of sight. */
export function withJobRows(rows: AgentTreeRow[], placed: PlacedJobs, folded: ReadonlySet<string>): AgentTreeRow[] {
    const { top } = placed;
    if (top.length === 0 && placed.byAgent.size === 0) {
        return rows;
    }
    const byAgent = new Map(placed.byAgent);
    const out: AgentTreeRow[] = [];
    for (const r of rows) {
        out.push(r);
        const level = agentRowLevel(r);
        const id = "agent" in r ? r.agent?.id : undefined;
        if (level == null || id == null || !byAgent.has(id)) {
            continue;
        }
        const shown = folded.has(id) ? byAgent.get(id).filter(jobUnread) : byAgent.get(id);
        for (const job of shown) {
            out.push({ kind: "job", job, project: r.project, depth: level + 1, under: id });
        }
        byAgent.delete(id);
    }
    const lead = [...top, ...[...byAgent.values()].flat()].sort((a, b) => a.startedts - b.startedts);
    return [...lead.map((job): AgentTreeRow => ({ kind: "job", job, project: "", depth: 0, under: "" })), ...out];
}

const ERROR_STATES = new Set(["failed", "verify-failed", "blocked-merge", "review-failed"]);

/** Pure: the tone a task's worker row draws its dot and second line in: a failure is an error, a stall a warning. */
export function workerRowTone(task: TaskNode): "error" | "warning" | undefined {
    if (ERROR_STATES.has(task.state)) {
        return "error";
    }
    return task.state === "stalled" ? "warning" : undefined;
}

/** Pure: the id a click on the row focuses; none for a fold or header. A done task's worker, or one whose tab its
 *  merge reaped, opens as its ended worker's transcript; the final stage is its verifier's session once that is
 *  in the roster. */
export function rowFocusKey(row: AgentTreeRow): string | undefined {
    switch (row.kind) {
        case "parent":
        case "conductor":
        case "check":
        case "lead":
        case "stage":
            return row.agent.id;
        case "worker": {
            const ended =
                !row.nested &&
                (row.task.state === "done" ||
                    (row.agent == null && (workerEnded(row.task) || failedWithTranscript(row.task))));
            return ended ? endedWorkerId(row.run.runId, row.task.id) : row.agent?.id;
        }
        case "final":
            return finalRowFocusId(row.run, row.agent ? [row.agent] : []);
        default:
            return undefined;
    }
}

/** Pure: what the focus keys step through: the rows' focus keys in the order the tree shows them, then the
 *  terminals, which the tree lists below its groups. */
export function treeFocusOrder(rows: AgentTreeRow[], terminals: AgentVM[]): string[] {
    const keys = rows.map(rowFocusKey).filter((k): k is string => k != null);
    return [...keys, ...terminals.map((t) => t.id)];
}

/** Pure: the done fold's words: what merged, what finished without a merge, what was settled without one, then the
 *  stages with a verdict, and how many of the plan's reviews failed. */
export function doneFoldLabel(
    row: Pick<
        Extract<AgentTreeRow, { kind: "done" }>,
        "count" | "merged" | "skipped" | "cancelled" | "stages" | "planReviews" | "failedReviews"
    >
): string {
    const others = row.stages - row.planReviews;
    const failed = row.failedReviews > 0 ? `, ${row.failedReviews} failed` : "";
    return [
        row.merged > 0 ? `${row.merged} merged` : "",
        row.count - row.merged > 0 ? `${row.count - row.merged} done` : "",
        row.skipped > 0 ? `${row.skipped} skipped` : "",
        row.cancelled > 0 ? `${row.cancelled} cancelled` : "",
        row.planReviews > 0
            ? `${row.planReviews} ${row.planReviews === 1 ? "plan review" : "plan reviews"}${failed}`
            : "",
        others > 0 ? `${others} ${others === 1 ? "review" : "reviews"}` : "",
    ]
        .filter(Boolean)
        .join(" · ");
}

export interface RunRowLine {
    // the fold chip's words; none for a run with no plan, which has nothing to fold
    chip?: string;
    // no word while the row says who stopped beside its title
    text: string;
    // what follows it, each dropped whole when the narrow tree has no room for it
    rest: string[];
    tone: Extract<WordTone, "muted" | "warning" | "error" | "success">;
    // the line whole with whose its wait is, for its tooltip
    title: string;
}

// the words something holds the run at, so its wait has an owner worth naming
const HELD_WORDS = new Set<RunWordKey>(["blocked", "final-failed", "land-held"]);
const ENDED_STAGE = new Set(["done", "finalizing"]);

/** Pure: a run row's second line. The chip counts the sessions at work, or the tasks when none is, and then the line
 *  does not count them again. The text is amber only for a wait that is yours. */
export function runRowLine(
    run: RunInfo,
    { live, leadless, owner }: { live: number; leadless: boolean; owner: WaitOwner | null }
): RunRowLine {
    const { done, total } = runProgress(run.dag);
    const count = `${done}/${total}`;
    const unit = " tasks";
    const chip = run.dag == null ? {} : { chip: live > 0 ? `${live} live` : count + unit };
    const counted = live > 0 && run.dag != null;
    if (run.stopped != null && !isTerminal(run.status)) {
        return counted
            ? { ...chip, text: count, rest: [unit], tone: "muted", title: count + unit }
            : { ...chip, text: "", rest: [], tone: "muted", title: "" };
    }
    const word = runWord(runInfoFacts(run));
    const held = HELD_WORDS.has(word.key) ? owner : null;
    // a plan-path run gets its lead only at its first judgment event, so no lead yet is the normal case
    const waitsForLead = leadless && !isTerminal(run.status) && !ENDED_STAGE.has(run.dag?.status);
    const rest = [
        ...(counted ? [unit] : []),
        ...(waitsForLead ? [run.leadStarted ? " · lead closed" : " · no lead yet"] : []),
    ];
    const line = (text: string) => (counted ? `${text} · ${count}` : text);
    const yours = held === "you" || word.key === "plan-to-approve";
    const tone = word.tone === "success" || word.tone === "error" ? word.tone : yours ? "warning" : "muted";
    return { ...chip, text: line(word.text), rest, tone, title: line(ownedWord(word.text, held)) + rest.join("") };
}

/** Pure: the tree's total for its header, the sum of its groups' counts. */
export function treeAgentCount(rows: AgentTreeRow[]): number {
    return rows.reduce((n, r) => n + (r.kind === "group" ? r.count : 0), 0);
}
