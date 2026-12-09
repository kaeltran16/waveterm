import { beforeEach, describe, expect, it, vi } from "vitest";

const cancelRunCommand = vi.fn();
const closeTab = vi.fn();
const pushModal = vi.fn();

vi.mock("@/app/store/global-atoms", async () => {
    const { atom } = await import("jotai");
    return { atoms: { workspace: atom({ oid: "ws-1" }) as any } };
});
vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: { CancelRunCommand: (...args: any[]) => cancelRunCommand(...args) },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));
vi.mock("@/app/store/services", () => ({
    WorkspaceService: { CloseTab: (...args: any[]) => closeTab(...args) },
}));
vi.mock("@/app/store/modalmodel", () => ({
    modalsModel: { pushModal: (...args: any[]) => pushModal(...args) },
}));

import { confirmCloseRun } from "./agentactions";

const run = { runId: "run-1", channelId: "ch-1", title: "Audit fixes" };

function confirm(status: string) {
    confirmCloseRun({ ...run, status }, ["lead", "worker"]);
    pushModal.mock.calls[0][1].onConfirm();
}

beforeEach(() => {
    cancelRunCommand.mockReset();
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

    it("keeps closing the rest when one tab is already gone", async () => {
        closeTab.mockRejectedValueOnce(new Error("tab lead not found in workspace"));
        confirm("done");
        await vi.waitFor(() => expect(closeTab).toHaveBeenCalledWith("ws-1", "worker"));
    });
});
