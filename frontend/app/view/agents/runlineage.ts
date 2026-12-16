// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure lineage for the Agent surface: which roster agents lead an orchestrator run and which work a task
// under one. Read from the run a tab was spawned for (jarvis:runoref) and that run's dag, with the
// engine's digest for what only it knows: lanes and who holds a question. No React, no Wave runtime.

import { modelLabel } from "@/app/view/agents/session-models/sessionviewmodel";
import { headline } from "@/app/view/jarvis/effortfeed";
import { formatAgeShort, projectOf, type AgentVM } from "./agentsviewmodel";
import type { BuilderCheckRecord } from "./brainstormmodel";
import { finalStageId, finalStageView } from "./finalstage";
import { sessionIdFromTranscript } from "./launch";
import { runProject } from "./projectlabel";
import { runStopped, type StoppedAgent } from "./runstopped";
import { planReviewLensTitle } from "./runtimeline";

// a stage session judges the whole run rather than one task: its plan reviewer, its final verifier
export type RunRole =
    | { kind: "lead"; runId: string }
    | { kind: "worker"; leadRunId: string; taskId: string }
    | { kind: "stage"; leadRunId: string; stageRole: string };

// RunInfo is one orchestrator run as the tree and header show it, keyed by the lead's run id.
export interface RunInfo {
    runId: string;
    channelId: string;
    title: string;
    // its channel's project (runProject)
    project: string;
    // whether the run has ever had a lead session, so a run with none in the roster can say which it is
    leadStarted?: boolean;
    mode?: string;
    // whether the run names a dag, loaded yet or not: an orchestrator run with none has no plan in
    planIn?: boolean;
    // the run's own status, the only truth for a run that has no dag to measure progress against
    status?: string;
    // the run's own wave/<runId> tree, when its lanes land there instead of the checkout
    landPath?: string;
    // the branch the run lands back into
    base?: string;
    // where the run's branch stands on its way back into its base, once the run is done
    land?: RunLand;
    // the lead run's pin for its workers; the dag's own wins once it exists, and none means they run as the lead
    workerRoute?: RoutePin;
    // whether title is the plan's (the dag has loaded, or the run took its title at submit) rather than the goal's
    planTitled?: boolean;
    // the autonomous initiative whose conductor (or a worker of it) started the run, by its bare oid
    conductorEffort?: string;
    // the task a task's child run works, so its Open DAG lands on it
    taskId?: string;
    // the tabs the run's phases name: its current lead's. A relaunch drops the dead lead's tab from them but leaves
    // it open, still stamped with the run, for the human to read
    leadTabIds?: string[];
    // the run's own agent, when it stopped with the run unfinished
    stopped?: StoppedAgent;
    dag?: TaskGroup;
    digest?: DagStatusDigest;
}

export interface Lineage {
    roles: Record<string, RunRole>; // by agent id
    runs: Record<string, RunInfo>; // by lead run id
    judges?: Record<string, JudgeLink>; // by the judge's run id
    // by agent id: the initiative, by bare oid, whose conductor started the quick run a plain agent works
    conducted?: Record<string, string>;
    // the ids of `runs` still merging back, or held from it: each keeps a row with none of its tabs in the roster
    landing?: string[];
}

// a /judge's session and the agent it judges, which its run names by that agent's Claude session
export interface JudgeLink {
    ownerId: string;
    state: BuilderCheckRecord["state"];
}

export const NO_LINEAGE: Lineage = { roles: {}, runs: {} };

const TAB_OREF_PREFIX = "tab:";

// runInfoOf is a run as the tree, the header and the brainstorm's Run step show it, from the lead's run, its dag, the
// engine's digest and its project's name.
export function runInfoOf(
    runId: string,
    leadRun: Run | undefined,
    dag: TaskGroup | undefined,
    digest: DagStatusDigest | undefined,
    project: string
): RunInfo {
    const role = runRoleOf(leadRun, dag, leadRun?.taskid);
    return {
        runId,
        channelId: leadRun?.channeloid || "",
        title: runTitle(leadRun, dag),
        project,
        leadStarted: (leadRun?.phases ?? []).some((p) => (p.workerorefs ?? []).length > 0),
        mode: leadRun?.mode,
        planIn: leadRun?.dagoref ? true : undefined,
        status: leadRun?.status,
        landPath: leadRun?.landpath,
        base: leadRun?.basebranch || undefined,
        land: leadRun?.land,
        workerRoute: leadRun?.workerroute,
        planTitled: dag != null || runPlanTitle(leadRun, undefined) !== "",
        conductorEffort: leadRun?.conductoreffort || undefined,
        taskId: role?.kind === "worker" ? role.taskId : undefined,
        leadTabIds: (leadRun?.phases ?? [])
            .flatMap((p) => p.workerorefs ?? [])
            .filter((o) => o.startsWith(TAB_OREF_PREFIX))
            .map((o) => o.slice(TAB_OREF_PREFIX.length)),
        stopped: runStopped(leadRun) ?? undefined,
        dag,
        digest,
    };
}

