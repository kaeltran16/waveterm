// the snapshot a pi session publishes for the cockpit's Session tab: its skills and MCP servers, joined from what pi
// tells an extension. pure, so vitest runs it; waveterm-sessiontab.ts gathers the parts and publishes.
//
// pi's built-in MCP keeps each server's connection state to itself, so the join reads what it leaves visible: the
// mcp.json files it reads, the servers extensions register, and the mcp__<server>__<tool> tools it registers once a
// server connects. the shape is the tab's SessionSnapshot (frontend/app/view/agents/sessiontabmodel.ts).

export type PiSourceInfo = { path?: string; source?: string; scope?: string; origin?: string };
export type PiSkill = {
    name: string;
    description?: string;
    sourceInfo?: PiSourceInfo;
    disableModelInvocation?: boolean;
};
export type PiCommand = { name: string; description?: string; source?: string; sourceInfo?: PiSourceInfo };
export type PiTool = {
    name: string;
    exposure?: string;
    namespace?: { name?: string; aliases?: string[] };
    sourceInfo?: PiSourceInfo;
};

export type SessionSkill = {
    name: string;
    description: string;
    source: string;
    plugin?: string;
    state: "on" | "user-invocable-only";
};

export type SessionMcpServer = {
    name: string;
    connected: boolean;
    reason?: string;
    message?: string;
    tools: { name: string; loaded: boolean; exposure?: string }[];
};

export type ConfigServer = { name: string; enabled: boolean };

export type McpMode = { kind: "builtin" } | { kind: "replaced"; by: string } | { kind: "off" };

const BUILTIN_MCP = "builtin:mcp";
const MCP_COMMAND = "mcp";
const SKILL_COMMAND = "skill:";
const TOOL_PREFIX = "mcp__";

export const NOT_CONNECTED_MESSAGE =
    "pi has no tools from this server yet: it may still be starting, have failed, or need a sign-in. /mcp in the session shows which.";

function skillOf(name: string, description: string | undefined, info: PiSourceInfo | undefined, hidden: boolean) {
    const plugin = info?.origin === "package" ? info.source : undefined;
    return {
        name,
        description: description ?? "",
        source: info?.scope ?? "",
        ...(plugin && { plugin }),
        state: hidden ? "user-invocable-only" : "on",
    } satisfies SessionSkill;
}

// the skills the last prompt's system prompt loaded when the session has run one, since only that list says which the
// model cannot pick; before it, the skill commands pi lists, which carry the same skills unless enableSkillCommands
// is off
export function sessionSkills(fromPrompt: readonly PiSkill[] | null, commands: readonly PiCommand[]): SessionSkill[] {
    if (fromPrompt != null) {
        return fromPrompt.map((s) => skillOf(s.name, s.description, s.sourceInfo, s.disableModelInvocation === true));
    }
    return commands
        .filter((c) => c.source === "skill" && c.name.startsWith(SKILL_COMMAND))
        .map((c) => skillOf(c.name.slice(SKILL_COMMAND.length), c.description, c.sourceInfo, false));
}

