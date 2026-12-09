// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { afterEach, describe, expect, it, vi } from "vitest";

const resync = vi.fn();
const destroy = vi.fn();
const getStatus = vi.fn();
const subscribe = vi.fn();
vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: {
        ControllerResyncCommand: (...a: any[]) => resync(...a),
        ControllerDestroyCommand: (...a: any[]) => destroy(...a),
    },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));
vi.mock("@/app/store/wps", () => ({ waveEventSubscribeSingle: (...a: any[]) => subscribe(...a) }));
vi.mock("@/app/store/services", () => ({ BlockService: { GetControllerStatus: (...a: any[]) => getStatus(...a) } }));

import {
    getControllerStatusAtom,
    getLastOutputAtom,
    getProcExitAtom,
    getStartErrorAtom,
    restartController,
    resyncController,
    seedControllerStatus,
    setupControllerStatusSubscription,
} from "./agentcontrollerstore";

const data = { tabid: "tab-1", blockid: "blk-1" };

const status = (version: number, shellprocstatus: string, extra: Partial<BlockControllerRuntimeStatus> = {}) =>
    ({ blockid: "blk-1", version, shellprocstatus, shellprocexitcode: 0, ...extra }) as BlockControllerRuntimeStatus;

// the store subscribes once per app; the handler it registered stands in for the backend's broadcast
setupControllerStatusSubscription();
const publish = (data: BlockControllerRuntimeStatus) => subscribe.mock.calls[0][0].handler({ data });

afterEach(() => {
    resync.mockReset();
    destroy.mockReset();
    getStatus.mockReset();
    globalStore.set(getStartErrorAtom("blk-1"), undefined);
    globalStore.set(getProcExitAtom("blk-1"), undefined);
    globalStore.set(getControllerStatusAtom("blk-1"), undefined);
});

describe("resyncController", () => {
    it("records the error and rethrows", async () => {
        resync.mockRejectedValue(new Error("remote connections are not supported"));
        await expect(resyncController(data)).rejects.toThrow("remote connections are not supported");
        expect(globalStore.get(getStartErrorAtom("blk-1"))).toBe("remote connections are not supported");
    });

    it("clears the error on success", async () => {
        globalStore.set(getStartErrorAtom("blk-1"), "earlier failure");
        resync.mockResolvedValue(undefined);
        await resyncController(data);
        expect(globalStore.get(getStartErrorAtom("blk-1"))).toBeUndefined();
        expect(resync).toHaveBeenCalledWith({}, data);
    });
});

describe("controller status", () => {
    it("follows controllerstatus events, newest version wins", () => {
        publish(status(10, "running", { shellprocstartts: 1000 }));
        publish(status(12, "done", { shellprocexitcode: 1, shellprocexitts: 3000 }));
        publish(status(11, "running"));
        expect(globalStore.get(getControllerStatusAtom("blk-1"))).toMatchObject({
            version: 12,
            shellprocstatus: "done",
            shellprocexitcode: 1,
        });
    });

    it("keeps the exit and start-error atoms' behavior", () => {
        publish(status(10, "done", { shellprocexitcode: 2 }));
        expect(globalStore.get(getProcExitAtom("blk-1"))?.code).toBe(2);
        globalStore.set(getStartErrorAtom("blk-1"), "refused");
        publish(status(11, "running"));
        expect(globalStore.get(getProcExitAtom("blk-1"))).toBeUndefined();
        expect(globalStore.get(getStartErrorAtom("blk-1"))).toBeUndefined();
    });

    it("seeds from GetControllerStatus when it holds none", async () => {
        getStatus.mockResolvedValue(status(5, "running", { shellprocstartts: 1000 }));
        await seedControllerStatus("blk-1");
        expect(getStatus).toHaveBeenCalledWith("blk-1");
        expect(globalStore.get(getControllerStatusAtom("blk-1"))).toMatchObject({ version: 5, shellprocstartts: 1000 });
    });

    it("does not fetch when it already holds a status", async () => {
        publish(status(5, "running"));
        await seedControllerStatus("blk-1");
        expect(getStatus).not.toHaveBeenCalled();
    });

    it("a seed answered after a newer event does not replace it", async () => {
        let answer: (s: BlockControllerRuntimeStatus) => void;
        getStatus.mockReturnValue(new Promise((r) => (answer = r)));
        const seeding = seedControllerStatus("blk-1");
        publish(status(9, "done", { shellprocexitcode: 1 }));
        answer(status(8, "running"));
        await seeding;
        expect(globalStore.get(getControllerStatusAtom("blk-1"))?.shellprocstatus).toBe("done");
    });
});

describe("last output", () => {
    it("seeds from GetControllerStatus when first read, so a silent agent can still read as hung after a reload", async () => {
        getStatus.mockResolvedValue(status(5, "running", { blockid: "blk-silent", lastoutputts: 1234 }));
        const unsub = globalStore.sub(getLastOutputAtom("blk-silent"), () => {});
        await vi.waitFor(() => expect(globalStore.get(getLastOutputAtom("blk-silent"))).toBe(1234));
        expect(getStatus).toHaveBeenCalledWith("blk-silent");
        unsub();
    });

    it("a seed answered after a live output event does not replace it", async () => {
        let answer: (s: BlockControllerRuntimeStatus) => void;
        getStatus.mockReturnValue(new Promise((r) => (answer = r)));
        const unsub = globalStore.sub(getLastOutputAtom("blk-live"), () => {});
        publish(status(9, "running", { blockid: "blk-live", lastoutputts: 2000 }));
        answer(status(8, "running", { blockid: "blk-live", lastoutputts: 1000 }));
        await Promise.resolve();
        await Promise.resolve();
        expect(globalStore.get(getLastOutputAtom("blk-live"))).toBe(2000);
        unsub();
    });
});

describe("restartController", () => {
    it("destroys the controller, then force-resyncs the same block in the given tab", async () => {
        const order: string[] = [];
        destroy.mockImplementation(async () => order.push("destroy"));
        resync.mockImplementation(async () => order.push("resync"));
        const rtopts = { termsize: { rows: 24, cols: 80 } };
        await restartController("tab-7", "blk-1", rtopts);
        expect(order).toEqual(["destroy", "resync"]);
        expect(destroy).toHaveBeenCalledWith({}, "blk-1");
        expect(resync).toHaveBeenCalledWith({}, { tabid: "tab-7", blockid: "blk-1", forcerestart: true, rtopts });
    });

    it("records a refused restart as the start error and rethrows", async () => {
        destroy.mockResolvedValue(undefined);
        resync.mockRejectedValue(new Error("no such connection"));
        await expect(restartController("tab-7", "blk-1")).rejects.toThrow("no such connection");
        expect(globalStore.get(getStartErrorAtom("blk-1"))).toBe("no such connection");
    });
});
