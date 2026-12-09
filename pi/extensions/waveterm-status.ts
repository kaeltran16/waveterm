// pi extension reporting a running session into the Wave cockpit.
// Installed by `wsh install-agent-hooks` into ~/.pi/agent/extensions/waveterm-status.ts with
// __WSH_PATH__ substituted for the absolute wsh path. pi auto-loads every file in that directory.
// A bare pi outside a Wave block is fully inert: nothing runs without WAVETERM_BLOCKID + JWT.

import { spawn } from "node:child_process";

const REPLACEMENT_REASONS = new Set(["new", "resume", "fork", "reload"]);

/** Session title for the cockpit row: pi's explicit session name, else "" — the backend
 *  (PiTitleProvider) generates auto titles from the first user message, so the extension never
 *  fabricates a fallback that could overwrite a generated one. */
export function sessionTitle(sm: any): string {
    return sm?.getSessionName?.()?.trim() ?? "";
}

// basename strips the directory prefix from a tool file path (posix or windows separators).
export function basename(p: string): string {
    const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
    return i >= 0 ? p.slice(i + 1) : p;
}

// detailForTool mirrors the Claude Code hook's activity line (wshcmd-agenthook.go): a compact
// "reading/editing/writing <basename>" from the tool call args, falling back to the bare tool name.
export function detailForTool(toolName: string, args: any): string {
    const name = String(toolName ?? "").toLowerCase();
    const path =
        typeof args?.path === "string" && args.path
            ? args.path
            : typeof args?.file_path === "string"
              ? args.file_path
              : "";
    switch (name) {
        case "read":
            return path ? "reading " + basename(path) : name;
        case "edit":
            return path ? "editing " + basename(path) : name;
        case "write":
            return path ? "writing " + basename(path) : name;
        case "bash":
            return typeof args?.command === "string" && args.command ? "running " + args.command.slice(0, 60) : name;
    }
    return name || "tool";
}

// the cockpit's `/` panel lists what this session offers; pi's own source (extension, prompt, skill) is kept.
// stdin, not argv: the list does not fit Windows' command line, and pi.exec has no stdin.
export function publishCommands(pi: any, wshPath: string): void {
    try {
        if (typeof pi.getCommands !== "function") return;
        const list = pi.getCommands().map((c: any) => ({
            name: String(c.name ?? "").replace(/^\//, ""),
            description: c.description ?? "",
            source: c.source,
        }));
        const child = spawn(wshPath, ["claudecmds", "set"], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
        // pi's TUI owns the terminal and the panel's footer already says it shows built-ins only
        child.on("error", () => {});
        child.stdin.on("error", () => {});
        child.stdin.end(JSON.stringify(list));
    } catch {
        /* publishing is best-effort */
    }
}

// the session's cost so far, summed over the entry kinds pi itself bills in /session and its footer:
// usage records, compactions, branch summaries, assistant and tool-result messages. abandoned branches
// count too, since their tokens were paid for.
export function sessionCostUsd(entries: readonly any[]): number {
    let total = 0;
    for (const e of entries) {
        const usage =
            e?.type === "message"
                ? e.message?.role === "assistant" || e.message?.role === "toolResult"
                    ? e.message.usage
                    : undefined
                : e?.type === "usage" || e?.type === "compaction" || e?.type === "branch_summary"
                  ? e.usage
                  : undefined;
        const cost = Number(usage?.cost?.total);
        if (Number.isFinite(cost)) total += cost;
    }
    return total;
}

export type RateWindow = { pct: number; resetSec?: number };
export type RateWindows = { fiveHour?: RateWindow; week?: RateWindow };

const FIVE_HOUR_MINUTES = 5 * 60;
const WEEK_MINUTES = 7 * 24 * 60;
const ANTHROPIC_UNIFIED = "anthropic-ratelimit-unified-";
const CODEX = "x-codex-";
const CODEX_SLOTS = ["primary", "secondary"];

function headerNumber(h: Record<string, string>, name: string): number | undefined {
    const raw = h[name];
    if (raw == null || raw === "") return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
}

function rateWindow(pct: number | undefined, resetSec: number | undefined): RateWindow | undefined {
    if (pct == null) return undefined;
    return resetSec == null ? { pct } : { pct, resetSec };
}

// the subscription windows a provider response reports, in the shape Claude's five_hour / seven_day
// take. only two header families carry them: Anthropic's unified limits (Claude Pro/Max over OAuth,
// utilization as a 0-1 fraction) and Codex's (ChatGPT plans, a percent per window, sized in minutes).
// a codex window of any other length is left out rather than relabelled, and a provider that sends
// neither family (opencode-go, any api key) yields nothing.
export function rateWindowsFromHeaders(headers: Record<string, string> | undefined): RateWindows {
    const h: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers ?? {})) h[k.toLowerCase()] = String(v);
    const out: RateWindows = {};
    const anthropic = (claim: string) => {
        const util = headerNumber(h, `${ANTHROPIC_UNIFIED}${claim}-utilization`);
        return rateWindow(util == null ? undefined : util * 100, headerNumber(h, `${ANTHROPIC_UNIFIED}${claim}-reset`));
    };
    out.fiveHour = anthropic("5h");
    out.week = anthropic("7d");
    for (const slot of CODEX_SLOTS) {
        const minutes = headerNumber(h, `${CODEX}${slot}-window-minutes`);
        const w = rateWindow(
            headerNumber(h, `${CODEX}${slot}-used-percent`),
            headerNumber(h, `${CODEX}${slot}-reset-at`)
        );
        if (minutes === FIVE_HOUR_MINUTES) out.fiveHour ??= w;
        else if (minutes === WEEK_MINUTES) out.week ??= w;
    }
    if (out.fiveHour == null) delete out.fiveHour;
    if (out.week == null) delete out.week;
    return out;
}

