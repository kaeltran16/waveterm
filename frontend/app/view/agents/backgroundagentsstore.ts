// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Background-agents poll store. `claude agents --json` has no event stream, so this polls; its one reader is the
// pet's finished event, a presence->absence diff between two listings. On RPC failure the last-good list is kept,
// so a transient websocket drop cannot read as every agent finishing. loadSeq drops out-of-order responses
// (usagestore pattern).

import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { agentFinishedFromDiff } from "@/app/view/jarvis/petjoin";
import { pushPetEvent } from "@/app/view/jarvis/petstore";

// the last listing that loaded: what the next one is diffed against
let listed: BackgroundAgentData[] = [];
let loadSeq = 0;
// a failing listing is logged once per outage, not on every 10 s tick
let failing = false;

// the poller's tick: a hidden window skips the shell-out (~0.5 s of CPU each, measured), as resmon does
export async function pollBackgroundAgents(): Promise<void> {
    if (typeof document !== "undefined" && document.hidden) {
        return;
    }
    await loadBackgroundAgents();
}

export async function loadBackgroundAgents(): Promise<void> {
    const seq = ++loadSeq;
    try {
        const rtn = await RpcApi.GetBackgroundAgentsCommand(TabRpcClient, {});
        if (seq !== loadSeq) {
            return;
        }
        failing = false;
        const prev = listed;
        const next = rtn.agents ?? [];
        listed = next;
        // the one place prev and next meet; a failed load kept the last-good list and runs no diff
        for (const ev of agentFinishedFromDiff(prev, next, Date.now())) {
            pushPetEvent(ev);
        }
    } catch (e) {
        if (seq === loadSeq && !failing) {
            failing = true;
            console.warn("listing background agents failed; keeping the last listing:", e);
        }
    }
}