// runRoleOf is an agent's part in a run. A dag's owning run is its lead's, a run the engine started for a stage
// is that stage's, and any other run holding the dag is a task's child run. An orchestrator run with no dag yet,
// or whose dag has not loaded, is a lead.
// Anything else is a plain agent: a Quick run, or a child the engine no longer links that carries no task id.
export function runRoleOf(run: Run | undefined, dag: TaskGroup | undefined, stampedTaskId?: string): RunRole | null {
    if (run == null) {
        return null;
    }
    if (run.dagoref && dag != null) {
        if (dag.runid === run.oid) {
            return { kind: "lead", runId: run.oid };
        }
        if (run.stagerole) {
            return { kind: "stage", leadRunId: dag.runid, stageRole: run.stagerole };
        }
        const tasks = dag.tasks ?? [];
        // a task's reviewer works that task too, so it nests under the lead beside the worker it follows. the
        // engine unlinks a run once it is over (a verdict applied, a retry dispatched) while its tab can live on,
        // and a relaunch leaves such a tab for good; the task id stamped on it at spawn still places it
        const task =
            tasks.find((t) => t.runid === run.oid || t.reviewrunid === run.oid) ??
            (stampedTaskId ? tasks.find((t) => t.id === stampedTaskId) : undefined);
        return task ? { kind: "worker", leadRunId: dag.runid, taskId: task.id } : null;
    }
    return run.mode === "orchestrator" ? { kind: "lead", runId: run.oid } : null;
}

// LineageReads is what lineageOf reads from the object store; a read of something not loaded yet is undefined.
export interface LineageReads {
    run(id: string): Run | undefined;
    dag(id: string): TaskGroup | undefined; // by the dag's bare id, as a run's dagoref holds it
    block(id: string): Block | undefined;
    digests: Record<string, DagStatusDigest>;
    channelPath(id: string): string | undefined; // the project path of a channel
    projects: Record<string, { path?: string }>;
    landing?: string[]; // the ids of the orchestrator runs whose land is pending or held
}

// dagTaskRoleOf places a run from a dag already in view: a lead's dag names each task's current run and reviewer.
function dagTaskRoleOf(runId: string, runs: Record<string, RunInfo>): RunRole | null {
    for (const run of Object.values(runs)) {
        const task = run.dag?.tasks?.find((t) => t.runid === runId || t.reviewrunid === runId);
        if (task) {
            return { kind: "worker", leadRunId: run.runId, taskId: task.id };
        }
    }
    return null;
}

// lineageOf is the lineage of the roster's agents. A worker tab joins the roster before its own run object loads;
// the lead's dag already names that run, so the tab is placed in its task's row from its first frame instead of
// rendering as a row of its own that moves once the run arrives.
export function lineageOf(
    agents: Pick<AgentVM, "id" | "runId" | "blockId" | "transcriptPath">[],
    reads: LineageReads
): Lineage {
    const roles: Record<string, RunRole> = {};
    const runs: Record<string, RunInfo> = {};
    const unplaced: { id: string; runId: string; run?: Run }[] = [];
    for (const a of agents) {
        if (!a.runId) {
            continue;
        }
        const run = reads.run(a.runId);
        const dag = run?.dagoref ? reads.dag(run.dagoref) : undefined;
        const block = a.blockId ? reads.block(a.blockId) : undefined;
        const role = runRoleOf(run, dag, block?.meta?.["agent:taskid"]);
        if (role == null) {
            unplaced.push({ id: a.id, runId: a.runId, run });
            continue;
        }
        roles[a.id] = role;
        const leadRunId = roleRunId(role);
        if (runs[leadRunId]) {
            continue;
        }
        const leadRun = role.kind === "lead" ? run : reads.run(leadRunId);
        const channelId = leadRun?.channeloid || run.channeloid || "";
        const project = runProject(leadRun, reads.channelPath(channelId), reads.projects);
        runs[leadRunId] = { ...runInfoOf(leadRunId, leadRun, dag, reads.digests[leadRunId], project), channelId };
    }
    // after the loop, so a tab is placed whichever side of its lead it sits in the roster
    const conducted: Record<string, string> = {};
    for (const a of unplaced) {
        const role = dagTaskRoleOf(a.runId, runs);
        if (role != null) {
            roles[a.id] = role;
        } else if (a.run?.conductoreffort && !a.run.dagoref) {
            conducted[a.id] = a.run.conductoreffort;
        }
    }
    const landing = (reads.landing ?? []).filter((id) => reads.run(id) != null);
    for (const id of landing) {
        const run = reads.run(id);
        const project = runProject(run, reads.channelPath(run.channeloid), reads.projects);
        const dag = run.dagoref ? reads.dag(run.dagoref) : undefined;
        runs[id] ??= runInfoOf(id, run, dag, reads.digests[id], project);
    }
    return {
        roles: { ...roles, ...endedRoles(runs), ...finalStageRoles(runs) },
        runs,
        judges: judgesOf(agents, reads),
        conducted,
        landing,
    };
}

