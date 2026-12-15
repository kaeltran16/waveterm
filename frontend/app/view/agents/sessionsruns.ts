// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Pure run grouping for the Sessions surface. A session an orchestrator run launched (the backend stamps its
// run, task and role) folds into one entry for that run; the entry lists the lead, every task of the run's
// dag and its stage sessions, and surfaces only the members that need you. No React, no Wave runtime.

import type { LaunchAgentOpts } from "@/app/cockpit/cockpit-actions";
import type { AgentVM } from "./agentsviewmodel";
import type { Runtime } from "./launch";
import {
    BRAINSTORM_JUDGE_ROLE,
    BUILDER_CHECK_ROLE,
    MINI_JUDGE_ROLE,
    planReviewerOf,
    runTitle,
    stageLabel,
    unmetDeps,
} from "./runlineage";
import { runComplete } from "./runmodel";
import type { LiveSession } from "./sessionsarchivestore";

export const LEAD_MEMBER = "lead";

// the sessions that judge the whole dag, in the order they run; each is its own member, keyed by its role
const STAGE_ROLES = ["plan-reviewer", "end-reviewer", "verifier"];

export interface RunSessions {
    runId: string;
    channelId: string;
    lead: LiveSession[]; // newest first
    tasks: Record<string, LiveSession[]>; // by task id, newest first
    stages: Record<string, LiveSession[]>; // by stage role, newest first
    sessions: LiveSession[];
    live: boolean;
    lastactivets: number;
}

export type SessionsItem = { kind: "run"; run: RunSessions } | { kind: "solo"; session: LiveSession };

export function sessionKey(s: Pick<SessionActivity, "runtime" | "id">): string {
    return `${s.runtime}:${s.id}`;
}

export function runSelKey(runId: string): string {
    return `run:${runId}`;
}

export function runIdOfSel(sel: string): string | undefined {
    return sel.startsWith("run:") ? sel.slice(4) : undefined;
}

const newestFirst = (a: LiveSession, b: LiveSession) => b.lastactivets - a.lastactivets;

function isBrainstormSession(s: Pick<SessionActivity, "role">): boolean {
    return s.role === BUILDER_CHECK_ROLE || s.role === BRAINSTORM_JUDGE_ROLE || s.role === MINI_JUDGE_ROLE;
}

// a builder check or judge is bookkeeping of the brainstorm pane, not the user's work: the list leaves it out, as
// search does unless run agents are on
export function withoutBrainstormSessions<T extends Pick<SessionActivity, "role">>(list: T[]): T[] {
    return list.some(isBrainstormSession) ? list.filter((s) => !isBrainstormSession(s)) : list;
}

// a builder check's or judge's run is its own, but the brainstorm pane is its only face: a search with run agents
// on shows its session as a solo, so the user can still open it
export function isSoloSession(s: Pick<SessionActivity, "runid" | "role">): boolean {
    return !s.runid || isBrainstormSession(s);
}

// groupRunSessions folds each run's sessions into one entry and leaves every other session on its own.
export function groupRunSessions(list: LiveSession[]): { runs: RunSessions[]; solos: LiveSession[] } {
    const byRun = new Map<string, RunSessions>();
    const solos: LiveSession[] = [];
    for (const s of list) {
        if (isSoloSession(s)) {
            solos.push(s);
            continue;
        }
        let run = byRun.get(s.runid);
        if (run == null) {
            run = {
                runId: s.runid,
                channelId: s.channelid ?? "",
                lead: [],
                tasks: {},
                stages: {},
                sessions: [],
                live: false,
                lastactivets: 0,
            };
            byRun.set(s.runid, run);
        }
        run.channelId ||= s.channelid ?? "";
        run.sessions.push(s);
        run.live ||= s.live;
        run.lastactivets = Math.max(run.lastactivets, s.lastactivets);
        if (s.role === "lead") {
            run.lead.push(s);
        } else if (STAGE_ROLES.includes(s.role)) {
            (run.stages[s.role] ??= []).push(s);
        } else if (s.taskid) {
            (run.tasks[s.taskid] ??= []).push(s);
        }
    }
    for (const run of byRun.values()) {
        run.lead.sort(newestFirst);
        for (const list of [...Object.values(run.tasks), ...Object.values(run.stages)]) {
            list.sort(newestFirst);
        }
    }
    return { runs: [...byRun.values()], solos };
}

