// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getDossier = vi.fn();
const resolveScope = vi.fn();
const resolveAmbient = vi.fn();
const appendDecisionRpc = vi.fn();
const detachCmd = vi.fn();
const listDetached = vi.fn();
const setStatusCmd = vi.fn();
const acceptCmd = vi.fn();
vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: {
        SetDossierStatusCommand: (...a: unknown[]) => setStatusCmd(...a),
        AcceptDossierEdgeCommand: (...a: unknown[]) => acceptCmd(...a),
        GetDossierCommand: (...a: unknown[]) => getDossier(...a),
        ResolveFocusScopeCommand: (...a: unknown[]) => resolveScope(...a),
        ResolveAmbientCommand: (...a: unknown[]) => resolveAmbient(...a),
        AppendDossierDecisionCommand: (...a: unknown[]) => appendDecisionRpc(...a),
        DetachDossierEdgeCommand: (...a: unknown[]) => detachCmd(...a),
        ListDetachedEdgesCommand: (...a: unknown[]) => listDetached(...a),
    },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));
const pushModal = vi.fn();
vi.mock("@/app/store/modalmodel", () => ({ modalsModel: { pushModal: (...a: unknown[]) => pushModal(...a) } }));
vi.mock("@/app/store/wos", () => ({ loadAndPinWaveObject: vi.fn().mockResolvedValue(null) }));

import { toastsAtom } from "@/app/cockpit/notificationstore";
import { globalStore } from "@/app/store/jotaiStore";
import { statusConfirmCopy } from "./briefpeek";
import { briefToastAtom } from "./briefundo";
import { graphBloomAtom } from "./jarvisgraphstore";
import {
    recordDetailAtom,
    recordDetailErrorAtom,
    recordRunsAtom,
    recordScopeAtom,
    reloadRecordDetail,
} from "./jarvissubjectstore";
import {
    acceptEdge,
    afterRecordWrite,
    appendDecision,
    confirmDossierStatus,
    detachedEdgesAtom,
    detachEdge,
    loadDetachedEdges,
    setDossierStatus,
    setRecordSurfaceReader,
} from "./recordactions";
import { tasksErrorAtom } from "./tasksstore";

// the Brief-toast cases below run as if the Brief were the current surface
let unregisterSurface: (() => void) | null = null;
beforeEach(() => {
    unregisterSurface = setRecordSurfaceReader(() => "jarvis");
});
afterEach(() => unregisterSurface?.());

describe("afterRecordWrite", () => {
    beforeEach(() => {
        getDossier.mockResolvedValue({ id: "task-a", status: "completed", decisions: [] });
        resolveScope.mockResolvedValue({ runorefs: [], channeloids: [], tabids: [] });
        resolveAmbient.mockResolvedValue({ tasks: [], edges: [], decisions: [] });
        globalStore.set(recordDetailAtom, { "task-a": { status: "active" } as unknown as DossierDetail });
        globalStore.set(recordScopeAtom, { "task-a": { runorefs: ["run:old"] } as unknown as SpaceScope });
        globalStore.set(recordRunsAtom, { "task-a": [{ id: "old" }] as unknown as Run[] });
        globalStore.set(graphBloomAtom, new Map([["task-a", { runs: [], links: [] }]]));
    });

    it("replaces the record's detail with a fresh read", async () => {
        await afterRecordWrite("task-a");
        expect(globalStore.get(recordDetailAtom)["task-a"].status).toBe("completed");
    });

    it("re-resolves the record's scope and runs", async () => {
        await afterRecordWrite("task-a");
        expect(globalStore.get(recordScopeAtom)["task-a"].runorefs).toEqual([]);
        expect(globalStore.get(recordRunsAtom)["task-a"]).toEqual([]);
    });

    it("drops the record's graph attribution bloom", async () => {
        await afterRecordWrite("task-a");
        expect(globalStore.get(graphBloomAtom).has("task-a")).toBe(false);
    });

    it("re-reads the whole-vault ambient map", async () => {
        await afterRecordWrite("task-a");
        expect(resolveAmbient).toHaveBeenCalled();
    });
});

