// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A done task's worker in the Agent surface's center: its session has ended, so it is read back as narration
// from the transcript its session wrote, the way a subagent's is. The transcript is found by the session id
// the engine launched the worker under, so it still reads after the worker's tab is gone.

import { globalStore } from "@/app/store/jotaiStore";
import { useAtomValue } from "jotai";
import { useEffect } from "react";
import { workerPageTask } from "../orchestrate/dagstore";
import { processExited } from "../orchestrate/failurewords";
import { TaskVerbs } from "../orchestrate/taskverbs";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import { startTranscriptStream, stopTranscriptStream } from "./livetranscript";
import { entriesAtomFor } from "./livetranscriptatoms";
import { FileLinkContext } from "./markdownmessage";
import { NarrationTimeline } from "./narrationtimeline";
import { WORKER_EXITED_TITLE } from "./notranscriptmodel";
import { TRANSCRIPT_COLUMN, useReplyFileLink } from "./renderedview";
import { leadAgentOf } from "./runlineage";
import { loadRunTranscriptPath, runTranscriptPathsAtom } from "./runlineagestore";
import { endedLine } from "./runrail";
import { JumpToLatestPill, useStickToBottom } from "./sticktobottom";
import { useTranscriptContext } from "./transcriptcontext";
import { TranscriptSkeleton } from "./transcriptskeleton";
import { useTranscriptPager } from "./usetranscriptcursor";

export function EndedTranscript({ model, agent }: { model: AgentsViewModel; agent: AgentVM }) {
    const lineage = useAtomValue(model.lineageAtom);
    const agents = useAtomValue(model.agentsAtom);
    const paths = useAtomValue(runTranscriptPathsAtom);
    const entries = useAtomValue(entriesAtomFor(agent.id));
    const { scrollRef, onScroll, atBottom, jumpToBottom, release } = useStickToBottom(entries);
    useTranscriptPager(agent.id, { scrollRef, release, jumpToBottom });
    const ctx = useTranscriptContext(model, agent);
    // a cited file opens beside the transcript, in the workspace pane these rows have in place of the rail
    const openFileLink = useReplyFileLink(model, agent);
    const role = lineage.roles[agent.id];
    // a done task's worker, or a plan reviewer the engine stopped after its verdict
    const leadRunId = role?.kind === "worker" || role?.kind === "stage" ? role.leadRunId : undefined;
    const run = leadRunId ? lineage.runs[leadRunId] : undefined;
    const task = role?.kind === "worker" ? run?.dag?.tasks?.find((t) => t.id === role.taskId) : undefined;
    const childRunId = agent.runId;
    const channelId = run?.channelId;
    // the task's own actions while it waits on one; a done task's page offers none
    const page = task ? workerPageTask(run.dag, task.id, childRunId) : null;
    // the kind outlives a retry, so it says why only while the task is failed
    const exited = task?.state === "failed" && processExited(task.lastfailurekind);
    const lead = leadRunId ? leadAgentOf(lineage, agents, leadRunId) : undefined;
    // back to the run: its lead, leaving the rail as the user set it
    const toRun = () => {
        if (lead != null) {
            globalStore.set(model.focusIdAtom, lead.id);
        }
    };

    useEffect(() => {
        if (channelId && childRunId) {
            loadRunTranscriptPath(channelId, childRunId);
        }
    }, [channelId, childRunId]);

    useEffect(() => {
        if (!agent.transcriptPath) {
            return;
        }
        startTranscriptStream(agent.id, agent.transcriptPath, agent.agent);
        return () => stopTranscriptStream(agent.id);
    }, [agent.id, agent.transcriptPath, agent.agent]);

    const missing = childRunId == null || paths[childRunId] === "";
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="mx-[22px] mt-[12px] flex flex-none items-center gap-[10px] rounded-[6px] border border-edge-mid bg-surface-raised px-[12px] py-[8px] font-mono text-[11px] text-muted">
                <span>●</span>
                <span className="min-w-0 flex-1 truncate">
                    {task ? endedLine(task, run) : "Session ended · read-only transcript"}
                </span>
                {lead ? (
                    <button
                        type="button"
                        data-ended-to-run
                        onClick={toRun}
                        className="flex-none cursor-pointer rounded-[6px] px-[6px] py-[2px] font-semibold text-accent-soft hover:bg-surface-hover"
                    >
                        ↑ run
                    </button>
                ) : null}
            </div>
            {task ? (
                <TaskVerbs
                    key={agent.id}
                    task={{ channelid: channelId, runid: leadRunId, taskid: task.id }}
                    actions={page?.actions ?? []}
                    note={exited ? WORKER_EXITED_TITLE : undefined}
                    className="mx-[22px] pt-2"
                />
            ) : null}
            <div className="relative min-h-0 flex-1">
                <div
                    ref={scrollRef}
                    data-ended-scroll
                    onScroll={onScroll}
                    className="h-full overflow-y-auto px-[22px] py-[12px]"
                >
                    <div className={TRANSCRIPT_COLUMN}>
                        {entries.length > 0 ? (
                            <FileLinkContext.Provider value={openFileLink}>
                                <NarrationTimeline entries={entries} active={false} ctx={ctx} />
                            </FileLinkContext.Provider>
                        ) : missing ? (
                            <div className="flex flex-1 items-center justify-center text-[12px] text-muted">
                                No transcript found for this session.
                            </div>
                        ) : (
                            <TranscriptSkeleton />
                        )}
                    </div>
                </div>
                <JumpToLatestPill show={!atBottom} onClick={jumpToBottom} />
            </div>
        </div>
    );
}
