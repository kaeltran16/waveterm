// pi extension publishing the session's skills and MCP servers for the cockpit's Session tab.
// Installed by `wsh install-agent-hooks` into ~/.pi/agent/extensions/waveterm-sessiontab.ts with __WSH_PATH__
// substituted for the absolute wsh path. Inert outside an Arc block (no WAVETERM_BLOCKID).
//
// The Claude mod answers the tab's measure requests over its agentctl stream; pi publishes instead, whenever what it
// would publish changes: opening a second stream for the block would replace the one Arc's pi control extension reads,
// and the messages sent to it would be lost. Nothing is sent into the session.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { sessionSnapshot, type PiSkill } from "./waveterm-sessiontab-core";

// how often the session's state is checked for a change: MCP servers connect in the background and /mcp changes them
// without any event an extension sees
const CHECK_MS = 3000;
// wavesrv answers at once; the wait only bounds a wsh that hangs
const PUBLISH_TIMEOUT_MS = 10_000;

// pi's own rule (getAgentDir): PI_CODING_AGENT_DIR, a leading ~ expanded, else ~/.pi/agent
function agentDir(): string {
    const env = process.env.PI_CODING_AGENT_DIR;
    if (env) {
        return env === "~" || env.startsWith("~/") || env.startsWith("~\\") ? join(homedir(), env.slice(1)) : env;
    }
    return join(homedir(), ".pi", "agent");
}

// an absent file is no config; one that does not parse is reported in the tab, as pi reports it at startup
function readConfig(path: string, fail: (msg: string) => void): unknown {
    let text: string;
    try {
        text = readFileSync(path, "utf8");
    } catch (err: any) {
        if (err?.code !== "ENOENT") {
            fail(`${path}: ${err instanceof Error ? err.message : String(err)}`);
        }
        return undefined;
    }
    try {
        return JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch (err) {
        fail(`${path}: ${err instanceof Error ? err.message : String(err)}`);
        return undefined;
    }
}

function publish(wshPath: string, text: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const child = spawn(wshPath, ["claudesession", "set"], {
            stdio: ["pipe", "ignore", "pipe"],
            windowsHide: true,
            timeout: PUBLISH_TIMEOUT_MS,
        });
        let stderr = "";
        child.stderr.on("data", (d) => (stderr += String(d)));
        child.on("error", reject);
        child.on("close", (code) =>
            code === 0 ? resolve() : reject(new Error(`wsh claudesession set exited ${code}: ${stderr.trim()}`))
        );
        child.stdin.on("error", reject);
        child.stdin.end(text);
    });
}

export function registerWavetermSessionTab(pi: any, wshPath: string): void {
    if (!process.env.WAVETERM_BLOCKID) return;
    let promptSkills: PiSkill[] | null = null;
    let last = "";
    let timer: ReturnType<typeof setInterval> | undefined;
    let warned = false;
    // checks run one at a time: two overlapping publishes could land oldest last, and nothing republishes a snapshot
    // equal to `last`
    let checking: Promise<void> = Promise.resolve();

    const gather = (ctx: any) => {
        const errors: Record<string, string> = {};
        const fail = (part: string) => (msg: string) => {
            errors[part] = errors[part] ? `${errors[part]}\n${msg}` : msg;
        };
        const dir = agentDir();
        const cwd = ctx.cwd ?? "";
        const trusted = ctx.isProjectTrusted?.() === true;
        return sessionSnapshot({
            cwd,
            agentDir: dir,
            commands: pi.getCommands?.() ?? [],
            promptSkills,
            settings: pi.getSettings?.(),
            globalMcp: readConfig(join(dir, "mcp.json"), fail("mcp")),
            projectMcp: trusted && cwd ? readConfig(join(cwd, ".pi", "mcp.json"), fail("mcp")) : undefined,
            registered: pi.getMcpServers?.() ?? [],
            tools: pi.getAllTools?.() ?? [],
            active: new Set<string>(pi.getActiveTools?.() ?? []),
            errors,
        });
    };

    // publishes only a changed snapshot; a failed publish is retried on the next check and reported once, in pi's
    // own notice, since its TUI owns the terminal
    const checkNow = async (ctx: any) => {
        let text: string;
        try {
            text = JSON.stringify(gather(ctx));
        } catch (err) {
            text = JSON.stringify({ errors: { mcp: `gathering the session failed: ${String(err)}` } });
        }
        if (text === last) return;
        last = text;
        try {
            await publish(wshPath, text);
        } catch (err) {
            last = "";
            if (!warned) {
                warned = true;
                ctx.ui?.notify?.(`Arc: publishing the Session tab's snapshot failed: ${String(err)}`, "warning");
            }
        }
    };

    const check = (ctx: any) => {
        checking = checking.then(
            () => checkNow(ctx),
            () => checkNow(ctx)
        );
    };

    const stop = () => {
        clearInterval(timer);
        timer = undefined;
    };

    // a /reload, /new, /resume or /fork starts again with the skills it loads
    pi.on("session_start", (_event: any, ctx: any) => {
        stop();
        promptSkills = null;
        last = "";
        check(ctx);
        timer = setInterval(() => check(ctx), CHECK_MS);
        timer.unref?.();
    });
    pi.on("before_agent_start", (event: any, ctx: any) => {
        const skills = event?.systemPromptOptions?.skills;
        if (Array.isArray(skills)) {
            promptSkills = skills.map((s: any) => ({
                name: s.name,
                description: s.description,
                sourceInfo: s.sourceInfo,
                disableModelInvocation: s.disableModelInvocation,
            }));
            check(ctx);
        }
    });
    pi.on("session_shutdown", stop);
}

export default function wavetermSessionTab(pi: any): void {
    registerWavetermSessionTab(pi, "__WSH_PATH__");
}
