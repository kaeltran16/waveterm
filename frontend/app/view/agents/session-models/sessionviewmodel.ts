// Pure view-model logic for the session sidebar. No React, no Wave runtime imports.

import type { AgentActionEntry } from "../agentsviewmodel";
import type { BuilderCheckRecord } from "../brainstormmodel";

export const NO_CWD_LABEL = "ungrouped";

const CHECK_STATES: BuilderCheckRecord["state"][] = ["reading", "answered", "failed", "stopped"];

// the builder check and the judge keep the same five keys on the tab, under their own prefix
function sessionRecordOf(tabMeta: Record<string, any>, prefix: string): BuilderCheckRecord | undefined {
    const state = tabMeta[`${prefix}state`];
    if (!CHECK_STATES.includes(state)) {
        return undefined;
    }
    const ts = tabMeta[`${prefix}ts`];
    const runId = tabMeta[`${prefix}run`];
    const reason = tabMeta[`${prefix}reason`];
    return {
        state,
        ts: typeof ts === "number" ? ts : 0,
        ...(typeof runId === "string" && runId ? { runId } : {}),
        ...(typeof reason === "string" && reason ? { reason } : {}),
    };
}

/** Pure: Arc's builder-check record from the five brainstorm:check* keys on an agent's tab; an unknown state is
 *  no record. */
export function builderCheckOf(tabMeta: Record<string, any>): BuilderCheckRecord | undefined {
    return sessionRecordOf(tabMeta, "brainstorm:check");
}

/** Pure: Arc's judge record from the five brainstorm:judge* keys on an agent's tab, read as the check's. */
export function brainstormJudgeOf(tabMeta: Record<string, any>): BuilderCheckRecord | undefined {
    return sessionRecordOf(tabMeta, "brainstorm:judge");
}

export type SessionStatus = "working" | "waiting" | "asking" | "idle";

/** Pure: a status that means "needs the human" — a pending question (asking) or a nudge (waiting).
 *  Both get the amber dot, mark the row blocked, and are targeted by the needs-you navigation. */
export function isNeedsYou(status: SessionStatus): boolean {
    return status === "asking" || status === "waiting";
}

// done: finished with no outcome known; stopped: the user stopped it, or it was lost with the parent's session
export type SubagentState = "working" | "success" | "failure" | "done" | "stopped";

export interface SubagentVM {
    id: string;
    type: string;
    state: SubagentState;
    model?: string;
    background?: boolean; // spawned with run_in_background: its tool result is only the launch ack
    transcriptPath?: string; // disk-backed source: the child's own transcript file (undefined for the legacy hook path)
    toolUseId?: string; // the Agent call that spawned it
    description?: string;
    startedAtMs?: number;
    endedAtMs?: number; // once it finished or stopped
    toolCount?: number;
    currentCall?: AgentActionEntry; // its running call, pending, named as a step row names it; only while working
}

// Couples to the Phase 0 reporter's color constants. Phase 2 replaces this with an explicit
// `state` field carried by the `wsh agentstatus` event.
export const COLOR_WORKING = "#3fb950";
export const COLOR_WAITING = "#d29922";

/** Map a tab's primary badge (set by the Phase 0 reporter) to a status. */
export function badgeToStatus(badge?: { color?: string } | null): SessionStatus {
    const color = badge?.color?.toLowerCase();
    if (color === COLOR_WORKING) {
        return "working";
    }
    if (color === COLOR_WAITING) {
        return "waiting";
    }
    return "idle";
}

/** Priority for a collapsed group's aggregate dot: asking > waiting > working > idle. */
export function aggregateStatus(statuses: SessionStatus[]): SessionStatus {
    if (statuses.includes("asking")) {
        return "asking";
    }
    if (statuses.includes("waiting")) {
        return "waiting";
    }
    if (statuses.includes("working")) {
        return "working";
    }
    return "idle";
}

