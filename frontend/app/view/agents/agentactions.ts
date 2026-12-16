// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { atoms } from "@/app/store/global-atoms";
import { globalStore } from "@/app/store/jotaiStore";
import { modalsModel } from "@/app/store/modalmodel";
import { WorkspaceService } from "@/app/store/services";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { gateResource } from "@/app/view/jarvis/autonomymodel";
import { nextWake } from "@/app/view/jarvis/effortmodel";
import { initiativeWaitsAtom } from "@/app/view/jarvis/initiativewaitsstore";
import { fireAndForget, stringToBase64 } from "@/util/util";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import {
    closeConductorCopy,
    closeSessionCopy,
    conductsNothing,
    finishedWorkOf,
    KEPT_IN_HISTORY,
    withLiveJobs,
    type CloseCheck,
    type CloseSessionCopy,
    type FinishedWork,
} from "./closesession";
import { conductorsAtom } from "./conductorstore";
import { bareEffortId } from "./initiativecards";
import { jobsAtom } from "./jobsstore";
import { cancelRun } from "./runactions";
import { leadRunTabIds, runFinished, type RunInfo } from "./runlineage";

// a busy store can hold a worker's close past the default 5s, and the next close must not start beside it: each one
// rewrites the workspace's tab list
const WORKER_CLOSE_TIMEOUT_MS = 30_000;

// the ids are captured when the confirm opens, so one may be gone by now: it must not keep the rest open
function closeTabs(workspaceId: string, tabIds: string[]): void {
    fireAndForget(async () => {
        for (const id of tabIds) {
            try {
                await WorkspaceService.CloseTab(workspaceId, id);
            } catch (e) {
                console.warn(`closing tab ${id}:`, e);
            }
        }
    });
}

type ClosingRun = Pick<RunInfo, "runId" | "channelId" | "title" | "status" | "dag">;

// A live run is cancelled before its tabs close: the engine reads a closed tab as a crashed worker and starts it
// again. A cancel that fails leaves the tabs open, so the run is never left going with nothing in the tree to show it.
// A run with no channel has no record to cancel.
function closeRun(workspaceId: string, run: ClosingRun, tabIds: string[]): void {
    if (runFinished(run) || run.channelId === "") {
        closeTabs(workspaceId, tabIds);
        return;
    }
    cancelRun(run.channelId, run.runId).then(
        () => closeTabs(workspaceId, tabIds),
        (e) =>
            modalsModel.pushModal("MessageModal", {
                children: `Couldn't cancel "${run.title}", so its sessions stay open: ${e instanceof Error ? e.message : String(e)}`,
            })
    );
}

// The conductor's tab goes last: a worker closes only for a parent that is still there. One that will not close (it
// was resumed, or its answer is unread) or is already gone must not keep the rest open.
function closeConductor(workspaceId: string, conductorId: string, finished: FinishedWork): void {
    const closes = [
        ...finished.workers.map(
            (w) => () =>
                RpcApi.AgentsCloseCommand(
                    TabRpcClient,
                    { tab: w.id, fromoref: `block:${w.parentBlockId}` },
                    { timeout: WORKER_CLOSE_TIMEOUT_MS }
                )
        ),
        ...finished.runTabIds.map((id) => () => WorkspaceService.CloseTab(workspaceId, id)),
    ];
    fireAndForget(async () => {
        for (const close of closes) {
            try {
                await close();
            } catch (e) {
                console.warn("closing a conductor's finished work:", e);
            }
        }
        await WorkspaceService.CloseTab(workspaceId, conductorId);
    });
}

type ClosingSession = Pick<AgentVM, "id" | "name" | "kind">;

// every tab's close names the jobs it started that are still running, since they outlive it
const tabCloseCopy = (tabId: string, copy: CloseSessionCopy) => withLiveJobs(copy, tabId, globalStore.get(jobsAtom));

// the conductors whose close the server is being asked about, so a second press opens no second dialog
const closeChecks = new Set<string>();

// Asks the server what closing the conductor does to its initiative: it alone knows whether the conductor is at rest.
async function withCloseCheck(tabId: string, then: (check: CloseCheck) => void): Promise<void> {
    if (closeChecks.has(tabId)) {
        return;
    }
    closeChecks.add(tabId);
    let check: CloseCheck;
    try {
        check = await RpcApi.ConductorCloseCheckCommand(TabRpcClient, { tabid: tabId });
    } catch (e) {
        check = { error: e instanceof Error ? e.message : String(e) };
    } finally {
        closeChecks.delete(tabId);
    }
    then(check);
}

