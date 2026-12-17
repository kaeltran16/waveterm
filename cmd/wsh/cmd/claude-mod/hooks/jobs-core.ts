// which Bash calls a 5-minute-cache worker runs as Arc jobs, and the command that does it. kept free of imports:
// register.ts applies it, and pi and the jobs-live scenario load it as it is.

// mirrors consult.ShortSessionCacheTTL: the launch's own cache choice marks the sessions whose commands swap
const SHORT_CACHE_TTL = "5m";

// a command that may outlive the 5-minute cache, and the timeout a lone wait is raised to
const LONG_MS = 300000;

// over-matching only leaves a command as it is
const CALLS_WSH = /\bwsh\b/;

// a bare or path-qualified wsh, unquoted or quoted, waiting on one job and nothing else
const WSH_BIN = String.raw`(?:[^\s'";&|<>()]*[\\/])?wsh(?:\.exe)?`;
const QUOTED_WSH_BIN = String.raw`'(?:[^']*[\\/])?wsh(?:\.exe)?'|"(?:[^"]*[\\/])?wsh(?:\.exe)?"`;
const LONE_WAIT = new RegExp(String.raw`^\s*(?:${WSH_BIN}|${QUOTED_WSH_BIN})\s+job\s+wait\s+[\w-]+\s*$`);

const DELIM = "ARC_JOB_EOF";

export type BashInput = { command: string; timeout?: number; run_in_background?: boolean };

// whether this session's long and background Bash commands become jobs: inside Arc with the short cache
export function isJobSession(isArc: boolean, cacheTtl: string | undefined): boolean {
    return isArc && cacheTtl === SHORT_CACHE_TTL;
}

// the fields to rewrite, or null to run the call as it is
export function swapForJob(input: BashInput, wshPath: string): BashInput | null {
    if (CALLS_WSH.test(input.command)) {
        // claude's 2-minute default would move a wait to the background mid-slice
        const isShortWait = LONE_WAIT.test(input.command) && (input.timeout ?? 0) < LONG_MS;
        return isShortWait ? { command: input.command, timeout: LONG_MS } : null;
    }
    if (input.run_in_background === true) {
        // no claude background task, so the job's end line is the only ending the worker hears
        return { command: jobRun(input.command, wshPath, "--background"), run_in_background: false };
    }
    if (input.timeout !== undefined && input.timeout >= LONG_MS) {
        return { command: jobRun(input.command, wshPath, `--timeout ${input.timeout}ms`), timeout: input.timeout };
    }
    return null;
}

// the command on stdin under a quoted heredoc: git bash rewrites an argv starting with `/` for a native exe,
// and stdin needs neither quoting nor conversion
function jobRun(command: string, wshPath: string, flag: string): string {
    const delim = delimiter(command);
    return `${shellQuote(wshPath.replace(/\\/g, "/"))} job run ${flag} <<'${delim}'\n${command}\n${delim}`;
}

// a trailing CR counts as the same line, so a CRLF command cannot end the heredoc early either
function delimiter(command: string): string {
    const lines = new Set(command.split("\n").map((line) => line.replace(/\r$/, "")));
    let delim = DELIM;
    for (let n = 1; lines.has(delim); n++) {
        delim = `${DELIM}${n}`;
    }
    return delim;
}

function shellQuote(text: string): string {
    return `'${text.replace(/'/g, `'\\''`)}'`;
}
