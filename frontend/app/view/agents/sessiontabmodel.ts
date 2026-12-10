// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Session workspace tab: Claude's /context, /usage, /cost, /status, /mcp and /skills dialogs, read-only. Usage and
// Cost read agent.usage; the rest read the snapshot the arc mod publishes on request (wsh claudesession set). A pi
// session has the MCP and Skills sections only, from the snapshot its arc extension publishes unasked whenever it
// changes (pi/extensions/waveterm-sessiontab.ts). This is where the snapshot's shape is defined; the mod and the
// extension do the joins, so the tab only parses and draws.

import { PI_HARNESS } from "./picommands";

export type SessionSection = "context" | "usage" | "cost" | "status" | "mcp" | "skills";

export const SESSION_SECTIONS: { section: SessionSection; label: string }[] = [
    { section: "context", label: "Context" },
    { section: "usage", label: "Usage" },
    { section: "cost", label: "Cost" },
    { section: "status", label: "Status" },
    { section: "mcp", label: "MCP" },
    { section: "skills", label: "Skills" },
];

// how long a taken request waits on the mod's snapshot before the tab says it did not answer
export const SESSION_ANSWER_MS = 15000;

const COMMAND_SECTION: Record<string, SessionSection> = Object.fromEntries(
    SESSION_SECTIONS.map(({ section }) => [`/${section}`, section])
);

// pi reports its skills and MCP servers and none of the rest
const PI_SECTIONS: SessionSection[] = ["mcp", "skills"];

// whether the session publishes its snapshot unasked rather than answering a request: pi's extension cannot open a
// control stream of its own beside the one its control extension reads
export function pushesSnapshot(harness: string | undefined): boolean {
    return harness === PI_HARNESS;
}

export function sessionSections(harness: string | undefined): { section: SessionSection; label: string }[] {
    return pushesSnapshot(harness) ? SESSION_SECTIONS.filter((s) => PI_SECTIONS.includes(s.section)) : SESSION_SECTIONS;
}

// a bare command only: with arguments it is the TUI's to handle. pi's own /mcp manager stays one click away in the tab
export function sessionSection(text: string, harness: string | undefined): SessionSection | null {
    const section = COMMAND_SECTION[text.trim()] ?? null;
    return section != null && sessionSections(harness).some((s) => s.section === section) ? section : null;
}

export type SkillState = "on" | "off" | "user-invocable-only";

export type ContextCategory = {
    name: string;
    tokens: number;
    color: string;
    isDeferred?: boolean;
    kind?: "used" | "deferred" | "buffer" | "free";
};

export type ContextGridCell = {
    color: string;
    isFilled: boolean;
    categoryName: string;
    tokens: number;
    percentage: number;
    squareFullness: number;
};

// the engine's SessionContextBreakdown, passed through unchanged: the fields the tab reads
export type Breakdown = {
    categories?: ContextCategory[];
    gridRows?: ContextGridCell[][];
    memoryFiles?: { path: string; type: string; tokens: number }[];
    totalTokens?: number;
    rawMaxTokens?: number;
    percentage?: number;
    model?: string;
    modelLabel?: string;
};

// the settings sources in Claude's merge order, highest first
export type SkillScope = "policy" | "flag" | "local" | "project" | "user";

export type SessionSkill = {
    name: string;
    description: string;
    source: string;
    plugin?: string;
    state: SkillState;
    tokens?: number;
    // the highest-precedence source whose skillOverrides names the skill
    scope?: SkillScope;
};

export type SessionMcpServer = {
    name: string;
    connected: boolean;
    reason?: string;
    message?: string;
    // the name /mcp enable|disable takes, and the row's name when set. a claude.ai connector's row is named by its
    // toggle name when the mod can rebuild it from the tool spelling, else it keeps the tool spelling and has none
    toggleName?: string;
    // pi reports no token counts, and how the model reaches each tool (codemode, deferred, direct)
    tools: { name: string; tokens?: number; loaded: boolean; exposure?: string }[];
};

export type SessionSnapshot = {
    usage: { startedAt: number; context: { tokens?: number; window: number; percent?: number; breakdown?: Breakdown } };
    model: string;
    version: string;
    cwd: string;
    skills: SessionSkill[];
    mcp: SessionMcpServer[];
    errors?: Record<string, string>;
    // keyed by toggleName, with when the mod noted it. the mod repeats a refusal in each snapshot until that server
    // is toggled again or SESSION_ANSWER_MS passes
    mcpRefused?: Record<string, { reason: string; at: number }>;
    // what a section says in place of an empty list, when empty does not mean none: pi's MCP turned off or run by an
    // extension, or its skills not yet named
    notes?: Partial<Record<SessionSection, string>>;
};

function isObject(v: unknown): v is Record<string, unknown> {
    return v != null && typeof v === "object" && !Array.isArray(v);
}