// memberSession is the session a member row opens: a live one first so Jump reaches it, then the newest
// worker (a finished reviewer is newer, but the work is the worker's), then whatever is newest.
export function memberSession(sessions: LiveSession[] | undefined): LiveSession | undefined {
    if (!sessions?.length) {
        return undefined;
    }
    return sessions.find((s) => s.live) ?? sessions.find((s) => s.role !== "review") ?? sessions[0];
}

export type StatusKey = "running" | "asking" | "review" | "idle" | "pending" | "done" | "failed" | "muted";

export interface Status {
    key: StatusKey;
    text: string;
}

const FAILED_TEXT: Record<string, string> = {
    failed: "failed",
    stalled: "stalled",
    "review-failed": "review failed",
    "blocked-merge": "merge blocked",
    "verify-failed": "verify failed",
};

export function taskNum(taskId: string): string {
    return taskId.replace(/^t-/, "");
}

export function taskStatus(task: TaskNode, dag: TaskGroup | undefined, digest: DagStatusDigest | undefined): Status {
    const wait = digest?.tasks?.find((t) => t.taskid === task.id)?.waitreason;
    if (wait === "ask") {
        return { key: "asking", text: "asking" };
    }
    if (wait === "lead-ask") {
        return { key: "running", text: "asked the lead" };
    }
    if (FAILED_TEXT[task.state]) {
        return { key: "failed", text: FAILED_TEXT[task.state] };
    }
    switch (task.state) {
        case "running":
            return { key: "running", text: "running" };
        case "reviewing":
            return { key: "review", text: "in review" };
        case "verifying":
            return { key: "review", text: "verifying" };
        case "done":
            return { key: "done", text: task.merged ? "landed" : "done" };
        case "pending":
        case "ready": {
            const waits = unmetDeps(dag, task) ?? [];
            return { key: "pending", text: waits.length > 0 ? `waits on ${waits.map(taskNum).join(", ")}` : "queued" };
        }
        default:
            return { key: "muted", text: task.state };
    }
}

// the member keys a run's needs-you rows are drawn for. A failed task is the lead's to judge while the lead's
// session is live, as on the Cockpit's lead card; only a question is yours whatever the lead does.
export function needsYou(status: Status, leadJudges = false): boolean {
    return status.key === "asking" || (status.key === "failed" && !leadJudges);
}

export interface RunMember {
    key: string; // LEAD_MEMBER, a task id or a stage role
    num: string;
    label: string;
    status: Status;
    session?: LiveSession;
    // the task's child run, for a member whose session the scan has not picked up yet
    childRunId?: string;
    tokens: number;
    durationMs: number;
    waitsOn?: string[];
}

export interface RunView {
    runId: string;
    title: string;
    project: string;
    plan: string;
    // the lead's runtime, for the run's glyph
    runtime: string;
    live: boolean;
    // neither the run nor its dag is cancelled or done: only an open run has members that need you and an ask
    open: boolean;
    // a finished run's text is empty: the card and the detail render its age from lastactivets
    head: Status;
    // nothing left to happen: the plan done, the lead finished and the run landed (the Agents tree's green check)
    complete: boolean;
    segs: StatusKey[];
    landed: number;
    total: number;
    members: RunMember[];
    needs: RunMember[];
    ask?: { member: string; num: string; text: string };
    tokens: number;
    startedts: number;
    lastactivets: number;
}