describe("appendDecision", () => {
    beforeEach(() => {
        appendDecisionRpc.mockReset();
        getDossier.mockReset().mockResolvedValue({ id: "task-a", status: "active", decisions: [] });
        resolveScope.mockReset().mockResolvedValue({ runorefs: [], channeloids: [], tabids: [] });
        resolveAmbient.mockReset().mockResolvedValue({ tasks: [], edges: [], decisions: [] });
        globalStore.set(tasksErrorAtom, null);
        globalStore.set(briefToastAtom, null);
    });

    it("a failed write toasts its reason and leaves tasksErrorAtom alone", async () => {
        const cached = { id: "task-a", status: "active", decisions: [] } as unknown as DossierDetail;
        globalStore.set(recordDetailAtom, { "task-a": cached });
        appendDecisionRpc.mockRejectedValue(new Error("disk full"));

        await expect(appendDecision("task-a", "summary", "why", [])).resolves.toBe(false);

        const toast = globalStore.get(briefToastAtom);
        expect(toast?.error).toBe(true);
        expect(toast?.text).toContain("record the decision");
        expect(toast?.text).toContain("disk full");
        expect(globalStore.get(tasksErrorAtom)).toBeNull();
        expect(globalStore.get(recordDetailAtom)["task-a"]).toBe(cached);
    });

    it("reports success only after refreshing the record", async () => {
        appendDecisionRpc.mockResolvedValue({ decisionid: "d1" });
        getDossier.mockResolvedValue({ id: "task-a", status: "completed", decisions: [] });

        await expect(appendDecision("task-a", "summary", "why", [])).resolves.toBe(true);

        expect(globalStore.get(recordDetailAtom)["task-a"].status).toBe("completed");
    });

    // a false "couldn't record" keeps the form open, and Save again appends the decision twice
    it.each([
        ["the scope", () => resolveScope.mockRejectedValueOnce(new Error("EC-TIME: timeout"))],
        ["the detail", () => getDossier.mockRejectedValueOnce(new Error("EC-TIME: timeout"))],
    ])("a decision that was appended reads as recorded when re-reading %s fails", async (_name, failRead) => {
        appendDecisionRpc.mockResolvedValue({ decisionid: "d1" });
        failRead();

        await expect(appendDecision("task-a", "summary", "why", [])).resolves.toBe(true);

        expect(globalStore.get(briefToastAtom)).toBeNull();
    });
});

describe("setDossierStatus", () => {
    it("a failed write toasts its reason and leaves tasksErrorAtom alone", async () => {
        setStatusCmd.mockReset().mockRejectedValue(new Error("disk full"));
        globalStore.set(tasksErrorAtom, null);
        globalStore.set(briefToastAtom, null);

        setDossierStatus("task-a", "archived");

        await vi.waitFor(() => expect(globalStore.get(briefToastAtom)).not.toBeNull());
        const toast = globalStore.get(briefToastAtom);
        expect(toast?.error).toBe(true);
        expect(toast?.text).toContain("set the record's status");
        expect(toast?.text).toContain("disk full");
        expect(globalStore.get(tasksErrorAtom)).toBeNull();
    });
});

describe("where a failed write is reported", () => {
    beforeEach(() => {
        setStatusCmd.mockReset().mockRejectedValue(new Error("disk full"));
        globalStore.set(briefToastAtom, null);
        globalStore.set(toastsAtom, []);
    });

    it("off the Brief, one cockpit error toast names the action and the error, and the Brief's toast stays empty", async () => {
        unregisterSurface?.();
        unregisterSurface = setRecordSurfaceReader(() => "cockpit");

        setDossierStatus("task-a", "paused");

        await vi.waitFor(() => expect(globalStore.get(toastsAtom)).toHaveLength(1));
        const [toast] = globalStore.get(toastsAtom);
        expect(toast.level).toBe("error");
        expect(`${toast.title} ${toast.message}`).toContain("set the record's status");
        expect(`${toast.title} ${toast.message}`).toContain("disk full");
        expect(globalStore.get(briefToastAtom)).toBeNull();
    });

    it("with no surface reader registered, the cockpit toast carries it", async () => {
        unregisterSurface?.();
        unregisterSurface = null;

        setDossierStatus("task-a", "paused");

        await vi.waitFor(() => expect(globalStore.get(toastsAtom)).toHaveLength(1));
        expect(globalStore.get(toastsAtom)[0].level).toBe("error");
        expect(globalStore.get(briefToastAtom)).toBeNull();
    });

    it("on the Brief, the Brief's toast carries it and no cockpit toast is pushed", async () => {
        setDossierStatus("task-a", "paused");

        await vi.waitFor(() => expect(globalStore.get(briefToastAtom)).not.toBeNull());
        expect(globalStore.get(briefToastAtom)?.error).toBe(true);
        expect(globalStore.get(toastsAtom)).toEqual([]);
    });
});