const CLAUDE_LEAD_PREFIX = "claude:";

// a judge's run ends done with its report, or is stopped; one that ended without a report gave no verdict
function judgeRunState(run: Run): JudgeLink["state"] {
    if (run.status === "done") {
        return run.report ? "answered" : "failed";
    }
    return run.status === "cancelled" || run.status === "blocked" ? "failed" : "reading";
}

// judgesOf links each /judge session in the roster to the agent whose Claude session its run's brainstormlead
// names, as a brainstorm judge is linked by its agent's tab meta
function judgesOf(agents: Pick<AgentVM, "id" | "runId" | "transcriptPath">[], reads: LineageReads) {
    const bySession = new Map<string, string>(); // agent id by its Claude session id
    for (const a of agents) {
        const session = sessionIdFromTranscript(a.transcriptPath);
        if (session && !bySession.has(session)) {
            bySession.set(session, a.id);
        }
    }
    const judges: Record<string, JudgeLink> = {};
    for (const a of agents) {
        const run = a.runId ? reads.run(a.runId) : undefined;
        const lead = run?.brainstormlead ?? "";
        if (run?.stagerole !== MINI_JUDGE_ROLE || !lead.startsWith(CLAUDE_LEAD_PREFIX)) {
            continue;
        }
        const ownerId = bySession.get(lead.slice(CLAUDE_LEAD_PREFIX.length));
        if (ownerId != null && ownerId !== a.id) {
            judges[a.runId] = { ownerId, state: judgeRunState(run) };
        }
    }
    return judges;
}

// holdsTask reports whether agent's run is the one taskId currently points at, its worker or its reviewer, rather
// than a tab left from an earlier attempt or a finished review.
export function holdsTask(run: RunInfo, taskId: string, agent: Pick<AgentVM, "runId">): boolean {
    const task = run.dag?.tasks?.find((t) => t.id === taskId);
    return task != null && agent.runId != null && (task.runid === agent.runId || task.reviewrunid === agent.runId);
}

// replacedLead reports a tab stamped as run's lead that a relaunch replaced: the run names its lead's tab, and not
// this one. A run naming none (between a relaunch's clear and its spawn) replaces nobody.
export function replacedLead(run: Pick<RunInfo, "leadTabIds"> | undefined, agentId: string): boolean {
    const named = run?.leadTabIds ?? [];
    return named.length > 0 && !named.includes(agentId);
}

// leadAgentOf finds the roster agent leading runId, if it is in the roster: the tab the run names before any a
// relaunch replaced.
export function leadAgentOf<T extends { id: string }>(lineage: Lineage, agents: T[], runId: string): T | undefined {
    const leads = agents.filter((a) => {
        const role = lineage.roles[a.id];
        return role?.kind === "lead" && role.runId === runId;
    });
    return leads.find((a) => !replacedLead(lineage.runs[runId], a.id)) ?? leads[0];
}

// runAgentOf is the roster agent of a run outside any run tree, a quick run's one agent: an agent with a role is a
// lead's, a worker's or a stage session's, and opens as part of its tree
export function runAgentOf<T extends { id: string; runId?: string }>(
    lineage: Lineage,
    agents: T[],
    runId: string
): T | undefined {
    return agents.find((a) => a.runId === runId && lineage.roles[a.id] == null);
}