// a part the mod failed to gather falls back to its empty value, so a section draws what arrived
export function parseSessionSnapshot(text: string): SessionSnapshot | null {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return null;
    }
    if (!isObject(raw)) {
        return null;
    }
    const usage = isObject(raw.usage) ? raw.usage : {};
    const context = isObject(usage.context) ? usage.context : {};
    return {
        ...(raw as Partial<SessionSnapshot>),
        usage: {
            startedAt: typeof usage.startedAt === "number" ? usage.startedAt : 0,
            context: { window: 0, ...context },
        },
        model: typeof raw.model === "string" ? raw.model : "",
        version: typeof raw.version === "string" ? raw.version : "",
        cwd: typeof raw.cwd === "string" ? raw.cwd : "",
        skills: Array.isArray(raw.skills) ? raw.skills : [],
        mcp: Array.isArray(raw.mcp) ? raw.mcp : [],
    } as SessionSnapshot;
}

export type SessionView = "waiting" | "unanswered" | "ready";

// requestedAt and snapshotTs are both unix ms on this machine's clock (wavesrv stamps the snapshot when it is set)
export function sessionView(requestedAt: number, taken: boolean, snapshotTs: number, now: number): SessionView {
    if (!taken) {
        return "unanswered";
    }
    if (snapshotTs >= requestedAt) {
        return "ready";
    }
    return now < requestedAt + SESSION_ANSWER_MS ? "waiting" : "unanswered";
}

// a pushed snapshot is current whenever it was published, so any one is ready; with none the tab waits the answer time
export function pushedSessionView(openedAt: number, snapshotTs: number, now: number): SessionView {
    if (snapshotTs > 0) {
        return "ready";
    }
    return now < openedAt + SESSION_ANSWER_MS ? "waiting" : "unanswered";
}

export const NO_STREAM_REASON = "The session's Arc mod is not listening, so no change could be confirmed.";
export const NO_TOGGLE_NAME_REASON = "The session did not report the name /mcp takes for this server.";
export const SCOPE_LOCKED_REASON: Record<"policy" | "flag", string> = {
    policy: "Set by managed policy settings, which override any change here.",
    flag: "Set by the session's --settings flag, which overrides any change here.",
};
export const NOT_SHOWN_NOTE = "The session has not shown this change.";

export function skillOn(s: SessionSkill): boolean {
    return s.state === "on";
}

// "disabled" is what the session reports for a server /mcp disable turned off; any other reason is a failed connect
export function mcpOn(s: SessionMcpServer): boolean {
    return s.reason !== "disabled";
}

export function skillSwitchBlock(taken: boolean | null, s: SessionSkill): string | null {
    if (taken === false) {
        return NO_STREAM_REASON;
    }
    return s.scope === "policy" || s.scope === "flag" ? SCOPE_LOCKED_REASON[s.scope] : null;
}

export function mcpSwitchBlock(taken: boolean | null, s: SessionMcpServer): string | null {
    if (taken === false) {
        return NO_STREAM_REASON;
    }
    return s.toggleName ? null : NO_TOGGLE_NAME_REASON;
}

// a skill the user settings turned off is turned back on there; anything else is turned off there
export function everyProjectAsk(s: SessionSkill): { on: boolean; title: string } {
    const on = s.scope === "user" && s.state === "off";
    return { on, title: on ? "Turn back on in every project" : "Turn off in every project" };
}

// a skill row is keyed by its name, an MCP row by its toggleName
export type ToggleAsk = { section: "skills" | "mcp"; name: string; on: boolean; at: number };
export type ToggleAnswer =
    | { kind: "pending" }
    | { kind: "settled" }
    | { kind: "refused"; reason: string }
    | { kind: "timedout" };

function shownOn(ask: ToggleAsk, snapshot: SessionSnapshot): boolean | null {
    if (ask.section === "mcp") {
        const server = snapshot.mcp.find((s) => s.toggleName === ask.name);
        return server ? mcpOn(server) : null;
    }
    const skill = snapshot.skills.find((s) => s.name === ask.name);
    return skill ? skillOn(skill) : null;
}

// only a snapshot stamped at or after the toggle answers it: an earlier one can predate the session seeing the write.
// a refusal noted before the toggle is a previous one, which a snapshot gathered before the re-toggle reached the mod
// can still carry
export function toggleAnswer(
    ask: ToggleAsk,
    snapshotTs: number,
    snapshot: SessionSnapshot | null,
    now: number
): ToggleAnswer {
    if (snapshot != null && snapshotTs >= ask.at) {
        const refused = ask.section === "mcp" ? snapshot.mcpRefused?.[ask.name] : undefined;
        if (refused != null && refused.at >= ask.at) {
            return { kind: "refused", reason: refused.reason };
        }
        if (shownOn(ask, snapshot) === ask.on) {
            return { kind: "settled" };
        }
    }
    return now < ask.at + SESSION_ANSWER_MS ? { kind: "pending" } : { kind: "timedout" };
}