describe("edge writes", () => {
    beforeEach(() => {
        detachCmd.mockReset();
        acceptCmd.mockReset();
        globalStore.set(tasksErrorAtom, null);
        globalStore.set(briefToastAtom, null);
    });

    it("a refused edge write toasts its reason and leaves tasksErrorAtom alone", async () => {
        detachCmd.mockRejectedValue(new Error("no such edge"));
        detachEdge("task-a", "run:r1");
        await vi.waitFor(() => expect(globalStore.get(briefToastAtom)).not.toBeNull());
        expect(globalStore.get(briefToastAtom)?.text).toContain("Couldn't detach the run");
        expect(globalStore.get(briefToastAtom)?.text).toContain("no such edge");
        expect(globalStore.get(briefToastAtom)?.error).toBe(true);

        globalStore.set(briefToastAtom, null);
        acceptCmd.mockRejectedValue(new Error("run is gone"));
        acceptEdge("task-a", "run:r1");
        await vi.waitFor(() => expect(globalStore.get(briefToastAtom)).not.toBeNull());
        expect(globalStore.get(briefToastAtom)?.text).toContain("Couldn't attach the run");
        expect(globalStore.get(briefToastAtom)?.text).toContain("run is gone");
        expect(globalStore.get(tasksErrorAtom)).toBeNull();
    });

    it.each([
        ["detach", () => detachCmd, detachEdge],
        ["attach", () => acceptCmd, acceptEdge],
    ] as const)(
        "a %s that landed reads as done and refreshes both detached lists when the record's re-read fails",
        async (_name, cmd, run) => {
            cmd().mockResolvedValue(undefined);
            getDossier.mockReset().mockRejectedValueOnce(new Error("EC-TIME: timeout"));
            resolveScope.mockReset().mockResolvedValue({ runorefs: [], channeloids: [], tabids: [] });
            listDetached.mockReset().mockResolvedValue({ tasks: [], edges: [] });

            run("task-a", "run:r1");

            await vi.waitFor(() => expect(listDetached).toHaveBeenCalledTimes(2));
            expect(listDetached.mock.calls.map((c) => c[1])).toEqual([{ dossierid: "task-a" }, { runoref: "run:r1" }]);
            expect(globalStore.get(briefToastAtom)).toBeNull();
        }
    );
});

describe("detachEdge", () => {
    beforeEach(() => {
        detachCmd.mockReset().mockResolvedValue(undefined);
        listDetached.mockReset().mockResolvedValue({
            tasks: [{ id: "task-a", label: "Alpha" }],
            edges: [{ oref: "run:r1", dossierid: "task-a", provenance: "", bucket: "", state: "detached" }],
        });
        globalStore.set(detachedEdgesAtom, {});
    });

    it("sends both ids to the backend", async () => {
        detachEdge("task-a", "run:r1");
        await vi.waitFor(() => expect(detachCmd).toHaveBeenCalled());
        expect(detachCmd.mock.calls[0][1]).toEqual({ dossierid: "task-a", runoref: "run:r1" });
    });

    it("refreshes the detached list for the record and for the run", async () => {
        detachEdge("task-a", "run:r1");
        await vi.waitFor(() => expect(globalStore.get(detachedEdgesAtom)["run:r1"]).toBeDefined());
        const row = globalStore.get(detachedEdgesAtom)["task:task-a"][0];
        expect(row.label).toBe("Alpha");
        // both ids survive the projection: the record view needs the run, the band view needs the record
        expect(row.runORef).toBe("run:r1");
        expect(row.dossierId).toBe("task-a");
    });

    it("carries an empty bucket through rather than inventing a strength", async () => {
        detachEdge("task-a", "run:r1");
        await vi.waitFor(() => expect(globalStore.get(detachedEdgesAtom)["task:task-a"]).toBeDefined());
        expect(globalStore.get(detachedEdgesAtom)["task:task-a"][0].bucket).toBe("");
    });
});

