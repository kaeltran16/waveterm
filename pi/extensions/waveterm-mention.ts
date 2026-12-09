// pi extension: tagging other live agent tabs with @@, the pi side of the arc mod's mention hooks
// (claude/arc-mod/hooks/register.ts). Installed by `wsh install-agent-hooks` as
// ~/.pi/agent/extensions/waveterm-mention/index.ts with __WSH_PATH__ substituted and the core import below
// pointed at the arc mod's mention-core.ts, installed beside it: both harnesses tag through one core.
// Outside an Arc block nothing registers.
import type { AgentRow } from "../../claude/arc-mod/hooks/mention-core";
import {
    mentionContext,
    mentionQuery,
    needsFetch,
    parseAgents,
    submittedTags,
    suggestions,
} from "../../claude/arc-mod/hooks/mention-core";

// a tag being typed: the core's tag shape, its name still allowed to be empty
const TOKEN_RE = /(?<![\w@])@@[A-Za-z0-9_-]*$/;
// pkg/agentmsg's envelope: another agent's message typed into this terminal, never this user's words
const AGENT_ENVELOPE_PREFIX = '[Message from agent "';
// a hung wsh must not hold the user's prompt forever
const LIST_TIMEOUT_MS = 10_000;
const CONTEXT_TYPE = "arc-mention";

type Roster = AgentRow[] | { error: string };

// the @@ token ending at the cursor, and where it starts in the whole text, so a new tag refetches the roster
export function tagAtCursor(
    lines: readonly string[],
    line: number,
    col: number
): { token: string; start: number } | null {
    const before = (lines[line] ?? "").slice(0, col);
    const m = before.match(TOKEN_RE);
    if (!m) {
        return null;
    }
    const offset = lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
    return { token: m[0], start: offset + before.length - m[0].length };
}

// typed at this pi's prompt. rpc and extension input is the cockpit or another program, a slash command is
// not a message to anyone, and an enveloped message is another agent's: none of them may make this agent
// message a third one
export function isTaggableInput(source: string, text: string): boolean {
    if (source !== "interactive") {
        return false;
    }
    const t = text.trimStart();
    return !t.startsWith("/") && !t.startsWith(AGENT_ENVELOPE_PREFIX);
}

export function registerMentions(pi: any, wshPath: string): void {
    if (!process.env.WAVETERM_BLOCKID || !process.env.WAVETERM_JWT) {
        return;
    }

    async function liveAgents(): Promise<AgentRow[]> {
        const ran = await pi.exec(wshPath, ["agents", "list", "--json", "--others"], { timeout: LIST_TIMEOUT_MS });
        if (ran.killed) {
            throw new Error(`wsh agents list gave no answer in ${LIST_TIMEOUT_MS / 1000}s`);
        }
        if (ran.code !== 0) {
            throw new Error(`wsh exited ${ran.code}: ${String(ran.stderr).trim()}`);
        }
        return parseAgents(ran.stdout);
    }

    async function roster(): Promise<Roster> {
        try {
            return await liveAgents();
        } catch (err) {
            return { error: err instanceof Error ? err.message : String(err) };
        }
    }

    // fetched once per tag: a failed fetch is an empty roster until the next tag, one spawn per tag at most
    let cache: { start: number; rows: Promise<AgentRow[]> } | null = null;
    function typeaheadAgents(ctx: any, token: string, start: number): Promise<AgentRow[]> {
        if (cache !== null && !needsFetch(cache.start, token, start)) {
            return cache.rows;
        }
        const rows = liveAgents().catch((err): AgentRow[] => {
            ctx.ui.notify(
                `arc: @@ could not list agents: ${err instanceof Error ? err.message : String(err)}`,
                "warning"
            );
            return [];
        });
        cache = { start, rows };
        return rows;
    }

    pi.on("session_start", (_event: any, ctx: any) => {
        cache = null;
        if (ctx.mode !== "tui") {
            return;
        }
        ctx.ui.addAutocompleteProvider((current: any) => ({
            async getSuggestions(lines: string[], line: number, col: number, options: any) {
                const at = tagAtCursor(lines, line, col);
                if (at === null) {
                    return current.getSuggestions(lines, line, col, options);
                }
                const rows = await typeaheadAgents(ctx, at.token, at.start);
                const items = suggestions(rows, mentionQuery(at.token) ?? "").map((s) => ({
                    value: s.text,
                    label: s.label,
                    description: s.description,
                }));
                if (options?.signal?.aborted || items.length === 0) {
                    return current.getSuggestions(lines, line, col, options);
                }
                return { items, prefix: at.token };
            },
            // an @-prefixed completion writes the value and a space over the prefix, as a tag wants
            applyCompletion(lines: string[], line: number, col: number, item: any, prefix: string) {
                return current.applyCompletion(lines, line, col, item, prefix);
            },
            shouldTriggerFileCompletion(lines: string[], line: number, col: number) {
                return current.shouldTriggerFileCompletion?.(lines, line, col) ?? true;
            },
        }));
    });

    // the context for an idle prompt rides on the run it starts. set by the input that resolved it and cleared
    // by every input, so a prompt that never started a run cannot lend its context to a later one
    let pending: string | null = null;

    // the roster is fetched fresh, not from the typeahead: a tagged agent may have closed since the pick. only
    // context for this agent is attached; the user's text goes to no one else, and the input passes unchanged
    pi.on("input", async (event: any) => {
        pending = null;
        const tags = isTaggableInput(event.source, event.text ?? "") ? submittedTags(event.text) : [];
        if (tags.length === 0) {
            return { action: "continue" };
        }
        const context = mentionContext(tags, await roster());
        if (event.streamingBehavior) {
            // queued into the running turn just ahead of the prompt it describes
            pi.sendMessage(
                { customType: CONTEXT_TYPE, content: context, display: false },
                { deliverAs: event.streamingBehavior }
            );
        } else {
            pending = context;
        }
        return { action: "continue" };
    });

    pi.on("before_agent_start", (event: any) => {
        if (event.messageType !== "user" || pending === null) {
            return undefined;
        }
        const content = pending;
        pending = null;
        return { message: { customType: CONTEXT_TYPE, content, display: false } };
    });
}

export default function wavetermMention(pi: any): void {
    registerMentions(pi, "__WSH_PATH__");
}