export interface RunViewInput {
    group: RunSessions;
    run?: Run;
    dag?: TaskGroup;
    digest?: DagStatusDigest;
    // the run's project (runProject), "" until the run has loaded
    project?: string;
    // the lead's roster agent, when live: whether it sits at its prompt
    leadAtPrompt?: boolean;
}

function basename(path: string | undefined): string {
    return (path ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
}

const sum = (list: LiveSession[] | undefined, f: (s: LiveSession) => number) =>
    (list ?? []).reduce((n, s) => n + f(s), 0);

function leadStatus(input: RunViewInput): Status {
    const lead = memberSession(input.group.lead);
    if (lead?.live) {
        if (lead.needsAttention) {
            return { key: "asking", text: "asking" };
        }
        // without a dag the lead is still planning, so a prompt there is not idle
        if (input.leadAtPrompt && input.dag != null) {
            return runOpen(input.run, input.dag)
                ? { key: "idle", text: "waiting on engine" }
                : { key: "idle", text: "idle" };
        }
        return { key: "running", text: "working" };
    }
    return lead ? { key: "done", text: "done" } : { key: "pending", text: "no session" };
}

const STAGE_VERDICTS: Record<string, Status> = {
    passed: { key: "done", text: "passed" },
    failed: { key: "failed", text: "failed" },
    // the review failed and the lead went ahead anyway
    accepted: { key: "muted", text: "accepted by you" },
    // the light review failed and the lead amended the plan
    amended: { key: "muted", text: "amended by the lead" },
    unverified: { key: "muted", text: "unverified" },
    // an end review lost twice
    lost: { key: "failed", text: "failed" },
};

// stageStatus reads the dag's current round of a stage: the round its newest session judged. A plan reviewer of
// that round reads its own verdict, since one lens can pass in a round another failed, unless the review was
// accepted: that outranks any reviewer's failed verdict. The end reviewer reads the stage's end review.
function stageStatus(role: string, session: LiveSession | undefined, dag: TaskGroup | undefined): Status {
    if (session?.live) {
        return { key: "review", text: role === "verifier" ? "verifying" : "reviewing" };
    }
    if (role === "plan-reviewer" && dag?.planreview?.state === "accepted") {
        return dag.planreview.amended ? STAGE_VERDICTS.amended : STAGE_VERDICTS.accepted;
    }
    if (role === "end-reviewer") {
        return STAGE_VERDICTS[dag?.final?.endreview?.state] ?? { key: "done", text: "done" };
    }
    const verdict =
        role === "plan-reviewer" ? planReviewerOf(dag?.planreview, session?.stagerunid)?.verdict : undefined;
    if (verdict != null) {
        return STAGE_VERDICTS[verdict];
    }
    const state = (role === "verifier" ? dag?.final : dag?.planreview)?.state;
    return STAGE_VERDICTS[state] ?? { key: "done", text: "done" };
}

const ENDED_STATUSES = ["cancelled", "done"];

function runCancelled(run: Run | undefined, dag: TaskGroup | undefined): boolean {
    return run?.status === "cancelled" || dag?.status === "cancelled";
}

function runOpen(run: Run | undefined, dag: TaskGroup | undefined): boolean {
    return !ENDED_STATUSES.includes(run?.status) && !ENDED_STATUSES.includes(dag?.status);
}

// a cancelled run reads cancelled whatever its tasks were left at; an ended one asks nothing of you
function headStatus(
    members: RunMember[],
    live: boolean,
    dag: TaskGroup | undefined,
    run: Run | undefined,
    leadJudges: boolean
): Status {
    if (runCancelled(run, dag)) {
        return { key: "muted", text: "cancelled" };
    }
    const count = (k: StatusKey) => members.filter((m) => m.status.key === k).length;
    if (runOpen(run, dag)) {
        const asking = count("asking");
        if (asking > 0) {
            return { key: "asking", text: `${asking} asking` };
        }
        const failed = leadJudges ? 0 : count("failed");
        if (failed > 0) {
            return { key: "failed", text: `${failed} need${failed === 1 ? "s" : ""} you` };
        }
    }
    const running = members.filter(
        (m) => m.key !== LEAD_MEMBER && (m.status.key === "running" || m.status.key === "review")
    ).length;
    if (running > 0) {
        return { key: "running", text: `${running} running` };
    }
    if (live) {
        if (!runOpen(run, dag)) {
            return { key: "idle", text: "lead idle" };
        }
        return { key: "running", text: dag ? "working" : "planning" };
    }
    return { key: "done", text: "" };
}

export function runView(input: RunViewInput): RunView {
    const { group, run, dag, digest } = input;
    const open = runOpen(run, dag);
    const lead = memberSession(group.lead);
    const leadJudges = lead?.live === true;
    const members: RunMember[] = [
        {
            key: LEAD_MEMBER,
            num: "",
            label: "Lead",
            status: leadStatus(input),
            session: lead,
            tokens: sum(group.lead, (s) => s.tokenstotal),
            durationMs: sum(group.lead, (s) => s.durationms),
        },
    ];
    // without its dag a run still lists the tasks its sessions worked
    const tasks: TaskNode[] =
        dag?.tasks ??
        Object.keys(group.tasks)
            .sort()
            .map((id) => ({ id, label: memberSession(group.tasks[id])?.task ?? id, state: "done" }) as TaskNode);
    for (const task of tasks) {
        const sessions = group.tasks[task.id];
        members.push({
            key: task.id,
            num: taskNum(task.id),
            label: task.label || task.id,
            status: taskStatus(task, dag, digest),
            session: memberSession(sessions),
            childRunId: task.runid || undefined,
            tokens: sum(sessions, (s) => s.tokenstotal),
            durationMs: sum(sessions, (s) => s.durationms),
            waitsOn: unmetDeps(dag, task)?.map(taskNum),
        });
    }
    // a stage session is listed, but the run's counts and needs-you rows are its tasks'
    const taskMembers = members.slice(1);
    const stageMembers: RunMember[] = STAGE_ROLES.filter((role) => group.stages[role]?.length).map((role) => {
        const sessions = group.stages[role];
        const session = memberSession(sessions);
        return {
            key: role,
            num: "",
            label: stageLabel(role),
            status: stageStatus(role, session, dag),
            session,
            tokens: sum(sessions, (s) => s.tokenstotal),
            durationMs: sum(sessions, (s) => s.durationms),
        };
    });
    const askTask = open ? taskMembers.find((m) => m.status.key === "asking") : undefined;
    const askText = askTask ? digest?.tasks?.find((t) => t.taskid === askTask.key)?.asksummary : undefined;
    return {
        runId: group.runId,
        title: run || dag ? runTitle(run, dag) : (lead?.task ?? "Orchestrator run"),
        project: input.project || lead?.projectname || "",
        plan: basename(dag?.planpath),
        runtime: run?.runtime || lead?.runtime || "claude",
        live: group.live,
        open,
        head: headStatus(members, group.live, dag, run, leadJudges),
        complete: runComplete({ dag, status: run?.status, land: run?.land }),
        segs: taskMembers.map((m) => m.status.key),
        landed: taskMembers.filter((m) => m.status.key === "done").length,
        total: taskMembers.length,
        members: [...members, ...stageMembers],
        needs: open ? members.filter((m) => needsYou(m.status, leadJudges)) : [],
        ask: askTask ? { member: askTask.key, num: askTask.num, text: askText || "" } : undefined,
        tokens: sum(group.sessions, (s) => s.tokenstotal),
        startedts: run?.createdts || Math.min(...group.sessions.map((s) => s.startedts || s.lastactivets)),
        lastactivets: group.lastactivets,
    };
}

// defaultMember is the member a run opens on: the task asking you, else the first that needs you, else the lead
export function defaultMember(view: RunView): string {
    return view.ask?.member ?? view.needs[0]?.key ?? LEAD_MEMBER;
}

// memberOfSession is where a session sits in its run, for a click that names a session (a feed event)
export function memberOfSession(s: Pick<SessionActivity, "role" | "taskid">): string {
    if (STAGE_ROLES.includes(s.role)) {
        return s.role;
    }
    return s.role === "lead" || !s.taskid ? LEAD_MEMBER : s.taskid;
}

// sessionSelection is where opening a session lands on the Sessions surface: its own entry when the list keeps
// it a solo, else its run with it in view
export function sessionSelection(s: Pick<SessionActivity, "runtime" | "id" | "runid" | "role" | "taskid">): {
    sel: string;
    member?: string;
} {
    return isSoloSession(s) ? { sel: sessionKey(s) } : { sel: runSelKey(s.runid), member: memberOfSession(s) };
}

export type SessionPrimary = { kind: "jump" } | { kind: "resume" } | { kind: "blocked"; reason: string };

// sessionPrimary is a session's one primary action: Jump to its live agent, else Resume it, or say why it can't
// be (the index's resumeblocker); null when it has no resume command at all
export function sessionPrimary(
    s: Pick<LiveSession, "live" | "resumecommand" | "resumeblocker">
): SessionPrimary | null {
    if (s.live) {
        return { kind: "jump" };
    }
    if (!s.resumecommand) {
        return null;
    }
    return s.resumeblocker ? { kind: "blocked", reason: s.resumeblocker } : { kind: "resume" };
}

// soloStatus is a session's status word on its card and its detail; a done session's card shows its age instead
export function soloStatus(s: LiveSession): Status {
    if (s.live) {
        return s.needsAttention ? { key: "asking", text: "asking" } : { key: "running", text: "running" };
    }
    return s.needsAttention ? { key: "asking", text: "needs you" } : { key: "done", text: "done" };
}

// resumeLaunchOpts launches an ended session again under its own name; an empty task replays no prompt.
// It reads only the fields a recent-sessions scan (SessionInfo) also carries, so the hero and tree take it too.
export function resumeLaunchOpts(s: LiveSession | SessionInfo): LaunchAgentOpts {
    const piResume =
        s.runtime === "pi" && s.resumeargs?.length ? { startupArgs: s.resumeargs, resumePath: s.transcriptpath } : {};
    return {
        runtime: s.runtime as Runtime,
        startupCommand: s.resumecommand,
        task: "",
        projectPath: s.projectpath,
        projectName: s.projectname || "agent",
        label: s.task?.trim() || undefined,
        ...piResume,
    };
}

// sessionLabel names a session in the merged feed: its run and place in it, else its own task
export function sessionLabel(s: LiveSession, runTitles: Record<string, string>): string {
    const title = s.runid ? runTitles[s.runid] : undefined;
    if (title == null) {
        return s.task || "(untitled session)";
    }
    if (s.role === "lead") {
        return `${title} · lead`;
    }
    if (STAGE_ROLES.includes(s.role)) {
        return `${title} · ${stageLabel(s.role).toLowerCase()}`;
    }
    return s.taskid ? `${title} · task ${taskNum(s.taskid)}${s.role === "review" ? " review" : ""}` : title;
}

// rosterSession stands in for a live agent's session the scan has not picked up yet (it started after the
// surface loaded), so its member can still be read and jumped to.
export function rosterSession(agent: AgentVM): LiveSession {
    return {
        id: agent.id,
        runtime: agent.agent || "claude",
        projectpath: "",
        projectname: agent.project ?? "",
        branch: "",
        task: agent.task,
        model: agent.model ?? "",
        tokenstotal: 0,
        lastactivets: 0,
        resumecommand: "",
        transcriptpath: agent.transcriptPath ?? "",
        status: "running",
        startedts: 0,
        durationms: 0,
        events: [],
        live: true,
        liveId: agent.id,
        needsAttention: agent.state === "asking",
    };
}