describe("loadDetachedEdges", () => {
    beforeEach(() => {
        listDetached.mockReset().mockResolvedValue({
            tasks: [
                { id: "task-a", label: "Alpha", ticket: "PROJ-142" },
                { id: "task-b", label: "Beta" },
            ],
            edges: [
                { oref: "run:r1", dossierid: "task-a", provenance: "", bucket: "", state: "detached" },
                { oref: "run:r1", dossierid: "task-b", provenance: "", bucket: "", state: "detached" },
            ],
        });
        globalStore.set(detachedEdgesAtom, {});
    });

    it("copies each task's ticket onto its rows", async () => {
        loadDetachedEdges("run:r1");
        await vi.waitFor(() => expect(globalStore.get(detachedEdgesAtom)["run:r1"]).toBeDefined());
        const rows = globalStore.get(detachedEdgesAtom)["run:r1"];
        expect(rows.map((r) => r.ticket)).toEqual(["PROJ-142", undefined]);
    });
});

describe("confirmDossierStatus", () => {
    beforeEach(() => pushModal.mockReset());

    it("confirms a terminal status in the peek's own words", () => {
        confirmDossierStatus("d1", "archived");
        expect(pushModal).toHaveBeenCalledTimes(1);
        const [name, props] = pushModal.mock.calls[0];
        expect(name).toBe("ConfirmModal");
        expect(props.title).toBe(statusConfirmCopy("archived").title);
        expect(props.message).toBe(statusConfirmCopy("archived").body);
    });
});

const detail = (id: string, status: string): DossierDetail =>
    ({ id, status, objective: "o", decisions: [] }) as unknown as DossierDetail;

describe("record detail cache", () => {
    beforeEach(() => {
        globalStore.set(recordDetailAtom, {});
        getDossier.mockReset();
    });

    it("keys the loaded detail by dossier id", async () => {
        getDossier.mockResolvedValue(detail("task-a", "active"));
        await reloadRecordDetail("task-a");
        expect(globalStore.get(recordDetailAtom)["task-a"].status).toBe("active");
    });

    it("replaces a cached detail rather than keeping the stale copy", async () => {
        getDossier.mockResolvedValue(detail("task-a", "active"));
        await reloadRecordDetail("task-a");
        getDossier.mockResolvedValue(detail("task-a", "completed"));
        await reloadRecordDetail("task-a");
        expect(globalStore.get(recordDetailAtom)["task-a"].status).toBe("completed");
    });

    it("leaves other records untouched", async () => {
        getDossier.mockResolvedValue(detail("task-a", "active"));
        await reloadRecordDetail("task-a");
        getDossier.mockResolvedValue(detail("task-b", "paused"));
        await reloadRecordDetail("task-b");
        expect(Object.keys(globalStore.get(recordDetailAtom)).sort()).toEqual(["task-a", "task-b"]);
    });

    it("retains cached detail and reports a keyed error until a successful recovery", async () => {
        getDossier.mockResolvedValueOnce(detail("task-a", "active"));
        await reloadRecordDetail("task-a");

        getDossier.mockRejectedValueOnce(new Error("vault unavailable"));
        await expect(reloadRecordDetail("task-a")).rejects.toThrow("vault unavailable");
        expect(globalStore.get(recordDetailAtom)["task-a"].status).toBe("active");
        expect(globalStore.get(recordDetailErrorAtom)["task-a"]).toContain("vault unavailable");

        getDossier.mockResolvedValueOnce(detail("task-a", "completed"));
        await reloadRecordDetail("task-a");
        expect(globalStore.get(recordDetailAtom)["task-a"].status).toBe("completed");
        expect(globalStore.get(recordDetailErrorAtom)["task-a"]).toBeUndefined();
    });
});
