// pi extension: the pi side of the arc mod's cache band (claude/arc-mod/hooks/register.ts). When a turn ends it
// shows what the turn re-billed for a missed prompt cache above the editor until the next turn starts, and inside
// an Arc block sends the same notice to the cockpit. Installed by `wsh install-agent-hooks` as
// ~/.pi/agent/extensions/waveterm-cache/index.ts with __WSH_PATH__ substituted and the core import below pointed
// at the arc mod's cache-core.ts, installed beside it: both harnesses judge a miss by one rule.
import type { TranscriptEntry } from "../../claude/arc-mod/hooks/cache-core";
import { cacheMissNotice } from "../../claude/arc-mod/hooks/cache-core";

const WIDGET_KEY = "arc-cache-miss";
const MINUTE_MS = 60_000;
// pi's anthropic api writes 5-minute cache entries, or hour ones under PI_CACHE_RETENTION=long. no other
// provider's window is known (deepseek's prefix cache has no fixed one), so none of them names idle time
const ANTHROPIC_PROVIDER = "anthropic";
const ANTHROPIC_TTL_MS = 5 * MINUTE_MS;
const ANTHROPIC_LONG_TTL_MS = 60 * MINUTE_MS;
const LONG_RETENTION = "long";
const UNKNOWN_TTL_MS = Infinity;
const CACHE_WARM_KIND = "cache_warm";
// a hung wsh must not hold the end of the turn
const NOTIFY_TIMEOUT_MS = 10_000;

// pi's context changed here: the next request's prompt is new content, not re-billed content
const BOUNDARY: TranscriptEntry = { type: "system", subtype: "compact_boundary" };
const PROMPT: TranscriptEntry = { type: "user", message: { content: "" } };

function isoTime(t: unknown): string | undefined {
    const ms = typeof t === "number" ? t : Date.parse(String(t));
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

// one pi request in the shape of a claude transcript row; the id only has to be unique, since the core folds
// rows sharing an id into one response
function request(id: number, timestamp: unknown, provider: string, model: string, usage: any): TranscriptEntry {
    return {
        type: "assistant",
        timestamp: isoTime(timestamp),
        message: {
            id: String(id),
            model: `${provider}/${model}`,
            usage: {
                input_tokens: usage?.input ?? 0,
                cache_read_input_tokens: usage?.cacheRead ?? 0,
                cache_creation_input_tokens: usage?.cacheWrite ?? 0,
            },
        },
    };
}

function reply(m: any, id: number): TranscriptEntry | null {
    return m?.role === "assistant" ? request(id, m.timestamp, m.provider, m.model, m.usage) : null;
}

// a cache warm-up is a request too: the next one reads the cache it refreshed
function sessionRow(e: any, id: number): TranscriptEntry | null {
    if (e?.type === "compaction" || e?.type === "branch_summary") {
        return BOUNDARY;
    }
    if (e?.type === "usage" && e.kind === CACHE_WARM_KIND) {
        return request(id, e.timestamp, e.provider, e.model, e.usage);
    }
    return e?.type === "message" ? reply(e.message, id) : null;
}

// the session's branch before the turn, then the turn as one prompt's requests. pi may not have appended the
// turn's last message yet, so the turn comes from the event and its messages are dropped from the branch by
// identity: each counts once whether or not pi has written it
function turnTranscript(branch: readonly any[], turn: readonly any[]): TranscriptEntry[] {
    const inTurn = new Set(turn);
    const rows: (TranscriptEntry | null)[] = [];
    for (const e of branch) {
        if (!inTurn.has(e?.message)) {
            rows.push(sessionRow(e, rows.length));
        }
    }
    rows.push(PROMPT);
    for (const m of turn) {
        rows.push(reply(m, rows.length));
    }
    return rows.filter((r): r is TranscriptEntry => r !== null);
}

function cacheTtlMs(turn: readonly any[]): number {
    const last = [...turn].reverse().find((m) => m?.role === "assistant");
    if (last?.provider !== ANTHROPIC_PROVIDER) {
        return UNKNOWN_TTL_MS;
    }
    return process.env.PI_CACHE_RETENTION === LONG_RETENTION ? ANTHROPIC_LONG_TTL_MS : ANTHROPIC_TTL_MS;
}

export function registerCacheMiss(pi: any, wshPath: string): void {
    const inArc = Boolean(process.env.WAVETERM_BLOCKID && process.env.WAVETERM_JWT);

    pi.on("agent_start", (_event: any, ctx: any) => {
        ctx.ui.setWidget(WIDGET_KEY, undefined);
    });

    // once per run, never per message: a turn whose first request missed notifies once
    pi.on("agent_end", async (event: any, ctx: any) => {
        const turn: any[] = event?.messages ?? [];
        const notice = cacheMissNotice(turnTranscript(ctx.sessionManager.getBranch(), turn), cacheTtlMs(turn));
        if (!notice) {
            return;
        }
        ctx.ui.setWidget(WIDGET_KEY, [notice]);
        if (!inArc) {
            return;
        }
        try {
            const ran = await pi.exec(wshPath, ["notify", notice, "--level", "warn", "--transient"], {
                timeout: NOTIFY_TIMEOUT_MS,
            });
            if (ran.code !== 0) {
                throw new Error(ran.killed ? "no answer" : `exited ${ran.code}: ${String(ran.stderr).trim()}`);
            }
        } catch (err) {
            ctx.ui.notify(
                `arc: wsh notify could not tell the cockpit: ${err instanceof Error ? err.message : String(err)}`,
                "warning"
            );
        }
    });
}

export default function wavetermCache(pi: any): void {
    registerCacheMiss(pi, "__WSH_PATH__");
}
