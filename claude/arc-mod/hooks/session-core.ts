// the joins behind the snapshot the cockpit's Session tab draws: the skills /skills lists and the MCP servers /mcp
// lists, from what the engine answers. kept free of the engine so vitest can run it; register.ts gathers the parts.
import type { CommandEntry } from "./commands-core";
import { SETTINGS_PATH } from "./commands-core";

export type SkillState = "on" | "off" | "user-invocable-only";

export type SessionSkill = {
    name: string;
    description: string;
    source: string;
    plugin?: string;
    state: SkillState;
    tokens?: number;
};

export type SessionMcpServer = {
    name: string;
    connected: boolean;
    reason?: string;
    message?: string;
    tools: { name: string; tokens: number; loaded: boolean }[];
};

// the fields of the breakdown's ContextSkill and ContextMcpTool the joins read; the engine's types satisfy them
type ListedSkill = { name: string; source: string; pluginName?: string; tokens: number };
type ContextTool = { name: string; serverName: string; tokens: number; isLoaded: boolean };

export type ConnectAnswer =
    | { isConnected: true; server: string }
    | { isConnected: false; reason: string; message: string };

const isState = (v: unknown): v is SkillState => v === "on" || v === "off" || v === "user-invocable-only";

// the engine refuses a publish whose stdin names a Claude settings file, so such a text goes out blank
const safeText = (text: string) => (SETTINGS_PATH.test(text) ? "" : text);

function skillOf(name: string, entry: CommandEntry | undefined, override: unknown, listed?: ListedSkill): SessionSkill {
    const plugin = entry?.plugin || listed?.pluginName;
    return {
        name,
        description: safeText(entry?.description ?? ""),
        source: entry?.source ?? listed?.source ?? "",
        ...(plugin && { plugin }),
        state: isState(override) ? override : "on",
        ...(listed && { tokens: listed.tokens }),
    };
}

// the skills the context lists, then those an override keeps out of it. an overridden skill the command list no
// longer has is gone, so it is dropped; a listed one is the context's either way
export function sessionSkills(
    listed: readonly ListedSkill[],
    overrides: Readonly<Record<string, unknown>>,
    commands: readonly CommandEntry[]
): SessionSkill[] {
    const byName = new Map(commands.map((c) => [c.name, c]));
    const skills = listed.map((s) => {
        // a plugin's command is listed by its namespaced name
        const entry = byName.get(s.name) ?? (s.pluginName ? byName.get(`${s.pluginName}:${s.name}`) : undefined);
        return skillOf(s.name, entry, overrides[s.name], s);
    });
    const seen = new Set(listed.map((s) => s.name));
    for (const [name, state] of Object.entries(overrides)) {
        const entry = byName.get(name);
        if (entry && !seen.has(name) && isState(state) && state !== "on") {
            skills.push(skillOf(name, entry, state));
        }
    }
    return skills;
}

const field = (obj: unknown, key: string): unknown =>
    typeof obj === "object" && obj !== null ? (obj as Record<string, unknown>)[key] : undefined;

const keysOf = (obj: unknown): string[] =>
    typeof obj === "object" && obj !== null && !Array.isArray(obj) ? Object.keys(obj) : [];

const stringsOf = (list: unknown): string[] =>
    Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : [];

// ~/.claude.json writes a project's key with forward slashes; windows paths are case-insensitive
const sameDir = (path: string) => path.replace(/\\/g, "/").toLowerCase();

function projectOf(claudeJson: unknown, cwd: string): unknown {
    const projects = field(claudeJson, "projects");
    const key = keysOf(projects).find((k) => cwd !== "" && sameDir(k) === sameDir(cwd));
    return key === undefined ? undefined : field(projects, key);
}

// every server the session knows of, once each: those with tools in the context, and those only the config names,
// which never connected and so have none
export function mcpServerNames(
    tools: readonly ContextTool[],
    claudeJson: unknown,
    mcpJson: unknown,
    cwd: string
): string[] {
    const project = projectOf(claudeJson, cwd);
    return [
        ...new Set([
            ...tools.map((t) => t.serverName),
            ...keysOf(field(claudeJson, "mcpServers")),
            ...keysOf(field(project, "mcpServers")),
            ...stringsOf(field(project, "disabledMcpServers")),
            ...keysOf(field(mcpJson, "mcpServers")),
        ]),
    ];
}

// one entry per server, under the name connect answered for a connected one, so a server's tool-name spelling and
// its config name fold together. a name connect threw on has no answer and reads not connected, with no reason
export function mcpServers(
    names: readonly string[],
    answers: ReadonlyMap<string, ConnectAnswer>,
    tools: readonly ContextTool[]
): SessionMcpServer[] {
    const resolved = (name: string) => {
        const answer = answers.get(name);
        return answer?.isConnected ? answer.server : name;
    };
    // only a connected server's tools ride in the context, and connect refuses the claude.ai tool-name spelling
    // (claude_ai_X) as unlisted although the breakdown names the server so (seen on 2.1.332)
    const withTools = new Set(tools.map((t) => t.serverName));
    const servers = new Map<string, SessionMcpServer>();
    for (const name of names) {
        const answer = answers.get(name);
        const key = resolved(name);
        if (servers.get(key)?.connected) {
            continue;
        }
        const connected = answer?.isConnected === true || withTools.has(name);
        const state =
            !connected && answer && !answer.isConnected
                ? { reason: answer.reason, message: safeText(answer.message) }
                : {};
        servers.set(key, { name: key, connected, ...state, tools: [] });
    }
    for (const t of tools) {
        servers.get(resolved(t.serverName))?.tools.push({ name: t.name, tokens: t.tokens, loaded: t.isLoaded });
    }
    return [...servers.values()];
}

// where the global config lives: CLAUDE_CONFIG_DIR when set, else the home folder; null with neither
export function claudeJsonPath(env: { configDir?: string; userProfile?: string; home?: string }): string | null {
    const dir = env.configDir || env.userProfile || env.home;
    return dir ? `${dir.replace(/[\\/]+$/, "")}/.claude.json` : null;
}
