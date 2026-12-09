// pi extension: refuses a bash call that stops Arc by image name, with the arc mod's own rule. Only that
// rule: the mod's redirect rule is about Claude Code's background output files and its lane rules about run
// worktrees, neither of which every pi session has. Installed by `wsh install-agent-hooks` as
// ~/.pi/agent/extensions/waveterm-guard/index.ts with the core import below pointed at the arc mod's guard-core.ts,
// installed beside it: both harnesses refuse through one core.
import { killDenial } from "../../claude/arc-mod/hooks/guard-core";

export default function wavetermGuard(pi: any): void {
    pi.on("tool_call", (event: any) => {
        // outside an Arc block the Claude mod refuses nothing either
        if (!process.env.WAVETERM_BLOCKID || event?.toolName !== "bash") {
            return undefined;
        }
        const reason = killDenial(String(event.input?.command ?? ""));
        return reason ? { block: true, reason } : undefined;
    });
}