// agentProject is the project an agent is shown under. A worker's or stage session's own is an engine tree, so
// it reads its lead's, else its run's.
export function agentProject(lineage: Lineage, agents: AgentVM[], agent: AgentVM): string {
    const role = lineage.roles[agent.id];
    if (role == null || role.kind === "lead") {
        return projectOf(agent);
    }
    const lead = leadAgentOf(lineage, agents, role.leadRunId);
    return lead ? projectOf(lead) : (lineage.runs[role.leadRunId]?.project ?? "");
}

// taskAgentOf finds the roster agent working taskId of runId, if it is in the roster: the task's current one
// before a tab an earlier run left on it.
export function taskAgentOf<T extends { id: string; runId?: string }>(
    lineage: Lineage,
    agents: T[],
    runId: string,
    taskId: string
): T | undefined {
    const onTask = agents.filter((a) => {
        const role = lineage.roles[a.id];
        return role?.kind === "worker" && role.leadRunId === runId && role.taskId === taskId;
    });
    const run = lineage.runs[runId];
    return (run && onTask.find((a) => holdsTask(run, taskId, a))) ?? onTask[0];
}

// roleRunId is the run an agent's role belongs to, keyed by its lead's run id.
export function roleRunId(role: RunRole): string {
    return role.kind === "lead" ? role.runId : role.leadRunId;
}

// runAgentsOf is every roster tab a run still holds: its lead, its tasks' tabs and its stage sessions.
export function runAgentsOf<T extends { id: string }>(lineage: Lineage, agents: T[], runId: string): T[] {
    return agents.filter((a) => {
        const role = lineage.roles[a.id];
        return role != null && roleRunId(role) === runId;
    });
}

// leadRunTabIds is every tab of the run agentId leads, its own included, when the run holds any besides the lead:
// closing the lead alone would leave those nested under a lead-less run row. Undefined for anything else.
export function leadRunTabIds<T extends { id: string }>(
    lineage: Lineage,
    agents: T[],
    agentId: string
): string[] | undefined {
    const role = lineage.roles[agentId];
    if (role?.kind !== "lead") {
        return undefined;
    }
    const ids = runAgentsOf(lineage, agents, role.runId).map((a) => a.id);
    return ids.length > 1 ? ids : undefined;
}

const ENDED_WORKER_PREFIX = "ended:";

// endedWorkerId is what a done task's worker is focused by. Its session has ended, so the surface reads it back
// from its transcript, whether or not its tab is still in the roster.
export function endedWorkerId(runId: string, taskId: string): string {
    return `${ENDED_WORKER_PREFIX}${runId}:${taskId}`;
}

export function isEndedWorkerId(id: string): boolean {
    return id.startsWith(ENDED_WORKER_PREFIX);
}

// endedRowRunId is the lead run an ended row's id names: every ended id is ended:<run>:<rest>
export function endedRowRunId(id: string): string | undefined {
    if (!isEndedWorkerId(id)) {
        return undefined;
    }
    const rest = id.slice(ENDED_WORKER_PREFIX.length);
    const at = rest.indexOf(":");
    return at > 0 ? rest.slice(0, at) : undefined;
}

// workerEnded reports a task whose worker has finished for good: the task is done, or its work merged and is
// being verified, which reaps the worker's tab with its tree.
export function workerEnded(task: TaskNode): boolean {
    return task.state === "done" || task.merged === true;
}

// failed states whose worker has stopped: its tab is reaped with its tree, and its session's transcript is what
// says why it failed. A stalled worker's process is still alive.
export const FAILED_ENDED = new Set(["failed", "review-failed", "verify-failed", "blocked-merge"]);

// failedWithTranscript reports a failed task whose ended worker can be read back: it ran a child run.
export function failedWithTranscript(task: TaskNode): boolean {
    return FAILED_ENDED.has(task.state) && !!task.runid;
}

const ENDED_REVIEWER_TAG = "review:";

// endedReviewerId is what a plan reviewer with a verdict is focused by. The engine stops its session with its tab
// once the verdict is recorded, so, like a done task's worker, it is read back from its transcript; it shares that
// prefix so every check for an ended session takes it as one.
export function endedReviewerId(runId: string, reviewerRunId: string): string {
    return `${ENDED_WORKER_PREFIX}${runId}:${ENDED_REVIEWER_TAG}${reviewerRunId}`;
}

function reviewerEnded(r: PlanReviewer): boolean {
    return !!r.runid && PLAN_REVIEWER_VERDICT[r.state] != null;
}

