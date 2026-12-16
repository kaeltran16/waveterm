// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { DrawCheck } from "@/app/element/drawcheck";
import { ViewSwap } from "@/app/element/viewswap";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { resolveCwd } from "@/app/view/agents/agentcwdresolve";
import { fileTotals } from "@/app/view/agents/agentrailmodel";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { ensureSessionStart } from "@/app/view/agents/agentsessionstore";
import { standingLabel } from "@/app/view/agents/agentstateview";
import { agentRunDone, displayAgeMs, formatAgeShort, type AgentVM } from "@/app/view/agents/agentsviewmodel";
import { capFiles, lineCountsShown, parseGitChanges, statusColor, type GitChanges } from "@/app/view/agents/gitstatus";
import { prettyModel } from "@/app/view/agents/modellabel";
import { agentProject } from "@/app/view/agents/runlineage";
import { useStanding } from "@/app/view/agents/sessionfacts";
import { StatusDot } from "@/app/view/agents/statusdot";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import { Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import { reportPeekFacts, type PeekTarget } from "../peekstore";
import { agentGridRows, agentPeekFacts, changedFilesSummary, sessionLabel } from "./peekagentmodel";

const FILES_CAP = 8;
// CommitTick's title for a finished quick run
const RUN_DONE_TITLE = "Done, its run finished";

type GitView = { cwd: string | null; branch: string; changes: GitChanges | null };

// loaded here rather than through railstore: that atom belongs to the Agent surface's focused agent
function useAgentGit(agent: AgentVM | undefined): GitView | null {
    const [git, setGit] = useState<GitView | null>(null);
    const id = agent?.id;
    const transcriptPath = agent?.transcriptPath;
    const blockId = agent?.blockId;
    const cwdHint = agent?.cwd;
    useEffect(() => {
        let live = true;
        const load = async () => {
            const cwd = cwdHint ?? (await resolveCwd(transcriptPath, blockId));
            if (!cwd) {
                return { cwd: null, branch: "", changes: null };
            }
            const startTs = await ensureSessionStart(transcriptPath);
            const ch = await RpcApi.GitChangesCommand(TabRpcClient, { cwd, sessionstartts: startTs ?? undefined });
            return {
                cwd,
                branch: ch.branch,
                changes: ch.isrepo ? parseGitChanges(ch.statusz, ch.numstat, ch.numstaterror) : null,
            };
        };
        // the git facts are decoration: a failed read leaves the rows it could not fill out
        load()
            .then((v) => live && setGit(v))
            .catch(() => live && setGit({ cwd: null, branch: "", changes: null }));
        return () => {
            live = false;
        };
    }, [id, transcriptPath, blockId, cwdHint]);
    return git;
}

const KEY = "pt-[2px] font-mono text-[10.5px] text-muted";

export function PeekAgentBody({ model, target }: { model: AgentsViewModel; target: PeekTarget }) {
    const agents = useAtomValue(model.agentsAtom);
    const terminals = useAtomValue(model.terminalsAtom);
    const lineage = useAtomValue(model.lineageAtom);
    const now = useAtomValue(model.nowAtom);
    const id = target.kind === "agent" ? target.tabId : "";
    const agent = [...agents, ...terminals].find((a) => a.id === id);
    const standing = useStanding(model, agent?.id);
    const git = useAgentGit(agent);
    useEffect(() => {
        reportPeekFacts(target, agentPeekFacts(agent));
    }, [target, agent]);
    if (agent == null) {
        return null;
    }
    const rows = agentGridRows({
        project: agentProject(lineage, agents, agent),
        branch: git?.branch,
        cwd: git?.cwd ?? undefined,
        model: agent.model ? prettyModel(agent.model) : undefined,
        session: sessionLabel(agent),
    });
    const files = git?.changes?.files ?? [];
    const { shown } = capFiles(files, FILES_CAP);
    const counted = lineCountsShown(git?.changes);
    const age = formatAgeShort(displayAgeMs(agent, now));
    const runDone = agentRunDone(agent, standing === "watching");
    return (
        <div className="flex flex-col">
            <div className="flex items-center gap-2.5 px-3.5 py-3">
                <span className="flex-none font-mono text-[10.5px] font-bold uppercase tracking-[0.1em] text-accent-soft">
                    Agent
                </span>
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink-hi">{agent.name}</span>
                <span
                    data-peek-agent-state
                    className="inline-flex flex-none items-center gap-1.5 rounded-[6px] border border-border bg-surface-raised px-2 py-[2px] font-mono text-[10.5px] font-semibold text-ink-mid"
                >
                    {/* the check draws when the run finishes while the peek is up, so DrawCheck stays mounted */}
                    <span
                        title={runDone ? RUN_DONE_TITLE : undefined}
                        role={runDone ? "img" : undefined}
                        aria-label={runDone ? RUN_DONE_TITLE : undefined}
                        className="flex shrink-0 items-center"
                    >
                        <DrawCheck done={runDone} className="text-success" />
                        {runDone ? null : <StatusDot state={standing} pulse className="!h-1.5 !w-1.5" />}
                    </span>
                    {standingLabel(agent, standing)}
                    {age ? ` · ${age}` : ""}
                </span>
            </div>
            <div className="flex flex-col gap-3.5 px-3.5 pb-3.5">
                {/* the git read lands after the peek is up, so the files (and rows only git fills) arrive late */}
                <ViewSwap swapKey="shown">
                    {rows.length > 0 ? (
                        <div className="grid grid-cols-[74px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[12.5px]">
                            {rows.map((r) => (
                                <PeekGridRow key={r.label} label={r.label} value={r.value} mono={r.mono} />
                            ))}
                        </div>
                    ) : null}
                </ViewSwap>
                <ViewSwap swapKey="shown">
                    {files.length > 0 ? (
                        <div className="flex flex-col overflow-hidden rounded-[9px] border border-border bg-surface-code">
                            <div className="flex items-center gap-2.5 border-b border-border px-3 py-2">
                                <span className="flex-none font-mono text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink-mid">
                                    Changed files
                                </span>
                                <span className="h-px flex-1 bg-border" />
                                <span className="flex-none font-mono text-[10.5px] text-muted">
                                    {counted ? changedFilesSummary(files) : fileTotals(files).count}
                                </span>
                            </div>
                            {shown.map((f) => (
                                <div
                                    key={f.path}
                                    className={cn(
                                        "grid items-center gap-2.5 px-3 py-1.5 font-mono",
                                        counted
                                            ? "grid-cols-[14px_minmax(0,1fr)_auto_auto]"
                                            : "grid-cols-[14px_minmax(0,1fr)]"
                                    )}
                                >
                                    <span className={cn("text-[10.5px] font-bold", statusColor(f.status))}>
                                        {f.status}
                                    </span>
                                    <span className="truncate text-[11.5px] text-secondary">{f.path}</span>
                                    {counted ? (
                                        <>
                                            <span className="text-[10.5px] text-diff-added">+{f.adds}</span>
                                            <span className="text-[10.5px] text-diff-removed">−{f.dels}</span>
                                        </>
                                    ) : null}
                                </div>
                            ))}
                        </div>
                    ) : null}
                </ViewSwap>
                <div className="flex items-center gap-2.5 rounded-[9px] border border-dashed border-edge-mid px-3 py-[11px]">
                    <Terminal aria-hidden="true" size={15} strokeWidth={1.8} className="flex-none text-muted" />
                    <span className="text-[12.5px] text-ink-mid">
                        The terminal stays on the Agent surface. Open agent takes you to it.
                    </span>
                </div>
            </div>
        </div>
    );
}

function PeekGridRow({ label, value, mono }: { label: string; value: string; mono: boolean }) {
    return (
        <>
            <span className={KEY}>{label}</span>
            <span className={cn("min-w-0 truncate text-secondary", mono && "font-mono text-[12px]")} title={value}>
                {value}
            </span>
        </>
    );
}
