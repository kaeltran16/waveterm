// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Background shell tasks per agent, read from its transcript tail. Mirrors subagentsstore.ts: refresh
// on enter and when the agent turns idle, scheduleShellTasks (debounced) on transcript activity, drop on
// leave. Standing by is not stored here: consumers derive it with isStandingBy from the agent's state and
// its entry. Also holds which task's output peek is open.

import { pushToast } from "@/app/cockpit/notificationstore";
import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { keepUnchanged } from "@/util/util";
import { atom, type PrimitiveAtom } from "jotai";
import type { AgentVM } from "./agentsviewmodel";
import { extractShellTasks, outputTail, SHELL_TAIL_LINES, shellKillNote, type ShellTask } from "./shelltasks";
import { cleanToolText } from "./tooldetail";

export interface ShellTaskPeekRef {
    parentId: string;
    taskId: string;
}

// per agent-id -> its running shell tasks
export const shellTasksByIdAtom = atom<Record<string, ShellTask[]>>({}) as PrimitiveAtom<Record<string, ShellTask[]>>;

// per agent-id -> when its last completed shell-task read started, success or failure. A finish held
// since the agent turned idle waits for a read that started at or after it (shellReadPending)
export const shellReadAtByIdAtom = atom<Record<string, number>>({}) as PrimitiveAtom<Record<string, number>>;

// the task whose output peek is open beside the tree; an atom, not row state, so Esc in the keybinding
// registry can close it
export const shellTaskPeekAtom = atom<ShellTaskPeekRef | null>(null) as PrimitiveAtom<ShellTaskPeekRef | null>;

// transcript activity stops while an agent sits idle, so a running task's finish is only seen by polling
export const SHELL_POLL_MS = 5000;

const DEBOUNCE_MS = 4000; // same cadence as subagentsstore
const OUTPUT_TAIL_LINES = 1000;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const loadSeq = new Map<string, number>();

// every reader subscribes to the whole map, so a re-read that changed nothing must not write it
function setList(id: string, list: ShellTask[] | null): void {
    const cur = globalStore.get(shellTasksByIdAtom);
    if (list == null || list.length === 0) {
        if (!(id in cur)) {
            return;
        }
        const { [id]: _, ...rest } = cur;
        globalStore.set(shellTasksByIdAtom, rest);
        return;
    }
    const next = keepUnchanged(cur[id], list, (item) => item.id);
    if (next !== cur[id]) {
        globalStore.set(shellTasksByIdAtom, { ...cur, [id]: next });
    }
}

function clearDebounce(id: string): void {
    const existing = timers.get(id);
    if (existing) {
        clearTimeout(existing);
        timers.delete(id);
    }
}

type ReadGateAgent = Partial<Pick<AgentVM, "state" | "idleSince">>;
/** The agent as it is now, so a completed read records its start only when that can release a held finish. */
export type CurrentAgent = (id: string) => ReadGateAgent | undefined;

/** Tail the agent's transcript, project its shell tasks, and store them. Guarded so a superseding
 *  load (or a drop) discards a slower older result. A failed read keeps the last known list, so an
 *  absent entry always means no running tasks and never reads as a task finishing. */
export async function refreshShellTasks(
    id: string,
    transcriptPath: string | undefined,
    currentAgent?: CurrentAgent
): Promise<void> {
    // a pending debounce captured the path it was armed with, which may be a transcript the session has left
    clearDebounce(id);
    const seq = (loadSeq.get(id) ?? 0) + 1;
    loadSeq.set(id, seq);
    const startedAt = Date.now();
    if (!transcriptPath) {
        setList(id, null);
        setReadAt(id, startedAt, currentAgent);
        return;
    }
    try {
        const tr = await RpcApi.GetAgentTranscriptCommand(TabRpcClient, {
            path: transcriptPath,
            maxlines: SHELL_TAIL_LINES,
            omitimages: true,
        });
        if (loadSeq.get(id) !== seq) {
            return;
        }
        // now on every read, so a monitor past its timeout leaves at the next poll while the agent sits idle
        setList(id, extractShellTasks(tr.lines ?? [], { now: Date.now(), transcriptPath }));
        setReadAt(id, startedAt, currentAgent);
    } catch {
        // keep the last known list: the next poll or transcript activity retries. The read still
        // completed, so a held finish is released and decided on that list
        if (loadSeq.get(id) === seq) {
            setReadAt(id, startedAt, currentAgent);
        }
    }
}