// endedPlanReviewers is the current round's plan reviewers that have a verdict and a run of their own.
export function endedPlanReviewers(run: RunInfo): PlanReviewer[] {
    return (run.dag?.planreview?.reviewers ?? []).filter(reviewerEnded);
}

// reviewRounds is every round of a plan review, oldest first. A dag stored before past rounds were kept has one.
function reviewRounds(review: PlanReviewStage | undefined): PlanReviewRound[] {
    return review ? [...(review.pastrounds ?? []), { round: review.round, reviewers: review.reviewers }] : [];
}

// allEndedPlanReviewers is every round's ended plan reviewers with their round, oldest round first.
export function allEndedPlanReviewers(run: RunInfo): { reviewer: PlanReviewer; round: number }[] {
    return reviewRounds(run.dag?.planreview).flatMap(({ round, reviewers }) =>
        (reviewers ?? []).filter(reviewerEnded).map((reviewer) => ({ reviewer, round }))
    );
}

// endedReviewerOf is the ended plan reviewer of run that id names, if it names one, from any round.
export function endedReviewerOf(run: RunInfo, id: string): PlanReviewer | undefined {
    return allEndedPlanReviewers(run).find(({ reviewer }) => endedReviewerId(run.runId, reviewer.runid) === id)
        ?.reviewer;
}

const ENDED_VERIFIER_TAG = "verifier:";

// endedVerifierId is what a final stage's verifier session is focused by once its tab is gone, so its transcript
// can be read back. It shares the ended prefix so every check for an ended session takes it as one.
export function endedVerifierId(runId: string, verifierRunId: string): string {
    return `${ENDED_WORKER_PREFIX}${runId}:${ENDED_VERIFIER_TAG}${verifierRunId}`;
}

// endedVerifierOf is the current round's verifier run of run that id names, if it names it.
export function endedVerifierOf(run: RunInfo, id: string): string | undefined {
    const verifierRunId = run.dag?.final?.verifierrunid;
    return verifierRunId && endedVerifierId(run.runId, verifierRunId) === id ? verifierRunId : undefined;
}

// verifierStepTarget is what a click on the Verifier step focuses: the verifier's live agent when it is in the
// roster, else its ended transcript; none while the stage has no verifier run.
export function verifierStepTarget(
    run: Pick<RunInfo, "runId" | "dag">,
    agents: Pick<AgentVM, "id" | "runId">[]
): string | undefined {
    const verifierRunId = run.dag?.final?.verifierrunid;
    if (!verifierRunId) {
        return undefined;
    }
    return agents.find((a) => a.runId === verifierRunId)?.id ?? endedVerifierId(run.runId, verifierRunId);
}

// endedRoles gives each task of the runs in view whose worker ended a worker role under its ended id, and each
// ended plan reviewer a stage role under its own, so the header and the rail place them as they place live ones.
export function endedRoles(runs: Record<string, RunInfo>): Record<string, RunRole> {
    const roles: Record<string, RunRole> = {};
    for (const run of Object.values(runs)) {
        for (const task of run.dag?.tasks ?? []) {
            if (workerEnded(task) || failedWithTranscript(task)) {
                roles[endedWorkerId(run.runId, task.id)] = { kind: "worker", leadRunId: run.runId, taskId: task.id };
            }
        }
        for (const { reviewer } of allEndedPlanReviewers(run)) {
            roles[endedReviewerId(run.runId, reviewer.runid)] = {
                kind: "stage",
                leadRunId: run.runId,
                stageRole: PLAN_REVIEWER_ROLE,
            };
        }
        const verifierRunId = run.dag?.final?.verifierrunid;
        if (verifierRunId) {
            roles[endedVerifierId(run.runId, verifierRunId)] = {
                kind: "stage",
                leadRunId: run.runId,
                stageRole: VERIFIER_ROLE,
            };
        }
    }
    return roles;
}

// endedReviewerVM is an ended plan reviewer as the Agent surface shows it, from its own run: idle since that run
// completed, and read from the transcript its session wrote.
export function endedReviewerVM(runId: string, reviewer: PlanReviewer, child?: Run, transcriptPath?: string): AgentVM {
    return {
        id: endedReviewerId(runId, reviewer.runid),
        name: `${stageLabel(PLAN_REVIEWER_ROLE)} · ${planReviewLensTitle(reviewer.lens)}`,
        task: "",
        state: "idle",
        agent: child?.runtime || undefined,
        model: modelLabel(child?.model),
        idleSince: child?.completedts,
        transcriptPath: transcriptPath || undefined,
        runId: reviewer.runid,
    };
}

