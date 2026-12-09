// pi extension: refuses a bash call that stops Arc by image name, with the arc mod's own rule. Only that
// rule: the mod's redirect rule is about Claude Code's background output files and its lane rules about run
// worktrees, neither of which every pi session has. The import is rewritten to ./waveterm-guard-core when
// task sync:piartifacts embeds this file, since pi's extensions dir is flat.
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