// what a toggled row shows beside the session's state: waiting on it, why it did not land, or that it never showed
export type RowChange =
    | { phase: "pending"; ask: ToggleAsk }
    | { phase: "failed"; text: string }
    | { phase: "timedout" };

// the tab shows one agent's changes at a time, keyed by section and name
export type AgentChanges = { blockId: string; rows: Record<string, RowChange> };

// a toggle's result belongs to the agent it was sent for: once the tab has moved to another agent, whose same-named
// row is a different server or skill, it is dropped
export function putChange(held: AgentChanges, blockId: string, key: string, change: RowChange): AgentChanges {
    if (held.blockId !== blockId) {
        return held;
    }
    return { ...held, rows: { ...held.rows, [key]: change } };
}

// the last snapshot read, tagged with the agent it was read for
export type HeldSnapshot = { blockId?: string; ts: number; snapshot: SessionSnapshot | null };

const NO_SNAPSHOT: HeldSnapshot = { ts: 0, snapshot: null };

// the tab is reused across an agent switch, and the last agent's read can land after the switch renders: a snapshot
// read for another agent reads as none yet rather than drawing as the shown one's
export function shownSnapshot(held: HeldSnapshot, blockId: string | undefined): HeldSnapshot {
    return blockId != null && held.blockId === blockId ? held : NO_SNAPSHOT;
}

// a refusal is held only until its server is toggled again or SESSION_ANSWER_MS passes, so an answered change is
// stored as the row's note rather than re-derived
export function settleChanges(
    changes: Record<string, RowChange>,
    snapshotTs: number,
    snapshot: SessionSnapshot | null,
    now: number
): Record<string, RowChange> {
    let next = changes;
    for (const [key, change] of Object.entries(changes)) {
        const answer = change.phase === "pending" ? toggleAnswer(change.ask, snapshotTs, snapshot, now) : null;
        if (answer == null || answer.kind === "pending") {
            continue;
        }
        next = next === changes ? { ...changes } : next;
        if (answer.kind === "settled") {
            delete next[key];
        } else {
            next[key] = answer.kind === "refused" ? { phase: "failed", text: answer.reason } : { phase: "timedout" };
        }
    }
    return next;
}

// the snapshot parts each section draws from, as the mod names them in errors
const SECTION_PARTS: Record<SessionSection, string[]> = {
    context: ["usage"],
    usage: [],
    cost: [],
    status: ["model", "version", "cwd", "usage"],
    mcp: ["mcp"],
    skills: ["command.list", "settings.read"],
};

export function sectionErrors(errors: Record<string, string> | undefined, section: SessionSection): string[] {
    return SECTION_PARTS[section].flatMap((part) => (errors?.[part] ? [errors[part]] : []));
}

// the engine's theme color names onto @theme tokens; an unknown name reads muted
const ENGINE_COLOR: Record<string, string> = {
    claude: "bg-rt-claude",
    warning: "bg-warning",
    permission: "bg-accent",
    promptBorder: "bg-ink-mid",
    inactive: "bg-ink-faint",
    success: "bg-success",
    error: "bg-error",
    green_FOR_SUBAGENTS_ONLY: "bg-success",
    cyan_FOR_SUBAGENTS_ONLY: "bg-accent-300",
    purple_FOR_SUBAGENTS_ONLY: "bg-skill",
};

export function engineColorClass(color: string): string {
    return ENGINE_COLOR[color] ?? "bg-muted";
}

export type ContextTotals = { tokens: number | null; window: number; pct: number | null };

// the breakdown's numbers first; before the session's first response it has no percentage, so agent.usage fills it
export function contextTotals(snapshot: SessionSnapshot, usagePct: number | undefined): ContextTotals {
    const ctx = snapshot.usage.context;
    const b = ctx.breakdown;
    const pct = b?.percentage ?? ctx.percent ?? usagePct;
    return {
        tokens: b?.totalTokens ?? ctx.tokens ?? null,
        window: b?.rawMaxTokens ?? ctx.window,
        pct: pct == null ? null : Math.round(pct),
    };
}

export type CategoryRow = { name: string; tokens: number; share: number; colorClass: string; apart: boolean };

// deferred, buffer and free rows sit apart from what the context holds; an engine without kind marks deferred alone
export function categoryRows(categories: ContextCategory[] | undefined, window: number): CategoryRow[] {
    const rows = (categories ?? []).map((c) => ({
        name: c.name,
        tokens: c.tokens,
        share: window > 0 ? (c.tokens / window) * 100 : 0,
        colorClass: engineColorClass(c.color),
        apart: c.kind != null ? c.kind !== "used" : c.isDeferred === true,
    }));
    return [...rows.filter((r) => !r.apart), ...rows.filter((r) => r.apart)];
}
