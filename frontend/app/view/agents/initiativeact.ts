// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// An autonomous initiative's answers from the Agent and Cockpit surfaces (Pause, Resume, Stop, Keep going, the
// final Merge), shared by the conductor's Cockpit tile and its Conductor tab's wait cards. Continue and Reopen have
// their own (effortcontinue.tsx, conductorreopen.ts).

import { pushToast } from "@/app/cockpit/notificationstore";
import { atoms, globalStore } from "@/app/store/global";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { stateRpcTimeoutMs } from "@/app/view/jarvis/briefingstore";
import { mergeEffort, mergeNotice } from "@/app/view/jarvis/effortmerge";
import { LAND_STATE_LANDED } from "@/app/view/jarvis/petactrun";
import { useRef, useState } from "react";

export const MERGE_ACTION = "merge";

// the views follow the effort:update the write publishes; a held merge is no failed call, so it says why
async function actOnInitiative(oid: string, title: string, action: string): Promise<void> {
    try {
        if (action === MERGE_ACTION) {
            const result = await mergeEffort(oid);
            if (result?.state !== LAND_STATE_LANDED) {
                pushToast({ title, message: mergeNotice(result, title), level: "warn" });
            }
            return;
        }
        // the workspace lets Resume and Stop start a new conductor when the last one's tab was closed
        await RpcApi.EffortAutoCommand(
            TabRpcClient,
            { effortoid: oid, action, workspaceid: globalStore.get(atoms.workspaceId) },
            { timeout: stateRpcTimeoutMs }
        );
    } catch (e) {
        pushToast({ title: `Couldn't ${action} ${title}`, message: String(e), level: "error" });
    }
}

// the press waits on its write, so a second press while it is in flight does nothing; the ref, not the state, guards
// it, since a second click can land before the first one's re-render
export function useInitiativeAct(oid: string, title: string): { busy: boolean; act: (action: string) => void } {
    const [busy, setBusy] = useState(false);
    const inFlight = useRef(false);
    const act = (action: string) => {
        if (inFlight.current) {
            return;
        }
        inFlight.current = true;
        setBusy(true);
        void actOnInitiative(oid, title, action).finally(() => {
            inFlight.current = false;
            setBusy(false);
        });
    };
    return { busy, act };
}