/** Per-tab data collected by the container atom and fed to the builder. */
export interface SessionInput {
    tabId: string;
    name: string;
    agent?: string;
    customLabel?: string;
    title?: string; // agent ai-title (task summary): auto label between customLabel and agent
    projectLabel?: string; // launch-time project name: a non-sticky default below title, above the agent name
    runORef?: string; // jarvis:runoref, stamped on a run's lead and worker tabs at spawn
    parentTabId?: string; // agent:parenttab, the agent that started this worker
    initiativeORef?: string; // agent:initiative, the initiative whose conductor started this worker
    stopped?: boolean; // a worker whose terminal block is disarmed: its process stopped, its tab kept
    effortORef?: string; // session:effort, the initiative the session was launched from or last touched
    brainstormFile?: string; // session:brainstorm, the attached brainstorm.json's absolute path
    builderCheck?: BuilderCheckRecord; // brainstorm:check*, Arc's record of the brainstorm's builder check
    brainstormJudge?: BuilderCheckRecord; // brainstorm:judge*, Arc's record of the brainstorm's judge
    pinned: boolean;
    isAgentsTab?: boolean;
    cwd?: string;
    serviceLabel: string;
    status: SessionStatus;
    detail?: string;
    model?: string;
    subagents?: SubagentVM[];
    subagentsExpanded?: boolean;
    termBlockOref?: string;
    active: boolean;
}

export interface SessionRowVM {
    tabId: string;
    label: string;
    customLabel?: string;
    projectNamed?: boolean; // an agent row whose label is its (possibly numbered) project name, no title or custom label
    projectLabel?: string; // launch-time project name; the roster groups by this (not the lossy transcript-path derivation)
    cwd?: string; // the session terminal's cwd; resolves the registered project the agent works in
    runORef?: string; // the run this session works for: a lead's own run, a worker's child run
    parentTabId?: string; // the agent that started this worker
    initiativeORef?: string; // the initiative whose conductor started this worker
    stopped?: boolean; // a worker with no process; a message resumes it
    effortORef?: string; // the initiative this session works on
    brainstormFile?: string; // the brainstorm.json attached to this session
    builderCheck?: BuilderCheckRecord; // Arc's record of that brainstorm's builder check
    brainstormJudge?: BuilderCheckRecord; // Arc's record of that brainstorm's judge
    agent?: string; // session:agent runtime (claude/codex/…); undefined for plain terminals
    status: SessionStatus;
    active: boolean;
    blocked: boolean;
    pinned: boolean;
    isAgentsTab?: boolean;
    detail?: string;
    model?: string;
    subagents: SubagentVM[];
    subagentsExpanded: boolean;
    termBlockOref?: string;
}

export interface SessionGroupVM {
    label: string;
    sessions: SessionRowVM[];
    aggregateStatus: SessionStatus;
}

export interface SidebarViewModel {
    groups: SessionGroupVM[];
}

export interface ResolvedSessionBlock {
    blockId: string;
    block: Block | null | undefined;
}

export interface SessionTermBlock {
    blockId: string;
    cwd: string;
    meta: Record<string, any>;
}

/** Pure: the first terminal block carrying the cwd that defines a session's identity. */
export function findSessionTermBlock(blocks: ResolvedSessionBlock[]): SessionTermBlock | undefined {
    for (const { blockId, block } of blocks) {
        const meta = block?.meta;
        const cwd = meta?.["cmd:cwd"];
        if (meta?.view === "term" && typeof cwd === "string" && cwd.length > 0) {
            return { blockId, cwd, meta };
        }
    }
    return undefined;
}

/** Pure: the run a session works for. The engine stamps jarvis:runoref on the tab only after the tab has reached
 *  the app, and that write is not broadcast, so a freshly spawned worker or reviewer would read as a plain agent
 *  until a reload. Its terminal block's agent:runid is set before the tab is sent, so it stands in. */
export function sessionRunORef(
    tabMeta: Record<string, any>,
    termMeta: Record<string, any> | undefined
): string | undefined {
    const runId = termMeta?.["agent:runid"];
    return tabMeta["jarvis:runoref"] || (typeof runId === "string" && runId ? `run:${runId}` : undefined);
}

/** Pure: the agent that started this session, the initiative it was started for when that agent was a conductor, and
 *  whether it is stopped: its terminal block disarmed, as the backend leaves a worker between turns. Only a worker can
 *  be stopped; any other disarmed block is not one. */
export function sessionWorkerOf(
    tabMeta: Record<string, any>,
    termMeta: Record<string, any> | undefined
): { parentTabId?: string; initiativeORef?: string; stopped?: boolean } {
    const parentTabId = tabMeta["agent:parenttab"];
    if (typeof parentTabId !== "string" || parentTabId === "") {
        return {};
    }
    const initiativeORef = tabMeta["agent:initiative"];
    return {
        parentTabId,
        ...(typeof initiativeORef === "string" && initiativeORef !== "" ? { initiativeORef } : {}),
        ...(termMeta?.controller === "cmd" ? {} : { stopped: true }),
    };
}

