// /judge -> `wsh judge` arguments and the line the command shows. kept free of the engine so vitest can run it and
// pi can load it: register.ts does the call, and pi/extensions/waveterm-judge.ts, installed beside this file.

export type WshRun = { exitCode: number; stdout: string; stderr: string };

const AGAIN = /^again(?:\s+|$)/u;

// the line goes to wsh as one argument after `--`, so a line starting with a dash is not read as a flag and the
// person's spacing inside it survives. `again` leads as its own argument, as `wsh judge` reads it
export function judgeArgs(line: string): string[] {
    const typed = line.trim();
    const again = AGAIN.test(typed);
    const rest = again ? typed.replace(AGAIN, "") : typed;
    return ["judge", "--", ...(again ? ["again"] : []), ...(rest === "" ? [] : [rest])];
}

// wsh's one line: it started the judge, or the server's refusal without cobra's `Error: ` prefix
export function judgeText(ran: WshRun): string {
    if (ran.exitCode === 0) {
        return ran.stdout.trim() || "judge started";
    }
    return ran.stderr.trim().replace(/^Error:\s*/u, "") || `wsh judge exited ${ran.exitCode}`;
}
