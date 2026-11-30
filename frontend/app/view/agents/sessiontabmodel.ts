// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Session workspace tab: Claude's /context, /usage, /cost, /status, /mcp and /skills dialogs, read-only. Usage and
// Cost read agent.usage; the rest read the snapshot the arc mod publishes on request (wsh claudesession set). This is
// where the snapshot's shape is defined; the mod does the joins, so the tab only parses and draws.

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

// a bare command only: with arguments it is the TUI's to handle, and pi has none of these dialogs
export function sessionSection(text: string, harness: string | undefined): SessionSection | null {
    if (harness === PI_HARNESS) {
        return null;
    }
    return COMMAND_SECTION[text.trim()] ?? null;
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

export type SessionSnapshot = {
    usage: { startedAt: number; context: { tokens?: number; window: number; percent?: number; breakdown?: Breakdown } };
    model: string;
    version: string;
    cwd: string;
    skills: {
        name: string;
        description: string;
        source: string;
        plugin?: string;
        state: SkillState;
        tokens?: number;
    }[];
    mcp: {
        name: string;
        connected: boolean;
        reason?: string;
        message?: string;
        tools: { name: string; tokens: number; loaded: boolean }[];
    }[];
    errors?: Record<string, string>;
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
