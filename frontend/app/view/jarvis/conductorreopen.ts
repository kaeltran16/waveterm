// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Brings a closed conductor back: the server opens a tab on its session, and the app lands on that tab's row.

import { atoms } from "@/app/store/global-atoms";
import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { stateRpcTimeoutMs } from "./briefingstore";
import { openAfter } from "./openref";

// how long a reopened conductor gets to reach the roster before the open gives up on it
const REOPEN_LISTED_TIMEOUT_MS = 15_000;
const TAB_PREFIX = "tab:";

export const conductorTabId = (a: EffortAutonomy | undefined): string | null =>
    a?.conductor?.startsWith(TAB_PREFIX) ? a.conductor.slice(TAB_PREFIX.length) : null;

export const isListed = (model: AgentsViewModel, tabId: string): boolean =>
    globalStore.get(model.agentsAtom).some((a) => a.id === tabId);

// resolves once the agent in tabId is in the roster: a tab the server just opened is listed only once its first
// status arrives. it rejects on timeout, since opening an unlisted tab would call the reopened session ended
function whenListed(model: AgentsViewModel, tabId: string): Promise<void> {
    return new Promise((resolve, reject) => {
        if (isListed(model, tabId)) {
            resolve();
            return;
        }
        const settle = (finish: () => void) => {
            clearTimeout(timer);
            unsub();
            finish();
        };
        const timer = setTimeout(
            () =>
                settle(() =>
                    reject(new Error("the reopened conductor has not reported yet; try Go to it again shortly"))
                ),
            REOPEN_LISTED_TIMEOUT_MS
        );
        const unsub = globalStore.sub(model.agentsAtom, () => isListed(model, tabId) && settle(resolve));
    });
}

// closedTab is the tab an older record still names. The open is taken at the call, so whatever the user opens while the
// conductor reopens wins over it
export async function reopenConductor(model: AgentsViewModel, effortOid: string, closedTab?: string): Promise<void> {
    await openAfter(model, async () => {
        const rtn = await RpcApi.EffortAutoCommand(
            TabRpcClient,
            { effortoid: effortOid, action: "reopen", workspaceid: globalStore.get(atoms.workspaceId) },
            { timeout: stateRpcTimeoutMs }
        );
        const tabId = conductorTabId(rtn?.effort?.autonomy);
        if (tabId == null) {
            throw new Error("the initiative has no conductor to reopen");
        }
        // the same tab is one the server still has open: nothing new to wait for
        if (tabId !== closedTab) {
            await whenListed(model, tabId);
        }
        return { kind: "agent", tabId };
    });
}