const WINDOW_FLAGS: [keyof RateWindows, string, string][] = [
    ["fiveHour", "--five-hour-pct", "--five-hour-reset"],
    ["week", "--week-pct", "--week-reset"],
];

// `wsh agentstatus --usage` arguments, or null before the first context reading: a zero would read as an
// empty window. a window the provider did not report gets no flag, so it stays unknown, never 0%.
export function usageArgs(usage: any, costUsd: number, windows: RateWindows): string[] | null {
    if (usage?.percent == null) return null;
    const args = [
        "agentstatus",
        "--usage",
        "--context-pct",
        String(usage.percent),
        "--context-max",
        String(usage.contextWindow),
        "--cost-usd",
        String(costUsd),
    ];
    for (const [key, pctFlag, resetFlag] of WINDOW_FLAGS) {
        const w = windows[key];
        if (w == null) continue;
        args.push(pctFlag, String(w.pct));
        if (w.resetSec != null) args.push(resetFlag, String(Math.floor(w.resetSec)));
    }
    return args;
}

export function registerWavetermStatus(pi: any, wshPath: string): void {
    // outside a Wave block the agentstatus RPC is unreachable — registering the handlers would
    // exec a failing wsh process on every lifecycle event, so stay inert instead
    if (!process.env.WAVETERM_BLOCKID) return;
    let state: "working" | "idle" = "idle";
    const report = async (ctx: any, next: "working" | "idle", detail = "", ended = false) => {
        state = next;
        const args = [
            "agentstatus",
            "--agent",
            "pi",
            "--state",
            next,
            "--cwd",
            ctx.cwd ?? "",
            "--transcript",
            ctx.sessionManager.getSessionFile() ?? "",
            "--session-id",
            ctx.sessionManager.getSessionId() ?? "",
            "--title",
            sessionTitle(ctx.sessionManager),
            "--provider",
            ctx.model?.provider ?? "",
            "--model",
            ctx.model?.id ?? "",
        ];
        if (detail) args.push("--detail", detail.slice(0, 160));
        // the shell outlives pi, so only this flag tells the phone the session is gone
        if (ended) args.push("--ended");
        try {
            await pi.exec(wshPath, args);
        } catch {
            /* live reporting is best-effort */
        }
    };

    // the latest response's windows only: after a switch to a provider that sends none, the old
    // provider's reading must not keep speaking for this session
    let windows: RateWindows = {};
    const reportUsage = async (ctx: any, ended: any) => {
        const entries: any[] = ctx.sessionManager.getEntries?.() ?? [];
        // pi runs message_end handlers before it appends that message, so the one just ended counts from
        // the event; the identity check keeps a pi that appends first from billing it twice
        const pending =
            ended != null && !entries.some((e) => e?.message === ended) ? [{ type: "message", message: ended }] : [];
        const args = usageArgs(ctx.getContextUsage?.(), sessionCostUsd([...entries, ...pending]), windows);
        if (args == null) return;
        try {
            await pi.exec(wshPath, args);
        } catch {
            /* live reporting is best-effort */
        }
    };
    pi.on("after_provider_response", (event: any) => {
        windows = rateWindowsFromHeaders(event?.headers);
    });

    // every startup, /reload, /new, /resume, /fork and /clone fires one, so the published list follows the session
    pi.on("session_start", async (_event: any, ctx: any) => {
        publishCommands(pi, wshPath);
        await report(ctx, "idle");
    });
    pi.on("session_info_changed", (_event: any, ctx: any) => report(ctx, state));
    pi.on("model_select", (_event: any, ctx: any) => report(ctx, state));
    pi.on("agent_start", (_event: any, ctx: any) => report(ctx, "working"));
    pi.on("tool_execution_start", (event: any, ctx: any) =>
        report(ctx, "working", detailForTool(event.toolName, event.args))
    );
    pi.on("message_end", async (event: any, ctx: any) => {
        await report(ctx, state);
        await reportUsage(ctx, event?.message);
    });
    pi.on("agent_settled", (_event: any, ctx: any) => report(ctx, "idle"));
    // only quit ends the session: a replacement's session_start reports the new file, and the view follows it
    pi.on("session_shutdown", (event: any, ctx: any) =>
        report(ctx, "idle", "", !REPLACEMENT_REASONS.has(event?.reason))
    );
    // a compaction holds the session like a turn: it confirms a typed handoff /compact and keeps wakes out
    // while it runs. afterwards the session is back in whatever state the compaction interrupted.
    let beforeCompact: "working" | "idle" = "idle";
    pi.on("session_before_compact", async (_event: any, ctx: any) => {
        beforeCompact = state;
        await report(ctx, "working");
    });
    pi.on("session_compact", (_event: any, ctx: any) => report(ctx, beforeCompact));
    pi.on("session_compact_failed", (_event: any, ctx: any) => report(ctx, beforeCompact));
}

export default function wavetermStatus(pi: any): void {
    registerWavetermStatus(pi, "__WSH_PATH__");
}
