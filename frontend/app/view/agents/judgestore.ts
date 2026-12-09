// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Each agent's /judge records, as the server lists them for its block's Claude session (JudgeListCommand), and
// whether its Terminal view shows the Judge view in the center. Disk is the source of truth: a judge:update on the
// agent's block re-lists it, and the difference from the last list is what opens the Judge tab or view.

import { globalStore } from "@/app/store/jotaiStore";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { fireAndForget } from "@/util/util";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
import { useEffect } from "react";
import type { AgentsViewModel } from "./agents";
import { recordSentPrompt } from "./agentsend";
import type { AgentVM } from "./agentsviewmodel";
import { applyJudgeArrival, judgeArrival, judgeInPane, stagedAfterList, type JudgeArrival } from "./judgemodel";
import { paneShown, rendersNow, stepWorkspace } from "./workspacestore";

export type JudgeMode = "terminal" | "judge";

const recordAtoms = new Map<string, PrimitiveAtom<JudgeRecord[]>>();
const modeAtoms = new Map<string, PrimitiveAtom<JudgeMode>>();
const stagedAtoms = new Map<string, PrimitiveAtom<string | null>>();

function keyed<T>(map: Map<string, PrimitiveAtom<T>>, agentId: string, init: T): PrimitiveAtom<T> {
    let a = map.get(agentId);
    if (a == null) {
        a = atom(init);
        map.set(agentId, a);
    }
    return a;
}

// the agent's session's judges, oldest first; read-only to callers, since only a list writes it
export function judgeRecordsAtom(agentId: string): Atom<JudgeRecord[]> {
    return keyed(recordAtoms, agentId, []);
}

// the Terminal view's center: the terminal, or the Judge view over it
export function judgeModeAtom(agentId: string): Atom<JudgeMode> {
    return keyed(modeAtoms, agentId, "terminal");
}

export function setJudgeMode(agentId: string, mode: JudgeMode): void {
    globalStore.set(keyed(modeAtoms, agentId, "terminal"), mode);
}

// the record id of the verdict staged on the agent's Rendered composer, which rides with its next message. Frontend
// state only: a reload leaves it unstaged, with Send to agent, which loses nothing
export function stagedJudgeAtom(agentId: string): Atom<string | null> {
    return keyed(stagedAtoms, agentId, null);
}

export function unstageJudge(agentId: string): void {
    globalStore.set(keyed(stagedAtoms, agentId, null), null);
}

// the composer's text, then the staged verdict, as one message: the server types both and stamps the record sent.
// The sent-prompt record holds the person's text only, as a plain send's does
export async function sendWithJudge(agentId: string, blockId: string, id: string, text: string): Promise<void> {
    const ts = Date.now();
    const trimmed = text.trim();
    await RpcApi.JudgeSendCommand(TabRpcClient, { blockid: blockId, id, text: trimmed });
    recordSentPrompt(blockId, trimmed, ts);
    unstageJudge(agentId);
}

// each agent's last list, absent before its first: a reload's list opens nothing
const listed = new Map<string, JudgeRecord[]>();
// the latest list asked per agent, so an older answer landing late never overwrites a newer one
const asked = new Map<string, number>();

// a start shows the judge where the agent shows it: its tab when its pane holds it (judgeInPane), else the Terminal
// view's center. A landing only joins the pane, behind what is shown, so it reaches neither view's center
function openOn(agentId: string, arrival: JudgeArrival, inPane: boolean): void {
    if (arrival === "start" && !inPane) {
        setJudgeMode(agentId, "judge");
        return;
    }
    stepWorkspace(agentId, (s) => applyJudgeArrival(s, arrival));
}

export async function loadJudges(model: AgentsViewModel, agentId: string, blockId: string): Promise<void> {
    const seq = (asked.get(agentId) ?? 0) + 1;
    asked.set(agentId, seq);
    let next: JudgeRecord[];
    try {
        next = (await RpcApi.JudgeListCommand(TabRpcClient, { blockid: blockId })) ?? [];
    } catch (e) {
        console.warn(`judge: listing the judges of block ${blockId} failed`, e);
        return;
    }
    if (asked.get(agentId) !== seq) {
        return;
    }
    const arrival = judgeArrival(listed.get(agentId) ?? null, next);
    listed.set(agentId, next);
    globalStore.set(keyed(recordAtoms, agentId, []), next);
    const inPane = judgeInPane(rendersNow(model, agentId), paneShown(model, agentId));
    const staged = keyed(stagedAtoms, agentId, null);
    globalStore.set(staged, stagedAfterList(globalStore.get(staged), arrival, next, inPane));
    openOn(agentId, arrival, inPane);
}

// the agents whose transcript the server can cut for a judge (judgedHarnesses in wshserver_judge.go)
const judgeable = (a: AgentVM): a is AgentVM & { blockId: string } =>
    (a.agent === "claude" || a.agent === "pi") && a.blockId != null;

// lists each claude or pi agent once when it joins the roster, and again on every judge:update for its block. Mounted with
// the Agent surface, which stays mounted
export function useJudgeWatcher(model: AgentsViewModel): void {
    useEffect(() => {
        const seen = new Set<string>();
        const listNew = () => {
            for (const a of globalStore.get(model.agentsAtom)) {
                if (judgeable(a) && !seen.has(a.id)) {
                    seen.add(a.id);
                    fireAndForget(() => loadJudges(model, a.id, a.blockId));
                }
            }
        };
        listNew();
        const offRoster = globalStore.sub(model.agentsAtom, listNew);
        const offEvent = waveEventSubscribeSingle({
            eventType: "judge:update",
            handler: (event) => {
                for (const a of globalStore.get(model.agentsAtom)) {
                    if (judgeable(a) && event.scopes?.includes(`block:${a.blockId}`)) {
                        fireAndForget(() => loadJudges(model, a.id, a.blockId));
                    }
                }
            },
        });
        return () => {
            offRoster();
            offEvent();
        };
    }, [model]);
}