// The conductor can start a turn while its dialog is open, so a confirm asks again, and an answer other than the one
// shown brings the dialog back with it. A dialog that could not tell closes: the user chose it knowing that.
function askCloseConductor(
    workspaceId: string,
    vm: ClosingSession,
    model: AgentsViewModel,
    effort: EffortSummary,
    check: CloseCheck
): void {
    const oid = bareEffortId(effort.oref);
    const finished = finishedWorkOf(globalStore.get(model.lineageAtom), globalStore.get(model.agentsAtom), vm.id, oid);
    const copy = tabCloseCopy(
        vm.id,
        closeConductorCopy(vm.name, {
            check,
            finished,
            gate: gateResource(effort.autonomy),
            waits: globalStore.get(initiativeWaitsAtom(model, oid, effort.autonomy?.conductor)),
            wake: nextWake(effort.chunks ?? []),
            now: Date.now(),
        })
    );
    const confirm = () => {
        if (conductsNothing(check)) {
            closeTabs(workspaceId, [vm.id]);
            return;
        }
        if ("error" in check) {
            closeConductor(workspaceId, vm.id, finished);
            return;
        }
        fireAndForget(() =>
            withCloseCheck(vm.id, (now) => {
                if ("outcome" in now && now.outcome === check.outcome) {
                    closeConductor(workspaceId, vm.id, finished);
                    return;
                }
                const latest = globalStore.get(conductorsAtom)[vm.id] ?? effort;
                askCloseConductor(workspaceId, vm, model, latest, now);
            })
        );
    };
    modalsModel.pushModal("ConfirmModal", { ...copy, onConfirm: confirm });
}

// Close a whole session (its id is the tabId). Shows the same confirm modal as the header Close
// button, then CloseTab -> wcore.DeleteTab tears down the block and reassigns the active tab.
// Takes the VM rather than loose id/name strings so the prompt can never name one session while
// closing another — and so a plain terminal, which has no agent to stop, gets its own wording.
// Given the model, a lead whose run still holds other tabs is offered its whole run: closing the lead
// alone leaves those tabs under a lead-less run row, which read as a close that did nothing. A finished run's
// last open lead says that closing it closes the run. A conductor takes its finished runs and workers with it, and its
// dialog opens once the server has said what the close does to the initiative.
export function confirmCloseSession(vm: ClosingSession, model?: AgentsViewModel) {
    const ws = globalStore.get(atoms.workspace);
    if (ws?.oid == null) {
        return;
    }
    const effort = model ? globalStore.get(conductorsAtom)[vm.id] : undefined;
    if (effort) {
        fireAndForget(() => withCloseCheck(vm.id, (check) => askCloseConductor(ws.oid, vm, model, effort, check)));
        return;
    }
    const lineage = model ? globalStore.get(model.lineageAtom) : undefined;
    const role = lineage?.roles[vm.id];
    const run = role?.kind === "lead" ? lineage.runs[role.runId] : undefined;
    const runTabIds = run ? leadRunTabIds(lineage, globalStore.get(model.agentsAtom), vm.id) : undefined;
    const copy = tabCloseCopy(
        vm.id,
        closeSessionCopy({
            isLead: run != null,
            runFinished: run != null && runFinished(run),
            // with no other tab the lead is its run's only one
            runTabCount: runTabIds?.length ?? (run ? 1 : 0),
            runTitle: run?.title ?? "",
            name: vm.name,
            isTerminal: vm.kind === "terminal",
        })
    );
    if (run && runTabIds) {
        modalsModel.pushModal("ConfirmModal", {
            ...copy,
            altLabel: "Close lead only",
            onConfirm: () => closeRun(ws.oid, run, runTabIds),
            onAlt: () => closeTabs(ws.oid, [vm.id]),
        });
        return;
    }
    modalsModel.pushModal("ConfirmModal", {
        ...copy,
        onConfirm: () => closeTabs(ws.oid, [vm.id]),
    });
}

// Close every tab a run still holds. A run whose lead was closed stays in the roster for as long as any of its
// task tabs does, and those hide under its folds, so the run row is the one place to clear them from.
export function confirmCloseRun(run: ClosingRun, tabIds: string[]) {
    const ws = globalStore.get(atoms.workspace);
    if (ws?.oid == null || tabIds.length === 0) {
        return;
    }
    const sessions = tabIds.length === 1 ? "its 1 open session" : `its ${tabIds.length} open sessions`;
    // a finished run stays in Hub History, so its close is a plain confirm
    const finished = runFinished(run);
    const message = finished
        ? `Close "${run.title}" and ${sessions}? ${KEPT_IN_HISTORY}`
        : `Cancel "${run.title}" and close ${sessions}? This stops those agents and can't be undone.`;
    modalsModel.pushModal("ConfirmModal", {
        title: "Close run",
        message,
        confirmLabel: "Close run",
        destructive: !finished,
        onConfirm: () => closeRun(ws.oid, run, tabIds),
    });
}

// NUDGE_INPUT is what the rail's Resume types: a quiet agent picks it up as a new turn
export const NUDGE_INPUT = "continue\r";

// driveAgent types into an agent's terminal; a card without a terminal block has nothing to drive
export function driveAgent(blockId: string | undefined, data: string): void {
    if (!blockId) {
        return;
    }
    fireAndForget(() =>
        RpcApi.ControllerInputCommand(TabRpcClient, { blockid: blockId, inputdata64: stringToBase64(data) })
    );
}