/** Pure: is this submitted rename worth a write? Both sides trim, so retyping the same name is a
 *  no-op. An empty draft is NOT automatically a no-op: against an existing custom label it is the
 *  clear gesture (renameSession writes null and rowLabel falls back to the auto label), and only
 *  against no custom label at all does it mean "nothing happened". */
export function labelChanged(draft: string, current: string | undefined): boolean {
    return draft.trim() !== (current ?? "").trim();
}

/** Pure: base, else the lowest free "base N" (N from 2) not in taken: "demo", "demo 2", "demo 3". */
export function numberedName(base: string, taken: ReadonlySet<string>): string {
    if (!taken.has(base)) {
        return base;
    }
    let n = 2;
    while (taken.has(`${base} ${n}`)) {
        n++;
    }
    return `${base} ${n}`;
}

// fromProject: the label is the launch-time project name, which several agents in one project share
function rowLabel(s: SessionInput): { label: string; fromProject: boolean } {
    const custom = s.customLabel && s.customLabel.length > 0 ? s.customLabel : undefined;
    const title = s.title && s.title.trim().length > 0 ? s.title.trim() : undefined;
    const project = s.projectLabel && s.projectLabel.trim().length > 0 ? s.projectLabel.trim() : undefined;
    const agent = s.agent && s.agent.length > 0 ? s.agent : s.name;
    const label = custom ?? title ?? project ?? (agent && agent.length > 0 ? agent : "session");
    return { label, fromProject: custom == null && title == null && project != null };
}

function isAgentSession(s: SessionInput): boolean {
    return s.agent != null && s.agent !== "terminal";
}

function toRow(s: SessionInput, label: string): SessionRowVM {
    const subagents = s.subagents ?? [];
    const status = rollUpStatus(s.status, subagents);
    return {
        tabId: s.tabId,
        label,
        projectNamed: isAgentSession(s) && rowLabel(s).fromProject,
        customLabel: s.customLabel,
        projectLabel: s.projectLabel,
        cwd: s.cwd,
        runORef: s.runORef,
        parentTabId: s.parentTabId,
        initiativeORef: s.initiativeORef,
        stopped: s.stopped,
        effortORef: s.effortORef,
        brainstormFile: s.brainstormFile,
        builderCheck: s.builderCheck,
        brainstormJudge: s.brainstormJudge,
        agent: s.agent,
        status,
        active: s.active,
        blocked: isNeedsYou(status),
        pinned: s.pinned,
        isAgentsTab: s.isAgentsTab ?? false,
        detail: s.detail,
        model: s.model,
        subagents,
        subagentsExpanded: s.subagentsExpanded ?? false,
        termBlockOref: s.termBlockOref,
    };
}

/** Pure: ordered session inputs -> service groups (first-appearance order). A pinned session stays in
 *  its group; the Agent tree lifts it to the top of its project. */
export function buildSessionViewModel(sessions: SessionInput[]): SidebarViewModel {
    const groupOrder: string[] = [];
    const groupMap = new Map<string, SessionInput[]>();

    for (const s of sessions) {
        const label = s.serviceLabel;
        if (!groupMap.has(label)) {
            groupMap.set(label, []);
            groupOrder.push(label);
        }
        groupMap.get(label)!.push(s);
    }

    // agents named after their project share that name; number the repeats in tab order, as terminals are
    const labels = new Map<string, string>();
    const numbered = new Set<string>();
    for (const s of sessions) {
        const { label, fromProject } = rowLabel(s);
        if (!fromProject || !isAgentSession(s)) {
            labels.set(s.tabId, label);
            continue;
        }
        const name = numberedName(label, numbered);
        numbered.add(name);
        labels.set(s.tabId, name);
    }

    const groups: SessionGroupVM[] = groupOrder.map((label) => {
        const rows = groupMap.get(label)!.map((s) => toRow(s, labels.get(s.tabId)!));
        return { label, sessions: rows, aggregateStatus: aggregateStatus(rows.map((r) => r.status)) };
    });

    return { groups };
}

/** Phase 1 grouping: the last path segment of the terminal cwd (Phase 2 replaces this with the marker walk-up RPC). */
export function cwdToServiceLabel(cwd?: string): string {
    if (!cwd) {
        return NO_CWD_LABEL;
    }
    const trimmed = cwd.replace(/[\\/]+$/, "");
    const segments = trimmed.split(/[\\/]+/);
    const last = segments[segments.length - 1];
    return last && last.length > 0 ? last : NO_CWD_LABEL;
}

/** Sidebar visual order: each group's rows top-to-bottom. */
export function flattenVisualOrder(vm: SidebarViewModel): SessionRowVM[] {
    return vm.groups.flatMap((g) => g.sessions);
}

