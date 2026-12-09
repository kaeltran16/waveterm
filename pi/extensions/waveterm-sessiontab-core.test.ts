import { describe, expect, it } from "vitest";
import {
    configServers,
    mcpMode,
    mcpNote,
    mcpServers,
    NOT_CONNECTED_MESSAGE,
    sessionSkills,
    sessionSnapshot,
    skillsNote,
    type PiCommand,
    type PiTool,
} from "./waveterm-sessiontab-core";

const BUILTIN = { path: "builtin:mcp", source: "builtin", scope: "temporary", origin: "top-level" };
const MCP_CMD: PiCommand = { name: "mcp", source: "extension", sourceInfo: BUILTIN };
const USER_SKILL = { path: "C:/u/.agents/skills/grill/SKILL.md", source: "auto", scope: "user", origin: "top-level" };
const PKG_SKILL = {
    path: "C:/n/pi-subagents/skills/x/SKILL.md",
    source: "npm:pi-subagents",
    scope: "user",
    origin: "package",
};

// a tool as pi's built-in MCP registers it once its server connects (probed on pi 1.5.2)
const tool = (server: string, name: string, exposure = "deferred"): PiTool => ({
    name: `mcp__${server.replace(/-/g, "_")}__${name}`,
    exposure,
    namespace: { name: `mcp__${server.replace(/-/g, "_")}`, aliases: [server] },
    sourceInfo: BUILTIN,
});

describe("sessionSkills", () => {
    it("lists the skill commands before the session's first prompt, with their scope and package", () => {
        const commands: PiCommand[] = [
            MCP_CMD,
            { name: "skill:grill", description: "Grill me", source: "skill", sourceInfo: USER_SKILL },
            { name: "skill:subagent", description: "Delegate", source: "skill", sourceInfo: PKG_SKILL },
        ];
        expect(sessionSkills(null, commands)).toEqual([
            { name: "grill", description: "Grill me", source: "user", state: "on" },
            { name: "subagent", description: "Delegate", source: "user", plugin: "npm:pi-subagents", state: "on" },
        ]);
    });

    it("takes the prompt's loaded skills once there is one, marking those the model cannot pick", () => {
        const fromPrompt = [
            { name: "deploy", description: "Ship it", sourceInfo: USER_SKILL, disableModelInvocation: true },
        ];
        const commands = [{ name: "skill:grill", source: "skill", sourceInfo: USER_SKILL }];
        expect(sessionSkills(fromPrompt, commands)).toEqual([
            { name: "deploy", description: "Ship it", source: "user", state: "user-invocable-only" },
        ]);
    });
});

describe("mcpMode", () => {
    it.each([
        [[MCP_CMD], { kind: "builtin" }],
        [
            [{ name: "mcp", source: "extension", sourceInfo: { path: "C:/x/pi-mcp-adapter/index.ts" } }],
            { kind: "replaced", by: "C:/x/pi-mcp-adapter/index.ts" },
        ],
        [[{ name: "skill:mcp", source: "skill" }], { kind: "off" }],
        [[], { kind: "off" }],
    ])("reads %j as %j", (commands, mode) => {
        expect(mcpMode(commands as PiCommand[])).toEqual(mode);
    });
});

describe("configServers", () => {
    it("applies pi's merge: a project entry replaces, a bare project override flips enabled, a file entry beats a registration", () => {
        const global = {
            mcpServers: { docs: { url: "https://d" }, tools: { command: "t" }, gone: { command: "g", enabled: false } },
        };
        const project = {
            mcpServers: { tools: { enabled: false }, docs: { command: "local-docs" }, orphan: { enabled: true } },
        };
        const registered = [
            { name: "docs", config: {} },
            { name: "jira", config: { enabled: false } },
        ];
        expect(configServers(global, project, registered)).toEqual([
            { name: "docs", enabled: true },
            { name: "tools", enabled: false },
            { name: "gone", enabled: false },
            { name: "jira", enabled: false },
        ]);
    });

    it("reads a missing or malformed file as none", () => {
        expect(configServers(undefined, { mcpServers: [] }, [])).toEqual([]);
    });
});

describe("mcpServers", () => {
    it("reads a server with tools as connected, one without as not connected, and a disabled one as disabled", () => {
        const config = [
            { name: "dev-radius", enabled: true },
            { name: "broken", enabled: true },
            { name: "off", enabled: false },
        ];
        const tools = [
            tool("dev-radius", "search"),
            tool("dev-radius", "open", "direct"),
            { name: "read", sourceInfo: { path: "builtin:read" } },
        ];
        expect(mcpServers(config, tools, new Set(["mcp__dev_radius__open"]))).toEqual([
            {
                name: "dev-radius",
                connected: true,
                tools: [
                    { name: "search", loaded: false, exposure: "deferred" },
                    { name: "open", loaded: true, exposure: "direct" },
                ],
            },
            { name: "broken", connected: false, reason: "not connected", message: NOT_CONNECTED_MESSAGE, tools: [] },
            { name: "off", connected: false, reason: "disabled", tools: [] },
        ]);
    });

    it("adds a server whose tools pi holds though no config read names it", () => {
        expect(mcpServers([], [tool("late", "x")], new Set())).toEqual([
            { name: "late", connected: true, tools: [{ name: "x", loaded: false, exposure: "deferred" }] },
        ]);
    });
});

describe("notes", () => {
    it("says where to add servers when built-in MCP has none, and nothing when it has some", () => {
        expect(mcpNote({ kind: "builtin" }, [], "C:/h/.pi/agent/")).toContain("C:/h/.pi/agent/mcp.json");
        expect(mcpNote({ kind: "builtin" }, [{ name: "a", connected: true, tools: [] }], "d")).toBeUndefined();
    });

    it("names the extension that replaced built-in MCP", () => {
        expect(mcpNote({ kind: "replaced", by: "C:/x/adapter.ts" }, [], "d")).toContain("C:/x/adapter.ts");
    });

    it.each([
        [[], null, { enableSkillCommands: false }, true],
        [[], null, {}, false],
        [[], [], { enableSkillCommands: false }, false],
    ])("skills note for %j / %j / %j is %s", (skills, fromPrompt, settings, has) => {
        expect(skillsNote(skills, fromPrompt, settings) != null).toBe(has);
    });
});

describe("sessionSnapshot", () => {
    const base = {
        cwd: "C:/p",
        agentDir: "C:/h/.pi/agent",
        promptSkills: null,
        settings: {},
        globalMcp: undefined,
        projectMcp: undefined,
        registered: [],
        tools: [],
        active: new Set<string>(),
        errors: {},
    };

    it("lists no servers and notes why when MCP is off, even with servers configured", () => {
        const snap = sessionSnapshot({ ...base, commands: [], globalMcp: { mcpServers: { a: { command: "a" } } } });
        expect(snap.mcp).toEqual([]);
        expect(snap.notes?.mcp).toBeDefined();
        expect("errors" in snap).toBe(false);
    });

    it("carries the config read errors", () => {
        const snap = sessionSnapshot({ ...base, commands: [MCP_CMD], errors: { mcp: "C:/h/.pi/agent/mcp.json: bad" } });
        expect(snap.errors).toEqual({ mcp: "C:/h/.pi/agent/mcp.json: bad" });
    });
});
