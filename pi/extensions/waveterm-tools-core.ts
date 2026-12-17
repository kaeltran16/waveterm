// Pure helpers for the waveterm tools extension. No external imports so the repo's vitest can cover
// it. The default export is a no-op: pi auto-loads every file in the extensions directory, and this
// module is a dependency, not an extension.

export function runCommandArgs(command: string, cwd?: string): string[] {
    const args = ["run"];
    if (cwd) {
        args.push("--cwd", cwd);
    }
    return [...args, "-c", command];
}

export function captureTailArgs(blockId: string): string[] {
    return ["termscrollback", "-b", blockId, "--lastcommand"];
}

export function openFileArgs(absPath: string): string[] {
    return ["view", absPath];
}

export function querySessionsArgs(): string[] {
    return ["blocks", "list", "--json"];
}

export function notifyArgs(title: string, opts: { message?: string; level?: string } = {}): string[] {
    const args = ["notify", title];
    if (opts.message) {
        args.push("--message", opts.message);
    }
    if (opts.level && opts.level !== "info") {
        args.push("--level", opts.level);
    }
    return args;
}

// dagRulesArgs asks wsh for the orchestration rules of the lead this session is; wsh prints nothing for
// any other session.
export function dagRulesArgs(): string[] {
    return ["jarvis", "dag", "rules"];
}

// withOrchestrationRules appends a lead's rules to a provider request as its last message (orchestrator
// redesign §7). No rules leaves the request untouched, which is every session that is not a lead holding
// a dag.
export function withOrchestrationRules(messages: unknown[], rules: string, now: number): unknown[] | undefined {
    const text = rules.trim();
    if (!text) {
        return undefined;
    }
    return [...messages, { role: "user", content: text, timestamp: now }];
}

// mirrors consult.ShortSessionCacheTTL: the launch's cache choice is what marks a session as one whose long
// commands run as jobs.
const SHORT_SESSION_CACHE_TTL = "5m";

// fixed text: it is part of the cached prefix, so it must not differ between turns
const JOB_FORM = `Long commands: run a command that may run 5 minutes or more as an Arc job, from the bash tool, in this form:

wsh job run --timeout <duration> <<'ARC_JOB_EOF'
<the command, exactly as you would run it>
ARC_JOB_EOF

<duration> is how long the command may run before it is stopped, such as 10m. The call waits and gives back the command's output and exit code. If it exits 75, the command is still running: continue with the \`wsh job wait <id>\` it names. Give these bash calls no timeout under 5 minutes (the bash tool counts in seconds: leave it unset, or pass 300 or more).
With --background in place of --timeout <duration>, the call returns at once with the job id. When nothing else is left to do, end your turn: the job's end line brings you back.
Never use this form for a command that calls wsh.`;

// pi has no hook that could rewrite a command as the claude mod does, so the session is told the form instead.
// undefined leaves the prompt as it is.
export function withJobForm(systemPrompt: string, env: Record<string, string | undefined>): string | undefined {
    const inArc = env.WAVETERM_BLOCKID && env.WAVETERM_JWT;
    if (!inArc || env.CLAUDE_CODE_PROMPT_CACHE_TTL !== SHORT_SESSION_CACHE_TTL) {
        return undefined;
    }
    return `${systemPrompt}\n\n${JOB_FORM}`;
}

// pi's own trigger waits until the window is nearly full, which on a 1M-window model leaves a session
// working through hundreds of thousands of stale tokens, so those compact early.
const LARGE_CONTEXT_WINDOW = 1_000_000;
const LARGE_CONTEXT_COMPACT_PERCENT = 20;

export function shouldAutoCompact(usage: { contextWindow: number; percent: number | null } | undefined): boolean {
    return (
        usage?.percent != null &&
        usage.contextWindow >= LARGE_CONTEXT_WINDOW &&
        usage.percent >= LARGE_CONTEXT_COMPACT_PERCENT
    );
}

export default function noop(): void {}
