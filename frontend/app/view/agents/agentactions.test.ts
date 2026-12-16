import { beforeEach, describe, expect, it, vi } from "vitest";

const cancelRunCommand = vi.fn();
const closeCheck = vi.fn();
const agentsClose = vi.fn();
const closeTab = vi.fn();
const pushModal = vi.fn();

vi.mock("@/app/store/global-atoms", async () => {
    const { atom } = await import("jotai");
    return { atoms: { workspace: atom({ oid: "ws-1" }) as any } };
});
vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: {
        CancelRunCommand: (...args: any[]) => cancelRunCommand(...args),
        ConductorCloseCheckCommand: (...args: any[]) => closeCheck(...args),
        AgentsCloseCommand: (...args: any[]) => agentsClose(...args),
    },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));
vi.mock("@/app/store/services", () => ({
    WorkspaceService: { CloseTab: (...args: any[]) => closeTab(...args) },
}));
vi.mock("@/app/store/modalmodel", () => ({
    modalsModel: { pushModal: (...args: any[]) => pushModal(...args) },
}));

import { globalStore } from "@/app/store/jotaiStore";
import { atom } from "jotai";
import { confirmCloseRun, confirmCloseSession } from "./agentactions";
import { KEPT_IN_HISTORY } from "./closesession";
import { devMockEffortsAtom } from "./devmock";

const run = { runId: "run-1", channelId: "ch-1", title: "Audit fixes" };

function confirm(status: string) {
    confirmCloseRun({ ...run, status }, ["lead", "worker"]);
    pushModal.mock.calls[0][1].onConfirm();
}

beforeEach(() => {
    cancelRunCommand.mockReset();
    closeCheck.mockReset();
    agentsClose.mockReset().mockResolvedValue(undefined);
    closeTab.mockReset().mockResolvedValue(undefined);
    pushModal.mockReset();
});

describe("confirmCloseRun", () => {
    it("cancels a live run before closing its tabs: a closed tab alone reads as a crashed worker", async () => {
        cancelRunCommand.mockResolvedValueOnce(undefined);
        confirm("executing");
        await vi.waitFor(() => expect(closeTab).toHaveBeenCalledTimes(2));
        expect(cancelRunCommand.mock.invocationCallOrder[0]).toBeLessThan(closeTab.mock.invocationCallOrder[0]);
    });

    it("leaves a live run's tabs open when its cancel fails", async () => {
        cancelRunCommand.mockRejectedValueOnce(new Error("EC-TIME"));
        confirm("executing");
        await vi.waitFor(() => expect(pushModal).toHaveBeenCalledWith("MessageModal", expect.anything()));
        expect(closeTab).not.toHaveBeenCalled();
    });

    it("closes a finished run's tabs without a cancel", async () => {
        confirm("done");
        await vi.waitFor(() => expect(closeTab).toHaveBeenCalledTimes(2));
        expect(cancelRunCommand).not.toHaveBeenCalled();
    });

    // a finished run stays in Hub History, so closing it is a plain confirm
    it.each<[string, boolean, string]>([
        [
            "executing",
            true,
            `Cancel "Audit fixes" and close its 2 open sessions? This stops those agents and can't be undone.`,
        ],
        ["done", false, `Close "Audit fixes" and its 2 open sessions? ${KEPT_IN_HISTORY}`],
    ])("asks to close a %s run as destructive: %s", (status, destructive, message) => {
        confirmCloseRun({ ...run, status }, ["lead", "worker"]);
        expect(pushModal.mock.calls[0][1]).toMatchObject({ title: "Close run", message, destructive });
    });

    it("keeps closing the rest when one tab is already gone", async () => {
        closeTab.mockRejectedValueOnce(new Error("tab lead not found in workspace"));
        confirm("done");
        await vi.waitFor(() => expect(closeTab).toHaveBeenCalledWith("ws-1", "worker"));
    });
});

describe("confirmCloseSession on a conductor", () => {
    const cond = { id: "cond", blockId: "cond-b", name: "Conductor: Tally" };
    const agents = [cond, { id: "done-worker", blockId: "w-b", name: "w", parentTabId: "cond", stopped: true }];
    const model = { agentsAtom: atom(agents), lineageAtom: atom({ roles: {}, runs: {} }) } as any;
    const dialog = (n: number) => pushModal.mock.calls[n - 1][1];
    const opened = (n: number) => vi.waitFor(() => expect(pushModal).toHaveBeenCalledTimes(n));
    const closesAll = async () => {
        await vi.waitFor(() => expect(closeTab).toHaveBeenCalledWith("ws-1", "cond"));
        expect(agentsClose.mock.calls.map((c) => c[1].tab)).toEqual(["done-worker"]);
        expect(agentsClose.mock.invocationCallOrder[0]).toBeLessThan(closeTab.mock.invocationCallOrder[0]);
    };
    const closesNothing = () => {
        expect(agentsClose).not.toHaveBeenCalled();
        expect(closeTab).not.toHaveBeenCalled();
    };

    beforeEach(() => {
        globalStore.set(devMockEffortsAtom, [
            { oref: "effort:e1", title: "Tally", autonomy: { state: "auto", conductor: "tab:cond" } },
        ] as any);
        return () => globalStore.set(devMockEffortsAtom, null);
    });

    it("closes the finished work and then the conductor when the server still answers the same", async () => {
        closeCheck.mockResolvedValue({ outcome: "runs-on", state: "auto" });
        confirmCloseSession(cond as any, model);
        await opened(1);
        closesNothing();
        dialog(1).onConfirm();
        await closesAll();
        expect(closeCheck.mock.calls.map((c) => c[1])).toEqual([{ tabid: "cond" }, { tabid: "cond" }]);
        expect(pushModal).toHaveBeenCalledTimes(1);
    });

    it.each<[string, () => void, string]>([
        [
            "changed",
            () => closeCheck.mockResolvedValueOnce({ outcome: "pauses", state: "auto" }),
            "pauses the initiative",
        ],
        ["cannot be read now", () => closeCheck.mockRejectedValueOnce(new Error("timeout")), "could not tell"],
    ])("asks again and closes nothing when the outcome %s", async (_name, answer, line) => {
        closeCheck.mockResolvedValueOnce({ outcome: "runs-on", state: "auto" });
        confirmCloseSession(cond as any, model);
        await opened(1);
        answer();
        dialog(1).onConfirm();
        await opened(2);
        expect(dialog(2).message).toContain(line);
        closesNothing();
    });

    it("closes on a confirm of the line that says Arc could not tell", async () => {
        closeCheck.mockRejectedValue(new Error("timeout"));
        confirmCloseSession(cond as any, model);
        await opened(1);
        expect(dialog(1).message).toContain("could not tell");
        dialog(1).onConfirm();
        await closesAll();
        expect(pushModal).toHaveBeenCalledTimes(1);
    });

    it("opens one dialog for a second press while the server is asked", async () => {
        closeCheck.mockResolvedValue({ outcome: "stays", state: "paused" });
        confirmCloseSession(cond as any, model);
        confirmCloseSession(cond as any, model);
        await opened(1);
        await new Promise((r) => setTimeout(r, 0));
        expect(pushModal).toHaveBeenCalledTimes(1);
    });
});