// who runs MCP in this session: pi's built-in extension registers /mcp, an extension that registers its own replaces
// it, and with neither (settings, --no-mcp, --no-extensions, or a pi without MCP) the session has none
export function mcpMode(commands: readonly PiCommand[]): McpMode {
    const cmd = commands.find((c) => c.name === MCP_COMMAND && c.source === "extension");
    if (cmd == null) {
        return { kind: "off" };
    }
    const path = cmd.sourceInfo?.path ?? "";
    return path === BUILTIN_MCP ? { kind: "builtin" } : { kind: "replaced", by: path };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const serversOf = (file: unknown): Record<string, unknown> =>
    isRecord(file) && isRecord(file.mcpServers) ? file.mcpServers : {};

// a project entry with no command, url or type only overrides a global server's enabled and exposure
const isOverride = (entry: Record<string, unknown>) =>
    entry.command === undefined && entry.url === undefined && entry.type === undefined;

// the servers pi's built-in MCP knows of, by pi's rules: the global mcp.json, the project's (read only in a trusted
// project) replacing or overriding a global entry of the same name, then the servers extensions registered, which a
// file entry of the same name takes precedence over
export function configServers(
    globalFile: unknown,
    projectFile: unknown,
    registered: readonly { name: string; config?: { enabled?: boolean } }[]
): ConfigServer[] {
    const servers = new Map<string, ConfigServer>();
    const put = (name: string, entry: unknown) => {
        if (isRecord(entry)) {
            servers.set(name, { name, enabled: entry.enabled !== false });
        }
    };
    for (const [name, entry] of Object.entries(serversOf(globalFile))) {
        put(name, entry);
    }
    for (const [name, entry] of Object.entries(serversOf(projectFile))) {
        const base = servers.get(name);
        if (isRecord(entry) && isOverride(entry)) {
            if (base != null) {
                servers.set(name, {
                    name,
                    enabled: entry.enabled === undefined ? base.enabled : entry.enabled !== false,
                });
            }
            continue;
        }
        put(name, entry);
    }
    for (const r of registered) {
        if (!servers.has(r.name)) {
            servers.set(r.name, { name: r.name, enabled: r.config?.enabled !== false });
        }
    }
    return [...servers.values()];
}

// the server a built-in MCP tool belongs to: its namespace's alias is the server's own name, while the namespace
// name has the server's dashes turned to underscores
function serverOf(tool: PiTool): string | null {
    if (tool.sourceInfo?.path !== BUILTIN_MCP || !tool.name.startsWith(TOOL_PREFIX)) {
        return null;
    }
    return tool.namespace?.aliases?.[0] ?? null;
}

function toolName(tool: PiTool): string {
    const prefix = `${tool.namespace?.name ?? ""}__`;
    return tool.name.startsWith(prefix) ? tool.name.slice(prefix.length) : tool.name;
}

// one row per configured server, then any server whose tools pi holds but no read config names. pi registers a
// server's tools once it connects, so an enabled server with none has not connected
export function mcpServers(
    config: readonly ConfigServer[],
    tools: readonly PiTool[],
    active: ReadonlySet<string>
): SessionMcpServer[] {
    const toolsBy = new Map<string, SessionMcpServer["tools"]>();
    for (const t of tools) {
        const server = serverOf(t);
        if (server == null) {
            continue;
        }
        const list = toolsBy.get(server) ?? [];
        list.push({ name: toolName(t), loaded: active.has(t.name), ...(t.exposure && { exposure: t.exposure }) });
        toolsBy.set(server, list);
    }
    const rows: SessionMcpServer[] = config.map(({ name, enabled }) => {
        const list = toolsBy.get(name) ?? [];
        if (!enabled) {
            return { name, connected: false, reason: "disabled", tools: [] };
        }
        return list.length > 0
            ? { name, connected: true, tools: list }
            : { name, connected: false, reason: "not connected", message: NOT_CONNECTED_MESSAGE, tools: [] };
    });
    const named = new Set(config.map((c) => c.name));
    for (const [name, list] of toolsBy) {
        if (!named.has(name)) {
            rows.push({ name, connected: true, tools: list });
        }
    }
    return rows;
}

// what the MCP section says in place of a list, so an empty one never reads as "none configured" when it is not
export function mcpNote(mode: McpMode, servers: readonly SessionMcpServer[], agentDir: string): string | undefined {
    if (mode.kind === "off") {
        return "MCP is off in this pi session: pi's built-in MCP extension is not loaded (turned off in settings, by --no-mcp or --no-extensions, or missing from this pi version).";
    }
    if (mode.kind === "replaced") {
        return `MCP in this pi session is run by the extension ${mode.by}, which replaced pi's built-in MCP; Arc cannot read its servers. /mcp in the session lists them.`;
    }
    return servers.length === 0
        ? `No MCP servers configured. Add them to ${agentDir.replace(/[\\/]+$/, "")}/mcp.json or .pi/mcp.json.`
        : undefined;
}

// with skill commands off, pi names no skill until its first prompt builds the system prompt
export function skillsNote(
    skills: readonly SessionSkill[],
    fromPrompt: readonly PiSkill[] | null,
    settings: unknown
): string | undefined {
    const commandsOff = isRecord(settings) && settings.enableSkillCommands === false;
    return skills.length === 0 && fromPrompt == null && commandsOff
        ? "pi lists this session's skills here after its first prompt: enableSkillCommands is off, so it names none before."
        : undefined;
}

export type SnapshotInput = {
    cwd: string;
    agentDir: string;
    commands: readonly PiCommand[];
    promptSkills: readonly PiSkill[] | null;
    settings: unknown;
    globalMcp: unknown;
    projectMcp: unknown;
    registered: readonly { name: string; config?: { enabled?: boolean } }[];
    tools: readonly PiTool[];
    active: ReadonlySet<string>;
    errors: Record<string, string>;
};

export function sessionSnapshot(input: SnapshotInput) {
    const skills = sessionSkills(input.promptSkills, input.commands);
    const mode = mcpMode(input.commands);
    const mcp =
        mode.kind === "builtin"
            ? mcpServers(configServers(input.globalMcp, input.projectMcp, input.registered), input.tools, input.active)
            : [];
    const skillsText = skillsNote(skills, input.promptSkills, input.settings);
    const mcpText = mcpNote(mode, mcp, input.agentDir);
    const notes = { ...(skillsText && { skills: skillsText }), ...(mcpText && { mcp: mcpText }) };
    return {
        cwd: input.cwd,
        skills,
        mcp,
        ...(Object.keys(notes).length > 0 && { notes }),
        ...(Object.keys(input.errors).length > 0 && { errors: input.errors }),
    };
}

export default function wavetermSessionTabCore(): void {
    // no-op dependency module
}