// endedVerifierVM is a final stage's ended verifier as the Agent surface shows it, from its own run.
export function endedVerifierVM(runId: string, verifierRunId: string, child?: Run, transcriptPath?: string): AgentVM {
    return {
        id: endedVerifierId(runId, verifierRunId),
        name: stageLabel(VERIFIER_ROLE),
        task: "",
        state: "idle",
        agent: child?.runtime || undefined,
        model: modelLabel(child?.model),
        idleSince: child?.completedts,
        transcriptPath: transcriptPath || undefined,
        runId: verifierRunId,
    };
}

// endedWorkerVM is a done task's worker as the Agent surface shows it, from the child run the task last ran:
// idle since that run completed, and read from the transcript its session wrote.
export function endedWorkerVM(runId: string, task: TaskNode, child: Run | undefined, transcriptPath?: string): AgentVM {
    return {
        id: endedWorkerId(runId, task.id),
        name: task.label || task.id,
        task: task.label ?? "",
        state: "idle",
        agent: child?.runtime || undefined,
        model: modelLabel(child?.model),
        idleSince: child?.completedts,
        transcriptPath: transcriptPath || undefined,
        runId: task.runid,
    };
}

const VERIFIER_ROLE = "verifier";

// finalStageRoles gives each run in view whose final stage has a row a stage role under the stage's own id, so
// the header and the rail place the stage as they place its verifier's session.
export function finalStageRoles(runs: Record<string, RunInfo>): Record<string, RunRole> {
    const roles: Record<string, RunRole> = {};
    for (const run of Object.values(runs)) {
        if (finalStageView(run.dag, [], 0).visible) {
            roles[finalStageId(run.runId)] = { kind: "stage", leadRunId: run.runId, stageRole: VERIFIER_ROLE };
        }
    }
    return roles;
}

