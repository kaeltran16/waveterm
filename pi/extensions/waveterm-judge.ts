// pi extension: Arc's /judge, as the arc mod gives a Claude session. A fresh session checks this agent's last
// proposal and the verdict lands in Arc's Judge tab.
// Installed by `wsh install-agent-hooks` as ~/.pi/agent/extensions/waveterm-judge/index.ts with __WSH_PATH__
// substituted for the absolute wsh path and the core import below pointed at judge-core.ts beside it: the arc mod's
// own core, written from its embed. A folder, because pi loads every top-level file as an extension and that core
// has no factory.
import { judgeArgs, judgeText } from "../../claude/arc-mod/hooks/judge-core";

const JUDGE_COMMAND = "judge";
const JUDGE_TIMEOUT_MS = 30_000;

export function registerJudge(pi: any, wshPath: string): void {
    // outside Arc `wsh judge` has no block to judge
    if (!process.env.WAVETERM_BLOCKID || !process.env.WAVETERM_JWT) return;
    // pi runs an extension command at once, even mid-turn, as the arc mod's /judge is immediate
    pi.registerCommand(JUDGE_COMMAND, {
        description: "Have a fresh session check this agent's last proposal; the verdict lands in Arc's Judge tab",
        // the line is for the person alone: a notify never reaches the model, as the judge never does
        handler: async (args: string, ctx: any) => {
            try {
                const ran = await pi.exec(wshPath, judgeArgs(args ?? ""), { timeout: JUDGE_TIMEOUT_MS });
                const exitCode = ran.code ?? 1;
                const text = judgeText({ exitCode, stdout: ran.stdout ?? "", stderr: ran.stderr ?? "" });
                ctx.ui.notify(text, exitCode === 0 ? "info" : "error");
            } catch (err) {
                ctx.ui.notify(`could not run wsh judge: ${String(err)}`, "error");
            }
        },
    });
}

export default function wavetermJudge(pi: any): void {
    registerJudge(pi, "__WSH_PATH__");
}