/** Pure: move draggedId before/after targetId within a single group, rewriting only the slots the
 *  group occupies in tabids — so group order (first-appearance) and every other group are left
 *  byte-for-byte identical. Returns the input array (same ref) on a no-op or when either id is not a
 *  member of the group. Reorders the Pinned group too (members = the pinned tabIds). */
export function reorderWithinGroup(
    tabids: string[],
    memberIds: string[],
    draggedId: string,
    targetId: string,
    placeBefore: boolean
): string[] {
    if (draggedId === targetId) {
        return tabids;
    }
    if (!memberIds.includes(draggedId) || !memberIds.includes(targetId)) {
        return tabids;
    }
    const without = memberIds.filter((id) => id !== draggedId);
    const targetIdx = without.indexOf(targetId);
    const insertAt = placeBefore ? targetIdx : targetIdx + 1;
    const newOrder = [...without.slice(0, insertAt), draggedId, ...without.slice(insertAt)];
    const slots = memberIds.map((id) => tabids.indexOf(id)).sort((a, b) => a - b);
    const result = [...tabids];
    slots.forEach((slot, i) => {
        result[slot] = newOrder[i];
    });
    return result;
}

/** Pure: the row's dot reflects children — the parent's own needs-you state (amber) dominates;
 *  otherwise any working child lifts an idle/working parent to working. */
export function rollUpStatus(parent: SessionStatus, subagents: SubagentVM[]): SessionStatus {
    if (isNeedsYou(parent)) {
        return parent;
    }
    if (subagents.some((s) => s.state === "working")) {
        return "working";
    }
    return parent;
}

/** Pure: the subagents the tree still shows — those still working or that failed (need attention).
 *  Children that finished cleanly (success) or terminated with unknown outcome (done) are dropped so
 *  a completed fan-out doesn't linger. Never mutates input. */
export function visibleSubagents(subagents: SubagentVM[]): SubagentVM[] {
    return subagents.filter((s) => s.state === "working" || s.state === "failure");
}

/** Pure: auto-expand while a child is working; a manual override (set this turn) wins.
 *  An empty list is never expanded (nothing to show). */
export function subagentExpanded(subagents: SubagentVM[], manualOverride?: boolean): boolean {
    if (subagents.length === 0) {
        return false;
    }
    if (manualOverride != null) {
        return manualOverride;
    }
    return subagents.some((s) => s.state === "working");
}

const MODEL_FAMILIES = ["opus", "sonnet", "haiku", "fable"];

/** Pure: a raw model id (e.g. "claude-opus-4-8") -> a short family label for the row tag.
 *  Unknown ids fall back to the id with a leading "claude-" stripped. Empty input -> "". */
export function modelLabel(modelId?: string): string {
    if (!modelId) {
        return "";
    }
    const lower = modelId.toLowerCase();
    for (const fam of MODEL_FAMILIES) {
        if (lower.includes(fam)) {
            return fam;
        }
    }
    return modelId.replace(/^claude-/i, "");
}

/** Launch-relevant block meta keys copied from a source terminal block to reproduce its session in a clone.
 *  cmd:shell/cmd:jwt are agent launch flags — dropping them would relaunch the clone without the
 *  injected JWT env (WAVETERM_JWT/BLOCKID), silently killing agent-status reporting; agent:baseargs
 *  keeps resume-on-reopen working for the clone. */
const DUPLICATE_META_KEYS = [
    "controller",
    "cmd",
    "cmd:args",
    "cmd:cwd",
    "cmd:interactive",
    "connection",
    "cmd:shell",
    "cmd:jwt",
    "agent:baseargs",
];

/** Pure: build the new block-def meta for a duplicated session from the source term block's meta.
 *  Always a terminal; copies only the launch-relevant keys that are present on the source so the clone
 *  reproduces exactly how the source was started (agent re-launches; a plain shell stays a shell in the cwd). */
export function buildDuplicateBlockMeta(sourceMeta: Record<string, any>): Record<string, any> {
    const meta: Record<string, any> = { view: "term" };
    for (const key of DUPLICATE_META_KEYS) {
        if (sourceMeta?.[key] != null) {
            meta[key] = sourceMeta[key];
        }
    }
    // cmd:args carries the source's task prompt after its flags; a duplicate is a fresh session with the same flags
    if (Array.isArray(sourceMeta?.["agent:baseargs"])) {
        meta["cmd:args"] = [...sourceMeta["agent:baseargs"]];
    }
    return meta;
}