// finalStageVM is a run's final stage as the Agent surface shows it while no verifier session stands for it:
// focusable under the stage's own id, with no terminal to mount.
export function finalStageVM(runId: string): AgentVM {
    return { id: finalStageId(runId), name: stageLabel(VERIFIER_ROLE), task: "", state: "idle" };
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
// an initiative ref in a goal, with the parentheses around it when it has them; the session index strips the same
const EFFORT_REF_RE = new RegExp(`\\(\\s*effort:${UUID}\\s*\\)|effort:${UUID}`, "gi");

// stripEffortRefs drops initiative refs (noise in a title) and collapses the whitespace they leave
export function stripEffortRefs(text: string): string {
    return text.replace(EFFORT_REF_RE, " ").replace(/\s+/g, " ").trim();
}

// runPlanTitle is the plan's title: the dag's, else the copy the run took at submit, which names it before the dag
// loads.
function runPlanTitle(run: Pick<Run, "title"> | undefined, dag: Pick<TaskGroup, "title"> | undefined): string {
    return stripEffortRefs(dag?.title ?? "") || stripEffortRefs(run?.title ?? "");
}

const HEADING_MARK = /^#{1,6}(\s+|$)/;

// a goal's first line with any text in it, a heading's without its mark
function goalLine(goal: string): string {
    const lines = goal.split("\n").map((l) => l.trim().replace(HEADING_MARK, ""));
    return lines.find((l) => l !== "") ?? "";
}

// runTitle names a run by its plan's title, else the lead sentence of its goal's first line: a conductor writes a
// whole brief on one line, and a dialog quoting the title has no truncation to hide it.
export function runTitle(
    run: Pick<Run, "goal" | "title"> | undefined,
    dag: Pick<TaskGroup, "title"> | undefined
): string {
    return runPlanTitle(run, dag) || headline(stripEffortRefs(goalLine(run?.goal ?? ""))) || "Orchestrator run";
}

// leadDisplayName is what a run's lead is called wherever it stands for its run: the plan's title once the run has
// one, as the events and the rail name the run. The lead's tab name comes from the goal and is left as it is.
export function leadDisplayName(
    agent: Pick<AgentVM, "name">,
    run: Pick<RunInfo, "title" | "dag" | "planTitled"> | undefined
): string {
    return run?.planTitled || run?.dag != null ? run.title : agent.name;
}

// agentTitle is what an agent is called where it stands alone, as in the message box: a lead by its run.
export function agentTitle(lineage: Lineage, agent: Pick<AgentVM, "id" | "name">): string {
    const role = lineage.roles[agent.id];
    return role?.kind === "lead" ? leadDisplayName(agent, lineage.runs[role.runId]) : agent.name;
}

const MERGE_HOLD_REASON: Record<string, string> = {
    verifying: "Verify",
    "verify-failed": "failed Verify",
    "blocked-merge": "merge conflict",
};

// mergeGateLine is how a lane tip at the merge gate reads wherever it shows: ready, or ready but held behind the
// task whose Verify or conflict has the merge queue. Undefined for any other state.
export function mergeGateLine(run: Pick<RunInfo, "dag" | "digest">, taskId: string): string | undefined {
    const td = run.digest?.tasks?.find((t) => t.taskid === taskId);
    if (td?.mergestate === "ready") {
        return "merge ready";
    }
    if (td?.mergestate !== "held") {
        return undefined;
    }
    const holder = td.mergeheldby;
    const reason = MERGE_HOLD_REASON[run.dag?.tasks?.find((t) => t.id === holder)?.state];
    return reason != null ? `merge ready · waits on ${holder}'s ${reason}` : "merge ready · held";
}

// verifyFailLine is the failing Verify check a verify-failed task shows: the digest's line when the engine found
// one, else the reason alone ("exit 1" from "exit 1: <excerpt>"), never an arbitrary line of the output.
export function verifyFailLine(task: TaskNode, td: DagTaskDigest | undefined): string | undefined {
    if (td?.verifyfailline) {
        return td.verifyfailline;
    }
    const first = task.verifyerror?.split("\n")[0] ?? "";
    const reason = first.split(": ")[0].trim();
    return reason !== "" ? reason : undefined;
}

export type WorkerAsk = { owner: "lead"; deadline?: number } | { owner: "you" };

// workerAsk says who holds a task's open question, if it has one.
export function workerAsk(digest: DagStatusDigest | undefined, taskId: string): WorkerAsk | undefined {
    const td = digest?.tasks?.find((t) => t.taskid === taskId);
    if (td?.waitreason === "lead-ask") {
        return { owner: "lead", deadline: td.askdeadline };
    }
    if (td?.waitreason === "ask") {
        return { owner: "you" };
    }
    return undefined;
}

export function formatLeft(ms: number): string {
    return ms < 60_000 ? "<1m left" : `${Math.floor(ms / 60_000)}m left`;
}

export interface WorkerLine {
    taskId: string;
    age: string;
    ask?: WorkerAsk;
    // a finished task's outcome ("merged" / "done")
    outcome?: string;
    // a task that has not started: the dependencies it still waits on (empty = just queued)
    waits?: string[];
    // a task past or beside its worker's turn: verifying, reviewing, failed
    state?: string;
}

// workerSubtext is a worker row's second line, led by its task id since the row's title is the task's label:
// what it came to, what it waits on, whose turn its question is, what state it is in, else its age.
export function workerSubtext(w: WorkerLine): string {
    let tail: string[];
    if (w.outcome) {
        tail = [w.outcome];
    } else if (w.waits) {
        tail = [w.waits.length > 0 ? `waits on ${w.waits.join(", ")}` : "queued"];
    } else if (w.ask?.owner === "lead") {
        tail = ["asked the lead", w.age];
    } else if (w.ask?.owner === "you") {
        tail = ["asks you", w.age];
    } else if (w.state) {
        tail = [w.state];
    } else {
        tail = [w.age];
    }
    return [w.taskId, ...tail].filter(Boolean).join(" · ");
}

// taskElapsed is how long a task's current worker has run, "" for a task spawned before the engine stamped it.
export function taskElapsed(task: TaskNode, now: number): string {
    return task.spawnedts ? formatAgeShort(Math.max(0, now - task.spawnedts)) : "";
}

// states a worker row already says on its own: queued, running and done
const PLAIN_STATES = new Set(["pending", "ready", "running", "done"]);

// taskStateLabel names a task's state when its worker row would not show it, with how long a Verify has run.
export function taskStateLabel(task: TaskNode, now: number): string | undefined {
    if (PLAIN_STATES.has(task.state)) {
        return undefined;
    }
    const label = task.state.replace(/-/g, " ");
    return task.state === "verifying" && task.verifystartedts
        ? `${label} ${formatAgeShort(now - task.verifystartedts)}`
        : label;
}

// a brainstorm's builder check runs as a run of its own with this stage role, and no lead
export const BUILDER_CHECK_ROLE = "builder-check";

// a brainstorm's judge runs the same way: a run of its own, no lead
export const BRAINSTORM_JUDGE_ROLE = "brainstorm-judge";

// a /judge on an agent's proposal runs the same way: a run of its own, no lead
export const MINI_JUDGE_ROLE = "mini-judge";

export const PLAN_REVIEWER_ROLE = "plan-reviewer";

const STAGE_LABELS: Record<string, string> = {
    [PLAN_REVIEWER_ROLE]: "Plan review",
    verifier: "Final verification",
    "end-reviewer": "End review",
    [BUILDER_CHECK_ROLE]: "Builder check",
    [BRAINSTORM_JUDGE_ROLE]: "Judge",
    [MINI_JUDGE_ROLE]: "Quick judge",
};

// stageLabel is what a stage session's row is titled.
export function stageLabel(stageRole: string): string {
    return STAGE_LABELS[stageRole] ?? stageRole;
}

// a plan reviewer's own verdict: a lost one finished without passing, and one still reviewing has none
const PLAN_REVIEWER_VERDICT: Record<string, "passed" | "failed"> = {
    passed: "passed",
    failed: "failed",
    lost: "failed",
};

// planReviewerOf finds the plan reviewer, of any round, that a session is, by the session's own run id, and reads its
// verdict and round. A session from an earlier round of a dag stored before past rounds were kept is not found.
export function planReviewerOf(
    review: PlanReviewStage | undefined,
    runId: string | undefined
): { lens: string; verdict?: "passed" | "failed"; round: number } | undefined {
    if (!runId) {
        return undefined;
    }
    for (const { round, reviewers } of reviewRounds(review)) {
        const reviewer = reviewers?.find((r) => r.runid === runId);
        if (reviewer) {
            return { lens: reviewer.lens, verdict: PLAN_REVIEWER_VERDICT[reviewer.state], round };
        }
    }
    return undefined;
}

const NOT_STARTED = new Set(["pending", "ready"]);

// unmetDeps is what a not-started task still waits on, or undefined once it has started.
export function unmetDeps(dag: TaskGroup | undefined, task: TaskNode): string[] | undefined {
    if (!NOT_STARTED.has(task.state)) {
        return undefined;
    }
    const byId = new Map((dag?.tasks ?? []).map((t) => [t.id, t] as const));
    return (task.deps ?? []).filter((d) => byId.get(d)?.state !== "done");
}

/** Pure: the run has ended, by its dag's status or, before a dag exists, its own. */
export function runFinished(run: Pick<RunInfo, "dag" | "status">): boolean {
    const status = run.dag?.status ?? run.status;
    return status === "done" || status === "cancelled";
}

// planMerges reports a plan whose tasks merge, so a done one is settled only once it has.
export function planMerges(dag: TaskGroup | undefined): boolean {
    return dag?.mergerequired === true || (dag?.tasks ?? []).some((t) => t.merged);
}

// runProgress counts a run's settled tasks out of every task in the plan: merged ones, or done ones where the plan
// merges nothing, and those the user skipped.
export function runProgress(dag: TaskGroup | undefined): { done: number; skipped: number; total: number } {
    const tasks = dag?.tasks ?? [];
    const merges = planMerges(dag);
    const skipped = tasks.filter((t) => t.state === "skipped").length;
    const built = tasks.filter((t) => t.state !== "skipped" && (merges ? t.merged : t.state === "done")).length;
    return { done: built + skipped, skipped, total: tasks.length };
}

// states in which the engine has a session or command at work: tasks.state, planreview.state, final.state
const TASK_IN_FLIGHT = new Set(["preparing", "running", "reviewing", "verifying"]);
const PLAN_REVIEW_IN_FLIGHT = "reviewing";
const FINAL_IN_FLIGHT = new Set(["checking", "final", "verifying"]);

// runEngineBusy reports the engine at work on a run while its lead may be idle: a worker or reviewer on a task, a
// merge under Verify, the plan's review, or the final stage. A task waiting on a judgment does not count.
export function runEngineBusy(run: RunInfo): boolean {
    const dag = run.dag;
    if (dag == null) {
        return false;
    }
    return (
        (dag.tasks ?? []).some((t) => TASK_IN_FLIGHT.has(t.state)) ||
        dag.planreview?.state === PLAN_REVIEW_IN_FLIGHT ||
        FINAL_IN_FLIGHT.has(dag.final?.state ?? "")
    );
}