// every row reads this map, so a write re-renders them all: record a read only when the id has none yet (an
// untracked agent waits on nothing) or its agent waits on a read now. Skipping the rest changes no decision: a
// working agent's next idleSince is later than any read started before it.
function setReadAt(id: string, startedAt: number | null, currentAgent?: CurrentAgent): void {
    const cur = globalStore.get(shellReadAtByIdAtom);
    if (startedAt != null && currentAgent && id in cur) {
        const agent = currentAgent(id);
        if (agent && !shellReadPending(agent, cur[id])) {
            return;
        }
    }
    if (startedAt == null) {
        if (id in cur) {
            const { [id]: _, ...rest } = cur;
            globalStore.set(shellReadAtByIdAtom, rest);
        }
        return;
    }
    globalStore.set(shellReadAtByIdAtom, { ...cur, [id]: startedAt });
}

/** Pure: whether an idle agent still waits on a shell-task read that started at or after it turned idle.
 *  An agent never read (none tracks it) or with no idleSince waits on nothing, so a finish is never held
 *  by a read that will not come. */
export function shellReadPending(agent: ReadGateAgent, readAt: number | undefined): boolean {
    return agent.state === "idle" && agent.idleSince != null && readAt != null && readAt < agent.idleSince;
}

/** Debounced refresh, coalescing a burst of transcript activity into one load. */
export function scheduleShellTasks(id: string, transcriptPath: string | undefined, currentAgent?: CurrentAgent): void {
    const existing = timers.get(id);
    if (existing) {
        clearTimeout(existing);
    }
    timers.set(
        id,
        setTimeout(() => {
            timers.delete(id);
            void refreshShellTasks(id, transcriptPath, currentAgent);
        }, DEBOUNCE_MS)
    );
}

/** Stop tracking an agent that left the rendered set: cancel pending work, invalidate in-flight
 *  loads, and drop its list. */
export function dropShellTasks(id: string): void {
    clearDebounce(id);
    loadSeq.set(id, (loadSeq.get(id) ?? 0) + 1);
    setList(id, null);
    setReadAt(id, null);
    if (globalStore.get(shellTaskPeekAtom)?.parentId === id) {
        globalStore.set(shellTaskPeekAtom, null);
    }
}

/** Pure: the tracked agents with a stored (running) task, the ones worth polling. */
export function shellTaskPollIds(trackedIds: string[], byId: Record<string, ShellTask[]>): string[] {
    return trackedIds.filter((id) => (byId[id]?.length ?? 0) > 0);
}

export interface ShellTaskOutput {
    lines: string[];
    modTs?: number; // the file's last write
    gone?: true; // the file no longer exists
}

/** The last lines of a task's output file, trimmed for the output peek, and when it was last written. An
 *  unreadable file reads as no output rather than an error, and a missing one as gone. */
export async function readShellTaskOutput(path: string): Promise<ShellTaskOutput> {
    try {
        const tr = await RpcApi.GetAgentTranscriptCommand(TabRpcClient, { path, maxlines: OUTPUT_TAIL_LINES });
        return { lines: outputTail((tr.lines ?? []).map(cleanToolText)), ...(tr.modts ? { modTs: tr.modts } : {}) };
    } catch {
        // FileInfo reports a missing path as notfound rather than throwing
        const info = await RpcApi.FileInfoCommand(TabRpcClient, { info: { path } }).catch(() => null);
        return info?.notfound ? { lines: [], gone: true } : { lines: [] };
    }
}

/** Kill a task's processes in its agent's block (pkg/resmon). A killed task leaves the list at once; claude
 *  then reports it failed, so the next read agrees and a task still running comes back. */
export async function killShellTask(parentId: string, blockId: string, task: ShellTask): Promise<void> {
    let r: ResMonKillRtnData;
    try {
        r = await RpcApi.ResMonKillShellTaskCommand(TabRpcClient, {
            ownerid: blockId,
            taskid: task.id,
            command: task.command ?? "",
            startedts: task.startedTs ?? 0,
        });
    } catch (e) {
        r = { outcome: "failed", killed: 0, error: e instanceof Error ? e.message : String(e) };
    }
    if (r.outcome === "killed") {
        setList(
            parentId,
            (globalStore.get(shellTasksByIdAtom)[parentId] ?? []).filter((t) => t.id !== task.id)
        );
    }
    const note = shellKillNote(r, task);
    if (note != null) {
        pushToast({
            title: task.kind === "monitor" ? "Stop monitor" : "Kill shell task",
            message: note,
            level: r.outcome === "gone" ? "info" : "error",
        });
    }
}
